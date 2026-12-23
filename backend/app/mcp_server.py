"""
IRS Admissions System - MCP Server (Model Context Protocol)
Cho phép AI Agent kết nối qua HTTP (/mcp) để tra cứu dữ liệu và toàn quyền điều khiển hệ thống IRS.
"""

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
import uuid

from mcp.server.mcpserver import MCPServer
from mcp.server.transport_security import TransportSecuritySettings

from app.core.database import get_database
from app.services.routing_service import routing_service
from app.services.trip_service import trip_service

irs_mcp = MCPServer(
    name="irs-admissions",
    title="IRS Admissions MCP Server",
    description=(
        "Cổng MCP toàn quyền điều khiển Hệ thống Tuyển sinh Lưu động IRS: "
        "quản lý trường/địa điểm, nhân sự, chiến dịch, tối ưu lộ trình Valhalla, "
        "phân bổ chuyến đi, check-in thực địa và tra cứu phiếu khảo sát học sinh."
    ),
    version="2.0.0",
)


def _clean_doc(doc: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not doc:
        return None
    out = dict(doc)
    out.pop("_id", None)
    for k, v in list(out.items()):
        if isinstance(v, datetime):
            out[k] = v.isoformat()
    return out


# =============================================================================
# 1. TRƯỜNG HỌC / ĐỊA ĐIỂM (SCHOOLS / LOCATIONS)
# =============================================================================

@irs_mcp.tool()
async def list_schools(search: str = "", limit: int = 20) -> Dict[str, Any]:
    """Tìm kiếm hoặc liệt kê các trường THPT / địa điểm trong hệ thống IRS."""
    db = get_database()
    query: Dict[str, Any] = {"is_deleted": {"$ne": True}}
    if search.strip():
        pattern = {"$regex": search.strip(), "$options": "i"}
        query["$or"] = [{"name": pattern}, {"code": pattern}, {"address": pattern}]
    safe_limit = max(1, min(int(limit), 100))
    docs = await db.schools.find(query).sort("name", 1).to_list(length=safe_limit)
    items = [
        {
            "id": d.get("id"),
            "code": d.get("code"),
            "location_type": d.get("location_type") or "school",
            "name": d.get("name"),
            "address": d.get("address"),
            "lat": d.get("lat"),
            "lng": d.get("lng"),
            "contact_name": d.get("contact_name"),
            "contact_phone": d.get("contact_phone"),
            "total_visits": d.get("total_visits", 0),
        }
        for d in docs
    ]
    return {"count": len(items), "schools": items}


@irs_mcp.tool()
async def create_school(
    name: str,
    address: str,
    lat: float,
    lng: float,
    code: str = "",
    location_type: str = "school",
    contact_name: str = "",
    contact_phone: str = "",
    notes: str = "",
) -> Dict[str, Any]:
    """Thêm mới một trường THPT / địa điểm vào hệ thống IRS (location_type: 'school' hoặc 'other')."""
    if not name.strip():
        return {"error": "Tên địa điểm không được để trống."}
    db = get_database()
    now = datetime.now(timezone.utc)
    school_id = str(uuid.uuid4())
    auto_code = code.strip() or f"SCH-{school_id[:6].upper()}"
    loc_type = "other" if location_type.strip().lower() == "other" else "school"
    doc = {
        "id": school_id,
        "code": auto_code,
        "location_type": loc_type,
        "name": name.strip(),
        "address": address.strip(),
        "lat": float(lat),
        "lng": float(lng),
        "contact_name": contact_name.strip() or None,
        "contact_phone": contact_phone.strip() or None,
        "notes": notes.strip() or None,
        "total_visits": 0,
        "is_deleted": False,
        "created_at": now,
        "updated_at": now,
    }
    await db.schools.insert_one(doc)
    return {"success": True, "school_id": school_id, "code": auto_code, "name": doc["name"]}


@irs_mcp.tool()
async def update_school(
    school_id: str,
    location_type: Optional[str] = None,
    name: Optional[str] = None,
    address: Optional[str] = None,
    lat: Optional[float] = None,
    lng: Optional[float] = None,
    contact_name: Optional[str] = None,
    contact_phone: Optional[str] = None,
    notes: Optional[str] = None,
) -> Dict[str, Any]:
    """Cập nhật thông tin một trường / địa điểm theo school_id."""
    db = get_database()
    updates: Dict[str, Any] = {"updated_at": datetime.now(timezone.utc)}
    if location_type is not None:
        updates["location_type"] = "other" if location_type.strip().lower() == "other" else "school"
    if name is not None:
        updates["name"] = name.strip()
    if address is not None:
        updates["address"] = address.strip()
    if lat is not None:
        updates["lat"] = float(lat)
    if lng is not None:
        updates["lng"] = float(lng)
    if contact_name is not None:
        updates["contact_name"] = contact_name.strip()
    if contact_phone is not None:
        updates["contact_phone"] = contact_phone.strip()
    if notes is not None:
        updates["notes"] = notes.strip()

    res = await db.schools.update_one({"id": school_id, "is_deleted": {"$ne": True}}, {"$set": updates})
    if res.matched_count == 0:
        return {"error": f"Không tìm thấy địa điểm '{school_id}'"}
    return {"success": True, "school_id": school_id}


@irs_mcp.tool()
async def delete_school(school_id: str) -> Dict[str, Any]:
    """Xóa mềm một trường / địa điểm theo school_id."""
    db = get_database()
    res = await db.schools.update_one(
        {"id": school_id, "is_deleted": {"$ne": True}},
        {"$set": {"is_deleted": True, "updated_at": datetime.now(timezone.utc)}},
    )
    if res.matched_count == 0:
        return {"error": f"Không tìm thấy địa điểm '{school_id}'"}
    return {"success": True, "school_id": school_id}


# =============================================================================
# 2. NHÂN SỰ (STAFF)
# =============================================================================

@irs_mcp.tool()
async def list_staff(search: str = "", limit: int = 50) -> Dict[str, Any]:
    """Liệt kê danh sách nhân sự trong hệ thống để xem hoặc phân công chuyến đi."""
    db = get_database()
    query: Dict[str, Any] = {"is_deleted": {"$ne": True}, "is_active": {"$ne": False}}
    if search.strip():
        pattern = {"$regex": search.strip(), "$options": "i"}
        query["$or"] = [{"full_name": pattern}, {"username": pattern}, {"email": pattern}]
    safe_limit = max(1, min(int(limit), 100))
    docs = await db.users.find(query).sort("full_name", 1).to_list(length=safe_limit)
    items = [
        {
            "id": d.get("id"),
            "username": d.get("username"),
            "full_name": d.get("full_name") or d.get("name") or d.get("username"),
            "email": d.get("email"),
            "role": d.get("role"),
            "phone": d.get("phone"),
        }
        for d in docs
    ]
    return {"count": len(items), "staff": items}


# =============================================================================
# 3. CHIẾN DỊCH & LỘ TRÌNH (CAMPAIGNS & ROUTING)
# =============================================================================

@irs_mcp.tool()
async def list_campaigns(search: str = "", status: str = "", limit: int = 20) -> Dict[str, Any]:
    """Liệt kê các chiến dịch tuyển sinh (lọc theo từ khóa hoặc trạng thái)."""
    db = get_database()
    query: Dict[str, Any] = {"is_deleted": {"$ne": True}, "is_hidden_clone": {"$ne": True}}
    if search.strip():
        query["name"] = {"$regex": search.strip(), "$options": "i"}
    if status.strip():
        query["status"] = status.strip()
    safe_limit = max(1, min(int(limit), 100))
    docs = await db.campaigns.find(query).sort("created_at", -1).to_list(length=safe_limit)
    items = [
        {
            "id": d.get("id"),
            "name": d.get("name"),
            "status": d.get("status"),
            "start_date": d.get("start_date"),
            "end_date": d.get("end_date"),
            "total_destinations": len(d.get("destinations") or []),
            "estimated_distance_km": d.get("estimated_distance_km"),
            "estimated_duration_text": d.get("estimated_duration_text"),
            "created_at": d.get("created_at").isoformat() if isinstance(d.get("created_at"), datetime) else d.get("created_at"),
        }
        for d in docs
    ]
    return {"count": len(items), "campaigns": items}


@irs_mcp.tool()
async def get_campaign_detail(campaign_id: str) -> Dict[str, Any]:
    """Xem thông tin chi tiết một chiến dịch tuyển sinh theo campaign_id."""
    db = get_database()
    camp = await db.campaigns.find_one({"id": campaign_id, "is_deleted": {"$ne": True}})
    if not camp:
        return {"error": f"Không tìm thấy chiến dịch '{campaign_id}'"}
    cleaned = _clean_doc(camp) or {}
    cleaned.pop("route_geometry", None)
    for dest in cleaned.get("destinations") or []:
        dest.pop("leg_geometry", None)
    return {"campaign": cleaned}


@irs_mcp.tool()
async def preview_optimized_route(
    school_ids: List[str],
    start_lat: float,
    start_lng: float,
    start_name: str = "Điểm xuất phát",
    departure_time: str = "07:30",
) -> Dict[str, Any]:
    """Tính toán thứ tự lộ trình tối ưu (Valhalla) cho danh sách school_ids từ tọa độ xuất phát."""
    if not school_ids:
        return {"error": "Cần cung cấp ít nhất 1 school_id."}
    db = get_database()
    schools = await db.schools.find({"id": {"$in": school_ids}, "is_deleted": {"$ne": True}}).to_list(length=100)
    if not schools:
        return {"error": "Không tìm thấy trường nào khớp school_ids đã gửi."}

    start_point = {
        "name": start_name,
        "lat": float(start_lat),
        "lng": float(start_lng),
        "departure_time": departure_time,
        "lunch_break_enabled": False,
    }
    destinations = [
        {
            "school_id": s.get("id"),
            "name": s.get("name"),
            "address": s.get("address") or "",
            "lat": float(s.get("lat", 0.0)),
            "lng": float(s.get("lng", 0.0)),
            "visit_duration_minutes": 0,
        }
        for s in schools
    ]
    res = routing_service.preview_campaign_route(start_point, destinations)
    ordered = [
        {
            "order": d.get("order"),
            "school_id": d.get("school_id"),
            "name": d.get("name"),
            "address": d.get("address"),
            "estimated_arrival_time": d.get("estimated_arrival_time"),
            "distance_text": d.get("distance_text"),
            "duration_text": d.get("duration_text"),
        }
        for d in (res.get("destinations") or [])
    ]
    return {
        "total_destinations": len(ordered),
        "estimated_distance_km": res.get("estimated_distance_km"),
        "estimated_duration_text": res.get("estimated_duration_text"),
        "destinations": ordered,
    }


@irs_mcp.tool()
async def create_campaign(
    name: str,
    school_ids: List[str],
    start_lat: float,
    start_lng: float,
    start_name: str = "Điểm xuất phát",
    departure_time: str = "07:30",
    description: str = "",
) -> Dict[str, Any]:
    """Tạo chiến dịch tuyển sinh mới kèm lộ trình tối ưu Valhalla và lưu vào IRS."""
    if not name.strip() or not school_ids:
        return {"error": "Cần nhập tên chiến dịch và ít nhất 1 school_id."}
    db = get_database()
    schools = await db.schools.find({"id": {"$in": school_ids}, "is_deleted": {"$ne": True}}).to_list(length=100)
    if not schools:
        return {"error": "Không tìm thấy trường nào khớp school_ids."}

    start_point = {
        "name": start_name,
        "address": f"{start_lat:.5f}, {start_lng:.5f}",
        "lat": float(start_lat),
        "lng": float(start_lng),
        "departure_time": departure_time,
        "lunch_break_enabled": False,
    }
    destinations = [
        {
            "school_id": s.get("id"),
            "id": s.get("id"),
            "name": s.get("name"),
            "address": s.get("address") or "",
            "lat": float(s.get("lat", 0.0)),
            "lng": float(s.get("lng", 0.0)),
            "visit_duration_minutes": 0,
        }
        for s in schools
    ]
    preview = routing_service.preview_campaign_route(start_point, destinations)
    now = datetime.now(timezone.utc)
    camp_id = str(uuid.uuid4())
    doc = {
        "id": camp_id,
        "name": name.strip(),
        "description": description.strip(),
        "status": "draft",
        "start_point": start_point,
        "destinations": preview.get("destinations") or destinations,
        "route_geometry": preview.get("route_geometry") or "",
        "total_distance_meters": preview.get("total_distance_meters") or 0,
        "estimated_distance_km": preview.get("estimated_distance_km") or 0,
        "total_duration_seconds": preview.get("total_duration_seconds") or 0,
        "estimated_duration_minutes": preview.get("estimated_duration_minutes") or 0,
        "estimated_duration_text": preview.get("estimated_duration_text") or "",
        "assigned_staff": [],
        "is_deleted": False,
        "created_at": now,
        "updated_at": now,
    }
    await db.campaigns.insert_one(doc)
    return {
        "success": True,
        "campaign_id": camp_id,
        "name": doc["name"],
        "estimated_distance_km": doc["estimated_distance_km"],
        "estimated_duration_text": doc["estimated_duration_text"],
        "total_destinations": len(doc["destinations"]),
    }


@irs_mcp.tool()
async def update_campaign(
    campaign_id: str,
    name: Optional[str] = None,
    description: Optional[str] = None,
    status: Optional[str] = None,
) -> Dict[str, Any]:
    """Cập nhật tên, mô tả hoặc trạng thái chiến dịch theo campaign_id."""
    db = get_database()
    updates: Dict[str, Any] = {"updated_at": datetime.now(timezone.utc)}
    if name is not None:
        updates["name"] = name.strip()
    if description is not None:
        updates["description"] = description.strip()
    if status is not None:
        updates["status"] = status.strip()

    res = await db.campaigns.update_one({"id": campaign_id, "is_deleted": {"$ne": True}}, {"$set": updates})
    if res.matched_count == 0:
        return {"error": f"Không tìm thấy chiến dịch '{campaign_id}'"}
    return {"success": True, "campaign_id": campaign_id}


@irs_mcp.tool()
async def delete_campaign(campaign_id: str) -> Dict[str, Any]:
    """Xóa mềm chiến dịch và các chuyến đi liên quan theo campaign_id."""
    db = get_database()
    now = datetime.now(timezone.utc)
    res = await db.campaigns.update_one(
        {"id": campaign_id, "is_deleted": {"$ne": True}},
        {"$set": {"is_deleted": True, "updated_at": now}},
    )
    if res.matched_count == 0:
        return {"error": f"Không tìm thấy chiến dịch '{campaign_id}'"}
    await db.admission_trips.update_many(
        {"campaign_id": campaign_id, "is_deleted": {"$ne": True}},
        {"$set": {"is_deleted": True, "updated_at": now}},
    )
    await db.campaign_waypoints.update_many(
        {"campaign_id": campaign_id, "is_deleted": {"$ne": True}},
        {"$set": {"is_deleted": True, "updated_at": now}},
    )
    return {"success": True, "campaign_id": campaign_id}


# =============================================================================
# 4. PHÂN BỔ & TRIỂN KHAI CHUYẾN ĐI (TRIPS & CHECK-IN)
# =============================================================================

@irs_mcp.tool()
async def allocate_trip(
    campaign_id: str,
    start_date: str,
    end_date: str = "",
    staff_ids: Optional[List[str]] = None,
    trip_name: str = "",
) -> Dict[str, Any]:
    """Phân công nhân sự vào chiến dịch và tạo chuyến đi triển khai thực địa (start_date định dạng YYYY-MM-DD)."""
    db = get_database()
    camp = await db.campaigns.find_one({"id": campaign_id, "is_deleted": {"$ne": True}})
    if not camp:
        return {"error": f"Không tìm thấy chiến dịch '{campaign_id}'"}

    assigned_staff: List[Dict[str, Any]] = []
    if staff_ids:
        users = await db.users.find({"id": {"$in": staff_ids}, "is_deleted": {"$ne": True}}).to_list(length=50)
        assigned_staff = [
            {
                "id": u.get("id"),
                "name": u.get("full_name") or u.get("username"),
                "email": u.get("email"),
                "phone": u.get("phone"),
            }
            for u in users
        ]

    now = datetime.now(timezone.utc)
    trip_id = str(uuid.uuid4())
    trip_code = f"TRIP-{campaign_id[:6].upper()}-01"
    resolved_name = trip_name.strip() or f"Chuyến đi: {camp.get('name')}"
    destinations = camp.get("destinations") or []
    start_pt = camp.get("start_point") or {}

    trip_doc = {
        "id": trip_id,
        "trip_code": trip_code,
        "campaign_id": campaign_id,
        "name": resolved_name,
        "status": "pending",
        "start_date": start_date.strip(),
        "end_date": (end_date.strip() or start_date.strip()),
        "start_point": start_pt,
        "current_lat": start_pt.get("lat"),
        "current_lng": start_pt.get("lng"),
        "destinations": destinations,
        "route_geometry": camp.get("route_geometry") or "",
        "estimated_distance_km": camp.get("estimated_distance_km") or 0,
        "estimated_duration_minutes": camp.get("estimated_duration_minutes") or 0,
        "team": {"staff": assigned_staff},
        "is_deleted": False,
        "created_at": now,
        "updated_at": now,
    }
    await db.admission_trips.insert_one(trip_doc)

    cw_docs = []
    for idx, dest in enumerate(destinations):
        cw_docs.append({
            "id": str(uuid.uuid4()),
            "trip_id": trip_id,
            "campaign_id": campaign_id,
            "school_id": dest.get("school_id") or dest.get("id"),
            "name": dest.get("name"),
            "address": dest.get("address"),
            "lat": dest.get("lat"),
            "lng": dest.get("lng"),
            "type": "SCHOOL",
            "visit_order": idx + 1,
            "preferred_visit_time": dest.get("preferred_visit_time"),
            "estimated_arrival_time": dest.get("estimated_arrival_time"),
            "departure_time": dest.get("departure_time"),
            "visit_duration_minutes": dest.get("visit_duration_minutes") if dest.get("visit_duration_minutes") is not None else 0,
            "assigned_staff": assigned_staff,
            "is_visited": False,
            "visited_at": None,
            "tickets": [],
            "visit_logs": [],
            "is_deleted": False,
            "created_at": now,
            "updated_at": now,
        })
    if cw_docs:
        await db.campaign_waypoints.insert_many(cw_docs)

    await db.campaigns.update_one(
        {"id": campaign_id},
        {"$set": {"status": "scheduled", "start_date": start_date.strip(), "end_date": (end_date.strip() or start_date.strip()), "assigned_staff": assigned_staff, "updated_at": now}},
    )
    return {
        "success": True,
        "trip_id": trip_id,
        "trip_code": trip_code,
        "name": resolved_name,
        "assigned_staff_count": len(assigned_staff),
        "total_stops": len(cw_docs),
    }


@irs_mcp.tool()
async def list_trips(status: str = "", limit: int = 20) -> Dict[str, Any]:
    """Liệt kê các chuyến đi triển khai thực địa và tiến độ check-in."""
    db = get_database()
    query: Dict[str, Any] = {"is_deleted": {"$ne": True}}
    if status.strip():
        query["status"] = status.strip()
    safe_limit = max(1, min(int(limit), 100))
    trips = await db.admission_trips.find(query).sort("created_at", -1).to_list(length=safe_limit)
    items = []
    for t in trips:
        tid = t.get("id")
        wps = await db.campaign_waypoints.find({"trip_id": tid, "is_deleted": {"$ne": True}}).to_list(length=200)
        visited = sum(1 for w in wps if w.get("is_visited"))
        items.append({
            "trip_id": tid,
            "campaign_id": t.get("campaign_id"),
            "name": t.get("name"),
            "status": t.get("status"),
            "start_date": t.get("start_date"),
            "end_date": t.get("end_date"),
            "visited_count": visited,
            "total_stops": len(wps),
        })
    return {"count": len(items), "trips": items}


@irs_mcp.tool()
async def get_trip_status(trip_id: str) -> Dict[str, Any]:
    """Xem chi tiết các điểm dừng (kèm waypoint_id) và trạng thái check-in của một chuyến đi."""
    db = get_database()
    trip = await db.admission_trips.find_one({"id": trip_id, "is_deleted": {"$ne": True}})
    if not trip:
        return {"error": f"Không tìm thấy chuyến đi '{trip_id}'"}
    wps = await db.campaign_waypoints.find({"trip_id": trip_id, "is_deleted": {"$ne": True}}).sort("visit_order", 1).to_list(length=200)
    stops = [
        {
            "waypoint_id": w.get("id"),
            "order": w.get("visit_order"),
            "name": w.get("name"),
            "address": w.get("address"),
            "is_visited": bool(w.get("is_visited")),
            "visited_at": w.get("visited_at").isoformat() if isinstance(w.get("visited_at"), datetime) else w.get("visited_at"),
            "estimated_arrival_time": w.get("estimated_arrival_time"),
            "preferred_visit_time": w.get("preferred_visit_time"),
        }
        for w in wps
    ]
    return {
        "trip_id": trip.get("id"),
        "name": trip.get("name"),
        "status": trip.get("status"),
        "stops": stops,
    }


@irs_mcp.tool()
async def update_trip_status(trip_id: str, status: str) -> Dict[str, Any]:
    """Đổi trạng thái chuyến đi (pending, in_progress, completed, cancelled)."""
    valid = {"pending", "in_progress", "completed", "cancelled"}
    st = status.strip().lower()
    if st not in valid:
        return {"error": f"Trạng thái không hợp lệ. Chỉ chấp nhận: {', '.join(sorted(valid))}"}
    db = get_database()
    res = await db.admission_trips.update_one(
        {"id": trip_id, "is_deleted": {"$ne": True}},
        {"$set": {"status": st, "updated_at": datetime.now(timezone.utc)}},
    )
    if res.matched_count == 0:
        return {"error": f"Không tìm thấy chuyến đi '{trip_id}'"}
    return {"success": True, "trip_id": trip_id, "status": st}


@irs_mcp.tool()
async def delete_trip(trip_id: str) -> Dict[str, Any]:
    """Xóa mềm một chuyến đi và các điểm dừng của chuyến đi đó."""
    db = get_database()
    now = datetime.now(timezone.utc)
    res = await db.admission_trips.update_one(
        {"id": trip_id, "is_deleted": {"$ne": True}},
        {"$set": {"is_deleted": True, "updated_at": now}},
    )
    if res.matched_count == 0:
        return {"error": f"Không tìm thấy chuyến đi '{trip_id}'"}
    await db.campaign_waypoints.update_many(
        {"trip_id": trip_id, "is_deleted": {"$ne": True}},
        {"$set": {"is_deleted": True, "updated_at": now}},
    )
    return {"success": True, "trip_id": trip_id}


@irs_mcp.tool()
async def check_in_stop(trip_id: str, waypoint_id: str) -> Dict[str, Any]:
    """Đánh dấu check-in tại một điểm dừng (waypoint_id) trong chuyến đi và tự tính lại lịch trình các điểm còn lại."""
    db = get_database()
    now = datetime.now(timezone.utc)
    res = await db.campaign_waypoints.update_one(
        {"id": waypoint_id, "trip_id": trip_id, "is_deleted": {"$ne": True}},
        {"$set": {"is_visited": True, "visited_at": now, "updated_at": now}},
    )
    if res.matched_count == 0:
        return {"error": f"Không tìm thấy điểm dừng '{waypoint_id}' trong chuyến '{trip_id}'"}
    try:
        await trip_service.recalculate_trip_schedule(db, trip_id)
    except Exception:
        pass
    return {"success": True, "trip_id": trip_id, "waypoint_id": waypoint_id, "visited_at": now.isoformat()}


# =============================================================================
# 5. KHẢO SÁT HỌC SINH (SURVEYS)
# =============================================================================

@irs_mcp.tool()
async def query_surveys(
    campaign_id: str = "",
    school_name: str = "",
    major: str = "",
    limit: int = 30,
) -> Dict[str, Any]:
    """Tra cứu danh sách phiếu khảo sát học sinh (lọc theo campaign_id, tên trường hoặc ngành quan tâm)."""
    db = get_database()
    wp_query: Dict[str, Any] = {"is_deleted": {"$ne": True}, "tickets": {"$exists": True, "$ne": []}}
    if campaign_id.strip():
        wp_query["campaign_id"] = campaign_id.strip()
    if school_name.strip():
        wp_query["name"] = {"$regex": school_name.strip(), "$options": "i"}

    wps = await db.campaign_waypoints.find(wp_query).to_list(length=500)
    results: List[Dict[str, Any]] = []
    major_q = major.strip().lower()
    safe_limit = max(1, min(int(limit), 200))

    for w in wps:
        for t in (w.get("tickets") or []):
            majors = t.get("interested_majors") or []
            if major_q and not any(major_q in str(m).lower() for m in majors):
                continue
            results.append({
                "school_name": w.get("name"),
                "campaign_id": w.get("campaign_id"),
                "student_name": t.get("student_name") or t.get("name"),
                "phone": t.get("phone"),
                "grade": t.get("grade"),
                "interested_majors": majors,
                "source": t.get("source") or "form",
                "created_at": t.get("created_at").isoformat() if isinstance(t.get("created_at"), datetime) else t.get("created_at"),
            })
            if len(results) >= safe_limit:
                return {"count": len(results), "surveys": results}
    return {"count": len(results), "surveys": results}


def build_mcp_asgi_app():
    """Tạo ASGI app Streamable HTTP cho cổng /mcp, cho phép domain ngoài (Render/VPS) kết nối."""
    return irs_mcp.streamable_http_app(
        streamable_http_path="/",
        stateless_http=True,
        json_response=True,
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
    )


# =============================================================================
# 6. QUẢN LÝ TÀI KHOẢN, HOÀN TÁC CHECK-IN, THÊM KHẢO SÁT, GHI CHÚ, ZALO & LOGS
# =============================================================================

@irs_mcp.tool()
async def toggle_user_lock(user_id: str, lock: bool) -> Dict[str, Any]:
    """Khóa (lock=True) hoặc mở khóa (lock=False) một tài khoản người dùng theo user_id."""
    db = get_database()
    res = await db.users.update_one(
        {"id": user_id, "is_deleted": {"$ne": True}},
        {"$set": {"is_active": not bool(lock), "updated_at": datetime.now(timezone.utc)}},
    )
    if res.matched_count == 0:
        return {"error": f"Không tìm thấy tài khoản '{user_id}'"}
    return {"success": True, "user_id": user_id, "is_active": not bool(lock)}


@irs_mcp.tool()
async def update_user_role(user_id: str, role: str) -> Dict[str, Any]:
    """Đổi vai trò tài khoản ('admin' hoặc 'staff') theo user_id."""
    r = role.strip().lower()
    if r not in {"admin", "staff"}:
        return {"error": "Vai trò chỉ chấp nhận 'admin' hoặc 'staff'."}
    db = get_database()
    res = await db.users.update_one(
        {"id": user_id, "is_deleted": {"$ne": True}},
        {"$set": {"role": r, "is_admin": r == "admin", "updated_at": datetime.now(timezone.utc)}},
    )
    if res.matched_count == 0:
        return {"error": f"Không tìm thấy tài khoản '{user_id}'"}
    return {"success": True, "user_id": user_id, "role": r}


@irs_mcp.tool()
async def undo_check_in_stop(trip_id: str, waypoint_id: str) -> Dict[str, Any]:
    """Hoàn tác check-in tại một điểm dừng và tính lại lịch trình các điểm còn lại."""
    db = get_database()
    now = datetime.now(timezone.utc)
    res = await db.campaign_waypoints.update_one(
        {"id": waypoint_id, "trip_id": trip_id, "is_deleted": {"$ne": True}},
        {"$set": {"is_visited": False, "visited_at": None, "updated_at": now}},
    )
    if res.matched_count == 0:
        return {"error": f"Không tìm thấy điểm dừng '{waypoint_id}' trong chuyến '{trip_id}'"}
    try:
        await trip_service.recalculate_trip_schedule(db, trip_id)
    except Exception:
        pass
    return {"success": True, "trip_id": trip_id, "waypoint_id": waypoint_id, "is_visited": False}


@irs_mcp.tool()
async def add_survey_record(
    waypoint_id: str,
    student_name: str,
    phone: str,
    grade: str = "Khối 12",
    interested_majors: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Thêm mới một phiếu khảo sát học sinh vào điểm dừng (waypoint_id)."""
    if not student_name.strip() or not phone.strip():
        return {"error": "Cần nhập họ tên học sinh và số điện thoại."}
    db = get_database()
    now = datetime.now(timezone.utc)
    ticket = {
        "id": str(uuid.uuid4()),
        "student_name": student_name.strip(),
        "phone": phone.strip(),
        "grade": grade.strip() or "Khối 12",
        "interested_majors": [m.strip() for m in (interested_majors or []) if m.strip()],
        "source": "mcp_ai",
        "created_at": now,
    }
    res = await db.campaign_waypoints.update_one(
        {"id": waypoint_id, "is_deleted": {"$ne": True}},
        {"$push": {"tickets": ticket}, "$set": {"updated_at": now}},
    )
    if res.matched_count == 0:
        return {"error": f"Không tìm thấy điểm dừng '{waypoint_id}'"}
    return {"success": True, "waypoint_id": waypoint_id, "ticket_id": ticket["id"], "student_name": ticket["student_name"]}


@irs_mcp.tool()
async def list_notes(school_id: str = "", limit: int = 20) -> Dict[str, Any]:
    """Xem danh sách ghi chú thực địa tại các trường (tùy chọn lọc theo school_id)."""
    db = get_database()
    q: Dict[str, Any] = {"is_deleted": {"$ne": True}}
    if school_id.strip():
        q["id"] = school_id.strip()
    schools = await db.schools.find(q).to_list(length=200)
    notes: List[Dict[str, Any]] = []
    safe_limit = max(1, min(int(limit), 100))
    for s in schools:
        for fn in (s.get("field_notes") or []):
            notes.append({
                "note_id": fn.get("id"),
                "school_id": s.get("id"),
                "school_name": s.get("name"),
                "category": fn.get("category") or "Ghi chú",
                "content": fn.get("content"),
                "author_name": fn.get("author_name"),
                "created_at": fn.get("created_at").isoformat() if isinstance(fn.get("created_at"), datetime) else fn.get("created_at"),
            })
            if len(notes) >= safe_limit:
                return {"count": len(notes), "notes": notes}
    return {"count": len(notes), "notes": notes}


@irs_mcp.tool()
async def create_note(
    school_id: str,
    content: str,
    category: str = "Ghi chú",
    author_name: str = "AI Assistant",
) -> Dict[str, Any]:
    """Tạo ghi chú thực địa mới gắn vào hồ sơ trường (school_id)."""
    if not content.strip():
        return {"error": "Nội dung ghi chú không được để trống."}
    db = get_database()
    now = datetime.now(timezone.utc)
    note = {
        "id": str(uuid.uuid4()),
        "category": category.strip() or "Ghi chú",
        "content": content.strip(),
        "author_name": author_name.strip() or "AI Assistant",
        "created_at": now,
    }
    res = await db.schools.update_one(
        {"id": school_id, "is_deleted": {"$ne": True}},
        {"$push": {"field_notes": note}, "$set": {"updated_at": now}},
    )
    if res.matched_count == 0:
        return {"error": f"Không tìm thấy trường '{school_id}'"}
    return {"success": True, "school_id": school_id, "note_id": note["id"]}


@irs_mcp.tool()
async def get_zalo_status() -> Dict[str, Any]:
    """Xem trạng thái tổng quan của Zalo Bot (bật/tắt, số nick hoạt động, hàng đợi tin nhắn)."""
    from app.services.zalo_service import get_zalo_overview
    overview = await get_zalo_overview()
    return {"zalo": _clean_doc(overview) if isinstance(overview, dict) else overview}


@irs_mcp.tool()
async def toggle_zalo_bot(enabled: bool) -> Dict[str, Any]:
    """Bật (enabled=True) hoặc tắt (enabled=False) chế độ tự động gửi tin nhắn của Zalo Bot."""
    from app.services.zalo_service import update_zalo_config
    res = await update_zalo_config({"enabled": bool(enabled)})
    return {"success": True, "enabled": bool(enabled), "config": _clean_doc(res) if isinstance(res, dict) else res}


@irs_mcp.tool()
async def list_zalo_threads(search: str = "", limit: int = 20) -> Dict[str, Any]:
    """Xem danh sách hộp thư học sinh trên Zalo Bot."""
    from app.services.zalo_service import list_inbox_threads
    res = await list_inbox_threads(search=search, limit=max(1, min(int(limit), 100)))
    return res if isinstance(res, dict) else {"threads": res}


@irs_mcp.tool()
async def list_system_logs(limit: int = 20) -> Dict[str, Any]:
    """Xem nhật ký hoạt động gần nhất của hệ thống IRS."""
    db = get_database()
    safe_limit = max(1, min(int(limit), 100))
    logs = await db.system_logs.find({}).sort("created_at", -1).to_list(length=safe_limit)
    items = [_clean_doc(l) for l in logs]
    return {"count": len(items), "logs": items}
