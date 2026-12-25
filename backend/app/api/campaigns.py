"""
Campaign API Endpoints - Quản lý Chiến dịch Tuyển sinh & Tối ưu hóa Lộ trình Lập kế hoạch
Sử dụng thuật toán Dynamic Next-Hop Routing và lưu trữ kết quả trong route_plans & campaign_waypoints
"""

import logging
from typing import List, Optional, Dict, Any
from datetime import datetime, timezone
import uuid
from pydantic import BaseModel
from fastapi import APIRouter, Depends, HTTPException, Query, status

logger = logging.getLogger(__name__)

from app.core.database import get_database
from app.schemas import (
    CampaignCreate,
    CampaignUpdate,
    CampaignResponse,
    CampaignDeployResponse,
    CampaignStatus,
    WaypointType,
    CampaignAllocationRequest
)
from app.services.auth_service import get_current_user, get_current_admin_user
from app.services.routing_service import routing_service

router = APIRouter(prefix="/campaigns", tags=["Campaigns"])


class RoutePreviewDirectRequest(BaseModel):
    destinations: List[Dict[str, Any]]
    start_point: Dict[str, Any]


@router.post("/preview-route")
async def preview_campaign_route_direct(
    payload: RoutePreviewDirectRequest,
    current_user: dict = Depends(get_current_user)
):
    """
    Tính toán và xem trước (Preview) lộ trình tối ưu đường bộ KHÔNG lưu vào Database:
    Phục vụ xem trước trong wizard tạo chiến dịch, chỉ khi bấm xác nhận mới lưu chiến dịch.
    """
    destinations = payload.destinations or []
    if not destinations:
        raise HTTPException(status_code=400, detail="Vui lòng chọn ít nhất một trường mục tiêu để tính lộ trình.")

    start_point = payload.start_point or {}
    origin_lat = start_point.get("lat")
    origin_lng = start_point.get("lng")
    origin_address = start_point.get("address")
    if origin_lat is None or origin_lng is None:
        origin_lat = destinations[0].get("lat")
        origin_lng = destinations[0].get("lng")
        origin_name = destinations[0].get("name", "Điểm xuất phát")
        origin_address = origin_address or destinations[0].get("address")
    else:
        origin_name = start_point.get("name", "Điểm xuất phát")

    st_pt = {
        "lat": float(origin_lat),
        "lng": float(origin_lng),
        "name": origin_name,
        "address": origin_address,
        "school_id": start_point.get("school_id"),
        "departure_time": start_point.get("departure_time") or start_point.get("start_departure_time"),
        "lunch_break_enabled": start_point.get("lunch_break_enabled"),
        "lunch_break_start": start_point.get("lunch_break_start"),
        "lunch_break_end": start_point.get("lunch_break_end"),
    }

    ordered_dests, total_dist_meters, total_dur_seconds, route_geometry, encoded_polyline, duration_text = (
        routing_service.plan_dynamic_next_hop_route(st_pt, destinations)
    )

    # Trích xuất route_legs từ ordered_dests
    route_legs = []
    for idx, d in enumerate(ordered_dests):
        prev_name = st_pt.get("name", "Điểm xuất phát") if idx == 0 else ordered_dests[idx - 1].get("name", f"Điểm dừng {idx}")
        route_legs.append({
            "leg_index": idx,
            "from_name": prev_name,
            "to_name": d.get("name", f"Điểm dừng {idx + 1}"),
            "distance_meters": d.get("distance_meters"),
            "duration_seconds": d.get("duration_seconds"),
            "distance_text": d.get("distance_text"),
            "duration_text": d.get("duration_text"),
            "geometry": d.get("leg_geometry", [])
        })

    start_departure_time = ordered_dests[0].get("start_departure_time", "07:30") if ordered_dests else "07:30"

    return {
        "routing_algorithm": "Dynamic Next-Hop Routing (Valhalla/OSRM Matrix TSP)",
        "start_point": st_pt,
        "start_departure_time": start_departure_time,
        "total_destinations": len(ordered_dests),
        "estimated_distance_km": round(total_dist_meters / 1000, 2),
        "estimated_duration_minutes": int(total_dur_seconds / 60),
        "estimated_duration_text": duration_text,
        "optimized_order": [d["name"] for d in ordered_dests],
        "destinations": ordered_dests,
        "route_legs": route_legs,
        "polyline": encoded_polyline,
        "route_geometry": route_geometry
    }



def format_campaign_response(c: dict, route_plan: dict = None, trip: dict = None) -> CampaignResponse:
    doc = dict(c)
    doc.pop("_id", None)
    destinations = doc.get("destinations", [])
    doc["total_destinations"] = len(destinations)

    # Nếu có chuyến đi trong admission_trips, tự động populate mã chuyến, trạng thái và đoàn công tác đã phân bổ
    if trip:
        if trip.get("id"):
            doc["deployed_trip_id"] = trip["id"]
        if trip.get("status") == "assigned" and doc.get("status") != "deployed":
            doc["status"] = "assigned"
        if trip.get("team"):
            doc["team"] = trip.get("team")
        if not doc.get("destinations") and trip.get("destinations"):
            doc["destinations"] = trip.get("destinations")
            doc["total_destinations"] = len(trip.get("destinations"))
        if not doc.get("start_point") and trip.get("start_point"):
            doc["start_point"] = trip.get("start_point")
        if not doc.get("route_geometry") and trip.get("route_geometry"):
            doc["route_geometry"] = trip.get("route_geometry")
        if not doc.get("polyline") and trip.get("polyline"):
            doc["polyline"] = trip.get("polyline")
        if trip.get("start_date") and not doc.get("start_date"):
            doc["start_date"] = str(trip.get("start_date"))
        if trip.get("end_date") and not doc.get("end_date"):
            doc["end_date"] = str(trip.get("end_date"))

    # Nếu có route_plan, tự động merge các thông tin định tuyến đã tính toán
    if route_plan:
        if not doc.get("start_point") and route_plan.get("start_lat") is not None and route_plan.get("start_lng") is not None:
            doc["start_point"] = {
                "lat": route_plan["start_lat"],
                "lng": route_plan["start_lng"],
                "name": route_plan.get("start_name", "Điểm xuất phát"),
                "address": route_plan.get("start_address")
            }
        if not doc.get("route_geometry") and route_plan.get("route_geometry"):
            doc["route_geometry"] = route_plan["route_geometry"]
        if not doc.get("polyline") and route_plan.get("polyline"):
            doc["polyline"] = route_plan["polyline"]
        if doc.get("estimated_distance_km") is None and route_plan.get("estimated_distance_km") is not None:
            doc["estimated_distance_km"] = route_plan["estimated_distance_km"]
        if doc.get("estimated_duration_minutes") is None and route_plan.get("estimated_duration_minutes") is not None:
            doc["estimated_duration_minutes"] = route_plan["estimated_duration_minutes"]
        if not doc.get("estimated_duration_text") and route_plan.get("estimated_duration_text"):
            doc["estimated_duration_text"] = route_plan["estimated_duration_text"]
        if not doc.get("destinations") and route_plan.get("destinations") and len(route_plan["destinations"]) > 0:
            doc["destinations"] = route_plan["destinations"]
            doc["total_destinations"] = len(route_plan["destinations"])

    # Tự động trích xuất route_legs
    dests = doc.get("destinations", [])
    st_pt = doc.get("start_point") or {}
    route_legs = []
    for idx, d in enumerate(dests):
        prev_name = st_pt.get("name", "Điểm xuất phát") if idx == 0 else dests[idx - 1].get("name", f"Điểm dừng {idx}")
        route_legs.append({
            "leg_index": idx,
            "from_name": prev_name,
            "to_name": d.get("name", f"Điểm dừng {idx + 1}"),
            "distance_meters": d.get("distance_meters"),
            "duration_seconds": d.get("duration_seconds"),
            "distance_text": d.get("distance_text"),
            "duration_text": d.get("duration_text"),
            "geometry": d.get("leg_geometry", [])
        })
    doc["route_legs"] = route_legs

    return CampaignResponse.model_validate(doc)


@router.get("", response_model=List[CampaignResponse])
async def list_campaigns(current_user: dict = Depends(get_current_user)):
    """Lấy danh sách tất cả các chiến dịch tuyển sinh kèm dữ liệu lộ trình và chuyến đi"""
    db = get_database()
    cursor = db.campaigns.find({
        "is_deleted": {"$ne": True},
        "is_allocation_instance": {"$ne": True},
    }).sort("created_at", -1)
    campaigns = await cursor.to_list(length=100)

    camp_ids = [c["id"] for c in campaigns if "id" in c]

    # 1. Lấy route_plans để gắn đầy đủ lộ trình cho các chiến dịch
    route_plans_cursor = db.route_plans.find({"campaign_id": {"$in": camp_ids}, "is_deleted": {"$ne": True}}).sort("created_at", -1)
    route_plans = await route_plans_cursor.to_list(length=200)
    route_plans_map = {}
    for rp in route_plans:
        cid = rp.get("campaign_id")
        if cid and cid not in route_plans_map:
            route_plans_map[cid] = rp

    # 2. Lấy admission_trips để hiển thị thông tin đoàn công tác đã phân bổ (bảng campaigns không lưu team)
    trips_cursor = db.admission_trips.find({"campaign_id": {"$in": camp_ids}, "is_deleted": {"$ne": True}}).sort("created_at", -1)
    trips = await trips_cursor.to_list(length=200)
    trips_map = {}
    for t in trips:
        cid = t.get("campaign_id")
        if cid and cid not in trips_map:
            trips_map[cid] = t

    return [
        format_campaign_response(
            c,
            route_plan=route_plans_map.get(c.get("id")),
            trip=trips_map.get(c.get("id"))
        )
        for c in campaigns
    ]


@router.get("/{campaign_id}", response_model=CampaignResponse)
async def get_campaign(campaign_id: str, current_user: dict = Depends(get_current_user)):
    """Xem chi tiết một chiến dịch tuyển sinh kèm danh sách địa điểm mục tiêu và lộ trình"""
    db = get_database()
    campaign = await db.campaigns.find_one({"id": campaign_id, "is_deleted": {"$ne": True}})
    if not campaign:
        trip_check = await db.admission_trips.find_one({"id": campaign_id, "is_deleted": {"$ne": True}})
        if trip_check and trip_check.get("campaign_id"):
            campaign_id = trip_check["campaign_id"]
            campaign = await db.campaigns.find_one({"id": campaign_id, "is_deleted": {"$ne": True}})
    if not campaign:
        raise HTTPException(status_code=404, detail="Chiến dịch tuyển sinh không tồn tại")

    route_plan = await db.route_plans.find_one(
        {"campaign_id": campaign_id, "is_deleted": {"$ne": True}},
        sort=[("created_at", -1)]
    )
    trip = await db.admission_trips.find_one(
        {"campaign_id": campaign_id, "is_deleted": {"$ne": True}},
        sort=[("created_at", -1)]
    )
    return format_campaign_response(campaign, route_plan=route_plan, trip=trip)


@router.post("", response_model=CampaignResponse, status_code=status.HTTP_201_CREATED)
async def create_campaign(
    campaign_data: CampaignCreate,
    current_user: dict = Depends(get_current_admin_user)
):
    """
    Tạo mới một chiến dịch tuyển sinh:
    - Lưu thông tin chung của chiến dịch (tên, mô tả, thời gian dự kiến).
    - Thêm danh sách các trường / địa điểm dự kiến tham quan (destinations).
    """
    db = get_database()
    now = datetime.now(timezone.utc)
    camp_id = str(uuid.uuid4())
    camp_dict = campaign_data.model_dump()

    # Tự động snapshot tọa độ & địa chỉ trường nếu destination có school_id
    if camp_dict.get("destinations"):
        for dest in camp_dict["destinations"]:
            if dest.get("school_id"):
                school = await db.schools.find_one({
                    "$or": [{"id": dest["school_id"]}, {"code": dest["school_id"]}],
                    "is_deleted": {"$ne": True}
                })
                if school:
                    if not dest.get("name") or dest.get("name") == "string":
                        dest["name"] = school.get("name", dest.get("name"))
                    if not dest.get("address"):
                        dest["address"] = school.get("address")
                    if not dest.get("lat") and school.get("lat"):
                        dest["lat"] = school.get("lat")
                    if not dest.get("lng") and school.get("lng"):
                        dest["lng"] = school.get("lng")
            if not dest.get("id"):
                dest["id"] = str(uuid.uuid4())

    camp_doc = {
        "id": camp_id,
        **camp_dict,
        "manager_id": current_user.get("id"),
        "deployed_trip_id": None,
        "estimated_distance_km": None,
        "estimated_duration_minutes": None,
        "is_deleted": False,
        "created_at": now,
        "updated_at": now
    }

    # Tự động tính toán lộ trình tối ưu nếu có điểm xuất phát và các điểm đến
    if camp_dict.get("destinations") and camp_dict.get("start_point"):
        st = camp_dict["start_point"]
        if st.get("lat") is not None and st.get("lng") is not None:
            try:
                ordered_dests, total_dist_meters, total_dur_seconds, route_geometry, encoded_polyline, duration_text = (
                    routing_service.plan_dynamic_next_hop_route(st, camp_dict["destinations"])
                )
                camp_doc["destinations"] = ordered_dests
                camp_doc["estimated_distance_km"] = round(total_dist_meters / 1000, 2)
                camp_doc["estimated_duration_minutes"] = int(total_dur_seconds / 60)
                camp_doc["estimated_duration_text"] = duration_text
                camp_doc["route_geometry"] = route_geometry
                camp_doc["polyline"] = encoded_polyline
            except Exception as e:
                logger.warning(f"Error calculating initial route for campaign: {e}")

    await db.campaigns.insert_one(camp_doc)

    try:
        from app.services.log_service import log_system_activity
        dests_count = len(camp_doc.get("destinations", []))
        await log_system_activity(
            action_type="CAMPAIGN_SESSION",
            session_title="Quản lý chiến dịch tuyển sinh",
            sub_action="CREATE_CAMPAIGN",
            sub_label="Tạo chiến dịch",
            description=f"Đã tạo chiến dịch tuyển sinh mới '{camp_doc.get('name')}' qua {dests_count} địa điểm",
            actor_user=current_user,
            details={"campaign_id": camp_id, "destinations_count": dests_count}
        )
    except Exception as log_err:
        pass

    return format_campaign_response(camp_doc)


@router.patch("/{campaign_id}", response_model=CampaignResponse)
async def update_campaign(
    campaign_id: str,
    campaign_data: CampaignUpdate,
    current_user: dict = Depends(get_current_admin_user)
):
    """Cập nhật thông tin chiến dịch và danh sách các địa điểm mục tiêu"""
    db = get_database()
    now = datetime.now(timezone.utc)
    camp = await db.campaigns.find_one({"id": campaign_id, "is_deleted": {"$ne": True}})
    if not camp:
        raise HTTPException(status_code=404, detail="Chiến dịch tuyển sinh không tồn tại")

    update_dict = campaign_data.model_dump(exclude_unset=True)
    if "status" in update_dict and hasattr(update_dict["status"], "value"):
        update_dict["status"] = update_dict["status"].value

    # Tự động snapshot tọa độ & địa chỉ trường nếu destination có school_id
    if update_dict.get("destinations"):
        for dest in update_dict["destinations"]:
            if dest.get("school_id"):
                school = await db.schools.find_one({
                    "$or": [{"id": dest["school_id"]}, {"code": dest["school_id"]}],
                    "is_deleted": {"$ne": True}
                })
                if school:
                    if not dest.get("name") or dest.get("name") == "string":
                        dest["name"] = school.get("name", dest.get("name"))
                    if not dest.get("address"):
                        dest["address"] = school.get("address")
                    if not dest.get("lat") and school.get("lat"):
                        dest["lat"] = school.get("lat")
                    if not dest.get("lng") and school.get("lng"):
                        dest["lng"] = school.get("lng")
            if not dest.get("id"):
                dest["id"] = str(uuid.uuid4())

    update_dict["updated_at"] = now
    await db.campaigns.update_one({"id": campaign_id}, {"$set": update_dict})

    updated_camp = await db.campaigns.find_one({"id": campaign_id})

    # Ghi nhật ký hệ thống: Chỉnh sửa chiến dịch
    try:
        from app.services.log_service import log_system_activity
        await log_system_activity(
            action_type="CAMPAIGN_SESSION",
            session_title="Quản lý chiến dịch tuyển sinh",
            sub_action="UPDATE_CAMPAIGN",
            sub_label="Chỉnh sửa chiến dịch",
            description=f"Đã cập nhật thông tin chiến dịch '{updated_camp.get('name')}'",
            actor_user=current_user,
            details={"campaign_id": campaign_id, "updated_fields": list(update_dict.keys())}
        )
    except Exception as log_err:
        logger.warning(f"Error logging update_campaign: {log_err}")

    return format_campaign_response(updated_camp)


@router.post("/{campaign_id}/optimize-route")
async def preview_optimized_route(
    campaign_id: str,
    start_lat: Optional[float] = Query(None, description="Vĩ độ điểm xuất phát"),
    start_lng: Optional[float] = Query(None, description="Kinh độ điểm xuất phát"),
    start_name: Optional[str] = Query(None, description="Tên điểm xuất phát"),
    start_address: Optional[str] = Query(None, description="Địa chỉ điểm xuất phát"),
    current_user: dict = Depends(get_current_admin_user)
):
    """
    Tính toán và xem trước (Preview) lộ trình tối ưu đường đi:
    1. Sử dụng thuật toán Dynamic Next-Hop Routing để tối ưu hóa thứ tự ghé thăm các trường.
    2. Tự động lưu trữ kết quả tính toán vào collection `route_plans`.
    """
    db = get_database()
    now = datetime.now(timezone.utc)
    camp = await db.campaigns.find_one({"id": campaign_id, "is_deleted": {"$ne": True}})
    if not camp:
        raise HTTPException(status_code=404, detail="Chiến dịch tuyển sinh không tồn tại")

    destinations = camp.get("destinations", [])
    if not destinations:
        raise HTTPException(status_code=400, detail="Chiến dịch chưa có địa điểm nào để tối ưu đường đi.")

    existing_start = camp.get("start_point") or {}
    origin_lat = start_lat if start_lat is not None else destinations[0]["lat"]
    origin_lng = start_lng if start_lng is not None else destinations[0]["lng"]
    origin_name = start_name or existing_start.get("name") or "Điểm xuất phát"
    origin_address = start_address or existing_start.get("address")
    start_point = {
        "lat": origin_lat,
        "lng": origin_lng,
        "name": origin_name,
        "address": origin_address,
        "departure_time": existing_start.get("departure_time") or existing_start.get("start_departure_time"),
        "lunch_break_enabled": existing_start.get("lunch_break_enabled"),
        "lunch_break_start": existing_start.get("lunch_break_start"),
        "lunch_break_end": existing_start.get("lunch_break_end"),
    }

    ordered_dests, total_dist_meters, total_dur_seconds, route_geometry, encoded_polyline, duration_text = (
        routing_service.plan_dynamic_next_hop_route(start_point, destinations)
    )

    # Lưu kết quả tính toán vào collection route_plans
    plan_id = str(uuid.uuid4())
    route_plan_doc = {
        "id": plan_id,
        "campaign_id": campaign_id,
        "trip_id": None,
        "name": f"Kế hoạch định tuyến - {camp.get('name')}",
        "algorithm": "Dynamic Next-Hop Routing",
        "start_lat": origin_lat,
        "start_lng": origin_lng,
        "start_name": origin_name,
        "start_address": origin_address,
        "total_destinations": len(ordered_dests),
        "total_distance_meters": int(total_dist_meters),
        "estimated_distance_km": round(total_dist_meters / 1000, 2),
        "total_duration_seconds": int(total_dur_seconds),
        "estimated_duration_minutes": int(total_dur_seconds / 60),
        "estimated_duration_text": duration_text,
        "destinations": [
            {
                "order": idx + 1,
                "priority": d.get("priority"),
                "preferred_visit_time": d.get("preferred_visit_time") or d.get("preferred_time"),
                "estimated_arrival_time": d.get("estimated_arrival_time"),
                "departure_time": d.get("departure_time"),
                "visit_duration_minutes": d.get("visit_duration_minutes") if d.get("visit_duration_minutes") is not None else 0,
                "school_id": d.get("school_id"),
                "waypoint_id": d.get("waypoint_id") or d.get("id"),
                "name": d.get("name"),
                "lat": d.get("lat"),
                "lng": d.get("lng"),
                "address": d.get("address"),
                "distance_meters": d.get("distance_meters"),
                "duration_seconds": d.get("duration_seconds"),
                "distance_text": d.get("distance_text"),
                "duration_text": d.get("duration_text")
            }
            for idx, d in enumerate(ordered_dests)
        ],
        "polyline": encoded_polyline,
        "route_geometry": route_geometry,
        "status": "draft",
        "is_deleted": False,
        "created_at": now,
        "updated_at": now
    }
    await db.route_plans.insert_one(route_plan_doc)

    # Cập nhật trực tiếp kết quả định tuyến vào collection campaigns
    saved_sp = dict(existing_start) if isinstance(existing_start, dict) else {}
    saved_sp.update({
        "lat": origin_lat,
        "lng": origin_lng,
        "name": origin_name,
        "address": origin_address,
        "departure_time": start_point.get("departure_time"),
        "lunch_break_enabled": start_point.get("lunch_break_enabled"),
        "lunch_break_start": start_point.get("lunch_break_start"),
        "lunch_break_end": start_point.get("lunch_break_end"),
    })
    await db.campaigns.update_one(
        {"id": campaign_id},
        {
            "$set": {
                "start_point": saved_sp,
                "estimated_distance_km": round(total_dist_meters / 1000, 2),
                "estimated_duration_minutes": int(total_dur_seconds / 60),
                "estimated_duration_text": duration_text,
                "destinations": ordered_dests,
                "route_geometry": route_geometry,
                "polyline": encoded_polyline,
                "updated_at": now
            }
        }
    )

    return {
        "plan_id": plan_id,
        "campaign_id": campaign_id,
        "campaign_name": camp.get("name"),
        "routing_algorithm": "Dynamic Next-Hop Routing",
        "start_point": {"lat": origin_lat, "lng": origin_lng, "name": origin_name},
        "total_destinations": len(ordered_dests),
        "estimated_distance_km": round(total_dist_meters / 1000, 2),
        "estimated_duration_minutes": int(total_dur_seconds / 60),
        "estimated_duration_text": duration_text,
        "optimized_order": [d["name"] for d in ordered_dests],
        "destinations": ordered_dests,
        "polyline": encoded_polyline,
        "route_geometry": route_geometry
    }


@router.post("/{campaign_id}/allocate")
async def allocate_campaign(
    campaign_id: str,
    payload: CampaignAllocationRequest,
    current_user: dict = Depends(get_current_admin_user)
):
    """
    Phân bổ đoàn công tác và thời gian thực hiện cho chiến dịch:
    - Lưu thông tin ngày bắt đầu, ngày kết thúc và đoàn công tác vào campaigns.
    - Lưu / khởi tạo chuyến đi thực tế vào bảng admission_trips (addsiment_trip)
      kèm đầy đủ ngày tháng, đoàn công tác, lộ trình các trường, và campaign_waypoints.
    """
    db = get_database()
    now = datetime.now(timezone.utc)
    camp = await db.campaigns.find_one({"id": campaign_id, "is_deleted": {"$ne": True}})
    existing_trip = None
    if not camp:
        trip_doc = await db.admission_trips.find_one({"id": campaign_id, "is_deleted": {"$ne": True}})
        if trip_doc and trip_doc.get("campaign_id"):
            existing_trip = trip_doc
            campaign_id = trip_doc["campaign_id"]
            camp = await db.campaigns.find_one({"id": campaign_id, "is_deleted": {"$ne": True}})
    if not camp:
        raise HTTPException(status_code=404, detail="Chiến dịch tuyển sinh không tồn tại")

    if payload.trip_id and not existing_trip:
        existing_trip = await db.admission_trips.find_one({"id": payload.trip_id, "is_deleted": {"$ne": True}})

    destinations = payload.destinations if payload.destinations is not None else camp.get("destinations", [])
    camp_sp = camp.get("start_point") or {}
    start_point = dict(payload.start_point) if payload.start_point is not None else (dict(camp_sp) if camp_sp else None)
    if start_point is not None and camp_sp:
        for tk in ("departure_time", "start_departure_time", "lunch_break_enabled", "lunch_break_start", "lunch_break_end"):
            if start_point.get(tk) is None and camp_sp.get(tk) is not None:
                start_point[tk] = camp_sp.get(tk)
    origin_lat = start_point.get("lat") if start_point else (destinations[0]["lat"] if destinations else None)
    origin_lng = start_point.get("lng") if start_point else (destinations[0]["lng"] if destinations else None)

    route_geom = camp.get("route_geometry")
    poly = camp.get("polyline")
    dist_km = camp.get("estimated_distance_km")
    dur_min = camp.get("estimated_duration_minutes")

    # Luôn tối ưu lại thứ tự và tính tọa độ từng chặng khi phân bổ
    if destinations and origin_lat is not None and origin_lng is not None:
        try:
            st_pt = {
                "lat": origin_lat,
                "lng": origin_lng,
                "name": start_point.get("name") if start_point else "Điểm xuất phát",
                "departure_time": start_point.get("departure_time") or start_point.get("start_departure_time") if start_point else None,
                "lunch_break_enabled": start_point.get("lunch_break_enabled") if start_point else None,
                "lunch_break_start": start_point.get("lunch_break_start") if start_point else None,
                "lunch_break_end": start_point.get("lunch_break_end") if start_point else None,
            }
            ordered_dests, total_dist_meters, total_dur_seconds, route_geom, poly, duration_text = (
                routing_service.plan_dynamic_next_hop_route(st_pt, destinations)
            )
            destinations = ordered_dests
            dist_km = round(total_dist_meters / 1000, 2)
            dur_min = int(total_dur_seconds / 60)
        except Exception as e:
            logger.warning(f"Error optimizing route in allocate: {e}")

    team_data = payload.team.model_dump() if payload.team else {}
    start_date = payload.start_date
    end_date = payload.end_date
    custom_trip_name = payload.trip_name.strip() if payload.trip_name and payload.trip_name.strip() else None
    target_campaign_id = campaign_id
    is_cloned_campaign = False

    # 1. Cập nhật chuyến đi hiện tại (nếu đang chỉnh sửa) HOẶC tạo chuyến đi MỚI (nếu phân bổ mới)
    if existing_trip:
        if existing_trip.get("status") == "completed":
            raise HTTPException(
                status_code=400,
                detail="Chuyến đi này đã hoàn thành nên không thể chỉnh sửa phân bổ."
            )
        trip_id = existing_trip["id"]
        trip_code = existing_trip.get("trip_code") or f"TRIP-{campaign_id[:6].upper()}-01"
        resolved_trip_name = custom_trip_name or existing_trip.get("name") or f"Chuyến đi: {camp.get('name')}"
        await db.admission_trips.update_one(
            {"id": trip_id},
            {"$set": {
                "name": resolved_trip_name,
                "start_date": start_date,
                "end_date": end_date,
                "team": team_data,
                "current_lat": origin_lat,
                "current_lng": origin_lng,
                "destinations": destinations,
                "start_point": start_point,
                "route_geometry": route_geom,
                "polyline": poly,
                "estimated_distance_km": dist_km,
                "estimated_duration_minutes": dur_min,
                "updated_at": now
            }}
        )
        # Đồng bộ đầy đủ campaign_waypoints (cập nhật thứ tự/thông tin, thêm điểm mới, xóa mềm điểm đã bỏ)
        existing_cws = await db.campaign_waypoints.find(
            {"trip_id": trip_id, "is_deleted": {"$ne": True}}
        ).to_list(length=500)
        if existing_cws:
            matched_cw_ids = set()
            for idx, d in enumerate(destinations, 1):
                d_id = d.get("id")
                d_sid = d.get("school_id")
                match_cw = next(
                    (
                        w for w in existing_cws
                        if w.get("id") not in matched_cw_ids
                        and ((d_id and w.get("id") == d_id) or (d_sid and w.get("school_id") == d_sid))
                    ),
                    None
                )
                if match_cw:
                    matched_cw_ids.add(match_cw["id"])
                    await db.campaign_waypoints.update_one(
                        {"id": match_cw["id"]},
                        {"$set": {
                            "name": d.get("name") or match_cw.get("name"),
                            "address": d.get("address") if d.get("address") is not None else match_cw.get("address"),
                            "lat": d.get("lat") if d.get("lat") is not None else match_cw.get("lat"),
                            "lng": d.get("lng") if d.get("lng") is not None else match_cw.get("lng"),
                            "visit_order": idx,
                            "assigned_staff": d.get("assigned_staff") or [],
                            "notes": d.get("notes") or match_cw.get("notes") or "",
                            "preferred_visit_time": d.get("preferred_visit_time") or d.get("preferred_time") or match_cw.get("preferred_visit_time"),
                            "estimated_arrival_time": d.get("estimated_arrival_time") or match_cw.get("estimated_arrival_time"),
                            "departure_time": d.get("departure_time") or match_cw.get("departure_time"),
                            "visit_duration_minutes": d.get("visit_duration_minutes") if d.get("visit_duration_minutes") is not None else (match_cw.get("visit_duration_minutes") if match_cw.get("visit_duration_minutes") is not None else 0),
                            "updated_at": now
                        }}
                    )
                else:
                    new_cw_id = str(uuid.uuid4())
                    await db.campaign_waypoints.insert_one({
                        "id": new_cw_id,
                        "campaign_id": existing_trip.get("campaign_id") or campaign_id,
                        "trip_id": trip_id,
                        "school_id": d_sid,
                        "waypoint_id": d.get("waypoint_id") or d_id,
                        "name": d.get("name") or "Điểm trường",
                        "address": d.get("address") or "",
                        "lat": d.get("lat"),
                        "lng": d.get("lng"),
                        "type": d.get("type") or WaypointType.SCHOOL.value,
                        "visit_order": idx,
                        "priority": d.get("priority"),
                        "preferred_visit_time": d.get("preferred_visit_time") or d.get("preferred_time"),
                        "estimated_arrival_time": d.get("estimated_arrival_time"),
                        "departure_time": d.get("departure_time"),
                        "visit_duration_minutes": d.get("visit_duration_minutes") if d.get("visit_duration_minutes") is not None else 0,
                        "assigned_staff": d.get("assigned_staff") or [],
                        "is_visited": False,
                        "visited_at": None,
                        "notes": d.get("notes") or "",
                        "visit_logs": [],
                        "tickets": [],
                        "is_deleted": False,
                        "created_at": now,
                        "updated_at": now,
                    })
            removed_cw_ids = [
                w["id"] for w in existing_cws
                if w.get("id") not in matched_cw_ids and not w.get("is_visited")
                and str(w.get("type", "SCHOOL")).upper() == "SCHOOL"
            ]
            if removed_cw_ids:
                await db.campaign_waypoints.update_many(
                    {"id": {"$in": removed_cw_ids}},
                    {"$set": {"is_deleted": True, "deleted_at": now, "updated_at": now}}
                )
    else:
        # Cách 1: Nếu chiến dịch gốc đã có chuyến đi completed trước đó -> tách ra một campaign_id riêng (ẩn khỏi danh sách Chiến dịch gốc)
        # để Báo cáo và Phiếu khảo sát của chuyến mới hoàn toàn độc lập với chuyến cũ đã kết thúc.
        has_completed_trip = await db.admission_trips.find_one({
            "campaign_id": campaign_id,
            "status": "completed",
            "is_deleted": {"$ne": True}
        })
        if has_completed_trip or camp.get("status") == "completed":
            target_campaign_id = str(uuid.uuid4())
            is_cloned_campaign = True

        trip_id = str(uuid.uuid4())
        trip_count = await db.admission_trips.count_documents({"campaign_id": target_campaign_id})
        trip_code = f"TRIP-{target_campaign_id[:6].upper()}-{trip_count + 1:02d}"
        resolved_trip_name = custom_trip_name or f"Chuyến đi: {camp.get('name')}"

        trip_doc = {
            "id": trip_id,
            "campaign_id": target_campaign_id,
            "name": resolved_trip_name,
            "trip_code": trip_code,
            "status": "assigned",
            "start_date": start_date,
            "end_date": end_date,
            "team": team_data,
            "current_lat": origin_lat,
            "current_lng": origin_lng,
            "destinations": destinations,
            "start_point": start_point,
            "route_geometry": route_geom,
            "polyline": poly,
            "estimated_distance_km": dist_km,
            "estimated_duration_minutes": dur_min,
            "is_deleted": False,
            "created_at": now,
            "updated_at": now
        }
        await db.admission_trips.insert_one(trip_doc)

    # 2. Cập nhật Campaign (hoặc tạo bản ghi chiến dịch tách biệt cho đợt mới nếu chiến dịch gốc đã có chuyến completed)
    clean_campaign_dests = []
    for d in destinations:
        d_copy = dict(d)
        d_copy.pop("assigned_staff", None)
        clean_campaign_dests.append(d_copy)

    clean_sp = None
    if start_point:
        clean_sp = dict(start_point)
        clean_sp.pop("assigned_staff", None)

    if is_cloned_campaign:
        cloned_camp_doc = {
            "id": target_campaign_id,
            "parent_campaign_id": campaign_id,
            "is_allocation_instance": True,
            "name": custom_trip_name or camp.get("name"),
            "description": camp.get("description"),
            "notes": camp.get("notes"),
            "status": "assigned",
            "deployed_trip_id": trip_id,
            "destinations": clean_campaign_dests,
            "start_point": clean_sp,
            "route_geometry": route_geom,
            "polyline": poly,
            "estimated_distance_km": dist_km,
            "estimated_duration_minutes": dur_min,
            "survey_config": camp.get("survey_config"),
            "tickets": [],
            "manager_id": current_user.get("id") or camp.get("manager_id"),
            "is_deleted": False,
            "created_at": now,
            "updated_at": now,
        }
        await db.campaigns.insert_one(cloned_camp_doc)
    else:
        camp_update = {
            "status": "assigned",
            "deployed_trip_id": trip_id,
            "updated_at": now
        }
        if dist_km is not None:
            camp_update["estimated_distance_km"] = dist_km
        if dur_min is not None:
            camp_update["estimated_duration_minutes"] = dur_min

        camp_update["destinations"] = clean_campaign_dests

        if clean_sp:
            camp_update["start_point"] = clean_sp

        if route_geom:
            camp_update["route_geometry"] = route_geom
        if poly:
            camp_update["polyline"] = poly

        await db.campaigns.update_one(
            {"id": target_campaign_id},
            {
                "$set": camp_update,
                "$unset": {"team": "", "start_date": "", "end_date": ""}
            }
        )

    updated_camp = await db.campaigns.find_one({"id": target_campaign_id})
    saved_trip = await db.admission_trips.find_one({"id": trip_id})
    return {
        "success": True,
        "message": "Đã phân bổ nhân sự và lưu chuyến đi vào admission_trips thành công!",
        "campaign": format_campaign_response(updated_camp, trip=saved_trip),
        "campaign_id": target_campaign_id,
        "trip_id": trip_id,
        "trip_code": trip_code
    }


@router.delete("/{campaign_id}/allocate")
async def unallocate_campaign(
    campaign_id: str,
    current_user: dict = Depends(get_current_admin_user)
):
    """
    Hủy phân bổ chiến dịch (hỗ trợ truyền campaign_id hoặc trip_id):
    - Nếu truyền trip_id: xóa mềm đúng chuyến đi đó; nếu không còn chuyến đi nào khác thì đưa campaign về planning.
    - Nếu truyền campaign_id: xóa mềm toàn bộ chuyến đi của campaign và đưa campaign về planning.
    """
    db = get_database()
    now = datetime.now(timezone.utc)

    trip_doc = await db.admission_trips.find_one({"id": campaign_id, "is_deleted": {"$ne": True}})
    if trip_doc:
        target_trip_id = trip_doc["id"]
        resolved_campaign_id = trip_doc.get("campaign_id")
        await db.admission_trips.update_one(
            {"id": target_trip_id},
            {"$set": {"is_deleted": True, "deleted_at": now, "updated_at": now}}
        )
        await db.campaign_waypoints.update_many(
            {"trip_id": target_trip_id, "is_deleted": {"$ne": True}},
            {"$set": {"is_deleted": True, "deleted_at": now, "updated_at": now}}
        )
        if resolved_campaign_id:
            remaining_trip = await db.admission_trips.find_one(
                {"campaign_id": resolved_campaign_id, "is_deleted": {"$ne": True}},
                sort=[("created_at", -1)]
            )
            if not remaining_trip:
                parent_camp_doc = await db.campaigns.find_one({"id": resolved_campaign_id}, {"is_allocation_instance": 1})
                if parent_camp_doc and parent_camp_doc.get("is_allocation_instance"):
                    # Bản ghi chiến dịch tách riêng (clone từ lộ trình đã completed) -> xóa mềm luôn để không sót rác planning
                    await db.campaigns.update_one(
                        {"id": resolved_campaign_id},
                        {"$set": {"is_deleted": True, "deleted_at": now, "updated_at": now}}
                    )
                else:
                    await db.campaigns.update_one(
                        {"id": resolved_campaign_id},
                        {
                            "$set": {
                                "start_date": None,
                                "end_date": None,
                                "status": "planning",
                                "deployed_trip_id": None,
                                "updated_at": now
                            },
                            "$unset": {"team": ""}
                        }
                    )
            else:
                await db.campaigns.update_one(
                    {"id": resolved_campaign_id, "deployed_trip_id": target_trip_id},
                    {"$set": {"deployed_trip_id": remaining_trip["id"], "updated_at": now}}
                )
        return {"success": True, "message": "Đã hủy phân bổ chuyến đi thành công"}

    camp = await db.campaigns.find_one({"id": campaign_id, "is_deleted": {"$ne": True}})
    if not camp:
        raise HTTPException(status_code=404, detail="Chiến dịch tuyển sinh không tồn tại")

    if camp.get("is_allocation_instance"):
        await db.campaigns.update_one(
            {"id": campaign_id},
            {"$set": {"is_deleted": True, "deleted_at": now, "updated_at": now}}
        )
    else:
        await db.campaigns.update_one(
            {"id": campaign_id},
            {
                "$set": {
                    "start_date": None,
                    "end_date": None,
                    "status": "planning",
                    "deployed_trip_id": None,
                    "updated_at": now
                },
                "$unset": {"team": ""}
            }
        )

    trips_to_del = await db.admission_trips.find(
        {"campaign_id": campaign_id, "is_deleted": {"$ne": True}},
        {"id": 1}
    ).to_list(length=500)
    trip_ids_to_del = [t["id"] for t in trips_to_del if t.get("id")]

    await db.admission_trips.update_many(
        {"campaign_id": campaign_id, "is_deleted": {"$ne": True}},
        {"$set": {"is_deleted": True, "deleted_at": now, "updated_at": now}}
    )
    if trip_ids_to_del:
        await db.campaign_waypoints.update_many(
            {"trip_id": {"$in": trip_ids_to_del}, "is_deleted": {"$ne": True}},
            {"$set": {"is_deleted": True, "deleted_at": now, "updated_at": now}}
        )

    return {"success": True, "message": "Đã hủy phân bổ chiến dịch thành công"}


@router.post("/{campaign_id}/deploy", response_model=CampaignDeployResponse)
async def deploy_campaign_route(
    campaign_id: str,
    start_lat: Optional[float] = Query(None, description="Vĩ độ điểm xuất phát"),
    start_lng: Optional[float] = Query(None, description="Kinh độ điểm xuất phát"),
    current_user: dict = Depends(get_current_user)
):
    """
    Triển khai chiến dịch:
    1. Tự động tính toán đường đi bằng thuật toán Dynamic Next-Hop Routing qua các trường mục tiêu.
    2. Lưu kết quả định tuyến vào collection `route_plans`.
    3. Khởi tạo Chuyến đi thực tế (admission_trips) và các điểm dừng trong `campaign_waypoints`.
    4. Cập nhật trạng thái chiến dịch thành 'deployed'.
    """
    db = get_database()
    now = datetime.now(timezone.utc)
    camp = await db.campaigns.find_one({"id": campaign_id, "is_deleted": {"$ne": True}})
    if not camp:
        raise HTTPException(status_code=404, detail="Chiến dịch tuyển sinh không tồn tại")

    destinations = camp.get("destinations", [])
    if not destinations:
        raise HTTPException(status_code=400, detail="Chiến dịch chưa có địa điểm nào để triển khai lộ trình.")

    # Điểm xuất phát
    camp_sp = camp.get("start_point") or {}
    origin_lat = start_lat if start_lat is not None else camp_sp.get("lat", destinations[0]["lat"])
    origin_lng = start_lng if start_lng is not None else camp_sp.get("lng", destinations[0]["lng"])
    start_point = {
        "lat": origin_lat,
        "lng": origin_lng,
        "name": camp_sp.get("name") or "Điểm xuất phát",
        "departure_time": camp_sp.get("departure_time") or camp_sp.get("start_departure_time"),
        "lunch_break_enabled": camp_sp.get("lunch_break_enabled"),
        "lunch_break_start": camp_sp.get("lunch_break_start"),
        "lunch_break_end": camp_sp.get("lunch_break_end"),
    }

    # 1. Thuật toán Dynamic Next-Hop Routing đường bộ
    ordered_dests, total_dist_meters, total_dur_seconds, route_geometry, encoded_polyline, duration_text = (
        routing_service.plan_dynamic_next_hop_route(start_point, destinations)
    )
    dist_km = round(total_dist_meters / 1000, 2)
    dur_min = int(total_dur_seconds / 60)

    # 2. Tạo chuyến đi thực tế (admission_trips)
    trip_id = str(uuid.uuid4())
    trip_count = await db.admission_trips.count_documents({"campaign_id": campaign_id})
    trip_code = f"TRIP-{campaign_id[:6].upper()}-{trip_count + 1:02d}"
    trip_doc = {
        "id": trip_id,
        "campaign_id": campaign_id,
        "trip_code": trip_code,
        "name": f"Lộ trình: {camp.get('name')}",
        "status": "active",
        "start_date": camp.get("start_date"),
        "end_date": camp.get("end_date"),
        "team": camp.get("team") or {},
        "start_point": start_point,
        "destinations": ordered_dests,
        "estimated_distance_km": dist_km,
        "estimated_duration_minutes": dur_min,
        "current_lat": origin_lat,
        "current_lng": origin_lng,
        "polyline": encoded_polyline,
        "route_geometry": route_geometry,
        "is_deleted": False,
        "created_at": now,
        "updated_at": now
    }
    await db.admission_trips.insert_one(trip_doc)

    # 3. Tạo các điểm dừng trong collection `campaign_waypoints` theo thứ tự tối ưu
    campaign_waypoints_docs = []
    for i, dest in enumerate(ordered_dests, 1):
        cw_id = str(uuid.uuid4())
        cw_doc = {
            "id": cw_id,
            "campaign_id": campaign_id,
            "trip_id": trip_id,
            "school_id": dest.get("school_id"),
            "waypoint_id": dest.get("waypoint_id") or dest.get("id"),
            "name": dest.get("name"),
            "address": dest.get("address"),
            "lat": dest.get("lat"),
            "lng": dest.get("lng"),
            "type": WaypointType.SCHOOL.value,
            "visit_order": i,
            "priority": dest.get("priority"),
            "preferred_visit_time": dest.get("preferred_visit_time") or dest.get("preferred_time"),
            "estimated_arrival_time": dest.get("estimated_arrival_time"),
            "departure_time": dest.get("departure_time"),
            "visit_duration_minutes": dest.get("visit_duration_minutes") if dest.get("visit_duration_minutes") is not None else 0,
            "is_visited": False,
            "visited_at": None,
            "notes": dest.get("notes"),
            "visit_logs": [],
            "tickets": [],
            "is_deleted": False,
            "created_at": now,
            "updated_at": now
        }
        campaign_waypoints_docs.append(cw_doc)

    if campaign_waypoints_docs:
        await db.campaign_waypoints.insert_many(campaign_waypoints_docs)

    # 4. Lưu kết quả định tuyến chính thức vào collection `route_plans`
    plan_id = str(uuid.uuid4())
    route_plan_doc = {
        "id": plan_id,
        "campaign_id": campaign_id,
        "trip_id": trip_id,
        "name": f"Lộ trình triển khai - {camp.get('name')}",
        "algorithm": "Dynamic Next-Hop Routing",
        "start_lat": origin_lat,
        "start_lng": origin_lng,
        "start_name": "Điểm xuất phát",
        "total_destinations": len(ordered_dests),
        "total_distance_meters": int(total_dist_meters),
        "estimated_distance_km": dist_km,
        "total_duration_seconds": int(total_dur_seconds),
        "estimated_duration_minutes": dur_min,
        "destinations": [
            {
                "order": idx + 1,
                "priority": d.get("priority"),
                "preferred_visit_time": d.get("preferred_visit_time") or d.get("preferred_time"),
                "estimated_arrival_time": d.get("estimated_arrival_time"),
                "departure_time": d.get("departure_time"),
                "visit_duration_minutes": d.get("visit_duration_minutes") if d.get("visit_duration_minutes") is not None else 0,
                "school_id": d.get("school_id"),
                "waypoint_id": d.get("waypoint_id") or d.get("id"),
                "name": d.get("name"),
                "lat": d.get("lat"),
                "lng": d.get("lng"),
                "address": d.get("address")
            }
            for idx, d in enumerate(ordered_dests)
        ],
        "polyline": encoded_polyline,
        "status": "applied",
        "is_deleted": False,
        "created_at": now,
        "updated_at": now
    }
    await db.route_plans.insert_one(route_plan_doc)

    # 5. Cập nhật Campaign
    await db.campaigns.update_one(
        {"id": campaign_id},
        {"$set": {
            "status": CampaignStatus.DEPLOYED.value,
            "deployed_trip_id": trip_id,
            "estimated_distance_km": dist_km,
            "estimated_duration_minutes": dur_min,
            "updated_at": now
        }}
    )

    updated_camp = await db.campaigns.find_one({"id": campaign_id})
    trip_doc.pop("_id", None)
    for w in campaign_waypoints_docs:
        w.pop("_id", None)
    trip_doc["waypoints"] = campaign_waypoints_docs
    trip_doc["total_waypoints"] = len(campaign_waypoints_docs)

    try:
        from app.services.log_service import log_system_activity
        await log_system_activity(
            action_type="CAMPAIGN_SESSION",
            session_title="Quản lý chiến dịch tuyển sinh",
            sub_action="DEPLOY_CAMPAIGN",
            sub_label="Triển khai chuyến đi",
            description=f"Đã triển khai chiến dịch '{updated_camp.get('name')}' thành chuyến đi thực địa '{trip_doc.get('name')}' ({len(campaign_waypoints_docs)} điểm dừng)",
            actor_user=current_user,
            details={"campaign_id": campaign_id, "trip_id": trip_id, "trip_name": trip_doc.get("name")}
        )
    except Exception as log_err:
        pass

    return CampaignDeployResponse(
        campaign=format_campaign_response(updated_camp),
        trip=trip_doc,
        total_destinations=len(ordered_dests),
        optimized_order=[d["name"] for d in ordered_dests],
        estimated_distance_km=dist_km,
        message=f"Đã triển khai chiến dịch thành công thành Chuyến đi '{trip_doc['name']}' với lộ trình tối ưu qua {len(ordered_dests)} trường."
    )


@router.delete("/{campaign_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_campaign(
    campaign_id: str,
    current_user: dict = Depends(get_current_admin_user)
):
    """
    Xóa mềm chiến dịch và các chuyến đi, điểm dừng, kế hoạch lộ trình trực thuộc.
    """
    db = get_database()
    now = datetime.now(timezone.utc)
    camp = await db.campaigns.find_one({"id": campaign_id, "is_deleted": {"$ne": True}})
    if not camp:
        raise HTTPException(status_code=404, detail="Chiến dịch tuyển sinh không tồn tại")

    await db.campaigns.update_one(
        {"id": campaign_id},
        {"$set": {"is_deleted": True, "deleted_at": now, "updated_at": now}}
    )
    # Xóa mềm các chuyến đi thuộc chiến dịch
    await db.admission_trips.update_many(
        {"campaign_id": campaign_id, "is_deleted": {"$ne": True}},
        {"$set": {"is_deleted": True, "deleted_at": now, "updated_at": now}}
    )
    # Xóa mềm các campaign_waypoints thuộc chiến dịch
    await db.campaign_waypoints.update_many(
        {"campaign_id": campaign_id, "is_deleted": {"$ne": True}},
        {"$set": {"is_deleted": True, "deleted_at": now, "updated_at": now}}
    )
    # Xóa mềm các route_plans thuộc chiến dịch
    await db.route_plans.update_many(
        {"campaign_id": campaign_id, "is_deleted": {"$ne": True}},
        {"$set": {"is_deleted": True, "deleted_at": now, "updated_at": now}}
    )

    try:
        from app.services.log_service import log_system_activity
        await log_system_activity(
            action_type="CAMPAIGN_SESSION",
            session_title="Quản lý chiến dịch tuyển sinh",
            sub_action="DELETE_CAMPAIGN",
            sub_label="Xóa chiến dịch",
            description=f"Đã xóa chiến dịch tuyển sinh '{camp.get('name')}'",
            actor_user=current_user,
            details={"campaign_id": campaign_id, "name": camp.get("name")}
        )
    except Exception as log_err:
        pass


@router.post("/{campaign_id}/complete")
async def complete_campaign(
    campaign_id: str,
    current_user: dict = Depends(get_current_admin_user)
):
    """
    Đánh dấu chiến dịch hoàn thành, đồng thời cập nhật chuyến đi liên quan thành completed
    và sinh báo cáo tổng kết.
    """
    db = get_database()
    now = datetime.now(timezone.utc)
    camp = await db.campaigns.find_one({"id": campaign_id, "is_deleted": {"$ne": True}})
    if not camp:
        raise HTTPException(status_code=404, detail="Chiến dịch tuyển sinh không tồn tại")

    await db.campaigns.update_one(
        {"id": campaign_id},
        {"$set": {"status": CampaignStatus.COMPLETED.value, "updated_at": now}}
    )

    trip_id = camp.get("deployed_trip_id")
    if not trip_id:
        active_trip = await db.admission_trips.find_one({"campaign_id": campaign_id, "is_deleted": {"$ne": True}})
        if active_trip:
            trip_id = active_trip["id"]

    report_id = None
    if trip_id:
        from app.schemas import TripStatus
        await db.admission_trips.update_one(
            {"id": trip_id},
            {"$set": {"status": TripStatus.COMPLETED.value, "updated_at": now}}
        )
        try:
            from app.services import report_service
            report = await report_service.generate_trip_report(trip_id)
            report_id = report["id"]
        except Exception as e:
            logger.warning(f"Could not auto-generate report on campaign complete: {e}")

    return {
        "success": True,
        "campaign_id": campaign_id,
        "status": "completed",
        "trip_id": trip_id,
        "report_id": report_id
    }


@router.get("/{campaign_id}/reports")
async def get_campaign_reports(
    campaign_id: str,
    current_user: dict = Depends(get_current_user)
):
    """Lấy danh sách các báo cáo thuộc chiến dịch"""
    db = get_database()
    cursor = db.trip_reports.find({"campaign_id": campaign_id, "is_deleted": {"$ne": True}}).sort("created_at", -1)
    reports = await cursor.to_list(length=100)
    
    # Nếu chưa có báo cáo gắn campaign_id, tìm qua deployed_trip_id
    if not reports:
        camp = await db.campaigns.find_one({"id": campaign_id})
        if camp and camp.get("deployed_trip_id"):
            cursor = db.trip_reports.find({"trip_id": camp["deployed_trip_id"], "is_deleted": {"$ne": True}}).sort("created_at", -1)
            reports = await cursor.to_list(length=100)

    for r in reports:
        r.pop("_id", None)
    return reports


@router.post("/{campaign_id}/reports")
async def generate_campaign_report(
    campaign_id: str,
    current_user: dict = Depends(get_current_user)
):
    """Tạo báo cáo tổng kết cho chiến dịch"""
    db = get_database()
    camp = await db.campaigns.find_one({"id": campaign_id, "is_deleted": {"$ne": True}})
    if not camp:
        raise HTTPException(status_code=404, detail="Chiến dịch không tồn tại")

    trip_id = camp.get("deployed_trip_id")
    if not trip_id:
        active_trip = await db.admission_trips.find_one({"campaign_id": campaign_id, "is_deleted": {"$ne": True}})
        if active_trip:
            trip_id = active_trip["id"]

    if not trip_id:
        raise HTTPException(status_code=400, detail="Chiến dịch chưa được triển khai thành chuyến đi thực địa để tạo báo cáo")

    from app.services import report_service
    report = await report_service.generate_trip_report(trip_id)
    if isinstance(report, dict):
        report.pop("_id", None)
    return report


@router.get("/{campaign_id}/summary-report")
async def get_campaign_summary_report(
    campaign_id: str,
    current_user: dict = Depends(get_current_user)
):
    """Lấy báo cáo tổng kết toàn chiến dịch tổng hợp tự động qua tất cả các đợt (Real-time)"""
    from app.services import report_service
    summary = await report_service.get_campaign_summary_report(campaign_id)
    return summary
