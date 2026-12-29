"""
Unified Waypoint & Campaign Waypoint Management API
Tách bạch hoàn toàn:
- `waypoints`: Điểm dừng cố định / POI trên bản đồ.
- `campaign_waypoints`: Điểm dừng trong chiến dịch / chuyến đi (kèm visit_logs, tickets).
- `schools`: Toàn bộ hồ sơ trường học (Ban giám hiệu, mô tả, website, tuyển sinh).
"""

from fastapi import APIRouter, HTTPException, status, Query, Depends
from app.services.auth_service import get_current_admin_user, get_current_user
from typing import List, Optional
from datetime import datetime, timezone, timedelta
import re
import uuid

from app.core.database import get_database
from app.schemas import (
    WaypointType,
    WaypointCreate,
    WaypointUpdate,
    WaypointResponse,
    CampaignWaypointResponse,
    CampaignWaypointCreate,
    CampaignWaypointUpdate
)
from app.schemas.waypoint_schemas import (
    WaypointDetailCreate, WaypointDetailUpdate, WaypointDetailResponse,
    VisitLogCreate, VisitLogUpdate, VisitLogResponse,
    TicketCreate, TicketUpdate, TicketResponse, ManualTicketUpdate
)
from app.services.trip_service import sync_waypoint_to_school
from app.services.school_counter_service import increment_school_tickets, decrement_school_tickets

router = APIRouter(prefix="/waypoints", tags=["Waypoints"])


async def format_waypoint_response_async(db, wp: dict) -> WaypointResponse:
    """Định dạng waypoint và tự động populate thông tin trường từ schools"""
    doc = dict(wp)
    doc.pop("_id", None)
    if doc.get("school_id"):
        school = await db.schools.find_one({
            "$or": [{"id": doc["school_id"]}, {"code": doc["school_id"]}],
            "is_deleted": {"$ne": True}
        })
        if school:
            school.pop("_id", None)
            doc["school"] = school
    return WaypointResponse.model_validate(doc)


async def find_any_point(db, point_id: str):
    """Tìm điểm dừng trong campaign_waypoints hoặc waypoints hoặc schools"""
    wp = await db.campaign_waypoints.find_one({"id": point_id, "is_deleted": {"$ne": True}})
    is_campaign_wp = True
    if not wp:
        wp = await db.waypoints.find_one({"id": point_id, "is_deleted": {"$ne": True}})
        is_campaign_wp = False
    if not wp:
        wp = await db.waypoints.find_one({
            "$or": [{"school_id": point_id}, {"id": point_id}],
            "is_deleted": {"$ne": True}
        })
        is_campaign_wp = False
    if not wp:
        school = await db.schools.find_one({
            "$or": [{"id": point_id}, {"code": point_id}],
            "is_deleted": {"$ne": True}
        })
        if school:
            wp = {
                "id": school.get("id"),
                "school_id": school.get("id"),
                "name": school.get("name"),
                "address": school.get("address"),
                "lat": school.get("lat"),
                "lng": school.get("lng"),
                "type": "SCHOOL",
                "notes": school.get("notes"),
                "contact_phone": school.get("contact_phone"),
                "contact_email": school.get("contact_email"),
                "google_map_url": school.get("google_map_url"),
                "created_at": school.get("created_at"),
                "updated_at": school.get("updated_at")
            }
            is_campaign_wp = False
    return wp, is_campaign_wp


# ==================== 1. QUẢN LÝ ĐIỂM DỪNG BẢN ĐỒ (WAYPOINTS) ====================

@router.get("", response_model=List[WaypointResponse])
async def list_waypoints(
    school_id: Optional[str] = Query(None, description="Lọc theo mã trường"),
    type: Optional[WaypointType] = Query(None, description="Lọc theo loại điểm dừng"),
    search: Optional[str] = Query(None, description="Tìm kiếm theo tên trường hoặc địa chỉ"),
    skip: int = Query(0, ge=0),
    limit: int = Query(200, ge=1, le=1000),
    current_user: dict = Depends(get_current_user),
):
    """Lấy danh sách các điểm dừng / POI trên bản đồ"""
    db = get_database()
    query: dict = {"is_deleted": {"$ne": True}}
    if school_id:
        query["school_id"] = school_id
    if type:
        query["type"] = type.value if hasattr(type, "value") else str(type)
    if search:
        search_regex = {"$regex": re.escape(search.strip()), "$options": "i"}
        query["$or"] = [
            {"name": search_regex},
            {"address": search_regex},
            {"school_id": search_regex}
        ]

    cursor = db.waypoints.find(query).skip(skip).limit(limit)
    items = await cursor.to_list(length=limit)
    return [await format_waypoint_response_async(db, w) for w in items]


@router.post("", response_model=WaypointResponse, status_code=status.HTTP_201_CREATED)
async def create_waypoint(
    waypoint_data: WaypointCreate,
    current_admin: dict = Depends(get_current_admin_user),
):
    """Thêm địa điểm / điểm dừng mới trên bản đồ"""
    db = get_database()
    wp_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc)

    wp_dict = waypoint_data.model_dump(exclude_unset=True)
    if "type" in wp_dict and hasattr(wp_dict["type"], "value"):
        wp_dict["type"] = wp_dict["type"].value

    # Tự động lấy tọa độ từ schools nếu có school_id mà thiếu
    if waypoint_data.school_id:
        school = await db.schools.find_one({
            "$or": [{"id": waypoint_data.school_id}, {"code": waypoint_data.school_id}],
            "is_deleted": {"$ne": True}
        })
        if school:
            if not wp_dict.get("name") or wp_dict.get("name") == "string":
                wp_dict["name"] = school.get("name", wp_dict.get("name"))
            if not wp_dict.get("address"):
                wp_dict["address"] = school.get("address")
            if not wp_dict.get("lat") and school.get("lat"):
                wp_dict["lat"] = school.get("lat")
            if not wp_dict.get("lng") and school.get("lng"):
                wp_dict["lng"] = school.get("lng")

    wp_doc = {
        **wp_dict,
        "id": wp_id,
        "is_deleted": False,
        "created_at": now,
        "updated_at": now
    }
    await db.waypoints.insert_one(wp_doc)
    return await format_waypoint_response_async(db, wp_doc)


@router.get("/{waypoint_id}", response_model=WaypointResponse)
async def get_waypoint_by_id(
    waypoint_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Lấy thông tin điểm dừng theo ID (hỗ trợ cả id, school_id, hoặc code)"""
    db = get_database()
    wp, _ = await find_any_point(db, waypoint_id)
    if not wp:
        raise HTTPException(status_code=404, detail="Không tìm thấy điểm dừng")
    return await format_waypoint_response_async(db, wp)


@router.patch("/{waypoint_id}", response_model=WaypointResponse)
async def update_waypoint(
    waypoint_id: str,
    waypoint_data: WaypointUpdate,
    current_admin: dict = Depends(get_current_admin_user),
):
    """Cập nhật tọa độ, tên hoặc ghi chú của điểm dừng"""
    db = get_database()
    wp = await db.waypoints.find_one({"id": waypoint_id, "is_deleted": {"$ne": True}})
    if not wp:
        raise HTTPException(status_code=404, detail="Không tìm thấy điểm dừng")

    update_dict = waypoint_data.model_dump(exclude_unset=True)
    if "type" in update_dict and hasattr(update_dict["type"], "value"):
        update_dict["type"] = update_dict["type"].value

    now = datetime.now(timezone.utc)
    update_dict["updated_at"] = now
    await db.waypoints.update_one({"id": waypoint_id}, {"$set": update_dict})

    updated_wp = await db.waypoints.find_one({"id": waypoint_id})
    return await format_waypoint_response_async(db, updated_wp)


@router.delete("/{waypoint_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_waypoint(
    waypoint_id: str,
    current_admin: dict = Depends(get_current_admin_user),
):
    """Xóa mềm điểm dừng trên bản đồ"""
    db = get_database()
    now = datetime.now(timezone.utc)
    wp = await db.waypoints.find_one({"id": waypoint_id, "is_deleted": {"$ne": True}})
    if not wp:
        raise HTTPException(status_code=404, detail="Không tìm thấy điểm dừng")

    await db.waypoints.update_one(
        {"id": waypoint_id},
        {"$set": {"is_deleted": True, "deleted_at": now, "updated_at": now}}
    )


# ==================== 2. THÔNG TIN CHI TIẾT TRƯỜNG HỌC (TỪ SCHOOLS) ====================

@router.get("/{waypoint_id}/detail", response_model=WaypointDetailResponse | None)
async def get_waypoint_detail(
    waypoint_id: str,
    current_user: dict = Depends(get_current_user),
):
    """
    Xem chi tiết thông tin trường học:
    Truy vấn trực tiếp từ bảng `schools` theo `school_id` của điểm dừng.
    """
    db = get_database()
    wp, _ = await find_any_point(db, waypoint_id)
    if not wp:
        return None

    school_id = wp.get("school_id")
    school = None
    if school_id:
        school = await db.schools.find_one({
            "$or": [{"id": school_id}, {"code": school_id}],
            "is_deleted": {"$ne": True}
        })

    board = school.get("school_board") if school else {}

    def ensure_utc(dt):
        if not dt:
            return None
        if isinstance(dt, datetime):
            if dt.tzinfo is None:
                return dt.replace(tzinfo=timezone.utc)
            return dt.astimezone(timezone.utc)
        if isinstance(dt, str):
            try:
                clean_str = dt.replace("Z", "+00:00")
                parsed = datetime.fromisoformat(clean_str)
                if parsed.tzinfo is None:
                    parsed = parsed.replace(tzinfo=timezone.utc)
                else:
                    parsed = parsed.astimezone(timezone.utc)
                return parsed
            except Exception:
                return None
        return None

    # Thu thập toàn bộ ghi chú thực địa (field_notes) của trường học + ghi chú độc lập khớp trường/điểm dừng
    collected_notes = []
    seen_note_ids = set()
    if school:
        for fn in (school.get("field_notes") or []):
            if not isinstance(fn, dict) or fn.get("is_deleted"):
                continue
            nid = str(fn.get("id") or fn.get("_id") or "")
            if nid and nid in seen_note_ids:
                continue
            if nid:
                seen_note_ids.add(nid)
            fn_copy = {k: v for k, v in fn.items() if k != "_id"}
            if not fn_copy.get("id") and nid:
                fn_copy["id"] = nid
            c_dt = ensure_utc(fn_copy.get("created_at"))
            if c_dt:
                fn_copy["created_at"] = c_dt.isoformat()
            u_dt = ensure_utc(fn_copy.get("updated_at"))
            if u_dt:
                fn_copy["updated_at"] = u_dt.isoformat()
            collected_notes.append(fn_copy)

    match_note_or = []
    if school and school.get("id"):
        match_note_or.append({"school_id": school.get("id")})
    if wp.get("school_id"):
        match_note_or.append({"school_id": wp.get("school_id")})
    if wp.get("id"):
        match_note_or.append({"waypoint_id": wp.get("id")})
    if match_note_or:
        standalone_docs = await db.field_notes.find({
            "$or": match_note_or,
            "is_deleted": {"$ne": True},
        }).to_list(length=200)
        for fn in standalone_docs:
            nid = str(fn.get("id") or fn.get("_id") or "")
            if nid and nid in seen_note_ids:
                continue
            if nid:
                seen_note_ids.add(nid)
            fn_copy = {k: v for k, v in fn.items() if k != "_id"}
            if not fn_copy.get("id") and nid:
                fn_copy["id"] = nid
            c_dt = ensure_utc(fn_copy.get("created_at"))
            if c_dt:
                fn_copy["created_at"] = c_dt.isoformat()
            u_dt = ensure_utc(fn_copy.get("updated_at"))
            if u_dt:
                fn_copy["updated_at"] = u_dt.isoformat()
            collected_notes.append(fn_copy)

    collected_notes.sort(
        key=lambda x: str(x.get("created_at") or x.get("updated_at") or ""),
        reverse=True,
    )

    return WaypointDetailResponse(
        id=wp.get("id"),
        waypoint_id=wp.get("id"),
        location_type=(school.get("location_type") if school else None) or wp.get("location_type"),
        description=school.get("description") if school else None,
        image_url=school.get("image_url") if school else None,
        website=school.get("website") if school else None,
        facebook=school.get("facebook") if school else None,
        representative_name=school.get("representative_name") if school else None,
        representative_phone=school.get("representative_phone") if school else None,
        contact_phone=school.get("contact_phone") if school else wp.get("contact_phone"),
        contact_email=school.get("contact_email") if school else wp.get("contact_email"),
        principal_name=(board.get("principal_name") if board else None) or (school.get("principal_name") if school else None),
        principal_phone=(board.get("principal_phone") if board else None) or (school.get("principal_phone") if school else None),
        vice_principal_name=(board.get("vice_principal_name") if board else None) or (school.get("vice_principal_name") if school else None),
        vice_principal_phone=(board.get("vice_principal_phone") if board else None) or (school.get("vice_principal_phone") if school else None),
        admissions_info=school.get("admissions_info") if school else None,
        our_contact_person=school.get("our_contact_person") if school else None,
        our_contact_role=school.get("our_contact_role") if school else None,
        contact_process=school.get("contact_process") if school else None,
        total_contact_attempts=school.get("total_contact_attempts", school.get("total_visits", 0)) if school else 0,
        total_visits=school.get("total_visits", 0) if school else 0,
        total_tickets=school.get("total_tickets", 0) if school else 0,
        last_visited_at=ensure_utc(school.get("last_visited_at")) if school else None,
        notes=wp.get("notes") or (school.get("notes") if school else None),
        field_notes=collected_notes,
        google_map_url=school.get("google_map_url") if school else wp.get("google_map_url"),
        created_at=ensure_utc(wp.get("created_at")),
        updated_at=ensure_utc(wp.get("updated_at"))
    )


@router.patch("/{waypoint_id}/detail", response_model=WaypointDetailResponse)
async def update_waypoint_detail(
    waypoint_id: str,
    detail_data: WaypointDetailUpdate,
    current_admin: dict = Depends(get_current_admin_user)
):
    """
    Cập nhật thông tin trường học:
    Cập nhật trực tiếp vào bảng `schools`, tách bạch hoàn toàn với bản đồ.
    """
    db = get_database()
    wp, is_cw = await find_any_point(db, waypoint_id)
    if not wp:
        raise HTTPException(status_code=404, detail="Không tìm thấy điểm dừng")

    school_id = wp.get("school_id")
    update_dict = detail_data.model_dump(exclude_unset=True)

    if school_id:
        await sync_waypoint_to_school(db, school_id, update_dict)

    # Nếu có cập nhật notes riêng của điểm dừng
    if "notes" in update_dict:
        col = db.campaign_waypoints if is_cw else db.waypoints
        await col.update_one({"id": waypoint_id}, {"$set": {"notes": update_dict["notes"]}})

    return await get_waypoint_detail(waypoint_id, current_user=current_admin)


# ==================== 3. LỊCH SỬ GHÉ THĂM (VISIT LOGS) ====================

@router.get("/{waypoint_id}/visit-logs", response_model=List[VisitLogResponse])
async def get_visit_logs(
    waypoint_id: str,
    current_user: dict = Depends(get_current_user),
):
    """
    Lấy danh sách nhật ký ghé thăm của trường qua TẤT CẢ các chuyến đi:
    Hiển thị rõ ràng: Ngày ghé, Giờ tới, Mã chuyến đi (trip_code), Tên chuyến đi (trip_name),
    Trưởng đoàn (leader_name), Thành viên (members_names). Tuyệt đối không có tài xế.
    """
    db = get_database()
    wp, _ = await find_any_point(db, waypoint_id)
    if not wp:
        raise HTTPException(status_code=404, detail="Không tìm thấy điểm dừng")

    school_id = wp.get("school_id")

    # 1. Tìm tất cả các điểm dừng của trường này qua mọi chuyến đi (cả campaign_waypoints và waypoints)
    related_wps = []
    if school_id:
        cw_list = await db.campaign_waypoints.find({
            "$or": [{"school_id": school_id}, {"id": waypoint_id}],
            "is_deleted": {"$ne": True}
        }).to_list(length=500)
        legacy_list = await db.waypoints.find({
            "$or": [{"school_id": school_id}, {"id": waypoint_id}],
            "is_deleted": {"$ne": True}
        }).to_list(length=500)

        seen_ids = set()
        for item in cw_list + legacy_list:
            item_id = item.get("id")
            if item_id and item_id not in seen_ids:
                seen_ids.add(item_id)
                related_wps.append(item)

    if not related_wps:
        related_wps = [wp]

    trip_cache = {}
    async def get_trip_info(t_id):
        if not t_id:
            return None, None, None, None
        if t_id not in trip_cache:
            t = await db.admission_trips.find_one({"id": t_id})
            if not t:
                t = await db.campaigns.find_one({"id": t_id})
            if t:
                t_code = t.get("trip_code") or t.get("name")
                t_name = (t.get("trip_name") or t.get("name") or "").strip() or None
                if (not t_name or t_name == t_code) and t.get("campaign_id"):
                    camp_doc = await db.campaigns.find_one(
                        {"$or": [{"id": t["campaign_id"]}, {"_id": t["campaign_id"]}]},
                        {"name": 1},
                    )
                    if camp_doc and camp_doc.get("name"):
                        t_name = str(camp_doc["name"]).strip()
                team = t.get("team") or {}
                leader_name = team.get("leader_name") if isinstance(team, dict) else getattr(team, "leader_name", None)
                raw_members = team.get("members", []) if isinstance(team, dict) else getattr(team, "members", [])
                members_list = []
                for m in raw_members:
                    if isinstance(m, dict) and m.get("name"):
                        members_list.append(m.get("name"))
                    elif hasattr(m, "name") and m.name:
                        members_list.append(m.name)
                    elif isinstance(m, str):
                        members_list.append(m)
                members_names = ", ".join(members_list) if members_list else None
                trip_cache[t_id] = (t_code, t_name, leader_name, members_names)
            else:
                trip_cache[t_id] = (None, None, None, None)
        return trip_cache[t_id]

    active_logs = []
    seen_log_ids = set()

    def parse_to_datetime(val) -> datetime:
        if not val:
            return datetime.min.replace(tzinfo=timezone.utc)
        if isinstance(val, datetime):
            if val.tzinfo is None:
                return val.replace(tzinfo=timezone.utc)
            return val
        if isinstance(val, str):
            try:
                clean_str = val.replace("Z", "+00:00")
                dt = datetime.fromisoformat(clean_str)
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                return dt
            except Exception:
                return datetime.min.replace(tzinfo=timezone.utc)
        return datetime.min.replace(tzinfo=timezone.utc)

    for item in related_wps:
        t_id = item.get("trip_id")
        t_code, t_name, leader_name, members_names = await get_trip_info(t_id)

        # Lấy các visit_logs đã tạo thủ công
        for log in item.get("visit_logs", []):
            if not log.get("is_deleted") and log.get("id") not in seen_log_ids:
                seen_log_ids.add(log.get("id"))
                log_copy = dict(log)
                log_copy["waypoint_id"] = log_copy.get("waypoint_id") or item.get("id") or waypoint_id
                log_copy["visit_content"] = log_copy.get("visit_content") or log_copy.get("notes") or "Đoàn đã ghé thăm và làm việc tại trường"
                log_copy["trip_id"] = t_id
                log_copy["trip_code"] = t_code
                log_copy["trip_name"] = t_name
                log_copy["leader_name"] = leader_name
                log_copy["members_names"] = members_names
                log_copy["visit_date"] = parse_to_datetime(log.get("visit_date") or log.get("check_in_at") or log.get("created_at"))
                log_copy["created_at"] = parse_to_datetime(log.get("created_at") or log.get("check_in_at") or log.get("visit_date"))
                active_logs.append(log_copy)

        # Nếu điểm này đã check-in nhưng chưa có visit_log thủ công đang hoạt động, tự sinh 1 bản ghi hiển thị chuyến đã ghé
        active_manual_logs = [l for l in item.get("visit_logs", []) if isinstance(l, dict) and not l.get("is_deleted")]
        if item.get("is_visited") and not active_manual_logs:
            auto_id = f"auto-visit-{item.get('id')}"
            if auto_id not in seen_log_ids:
                seen_log_ids.add(auto_id)
                v_date = item.get("visited_at") or item.get("check_in_at") or item.get("updated_at") or item.get("created_at")
                v_dt = parse_to_datetime(v_date)
                vn_dt = v_dt.astimezone(timezone(timedelta(hours=7))) if v_dt.tzinfo else (v_dt + timedelta(hours=7))
                time_str = vn_dt.strftime("%H:%M ngày %d/%m/%Y")

                content = f"Đã check-in lúc {time_str}" if time_str else "Đã check-in"

                active_logs.append({
                    "id": auto_id,
                    "waypoint_id": item.get("id") or waypoint_id,
                    "visit_content": content,
                    "visit_date": v_dt,
                    "created_at": v_dt,
                    "images": [],
                    "trip_id": t_id,
                    "trip_code": t_code,
                    "trip_name": t_name,
                    "leader_name": leader_name,
                    "members_names": members_names
                })

    active_logs.sort(key=lambda x: parse_to_datetime(x.get("visit_date") or x.get("created_at")), reverse=True)
    return [VisitLogResponse.model_validate(log) for log in active_logs]


@router.post("/{waypoint_id}/visit-logs", response_model=VisitLogResponse, status_code=status.HTTP_201_CREATED)
async def create_visit_log(
    waypoint_id: str,
    log_data: VisitLogCreate,
    current_user: dict = Depends(get_current_user),
):
    """Thêm nhật ký ghé thăm mới vào điểm dừng ($push)"""
    db = get_database()
    wp, is_cw = await find_any_point(db, waypoint_id)
    if not wp:
        raise HTTPException(status_code=404, detail="Không tìm thấy điểm dừng")

    now = datetime.now(timezone.utc)
    visit_date = log_data.visit_date or now
    log_id = str(uuid.uuid4())
    log_doc = {
        "id": log_id,
        "waypoint_id": waypoint_id,
        "visit_content": log_data.visit_content,
        "image_urls": log_data.image_urls,
        "visit_date": visit_date,
        "created_at": now,
        "images": [],
        "is_deleted": False
    }

    if log_data.image_urls:
        urls = [u.strip() for u in log_data.image_urls.split(",") if u.strip()]
        for u in urls:
            log_doc["images"].append({
                "id": str(uuid.uuid4()),
                "cloudinary_url": u,
                "created_at": now
            })

    col = db.campaign_waypoints if is_cw else db.waypoints
    await col.update_one(
        {"id": waypoint_id},
        {"$push": {"visit_logs": log_doc}, "$set": {"updated_at": now}}
    )

    # Đính kèm thông tin chuyến đi, trưởng đoàn, thành viên cho log trả về
    res_dict = dict(log_doc)
    t_id = wp.get("trip_id")
    if t_id:
        t = await db.admission_trips.find_one({"id": t_id})
        if not t:
            t = await db.campaigns.find_one({"id": t_id})
        if t:
            res_dict["trip_id"] = t_id
            res_dict["trip_code"] = t.get("trip_code") or t.get("name")
            res_dict["trip_name"] = t.get("name")
            team = t.get("team") or {}
            res_dict["leader_name"] = team.get("leader_name") if isinstance(team, dict) else getattr(team, "leader_name", None)
            raw_members = team.get("members", []) if isinstance(team, dict) else getattr(team, "members", [])
            members_list = []
            for m in raw_members:
                if isinstance(m, dict) and m.get("name"):
                    members_list.append(m.get("name"))
                elif hasattr(m, "name") and m.name:
                    members_list.append(m.name)
                elif isinstance(m, str):
                    members_list.append(m)
            res_dict["members_names"] = ", ".join(members_list) if members_list else None

    return VisitLogResponse.model_validate(res_dict)


@router.delete("/visit-logs/{log_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_visit_log(log_id: str, current_admin: dict = Depends(get_current_admin_user)):
    """Xóa mềm nhật ký ghé thăm"""
    db = get_database()
    now = datetime.now(timezone.utc)
    
    res = await db.campaign_waypoints.update_one(
        {"visit_logs.id": log_id},
        {"$set": {"visit_logs.$.is_deleted": True, "visit_logs.$.deleted_at": now, "updated_at": now}}
    )
    if res.matched_count == 0:
        await db.waypoints.update_one(
            {"visit_logs.id": log_id},
            {"$set": {"visit_logs.$.is_deleted": True, "visit_logs.$.deleted_at": now, "updated_at": now}}
        )


# ==================== 4. PHIẾU THU THÔNG TIN (TICKETS) ====================

@router.get("/{waypoint_id}/tickets", response_model=List[TicketResponse])
async def get_tickets(
    waypoint_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Lấy danh sách phiếu thu của điểm dừng và lịch sử phiếu của trường học từ trước tới nay (gắn rõ chuyến đi / chiến dịch)"""
    db = get_database()
    wp, is_cw = await find_any_point(db, waypoint_id)
    if not wp:
        raise HTTPException(status_code=404, detail="Không tìm thấy điểm dừng")

    school_id = wp.get("school_id")
    current_trip_id = wp.get("trip_id") if is_cw else None
    current_camp_id = wp.get("campaign_id") if is_cw else None
    tickets = []
    seen_ids = set()

    def _add_ticket(
        t: dict,
        *,
        t_trip_id: Optional[str] = None,
        t_camp_id: Optional[str] = None,
        is_curr_wp: bool = False,
    ):
        t_id = t.get("id")
        if not t.get("is_deleted") and t_id not in seen_ids:
            seen_ids.add(t_id)
            t_copy = dict(t)
            resolved_tid = t_copy.get("trip_id") or t_trip_id
            resolved_cid = t_copy.get("campaign_id") or t_camp_id
            t_copy["trip_id"] = resolved_tid
            t_copy["campaign_id"] = resolved_cid
            t_copy["is_current_waypoint"] = bool(is_curr_wp)
            t_copy["is_current_campaign"] = bool(
                is_curr_wp or (current_camp_id and resolved_cid and str(resolved_cid) == str(current_camp_id))
            )
            tickets.append(t_copy)

    # 1. Phiếu của điểm dừng hiện tại
    for t in wp.get("tickets", []):
        _add_ticket(
            t,
            t_trip_id=wp.get("trip_id"),
            t_camp_id=wp.get("campaign_id"),
            is_curr_wp=True,
        )

    # 2. Phiếu thu từ các chuyến đi / đợt tiếp cận khác của cùng trường này (campaign_waypoints + waypoints)
    if school_id:
        related_cw = await db.campaign_waypoints.find({
            "school_id": school_id,
            "id": {"$ne": waypoint_id},
            "is_deleted": {"$ne": True}
        }).to_list(length=200)
        related_wp = await db.waypoints.find({
            "school_id": school_id,
            "id": {"$ne": waypoint_id},
            "is_deleted": {"$ne": True}
        }).to_list(length=200)
        for r_wp in related_cw + related_wp:
            r_tid = r_wp.get("trip_id")
            r_cid = r_wp.get("campaign_id")
            for t in r_wp.get("tickets", []):
                _add_ticket(
                    t,
                    t_trip_id=r_tid,
                    t_camp_id=r_cid,
                    is_curr_wp=False,
                )

    # 3. Phiếu lưu ở cấp chiến dịch (campaigns.tickets) khớp waypoint_id hoặc school_id
    match_ids = [x for x in {waypoint_id, school_id} if x]
    if match_ids:
        camps_with_tickets = await db.campaigns.find({
            "is_deleted": {"$ne": True},
            "$or": [
                {"tickets.waypoint_id": {"$in": match_ids}},
                {"tickets.school_id": {"$in": match_ids}},
            ]
        }, {"id": 1, "_id": 1, "name": 1, "deployed_trip_id": 1, "tickets": 1}).to_list(length=200)
        for c in camps_with_tickets:
            c_id = c.get("id") or str(c.get("_id"))
            c_tid = c.get("deployed_trip_id")
            for t in c.get("tickets", []):
                if t.get("waypoint_id") in match_ids or t.get("school_id") in match_ids:
                    _add_ticket(
                        t,
                        t_trip_id=t.get("trip_id") or c_tid,
                        t_camp_id=c_id,
                        is_curr_wp=bool(
                            is_cw and (
                                (t.get("waypoint_id") == waypoint_id)
                                or (current_camp_id and str(c_id) == str(current_camp_id))
                            )
                        ),
                    )

    # Batch-lookup tên chuyến đi và tên chiến dịch để hiển thị rõ theo từng chiến dịch
    ref_tids = list({str(t["trip_id"]) for t in tickets if t.get("trip_id")})
    ref_cids = list({str(t["campaign_id"]) for t in tickets if t.get("campaign_id")})
    trip_meta = {}
    if ref_tids:
        t_docs = await db.admission_trips.find(
            {"id": {"$in": ref_tids}},
            {"id": 1, "name": 1, "trip_code": 1, "campaign_id": 1}
        ).to_list(length=500)
        for td in t_docs:
            trip_meta[str(td["id"])] = td
            if td.get("campaign_id") and str(td["campaign_id"]) not in ref_cids:
                ref_cids.append(str(td["campaign_id"]))

    camp_meta = {}
    if ref_cids:
        c_docs = await db.campaigns.find(
            {"id": {"$in": ref_cids}},
            {"id": 1, "name": 1}
        ).to_list(length=500)
        for cd in c_docs:
            camp_meta[str(cd["id"])] = cd.get("name") or "Chiến dịch tuyển sinh"

    def _parse_ticket_dt(val) -> datetime:
        if not val:
            return datetime.min.replace(tzinfo=timezone.utc)
        if isinstance(val, datetime):
            return val if val.tzinfo else val.replace(tzinfo=timezone.utc)
        if isinstance(val, str):
            try:
                dt = datetime.fromisoformat(val.replace("Z", "+00:00"))
                return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
            except Exception:
                return datetime.min.replace(tzinfo=timezone.utc)
        return datetime.min.replace(tzinfo=timezone.utc)

    tickets.sort(key=lambda x: _parse_ticket_dt(x.get("collection_date") or x.get("created_at")), reverse=True)
    normalized = []
    for t in tickets:
        t_copy = dict(t)
        tid_str = str(t_copy.get("trip_id") or "")
        if tid_str and tid_str in trip_meta:
            t_copy["trip_name"] = trip_meta[tid_str].get("name") or trip_meta[tid_str].get("trip_code")
            if not t_copy.get("campaign_id") and trip_meta[tid_str].get("campaign_id"):
                t_copy["campaign_id"] = trip_meta[tid_str]["campaign_id"]
        cid_str = str(t_copy.get("campaign_id") or "")
        if cid_str and cid_str in camp_meta:
            t_copy["campaign_name"] = camp_meta[cid_str]
        if current_camp_id and cid_str == str(current_camp_id):
            t_copy["is_current_campaign"] = True
        if t_copy.get("collection_date"):
            t_copy["collection_date"] = _parse_ticket_dt(t_copy["collection_date"])
        if t_copy.get("created_at"):
            t_copy["created_at"] = _parse_ticket_dt(t_copy["created_at"])
        normalized.append(TicketResponse.model_validate(t_copy))
    return normalized


@router.post("/{waypoint_id}/tickets", response_model=TicketResponse, status_code=status.HTTP_201_CREATED)
async def create_ticket(
    waypoint_id: str,
    ticket_data: TicketCreate,
    current_user: dict = Depends(get_current_user),
):
    """Thêm phiếu thu mới (nhập số lượng phiếu khảo sát) vào điểm dừng ($push)"""
    db = get_database()
    wp, is_cw = await find_any_point(db, waypoint_id)
    if not wp:
        raise HTTPException(status_code=404, detail="Không tìm thấy điểm dừng")

    # Địa điểm khác / điểm dừng chân không áp dụng thu phiếu khảo sát
    wp_loc_type = str(wp.get("location_type") or "").lower()
    if wp.get("type") == "REST_STOP" or wp_loc_type == "other":
        raise HTTPException(status_code=400, detail="Địa điểm khác không áp dụng thu phiếu khảo sát.")
    if wp.get("school_id"):
        sch_check = await db.schools.find_one(
            {"$or": [{"id": wp.get("school_id")}, {"code": wp.get("school_id")}], "is_deleted": {"$ne": True}},
            {"location_type": 1},
        )
        if sch_check and str(sch_check.get("location_type") or "").lower() == "other":
            raise HTTPException(status_code=400, detail="Địa điểm khác không áp dụng thu phiếu khảo sát.")

    if not ticket_data.tickets_collected or ticket_data.tickets_collected < 1:
        raise HTTPException(status_code=400, detail="Số lượng phiếu khảo sát phải lớn hơn 0")

    now = datetime.now(timezone.utc)
    ticket_id = str(uuid.uuid4())
    has_student_info = bool((ticket_data.student_name or "").strip() or (ticket_data.phone or "").strip())
    resolved_source = (ticket_data.source or "").strip() or ("QR_ONLINE" if has_student_info else "MANUAL_COUNT")
    staff_id = str(current_user.get("id") or "").strip() or None
    staff_name = (current_user.get("full_name") or current_user.get("username") or "").strip() or None
    staff_username = (current_user.get("username") or "").strip() or None

    school_id = wp.get("school_id") or wp.get("id")
    ticket_doc = {
        "id": ticket_id,
        "waypoint_id": waypoint_id,
        "school_id": school_id,
        "trip_id": wp.get("trip_id"),
        "campaign_id": wp.get("campaign_id"),
        "visit_number": ticket_data.visit_number or 1,
        "tickets_collected": int(ticket_data.tickets_collected),
        "student_name": (ticket_data.student_name or "").strip() or None,
        "phone": (ticket_data.phone or "").strip() or None,
        "grade": (ticket_data.grade or "").strip() or None,
        "interested_majors": ticket_data.interested_majors or [],
        "source": resolved_source,
        "notes": (ticket_data.notes or "").strip() or None,
        "collected_by_staff_id": staff_id,
        "collected_by_staff_name": staff_name,
        "collected_by_username": staff_username,
        "collection_date": now,
        "created_at": now,
        "is_deleted": False
    }

    col = db.campaign_waypoints if is_cw else db.waypoints
    if resolved_source == "MANUAL_COUNT":
        # Nếu đã có bản ghi MANUAL_COUNT ở điểm dừng này thì cập nhật lại (tránh tạo nhiều dòng trùng)
        existing_tickets = list(wp.get("tickets") or [])
        old_manual_total = sum(
            int(t.get("tickets_collected") or 0)
            for t in existing_tickets
            if not t.get("is_deleted") and t.get("source") == "MANUAL_COUNT"
        )
        if old_manual_total > 0:
            new_total = old_manual_total + int(ticket_data.tickets_collected)
            updated_tickets = []
            kept_primary = None
            for t in existing_tickets:
                if not t.get("is_deleted") and t.get("source") == "MANUAL_COUNT":
                    if kept_primary is None:
                        t_copy = dict(t)
                        t_copy["tickets_collected"] = new_total
                        t_copy["notes"] = None
                        t_copy["collected_by_staff_id"] = staff_id
                        t_copy["collected_by_staff_name"] = staff_name
                        t_copy["collected_by_username"] = staff_username
                        t_copy["updated_at"] = now
                        kept_primary = t_copy
                        updated_tickets.append(t_copy)
                    else:
                        t_del = dict(t)
                        t_del["is_deleted"] = True
                        t_del["updated_at"] = now
                        updated_tickets.append(t_del)
                else:
                    updated_tickets.append(t)
            await col.update_one(
                {"id": waypoint_id},
                {"$set": {"tickets": updated_tickets, "updated_at": now}}
            )
            if school_id and ticket_data.tickets_collected > 0:
                await increment_school_tickets(db, school_id, int(ticket_data.tickets_collected))
            res_doc = {**(kept_primary or ticket_doc), "is_current_waypoint": True, "is_current_campaign": True}
            return TicketResponse.model_validate(res_doc)

    await col.update_one(
        {"id": waypoint_id},
        {"$push": {"tickets": ticket_doc}, "$set": {"updated_at": now}}
    )

    # Giải pháp 1 (Counter Cache): Tăng tổng số phiếu tuyển sinh đã thu thập của trường
    if school_id and ticket_data.tickets_collected > 0:
        await increment_school_tickets(db, school_id, int(ticket_data.tickets_collected))

    res_doc = {**ticket_doc, "is_current_waypoint": True, "is_current_campaign": True}
    return TicketResponse.model_validate(res_doc)


@router.put("/{waypoint_id}/manual-tickets")
async def upsert_manual_tickets(
    waypoint_id: str,
    payload: ManualTicketUpdate,
    current_user: dict = Depends(get_current_user),
):
    """Thêm hoặc chỉnh sửa trực tiếp số lượng phiếu khảo sát nhập tay (1 bản ghi duy nhất mỗi điểm dừng)"""
    db = get_database()
    wp, is_cw = await find_any_point(db, waypoint_id)
    if not wp:
        raise HTTPException(status_code=404, detail="Không tìm thấy điểm dừng")

    wp_loc_type = str(wp.get("location_type") or "").lower()
    if wp.get("type") == "REST_STOP" or wp_loc_type == "other":
        raise HTTPException(status_code=400, detail="Địa điểm khác không áp dụng thu phiếu khảo sát.")
    if wp.get("school_id"):
        sch_check = await db.schools.find_one(
            {"$or": [{"id": wp.get("school_id")}, {"code": wp.get("school_id")}], "is_deleted": {"$ne": True}},
            {"location_type": 1},
        )
        if sch_check and str(sch_check.get("location_type") or "").lower() == "other":
            raise HTTPException(status_code=400, detail="Địa điểm khác không áp dụng thu phiếu khảo sát.")

    trip_id = wp.get("trip_id")
    if trip_id:
        trip_doc = await db.admission_trips.find_one({"id": trip_id, "is_deleted": {"$ne": True}}, {"status": 1})
        if trip_doc and str(trip_doc.get("status") or "").lower() == "completed":
            raise HTTPException(status_code=400, detail="Chuyến đi đã hoàn thành, không thể chỉnh sửa số lượng phiếu.")

    new_count = int(payload.tickets_collected)
    if new_count < 0:
        raise HTTPException(status_code=400, detail="Số lượng phiếu khảo sát không hợp lệ.")

    now = datetime.now(timezone.utc)
    staff_id = str(current_user.get("id") or "").strip() or None
    staff_name = (current_user.get("full_name") or current_user.get("username") or "").strip() or None
    staff_username = (current_user.get("username") or "").strip() or None
    school_id = wp.get("school_id") or wp.get("id")

    existing_tickets = list(wp.get("tickets") or [])
    old_manual_total = sum(
        int(t.get("tickets_collected") or 0)
        for t in existing_tickets
        if not t.get("is_deleted") and t.get("source") == "MANUAL_COUNT"
    )

    updated_tickets = []
    active_manual_doc = None
    for t in existing_tickets:
        if not t.get("is_deleted") and t.get("source") == "MANUAL_COUNT":
            if new_count > 0 and active_manual_doc is None:
                t_copy = dict(t)
                t_copy["tickets_collected"] = new_count
                t_copy["notes"] = None
                t_copy["collected_by_staff_id"] = staff_id
                t_copy["collected_by_staff_name"] = staff_name
                t_copy["collected_by_username"] = staff_username
                t_copy["updated_at"] = now
                active_manual_doc = t_copy
                updated_tickets.append(t_copy)
            else:
                t_del = dict(t)
                t_del["is_deleted"] = True
                t_del["updated_at"] = now
                updated_tickets.append(t_del)
        else:
            updated_tickets.append(t)

    if new_count > 0 and active_manual_doc is None:
        active_manual_doc = {
            "id": str(uuid.uuid4()),
            "waypoint_id": waypoint_id,
            "school_id": school_id,
            "trip_id": trip_id,
            "campaign_id": wp.get("campaign_id"),
            "visit_number": 1,
            "tickets_collected": new_count,
            "student_name": None,
            "phone": None,
            "grade": None,
            "interested_majors": [],
            "source": "MANUAL_COUNT",
            "notes": None,
            "collected_by_staff_id": staff_id,
            "collected_by_staff_name": staff_name,
            "collected_by_username": staff_username,
            "collection_date": now,
            "created_at": now,
            "updated_at": now,
            "is_deleted": False,
        }
        updated_tickets.append(active_manual_doc)

    col = db.campaign_waypoints if is_cw else db.waypoints
    await col.update_one(
        {"id": waypoint_id},
        {"$set": {"tickets": updated_tickets, "updated_at": now}}
    )

    delta = new_count - old_manual_total
    if school_id and delta != 0:
        if delta > 0:
            await increment_school_tickets(db, school_id, delta)
        else:
            await decrement_school_tickets(db, school_id, -delta)

    return {
        "success": True,
        "tickets_collected": new_count,
        "delta": delta,
        "ticket": TicketResponse.model_validate(
            {**active_manual_doc, "is_current_waypoint": True, "is_current_campaign": True}
        ) if active_manual_doc else None,
    }


@router.delete("/tickets/{ticket_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_ticket(ticket_id: str, current_user: dict = Depends(get_current_user)):
    """Xóa mềm phiếu thu (Admin có thể xóa mọi phiếu; CTV có thể xóa phiếu nhập số lượng do chính mình tạo)"""
    db = get_database()
    now = datetime.now(timezone.utc)

    # Lấy thông tin phiếu và trường trước khi xóa để kiểm tra quyền và giảm Counter Cache
    ticket_to_delete = None
    school_id = None
    wp = await db.campaign_waypoints.find_one({"tickets.id": ticket_id})
    if not wp:
        wp = await db.waypoints.find_one({"tickets.id": ticket_id})
    if wp:
        school_id = wp.get("school_id")
        for t in wp.get("tickets", []):
            if t.get("id") == ticket_id:
                ticket_to_delete = t
                break
    else:
        camp_doc = await db.campaigns.find_one({"tickets.id": ticket_id})
        if camp_doc:
            for t in camp_doc.get("tickets", []):
                if t.get("id") == ticket_id:
                    ticket_to_delete = t
                    school_id = t.get("school_id")
                    break

    is_admin = bool(current_user.get("is_admin") or current_user.get("role") == "admin")
    if not is_admin:
        is_own_manual = (
            ticket_to_delete is not None
            and ticket_to_delete.get("source") == "MANUAL_COUNT"
            and ticket_to_delete.get("collected_by_staff_id") == current_user.get("id")
        )
        if not is_own_manual:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Bạn chỉ có quyền xóa phiếu nhập số lượng do chính mình tạo",
            )

    res = await db.campaign_waypoints.update_one(
        {"tickets.id": ticket_id},
        {"$set": {"tickets.$.is_deleted": True, "tickets.$.deleted_at": now, "updated_at": now}}
    )
    if res.matched_count == 0:
        res_wp = await db.waypoints.update_one(
            {"tickets.id": ticket_id},
            {"$set": {"tickets.$.is_deleted": True, "tickets.$.deleted_at": now, "updated_at": now}}
        )
        if res_wp.matched_count == 0:
            await db.campaigns.update_one(
                {"tickets.id": ticket_id},
                {"$set": {"tickets.$.is_deleted": True, "tickets.$.deleted_at": now, "updated_at": now}}
            )

    # Giảm biến đếm Counter Cache trong bảng schools
    if school_id and ticket_to_delete and ticket_to_delete.get("tickets_collected", 0) > 0:
        await decrement_school_tickets(db, school_id, int(ticket_to_delete["tickets_collected"]))
