"""
Google OAuth 2.0 & Google Drive / Forms API Sync Service
- Lưu token mã hóa đối xứng có xác thực (thuần Python stdlib, không cần thêm dependency ngoài) vào `users.google_oauth`
- Đọc danh sách Google Form từ Google Drive
- Đồng bộ đầy đủ 100% câu hỏi & câu trả lời với cơ chế chống trùng 3 lớp + phân bổ điểm trường 4 tầng ưu tiên
"""

import asyncio
import base64
import hashlib
import hmac
import logging
import re
import secrets
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Set, Tuple
from urllib.parse import urlencode

import httpx
import jwt

from app.core.config import settings
from app.services.school_counter_service import increment_school_tickets

logger = logging.getLogger(__name__)

GOOGLE_OAUTH_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo"
GOOGLE_DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files"
GOOGLE_FORMS_API_BASE = "https://forms.googleapis.com/v1/forms"
GOOGLE_SHEETS_API_BASE = "https://sheets.googleapis.com/v4/spreadsheets"

GOOGLE_SCOPES = [
    "https://www.googleapis.com/auth/drive.readonly",
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/forms.body.readonly",
    "https://www.googleapis.com/auth/forms.responses.readonly",
    "https://www.googleapis.com/auth/userinfo.email",
]

VN_TZ = timezone(timedelta(hours=7))

# Cooldown & Lock chống đồng bộ Google Form trùng song song theo từng chiến dịch
_sync_cooldown_map: Dict[str, float] = {}
_sync_campaign_locks: Dict[str, asyncio.Lock] = {}


def _get_campaign_sync_lock(camp_id: str) -> asyncio.Lock:
    lock = _sync_campaign_locks.get(camp_id)
    if lock is None:
        lock = asyncio.Lock()
        _sync_campaign_locks[camp_id] = lock
    return lock

# Cache danh sách thư mục / form Drive trong 60s để mở thư mục tức thì
_drive_list_cache: Dict[str, Tuple[float, List[Dict[str, Any]]]] = {}
_DRIVE_CACHE_TTL_SECONDS = 60.0

# Cache ID thư mục đã tìm/tạo trong 5 phút để xuất Google Sheets nhanh hơn
_drive_folder_cache: Dict[str, Tuple[float, str]] = {}
_DRIVE_FOLDER_CACHE_TTL = 300.0

# Tái sử dụng kết nối Keep-Alive tới Google APIs (tránh TLS handshake lại mỗi lần click thư mục)
_google_http_client: Optional[httpx.AsyncClient] = None


def _get_google_http_client() -> httpx.AsyncClient:
    global _google_http_client
    if _google_http_client is None or _google_http_client.is_closed:
        _google_http_client = httpx.AsyncClient(
            timeout=15.0,
            limits=httpx.Limits(max_keepalive_connections=10, max_connections=20),
        )
    return _google_http_client


# =========================================================================
# 1. MÃ HÓA / GIẢI MÃ TOKEN THUẦN STDLIB (HMAC-SHA256 + SHA256-CTR)
# =========================================================================

def _derive_keys() -> Tuple[bytes, bytes]:
    master = (settings.SECRET_KEY or "irs-default-secret").encode("utf-8")
    enc_key = hashlib.sha256(master + b":google_oauth_enc_v1").digest()
    mac_key = hashlib.sha256(master + b":google_oauth_mac_v1").digest()
    return enc_key, mac_key


def _keystream(enc_key: bytes, nonce: bytes, length: int) -> bytes:
    out = bytearray()
    counter = 0
    while len(out) < length:
        block = hashlib.sha256(enc_key + nonce + counter.to_bytes(4, "big")).digest()
        out.extend(block)
        counter += 1
    return bytes(out[:length])


def encrypt_token(plaintext: str) -> str:
    if not plaintext:
        return ""
    enc_key, mac_key = _derive_keys()
    raw = plaintext.encode("utf-8")
    nonce = secrets.token_bytes(16)
    ks = _keystream(enc_key, nonce, len(raw))
    ciphertext = bytes(a ^ b for a, b in zip(raw, ks))
    tag = hmac.new(mac_key, nonce + ciphertext, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(nonce + tag + ciphertext).decode("ascii")


def decrypt_token(encoded: str) -> str:
    if not encoded:
        return ""
    enc_key, mac_key = _derive_keys()
    blob = base64.urlsafe_b64decode(encoded.encode("ascii"))
    if len(blob) < 48:
        raise ValueError("Invalid encrypted token payload")
    nonce = blob[:16]
    tag = blob[16:48]
    ciphertext = blob[48:]
    expected_tag = hmac.new(mac_key, nonce + ciphertext, hashlib.sha256).digest()
    if not hmac.compare_digest(tag, expected_tag):
        raise ValueError("Token integrity check failed")
    ks = _keystream(enc_key, nonce, len(ciphertext))
    plaintext = bytes(a ^ b for a, b in zip(ciphertext, ks))
    return plaintext.decode("utf-8")


# =========================================================================
# 2. OAUTH 2.0 FLOW & TOKEN MANAGEMENT (LƯU TRONG `users.google_oauth`)
# =========================================================================

def is_google_oauth_configured() -> bool:
    return bool(settings.GOOGLE_CLIENT_ID.strip() and settings.GOOGLE_CLIENT_SECRET.strip())


def build_oauth_authorize_url(user_id: str) -> str:
    if not is_google_oauth_configured():
        raise ValueError("Chưa cấu hình GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET trong backend/.env.")

    state_payload = {
        "sub": str(user_id),
        "purpose": "google_oauth_connect",
        "exp": datetime.now(timezone.utc) + timedelta(minutes=15),
    }
    state = jwt.encode(state_payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)

    params = {
        "client_id": settings.GOOGLE_CLIENT_ID.strip(),
        "redirect_uri": settings.GOOGLE_REDIRECT_URI.strip(),
        "response_type": "code",
        "scope": " ".join(GOOGLE_SCOPES),
        "access_type": "offline",
        "prompt": "consent",
        "include_granted_scopes": "true",
        "state": state,
    }
    return f"{GOOGLE_OAUTH_AUTH_URL}?{urlencode(params)}"


def verify_oauth_state(state: str) -> str:
    payload = jwt.decode(state, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
    if payload.get("purpose") != "google_oauth_connect" or not payload.get("sub"):
        raise ValueError("Invalid OAuth state")
    return str(payload["sub"])


async def exchange_code_for_tokens(code: str) -> Dict[str, Any]:
    data = {
        "code": code,
        "client_id": settings.GOOGLE_CLIENT_ID.strip(),
        "client_secret": settings.GOOGLE_CLIENT_SECRET.strip(),
        "redirect_uri": settings.GOOGLE_REDIRECT_URI.strip(),
        "grant_type": "authorization_code",
    }
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(GOOGLE_OAUTH_TOKEN_URL, data=data)
        if resp.status_code != 200:
            logger.error(f"Google OAuth token exchange failed: {resp.status_code} {resp.text}")
            raise ValueError("Không thể đổi mã xác thực với Google. Vui lòng kiểm tra GOOGLE_REDIRECT_URI.")
        return resp.json()


async def fetch_google_user_email(access_token: str) -> str:
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.get(
            GOOGLE_USERINFO_URL,
            headers={"Authorization": f"Bearer {access_token}"}
        )
        if resp.status_code == 200:
            return (resp.json().get("email") or "").strip()
    return ""


async def save_user_google_tokens(
    db,
    user_id: str,
    google_email: str,
    access_token: str,
    refresh_token: Optional[str],
    expires_in: int = 3600
) -> None:
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(seconds=max(60, int(expires_in or 3600)))

    user = await db.users.find_one({"id": user_id})
    existing_oauth = (user or {}).get("google_oauth") or {}

    refresh_enc = encrypt_token(refresh_token) if refresh_token else existing_oauth.get("refresh_token_enc", "")

    google_oauth_doc = {
        "connected": True,
        "google_email": google_email or existing_oauth.get("google_email", ""),
        "access_token_enc": encrypt_token(access_token),
        "refresh_token_enc": refresh_enc,
        "expires_at": expires_at,
        "connected_at": existing_oauth.get("connected_at") or now,
        "updated_at": now,
        "export_folder_id": existing_oauth.get("export_folder_id") or "",
        "export_folder_name": existing_oauth.get("export_folder_name") or "",
    }
    await db.users.update_one(
        {"id": user_id},
        {"$set": {"google_oauth": google_oauth_doc, "updated_at": now}}
    )


async def get_user_google_status(db, user_id: str) -> Dict[str, Any]:
    configured = is_google_oauth_configured()
    user = await db.users.find_one({"id": user_id}, {"google_oauth": 1})
    oauth = (user or {}).get("google_oauth") or {}
    connected = bool(oauth.get("connected") and (oauth.get("access_token_enc") or oauth.get("refresh_token_enc")))
    return {
        "configured": configured,
        "connected": connected,
        "google_email": oauth.get("google_email") if connected else None,
        "connected_at": oauth.get("connected_at").isoformat() if connected and isinstance(oauth.get("connected_at"), datetime) else None,
        "export_folder_id": oauth.get("export_folder_id") or "" if connected else "",
        "export_folder_name": oauth.get("export_folder_name") or "" if connected else "",
    }


async def disconnect_user_google(db, user_id: str) -> None:
    await db.users.update_one(
        {"id": user_id},
        {"$unset": {"google_oauth": ""}, "$set": {"updated_at": datetime.now(timezone.utc)}}
    )
    # Xóa sạch cache thư mục/danh sách Google Drive gắn với user này
    prefix = f"{user_id}::"
    for k in list(_drive_folder_cache.keys()):
        if k.startswith(prefix):
            _drive_folder_cache.pop(k, None)
    for k in list(_drive_list_cache.keys()):
        if k.startswith(prefix) or user_id in k:
            _drive_list_cache.pop(k, None)


async def get_valid_access_token(db, user_id: str) -> Optional[str]:
    user = await db.users.find_one({"id": user_id}, {"google_oauth": 1})
    oauth = (user or {}).get("google_oauth") or {}
    if not oauth.get("connected"):
        return None

    now = datetime.now(timezone.utc)
    expires_at = oauth.get("expires_at")
    if isinstance(expires_at, str):
        try:
            expires_at = datetime.fromisoformat(expires_at.replace("Z", "+00:00"))
        except Exception:
            expires_at = None
    if isinstance(expires_at, datetime) and expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)

    # Còn hạn > 90 giây -> dùng luôn access_token hiện tại
    if oauth.get("access_token_enc") and expires_at and (expires_at - now).total_seconds() > 90:
        try:
            return decrypt_token(oauth["access_token_enc"])
        except Exception as e:
            logger.warning(f"Failed to decrypt Google access_token for user {user_id}: {e}")

    # Hết hạn -> tự động gia hạn bằng refresh_token
    if not oauth.get("refresh_token_enc"):
        return None
    try:
        refresh_token = decrypt_token(oauth["refresh_token_enc"])
    except Exception as e:
        logger.warning(f"Failed to decrypt Google refresh_token for user {user_id}: {e}")
        return None

    data = {
        "client_id": settings.GOOGLE_CLIENT_ID.strip(),
        "client_secret": settings.GOOGLE_CLIENT_SECRET.strip(),
        "refresh_token": refresh_token,
        "grant_type": "refresh_token",
    }
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(GOOGLE_OAUTH_TOKEN_URL, data=data)
            if resp.status_code != 200:
                logger.warning(f"Google token refresh failed for user {user_id}: {resp.status_code} {resp.text}")
                # Nếu refresh token đã bị thu hồi / hết hạn vĩnh viễn -> đánh dấu connected = False để UI mở lại nút tải Excel & yêu cầu kết nối lại
                if resp.status_code in (400, 401) and ("invalid_grant" in resp.text.lower() or "unauthorized" in resp.text.lower()):
                    await db.users.update_one(
                        {"id": user_id},
                        {"$set": {"google_oauth.connected": False, "updated_at": datetime.now(timezone.utc)}}
                    )
                return None
            token_data = resp.json()
            new_access = token_data.get("access_token")
            if not new_access:
                return None
            await save_user_google_tokens(
                db=db,
                user_id=user_id,
                google_email=oauth.get("google_email", ""),
                access_token=new_access,
                refresh_token=token_data.get("refresh_token"),
                expires_in=int(token_data.get("expires_in", 3600)),
            )
            return new_access
    except Exception as e:
        logger.warning(f"Exception refreshing Google token: {e}")
        return None


# =========================================================================
# 3. GOOGLE DRIVE & GOOGLE FORMS API CLIENT
# =========================================================================

async def list_user_google_forms(
    access_token: str,
    search: str = "",
    folder_id: str = "root",
    cache_owner: str = "",
    force_refresh: bool = False
) -> List[Dict[str, Any]]:
    """
    Duyệt thư mục Google Drive giống File Explorer (có Keep-Alive + Cache 60s):
    - Nếu không nhập từ khóa tìm kiếm: hiển thị toàn bộ Thư mục (Folder) và Google Form nằm trong `folder_id` (mặc định 'root').
    - Nếu có nhập từ khóa tìm kiếm: tìm kiếm toàn bộ Thư mục và Google Form khớp tên trên Drive.
    """
    norm_search = (search or "").strip()
    norm_folder = (folder_id or "root").strip()
    cache_key = f"{cache_owner}|{norm_folder}|{norm_search.lower()}" if cache_owner else ""

    now_ts = time.time()
    if cache_key and not force_refresh:
        cached = _drive_list_cache.get(cache_key)
        if cached and (now_ts - cached[0]) < _DRIVE_CACHE_TTL_SECONDS:
            return cached[1]

    type_filter = "(mimeType='application/vnd.google-apps.folder' or mimeType='application/vnd.google-apps.form')"
    q_parts = [type_filter, "trashed=false"]

    if norm_search:
        safe_q = norm_search.replace("\\", "\\\\").replace("'", "\\'")
        q_parts.append(f"name contains '{safe_q}'")
    else:
        target_folder = norm_folder.replace("'", "\\'")
        q_parts.append(f"'{target_folder}' in parents")

    params = {
        "q": " and ".join(q_parts),
        "orderBy": "folder,name",
        "pageSize": 100,
        "supportsAllDrives": "true",
        "includeItemsFromAllDrives": "true",
        "fields": "files(id,name,mimeType,webViewLink,modifiedTime)",
    }
    client = _get_google_http_client()
    resp = await client.get(
        GOOGLE_DRIVE_FILES_URL,
        params=params,
        headers={"Authorization": f"Bearer {access_token}"}
    )
    if resp.status_code != 200:
        logger.error(f"Google Drive list items failed: {resp.status_code} {resp.text}")
        raise ValueError("Không thể tải danh sách thư mục/biểu mẫu từ Google Drive. Vui lòng thử kết nối lại.")
    files = resp.json().get("files") or []
    result = []
    for f in files:
        fid = f.get("id")
        if not fid:
            continue
        mime = f.get("mimeType") or ""
        is_folder = mime == "application/vnd.google-apps.folder"
        result.append({
            "id": fid,
            "form_id": fid,
            "name": f.get("name") or ("Thư mục không tên" if is_folder else "Google Form không tên"),
            "mime_type": mime,
            "is_folder": is_folder,
            "web_view_link": f.get("webViewLink") or "",
            "modified_time": f.get("modifiedTime") or "",
        })

    if cache_key:
        _drive_list_cache[cache_key] = (now_ts, result)
    return result


async def get_form_structure(access_token: str, form_id: str) -> Dict[str, Any]:
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.get(
            f"{GOOGLE_FORMS_API_BASE}/{form_id}",
            headers={"Authorization": f"Bearer {access_token}"}
        )
        if resp.status_code != 200:
            logger.error(f"Google Forms get structure failed: {resp.status_code} {resp.text}")
            raise ValueError("Không thể đọc cấu trúc Google Form. Hãy kiểm tra quyền truy cập form này.")
        data = resp.json()

    question_map: Dict[str, str] = {}
    for item in data.get("items") or []:
        item_title = (item.get("title") or "").strip()
        q_item = item.get("questionItem") or {}
        q_obj = q_item.get("question") or {}
        if q_obj.get("questionId"):
            question_map[q_obj["questionId"]] = item_title or f"Câu hỏi {q_obj['questionId']}"

        # Hỗ trợ nhóm câu hỏi lưới (questionGroupItem)
        qg = item.get("questionGroupItem") or {}
        for sub_q in qg.get("questions") or []:
            if sub_q.get("questionId"):
                row_label = (sub_q.get("rowQuestion") or {}).get("title") or ""
                label = f"{item_title} - {row_label}".strip(" -") if item_title else row_label
                question_map[sub_q["questionId"]] = label or f"Câu hỏi {sub_q['questionId']}"

    return {
        "form_id": data.get("formId") or form_id,
        "title": (data.get("info") or {}).get("title") or "Google Form",
        "responder_uri": data.get("responderUri") or f"https://docs.google.com/forms/d/{form_id}/viewform",
        "question_map": question_map,
    }


async def fetch_form_responses(access_token: str, form_id: str) -> List[Dict[str, Any]]:
    responses: List[Dict[str, Any]] = []
    page_token: Optional[str] = None

    async with httpx.AsyncClient(timeout=20.0) as client:
        while True:
            params: Dict[str, Any] = {"pageSize": 500}
            if page_token:
                params["pageToken"] = page_token
            resp = await client.get(
                f"{GOOGLE_FORMS_API_BASE}/{form_id}/responses",
                params=params,
                headers={"Authorization": f"Bearer {access_token}"}
            )
            if resp.status_code != 200:
                logger.warning(f"Google Forms list responses failed: {resp.status_code} {resp.text}")
                raise ValueError(f"Google Forms API trả về lỗi {resp.status_code} khi tải phản hồi.")
            payload = resp.json()
            responses.extend(payload.get("responses") or [])
            page_token = payload.get("nextPageToken")
            if not page_token:
                break

    return responses


# =========================================================================
# 4. ĐỒNG BỘ 3 LỚP CHỐNG TRÙNG + 4 TẦNG PHÂN BỔ ĐIỂM TRƯỜNG
# =========================================================================

def parse_iso_utc(raw: Any) -> Optional[datetime]:
    if not raw:
        return None
    if isinstance(raw, datetime):
        return raw if raw.tzinfo else raw.replace(tzinfo=timezone.utc)
    if isinstance(raw, str):
        s = raw.strip()
        if not s:
            return None
        try:
            dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except Exception:
            return None
    return None


def parse_vn_end_of_day_utc(date_str: Any) -> Optional[datetime]:
    """Chuyển chuỗi ngày VN (YYYY-MM-DD hoặc ISO) thành cuối ngày 23:59:59+07:00 quy đổi sang UTC."""
    if not date_str:
        return None
    if isinstance(date_str, datetime):
        dt_vn = date_str.astimezone(VN_TZ) if date_str.tzinfo else date_str.replace(tzinfo=VN_TZ)
        end_vn = dt_vn.replace(hour=23, minute=59, second=59, microsecond=999999)
        return end_vn.astimezone(timezone.utc)
    s = str(date_str).strip()
    if not s:
        return None
    try:
        date_part = s[:10]
        parts = date_part.split("-")
        if len(parts) == 3:
            end_vn = datetime(int(parts[0]), int(parts[1]), int(parts[2]), 23, 59, 59, 999999, tzinfo=VN_TZ)
            return end_vn.astimezone(timezone.utc)
    except Exception:
        pass
    return parse_iso_utc(s)


def _clean_phone_optional(raw_phone: str) -> str:
    if not raw_phone:
        return ""
    cleaned = re.sub(r"[\s\.\-\(\)]", "", str(raw_phone))
    if cleaned.startswith("+84"):
        cleaned = "0" + cleaned[3:]
    elif cleaned.startswith("84") and len(cleaned) == 11:
        cleaned = "0" + cleaned[2:]
    return cleaned


def _extract_answer_fields(
    raw_resp: Dict[str, Any],
    question_map: Dict[str, str]
) -> Dict[str, Any]:
    answers_map: Dict[str, Any] = {}
    student_name = ""
    phone = ""
    grade = ""
    majors: List[str] = []
    notes = ""
    context_code = ""
    school_hint = ""

    raw_answers = raw_resp.get("answers") or {}
    for q_id, ans_obj in raw_answers.items():
        title = question_map.get(q_id) or q_id
        text_answers = (ans_obj.get("textAnswers") or {}).get("answers") or []
        vals = [str(a.get("value", "")).strip() for a in text_answers if str(a.get("value", "")).strip() != ""]
        if not vals:
            continue

        val_display: Any = vals if len(vals) > 1 else vals[0]
        answers_map[title] = val_display

        tl = title.lower()
        first_val = vals[0]

        is_context_code_val = (
            "|" in first_val
            and len(first_val.split("|")) == 2
            and all(len(p.strip()) >= 8 and " " not in p.strip() for p in first_val.split("|"))
        )
        if not context_code and (is_context_code_val or "mã chuyến" in tl or "mã điểm trường" in tl):
            context_code = first_val
        elif not student_name and ("họ và tên" in tl or "họ tên" in tl or "tên học sinh" in tl or tl == "tên" or "name" in tl):
            student_name = first_val
        elif not phone and any(k in tl for k in ["điện thoại", "sđt", "sdt", "phone", "zalo", "liên hệ"]):
            phone = _clean_phone_optional(first_val)
        elif any(k in tl for k in ["ngành", "major", "nguyện vọng"]):
            for v in vals:
                for sub in re.split(r"[,;]", v):
                    if sub.strip() and sub.strip() not in majors:
                        majors.append(sub.strip())
        elif not grade and any(k in tl for k in ["khối", "lớp", "grade", "class"]):
            grade = first_val
        elif not school_hint and ("trường" in tl or "school" in tl):
            school_hint = first_val
        elif not notes and any(k in tl for k in ["ghi chú", "câu hỏi", "thắc mắc", "note"]):
            notes = ", ".join(vals)

    return {
        "response_id": raw_resp.get("responseId") or "",
        "submitted_at": parse_iso_utc(raw_resp.get("lastSubmittedTime") or raw_resp.get("createTime")) or datetime.now(timezone.utc),
        "student_name": student_name or "Học sinh",
        "phone": phone,
        "grade": grade,
        "interested_majors": majors,
        "notes": notes,
        "context_code": context_code,
        "school_hint": school_hint,
        "answers": answers_map,
    }


async def _load_all_existing_google_response_ids(db) -> Set[str]:
    """Lớp 1: Lấy toàn bộ `google_response_id` đã lưu trên toàn hệ thống để khóa trùng chéo giữa các chiến dịch."""
    existing: Set[str] = set()
    async for doc in db.campaign_waypoints.find(
        {"tickets.google_response_id": {"$exists": True}},
        {"tickets.google_response_id": 1}
    ):
        for t in doc.get("tickets") or []:
            gid = t.get("google_response_id")
            if gid:
                existing.add(str(gid))

    async for doc in db.campaigns.find(
        {"tickets.google_response_id": {"$exists": True}},
        {"tickets.google_response_id": 1}
    ):
        for t in doc.get("tickets") or []:
            gid = t.get("google_response_id")
            if gid:
                existing.add(str(gid))

    return existing


async def sync_campaign_google_forms(
    db,
    campaign_id: str,
    fallback_user_id: Optional[str] = None,
    force: bool = False,
    cooldown_seconds: int = 5
) -> Dict[str, Any]:
    """
    Đồng bộ dữ liệu từ Google Form cho một chiến dịch cụ thể theo 3 lớp chống trùng + 4 tầng phân bổ điểm trường.
    """
    cooldown_key = f"camp:{campaign_id}"
    now_ts = time.time()
    if not force and cooldown_seconds > 0:
        last_ts = _sync_cooldown_map.get(cooldown_key, 0.0)
        if now_ts - last_ts < cooldown_seconds:
            return {"success": True, "skipped_cooldown": True, "imported": 0}

    camp = await db.campaigns.find_one({"$or": [{"id": campaign_id}, {"_id": campaign_id}], "is_deleted": {"$ne": True}})
    if not camp:
        return {"success": False, "message": "Không tìm thấy chiến dịch", "imported": 0}

    # Lớp 2 (Chốt sổ): Chiến dịch đã hoàn thành -> ngừng tự đồng bộ ngầm (chỉ chạy nếu Admin chủ động bấm force)
    camp_status = str(camp.get("status") or "").lower()
    if camp_status == "completed" and not force:
        return {"success": True, "skipped_completed": True, "imported": 0}

    camp_id = camp.get("id") or str(camp.get("_id"))
    trip_id = camp.get("deployed_trip_id") or camp.get("trip_id") or camp_id

    # Lấy danh sách điểm trường thuộc chiến dịch (campaign_waypoints + destinations)
    wps = await db.campaign_waypoints.find({
        "$or": [{"campaign_id": camp_id}, {"trip_id": trip_id}],
        "is_deleted": {"$ne": True}
    }).to_list(length=500)
    school_wps = [w for w in wps if str(w.get("type") or "").upper() != "REST_STOP"]

    # Thu thập các cấu hình Google Form cần đồng bộ: (scope_wp_or_None, survey_config)
    sync_targets: List[Tuple[Optional[dict], Dict[str, Any]]] = []
    camp_cfg = camp.get("survey_config") or {}
    if camp_cfg.get("mode") == "google_form" and camp_cfg.get("google_form_id"):
        sync_targets.append((None, camp_cfg))

    seen_custom_forms: Set[Tuple[str, str]] = set()
    for w in school_wps:
        c_cfg = w.get("custom_survey_config") or {}
        if c_cfg.get("mode") == "google_form" and c_cfg.get("google_form_id"):
            s_key = str(w.get("school_id") or w.get("id") or "")
            key = (s_key, c_cfg["google_form_id"])
            if key not in seen_custom_forms:
                seen_custom_forms.add(key)
                sync_targets.append((w, c_cfg))

    for d in camp.get("destinations") or []:
        c_cfg = d.get("custom_survey_config") or {}
        if c_cfg.get("mode") == "google_form" and c_cfg.get("google_form_id"):
            s_key = str(d.get("school_id") or d.get("id") or "")
            key = (s_key, c_cfg["google_form_id"])
            if key not in seen_custom_forms:
                seen_custom_forms.add(key)
                sync_targets.append((d, c_cfg))

    if not sync_targets:
        return {"success": True, "imported": 0, "message": "Chiến dịch chưa gắn Google Form qua tài khoản Google."}

    camp_lock = _get_campaign_sync_lock(camp_id)
    if camp_lock.locked() and not force:
        return {"success": True, "imported": 0, "skipped_cooldown": True, "message": "Đang có tiến trình đồng bộ khác đang chạy."}

    async with camp_lock:
        _sync_cooldown_map[cooldown_key] = time.time()

        # Chuẩn bị mốc đầu trên theo giờ VN (23:59:59+07:00)
        end_cutoff_utc = parse_vn_end_of_day_utc(camp.get("end_date"))
        global_existing_ids = await _load_all_existing_google_response_ids(db)

        valid_wp_ids = {w.get("id") for w in school_wps if w.get("id")} | {w.get("school_id") for w in school_wps if w.get("school_id")}
        for d in camp.get("destinations") or []:
            if d.get("id"):
                valid_wp_ids.add(d["id"])
            if d.get("school_id"):
                valid_wp_ids.add(d["school_id"])

        valid_trip_ids = {camp_id, trip_id}
        imported_count = 0
        skipped_existing = 0
        skipped_out_of_window = 0
        skipped_other_campaign = 0
        sync_errors: List[str] = []
        now_utc = datetime.now(timezone.utc)

        for scope_wp, cfg in sync_targets:
            form_id = cfg.get("google_form_id")
            owner_uid = cfg.get("google_owner_user_id") or fallback_user_id
            if not form_id or not owner_uid:
                continue

            access_token = await get_valid_access_token(db, owner_uid)
            if not access_token and fallback_user_id and fallback_user_id != owner_uid:
                access_token = await get_valid_access_token(db, fallback_user_id)
            if not access_token:
                sync_errors.append("Phiên Google đã hết hạn hoặc bị thu hồi. Vui lòng kết nối lại Google trong Cài đặt.")
                continue

            try:
                structure = await get_form_structure(access_token, form_id)
                raw_responses = await fetch_form_responses(access_token, form_id)
            except Exception as e:
                logger.warning(f"Google Form sync failed for campaign {camp_id}, form {form_id}: {e}")
                sync_errors.append(str(e))
                continue

            include_historical = bool(cfg.get("include_historical_responses", False))
            sync_since_utc = None if include_historical else parse_iso_utc(cfg.get("google_sync_since"))

            for raw_r in raw_responses:
                parsed = _extract_answer_fields(raw_r, structure["question_map"])
                resp_id = parsed["response_id"]
                if not resp_id:
                    continue

                # LỚP 1: Khóa trùng chéo toàn hệ thống theo google_response_id
                if resp_id in global_existing_ids:
                    skipped_existing += 1
                    continue

                # LỚP 2: Chặn 2 đầu thời gian (UTC+7)
                sub_dt = parsed["submitted_at"]
                if sync_since_utc and sub_dt < sync_since_utc:
                    skipped_out_of_window += 1
                    continue
                if end_cutoff_utc and sub_dt > end_cutoff_utc:
                    skipped_out_of_window += 1
                    continue

                # LỚP 3 & 4 TẦNG ƯU TIÊN PHÂN BỔ ĐIỂM TRƯỜNG
                target_wp = None
                target_col = "campaigns"  # Fallback an toàn cấp chiến dịch

                ctx = parsed["context_code"]
                if ctx and "|" in ctx:
                    p_trip, p_wp = [p.strip() for p in ctx.split("|", 1)]
                    # Nếu Pre-filled thuộc chiến dịch/chuyến đi khác -> bỏ qua
                    if p_trip and p_trip not in valid_trip_ids and p_wp not in valid_wp_ids:
                        skipped_other_campaign += 1
                        continue
                    # Tầng 1: Khớp chính xác từ Pre-filled waypoint_id
                    for w in school_wps:
                        if w.get("id") == p_wp or w.get("school_id") == p_wp:
                            target_wp = w
                            target_col = "campaign_waypoints"
                            break
                    if not target_wp:
                        for d in camp.get("destinations") or []:
                            if d.get("id") == p_wp or d.get("school_id") == p_wp:
                                target_wp = d
                                target_col = "campaigns"
                                break

                # Tầng 2: Form riêng của 1 trường HOẶC chiến dịch chỉ có duy nhất 1 trường (kể cả qua nhiều đợt)
                if not target_wp:
                    unique_school_keys = {w.get("school_id") or w.get("id") for w in school_wps if (w.get("school_id") or w.get("id"))}
                    if scope_wp is not None:
                        target_wp = scope_wp
                        target_col = "campaign_waypoints" if any(w.get("id") == scope_wp.get("id") for w in school_wps) else "campaigns"
                    elif len(unique_school_keys) == 1 and school_wps:
                        target_wp = next((w for w in school_wps if w.get("trip_id") == trip_id), school_wps[-1])
                        target_col = "campaign_waypoints"
                    elif len(school_wps) == 0 and len(camp.get("destinations") or []) == 1:
                        target_wp = camp["destinations"][0]
                        target_col = "campaigns"

                # Tầng 3: Tự dò tên trường trong câu trả lời
                if not target_wp and parsed["school_hint"]:
                    hint_lower = parsed["school_hint"].lower()
                    for w in school_wps:
                        w_name = (w.get("name") or "").lower()
                        if w_name and (hint_lower in w_name or w_name in hint_lower):
                            target_wp = w
                            target_col = "campaign_waypoints"
                            break
                    if not target_wp:
                        for d in camp.get("destinations") or []:
                            d_name = (d.get("name") or "").lower()
                            if d_name and (hint_lower in d_name or d_name in hint_lower):
                                target_wp = d
                                target_col = "campaigns"
                                break

                # Tầng 4: Fallback an toàn cấp chiến dịch (không gắn bừa vào trường số 1)
                ticket_id = str(uuid.uuid4())
                wp_id_val = (target_wp.get("id") if target_wp else None) or ""
                school_id_val = (target_wp.get("school_id") or target_wp.get("id")) if target_wp else None
                school_name_val = (target_wp.get("name") if target_wp else None) or "Chung chiến dịch"

                ticket_doc = {
                    "id": ticket_id,
                    "google_response_id": resp_id,
                    "waypoint_id": wp_id_val,
                    "school_id": school_id_val,
                    "school_name": school_name_val,
                    "student_name": parsed["student_name"],
                    "phone": parsed["phone"],
                    "grade": parsed["grade"],
                    "interested_majors": parsed["interested_majors"],
                    "answers": parsed["answers"],
                    "notes": parsed["notes"],
                    "source": "GOOGLE_FORM_API",
                    "tickets_collected": 1,
                    "collection_date": sub_dt,
                    "created_at": sub_dt,
                    "is_deleted": False,
                }

                if target_col == "campaign_waypoints" and wp_id_val:
                    await db.campaign_waypoints.update_one(
                        {"id": wp_id_val},
                        {"$push": {"tickets": ticket_doc}, "$set": {"updated_at": now_utc}}
                    )
                else:
                    await db.campaigns.update_one(
                        {"$or": [{"id": camp_id}, {"_id": camp_id}]},
                        {"$push": {"tickets": ticket_doc}, "$set": {"updated_at": now_utc}}
                    )

                if school_id_val:
                    try:
                        await increment_school_tickets(db, school_id_val, 1)
                    except Exception as e:
                        logger.warning(f"Could not increment school tickets for {school_id_val}: {e}")

                try:
                    from app.services.zalo_service import enqueue_survey_zalo_message
                    await enqueue_survey_zalo_message(
                        db=db,
                        student_name=parsed["student_name"],
                        phone=parsed["phone"],
                        campaign_id=camp_id,
                        source="google_form",
                        interested_majors=parsed.get("interested_majors") or [],
                    )
                except Exception as ze:
                    logger.warning(f"Zalo enqueue skipped for Google Form {resp_id}: {ze}")

                global_existing_ids.add(resp_id)
                imported_count += 1

        if sync_errors and imported_count == 0:
            return {
                "success": False,
                "imported": 0,
                "errors": sync_errors,
                "message": f"Đồng bộ Google Form thất bại: {sync_errors[0]}",
            }

        # Cập nhật mốc last_google_sync_at trên campaign (xử lý an toàn cả khi survey_config đang là None)
        if isinstance(camp.get("survey_config"), dict):
            await db.campaigns.update_one(
                {"$or": [{"id": camp_id}, {"_id": camp_id}]},
                {"$set": {"survey_config.last_google_sync_at": now_utc.isoformat()}}
            )
        else:
            await db.campaigns.update_one(
                {"$or": [{"id": camp_id}, {"_id": camp_id}]},
                {"$set": {"survey_config": {"last_google_sync_at": now_utc.isoformat()}}}
            )

        return {
            "success": True,
            "imported": imported_count,
            "skipped_existing": skipped_existing,
            "skipped_out_of_window": skipped_out_of_window,
            "skipped_other_campaign": skipped_other_campaign,
            "warnings": sync_errors or None,
            "last_google_sync_at": now_utc.isoformat(),
            "message": (
                f"Đã đồng bộ thêm {imported_count} phiếu mới từ Google Form."
                if imported_count > 0
                else "Dữ liệu đã ở trạng thái mới nhất (0 phiếu mới)."
            ),
        }


async def sync_all_active_google_campaigns(
    db,
    fallback_user_id: Optional[str] = None,
    cooldown_seconds: int = 5
) -> None:
    """Tự động đồng bộ ngầm cho tất cả chiến dịch chưa completed có gắn Google Form (dùng cho /surveys/all)."""
    now_ts = time.time()
    last_global = _sync_cooldown_map.get("global:all", 0.0)
    if now_ts - last_global < cooldown_seconds:
        return
    _sync_cooldown_map["global:all"] = now_ts

    active_camps = await db.campaigns.find(
        {
            "is_deleted": {"$ne": True},
            "status": {"$ne": "completed"},
            "$or": [
                {"survey_config.google_form_id": {"$exists": True, "$ne": ""}},
                {"destinations.custom_survey_config.google_form_id": {"$exists": True, "$ne": ""}},
            ],
        },
        {"id": 1, "_id": 1}
    ).to_list(length=100)

    async def _sync_one(c_doc: Dict[str, Any]) -> None:
        c_id = c_doc.get("id") or str(c_doc.get("_id"))
        try:
            await sync_campaign_google_forms(
                db=db,
                campaign_id=c_id,
                fallback_user_id=fallback_user_id,
                force=False,
                cooldown_seconds=cooldown_seconds,
            )
        except Exception as e:
            logger.warning(f"Silent global sync skipped for campaign {c_id}: {e}")

    if active_camps:
        await asyncio.gather(*(_sync_one(c) for c in active_camps))


def extract_drive_folder_id(raw_value: str) -> str:
    """Trích xuất Google Drive folder ID từ URL hoặc chuỗi ID thuần."""
    val = (raw_value or "").strip()
    if not val:
        return ""
    m = re.search(r"/folders/([a-zA-Z0-9_-]+)", val)
    if m:
        return m.group(1)
    m_id = re.search(r"[?&]id=([a-zA-Z0-9_-]+)", val)
    if m_id:
        return m_id.group(1)
    # Nếu là ID thuần (loại bỏ ký tự query/slash dư nếu có)
    return val.split("?")[0].split("/")[0].strip()


async def save_user_export_folder(
    db,
    user_id: str,
    folder_id_or_url: str,
    folder_name: str = ""
) -> Dict[str, Any]:
    folder_id = extract_drive_folder_id(folder_id_or_url)
    resolved_name = (folder_name or "").strip()

    if folder_id:
        access_token = await get_valid_access_token(db, user_id)
        if not access_token:
            raise ValueError("Phiên Google đã hết hạn. Vui lòng kết nối lại Google trong Cài đặt trước khi cấu hình thư mục.")
        client = _get_google_http_client()
        resp = await client.get(
            f"{GOOGLE_DRIVE_FILES_URL}/{folder_id}",
            headers={"Authorization": f"Bearer {access_token}"},
            params={"fields": "id,name,mimeType,trashed", "supportsAllDrives": "true"},
        )
        if resp.status_code == 401:
            raise ValueError("Phiên Google đã hết hạn. Vui lòng kết nối lại Google trong Cài đặt.")
        if resp.status_code in (400, 403, 404):
            raise ValueError("Không tìm thấy thư mục Google Drive với ID này hoặc tài khoản Google không có quyền truy cập.")
        if resp.status_code != 200:
            raise ValueError(f"Không thể xác minh thư mục Google Drive (lỗi {resp.status_code}).")
        meta = resp.json()
        if meta.get("trashed"):
            raise ValueError("Thư mục Google Drive này đang nằm trong thùng rác.")
        if meta.get("mimeType") != "application/vnd.google-apps.folder":
            raise ValueError("ID bạn nhập không phải là thư mục Google Drive.")
        if not resolved_name:
            resolved_name = meta.get("name") or folder_id
    else:
        resolved_name = ""

    now = datetime.now(timezone.utc)
    await db.users.update_one(
        {"id": user_id},
        {
            "$set": {
                "google_oauth.export_folder_id": folder_id,
                "google_oauth.export_folder_name": resolved_name,
                "updated_at": now,
            }
        },
    )
    return {
        "export_folder_id": folder_id,
        "export_folder_name": resolved_name,
    }


async def _find_or_create_drive_folder(
    access_token: str,
    folder_name: str,
    parent_id: Optional[str] = None,
    user_id: str = "",
) -> str:
    """Tìm thư mục cùng tên trong parent_id; nếu chưa có thì tạo mới."""
    clean_name = (folder_name or "IRS Admissions").strip()[:120]
    cache_key = f"{user_id}::{parent_id or 'root'}::{clean_name}"
    now_ts = time.time()
    cached = _drive_folder_cache.get(cache_key)
    if cached and (now_ts - cached[0] < _DRIVE_FOLDER_CACHE_TTL):
        return cached[1]

    client = _get_google_http_client()
    escaped = clean_name.replace("\\", "\\\\").replace("'", "\\'")
    q_parts = [
        f"name = '{escaped}'",
        "mimeType = 'application/vnd.google-apps.folder'",
        "trashed = false",
    ]
    if parent_id:
        q_parts.append(f"'{parent_id}' in parents")

    search_resp = await client.get(
        GOOGLE_DRIVE_FILES_URL,
        headers={"Authorization": f"Bearer {access_token}"},
        params={
            "q": " and ".join(q_parts),
            "fields": "files(id,name)",
            "pageSize": 5,
            "supportsAllDrives": "true",
            "includeItemsFromAllDrives": "true",
        },
    )
    if search_resp.status_code == 401:
        raise ValueError("Phiên Google đã hết hạn. Vui lòng kết nối lại Google trong Cài đặt.")
    if search_resp.status_code in (403, 404):
        raise ValueError("Không thể truy cập thư mục Google Drive chỉ định. Hãy kiểm tra lại Folder ID hoặc kết nối lại Google.")
    if search_resp.status_code == 200:
        files = search_resp.json().get("files") or []
        if files:
            fid = files[0]["id"]
            _drive_folder_cache[cache_key] = (now_ts, fid)
            return fid

    body: Dict[str, Any] = {
        "name": clean_name,
        "mimeType": "application/vnd.google-apps.folder",
    }
    if parent_id:
        body["parents"] = [parent_id]

    create_resp = await client.post(
        GOOGLE_DRIVE_FILES_URL,
        headers={"Authorization": f"Bearer {access_token}"},
        params={"fields": "id,name", "supportsAllDrives": "true"},
        json=body,
    )
    if create_resp.status_code not in (200, 201):
        detail = create_resp.text
        if create_resp.status_code == 403:
            raise ValueError("Tài khoản Google chưa được cấp quyền tạo thư mục/file. Vui lòng ngắt kết nối và kết nối lại Google trong Cài đặt.")
        raise ValueError(f"Không thể tạo thư mục trên Google Drive ({create_resp.status_code}): {detail}")
    new_fid = create_resp.json()["id"]
    _drive_folder_cache[cache_key] = (now_ts, new_fid)
    return new_fid


def _sanitize_sheet_tab_title(raw: str, fallback: str, used: Set[str]) -> str:
    clean = re.sub(r"[\[\]:*?/\\]", " ", (raw or fallback or "Sheet")).strip()
    clean = re.sub(r"\s+", " ", clean)[:90] or fallback
    candidate = clean
    idx = 2
    while candidate.lower() in used:
        suffix = f" ({idx})"
        candidate = f"{clean[: 90 - len(suffix)]}{suffix}"
        idx += 1
    used.add(candidate.lower())
    return candidate


async def _find_existing_drive_spreadsheet(
    access_token: str,
    file_name: str,
    parent_id: str,
) -> Optional[Dict[str, str]]:
    client = _get_google_http_client()
    escaped = file_name.replace("\\", "\\\\").replace("'", "\\'")
    q = (
        f"name = '{escaped}' and "
        "mimeType = 'application/vnd.google-apps.spreadsheet' and "
        "trashed = false and "
        f"'{parent_id}' in parents"
    )
    resp = await client.get(
        GOOGLE_DRIVE_FILES_URL,
        headers={"Authorization": f"Bearer {access_token}"},
        params={
            "q": q,
            "fields": "files(id,name,webViewLink)",
            "pageSize": 1,
            "supportsAllDrives": "true",
            "includeItemsFromAllDrives": "true",
        },
    )
    if resp.status_code == 200:
        files = resp.json().get("files") or []
        if files:
            return files[0]
    return None


async def export_data_to_google_sheet(
    db,
    user_id: str,
    file_name: str,
    headers: Optional[List[str]] = None,
    rows: Optional[List[List[Any]]] = None,
    sheet_title: str = "",
    campaign_name: str = "",
    date_label: str = "",
    sheets: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    access_token = await get_valid_access_token(db, user_id)
    if not access_token:
        raise ValueError("Tài khoản chưa kết nối Google hoặc phiên đã hết hạn. Vui lòng kết nối lại Google trong Cài đặt.")

    user = await db.users.find_one({"id": user_id}, {"google_oauth": 1})
    oauth = (user or {}).get("google_oauth") or {}
    configured_folder_id = (oauth.get("export_folder_id") or "").strip()

    if configured_folder_id:
        root_folder_id = configured_folder_id
    else:
        root_folder_id = await _find_or_create_drive_folder(access_token, "IRS Admissions", parent_id="root", user_id=user_id)

    camp_clean = (campaign_name or "").strip()
    date_clean = (date_label or "").strip()
    if camp_clean and date_clean:
        sub_folder_name = f"{camp_clean} - {date_clean}"
    else:
        sub_folder_name = camp_clean or date_clean or "Dữ liệu xuất"

    sub_folder_id = await _find_or_create_drive_folder(access_token, sub_folder_name, parent_id=root_folder_id, user_id=user_id)

    client = _get_google_http_client()
    clean_file_name = (file_name or "IRS Export").strip()[:120]

    # Chuẩn hóa danh sách các tab cần ghi (hỗ trợ cả single-sheet lẫn multi-sheet)
    used_tab_names: Set[str] = set()
    normalized_sheets: List[Dict[str, Any]] = []
    if sheets and len(sheets) > 0:
        for idx, s in enumerate(sheets):
            tab_title = _sanitize_sheet_tab_title(s.get("title") or "", f"Sheet {idx + 1}", used_tab_names)
            raw_rows = s.get("rows") or []
            max_cols = max([len(r) for r in raw_rows] + [1])
            normalized_sheets.append({
                "sheet_id": 10000 + idx,
                "title": tab_title,
                "banner_title": s.get("banner_title") or "",
                "rows": [[("" if v is None else v) for v in r] for r in raw_rows],
                "max_cols": max_cols,
                "header_row_indices": s.get("header_row_indices") or [],
                "section_row_indices": s.get("section_row_indices") or [],
                "total_row_indices": s.get("total_row_indices") or [],
                "freeze_rows": int(s.get("freeze_rows") or 0),
                "chart": s.get("chart"),
            })
    else:
        safe_headers = headers or []
        safe_rows = rows or []
        values: List[List[Any]] = []
        if sheet_title:
            values.append([sheet_title])
            values.append([])
            header_row_idx = 2
        else:
            header_row_idx = 0
        values.append(safe_headers)
        for r in safe_rows:
            values.append([("" if v is None else v) for v in r])
        max_cols = max([len(safe_headers)] + [len(r) for r in safe_rows] + [1])
        normalized_sheets.append({
            "sheet_id": 10000,
            "title": _sanitize_sheet_tab_title("Dữ liệu", "Dữ liệu", used_tab_names),
            "banner_title": sheet_title,
            "rows": values,
            "max_cols": max_cols,
            "header_row_indices": [header_row_idx],
            "section_row_indices": [],
            "total_row_indices": [],
            "freeze_rows": header_row_idx + 1,
            "chart": None,
        })

    # 1. Tìm file cùng tên trong thư mục con; nếu đã có thì cập nhật đè vào file cũ (không tạo file trùng)
    existing_file = await _find_existing_drive_spreadsheet(access_token, clean_file_name, sub_folder_id)
    is_updated_existing = existing_file is not None
    if existing_file:
        spreadsheet_id = existing_file["id"]
        spreadsheet_url = existing_file.get("webViewLink") or f"https://docs.google.com/spreadsheets/d/{spreadsheet_id}/edit"
    else:
        create_file_resp = await client.post(
            GOOGLE_DRIVE_FILES_URL,
            headers={"Authorization": f"Bearer {access_token}"},
            params={"fields": "id,name,webViewLink", "supportsAllDrives": "true"},
            json={
                "name": clean_file_name,
                "mimeType": "application/vnd.google-apps.spreadsheet",
                "parents": [sub_folder_id],
            },
        )
        if create_file_resp.status_code not in (200, 201):
            if create_file_resp.status_code == 403:
                raise ValueError("Tài khoản Google chưa có quyền tạo Google Sheets. Vui lòng ngắt kết nối và kết nối lại Google trong Cài đặt.")
            raise ValueError(f"Không thể tạo Google Sheet ({create_file_resp.status_code}): {create_file_resp.text}")

        file_meta = create_file_resp.json()
        spreadsheet_id = file_meta["id"]
        spreadsheet_url = file_meta.get("webViewLink") or f"https://docs.google.com/spreadsheets/d/{spreadsheet_id}/edit"

    # 2. Đọc cấu trúc tab hiện tại & tái tạo sạch các tab mới (tránh trùng tên tab & xóa biểu đồ cũ)
    meta_resp = await client.get(
        f"{GOOGLE_SHEETS_API_BASE}/{spreadsheet_id}",
        headers={"Authorization": f"Bearer {access_token}"},
        params={"fields": "sheets(properties(sheetId,title),charts(chartId))"},
    )
    if meta_resp.status_code == 403:
        raise ValueError(
            "Chưa bật Google Sheets API hoặc chưa cấp quyền Google Sheets. "
            "Hãy bật Google Sheets API trên Google Cloud Console và kết nối lại Google."
        )
    if meta_resp.status_code != 200:
        raise ValueError(f"Không thể đọc cấu trúc Google Sheet ({meta_resp.status_code}): {meta_resp.text}")

    old_sheets = meta_resp.json().get("sheets") or []
    existing_ids: Set[int] = {s["properties"]["sheetId"] for s in old_sheets}
    setup_requests: List[Dict[str, Any]] = []
    temp_sheet_id: Optional[int] = None

    if old_sheets:
        # Xóa biểu đồ cũ & các tab phụ cũ, giữ tạm tab đầu tiên để không vi phạm luật "không được xóa hết tất cả tab"
        for s_item in old_sheets:
            for ch in s_item.get("charts") or []:
                if ch.get("chartId") is not None:
                    setup_requests.append({"deleteEmbeddedObject": {"objectId": ch["chartId"]}})
        first_old_id = old_sheets[0]["properties"]["sheetId"]
        temp_sheet_id = first_old_id
        setup_requests.append({
            "updateSheetProperties": {
                "properties": {"sheetId": first_old_id, "title": f"__tmp_irs_{uuid.uuid4().hex[:6]}"},
                "fields": "title",
            }
        })
        for extra_s in old_sheets[1:]:
            setup_requests.append({"deleteSheet": {"sheetId": extra_s["properties"]["sheetId"]}})

    for idx, ns in enumerate(normalized_sheets):
        new_sid = secrets.randbelow(900_000_000) + 100_000
        while new_sid in existing_ids:
            new_sid = secrets.randbelow(900_000_000) + 100_000
        existing_ids.add(new_sid)
        ns["sheet_id"] = new_sid
        setup_requests.append({
            "addSheet": {
                "properties": {
                    "sheetId": new_sid,
                    "title": ns["title"],
                    "index": idx,
                    "gridProperties": {
                        "rowCount": max(len(ns["rows"]) + 20, 60),
                        "columnCount": max(ns["max_cols"] + 10, 20),
                        **({"frozenRowCount": ns["freeze_rows"]} if ns["freeze_rows"] > 0 else {}),
                    },
                }
            }
        })

    if temp_sheet_id is not None:
        setup_requests.append({"deleteSheet": {"sheetId": temp_sheet_id}})

    setup_resp = await client.post(
        f"{GOOGLE_SHEETS_API_BASE}/{spreadsheet_id}:batchUpdate",
        headers={"Authorization": f"Bearer {access_token}"},
        json={"requests": setup_requests},
    )
    if setup_resp.status_code != 200:
        raise ValueError(f"Không thể khởi tạo tab Google Sheet ({setup_resp.status_code}): {setup_resp.text}")

    # 3. Ghi toàn bộ dữ liệu cho tất cả các tab trong 1 request (giữ nguyên số 0 đầu SĐT khi dùng USER_ENTERED)
    def _preserve_leading_zero_cell(v: Any) -> Any:
        if isinstance(v, str):
            s = v.strip()
            if re.match(r"^0\d{7,14}$", s):
                return "'" + s
        return v

    value_data = [
        {
            "range": f"'{ns['title'].replace(chr(39), chr(39) * 2)}'!A1",
            "values": [[_preserve_leading_zero_cell(c) for c in row] for row in ns["rows"]],
        }
        for ns in normalized_sheets
    ]
    batch_val_resp = await client.post(
        f"{GOOGLE_SHEETS_API_BASE}/{spreadsheet_id}/values:batchUpdate",
        headers={"Authorization": f"Bearer {access_token}"},
        json={"valueInputOption": "USER_ENTERED", "data": value_data},
    )
    if batch_val_resp.status_code != 200:
        raise ValueError(f"Không thể ghi dữ liệu vào Google Sheet ({batch_val_resp.status_code}): {batch_val_resp.text}")

    # 4. Định dạng đẹp (banner, section, header #0f3b7d, tổng cộng, viền bảng, auto-resize, biểu đồ)
    format_requests: List[Dict[str, Any]] = []
    chart_requests: List[Dict[str, Any]] = []
    navy = {"red": 15 / 255, "green": 59 / 255, "blue": 125 / 255}
    light_blue = {"red": 239 / 255, "green": 246 / 255, "blue": 255 / 255}
    light_slate = {"red": 241 / 255, "green": 245 / 255, "blue": 249 / 255}
    border_gray = {"style": "SOLID", "width": 1, "color": {"red": 203 / 255, "green": 213 / 255, "blue": 225 / 255}}

    for ns in normalized_sheets:
        sid = ns["sheet_id"]
        col_count = ns["max_cols"]
        row_count = len(ns["rows"])

        if ns["banner_title"] and row_count > 0:
            format_requests.append({
                "mergeCells": {
                    "range": {"sheetId": sid, "startRowIndex": 0, "endRowIndex": 1, "startColumnIndex": 0, "endColumnIndex": col_count},
                    "mergeType": "MERGE_ALL",
                }
            })
            format_requests.append({
                "repeatCell": {
                    "range": {"sheetId": sid, "startRowIndex": 0, "endRowIndex": 1, "startColumnIndex": 0, "endColumnIndex": col_count},
                    "cell": {
                        "userEnteredFormat": {
                            "backgroundColor": light_blue,
                            "textFormat": {"bold": True, "fontSize": 13, "foregroundColor": navy},
                            "verticalAlignment": "MIDDLE",
                        }
                    },
                    "fields": "userEnteredFormat(backgroundColor,textFormat,verticalAlignment)",
                }
            })
            format_requests.append({
                "updateDimensionProperties": {
                    "range": {"sheetId": sid, "dimension": "ROWS", "startIndex": 0, "endIndex": 1},
                    "properties": {"pixelSize": 36},
                    "fields": "pixelSize",
                }
            })

        for sec_idx in ns["section_row_indices"]:
            if 0 <= sec_idx < row_count:
                if col_count > 1:
                    format_requests.append({
                        "mergeCells": {
                            "range": {
                                "sheetId": sid,
                                "startRowIndex": sec_idx,
                                "endRowIndex": sec_idx + 1,
                                "startColumnIndex": 0,
                                "endColumnIndex": col_count,
                            },
                            "mergeType": "MERGE_ALL",
                        }
                    })
                format_requests.append({
                    "repeatCell": {
                        "range": {"sheetId": sid, "startRowIndex": sec_idx, "endRowIndex": sec_idx + 1, "startColumnIndex": 0, "endColumnIndex": col_count},
                        "cell": {
                            "userEnteredFormat": {
                                "backgroundColor": light_blue,
                                "textFormat": {"bold": True, "fontSize": 10, "foregroundColor": navy},
                                "verticalAlignment": "MIDDLE",
                            }
                        },
                        "fields": "userEnteredFormat(backgroundColor,textFormat,verticalAlignment)",
                    }
                })

        for hdr_idx in ns["header_row_indices"]:
            if 0 <= hdr_idx < row_count:
                format_requests.append({
                    "repeatCell": {
                        "range": {"sheetId": sid, "startRowIndex": hdr_idx, "endRowIndex": hdr_idx + 1, "startColumnIndex": 0, "endColumnIndex": col_count},
                        "cell": {
                            "userEnteredFormat": {
                                "backgroundColor": navy,
                                "textFormat": {"foregroundColor": {"red": 1.0, "green": 1.0, "blue": 1.0}, "bold": True, "fontSize": 10},
                                "verticalAlignment": "MIDDLE",
                                "wrapStrategy": "WRAP",
                            }
                        },
                        "fields": "userEnteredFormat(backgroundColor,textFormat,verticalAlignment,wrapStrategy)",
                    }
                })
                format_requests.append({
                    "updateDimensionProperties": {
                        "range": {"sheetId": sid, "dimension": "ROWS", "startIndex": hdr_idx, "endIndex": hdr_idx + 1},
                        "properties": {"pixelSize": 34},
                        "fields": "pixelSize",
                    }
                })

        for tot_idx in ns["total_row_indices"]:
            if 0 <= tot_idx < row_count:
                format_requests.append({
                    "repeatCell": {
                        "range": {"sheetId": sid, "startRowIndex": tot_idx, "endRowIndex": tot_idx + 1, "startColumnIndex": 0, "endColumnIndex": col_count},
                        "cell": {
                            "userEnteredFormat": {
                                "backgroundColor": light_slate,
                                "textFormat": {"bold": True, "fontSize": 10, "foregroundColor": navy},
                                "verticalAlignment": "MIDDLE",
                            }
                        },
                        "fields": "userEnteredFormat(backgroundColor,textFormat,verticalAlignment)",
                    }
                })

        # Viền mảnh cho toàn bộ vùng dữ liệu bảng (từ header đầu tiên đến hết bảng)
        if ns["header_row_indices"] and row_count > 0:
            first_hdr = min(ns["header_row_indices"])
            format_requests.append({
                "updateBorders": {
                    "range": {"sheetId": sid, "startRowIndex": first_hdr, "endRowIndex": row_count, "startColumnIndex": 0, "endColumnIndex": col_count},
                    "top": border_gray,
                    "bottom": border_gray,
                    "left": border_gray,
                    "right": border_gray,
                    "innerHorizontal": border_gray,
                    "innerVertical": border_gray,
                }
            })

        # Bật wrap chữ cho vùng dữ liệu để địa chỉ/ghi chú dài không bị tràn hoặc kéo giãn cột quá mức
        if row_count > 1:
            format_requests.append({
                "repeatCell": {
                    "range": {"sheetId": sid, "startRowIndex": 1, "endRowIndex": row_count, "startColumnIndex": 0, "endColumnIndex": col_count},
                    "cell": {"userEnteredFormat": {"wrapStrategy": "WRAP", "verticalAlignment": "MIDDLE"}},
                    "fields": "userEnteredFormat(wrapStrategy,verticalAlignment)",
                }
            })

        # Tính độ rộng cột vừa vặn theo nội dung thực tế (bỏ qua dòng banner merge A1 và dòng section)
        skip_width_rows = set(ns["section_row_indices"])
        if ns["banner_title"]:
            skip_width_rows.add(0)
        hdr_set = set(ns["header_row_indices"])
        for c_idx in range(col_count):
            max_chars = 8
            for r_idx, r_vals in enumerate(ns["rows"]):
                if r_idx in skip_width_rows:
                    continue
                # Ở các dòng thông tin chung (trước bảng đầu tiên), bỏ qua cột B nếu nội dung quá dài? Không, chỉ clamp hợp lý
                val_str = str(r_vals[c_idx]) if c_idx < len(r_vals) and r_vals[c_idx] is not None else ""
                # Nếu có xuống dòng, lấy dòng dài nhất
                line_len = max((len(line) for line in val_str.split("\n")), default=0)
                if r_idx in hdr_set:
                    line_len = max(line_len, len(val_str))
                if line_len > max_chars:
                    max_chars = line_len
            first_hdr_is_stt = bool(
                ns["header_row_indices"]
                and 0 <= ns["header_row_indices"][0] < len(ns["rows"])
                and len(ns["rows"][ns["header_row_indices"][0]]) > 0
                and str(ns["rows"][ns["header_row_indices"][0]][0]).strip().upper() == "STT"
            )
            if c_idx == 0 and first_hdr_is_stt:
                px_width = 58
            elif c_idx == 0:
                px_width = min(max(int(max_chars * 8.5 + 24), 210), 260)
            else:
                px_width = min(max(int(max_chars * 8.2 + 28), 105), 320)
            format_requests.append({
                "updateDimensionProperties": {
                    "range": {"sheetId": sid, "dimension": "COLUMNS", "startIndex": c_idx, "endIndex": c_idx + 1},
                    "properties": {"pixelSize": px_width},
                    "fields": "pixelSize",
                }
            })

        # Thêm biểu đồ cột/thanh nếu có dữ liệu (tách riêng để lỗi chart không làm mất định dạng bảng)
        ch = ns.get("chart")
        if isinstance(ch, dict) and ch.get("end_row", 0) > ch.get("start_row", 0) + 1:
            start_r = int(ch["start_row"])
            end_r = int(ch["end_row"])
            dom_col = int(ch.get("domain_col", 0))
            ser_col = int(ch.get("series_col", 1))
            chart_type = (ch.get("chart_type") or "COLUMN").upper()
            series_axis = "BOTTOM_AXIS" if chart_type == "BAR" else "LEFT_AXIS"
            chart_requests.append({
                "addChart": {
                    "chart": {
                        "spec": {
                            "title": ch.get("title") or "Biểu đồ thống kê",
                            "basicChart": {
                                "chartType": chart_type,
                                "legendPosition": "BOTTOM_LEGEND",
                                "headerCount": 1,
                                "axis": [
                                    {"position": "BOTTOM_AXIS", "title": ch.get("x_title") or ""},
                                    {"position": "LEFT_AXIS", "title": ch.get("y_title") or "Số lượng"},
                                ],
                                "domains": [{
                                    "domain": {
                                        "sourceRange": {
                                            "sources": [{
                                                "sheetId": sid,
                                                "startRowIndex": start_r,
                                                "endRowIndex": end_r,
                                                "startColumnIndex": dom_col,
                                                "endColumnIndex": dom_col + 1,
                                            }]
                                        }
                                    }
                                }],
                                "series": [{
                                    "series": {
                                        "sourceRange": {
                                            "sources": [{
                                                "sheetId": sid,
                                                "startRowIndex": start_r,
                                                "endRowIndex": end_r,
                                                "startColumnIndex": ser_col,
                                                "endColumnIndex": ser_col + 1,
                                            }]
                                        }
                                    },
                                    "targetAxis": series_axis,
                                    "color": navy,
                                }],
                            },
                        },
                        "position": {
                            "overlayPosition": {
                                "anchorCell": {
                                    "sheetId": sid,
                                    "rowIndex": 2,
                                    "columnIndex": col_count + 1,
                                },
                                "widthPixels": 560,
                                "heightPixels": 340,
                            }
                        },
                    }
                }
            })

    if format_requests:
        try:
            fmt_resp = await client.post(
                f"{GOOGLE_SHEETS_API_BASE}/{spreadsheet_id}:batchUpdate",
                headers={"Authorization": f"Bearer {access_token}"},
                json={"requests": format_requests},
            )
            if fmt_resp.status_code != 200:
                logger.warning(f"Google Sheets formatting warning ({fmt_resp.status_code}): {fmt_resp.text}")
        except Exception as fmt_err:
            logger.warning(f"Google Sheets formatting skipped: {fmt_err}")

    if chart_requests:
        try:
            ch_resp = await client.post(
                f"{GOOGLE_SHEETS_API_BASE}/{spreadsheet_id}:batchUpdate",
                headers={"Authorization": f"Bearer {access_token}"},
                json={"requests": chart_requests},
            )
            if ch_resp.status_code != 200:
                logger.warning(f"Google Sheets chart warning ({ch_resp.status_code}): {ch_resp.text}")
        except Exception as ch_err:
            logger.warning(f"Google Sheets chart skipped: {ch_err}")

    return {
        "success": True,
        "spreadsheet_id": spreadsheet_id,
        "spreadsheet_url": spreadsheet_url,
        "folder_name": sub_folder_name,
        "updated_existing": is_updated_existing,
    }
