"""
IRS Admissions System - MCP Server (Model Context Protocol)
Cho phép AI Agent kết nối qua HTTP (/mcp) để tra cứu dữ liệu và điều khiển hệ thống IRS.
"""

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
import uuid

from mcp.server.mcpserver import MCPServer
from mcp.server.transport_security import TransportSecuritySettings

from app.core.database import get_database
from app.services.routing_service import routing_service

irs_mcp = MCPServer(
    name="irs-admissions",
    title="IRS Admissions MCP Server",
    description=(
        "Cổng MCP của Hệ thống Tuyển sinh Lưu động IRS: "
        "tra cứu trường THPT, chiến dịch, lộ trình tối ưu Valhalla, "
        "tiến độ check-in thực địa và phiếu khảo sát học sinh."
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
            "name": d.get("name"),
            "address": d.get("address"),
            "lat": d.get("lat"),
            "lng": d.get("lng"),
            "total_visits": d.get("total_visits", 0),
        }
        for d in docs
    ]
    return {"count": len(items), "schools": items}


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
    """Xem chi tiết các điểm dừng và trạng thái check-in của một chuyến đi theo trip_id."""
    db = get_database()
    trip = await db.admission_trips.find_one({"id": trip_id, "is_deleted": {"$ne": True}})
    if not trip:
        return {"error": f"Không tìm thấy chuyến đi '{trip_id}'"}
    wps = await db.campaign_waypoints.find({"trip_id": trip_id, "is_deleted": {"$ne": True}}).sort("visit_order", 1).to_list(length=200)
    stops = [
        {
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
