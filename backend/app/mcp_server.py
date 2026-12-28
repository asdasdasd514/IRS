"""
IRS Admissions System - MCP Server (Model Context Protocol)
Cho phép AI Agent kết nối qua HTTP (/mcp) để tra cứu dữ liệu và toàn quyền điều khiển hệ thống IRS.
"""

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
import re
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
    version="2.1.0",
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


def _ticket_count_value(ticket: Dict[str, Any]) -> int:
    raw = ticket.get("tickets_collected")
    try:
        val = int(raw) if raw is not None else 1
    except Exception:
        val = 1
    return max(0, val)


def _is_registered_student_ticket(ticket: Dict[str, Any]) -> bool:
    if not isinstance(ticket, dict) or ticket.get("is_deleted"):
        return False
    if ticket.get("source") == "MANUAL_COUNT":
        return False
    has_name = bool(str(ticket.get("student_name") or ticket.get("name") or "").strip())
    has_phone = bool(str(ticket.get("phone") or "").strip())
    return has_name or has_phone


async def _is_other_or_rest_stop(db, wp: Dict[str, Any]) -> bool:
    if str(wp.get("type") or "").upper() == "REST_STOP":
        return True
    if str(wp.get("location_type") or "").lower() == "other":
        return True
    sid = wp.get("school_id")
    if sid:
        sch = await db.schools.find_one(
            {"$or": [{"id": sid}, {"code": sid}], "is_deleted": {"$ne": True}},
            {"location_type": 1},
        )
        if sch and str(sch.get("location_type") or "").lower() == "other":
            return True
    return False


# =============================================================================
# 1. TRƯỜNG HỌC / ĐỊA ĐIỂM (SCHOOLS / LOCATIONS)
# =============================================================================

@irs_mcp.tool()
async def list_schools(search: str = "", limit: int = 20) -> Dict[str, Any]:
    """Tìm kiếm hoặc liệt kê các trường THPT / địa điểm trong hệ thống IRS."""
    db = get_database()
    query: Dict[str, Any] = {"is_deleted": {"$ne": True}}
    if search.strip():
        pattern = {"$regex": re.escape(search.strip()), "$options": "i"}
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
            "total_tickets": d.get("total_tickets", 0),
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
        pattern = {"$regex": re.escape(search.strip()), "$options": "i"}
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
    query: Dict[str, Any] = {"is_deleted": {"$ne": True}, "is_allocation_instance": {"$ne": True}}
    if search.strip():
        query["name"] = {"$regex": re.escape(search.strip()), "$options": "i"}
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
    ordered_dests, total_dist_m, total_dur_s, _, _, dur_text = (
        routing_service.plan_dynamic_next_hop_route(start_point, destinations)
    )
    ordered = [
        {
            "order": idx + 1,
            "school_id": d.get("school_id"),
            "name": d.get("name"),
            "address": d.get("address"),
            "estimated_arrival_time": d.get("estimated_arrival_time"),
            "distance_text": d.get("distance_text"),
            "duration_text": d.get("duration_text"),
        }
        for idx, d in enumerate(ordered_dests or [])
    ]
    return {
        "total_destinations": len(ordered),
        "estimated_distance_km": round(total_dist_m / 1000, 2),
        "estimated_duration_minutes": int(total_dur_s / 60),
        "estimated_duration_text": dur_text,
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
    ordered_dests, total_dist_m, total_dur_s, route_geom, poly, dur_text = (
        routing_service.plan_dynamic_next_hop_route(start_point, destinations)
    )
    now = datetime.now(timezone.utc)
    camp_id = str(uuid.uuid4())
    doc = {
        "id": camp_id,
        "name": name.strip(),
        "description": description.strip(),
        "status": "planning",
        "start_point": start_point,
        "destinations": ordered_dests or destinations,
        "route_geometry": route_geom if isinstance(route_geom, list) else [],
        "polyline": poly,
        "total_distance_meters": int(total_dist_m or 0),
        "estimated_distance_km": round((total_dist_m or 0) / 1000, 2),
        "total_duration_seconds": int(total_dur_s or 0),
        "estimated_duration_minutes": int((total_dur_s or 0) / 60),
        "estimated_duration_text": dur_text or "",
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
        valid_camp_statuses = {"planning", "assigned", "deployed", "in_progress", "active", "completed", "paused"}
        st_val = status.strip().lower()
        if st_val not in valid_camp_statuses:
            return {"error": f"Trạng thái chiến dịch không hợp lệ. Chỉ chấp nhận: {', '.join(sorted(valid_camp_statuses))}"}
        updates["status"] = st_val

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
    driver_name: str = "",
    driver_phone: str = "",
) -> Dict[str, Any]:
    """Phân công nhân sự vào chiến dịch và tạo chuyến đi triển khai thực địa (người 1 = Trưởng đoàn, người 2 = Phó đoàn, người 3 = Tài xế nếu không nhập driver_name ngoài)."""
    db = get_database()
    camp = await db.campaigns.find_one({"id": campaign_id, "is_deleted": {"$ne": True}})
    if not camp:
        return {"error": f"Không tìm thấy chiến dịch '{campaign_id}'"}

    assigned_staff: List[Dict[str, Any]] = []
    if staff_ids:
        users = await db.users.find({"id": {"$in": staff_ids}, "is_deleted": {"$ne": True}}).to_list(length=50)
        by_id = {u.get("id"): u for u in users if u.get("id")}
        ordered_users = [by_id[sid] for sid in staff_ids if sid in by_id]
        assigned_staff = [
            {
                "id": u.get("id"),
                "name": u.get("full_name") or u.get("username"),
                "email": u.get("email"),
                "phone": u.get("phone"),
            }
            for u in ordered_users
        ]

    leader_name = assigned_staff[0]["name"] if len(assigned_staff) >= 1 else None
    deputy_name = assigned_staff[1]["name"] if len(assigned_staff) >= 2 else None
    driver_from_list = assigned_staff[2] if len(assigned_staff) >= 3 else None
    resolved_driver_name = driver_name.strip() or (driver_from_list["name"] if driver_from_list else None)
    resolved_driver_phone = driver_phone.strip() or (driver_from_list.get("phone") if driver_from_list else None)

    now = datetime.now(timezone.utc)
    trip_id = str(uuid.uuid4())
    existing_trip_count = await db.admission_trips.count_documents({"campaign_id": campaign_id})
    trip_code = f"TRIP-{campaign_id[:6].upper()}-{existing_trip_count + 1:02d}"
    resolved_name = trip_name.strip() or f"Chuyến đi: {camp.get('name')}"
    destinations = camp.get("destinations") or []
    start_pt = camp.get("start_point") or {}

    trip_doc = {
        "id": trip_id,
        "trip_code": trip_code,
        "campaign_id": campaign_id,
        "name": resolved_name,
        "status": "assigned",
        "start_date": start_date.strip(),
        "end_date": (end_date.strip() or start_date.strip()),
        "start_point": start_pt,
        "current_lat": start_pt.get("lat"),
        "current_lng": start_pt.get("lng"),
        "destinations": destinations,
        "route_geometry": camp.get("route_geometry") if isinstance(camp.get("route_geometry"), list) else [],
        "polyline": camp.get("polyline"),
        "estimated_distance_km": camp.get("estimated_distance_km") or 0,
        "estimated_duration_minutes": camp.get("estimated_duration_minutes") or 0,
        "team": {
            "leader_name": leader_name,
            "deputy_leader_name": deputy_name,
            "driver_name": resolved_driver_name,
            "driver_phone": resolved_driver_phone,
            "members_count": len(assigned_staff),
            "members": assigned_staff,
            "staff": assigned_staff,
        },
        "is_deleted": False,
        "created_at": now,
        "updated_at": now,
    }
    await db.admission_trips.insert_one(trip_doc)

    dest_sids = list({d.get("school_id") or d.get("id") for d in destinations if (d.get("school_id") or d.get("id"))})
    school_loc_map: Dict[str, str] = {}
    if dest_sids:
        sch_docs = await db.schools.find(
            {"id": {"$in": dest_sids}, "is_deleted": {"$ne": True}},
            {"id": 1, "location_type": 1},
        ).to_list(length=200)
        for sd in sch_docs:
            if sd.get("id") and sd.get("location_type"):
                school_loc_map[str(sd["id"])] = str(sd["location_type"])

    cw_docs = []
    for idx, dest in enumerate(destinations):
        dsid = dest.get("school_id") or dest.get("id")
        resolved_loc_type = dest.get("location_type") or school_loc_map.get(str(dsid or ""), "school")
        cw_docs.append({
            "id": str(uuid.uuid4()),
            "trip_id": trip_id,
            "campaign_id": campaign_id,
            "school_id": dsid,
            "name": dest.get("name"),
            "address": dest.get("address"),
            "lat": dest.get("lat"),
            "lng": dest.get("lng"),
            "type": "SCHOOL",
            "location_type": resolved_loc_type,
            "visit_order": idx + 1,
            "preferred_visit_time": dest.get("preferred_visit_time"),
            "estimated_arrival_time": dest.get("estimated_arrival_time"),
            "departure_time": dest.get("departure_time"),
            "visit_duration_minutes": dest.get("visit_duration_minutes") if dest.get("visit_duration_minutes") is not None else 0,
            "assigned_staff": dest.get("assigned_staff") or [],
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
        {"$set": {
            "status": "assigned",
            "deployed_trip_id": trip_id,
            "start_date": start_date.strip(),
            "end_date": (end_date.strip() or start_date.strip()),
            "assigned_staff": assigned_staff,
            "updated_at": now,
        }},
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
    """Xem chi tiết các điểm dừng (kèm waypoint_id, location_type, số phiếu tổng / nhập tay / học sinh đăng ký) và trạng thái check-in của một chuyến đi."""
    db = get_database()
    trip = await db.admission_trips.find_one({"id": trip_id, "is_deleted": {"$ne": True}})
    if not trip:
        return {"error": f"Không tìm thấy chuyến đi '{trip_id}'"}
    wps = await db.campaign_waypoints.find({"trip_id": trip_id, "is_deleted": {"$ne": True}}).sort("visit_order", 1).to_list(length=200)
    sids = list({w.get("school_id") for w in wps if w.get("school_id")})
    school_loc_map: Dict[str, str] = {}
    if sids:
        sch_docs = await db.schools.find(
            {"$or": [{"id": {"$in": sids}}, {"code": {"$in": sids}}], "is_deleted": {"$ne": True}},
            {"id": 1, "code": 1, "location_type": 1},
        ).to_list(length=200)
        for sd in sch_docs:
            lt = sd.get("location_type")
            if lt:
                if sd.get("id"):
                    school_loc_map[str(sd["id"])] = str(lt)
                if sd.get("code"):
                    school_loc_map[str(sd["code"])] = str(lt)

    stops = []
    for w in wps:
        raw_logs = w.get("visit_logs") or []
        clean_logs = []
        for vl in raw_logs:
            if vl.get("is_deleted"):
                continue
            imgs = [
                img.get("cloudinary_url") or (f"/uploads/{img.get('file_path')}" if img.get("file_path") else None)
                for img in (vl.get("images") or [])
                if isinstance(img, dict) and not img.get("is_deleted")
            ]
            clean_logs.append({
                "id": vl.get("id"),
                "content": vl.get("visit_content") or vl.get("content") or vl.get("notes"),
                "staff_name": vl.get("created_by_name") or vl.get("staff_name") or vl.get("author_name"),
                "created_at": vl.get("created_at").isoformat() if isinstance(vl.get("created_at"), datetime) else vl.get("created_at"),
                "images": [u for u in imgs if u],
            })
        active_tks = [t for t in (w.get("tickets") or []) if not t.get("is_deleted")]
        total_tks = sum(_ticket_count_value(t) for t in active_tks)
        manual_tks = sum(_ticket_count_value(t) for t in active_tks if t.get("source") == "MANUAL_COUNT")
        reg_students = sum(1 for t in active_tks if _is_registered_student_ticket(t))
        loc_type = w.get("location_type") or school_loc_map.get(str(w.get("school_id") or ""), "school")
        stops.append({
            "waypoint_id": w.get("id"),
            "school_id": w.get("school_id"),
            "order": w.get("visit_order"),
            "name": w.get("name"),
            "address": w.get("address"),
            "type": w.get("type") or "SCHOOL",
            "location_type": loc_type,
            "lat": w.get("lat"),
            "lng": w.get("lng"),
            "is_visited": bool(w.get("is_visited")),
            "visited_at": w.get("visited_at").isoformat() if isinstance(w.get("visited_at"), datetime) else w.get("visited_at"),
            "estimated_arrival_time": w.get("estimated_arrival_time"),
            "preferred_visit_time": w.get("preferred_visit_time"),
            "tickets_count": total_tks,
            "manual_tickets_count": manual_tks,
            "registered_students_count": reg_students,
            "assigned_staff": w.get("assigned_staff") or [],
            "visit_logs": clean_logs,
        })
    return {
        "trip_id": trip.get("id"),
        "trip_code": trip.get("trip_code"),
        "name": trip.get("name"),
        "status": trip.get("status"),
        "total_tickets": sum(s["tickets_count"] for s in stops),
        "total_registered_students": sum(s["registered_students_count"] for s in stops),
        "team": trip.get("team") or {},
        "stops": stops,
    }


@irs_mcp.tool()
async def update_trip_status(trip_id: str, status: str) -> Dict[str, Any]:
    """Đổi trạng thái chuyến đi (pending, assigned, active, in_progress, paused, completed, cancelled)."""
    valid = {"pending", "assigned", "active", "in_progress", "paused", "completed", "cancelled"}
    st = status.strip().lower()
    if st not in valid:
        return {"error": f"Trạng thái không hợp lệ. Chỉ chấp nhận: {', '.join(sorted(valid))}"}
    db = get_database()
    now = datetime.now(timezone.utc)
    upd: Dict[str, Any] = {"status": st, "updated_at": now}
    if st == "completed":
        upd["completed_at"] = now
    res = await db.admission_trips.update_one(
        {"id": trip_id, "is_deleted": {"$ne": True}},
        {"$set": upd},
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
    """Đánh dấu check-in tại một điểm dừng (waypoint_id) trong chuyến đi, cập nhật bộ đếm lượt ghé của trường và tự tính lại lịch trình các điểm còn lại."""
    db = get_database()
    trip = await db.admission_trips.find_one({"id": trip_id, "is_deleted": {"$ne": True}}, {"status": 1})
    if not trip:
        return {"error": f"Không tìm thấy chuyến đi '{trip_id}'"}
    if str(trip.get("status") or "").lower() == "completed":
        return {"error": "Chuyến đi đã hoàn thành, không thể check-in thêm."}

    wp = await db.campaign_waypoints.find_one({"id": waypoint_id, "trip_id": trip_id, "is_deleted": {"$ne": True}})
    if not wp:
        return {"error": f"Không tìm thấy điểm dừng '{waypoint_id}' trong chuyến '{trip_id}'"}

    now = datetime.now(timezone.utc)
    was_visited = bool(wp.get("is_visited"))
    await db.campaign_waypoints.update_one(
        {"id": waypoint_id, "trip_id": trip_id, "is_deleted": {"$ne": True}},
        {"$set": {"is_visited": True, "visited_at": wp.get("visited_at") or now, "updated_at": now}},
    )
    if not was_visited and wp.get("school_id"):
        try:
            from app.services.school_counter_service import increment_school_visit
            await increment_school_visit(db, wp["school_id"], now)
        except Exception:
            pass
    try:
        await trip_service.recalculate_trip_schedule(db, trip_id)
    except Exception:
        pass
    return {"success": True, "trip_id": trip_id, "waypoint_id": waypoint_id, "visited_at": (wp.get("visited_at") or now).isoformat() if isinstance(wp.get("visited_at") or now, datetime) else str(wp.get("visited_at") or now)}


# =============================================================================
# 5. KHẢO SÁT HỌC SINH (SURVEYS)
# =============================================================================

@irs_mcp.tool()
async def query_surveys(
    campaign_id: str = "",
    school_name: str = "",
    major: str = "",
    staff_name: str = "",
    limit: int = 30,
) -> Dict[str, Any]:
    """Tra cứu danh sách phiếu học sinh đăng ký khảo sát (tự loại trừ phiếu nhập số lượng MANUAL_COUNT; lọc theo campaign_id, tên trường, ngành quan tâm hoặc tên CTV thu phiếu)."""
    db = get_database()
    wp_query: Dict[str, Any] = {"is_deleted": {"$ne": True}, "tickets": {"$exists": True, "$ne": []}}
    if campaign_id.strip():
        wp_query["campaign_id"] = campaign_id.strip()
    if school_name.strip():
        wp_query["name"] = {"$regex": re.escape(school_name.strip()), "$options": "i"}

    wps = await db.campaign_waypoints.find(wp_query).to_list(length=500)
    results: List[Dict[str, Any]] = []
    major_q = major.strip().lower()
    staff_q = staff_name.strip().lower()
    safe_limit = max(1, min(int(limit), 200))

    for w in wps:
        for t in (w.get("tickets") or []):
            if t.get("is_deleted") or t.get("source") == "MANUAL_COUNT":
                continue
            majors = t.get("interested_majors") or []
            if major_q and not any(major_q in str(m).lower() for m in majors):
                continue
            c_name = t.get("collected_by_staff_name") or ""
            c_user = t.get("collected_by_username") or ""
            if staff_q and staff_q not in c_name.lower() and staff_q not in c_user.lower():
                continue
            results.append({
                "school_name": w.get("name"),
                "campaign_id": w.get("campaign_id"),
                "student_name": t.get("student_name") or t.get("name"),
                "phone": t.get("phone"),
                "birth_date": t.get("birth_date"),
                "email": t.get("email"),
                "grade": t.get("grade"),
                "interested_majors": majors,
                "source": t.get("source") or "form",
                "collected_by_staff_id": t.get("collected_by_staff_id"),
                "collected_by_staff_name": c_name or None,
                "collected_by_username": c_user or None,
                "scan_image_url": t.get("scan_image_url"),
                "scan_back_image_url": t.get("scan_back_image_url"),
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
    from app.services.auth_service import invalidate_user_cache
    db = get_database()
    target_u = await db.users.find_one({"id": user_id, "is_deleted": {"$ne": True}}, {"username": 1})
    if not target_u:
        return {"error": f"Không tìm thấy tài khoản '{user_id}'"}
    await db.users.update_one(
        {"id": user_id, "is_deleted": {"$ne": True}},
        {"$set": {"is_active": not bool(lock), "updated_at": datetime.now(timezone.utc)}},
    )
    invalidate_user_cache(target_u.get("username"))
    return {"success": True, "user_id": user_id, "is_active": not bool(lock)}


@irs_mcp.tool()
async def update_user_role(user_id: str, role: str) -> Dict[str, Any]:
    """Đổi vai trò tài khoản ('admin' hoặc 'staff') theo user_id."""
    from app.services.auth_service import invalidate_user_cache
    r = role.strip().lower()
    if r not in {"admin", "staff"}:
        return {"error": "Vai trò chỉ chấp nhận 'admin' hoặc 'staff'."}
    db = get_database()
    target_u = await db.users.find_one({"id": user_id, "is_deleted": {"$ne": True}}, {"username": 1})
    if not target_u:
        return {"error": f"Không tìm thấy tài khoản '{user_id}'"}
    await db.users.update_one(
        {"id": user_id, "is_deleted": {"$ne": True}},
        {"$set": {"role": r, "is_admin": r == "admin", "updated_at": datetime.now(timezone.utc)}},
    )
    invalidate_user_cache(target_u.get("username"))
    return {"success": True, "user_id": user_id, "role": r}


@irs_mcp.tool()
async def undo_check_in_stop(trip_id: str, waypoint_id: str) -> Dict[str, Any]:
    """Hoàn tác check-in tại một điểm dừng, cập nhật lại lượt ghé của trường và tính lại lịch trình các điểm còn lại."""
    db = get_database()
    trip = await db.admission_trips.find_one({"id": trip_id, "is_deleted": {"$ne": True}}, {"status": 1})
    if not trip:
        return {"error": f"Không tìm thấy chuyến đi '{trip_id}'"}
    if str(trip.get("status") or "").lower() == "completed":
        return {"error": "Chuyến đi đã hoàn thành, không thể hoàn tác check-in."}

    wp = await db.campaign_waypoints.find_one({"id": waypoint_id, "trip_id": trip_id, "is_deleted": {"$ne": True}})
    if not wp:
        return {"error": f"Không tìm thấy điểm dừng '{waypoint_id}' trong chuyến '{trip_id}'"}

    now = datetime.now(timezone.utc)
    was_visited = bool(wp.get("is_visited"))
    await db.campaign_waypoints.update_one(
        {"id": waypoint_id, "trip_id": trip_id, "is_deleted": {"$ne": True}},
        {"$set": {"is_visited": False, "visited_at": None, "updated_at": now}},
    )
    if was_visited and wp.get("school_id"):
        try:
            from app.services.school_counter_service import decrement_school_visit
            await decrement_school_visit(db, wp["school_id"])
        except Exception:
            pass
    try:
        await trip_service.recalculate_trip_schedule(db, trip_id)
    except Exception:
        pass
    return {"success": True, "trip_id": trip_id, "waypoint_id": waypoint_id, "is_visited": False}


@irs_mcp.tool()
async def set_manual_tickets(
    waypoint_id: str,
    tickets_collected: int,
    staff_id: str = "",
) -> Dict[str, Any]:
    """Thêm hoặc chỉnh sửa trực tiếp số lượng phiếu khảo sát giấy nhập tay (MANUAL_COUNT) tại một điểm trường trong chuyến đi chưa hoàn thành (nhập 0 để gỡ)."""
    new_count = int(tickets_collected)
    if new_count < 0:
        return {"error": "Số lượng phiếu khảo sát phải từ 0 trở lên."}
    db = get_database()
    wp = await db.campaign_waypoints.find_one({"id": waypoint_id, "is_deleted": {"$ne": True}})
    if not wp:
        return {"error": f"Không tìm thấy điểm dừng '{waypoint_id}'"}
    if await _is_other_or_rest_stop(db, wp):
        return {"error": "Địa điểm khác hoặc điểm dừng chân không áp dụng thu phiếu khảo sát."}
    trip_id = wp.get("trip_id")
    if trip_id:
        trip_doc = await db.admission_trips.find_one({"id": trip_id, "is_deleted": {"$ne": True}}, {"status": 1})
        if trip_doc and str(trip_doc.get("status") or "").lower() == "completed":
            return {"error": "Chuyến đi đã hoàn thành, không thể chỉnh sửa số lượng phiếu."}

    now = datetime.now(timezone.utc)
    c_staff_id = None
    c_staff_name = "AI Assistant"
    c_username = None
    if staff_id.strip():
        sid = staff_id.strip()
        staff_doc = await db.users.find_one({"$or": [{"id": sid}, {"username": sid}], "is_deleted": {"$ne": True}})
        if staff_doc:
            c_staff_id = str(staff_doc.get("id") or sid)
            c_staff_name = staff_doc.get("full_name") or staff_doc.get("username")
            c_username = staff_doc.get("username")

    school_id = wp.get("school_id") or wp.get("id")
    existing_tickets = list(wp.get("tickets") or [])
    old_manual_total = sum(
        _ticket_count_value(t)
        for t in existing_tickets
        if not t.get("is_deleted") and t.get("source") == "MANUAL_COUNT"
    )
    updated_tickets = []
    active_doc = None
    for t in existing_tickets:
        if not t.get("is_deleted") and t.get("source") == "MANUAL_COUNT":
            if new_count > 0 and active_doc is None:
                t_copy = dict(t)
                t_copy["tickets_collected"] = new_count
                t_copy["notes"] = None
                t_copy["collected_by_staff_id"] = c_staff_id
                t_copy["collected_by_staff_name"] = c_staff_name
                t_copy["collected_by_username"] = c_username
                t_copy["updated_at"] = now
                active_doc = t_copy
                updated_tickets.append(t_copy)
            else:
                t_del = dict(t)
                t_del["is_deleted"] = True
                t_del["updated_at"] = now
                updated_tickets.append(t_del)
        else:
            updated_tickets.append(t)

    if new_count > 0 and active_doc is None:
        active_doc = {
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
            "collected_by_staff_id": c_staff_id,
            "collected_by_staff_name": c_staff_name,
            "collected_by_username": c_username,
            "collection_date": now,
            "created_at": now,
            "updated_at": now,
            "is_deleted": False,
        }
        updated_tickets.append(active_doc)

    await db.campaign_waypoints.update_one(
        {"id": waypoint_id},
        {"$set": {"tickets": updated_tickets, "updated_at": now}},
    )
    delta = new_count - old_manual_total
    if school_id and delta != 0:
        try:
            from app.services.school_counter_service import increment_school_tickets, decrement_school_tickets
            if delta > 0:
                await increment_school_tickets(db, school_id, delta)
            else:
                await decrement_school_tickets(db, school_id, -delta)
        except Exception:
            pass
    return {
        "success": True,
        "waypoint_id": waypoint_id,
        "tickets_collected": new_count,
        "delta": delta,
    }


@irs_mcp.tool()
async def add_survey_record(
    waypoint_id: str,
    student_name: str,
    phone: str,
    grade: str = "Khối 12",
    interested_majors: Optional[List[str]] = None,
    staff_id: str = "",
    birth_date: str = "",
    email: str = "",
    source: str = "mcp_ai",
) -> Dict[str, Any]:
    """Thêm mới một phiếu học sinh đăng ký vào điểm trường (waypoint_id). Nếu source='PAPER_SCAN' sẽ tự khấu trừ 1 ở MANUAL_COUNT (Cách 1) để không cộng trùng tổng phiếu."""
    if not student_name.strip() or not phone.strip():
        return {"error": "Cần nhập họ tên học sinh và số điện thoại."}
    db = get_database()
    wp_doc = await db.campaign_waypoints.find_one({"id": waypoint_id, "is_deleted": {"$ne": True}})
    if not wp_doc:
        return {"error": f"Không tìm thấy điểm dừng '{waypoint_id}'"}
    if await _is_other_or_rest_stop(db, wp_doc):
        return {"error": "Địa điểm khác hoặc điểm dừng chân không áp dụng thu phiếu khảo sát."}

    now = datetime.now(timezone.utc)
    c_staff_id = None
    c_staff_name = None
    c_username = None
    if staff_id.strip():
        sid = staff_id.strip()
        staff_doc = await db.users.find_one({"$or": [{"id": sid}, {"username": sid}], "is_deleted": {"$ne": True}})
        if staff_doc:
            c_staff_id = str(staff_doc.get("id") or sid)
            c_staff_name = staff_doc.get("full_name") or staff_doc.get("username")
            c_username = staff_doc.get("username")

    resolved_source = (source or "mcp_ai").strip() or "mcp_ai"
    ticket = {
        "id": str(uuid.uuid4()),
        "waypoint_id": waypoint_id,
        "school_id": wp_doc.get("school_id"),
        "trip_id": wp_doc.get("trip_id"),
        "campaign_id": wp_doc.get("campaign_id"),
        "student_name": student_name.strip(),
        "phone": phone.strip(),
        "birth_date": birth_date.strip(),
        "email": email.strip().lower(),
        "grade": grade.strip() or "Khối 12",
        "interested_majors": [m.strip() for m in (interested_majors or []) if m.strip()],
        "source": resolved_source,
        "tickets_collected": 1,
        "collected_by_staff_id": c_staff_id,
        "collected_by_staff_name": c_staff_name,
        "collected_by_username": c_username,
        "is_deleted": False,
        "collection_date": now,
        "created_at": now,
    }
    deducted_manual = 0
    if resolved_source.upper() == "PAPER_SCAN":
        updated_tickets = []
        for t in (wp_doc.get("tickets") or []):
            if deducted_manual == 0 and not t.get("is_deleted") and t.get("source") == "MANUAL_COUNT":
                cur_val = _ticket_count_value(t)
                if cur_val > 0:
                    t_copy = dict(t)
                    t_copy["tickets_collected"] = cur_val - 1
                    t_copy["updated_at"] = now
                    if cur_val - 1 <= 0:
                        t_copy["is_deleted"] = True
                    updated_tickets.append(t_copy)
                    deducted_manual = 1
                    continue
            updated_tickets.append(t)
        updated_tickets.append(ticket)
        await db.campaign_waypoints.update_one(
            {"id": waypoint_id, "is_deleted": {"$ne": True}},
            {"$set": {"tickets": updated_tickets, "updated_at": now}},
        )
    else:
        await db.campaign_waypoints.update_one(
            {"id": waypoint_id, "is_deleted": {"$ne": True}},
            {"$push": {"tickets": ticket}, "$set": {"updated_at": now}},
        )

    if wp_doc.get("school_id") and deducted_manual == 0:
        try:
            from app.services.school_counter_service import increment_school_tickets
            await increment_school_tickets(db, wp_doc["school_id"], 1)
        except Exception:
            pass
    return {
        "success": True,
        "waypoint_id": waypoint_id,
        "ticket_id": ticket["id"],
        "student_name": ticket["student_name"],
        "deducted_manual": deducted_manual,
    }


@irs_mcp.tool()
async def list_notes(school_id: str = "", limit: int = 20) -> Dict[str, Any]:
    """Xem toàn bộ danh sách ghi chú thực địa tại các trường (gộp cả schools.field_notes và field_notes độc lập, mới nhất lên đầu; tùy chọn lọc theo school_id)."""
    db = get_database()
    q: Dict[str, Any] = {"is_deleted": {"$ne": True}}
    if school_id.strip():
        q["id"] = school_id.strip()
    schools = await db.schools.find(q).to_list(length=200)
    notes: List[Dict[str, Any]] = []
    seen_ids: set = set()
    safe_limit = max(1, min(int(limit), 100))

    def _iso_utc(val: Any) -> str:
        if isinstance(val, datetime):
            dt = val if val.tzinfo else val.replace(tzinfo=timezone.utc)
            return dt.astimezone(timezone.utc).isoformat()
        return str(val or "")

    for s in schools:
        for fn in (s.get("field_notes") or []):
            if not isinstance(fn, dict) or fn.get("is_deleted"):
                continue
            nid = str(fn.get("id") or "")
            if nid and nid in seen_ids:
                continue
            if nid:
                seen_ids.add(nid)
            notes.append({
                "note_id": nid,
                "school_id": s.get("id"),
                "school_name": s.get("name"),
                "trip_name": fn.get("trip_name"),
                "category": fn.get("category") or "Ghi chú",
                "content": fn.get("content"),
                "author_name": fn.get("author_name"),
                "created_at": _iso_utc(fn.get("created_at")),
            })

    standalone_q: Dict[str, Any] = {"is_deleted": {"$ne": True}}
    if school_id.strip():
        standalone_q["school_id"] = school_id.strip()
    standalone_docs = await db.field_notes.find(standalone_q).to_list(length=200)
    for fn in standalone_docs:
        nid = str(fn.get("id") or fn.get("_id") or "")
        if nid and nid in seen_ids:
            continue
        if nid:
            seen_ids.add(nid)
        notes.append({
            "note_id": nid,
            "school_id": fn.get("school_id"),
            "school_name": fn.get("school_name"),
            "trip_name": fn.get("trip_name"),
            "category": fn.get("category") or "Ghi chú",
            "content": fn.get("content"),
            "author_name": fn.get("author_name"),
            "created_at": _iso_utc(fn.get("created_at")),
        })

    notes.sort(key=lambda x: str(x.get("created_at") or ""), reverse=True)
    notes = notes[:safe_limit]
    return {"count": len(notes), "notes": notes}


@irs_mcp.tool()
async def create_note(
    school_id: str,
    content: str,
    category: str = "Ghi chú",
    author_name: str = "AI Assistant",
    trip_id: str = "",
    trip_name: str = "",
) -> Dict[str, Any]:
    """Tạo ghi chú thực địa mới gắn vào hồ sơ trường (school_id)."""
    if not content.strip():
        return {"error": "Nội dung ghi chú không được để trống."}
    db = get_database()
    now = datetime.now(timezone.utc)
    clean_content = content.strip()
    note = {
        "id": str(uuid.uuid4()),
        "category": category.strip() or "Ghi chú",
        "content": clean_content,
        "author_name": author_name.strip() or "AI Assistant",
        "trip_id": trip_id.strip() or None,
        "trip_name": trip_name.strip() or None,
        "is_deleted": False,
        "created_at": now,
        "updated_at": now,
    }
    res = await db.schools.update_one(
        {"id": school_id, "is_deleted": {"$ne": True}},
        {"$push": {"field_notes": note}, "$set": {"notes": clean_content, "updated_at": now}},
    )
    if res.matched_count == 0:
        return {"error": f"Không tìm thấy trường '{school_id}'"}
    return {"success": True, "school_id": school_id, "note_id": note["id"]}


@irs_mcp.tool()
async def get_zalo_status() -> Dict[str, Any]:
    """Xem trạng thái tổng quan của Zalo Bot (bật/tắt, số nick hoạt động, hàng đợi tin nhắn)."""
    from app.services.zalo_service import get_zalo_overview
    db = get_database()
    overview = await get_zalo_overview(db)
    return {"zalo": _clean_doc(overview) if isinstance(overview, dict) else overview}


@irs_mcp.tool()
async def toggle_zalo_bot(enabled: bool) -> Dict[str, Any]:
    """Bật (enabled=True) hoặc tắt (enabled=False) chế độ tự động gửi tin nhắn của Zalo Bot."""
    from app.services.zalo_service import update_zalo_config
    db = get_database()
    res = await update_zalo_config(db, {"enabled": bool(enabled)})
    return {"success": True, "enabled": bool(enabled), "config": _clean_doc(res) if isinstance(res, dict) else res}


@irs_mcp.tool()
async def list_zalo_threads(search: str = "", limit: int = 20) -> Dict[str, Any]:
    """Xem danh sách hộp thư học sinh trên Zalo Bot."""
    from app.services.zalo_service import list_inbox_threads
    db = get_database()
    safe_limit = max(1, min(int(limit), 100))
    raw_res = await list_inbox_threads(db, limit=200 if search.strip() else safe_limit)
    threads = (raw_res.get("threads") or []) if isinstance(raw_res, dict) else (list(raw_res) if isinstance(raw_res, list) else [])
    if search.strip():
        q = search.strip().lower()
        threads = [
            t for t in threads
            if isinstance(t, dict) and (
                q in str(t.get("student_name") or "").lower()
                or q in str(t.get("phone") or "").lower()
                or q in str(t.get("last_message") or "").lower()
            )
        ][:safe_limit]
    return {"count": len(threads), "threads": [_clean_doc(t) for t in threads if isinstance(t, dict)]}


@irs_mcp.tool()
async def list_system_logs(limit: int = 20) -> Dict[str, Any]:
    """Xem nhật ký hoạt động gần nhất của hệ thống IRS."""
    db = get_database()
    safe_limit = max(1, min(int(limit), 100))
    logs = await db.system_logs.find({"is_deleted": {"$ne": True}}).sort("updated_at", -1).to_list(length=safe_limit)
    items = [_clean_doc(l) for l in logs]
    return {"count": len(items), "logs": items}


@irs_mcp.tool()
async def get_staff_ticket_stats(campaign_id: str = "", trip_id: str = "") -> Dict[str, Any]:
    """Thống kê tổng số phiếu khảo sát thu được theo từng CTV (lọc tùy chọn theo campaign_id hoặc trip_id)."""
    db = get_database()
    wp_query: Dict[str, Any] = {"is_deleted": {"$ne": True}, "tickets": {"$exists": True, "$ne": []}}
    if campaign_id.strip():
        wp_query["campaign_id"] = campaign_id.strip()
    if trip_id.strip():
        wp_query["trip_id"] = trip_id.strip()

    wps = await db.campaign_waypoints.find(wp_query).to_list(length=1000)
    from app.services.report_service import aggregate_staff_ticket_stats
    stats = aggregate_staff_ticket_stats(wps)
    total_tickets = sum(s.get("total_tickets", 0) for s in stats)
    return {
        "total_tickets": total_tickets,
        "staff_count": len([s for s in stats if s.get("staff_id") != "__unassigned__"]),
        "stats": stats,
    }


@irs_mcp.tool()
async def get_daily_summary(date: str = "") -> Dict[str, Any]:
    """Tổng hợp báo cáo cuối ngày: gom tất cả chuyến đi (lọc theo ngày YYYY-MM-DD, mặc định tất cả chuyến gần nhất), số trường đã ghé, tổng phiếu và thống kê theo từng CTV."""
    db = get_database()
    trip_q: Dict[str, Any] = {"is_deleted": {"$ne": True}}
    if date.strip():
        trip_q["start_date"] = {"$regex": f"^{re.escape(date.strip())}"}
    trips = await db.admission_trips.find(trip_q).sort("start_date", -1).to_list(length=100)
    trip_ids = [t.get("id") for t in trips if t.get("id")]
    wps = await db.campaign_waypoints.find({"trip_id": {"$in": trip_ids}, "is_deleted": {"$ne": True}}).to_list(length=2000) if trip_ids else []

    wps_by_trip: Dict[str, List[Dict[str, Any]]] = {}
    for w in wps:
        wps_by_trip.setdefault(w.get("trip_id") or "", []).append(w)

    trip_summaries = []
    total_visited = 0
    total_stops = 0
    total_tickets_all = 0
    total_registered_all = 0
    for t in trips:
        tid = t.get("id")
        twps = wps_by_trip.get(tid, [])
        visited = sum(1 for w in twps if w.get("is_visited"))
        tickets_cnt = sum(
            _ticket_count_value(tk)
            for w in twps
            for tk in (w.get("tickets") or [])
            if not tk.get("is_deleted")
        )
        reg_students_cnt = sum(
            1
            for w in twps
            for tk in (w.get("tickets") or [])
            if _is_registered_student_ticket(tk)
        )
        total_visited += visited
        total_stops += len(twps)
        total_tickets_all += tickets_cnt
        total_registered_all += reg_students_cnt
        trip_summaries.append({
            "trip_id": tid,
            "trip_code": t.get("trip_code"),
            "name": t.get("name"),
            "status": t.get("status"),
            "start_date": t.get("start_date"),
            "visited_stops": visited,
            "total_stops": len(twps),
            "tickets_collected": tickets_cnt,
            "registered_students_count": reg_students_cnt,
        })

    from app.services.report_service import aggregate_staff_ticket_stats
    staff_stats = aggregate_staff_ticket_stats(wps)
    return {
        "date_filter": date.strip() or "all",
        "trips_count": len(trip_summaries),
        "total_visited_stops": total_visited,
        "total_stops": total_stops,
        "total_tickets": total_tickets_all,
        "total_registered_students": total_registered_all,
        "staff_stats": staff_stats,
        "trips": trip_summaries,
    }


@irs_mcp.tool()
async def add_trip_waypoint(
    trip_id: str,
    name: str,
    lat: float,
    lng: float,
    address: str = "",
    waypoint_type: str = "SCHOOL",
    notes: str = "",
) -> Dict[str, Any]:
    """Thêm điểm dừng mới (trường học hoặc REST_STOP) vào chuyến đi đang triển khai và tự tính lại lịch trình."""
    db = get_database()
    trip_doc = await db.admission_trips.find_one({"id": trip_id, "is_deleted": {"$ne": True}}, {"status": 1})
    if not trip_doc:
        return {"error": f"Không tìm thấy chuyến đi '{trip_id}'"}
    if str(trip_doc.get("status") or "").lower() == "completed":
        return {"error": "Chuyến đi đã hoàn thành, không thể thêm điểm dừng."}
    from app.schemas import WaypointCreate, WaypointType
    wp_type = WaypointType.REST_STOP if str(waypoint_type).upper() == "REST_STOP" else WaypointType.SCHOOL
    payload = WaypointCreate(
        name=name.strip(),
        lat=float(lat),
        lng=float(lng),
        address=address.strip() or None,
        type=wp_type,
        notes=notes.strip() or None,
    )
    created = await trip_service.add_waypoint(trip_id, payload)
    if not created:
        return {"error": f"Không tìm thấy chuyến đi '{trip_id}'"}
    return {"success": True, "waypoint": _clean_doc(created)}


@irs_mcp.tool()
async def update_trip_waypoint(
    waypoint_id: str,
    visit_order: Optional[int] = None,
    preferred_visit_time: Optional[str] = None,
    visit_duration_minutes: Optional[int] = None,
    notes: Optional[str] = None,
) -> Dict[str, Any]:
    """Chỉnh sửa thứ tự (visit_order), giờ dự kiến, thời lượng ghé hoặc ghi chú của một điểm dừng chưa check-in và tự tính lại lịch trình."""
    db = get_database()
    wp = await db.campaign_waypoints.find_one({"id": waypoint_id, "is_deleted": {"$ne": True}})
    if not wp:
        return {"error": f"Không tìm thấy điểm dừng '{waypoint_id}'"}
    if wp.get("is_visited"):
        return {"error": "Không thể chỉnh sửa điểm dừng đã check-in."}
    if wp.get("trip_id"):
        trip_doc = await db.admission_trips.find_one({"id": wp["trip_id"], "is_deleted": {"$ne": True}}, {"status": 1})
        if trip_doc and str(trip_doc.get("status") or "").lower() == "completed":
            return {"error": "Chuyến đi đã hoàn thành, không thể chỉnh sửa điểm dừng."}
    from app.schemas import WaypointUpdate
    payload = WaypointUpdate(
        visit_order=visit_order,
        preferred_visit_time=preferred_visit_time,
        visit_duration_minutes=visit_duration_minutes,
        notes=notes,
    )
    updated = await trip_service.update_waypoint(waypoint_id, payload)
    if not updated:
        return {"error": f"Không tìm thấy điểm dừng '{waypoint_id}'"}
    return {"success": True, "waypoint": _clean_doc(updated)}


@irs_mcp.tool()
async def delete_trip_waypoint(waypoint_id: str) -> Dict[str, Any]:
    """Xóa mềm một điểm dừng chưa check-in (waypoint_id) khỏi chuyến đi đang triển khai và tính lại lịch trình."""
    db = get_database()
    wp = await db.campaign_waypoints.find_one({"id": waypoint_id, "is_deleted": {"$ne": True}})
    if not wp:
        return {"error": f"Không tìm thấy điểm dừng '{waypoint_id}'"}
    if wp.get("is_visited"):
        return {"error": "Không thể xóa điểm dừng đã check-in."}
    if wp.get("trip_id"):
        trip_doc = await db.admission_trips.find_one({"id": wp["trip_id"], "is_deleted": {"$ne": True}}, {"status": 1})
        if trip_doc and str(trip_doc.get("status") or "").lower() == "completed":
            return {"error": "Chuyến đi đã hoàn thành, không thể xóa điểm dừng."}
    ok = await trip_service.delete_waypoint(waypoint_id)
    if not ok:
        return {"error": f"Không tìm thấy điểm dừng '{waypoint_id}'"}
    return {"success": True, "waypoint_id": waypoint_id}


@irs_mcp.tool()
async def delete_survey_record(waypoint_id: str, ticket_id: str) -> Dict[str, Any]:
    """Xóa mềm một phiếu khảo sát (ticket_id) trong điểm dừng (waypoint_id) và tự trừ bộ đếm phiếu của trường."""
    db = get_database()
    wp = await db.campaign_waypoints.find_one({"id": waypoint_id, "tickets.id": ticket_id})
    if not wp:
        return {"error": f"Không tìm thấy phiếu '{ticket_id}' trong điểm dừng '{waypoint_id}'"}
    target_tk = next((t for t in (wp.get("tickets") or []) if t.get("id") == ticket_id), None)
    if not target_tk or target_tk.get("is_deleted"):
        return {"error": f"Phiếu '{ticket_id}' đã bị xóa hoặc không tồn tại."}
    cnt = _ticket_count_value(target_tk)
    await db.campaign_waypoints.update_one(
        {"id": waypoint_id, "tickets.id": ticket_id},
        {"$set": {"tickets.$.is_deleted": True, "updated_at": datetime.now(timezone.utc)}},
    )
    if wp.get("school_id") and cnt > 0:
        try:
            from app.services.school_counter_service import decrement_school_tickets
            await decrement_school_tickets(db, wp["school_id"], cnt)
        except Exception:
            pass
    return {"success": True, "waypoint_id": waypoint_id, "ticket_id": ticket_id, "decremented_tickets": cnt}


@irs_mcp.tool()
async def generate_trip_report(trip_id: str) -> Dict[str, Any]:
    """Tổng hợp và lưu báo cáo chi tiết cho một chuyến đi (trip_id), gồm số trường đã ghé, tổng phiếu và thống kê theo CTV."""
    from app.services.report_service import generate_trip_report as _gen_report
    try:
        rep = await _gen_report(trip_id)
        return {"success": True, "report": _clean_doc(rep)}
    except ValueError as e:
        return {"error": str(e)}


@irs_mcp.tool()
async def list_trip_reports(trip_id: str = "", limit: int = 20) -> Dict[str, Any]:
    """Xem danh sách các báo cáo chuyến đi đã được lập (lọc tùy chọn theo trip_id)."""
    db = get_database()
    q: Dict[str, Any] = {"is_deleted": {"$ne": True}}
    if trip_id.strip():
        q["trip_id"] = trip_id.strip()
    docs = await db.trip_reports.find(q).sort("created_at", -1).to_list(length=max(1, min(int(limit), 100)))
    return {"count": len(docs), "reports": [_clean_doc(d) for d in docs]}


@irs_mcp.tool()
async def list_visit_history(school_id: str = "", limit: int = 30) -> Dict[str, Any]:
    """Xem lịch sử các lần ghé thăm trường thực tế (giờ check-in, tọa độ, số phiếu tổng, ảnh thực địa và CTV phụ trách)."""
    db = get_database()
    q: Dict[str, Any] = {"is_deleted": {"$ne": True}, "is_visited": True}
    if school_id.strip():
        q["school_id"] = school_id.strip()
    wps = await db.campaign_waypoints.find(q).sort("visited_at", -1).to_list(length=max(1, min(int(limit), 100)))
    items = []
    for w in wps:
        imgs = []
        for vl in (w.get("visit_logs") or []):
            if vl.get("is_deleted"):
                continue
            for img in (vl.get("images") or []):
                if isinstance(img, dict) and not img.get("is_deleted"):
                    url = img.get("cloudinary_url") or (f"/uploads/{img.get('file_path')}" if img.get("file_path") else None)
                    if url:
                        imgs.append(url)
        active_tks = [t for t in (w.get("tickets") or []) if not t.get("is_deleted")]
        items.append({
            "waypoint_id": w.get("id"),
            "trip_id": w.get("trip_id"),
            "school_id": w.get("school_id"),
            "school_name": w.get("name"),
            "address": w.get("address"),
            "lat": w.get("lat"),
            "lng": w.get("lng"),
            "visited_at": w.get("visited_at").isoformat() if isinstance(w.get("visited_at"), datetime) else w.get("visited_at"),
            "assigned_staff": w.get("assigned_staff") or [],
            "tickets_count": sum(_ticket_count_value(t) for t in active_tks),
            "registered_students_count": sum(1 for t in active_tks if _is_registered_student_ticket(t)),
            "images": imgs,
        })
    return {"count": len(items), "visits": items}
