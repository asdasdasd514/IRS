"""
School Counter Service - Quản lý và đồng bộ Counter Cache cho collection `schools`
Tự động duy trì 3 trường số liệu tổng hợp trong mỗi tài liệu trường học:
- `total_visits`: Tổng số lần đã ghé thăm trường từ trước tới nay
- `total_tickets`: Tổng số phiếu tuyển sinh đã thu thập được từ trước tới nay
- `last_visited_at`: Thời điểm ghé thăm gần nhất
"""
import logging
from datetime import datetime, timezone
from app.core.database import get_database

logger = logging.getLogger(__name__)


def compute_waypoint_ticket_total(tickets) -> int:
    """
    Tính tổng số phiếu thực tế tại 1 điểm dừng (waypoint):
      total = max(tổng phiếu nhập tay MANUAL_COUNT, tổng phiếu học sinh điền form / scan)
    - Không cộng chồng học sinh điền form (QR_ONLINE, PAPER_SCAN, GOOGLE_FORM...) lên tổng phiếu đã nhập.
    - Không trừ ngược vào MANUAL_COUNT (giữ nguyên số tổng người dùng nhập).
    - Nếu chưa nhập tổng (0) hoặc số học sinh điền form/scan vượt mốc đã nhập -> lấy số lớn hơn.
    """
    manual_total = 0
    detail_total = 0
    for t in (tickets or []):
        if not isinstance(t, dict) or t.get("is_deleted"):
            continue
        raw = t.get("tickets_collected")
        if t.get("source") == "MANUAL_COUNT":
            try:
                val = int(raw) if raw is not None else 0
            except (ValueError, TypeError):
                val = 0
            manual_total += max(0, val)
        else:
            try:
                val = int(raw) if raw is not None else 1
            except (ValueError, TypeError):
                val = 1
            detail_total += max(1, val)
    return max(manual_total, detail_total)


def _compute_school_points_ticket_total(all_points: list, extra_camp_tickets: list) -> int:
    """Tính tổng phiếu tích lũy của 1 trường qua nhiều điểm dừng / chiến dịch (mỗi điểm dừng áp dụng max(manual, detail))."""
    seen_point_ids = set()
    seen_ticket_ids = set()
    wp_buckets = {}
    camp_to_wp = {}

    for pt in (all_points or []):
        pt_id = pt.get("id") or str(pt.get("_id") or "")
        if pt_id and pt_id in seen_point_ids:
            continue
        if pt_id:
            seen_point_ids.add(pt_id)
        pt_active = []
        for t in (pt.get("tickets") or []):
            if not isinstance(t, dict) or t.get("is_deleted"):
                continue
            tid = t.get("id")
            if tid and tid in seen_ticket_ids:
                continue
            if tid:
                seen_ticket_ids.add(tid)
            pt_active.append(t)
        bucket_key = pt_id or f"pt-{len(wp_buckets)}"
        wp_buckets[bucket_key] = pt_active
        cid = pt.get("campaign_id")
        if cid:
            camp_to_wp[str(cid)] = bucket_key

    orphan_by_camp = {}
    for t in (extra_camp_tickets or []):
        if not isinstance(t, dict) or t.get("is_deleted"):
            continue
        tid = t.get("id")
        if tid and tid in seen_ticket_ids:
            continue
        if tid:
            seen_ticket_ids.add(tid)
        t_wid = str(t.get("waypoint_id") or "")
        t_cid = str(t.get("campaign_id") or "")
        if t_wid and t_wid in wp_buckets:
            wp_buckets[t_wid].append(t)
        elif t_cid and t_cid in camp_to_wp:
            wp_buckets[camp_to_wp[t_cid]].append(t)
        else:
            orphan_by_camp.setdefault(t_cid or "orphan", []).append(t)

    total = sum(compute_waypoint_ticket_total(tks) for tks in wp_buckets.values())
    total += sum(compute_waypoint_ticket_total(tks) for tks in orphan_by_camp.values())
    return total


async def sync_single_school_tickets(db, school_id: str) -> int:
    """Tính lại và cập nhật chính xác `total_tickets` cho 1 trường học theo quy tắc max(phiếu nhập, HS điền form) từng điểm dừng."""
    if not school_id:
        return 0
    school_doc = await db.schools.find_one(
        {"$or": [{"id": school_id}, {"code": school_id}], "is_deleted": {"$ne": True}},
        {"_id": 1, "id": 1, "code": 1},
    )
    if not school_doc:
        return 0

    sid = school_doc.get("id") or str(school_doc.get("_id"))
    scode = school_doc.get("code")
    match_or = [{"school_id": sid}]
    if scode and scode != sid:
        match_or.append({"school_id": scode})

    query = {"$or": match_or, "is_deleted": {"$ne": True}}
    cw_items = await db.campaign_waypoints.find(query, {"id": 1, "campaign_id": 1, "tickets": 1}).to_list(length=1000)
    w_items = await db.waypoints.find(query, {"id": 1, "campaign_id": 1, "tickets": 1}).to_list(length=1000)

    extra_camp_tickets = []
    camp_match_ids = [x for x in (sid, scode) if x]
    if camp_match_ids:
        async for camp in db.campaigns.find(
            {"is_deleted": {"$ne": True}, "tickets.school_id": {"$in": camp_match_ids}},
            {"id": 1, "tickets": 1},
        ):
            for t in (camp.get("tickets") or []):
                if isinstance(t, dict) and not t.get("is_deleted") and t.get("school_id") in camp_match_ids:
                    t_copy = dict(t)
                    if not t_copy.get("campaign_id"):
                        t_copy["campaign_id"] = camp.get("id")
                    extra_camp_tickets.append(t_copy)

    total_tickets = _compute_school_points_ticket_total(cw_items + w_items, extra_camp_tickets)
    await db.schools.update_one(
        {"_id": school_doc["_id"]},
        {"$set": {"total_tickets": total_tickets, "updated_at": datetime.now(timezone.utc)}},
    )
    return total_tickets


async def increment_school_visit(db, school_id: str, visited_time: datetime = None):
    """Tăng biến đếm tổng số lần ghé thăm cho trường học (O(1) Atomic)"""
    if not school_id:
        return
    now = datetime.now(timezone.utc)
    v_time = visited_time or now
    await db.schools.update_one(
        {"$or": [{"id": school_id}, {"code": school_id}], "is_deleted": {"$ne": True}},
        {
            "$inc": {"total_visits": 1},
            "$set": {"last_visited_at": v_time, "updated_at": now}
        }
    )


async def decrement_school_visit(db, school_id: str):
    """Giảm biến đếm khi hoàn tác check-in"""
    if not school_id:
        return
    now = datetime.now(timezone.utc)
    await db.schools.update_one(
        {"$or": [{"id": school_id}, {"code": school_id}], "is_deleted": {"$ne": True}},
        {
            "$inc": {"total_visits": -1},
            "$set": {"updated_at": now}
        }
    )
    # Đảm bảo không âm
    await db.schools.update_one(
        {"$or": [{"id": school_id}, {"code": school_id}], "total_visits": {"$lt": 0}},
        {"$set": {"total_visits": 0}}
    )


async def increment_school_tickets(db, school_id: str, tickets_count: int):
    """Đồng bộ chính xác tổng số phiếu của trường theo quy tắc max(phiếu nhập, HS điền form) từng điểm dừng."""
    if not school_id:
        return
    await sync_single_school_tickets(db, school_id)


async def decrement_school_tickets(db, school_id: str, tickets_count: int):
    """Đồng bộ chính xác tổng số phiếu của trường sau khi xóa/sửa phiếu."""
    if not school_id:
        return
    await sync_single_school_tickets(db, school_id)


async def sync_all_school_counters():
    """
    Quét và tính toán lại chính xác 100% các biến đếm total_visits, total_tickets, last_visited_at
    cho toàn bộ trường học trong collection `schools`.
    Chạy khi khởi động hoặc gọi thủ công qua API.
    """
    db = get_database()
    if db is None:
        logger.warning("Database chưa sẵn sàng để đồng bộ Counter Cache")
        return 0

    def _to_utc_dt(val):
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

    # Gom sẵn các phiếu lưu trực tiếp ở cấp chiến dịch (campaigns.tickets) theo school_id
    campaign_tickets_by_school = {}
    async for camp in db.campaigns.find(
        {"is_deleted": {"$ne": True}, "tickets": {"$exists": True, "$ne": []}},
        {"tickets": 1}
    ):
        for t in camp.get("tickets") or []:
            if t.get("is_deleted"):
                continue
            sid = t.get("school_id")
            if sid:
                campaign_tickets_by_school.setdefault(sid, []).append(t)

    schools = await db.schools.find({"is_deleted": {"$ne": True}}).to_list(length=3000)
    synced_count = 0

    for s in schools:
        school_id = s.get("id") or str(s.get("_id"))
        school_code = s.get("code")

        match_or = []
        if school_id:
            match_or.append({"school_id": school_id})
        if school_code:
            match_or.append({"school_id": school_code})

        if not match_or:
            continue

        query = {"$or": match_or, "is_deleted": {"$ne": True}}

        cw_items = await db.campaign_waypoints.find(query).to_list(length=1000)
        w_items = await db.waypoints.find(query).to_list(length=1000)
        all_points = cw_items + w_items

        total_visits = 0
        last_visited_at = None

        seen_point_ids = set()
        for pt in all_points:
            pt_id = pt.get("id")
            if pt_id in seen_point_ids:
                continue
            seen_point_ids.add(pt_id)

            logs = [l for l in pt.get("visit_logs", []) if not l.get("is_deleted")]
            if pt.get("is_visited"):
                total_visits += max(1, len(logs))
            elif len(logs) > 0:
                total_visits += len(logs)

            v_dt = _to_utc_dt(pt.get("visited_at"))
            if v_dt and (not last_visited_at or v_dt > last_visited_at):
                last_visited_at = v_dt

            for l in logs:
                l_dt = _to_utc_dt(l.get("visit_date") or l.get("created_at"))
                if l_dt and (not last_visited_at or l_dt > last_visited_at):
                    last_visited_at = l_dt

            for t in pt.get("tickets", []):
                if not isinstance(t, dict) or t.get("is_deleted"):
                    continue
                t_dt = _to_utc_dt(t.get("collection_date") or t.get("created_at"))
                if t_dt and (not last_visited_at or t_dt > last_visited_at):
                    last_visited_at = t_dt

        extra_camp_tickets = []
        if school_id and school_id in campaign_tickets_by_school:
            extra_camp_tickets.extend(campaign_tickets_by_school[school_id])
        if school_code and school_code != school_id and school_code in campaign_tickets_by_school:
            extra_camp_tickets.extend(campaign_tickets_by_school[school_code])
        for t in extra_camp_tickets:
            t_dt = _to_utc_dt(t.get("collection_date") or t.get("created_at"))
            if t_dt and (not last_visited_at or t_dt > last_visited_at):
                last_visited_at = t_dt

        total_tickets = _compute_school_points_ticket_total(all_points, extra_camp_tickets)

        await db.schools.update_one(
            {"_id": s["_id"]},
            {
                "$set": {
                    "total_visits": total_visits,
                    "total_tickets": total_tickets,
                    "last_visited_at": last_visited_at,
                    "updated_at": datetime.now(timezone.utc)
                }
            }
        )
        synced_count += 1

    logger.info(f"✅ [Counter Cache]: Đã đồng bộ số liệu cho {synced_count} trường học thành công.")
    return synced_count
