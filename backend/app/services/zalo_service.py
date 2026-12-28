"""
Zalo Bot Multi-Account Service
- Giao tiếp với dịch vụ zalo-bot (Node.js + zca-js) tại ZALO_BOT_URL (mặc định http://127.0.0.1:3100)
- Xoay vòng nhiều tài khoản Zalo (Round-Robin + Failover)
- Chống spam / khóa nick: Spintax + nhiều mẫu tin {name}, giãn cách ngẫu nhiên, giới hạn ngày/tài khoản, chống trùng SĐT
"""

import asyncio
import base64
import logging
import os
import random
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx
from pymongo.errors import DuplicateKeyError

from app.core.database import get_database
from app.services.cloudinary_service import CloudinaryService
from app.services.zalo_knowledge_service import DEFAULT_LHU_FAQS

logger = logging.getLogger(__name__)

ZALO_BOT_URL = os.getenv("ZALO_BOT_URL", "http://127.0.0.1:3100").rstrip("/")
VN_TZ = timezone(timedelta(hours=7))

DEFAULT_TEMPLATES = [
    "{Chào|Xin chào|Mến chào} {name}, cảm ơn bạn đã quan tâm và điền phiếu khảo sát tuyển sinh của Đại học Lạc Hồng! Nếu cần tư vấn thêm về ngành học hoặc học bổng, bạn cứ nhắn lại cho mình nhé.",
    "{Chào bạn|Xin chào} {name}, mình là bộ phận tư vấn tuyển sinh Đại học Lạc Hồng. Cảm ơn {name} đã tham gia khảo sát! Bạn có thắc mắc gì về chương trình học thì phản hồi tin nhắn này nha.",
    "{Mến chào|Chào} {name}! Nhà trường đã nhận được thông tin khảo sát của bạn. Chúc {name} học tập thật tốt và hẹn gặp bạn trong các buổi tư vấn tiếp theo nhé!",
]

_http_client: Optional[httpx.AsyncClient] = None
_worker_task: Optional[asyncio.Task] = None
_inbox_subscribers: set = set()
_shutting_down: bool = False
_msg_upsert_locks: Dict[str, asyncio.Lock] = {}


def _get_msg_lock(lock_key: str) -> asyncio.Lock:
    if len(_msg_upsert_locks) > 2000:
        for k in [k for k, lk in list(_msg_upsert_locks.items()) if not lk.locked()][:1000]:
            _msg_upsert_locks.pop(k, None)
    lock = _msg_upsert_locks.get(lock_key)
    if lock is None:
        lock = asyncio.Lock()
        _msg_upsert_locks[lock_key] = lock
    return lock


async def _upsert_zalo_message(
    db,
    msg_doc: Dict[str, Any],
) -> Tuple[Dict[str, Any], bool, Dict[str, Any]]:
    """
    Ghi tin nhắn Zalo theo cơ chế atomic theo (account_id, thread_id, msg_id)
    để chống tuyệt đối lỗi trùng 2 bong bóng khi webhook selfListen và /send về cách nhau vài mili-giây.
    Trả về: (saved_doc_without_objectid, is_newly_inserted, merged_enrichment_fields)
    """
    account_id = str(msg_doc.get("account_id") or "")
    thread_id = str(msg_doc.get("thread_id") or "")
    msg_id = str(msg_doc.get("msg_id") or "").strip()

    if not msg_id:
        to_insert = dict(msg_doc)
        await db.zalo_messages.insert_one(to_insert)
        to_insert.pop("_id", None)
        return to_insert, True, {}

    lock_key = f"{account_id}:{thread_id}:{msg_id}"
    filt = {"account_id": account_id, "thread_id": thread_id, "msg_id": msg_id}

    async with _get_msg_lock(lock_key):
        base_doc = {k: v for k, v in msg_doc.items() if k != "_id"}
        try:
            res = await db.zalo_messages.update_one(
                filt,
                {"$setOnInsert": base_doc},
                upsert=True,
            )
            if res.upserted_id is not None:
                return dict(base_doc), True, {}
        except DuplicateKeyError:
            pass

        existing = await db.zalo_messages.find_one(filt)
        if not existing:
            return dict(base_doc), False, {}

        upd: Dict[str, Any] = {}
        for field in ("zalo_meta", "media_url", "thumb_url", "quote", "seen_meta"):
            incoming_val = base_doc.get(field)
            if incoming_val and not existing.get(field):
                upd[field] = incoming_val
        if upd:
            await db.zalo_messages.update_one({"_id": existing["_id"]}, {"$set": upd})
            existing.update(upd)

        out = {k: v for k, v in existing.items() if k != "_id"}
        return out, False, upd


def is_shutting_down() -> bool:
    return _shutting_down


def subscribe_inbox_events() -> asyncio.Queue:
    q: asyncio.Queue = asyncio.Queue(maxsize=100)
    _inbox_subscribers.add(q)
    return q


def unsubscribe_inbox_events(q: asyncio.Queue) -> None:
    _inbox_subscribers.discard(q)


def publish_inbox_event(event: Dict[str, Any]) -> None:
    for q in list(_inbox_subscribers):
        try:
            q.put_nowait(event)
        except asyncio.QueueFull:
            pass


def _get_client() -> httpx.AsyncClient:
    global _http_client
    if _http_client is None or _http_client.is_closed:
        _http_client = httpx.AsyncClient(timeout=20.0)
    return _http_client


def normalize_vn_phone(raw: str) -> str:
    digits = re.sub(r"[^\d]", "", str(raw or ""))
    if not digits:
        return ""
    if digits.startswith("84") and len(digits) >= 11:
        digits = "0" + digits[2:]
    elif not digits.startswith("0") and len(digits) == 9:
        digits = "0" + digits
    return digits


def vn_today_str() -> str:
    return datetime.now(VN_TZ).strftime("%Y-%m-%d")


def _parse_utc_dt(val: Any) -> Optional[datetime]:
    if not val:
        return None
    if isinstance(val, datetime):
        return val if val.tzinfo else val.replace(tzinfo=timezone.utc)
    if isinstance(val, str):
        try:
            dt = datetime.fromisoformat(val.replace("Z", "+00:00"))
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except Exception:
            return None
    return None


def _is_rate_limit_error(err_code: str, err_msg: str) -> bool:
    combined = f"{err_code} {err_msg}".lower()
    keywords = ("spam", "rate", "limit", "giới hạn", "tạm khóa", "quá nhiều", "too many", "flood", "429")
    return any(k in combined for k in keywords)


def _is_not_found_error(err_code: str = "", err_msg: str = "") -> bool:
    if str(err_code or "").upper() in ("USER_NOT_FOUND", "INVALID_PHONE"):
        return True
    combined = f"{err_code} {err_msg}".lower()
    keywords = (
        "không tìm thấy",
        "not found",
        "không tồn tại",
        "chưa đăng ký",
        "không cho phép tìm kiếm",
        "số điện thoại không hợp lệ",
        "invalid phone",
    )
    return any(k in combined for k in keywords)


async def _remove_unfound_placeholder_threads(db, phone: str, raw_phone: str = "") -> int:
    """Xóa các thread tạm (phone:* / pending) chưa có tin nhắn khi không tìm thấy tài khoản Zalo."""
    norm_p = normalize_vn_phone(phone)
    variants = list({p for p in [norm_p, (raw_phone or "").strip(), (phone or "").strip()] if p})
    if not variants:
        return 0
    placeholders = [f"phone:{v}" for v in variants]
    res = await db.zalo_threads.delete_many({
        "$and": [
            {
                "$or": [
                    {"thread_id": {"$in": placeholders}},
                    {"account_id": "pending", "phone": {"$in": variants}},
                ]
            },
            {"$or": [{"last_message": {"$in": ["", None]}}, {"last_message": {"$exists": False}}]},
            {"$or": [{"unread_count": {"$lte": 0}}, {"unread_count": {"$exists": False}}]},
        ]
    })
    if res.deleted_count > 0:
        publish_inbox_event({
            "type": "thread_removed",
            "phone": norm_p,
            "thread_id": f"phone:{norm_p}",
        })
    return int(res.deleted_count)


def render_spintax_message(templates: List[str], name: str = "") -> str:
    valid = [t.strip() for t in (templates or []) if isinstance(t, str) and t.strip()]
    chosen = random.choice(valid) if valid else DEFAULT_TEMPLATES[0]
    display_name = (name or "").strip() or "bạn"
    msg = chosen.replace("{name}", display_name).replace("{student_name}", display_name)

    # Giải mã Spintax dạng {a|b|c}
    def _pick(match):
        opts = [o.strip() for o in match.group(1).split("|") if o.strip()]
        return random.choice(opts) if opts else ""

    for _ in range(5):
        new_msg = re.sub(r"\{([^{}]*\|[^{}]*)\}", _pick, msg)
        if new_msg == msg:
            break
        msg = new_msg
    return re.sub(r"\s+", " ", msg).strip()


async def get_zalo_config(db) -> Dict[str, Any]:
    doc = await db.zalo_settings.find_one({"_id": "default"})
    if not doc:
        doc = {
            "_id": "default",
            "enabled": False,
            "templates": list(DEFAULT_TEMPLATES),
            "delay_min": 25,
            "delay_max": 55,
            "hourly_limit_per_account": 12,
            "daily_limit_per_account": 40,
            "faqs": list(DEFAULT_LHU_FAQS),
            "accounts_meta": {},
            "rr_index": 0,
            "updated_at": datetime.now(timezone.utc),
        }
        await db.zalo_settings.insert_one(doc)
    else:
        if "faqs" not in doc:
            doc["faqs"] = list(DEFAULT_LHU_FAQS)
            await db.zalo_settings.update_one({"_id": "default"}, {"$set": {"faqs": doc["faqs"]}})
    return doc


async def update_zalo_config(db, payload: Dict[str, Any]) -> Dict[str, Any]:
    cfg = await get_zalo_config(db)
    upd: Dict[str, Any] = {"updated_at": datetime.now(timezone.utc)}
    if "enabled" in payload and payload["enabled"] is not None:
        upd["enabled"] = bool(payload["enabled"])
    if "templates" in payload and isinstance(payload["templates"], list):
        clean_tpl = [str(t).strip() for t in payload["templates"] if str(t).strip()]
        if clean_tpl:
            upd["templates"] = clean_tpl
    if "delay_min" in payload and payload["delay_min"] is not None:
        upd["delay_min"] = max(5, int(payload["delay_min"]))
    if "delay_max" in payload and payload["delay_max"] is not None:
        d_min = upd.get("delay_min", cfg.get("delay_min", 25))
        upd["delay_max"] = max(d_min, int(payload["delay_max"]))
    if "hourly_limit_per_account" in payload and payload["hourly_limit_per_account"] is not None:
        upd["hourly_limit_per_account"] = max(1, min(60, int(payload["hourly_limit_per_account"])))
    if "daily_limit_per_account" in payload and payload["daily_limit_per_account"] is not None:
        upd["daily_limit_per_account"] = max(1, min(300, int(payload["daily_limit_per_account"])))
    removed_public_ids: List[str] = []
    if "faqs" in payload and isinstance(payload["faqs"], list):
        old_faqs = cfg.get("faqs") or []
        old_public_ids = {
            str(f.get("image_public_id") or "").strip()
            for f in old_faqs
            if isinstance(f, dict) and str(f.get("image_public_id") or "").strip()
        }
        clean_faqs = []
        for f in payload["faqs"]:
            if isinstance(f, dict) and str(f.get("title") or "").strip() and str(f.get("answer") or "").strip():
                img_url = str(f.get("image_url") or "").strip()
                img_pid = str(f.get("image_public_id") or "").strip()
                clean_faqs.append({
                    "id": str(f.get("id") or uuid.uuid4()),
                    "shortcut": str(f.get("shortcut") or "").strip(),
                    "title": str(f.get("title") or "").strip(),
                    "keywords": str(f.get("keywords") or "").strip(),
                    "answer": str(f.get("answer") or "").strip(),
                    "image_url": img_url,
                    "image_public_id": img_pid,
                    "image_data": "" if img_url else str(f.get("image_data") or ""),
                    "image_name": str(f.get("image_name") or ""),
                    "auto_reply": False,
                })
        upd["faqs"] = clean_faqs
        new_public_ids = {f["image_public_id"] for f in clean_faqs if f["image_public_id"]}
        removed_public_ids = [pid for pid in old_public_ids if pid not in new_public_ids]

    await db.zalo_settings.update_one({"_id": "default"}, {"$set": upd}, upsert=True)
    for pid in removed_public_ids:
        await CloudinaryService.delete_image(pid)
    return await get_zalo_config(db)


async def reset_default_knowledge(db) -> Dict[str, Any]:
    cfg = await get_zalo_config(db)
    old_faqs = cfg.get("faqs") or []
    old_public_ids = [
        str(f.get("image_public_id") or "").strip()
        for f in old_faqs
        if isinstance(f, dict) and str(f.get("image_public_id") or "").strip()
    ]
    await db.zalo_settings.update_one(
        {"_id": "default"},
        {"$set": {"faqs": list(DEFAULT_LHU_FAQS), "updated_at": datetime.now(timezone.utc)}},
        upsert=True,
    )
    for pid in old_public_ids:
        await CloudinaryService.delete_image(pid)
    return {"success": True, "faqs_count": len(DEFAULT_LHU_FAQS)}


async def fetch_bot_accounts() -> Dict[str, Any]:
    try:
        resp = await _get_client().get(f"{ZALO_BOT_URL}/accounts", timeout=2.5)
        if resp.status_code == 200:
            data = resp.json()
            return {"service_online": True, "accounts": data.get("accounts") or []}
        return {"service_online": False, "accounts": [], "error": f"HTTP {resp.status_code}"}
    except Exception as e:
        return {
            "service_online": False,
            "accounts": [],
            "error": f"Không kết nối được dịch vụ zalo-bot ({ZALO_BOT_URL}): {e}",
        }


async def get_daily_sent_counts(db) -> Dict[str, int]:
    today = vn_today_str()
    pipeline = [
        {"$match": {"date_vn": today, "status": "sent", "source": {"$ne": "test"}, "is_friend": {"$ne": True}}},
        {"$group": {"_id": "$account_id", "count": {"$sum": 1}}},
    ]
    rows = await db.zalo_logs.aggregate(pipeline).to_list(length=100)
    return {str(r["_id"]): int(r["count"]) for r in rows if r.get("_id")}


async def get_hourly_sent_counts(db) -> Dict[str, int]:
    one_hour_ago = datetime.now(timezone.utc) - timedelta(hours=1)
    pipeline = [
        {"$match": {"created_at": {"$gte": one_hour_ago}, "status": "sent", "source": {"$ne": "test"}, "is_friend": {"$ne": True}}},
        {"$group": {"_id": "$account_id", "count": {"$sum": 1}}},
    ]
    rows = await db.zalo_logs.aggregate(pipeline).to_list(length=100)
    return {str(r["_id"]): int(r["count"]) for r in rows if r.get("_id")}


_relinked_uid_pairs: set = set()


async def _relink_threads_by_uid(db, account_id: str, account_uid: str, account_name: str):
    if not account_uid or not account_id:
        return
    pair = (account_id, account_uid)
    if pair in _relinked_uid_pairs:
        return
    old_threads = await db.zalo_threads.find(
        {"account_uid": account_uid, "account_id": {"$ne": account_id}}
    ).to_list(length=500)
    if not old_threads:
        _relinked_uid_pairs.add(pair)
        return
    for ot in old_threads:
        tid = ot["thread_id"]
        existing = await db.zalo_threads.find_one({"account_id": account_id, "thread_id": tid})
        if existing:
            await db.zalo_threads.delete_one({"_id": ot["_id"]})
        else:
            await db.zalo_threads.update_one(
                {"_id": ot["_id"]},
                {"$set": {"account_id": account_id, "account_name": account_name}},
            )
    await db.zalo_messages.update_many(
        {"account_uid": account_uid, "account_id": {"$ne": account_id}},
        {"$set": {"account_id": account_id}},
    )
    _relinked_uid_pairs.add(pair)


async def get_zalo_overview(db) -> Dict[str, Any]:
    cfg, bot_res, sent_counts, hourly_counts, pending_count, unread_agg = await asyncio.gather(
        get_zalo_config(db),
        fetch_bot_accounts(),
        get_daily_sent_counts(db),
        get_hourly_sent_counts(db),
        db.zalo_queue.count_documents({"status": "pending"}),
        db.zalo_threads.aggregate([{"$group": {"_id": None, "total": {"$sum": "$unread_count"}}}]).to_list(length=1),
    )
    accounts_meta = cfg.get("accounts_meta") or {}
    hourly_limit = int(cfg.get("hourly_limit_per_account", 12))
    daily_limit = int(cfg.get("daily_limit_per_account", 40))
    now_utc = datetime.now(timezone.utc)

    enriched_accounts = []
    ready_accounts_count = 0
    for acc in bot_res.get("accounts", []):
        aid = acc["account_id"]
        auid = str(acc.get("uid") or "")
        if acc.get("status") == "connected" and auid:
            await _relink_threads_by_uid(db, aid, auid, acc.get("display_name") or aid)
        meta = accounts_meta.get(aid) or {}
        if acc.get("status") == "connected" and acc.get("display_name") and acc.get("display_name") != aid:
            if meta.get("display_name") != acc.get("display_name") or meta.get("avatar") != acc.get("avatar", ""):
                await db.zalo_settings.update_one(
                    {"_id": "default"},
                    {
                        "$set": {
                            f"accounts_meta.{aid}.display_name": acc.get("display_name"),
                            f"accounts_meta.{aid}.avatar": acc.get("avatar", ""),
                        }
                    },
                )
        elif not acc.get("display_name") or acc.get("display_name") == aid:
            cached_name = meta.get("display_name")
            cached_avatar = meta.get("avatar", "")
            if not cached_name:
                t_doc = await db.zalo_threads.find_one({"account_id": aid}, {"account_name": 1})
                if t_doc and t_doc.get("account_name") and t_doc.get("account_name") != aid:
                    cached_name = t_doc.get("account_name")
            if cached_name:
                acc["display_name"] = cached_name
            if cached_avatar and not acc.get("avatar"):
                acc["avatar"] = cached_avatar
        is_enabled = bool(meta.get("enabled", True))
        sent_today = sent_counts.get(aid, 0)
        sent_this_hour = hourly_counts.get(aid, 0)
        consecutive_errors = int(meta.get("consecutive_errors", 0))
        cooldown_dt = _parse_utc_dt(meta.get("cooldown_until"))
        in_cooldown = bool(cooldown_dt and cooldown_dt > now_utc)
        cooldown_iso = cooldown_dt.isoformat() if in_cooldown else None

        warning_level = "none"
        warning_message = ""
        if acc.get("status") != "connected":
            warning_level = "danger"
            warning_message = ""
        elif in_cooldown and cooldown_dt:
            warning_level = "danger"
            until_vn = cooldown_dt.astimezone(VN_TZ).strftime("%H:%M")
            reason = meta.get("last_error_reason") or "lỗi gửi liên tiếp"
            warning_message = f"Tạm nghỉ đến {until_vn} ({reason})"
        elif sent_today >= daily_limit:
            warning_level = "danger"
            warning_message = f"Đã đạt giới hạn ngày ({sent_today}/{daily_limit})"
        elif sent_this_hour >= hourly_limit:
            warning_level = "danger"
            warning_message = f"Đã đạt giới hạn giờ ({sent_this_hour}/{hourly_limit}) — chờ tự reset"
        elif consecutive_errors >= 2:
            warning_level = "warning"
            warning_message = f"Gửi lỗi {consecutive_errors} lần liên tiếp"
        elif sent_this_hour >= max(1, int(hourly_limit * 0.8)):
            warning_level = "warning"
            warning_message = f"Sắp đạt giới hạn giờ ({sent_this_hour}/{hourly_limit})"
        elif sent_today >= max(1, int(daily_limit * 0.8)):
            warning_level = "warning"
            warning_message = f"Sắp đạt giới hạn ngày ({sent_today}/{daily_limit})"

        is_ready = bool(
            acc.get("status") == "connected"
            and is_enabled
            and not in_cooldown
            and sent_today < daily_limit
            and sent_this_hour < hourly_limit
        )
        if is_ready:
            ready_accounts_count += 1

        enriched_accounts.append({
            **acc,
            "enabled": is_enabled,
            "sent_today": sent_today,
            "daily_limit": daily_limit,
            "sent_this_hour": sent_this_hour,
            "hourly_limit": hourly_limit,
            "consecutive_errors": consecutive_errors,
            "cooldown_until": cooldown_iso,
            "warning_level": warning_level,
            "warning_message": warning_message,
            "is_ready": is_ready,
        })

    sent_today_total = sum(sent_counts.values())
    inbox_unread_total = int(unread_agg[0]["total"]) if unread_agg else 0

    return {
        "service_online": bot_res["service_online"],
        "service_error": bot_res.get("error", ""),
        "enabled": bool(cfg.get("enabled", False)),
        "templates": cfg.get("templates") or DEFAULT_TEMPLATES,
        "delay_min": cfg.get("delay_min", 25),
        "delay_max": cfg.get("delay_max", 55),
        "hourly_limit_per_account": hourly_limit,
        "daily_limit_per_account": daily_limit,
        "ready_accounts_count": ready_accounts_count,
        "accounts": enriched_accounts,
        "pending_queue": pending_count,
        "sent_today_total": sent_today_total,
        "inbox_unread_total": inbox_unread_total,
        "faqs": cfg.get("faqs") or DEFAULT_LHU_FAQS,
    }


async def request_login_qr(db, account_id: Optional[str] = None) -> Dict[str, Any]:
    try:
        payload = {"account_id": account_id} if account_id else {}
        resp = await _get_client().post(f"{ZALO_BOT_URL}/accounts/login-qr", json=payload)
        data = resp.json()
        if resp.status_code != 200 or not data.get("success"):
            raise ValueError(data.get("detail") or "Không thể tạo mã QR đăng nhập Zalo.")
        acc = data["account"]
        # Đảm bảo mặc định bật tài khoản trong accounts_meta
        await db.zalo_settings.update_one(
            {"_id": "default"},
            {"$set": {f"accounts_meta.{acc['account_id']}.enabled": True}},
            upsert=True,
        )
        if acc.get("uid"):
            await _relink_threads_by_uid(
                db,
                acc["account_id"],
                str(acc["uid"]),
                acc.get("display_name") or acc["account_id"],
            )
        return data
    except httpx.ConnectError:
        raise ValueError("Dịch vụ zalo-bot chưa chạy. Hãy khởi động `zalo-bot` (npm start) trước.")


async def toggle_bot_account(db, account_id: str, enabled: bool) -> Dict[str, Any]:
    await db.zalo_settings.update_one(
        {"_id": "default"},
        {"$set": {f"accounts_meta.{account_id}.enabled": bool(enabled), "updated_at": datetime.now(timezone.utc)}},
        upsert=True,
    )
    return {"success": True, "account_id": account_id, "enabled": bool(enabled)}


async def clear_account_cooldown(db, account_id: str) -> Dict[str, Any]:
    await db.zalo_settings.update_one(
        {"_id": "default"},
        {
            "$set": {
                f"accounts_meta.{account_id}.consecutive_errors": 0,
                "updated_at": datetime.now(timezone.utc),
            },
            "$unset": {
                f"accounts_meta.{account_id}.cooldown_until": "",
                f"accounts_meta.{account_id}.last_error_reason": "",
            },
        },
        upsert=True,
    )
    return {"success": True, "account_id": account_id}


async def logout_bot_account(db, account_id: str) -> Dict[str, Any]:
    try:
        await _get_client().post(f"{ZALO_BOT_URL}/accounts/{account_id}/logout")
    except Exception:
        pass
    await db.zalo_settings.update_one(
        {"_id": "default"},
        {"$unset": {f"accounts_meta.{account_id}": ""}},
    )
    return {"success": True}


async def send_via_bot(
    db,
    phone: str,
    student_name: str = "",
    message_override: Optional[str] = None,
    preferred_account_id: Optional[str] = None,
    campaign_id: str = "",
    source: str = "manual",
    interested_majors: Optional[List[str]] = None,
) -> Dict[str, Any]:
    cfg = await get_zalo_config(db)
    bot_res = await fetch_bot_accounts()
    if not bot_res["service_online"]:
        raise ValueError(bot_res.get("error") or "Dịch vụ zalo-bot chưa chạy.")

    sent_counts = await get_daily_sent_counts(db)
    hourly_counts = await get_hourly_sent_counts(db)
    accounts_meta = cfg.get("accounts_meta") or {}
    hourly_limit = int(cfg.get("hourly_limit_per_account", 12))
    daily_limit = int(cfg.get("daily_limit_per_account", 40))
    now_utc = datetime.now(timezone.utc)

    eligible = []
    for acc in bot_res.get("accounts", []):
        aid = acc["account_id"]
        if acc.get("status") != "connected":
            continue
        meta = accounts_meta.get(aid) or {}
        if not meta.get("enabled", True):
            continue
        cooldown_dt = _parse_utc_dt(meta.get("cooldown_until"))
        if cooldown_dt and cooldown_dt > now_utc and not preferred_account_id:
            continue
        if sent_counts.get(aid, 0) >= daily_limit and not preferred_account_id:
            continue
        if hourly_counts.get(aid, 0) >= hourly_limit and not preferred_account_id:
            continue
        eligible.append(acc)

    if preferred_account_id:
        eligible = [a for a in eligible if a["account_id"] == preferred_account_id]
        if not eligible:
            raise ValueError("Tài khoản Zalo đã chọn chưa kết nối hoặc đang bị tắt.")
    elif not eligible:
        raise ValueError("Không có tài khoản Zalo nào sẵn sàng (đang tắt, mất kết nối, tạm nghỉ hoặc đã đạt giới hạn giờ/ngày).")

    # Chọn theo Round-Robin
    rr_idx = int(cfg.get("rr_index", 0)) % len(eligible)
    ordered_candidates = eligible[rr_idx:] + eligible[:rr_idx]
    await db.zalo_settings.update_one({"_id": "default"}, {"$set": {"rr_index": (rr_idx + 1) % len(eligible)}})

    norm_phone = normalize_vn_phone(phone)
    msg_text = (message_override or "").strip() or render_spintax_message(cfg.get("templates") or DEFAULT_TEMPLATES, student_name)

    last_error = ""
    not_found_failure = False
    clean_majors = [str(m).strip() for m in (interested_majors or []) if str(m).strip()]
    for acc in ordered_candidates:
        aid = acc["account_id"]
        acc_name = acc.get("display_name") or aid
        try:
            resp = await _get_client().post(
                f"{ZALO_BOT_URL}/send",
                json={"account_id": aid, "phone": norm_phone, "message": msg_text},
            )
            data = resp.json()
            if resp.status_code == 200 and data.get("success"):
                await db.zalo_settings.update_one(
                    {"_id": "default"},
                    {
                        "$set": {f"accounts_meta.{aid}.consecutive_errors": 0},
                        "$unset": {
                            f"accounts_meta.{aid}.cooldown_until": "",
                            f"accounts_meta.{aid}.last_error_reason": "",
                        },
                    },
                    upsert=True,
                )
                recipient_uid = str(data.get("recipient_uid") or "")
                now_msg = datetime.now(timezone.utc)
                log_doc = {
                    "id": str(uuid.uuid4()),
                    "account_id": aid,
                    "account_name": acc_name,
                    "student_name": student_name or data.get("recipient_name") or "Học sinh",
                    "phone": norm_phone,
                    "recipient_uid": recipient_uid,
                    "message": msg_text,
                    "campaign_id": campaign_id,
                    "source": source,
                    "is_friend": bool(data.get("is_friend", False)),
                    "status": "sent",
                    "error": "",
                    "date_vn": vn_today_str(),
                    "created_at": now_msg,
                }
                if clean_majors:
                    log_doc["interested_majors"] = clean_majors
                await db.zalo_logs.insert_one(log_doc)
                if recipient_uid:
                    acc_uid = str(acc.get("uid") or "")
                    # Bảo lưu interested_majors & from_survey từ thread placeholder phone:* trước khi dọn
                    phone_placeholders = [f"phone:{norm_phone}", f"phone:{phone.strip()}"]
                    old_ph = await db.zalo_threads.find_one(
                        {"$or": [{"thread_id": {"$in": phone_placeholders}}, {"account_id": "pending", "phone": {"$in": [phone.strip(), norm_phone]}}]}
                    )
                    thread_set: Dict[str, Any] = {
                        "account_id": aid,
                        "account_uid": acc_uid,
                        "account_name": acc_name,
                        "thread_id": recipient_uid,
                        "student_name": log_doc["student_name"],
                        "phone": norm_phone,
                        "avatar": str(data.get("recipient_avatar") or ""),
                        "last_message": msg_text,
                        "last_message_at": now_msg,
                    }
                    if clean_majors:
                        thread_set["interested_majors"] = clean_majors
                    elif old_ph and old_ph.get("interested_majors"):
                        thread_set["interested_majors"] = old_ph["interested_majors"]
                    if (old_ph and old_ph.get("from_survey")) or source in (
                        "QR_ONLINE", "qr_survey", "survey", "PAPER_SCAN",
                        "GOOGLE_FORM_API", "GOOGLE_FORM_WEBHOOK", "GOOGLE_SHEET_IMPORT", "google_form",
                    ):
                        thread_set["from_survey"] = True
                    await db.zalo_threads.update_one(
                        {"account_id": aid, "thread_id": recipient_uid},
                        {
                            "$set": thread_set,
                            "$setOnInsert": {"unread_count": 0},
                        },
                        upsert=True,
                    )
                    await db.zalo_threads.delete_many({
                        "$or": [
                            {"thread_id": {"$in": phone_placeholders}},
                            {"account_id": "pending", "phone": {"$in": [phone.strip(), norm_phone]}},
                        ]
                    })
                    welcome_msg_id = str(data.get("message_id") or "")
                    await _upsert_zalo_message(
                        db,
                        {
                            "id": log_doc["id"],
                            "account_id": aid,
                            "account_uid": acc_uid,
                            "thread_id": recipient_uid,
                            "msg_id": welcome_msg_id,
                            "direction": "out",
                            "sender_name": acc_name,
                            "msg_type": "webchat",
                            "text": msg_text,
                            "media_url": "",
                            "thumb_url": "",
                            "created_at": now_msg,
                        },
                    )
                    publish_inbox_event({
                        "type": "thread_updated",
                        "account_id": aid,
                        "thread_id": recipient_uid,
                    })
                log_doc.pop("_id", None)
                return {"success": True, **log_doc}

            err_code = data.get("error_code") or ""
            last_error = data.get("detail") or "Gửi tin thất bại."
            # Nếu lỗi do không tìm thấy SĐT hoặc SĐT sai -> không phạt tài khoản gửi
            if _is_not_found_error(err_code, last_error):
                not_found_failure = True
                break

            prev_err = int((accounts_meta.get(aid) or {}).get("consecutive_errors", 0))
            new_err = prev_err + 1
            err_upd: Dict[str, Any] = {
                f"accounts_meta.{aid}.consecutive_errors": new_err,
                f"accounts_meta.{aid}.last_error_reason": last_error[:120],
            }
            if _is_rate_limit_error(err_code, last_error) or new_err >= 3:
                err_upd[f"accounts_meta.{aid}.cooldown_until"] = (now_utc + timedelta(minutes=60)).isoformat()
            await db.zalo_settings.update_one({"_id": "default"}, {"$set": err_upd}, upsert=True)
        except Exception as e:
            last_error = str(e)
            if _is_not_found_error("", last_error):
                not_found_failure = True
                break
            prev_err = int((accounts_meta.get(aid) or {}).get("consecutive_errors", 0))
            new_err = prev_err + 1
            err_upd = {
                f"accounts_meta.{aid}.consecutive_errors": new_err,
                f"accounts_meta.{aid}.last_error_reason": last_error[:120],
            }
            if _is_rate_limit_error("", last_error) or new_err >= 3:
                err_upd[f"accounts_meta.{aid}.cooldown_until"] = (now_utc + timedelta(minutes=60)).isoformat()
            await db.zalo_settings.update_one({"_id": "default"}, {"$set": err_upd}, upsert=True)

    fail_doc = {
        "id": str(uuid.uuid4()),
        "account_id": ordered_candidates[0]["account_id"],
        "account_name": ordered_candidates[0].get("display_name") or ordered_candidates[0]["account_id"],
        "student_name": student_name or "Học sinh",
        "phone": norm_phone,
        "message": msg_text,
        "campaign_id": campaign_id,
        "source": source,
        "status": "failed",
        "error": last_error,
        "date_vn": vn_today_str(),
        "created_at": datetime.now(timezone.utc),
    }
    if clean_majors:
        fail_doc["interested_majors"] = clean_majors
    await db.zalo_logs.insert_one(fail_doc)
    # Nếu không tìm thấy tài khoản Zalo cho SĐT này -> gỡ thread tạm khỏi box chat
    if not_found_failure:
        await _remove_unfound_placeholder_threads(db, norm_phone, phone.strip())
    fail_doc.pop("_id", None)
    return {"success": False, **fail_doc}


async def sync_survey_student_to_inbox(
    db,
    student_name: str,
    phone: str,
    interested_majors: Optional[List[str]] = None,
    create_placeholder: bool = True,
) -> None:
    """
    Đồng bộ thông tin học sinh từ khảo sát (Tên, SĐT, Ngành quan tâm) vào hộp thư Zalo (`zalo_threads`).
    - Nếu đã có hội thoại thật: luôn cập nhật Tên & Ngành quan tâm.
    - Nếu chế độ gửi tự động đang BẬT (`create_placeholder=False`): chờ bot xác minh/gửi thành công mới tạo hội thoại thật, tránh tạo dòng rỗng cho SĐT không có Zalo.
    - Nếu SĐT đã được xác nhận không tìm thấy trên Zalo trước đó: không tạo dòng tạm trong box chat.
    """
    norm_phone = normalize_vn_phone(phone)
    if len(norm_phone) < 9:
        return

    clean_name = (student_name or "").strip() or norm_phone
    majors_list = [str(m).strip() for m in (interested_majors or []) if str(m).strip()]
    now_dt = datetime.now(timezone.utc)

    # Nếu đã có thread của SĐT này -> cập nhật Tên & Ngành quan tâm
    existing = await db.zalo_threads.find_one({"phone": norm_phone})
    if existing:
        upd: Dict[str, Any] = {"from_survey": True}
        if clean_name and clean_name != norm_phone:
            upd["student_name"] = clean_name
        if majors_list:
            upd["interested_majors"] = majors_list
        if not existing.get("last_message_at"):
            upd["last_message_at"] = now_dt
        await db.zalo_threads.update_one({"_id": existing["_id"]}, {"$set": upd})
        publish_inbox_event({"type": "thread_updated", "account_id": existing.get("account_id", ""), "thread_id": existing.get("thread_id", "")})
        return

    if not create_placeholder:
        return

    # Nếu SĐT này từng tìm không thấy trên Zalo (và chưa từng gửi thành công) -> không tạo thread tạm trong box chat
    latest_log = await db.zalo_logs.find_one(
        {"phone": norm_phone},
        sort=[("created_at", -1)],
    )
    if latest_log and latest_log.get("status") == "failed" and _is_not_found_error("", str(latest_log.get("error") or "")):
        return

    # Chưa có -> tạo mới trên tài khoản bot đang kết nối (hoặc 'pending' nếu bot đang tắt)
    account_id = "pending"
    account_uid = ""
    account_name = "Chờ kết nối"
    try:
        bot_res = await fetch_bot_accounts()
        connected = [a for a in bot_res.get("accounts", []) if a.get("status") == "connected"]
        if connected:
            acc = connected[0]
            account_id = acc["account_id"]
            account_uid = str(acc.get("uid") or "")
            account_name = acc.get("display_name") or account_id
    except Exception:
        pass

    thread_id = f"phone:{norm_phone}"
    doc = {
        "account_id": account_id,
        "account_uid": account_uid,
        "account_name": account_name,
        "thread_id": thread_id,
        "student_name": clean_name,
        "phone": norm_phone,
        "interested_majors": majors_list,
        "from_survey": True,
        "avatar": "",
        "last_message": "",
        "last_message_at": now_dt,
        "unread_count": 0,
    }
    await db.zalo_threads.insert_one(doc)
    publish_inbox_event({"type": "thread_updated", "account_id": account_id, "thread_id": thread_id})


async def enqueue_survey_zalo_message(
    db,
    student_name: str,
    phone: str,
    campaign_id: str = "",
    source: str = "survey",
    interested_majors: Optional[List[str]] = None,
) -> None:
    try:
        cfg = await get_zalo_config(db)
        auto_enabled = bool(cfg.get("enabled"))
        clean_majors = [str(m).strip() for m in (interested_majors or []) if str(m).strip()]
        await sync_survey_student_to_inbox(
            db=db,
            student_name=student_name,
            phone=phone,
            interested_majors=clean_majors,
            create_placeholder=not auto_enabled,
        )
        if not auto_enabled:
            return
        norm_phone = normalize_vn_phone(phone)
        if len(norm_phone) < 9:
            return

        # Chống gửi trùng: nếu SĐT đã từng được bot gửi tin thành công (không tính test) hoặc đang chờ trong hàng đợi thì bỏ qua
        dup_query: Dict[str, Any] = {
            "phone": norm_phone,
            "status": "sent",
            "source": {"$ne": "test"},
        }
        if await db.zalo_logs.find_one(dup_query):
            return
        if await db.zalo_queue.find_one({"phone": norm_phone, "status": "pending"}):
            return

        await db.zalo_queue.insert_one({
            "id": str(uuid.uuid4()),
            "student_name": (student_name or "").strip() or "bạn",
            "phone": norm_phone,
            "campaign_id": campaign_id or "",
            "source": source,
            "interested_majors": clean_majors,
            "status": "pending",
            "created_at": datetime.now(timezone.utc),
        })
    except Exception as e:
        logger.warning(f"Failed to enqueue Zalo message for {phone}: {e}")


async def _zalo_worker_loop():
    logger.info("[ZaloWorker] Background queue worker started.")
    while True:
        try:
            db = get_database()
            if db is None:
                await asyncio.sleep(5)
                continue
            cfg = await get_zalo_config(db)
            if not cfg.get("enabled"):
                await asyncio.sleep(5)
                continue

            item = await db.zalo_queue.find_one({"status": "pending"}, sort=[("created_at", 1)])
            if not item:
                await asyncio.sleep(5)
                continue

            try:
                res = await send_via_bot(
                    db=db,
                    phone=item["phone"],
                    student_name=item.get("student_name", ""),
                    campaign_id=item.get("campaign_id", ""),
                    source=item.get("source", "survey"),
                    interested_majors=item.get("interested_majors"),
                )
                await db.zalo_queue.update_one(
                    {"id": item["id"]},
                    {"$set": {
                        "status": "done" if res.get("success") else "failed",
                        "processed_at": datetime.now(timezone.utc),
                    }},
                )
                if res.get("success") and item.get("phone"):
                    norm_p = normalize_vn_phone(item["phone"])
                    await db.zalo_threads.delete_many({
                        "account_id": "pending",
                        "phone": {"$in": [item["phone"], norm_p]},
                    })
            except Exception as send_err:
                logger.warning(f"[ZaloWorker] Send skipped ({item['phone']}): {send_err}")
                await asyncio.sleep(10)
                continue

            # Giãn cách ngẫu nhiên chống khóa nick
            d_min = max(5, int(cfg.get("delay_min", 25)))
            d_max = max(d_min, int(cfg.get("delay_max", 55)))
            await asyncio.sleep(random.randint(d_min, d_max))
        except asyncio.CancelledError:
            break
        except Exception as e:
            logger.warning(f"[ZaloWorker] Loop error: {e}")
            await asyncio.sleep(10)


def start_zalo_worker():
    global _worker_task, _shutting_down
    _shutting_down = False
    if _worker_task is None or _worker_task.done():
        _worker_task = asyncio.create_task(_zalo_worker_loop())


def stop_zalo_worker():
    global _worker_task, _shutting_down, _http_client
    _shutting_down = True
    # Đánh thức và đóng ngay toàn bộ kết nối SSE đang mở
    for q in list(_inbox_subscribers):
        try:
            q.put_nowait(None)
        except asyncio.QueueFull:
            pass
    if _worker_task and not _worker_task.done():
        _worker_task.cancel()
    if _http_client and not _http_client.is_closed:
        try:
            asyncio.create_task(_http_client.aclose())
        except Exception:
            pass


async def _is_survey_contact(db, phone: str = "", recipient_uid: str = "") -> bool:
    """Kiểm tra người liên hệ có thuộc danh sách phiếu khảo sát (campaign_waypoints / campaigns / waypoints / zalo_logs) hay không."""
    clean_phone = normalize_vn_phone(phone) if phone else ""
    if clean_phone:
        local_phone = "0" + clean_phone[2:] if clean_phone.startswith("84") else clean_phone
        phone_variants = list({p for p in [clean_phone, local_phone, phone.strip()] if p})
        ticket_query = {
            "is_deleted": {"$ne": True},
            "tickets": {
                "$elemMatch": {
                    "phone": {"$in": phone_variants},
                    "is_deleted": {"$ne": True},
                }
            },
        }
        if await db.campaign_waypoints.find_one(ticket_query, {"_id": 1}):
            return True
        if await db.campaigns.find_one(ticket_query, {"_id": 1}):
            return True
        if await db.waypoints.find_one(ticket_query, {"_id": 1}):
            return True
        if await db.admission_trips.find_one(ticket_query, {"_id": 1}):
            return True
    if recipient_uid:
        log_match = await db.zalo_logs.find_one(
            {"recipient_uid": str(recipient_uid)},
            {"_id": 0, "phone": 1, "campaign_id": 1, "source": 1},
        )
        if log_match:
            if log_match.get("phone") and await _is_survey_contact(db, phone=str(log_match.get("phone"))):
                return True
            if log_match.get("campaign_id") or log_match.get("source") in (
                "qr_survey", "QR_ONLINE", "google_form", "GOOGLE_FORM_API",
                "GOOGLE_FORM_WEBHOOK", "GOOGLE_SHEET_IMPORT", "survey",
                "PAPER_SCAN", "manual_inbox", "test",
            ):
                return True
    return False


async def handle_incoming_zalo_webhook(db, payload: Dict[str, Any]) -> Dict[str, Any]:
    account_id = str(payload.get("account_id") or "")
    thread_id = str(payload.get("thread_id") or "")
    if not account_id or not thread_id:
        return {"ignored": True, "reason": "missing_ids"}

    is_self = bool(payload.get("is_self", False))

    # Chỉ nhận tin nhắn từ người có trong danh sách phiếu khảo sát (tránh tin riêng tư)
    thread = await db.zalo_threads.find_one({"account_id": account_id, "thread_id": thread_id})
    if not thread:
        log_match = await db.zalo_logs.find_one({"account_id": account_id, "recipient_uid": thread_id})
        if not log_match:
            return {"ignored": True, "reason": "not_in_surveys"}
        in_surveys = await _is_survey_contact(db, phone=str(log_match.get("phone") or ""), recipient_uid=thread_id)
        if not in_surveys:
            return {"ignored": True, "reason": "not_in_surveys"}
        thread = {
            "account_id": account_id,
            "account_name": str(payload.get("account_name") or log_match.get("account_name") or account_id),
            "thread_id": thread_id,
            "student_name": log_match.get("student_name") or str(payload.get("sender_name") or "Học sinh"),
            "phone": log_match.get("phone") or "",
            "avatar": "",
            "unread_count": 0,
        }
    elif not is_self:
        # Nếu thread đã được Admin mở chủ động (manual_inbox / from_survey) thì luôn nhận tin nhắn phản hồi
        if not (thread.get("from_survey") or thread.get("manual_inbox")):
            in_surveys = await _is_survey_contact(db, phone=str(thread.get("phone") or ""), recipient_uid=thread_id)
            if not in_surveys:
                return {"ignored": True, "reason": "not_in_surveys"}

    msg_id = str(payload.get("msg_id") or "")
    zalo_meta = payload.get("zalo_meta")
    quote_info = payload.get("quote")
    is_self = bool(payload.get("is_self", False))
    text = str(payload.get("text") or "").strip()
    media_url = str(payload.get("media_url") or "")
    thumb_url = str(payload.get("thumb_url") or "")
    msg_type = str(payload.get("msg_type") or "webchat")
    ts_ms = payload.get("timestamp_ms")
    try:
        created_at = datetime.fromtimestamp(float(ts_ms) / 1000.0, tz=timezone.utc) if ts_ms else datetime.now(timezone.utc)
    except Exception:
        created_at = datetime.now(timezone.utc)

    raw_msg_doc = {
        "id": str(uuid.uuid4()),
        "account_id": account_id,
        "account_uid": str(payload.get("account_uid") or thread.get("account_uid") or ""),
        "thread_id": thread_id,
        "msg_id": msg_id,
        "direction": "out" if is_self else "in",
        "sender_name": str(payload.get("sender_name") or (thread.get("account_name") if is_self else thread.get("student_name")) or ""),
        "msg_type": msg_type,
        "text": text or "[Tin nhắn]",
        "media_url": media_url,
        "thumb_url": thumb_url,
        "seen_meta": payload.get("seen_meta") if not is_self else None,
        "zalo_meta": zalo_meta,
        "quote": quote_info,
        "seen_sent": bool(is_self),
        "created_at": created_at,
    }
    saved_doc, is_new, merged_fields = await _upsert_zalo_message(db, raw_msg_doc)
    if not is_new:
        if merged_fields:
            publish_inbox_event({
                "type": "message_updated",
                "account_id": account_id,
                "thread_id": thread_id,
                "message_id": saved_doc.get("id"),
                "msg_id": saved_doc.get("msg_id"),
                "zalo_meta": saved_doc.get("zalo_meta"),
                "media_url": saved_doc.get("media_url"),
                "thumb_url": saved_doc.get("thumb_url"),
                "quote": saved_doc.get("quote"),
            })
        return {"ignored": True, "reason": "duplicate"}

    upd_set: Dict[str, Any] = {
        "account_name": str(payload.get("account_name") or thread.get("account_name") or account_id),
        "account_uid": str(payload.get("account_uid") or thread.get("account_uid") or ""),
        "last_message": saved_doc["text"],
        "last_message_at": created_at,
    }
    if not is_self and payload.get("sender_name"):
        upd_set["student_name"] = thread.get("student_name") or str(payload.get("sender_name"))

    await db.zalo_threads.update_one(
        {"account_id": account_id, "thread_id": thread_id},
        {
            "$set": upd_set,
            "$setOnInsert": {
                "phone": thread.get("phone") or "",
                "avatar": thread.get("avatar") or "",
            },
            "$inc": {"unread_count": 0 if is_self else 1},
        },
        upsert=True,
    )
    msg_out = dict(saved_doc)
    if isinstance(msg_out.get("created_at"), datetime):
        msg_out["created_at"] = msg_out["created_at"].isoformat()
    publish_inbox_event({
        "type": "new_message",
        "account_id": account_id,
        "thread_id": thread_id,
        "is_self": is_self,
        "message": msg_out,
    })
    return {"success": True, "id": saved_doc["id"]}


async def list_inbox_threads(db, limit: int = 100) -> Dict[str, Any]:
    docs = await db.zalo_threads.find(
        {"$or": [{"last_message": {"$nin": ["", None]}}, {"unread_count": {"$gt": 0}}, {"from_survey": True}]},
        {"_id": 0},
    ).sort("last_message_at", -1).to_list(length=limit)

    # Lọc bỏ các thread tạm (phone:* / pending) chưa có tin nhắn mà SĐT đã bị Zalo báo "Không tìm thấy"
    unresolved_phones = list({
        normalize_vn_phone(d.get("phone") or "")
        for d in docs
        if (str(d.get("thread_id") or "").startswith("phone:") or d.get("account_id") == "pending")
        and not str(d.get("last_message") or "").strip()
        and int(d.get("unread_count") or 0) <= 0
        and normalize_vn_phone(d.get("phone") or "")
    })
    not_found_phones: set = set()
    if unresolved_phones:
        recent_logs = await db.zalo_logs.find(
            {"phone": {"$in": unresolved_phones}},
            {"_id": 0, "phone": 1, "status": 1, "error": 1, "created_at": 1},
        ).sort("created_at", -1).to_list(length=max(50, len(unresolved_phones) * 5))
        latest_by_phone: Dict[str, Dict[str, Any]] = {}
        for lg in recent_logs:
            p = normalize_vn_phone(lg.get("phone") or "")
            if p and p not in latest_by_phone:
                latest_by_phone[p] = lg
        for p, lg in latest_by_phone.items():
            if lg.get("status") == "failed" and _is_not_found_error("", str(lg.get("error") or "")):
                not_found_phones.add(p)

    filtered_docs = []
    unread_total = 0
    for d in docs:
        is_placeholder = str(d.get("thread_id") or "").startswith("phone:") or d.get("account_id") == "pending"
        is_empty_thread = not str(d.get("last_message") or "").strip() and int(d.get("unread_count") or 0) <= 0
        norm_p = normalize_vn_phone(d.get("phone") or "")
        if is_placeholder and is_empty_thread and norm_p in not_found_phones:
            continue
        unread_total += int(d.get("unread_count", 0))
        if d.get("last_message_at"):
            d["last_message_at"] = d["last_message_at"].isoformat()
        filtered_docs.append(d)
    return {"success": True, "threads": filtered_docs, "unread_total": unread_total}


async def get_thread_messages(db, account_id: str, thread_id: str, limit: int = 200, mark_read: bool = True) -> Dict[str, Any]:
    raw_docs = await db.zalo_messages.find(
        {"account_id": account_id, "thread_id": thread_id},
        {"_id": 0, "seen_meta": 0},
    ).sort("created_at", 1).to_list(length=limit)
    # Bảo vệ chống trùng theo msg_id (ưu tiên gộp giữ bản có zalo_meta/media_url)
    docs: List[Dict[str, Any]] = []
    by_msg_id: Dict[str, int] = {}
    for d in raw_docs:
        if d.get("created_at") and isinstance(d["created_at"], datetime):
            d["created_at"] = d["created_at"].isoformat()
        mid = str(d.get("msg_id") or "").strip()
        if mid and mid in by_msg_id:
            prev = docs[by_msg_id[mid]]
            for field in ("zalo_meta", "media_url", "thumb_url", "quote"):
                if d.get(field) and not prev.get(field):
                    prev[field] = d[field]
            continue
        if mid:
            by_msg_id[mid] = len(docs)
        docs.append(d)
    if mark_read:
        await db.zalo_threads.update_one(
            {"account_id": account_id, "thread_id": thread_id},
            {"$set": {"unread_count": 0}},
        )
        publish_inbox_event({
            "type": "thread_read",
            "account_id": account_id,
            "thread_id": thread_id,
        })
        # Gửi sự kiện "Đã xem" lên Zalo để đồng bộ trạng thái đã đọc trên điện thoại
        unseen = await db.zalo_messages.find(
            {
                "account_id": account_id,
                "thread_id": thread_id,
                "direction": "in",
                "seen_sent": {"$ne": True},
                "seen_meta": {"$ne": None},
            },
            {"_id": 0, "id": 1, "seen_meta": 1},
        ).sort("created_at", -1).to_list(length=15)
        seen_metas = [u["seen_meta"] for u in unseen if u.get("seen_meta")]
        if seen_metas:
            try:
                resp = await _get_client().post(
                    f"{ZALO_BOT_URL}/seen",
                    json={"account_id": account_id, "messages": seen_metas},
                    timeout=5.0,
                )
                if resp.status_code == 200:
                    await db.zalo_messages.update_many(
                        {"id": {"$in": [u["id"] for u in unseen]}},
                        {"$set": {"seen_sent": True}},
                    )
            except Exception:
                pass
    return {"success": True, "messages": docs}


async def get_zalo_stickers(account_id: str = "", keyword: str = "chào") -> Dict[str, Any]:
    try:
        resp = await _get_client().get(
            f"{ZALO_BOT_URL}/stickers",
            params={"account_id": account_id, "keyword": keyword or "chào"},
        )
        data = resp.json()
        if resp.status_code == 200 and data.get("success"):
            return data
        return {"success": False, "stickers": [], "detail": data.get("detail") or "Không tải được sticker."}
    except Exception as e:
        return {"success": False, "stickers": [], "detail": str(e)}


async def reply_inbox_thread(
    db,
    account_id: str,
    thread_id: str,
    message: str = "",
    file_base64: Optional[str] = None,
    file_name: Optional[str] = None,
    file_mime: Optional[str] = None,
    sticker: Optional[Dict[str, Any]] = None,
    quote_message_id: Optional[str] = None,
) -> Dict[str, Any]:
    text = (message or "").strip()
    if not text and not file_base64 and not sticker:
        raise ValueError("Nội dung tin nhắn không được để trống.")
    thread = await db.zalo_threads.find_one({"account_id": account_id, "thread_id": thread_id})
    phone = thread.get("phone", "") if thread else ""
    acc_name = thread.get("account_name", account_id) if thread else account_id
    acc_uid = thread.get("account_uid", "") if thread else ""

    # Nếu account_id cũ không còn online nhưng có phiên mới cùng account_uid -> tự nối sang phiên mới
    send_account_id = account_id
    bot_res = await fetch_bot_accounts()
    if not bot_res.get("service_online"):
        raise ValueError("Dịch vụ zalo-bot chưa chạy. Hãy khởi động `zalo-bot` trước khi gửi tin.")
    connected = [a for a in bot_res.get("accounts", []) if a.get("status") == "connected"]
    if account_id == "pending" and connected:
        matched = connected[0]
        send_account_id = matched["account_id"]
        acc_name = matched.get("display_name") or send_account_id
        acc_uid = str(matched.get("uid") or "")
        if thread:
            await db.zalo_threads.update_one(
                {"_id": thread["_id"]},
                {"$set": {"account_id": send_account_id, "account_name": acc_name, "account_uid": acc_uid}},
            )
    elif not any(a["account_id"] == account_id for a in connected) and acc_uid:
        matched = next((a for a in connected if str(a.get("uid") or "") == acc_uid), None)
        if matched:
            send_account_id = matched["account_id"]
            acc_name = matched.get("display_name") or send_account_id
            await _relink_threads_by_uid(db, send_account_id, acc_uid, acc_name)
    if not any(a["account_id"] == send_account_id for a in connected):
        raise ValueError(
            f'Tài khoản Zalo "{acc_name}" đã đăng xuất hoặc mất phiên kết nối. Vui lòng kiểm tra hoặc đăng nhập lại ở tab Cấu hình.'
        )

    send_payload: Dict[str, Any] = {
        "account_id": send_account_id,
        "phone": phone,
        "recipient_uid": "" if str(thread_id).startswith("phone:") else thread_id,
        "message": text,
    }
    if sticker and sticker.get("id"):
        send_payload["sticker"] = sticker
    elif file_base64 and file_name:
        send_payload["file_base64"] = file_base64
        send_payload["file_name"] = file_name

    quote_doc: Optional[Dict[str, Any]] = None
    if quote_message_id:
        q_msg = await db.zalo_messages.find_one(
            {"id": quote_message_id, "account_id": send_account_id, "thread_id": thread_id}
        )
        if not q_msg and send_account_id != account_id:
            q_msg = await db.zalo_messages.find_one(
                {"id": quote_message_id, "account_id": account_id, "thread_id": thread_id}
            )
        if q_msg:
            q_meta = q_msg.get("zalo_meta") or {}
            if q_meta.get("msgId") and q_meta.get("cliMsgId"):
                send_payload["quote"] = q_meta
            quote_doc = {
                "id": q_msg.get("id", ""),
                "msg_id": q_msg.get("msg_id", ""),
                "sender_name": q_msg.get("sender_name", ""),
                "text": q_msg.get("text", ""),
            }

    resp = await _get_client().post(f"{ZALO_BOT_URL}/send", json=send_payload, timeout=60.0)
    data = resp.json()
    if resp.status_code != 200 or not data.get("success"):
        err_code = str(data.get("error_code") or "")
        err_detail = str(data.get("detail") or "Không thể gửi tin nhắn trả lời.")
        if str(thread_id).startswith("phone:") and _is_not_found_error(err_code, err_detail):
            await _remove_unfound_placeholder_threads(db, phone or str(thread_id).removeprefix("phone:"))
        raise ValueError(err_detail)

    msg_type = "webchat"
    display_text = text
    media_url = ""
    thumb_url = ""
    if sticker and sticker.get("id"):
        msg_type = "chat.sticker"
        display_text = "[Sticker]"
        thumb_url = str(sticker.get("url") or "")
        media_url = thumb_url
    elif file_base64 and file_name:
        mime = (file_mime or "").lower()
        if mime.startswith("image/"):
            msg_type = "chat.photo"
            display_text = text or f"[Hình ảnh: {file_name}]"
            try:
                img_bytes = base64.b64decode(file_base64)
                cloud_res = await CloudinaryService.upload_image(
                    img_bytes, file_name, folder="zalo_inbox"
                )
                if cloud_res and cloud_res.get("url"):
                    thumb_url = str(cloud_res["url"])
                    media_url = thumb_url
            except Exception as exc:
                logger.warning(f"Upload zalo_inbox image to Cloudinary failed: {exc}")
            if not media_url and len(file_base64) <= 700_000:
                thumb_url = f"data:{mime};base64,{file_base64}"
                media_url = thumb_url
        elif mime.startswith("video/"):
            msg_type = "chat.video.msg"
            display_text = text or f"[Video: {file_name}]"
        else:
            msg_type = "share.file"
            display_text = text or f"[Tệp: {file_name}]"

    now_msg = datetime.now(timezone.utc)
    resolved_thread_id = thread_id
    returned_uid = str(data.get("recipient_uid") or "").strip()
    if str(thread_id).startswith("phone:") and returned_uid:
        resolved_thread_id = returned_uid
        # Chuyển lịch sử tin nhắn & bản ghi thread từ phone:... sang recipient_uid thật để đồng bộ 2 chiều
        await db.zalo_messages.update_many(
            {"account_id": {"$in": [account_id, send_account_id]}, "thread_id": thread_id},
            {"$set": {"account_id": send_account_id, "thread_id": resolved_thread_id}},
        )
        existing_real = await db.zalo_threads.find_one(
            {"account_id": send_account_id, "thread_id": resolved_thread_id}
        )
        if existing_real:
            await db.zalo_threads.delete_many(
                {"account_id": {"$in": [account_id, send_account_id]}, "thread_id": thread_id}
            )
            await db.zalo_threads.update_one(
                {"_id": existing_real["_id"]},
                {"$set": {
                    "last_message": display_text,
                    "last_message_at": now_msg,
                    "unread_count": 0,
                    "phone": existing_real.get("phone") or phone,
                    "avatar": existing_real.get("avatar") or str(data.get("recipient_avatar") or ""),
                }},
            )
        elif thread:
            await db.zalo_threads.update_one(
                {"_id": thread["_id"]},
                {"$set": {
                    "account_id": send_account_id,
                    "account_name": acc_name,
                    "account_uid": acc_uid,
                    "thread_id": resolved_thread_id,
                    "avatar": thread.get("avatar") or str(data.get("recipient_avatar") or ""),
                    "last_message": display_text,
                    "last_message_at": now_msg,
                    "unread_count": 0,
                }},
            )
    else:
        await db.zalo_threads.update_one(
            {"account_id": send_account_id, "thread_id": resolved_thread_id},
            {"$set": {"last_message": display_text, "last_message_at": now_msg, "unread_count": 0}},
        )

    sent_msg_id = str(data.get("message_id") or "")
    # Ghi tin nhắn theo cơ chế atomic theo (account_id, thread_id, msg_id) để chống trùng khi selfListen webhook về song song
    raw_msg_doc = {
        "id": str(uuid.uuid4()),
        "account_id": send_account_id,
        "account_uid": acc_uid,
        "thread_id": resolved_thread_id,
        "msg_id": sent_msg_id,
        "direction": "out",
        "sender_name": acc_name,
        "msg_type": msg_type,
        "text": display_text,
        "media_url": media_url,
        "thumb_url": thumb_url,
        "quote": quote_doc,
        "created_at": now_msg,
    }
    msg_doc, is_new, merged_fields = await _upsert_zalo_message(db, raw_msg_doc)
    if isinstance(msg_doc.get("created_at"), datetime):
        msg_doc["created_at"] = msg_doc["created_at"].isoformat()

    if is_new:
        publish_inbox_event({
            "type": "new_message",
            "account_id": send_account_id,
            "thread_id": resolved_thread_id,
            "is_self": True,
            "message": msg_doc,
        })
    elif merged_fields:
        publish_inbox_event({
            "type": "message_updated",
            "account_id": send_account_id,
            "thread_id": resolved_thread_id,
            "message_id": msg_doc.get("id"),
            "msg_id": msg_doc.get("msg_id"),
            "zalo_meta": msg_doc.get("zalo_meta"),
            "media_url": msg_doc.get("media_url"),
            "thumb_url": msg_doc.get("thumb_url"),
            "quote": msg_doc.get("quote"),
        })
    return {
        "success": True,
        "account_id": send_account_id,
        "thread_id": resolved_thread_id,
        "message": msg_doc,
    }


async def recall_inbox_message(
    db,
    account_id: str,
    thread_id: str,
    message_id: str,
) -> Dict[str, Any]:
    msg = await db.zalo_messages.find_one({"id": message_id, "thread_id": thread_id})
    if not msg:
        raise ValueError("Không tìm thấy tin nhắn cần thu hồi.")
    if msg.get("direction") != "out":
        raise ValueError("Chỉ có thể thu hồi tin nhắn do bạn gửi.")
    if msg.get("is_recalled"):
        return {"success": True, "already_recalled": True}

    zalo_meta = msg.get("zalo_meta") or {}
    msg_id = str(zalo_meta.get("msgId") or msg.get("msg_id") or "")
    cli_msg_id = str(zalo_meta.get("cliMsgId") or "")
    if not msg_id or not cli_msg_id:
        raise ValueError("Tin nhắn chưa đồng bộ đủ mã Zalo (cliMsgId) để thu hồi.")

    send_account_id = msg.get("account_id") or account_id
    acc_uid = msg.get("account_uid") or ""
    bot_res = await fetch_bot_accounts()
    if bot_res.get("service_online"):
        connected = [a for a in bot_res.get("accounts", []) if a.get("status") == "connected"]
        if not any(a["account_id"] == send_account_id for a in connected) and acc_uid:
            matched = next((a for a in connected if str(a.get("uid") or "") == acc_uid), None)
            if matched:
                send_account_id = matched["account_id"]

    resp = await _get_client().post(
        f"{ZALO_BOT_URL}/undo",
        json={
            "account_id": send_account_id,
            "thread_id": thread_id,
            "msg_id": msg_id,
            "cli_msg_id": cli_msg_id,
        },
        timeout=20.0,
    )
    data = resp.json()
    if resp.status_code != 200 or not data.get("success"):
        raise ValueError(data.get("detail") or "Không thể thu hồi tin nhắn trên Zalo.")

    recalled_text = "Tin nhắn đã được thu hồi"
    await db.zalo_messages.update_one(
        {"_id": msg["_id"]},
        {"$set": {"is_recalled": True, "text": recalled_text, "media_url": "", "thumb_url": ""}},
    )
    publish_inbox_event({
        "type": "message_recalled",
        "account_id": msg.get("account_id") or account_id,
        "thread_id": thread_id,
        "message_id": message_id,
        "text": recalled_text,
    })
    return {"success": True, "message_id": message_id}


async def check_bot_account_status(account_id: str) -> Dict[str, Any]:
    try:
        resp = await _get_client().post(f"{ZALO_BOT_URL}/accounts/{account_id}/check-status", timeout=15.0)
        data = resp.json()
        if resp.status_code != 200 or not data.get("success"):
            raise ValueError(data.get("detail") or "Không thể kiểm tra trạng thái tài khoản.")
        return data
    except httpx.ConnectError:
        raise ValueError("Dịch vụ zalo-bot chưa chạy.")


async def find_zalo_user_by_phone(db, phone: str, account_id: Optional[str] = None) -> Dict[str, Any]:
    bot_res = await fetch_bot_accounts()
    if not bot_res.get("service_online"):
        raise ValueError("Dịch vụ zalo-bot chưa chạy.")
    connected = [a for a in bot_res.get("accounts", []) if a.get("status") == "connected"]
    if not connected:
        raise ValueError("Chưa có nick Zalo nào đang kết nối để tìm kiếm.")
    target_acc = None
    if account_id and account_id != "all":
        target_acc = next((a for a in connected if a["account_id"] == account_id), None)
        if not target_acc:
            raise ValueError("Nick Zalo đang chọn đã mất kết nối. Hãy chọn nick khác hoặc đăng nhập lại.")
    else:
        target_acc = connected[0]

    try:
        resp = await _get_client().post(
            f"{ZALO_BOT_URL}/find-user",
            json={"account_id": target_acc["account_id"], "phone": phone},
            timeout=15.0,
        )
        data = resp.json()
        if resp.status_code != 200 or not data.get("success"):
            raise ValueError(data.get("detail") or "Không thể tìm kiếm số điện thoại trên Zalo.")
        if data.get("found") and data.get("user"):
            uid = str(data["user"]["uid"])
            existing = await db.zalo_threads.find_one(
                {"account_id": data["account_id"], "thread_id": uid},
                {"_id": 0},
            )
            data["existing_thread"] = bool(existing)
        return data
    except httpx.ConnectError:
        raise ValueError("Dịch vụ zalo-bot chưa chạy.")


async def open_or_create_inbox_thread(
    db,
    account_id: str,
    thread_id: str,
    student_name: str,
    phone: str,
    avatar: str = "",
) -> Dict[str, Any]:
    bot_res = await fetch_bot_accounts()
    acc_obj = next((a for a in bot_res.get("accounts", []) if a["account_id"] == account_id), None)
    acc_name = (acc_obj or {}).get("display_name") or account_id
    acc_uid = str((acc_obj or {}).get("uid") or "")
    now_dt = datetime.now(timezone.utc)
    existing = await db.zalo_threads.find_one({"account_id": account_id, "thread_id": thread_id})
    if not existing:
        doc = {
            "account_id": account_id,
            "account_uid": acc_uid,
            "account_name": acc_name,
            "thread_id": thread_id,
            "student_name": student_name or phone,
            "phone": phone,
            "avatar": avatar,
            "manual_inbox": True,
            "last_message": "",
            "last_message_at": now_dt,
            "unread_count": 0,
        }
        await db.zalo_threads.insert_one(doc)
        doc.pop("_id", None)
        doc["last_message_at"] = now_dt.isoformat()
        return {"success": True, "thread": doc}
    upd: Dict[str, Any] = {"manual_inbox": True}
    if avatar and not existing.get("avatar"):
        upd["avatar"] = avatar
    if student_name and not existing.get("student_name"):
        upd["student_name"] = student_name
    if phone and not existing.get("phone"):
        upd["phone"] = phone
    if upd:
        await db.zalo_threads.update_one({"_id": existing["_id"]}, {"$set": upd})
    existing.pop("_id", None)
    if existing.get("last_message_at"):
        existing["last_message_at"] = existing["last_message_at"].isoformat()
    return {"success": True, "thread": existing}


async def get_inbox_unread_total(db) -> Dict[str, Any]:
    pipeline = [
        {"$match": {"unread_count": {"$gt": 0}}},
        {"$group": {"_id": None, "total": {"$sum": "$unread_count"}}},
    ]
    res = await db.zalo_threads.aggregate(pipeline).to_list(length=1)
    unread_total = int(res[0]["total"]) if res else 0
    return {"success": True, "unread_total": unread_total}


async def rename_inbox_thread(
    db,
    account_id: str,
    thread_id: str,
    new_name: str,
) -> Dict[str, Any]:
    clean_name = (new_name or "").strip()
    if not clean_name:
        raise ValueError("Vui lòng nhập tên mới.")

    thread = await db.zalo_threads.find_one({"account_id": account_id, "thread_id": thread_id})
    if not thread:
        raise ValueError("Không tìm thấy cuộc trò chuyện.")

    await db.zalo_threads.update_one(
        {"_id": thread["_id"]},
        {"$set": {"student_name": clean_name}},
    )

    zalo_synced = False
    zalo_sync_note = ""
    try:
        resp = await _get_client().post(
            f"{ZALO_BOT_URL}/friends/alias",
            json={"account_id": account_id, "friend_id": thread_id, "alias": clean_name},
            timeout=10.0,
        )
        data = resp.json()
        if resp.status_code == 200 and data.get("success"):
            zalo_synced = True
            zalo_sync_note = "Đã đổi tên trên web và đồng bộ biệt danh sang Zalo."
        else:
            zalo_sync_note = data.get("detail") or "Đã đổi tên trên web (Zalo chưa kết bạn nên chỉ lưu trên web)."
    except Exception:
        zalo_sync_note = "Đã đổi tên trên web (chưa kết nối zalo-bot để đồng bộ sang app Zalo)."

    publish_inbox_event({
        "type": "thread_renamed",
        "account_id": account_id,
        "thread_id": thread_id,
        "student_name": clean_name,
    })

    return {
        "success": True,
        "student_name": clean_name,
        "zalo_synced": zalo_synced,
        "message": zalo_sync_note,
    }
