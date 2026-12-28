"""
Trip API Endpoints - Quản lý chuyến đi tuyển sinh (MongoDB IRS)
"""

import logging
from typing import List, Optional
from datetime import datetime, timezone
from urllib.parse import quote
from pydantic import BaseModel
from fastapi import APIRouter, Depends, HTTPException, Query, status, BackgroundTasks, Response

logger = logging.getLogger(__name__)

from app.schemas import (
    TripCreate, TripUpdate, TripResponse, TripListResponse,
    WaypointCreate, WaypointUpdate, WaypointResponse,
    CheckInRequest, CheckInResponse,
    NextHopRequest, NextHopResponse,
    ReportResponse, ReportListResponse, ReportCreate,
    TripStatus, CampaignStatus
)
from app.services.trip_service import trip_service
from app.services.routing_service import routing_service
from app.services.maps_service import parse_google_maps_link, GoogleMapsParseError
from app.services.auth_service import get_current_user, get_current_user_optional, get_current_admin_user
from app.services.places_service import places_service
from app.services import report_service
from app.core.cache import api_response_cache

router = APIRouter(prefix="/trips", tags=["Trips"])


class PlacesAlongRouteRequest(BaseModel):
    route_geometry: List[List[float]] = []
    query: str = "đồ ăn"
    max_distance_meters: float = 250.0
    limit: int = 15
    trip_id: Optional[str] = None


@router.post("/search-places-along-route")
async def search_places_along_route(
    request: PlacesAlongRouteRequest,
    current_user: dict = Depends(get_current_user)
):
    try:
        route_geom = request.route_geometry
        if (not route_geom or len(route_geom) < 2) and request.trip_id:
            trip = await trip_service.get_trip(request.trip_id)
            if trip and trip.get("route_geometry"):
                route_geom = trip["route_geometry"]

        if not route_geom or len(route_geom) < 2:
            return {
                "success": False,
                "total": 0,
                "places": [],
                "message": "Cần cung cấp dữ liệu hình học tuyến đường (route_geometry) để tìm quán ăn dọc đường."
            }

        places = await places_service.search_places_along_route(
            route_geometry=route_geom,
            query=request.query,
            max_distance_from_route_meters=request.max_distance_meters,
            limit=request.limit
        )

        return {
            "success": True,
            "total": len(places),
            "places": places
        }
    except Exception as e:
        logger.error(f"Error in search_places_along_route: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Lỗi khi tìm kiếm quán ăn dọc lộ trình: {str(e)}"
        )


@router.get("/search-nearby-places")
async def search_nearby_places(
    lat: float = Query(..., description="Vĩ độ vị trí hiện tại"),
    lng: float = Query(..., description="Kinh độ vị trí hiện tại"),
    query: str = Query("quán ăn nhà hàng khách sạn", description="Từ khóa tìm kiếm"),
    radius: int = Query(5000, description="Bán kính tìm kiếm (mét)", ge=100, le=50000),
    current_user: dict = Depends(get_current_user)
):
    try:
        places = await places_service.search_nearby_places(lat, lng, query, radius)
        return {
            "success": True,
            "total": len(places),
            "places": places
        }
    except Exception as e:
        logger.error(f"Error in search_nearby_places endpoint: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Lỗi khi tìm kiếm: {str(e)}"
        )


@router.post("", response_model=TripResponse, status_code=status.HTTP_201_CREATED)
async def create_trip(
    trip_data: TripCreate,
    current_user: dict = Depends(get_current_user)
):
    trip = await trip_service.create_trip(trip_data)
    return trip


@router.get("", response_model=List[TripListResponse])
async def get_trips(
    status: Optional[str] = None,
    current_user: dict = Depends(get_current_user)
):
    trips = await trip_service.get_trips(status)
    return [TripListResponse(**t) for t in trips]


@router.get("/{trip_id}", response_model=TripResponse)
async def get_trip(
    trip_id: str,
    current_user: dict = Depends(get_current_user)
):
    trip = await trip_service.get_trip(trip_id)
    if not trip:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy chuyến đi"
        )
    return trip


@router.patch("/{trip_id}", response_model=TripResponse)
async def update_trip(
    trip_id: str,
    trip_data: TripUpdate,
    current_user: dict = Depends(get_current_user)
):
    await _ensure_trip_not_completed(trip_id)
    trip = await trip_service.update_trip(trip_id, trip_data, actor_user=current_user)
    if not trip:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy chuyến đi"
        )
    return trip


@router.delete("/{trip_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_trip(
    trip_id: str,
    current_user: dict = Depends(get_current_admin_user)
):
    success = await trip_service.delete_trip(trip_id)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy chuyến đi"
        )


# === Guard Helper: Khóa sổ Read-Only cho chuyến đi đã hoàn thành ===

async def _ensure_trip_not_completed(trip_id: str) -> None:
    from app.core.database import get_database
    db = get_database()
    trip_doc = await db.admission_trips.find_one(
        {"id": trip_id, "is_deleted": {"$ne": True}},
        {"status": 1}
    )
    if trip_doc and str(trip_doc.get("status") or "").lower() == "completed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Chuyến đi đã hoàn thành và chốt sổ (chế độ chỉ xem), không thể chỉnh sửa hoặc thao tác thêm."
        )


async def _ensure_waypoint_belongs_to_trip(trip_id: str, waypoint_id: str):
    from app.core.database import get_database
    db = get_database()
    wp = await db.campaign_waypoints.find_one({"id": waypoint_id, "is_deleted": {"$ne": True}}, {"trip_id": 1, "is_visited": 1})
    if not wp:
        wp = await db.waypoints.find_one({"id": waypoint_id, "is_deleted": {"$ne": True}}, {"trip_id": 1, "is_visited": 1})
    if wp and wp.get("trip_id") and wp.get("trip_id") != trip_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Điểm dừng không thuộc chuyến đi này."
        )
    return wp


# === Waypoint Endpoints ===

@router.post("/{trip_id}/waypoints", response_model=WaypointResponse, status_code=status.HTTP_201_CREATED)
async def add_waypoint(
    trip_id: str,
    waypoint_data: WaypointCreate,
    current_user: dict = Depends(get_current_user)
):
    await _ensure_trip_not_completed(trip_id)
    waypoint = await trip_service.add_waypoint(trip_id, waypoint_data, actor_user=current_user)
    if not waypoint:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy chuyến đi"
        )
    api_response_cache.clear_prefix(f"nexthop:{trip_id}")
    return WaypointResponse.model_validate(waypoint)


@router.patch("/{trip_id}/waypoints/{waypoint_id}", response_model=WaypointResponse)
async def update_waypoint(
    trip_id: str,
    waypoint_id: str,
    waypoint_data: WaypointUpdate,
    current_user: dict = Depends(get_current_user)
):
    await _ensure_trip_not_completed(trip_id)
    wp = await _ensure_waypoint_belongs_to_trip(trip_id, waypoint_id)
    if wp and wp.get("is_visited"):
        # Không cho sửa / đổi địa điểm của điểm dừng đã check-in (trừ trường hợp hoàn tác is_visited=False riêng)
        payload = waypoint_data.model_dump(exclude_unset=True)
        if not (set(payload.keys()) == {"is_visited"} and payload.get("is_visited") is False):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Không thể chỉnh sửa hoặc đổi địa điểm của điểm dừng đã check-in."
            )
    waypoint = await trip_service.update_waypoint(waypoint_id, waypoint_data, actor_user=current_user)
    if not waypoint:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy điểm dừng"
        )
    api_response_cache.clear_prefix(f"nexthop:{trip_id}")
    return WaypointResponse.model_validate(waypoint)


@router.delete("/{trip_id}/waypoints/{waypoint_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_waypoint(
    trip_id: str,
    waypoint_id: str,
    current_user: dict = Depends(get_current_user)
):
    await _ensure_trip_not_completed(trip_id)
    wp = await _ensure_waypoint_belongs_to_trip(trip_id, waypoint_id)
    if wp and wp.get("is_visited"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Không thể xóa điểm dừng đã check-in."
        )
    success = await trip_service.delete_waypoint(waypoint_id, actor_user=current_user)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy điểm dừng"
        )
    api_response_cache.clear_prefix(f"nexthop:{trip_id}")


# === Routing Endpoints ===

@router.post("/{trip_id}/next-hop", response_model=NextHopResponse)
async def get_next_hop(
    trip_id: str,
    request: NextHopRequest,
    current_user: dict = Depends(get_current_user)
):
    trip = await trip_service.get_trip(trip_id)
    if trip and (trip.get("status") == TripStatus.COMPLETED.value or trip.get("status") == "completed"):
        return NextHopResponse(
            recommended=None,
            alternatives=[],
            total_unvisited=0,
            message="Chuyến đi đã hoàn thành 100%!"
        )

    unvisited = await trip_service.get_unvisited_waypoints(trip_id)
    if not unvisited:
        return NextHopResponse(
            recommended=None,
            alternatives=[],
            total_unvisited=0,
            message="Đã hoàn thành tất cả các điểm dừng!"
        )
    
    # Kiểm tra Cache 5 phút cho yêu cầu cùng chuyến đi, cùng vị trí GPS (~100m) và cùng danh sách điểm chưa đi
    unvisited_ids = ",".join(sorted(w.get("id") if isinstance(w, dict) else w.id for w in unvisited))
    cache_key = f"nexthop:{trip_id}:{round(request.current_lat, 3)},{round(request.current_lng, 3)}:{unvisited_ids}"
    cached_response = api_response_cache.get(cache_key)
    if cached_response is not None:
        logger.info(f"⚡ [Cache Hit Next-Hop]: {cache_key}")
        return cached_response
    
    recommended, alternatives = await routing_service.find_next_hop(
        request.current_lat,
        request.current_lng,
        unvisited
    )
    
    await trip_service.update_trip(
        trip_id,
        TripUpdate(current_lat=request.current_lat, current_lng=request.current_lng)
    )
    
    response = NextHopResponse(
        recommended=recommended,
        alternatives=alternatives,
        total_unvisited=len(unvisited),
        message=f"Gợi ý: {recommended.waypoint.name}" if recommended else ""
    )
    # Lưu vào cache 5 phút
    api_response_cache.set(cache_key, response, ttl=300)
    return response


@router.post("/{trip_id}/check-in", response_model=CheckInResponse)
async def check_in(
    trip_id: str,
    request: CheckInRequest,
    current_user: dict = Depends(get_current_user)
):
    await _ensure_trip_not_completed(trip_id)
    result = await trip_service.check_in(trip_id, request, actor_user=current_user)
    if not result:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy chuyến đi"
        )
    # Invalidate cache của trip khi check-in thành công
    api_response_cache.clear_prefix(f"nexthop:{trip_id}")
    return result


@router.post("/{trip_id}/undo-check-in", response_model=CheckInResponse)
async def undo_check_in(
    trip_id: str,
    waypoint_id: str = Query(..., description="ID của waypoint cần undo"),
    current_user: dict = Depends(get_current_user)
):
    await _ensure_trip_not_completed(trip_id)
    result = await trip_service.undo_check_in(trip_id, waypoint_id, actor_user=current_user)
    if not result:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy chuyến đi"
        )
    # Invalidate cache của trip khi undo check-in
    api_response_cache.clear_prefix(f"nexthop:{trip_id}")
    return result


@router.post("/{trip_id}/reset-day", response_model=TripResponse)
async def reset_day(
    trip_id: str,
    current_lat: Optional[float] = None,
    current_lng: Optional[float] = None,
    current_user: dict = Depends(get_current_user)
):
    """Đặt lại vị trí của đoàn khi bắt đầu ngày công tác mới"""
    await _ensure_trip_not_completed(trip_id)
    trip = await trip_service.reset_day(trip_id, current_lat, current_lng)
    if not trip:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy chuyến đi"
        )
    api_response_cache.clear_prefix(f"nexthop:{trip_id}")
    return trip


@router.get("/{trip_id}/directions")
async def get_directions(
    trip_id: str,
    origin_lat: float = Query(...),
    origin_lng: float = Query(...),
    dest_lat: float = Query(...),
    dest_lng: float = Query(...),
    current_user: dict = Depends(get_current_user),
):
    return await routing_service.get_directions(origin_lat, origin_lng, dest_lat, dest_lng)


# === Maps Parser Endpoint ===

@router.post("/utils/parse-maps-link")
async def parse_maps_link(
    request: dict,
    current_user: dict = Depends(get_current_user),
):
    try:
        import asyncio
        import re
        from urllib.parse import urlparse
        link = str(request.get("link") or "").strip()
        if not link:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Vui lòng cung cấp link Google Maps"
            )
        is_raw_coords = bool(re.match(r"^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?$", link))
        if not is_raw_coords:
            parsed_u = urlparse(link)
            host = (parsed_u.hostname or "").lower()
            allowed_hosts = (
                "google.com", "www.google.com", "maps.google.com",
                "google.com.vn", "www.google.com.vn", "maps.google.com.vn",
                "maps.app.goo.gl", "goo.gl",
            )
            if parsed_u.scheme not in ("http", "https") or not (
                host in allowed_hosts or host.endswith(".google.com") or host.endswith(".goo.gl")
            ):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Chỉ hỗ trợ đường dẫn Google Maps hợp lệ (google.com/maps, maps.app.goo.gl) hoặc tọa độ lat, lng."
                )
        latitude, longitude = await asyncio.to_thread(parse_google_maps_link, link)
        return {
            "success": True,
            "latitude": latitude,
            "longitude": longitude
        }
    except HTTPException:
        raise
    except GoogleMapsParseError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"Lỗi khi parse link: {str(e)}")


# === Report Endpoints ===

@router.get("/reports/all", response_model=List[ReportListResponse])
async def get_all_reports(current_user: dict = Depends(get_current_user)):
    reports = await report_service.get_all_reports()
    return [ReportListResponse(**r) for r in reports]


@router.delete("/reports/{report_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_report(
    report_id: str,
    current_user: dict = Depends(get_current_admin_user)
):
    success = await report_service.delete_report(report_id)
    if not success:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy báo cáo")


@router.get("/reports/{report_id}", response_model=ReportResponse)
async def get_report(
    report_id: str,
    current_user: dict = Depends(get_current_user)
):
    report = await report_service.get_report_by_id(report_id)
    if not report:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy báo cáo")
    return ReportResponse.model_validate(report)


@router.get("/reports/{report_id}/export-excel")
async def export_report_excel(
    report_id: str,
    current_user: dict = Depends(get_current_user)
):
    report = await report_service.get_report_by_id(report_id)
    if not report:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy báo cáo")
    
    trip = await trip_service.get_trip(report.get("trip_id"))
    excel_bytes = report_service.generate_report_excel_bytes(report, trip)
    
    trip_title = report.get("trip_name") or (trip.get("name") if trip else "Bao_cao")
    clean_title = "".join(c for c in trip_title if c.isalnum() or c in ("-", "_", " ")).strip().replace(" ", "_")
    filename = f"Bao_cao_tuyen_sinh_{clean_title}_{report_id[:8]}.xlsx"
    encoded_filename = quote(filename)

    return Response(
        content=excel_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{encoded_filename}",
            "Access-Control-Expose-Headers": "Content-Disposition"
        }
    )


@router.post("/{trip_id}/complete")
async def complete_trip(
    trip_id: str,
    current_user: dict = Depends(get_current_user)
):
    """
    Hoàn thành chuyến đi thực địa:
    1. Cập nhật trạng thái chuyến đi thành 'completed'
    2. Nếu chuyến đi gắn với chiến dịch, cập nhật chiến dịch thành 'completed'
    3. Tự động sinh báo cáo tổng kết chuyến đi
    """
    from app.core.database import get_database
    db = get_database()
    now = datetime.now(timezone.utc)
    
    trip = await trip_service.get_trip(trip_id)
    if not trip:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy chuyến đi")
        
    await db.admission_trips.update_one(
        {"id": trip_id},
        {"$set": {"status": TripStatus.COMPLETED.value, "completed_at": now, "updated_at": now}}
    )

    # Giữ nguyên trạng thái check-in thực tế và thời gian visited_at của từng điểm trường
    # (không tự đánh dấu các trường chưa đi thành đã đến)
    api_response_cache.clear_prefix(f"nexthop:{trip_id}")
    
    campaign_id = trip.get("campaign_id")
    if campaign_id:
        remaining_active = await db.admission_trips.count_documents({
            "campaign_id": campaign_id,
            "id": {"$ne": trip_id},
            "status": {"$ne": TripStatus.COMPLETED.value},
            "is_deleted": {"$ne": True},
        })
        if remaining_active == 0:
            await db.campaigns.update_one(
                {"id": campaign_id},
                {"$set": {"status": CampaignStatus.COMPLETED.value, "completed_at": now, "updated_at": now}}
            )
        
    report = await report_service.generate_trip_report(trip_id, created_at=now)
    
    try:
        from app.services.school_counter_service import sync_all_school_counters
        await sync_all_school_counters()
    except Exception as se:
        logger.warning(f"Counter sync warning: {se}")

    return {
        "success": True,
        "trip_id": trip_id,
        "campaign_id": campaign_id,
        "status": "completed",
        "report_id": report["id"]
    }


@router.post("/{trip_id}/create-next-trip")
async def create_next_trip(
    trip_id: str,
    current_user: dict = Depends(get_current_user)
):
    """
    Tạo chuyến đi mới tiếp theo cho đợt tuyển sinh tiếp theo:
    - Chặn nếu chiến dịch gốc đã quá ngày kết thúc (end_date < hôm nay theo giờ VN)
    - Lưu thêm 1 bản ghi mới vào admission_trips
    - Sinh mã chuyến đi mới TRIP-XXXXXX-0X
    - Giữ lại các điểm trường, loại bỏ các điểm dừng ăn uống cũ
    - Bảo lưu nguyên vẹn đợt 1 và báo cáo cũ
    """
    from app.core.database import get_database
    from datetime import timedelta
    db = get_database()

    old_trip = await db.admission_trips.find_one({"id": trip_id, "is_deleted": {"$ne": True}})
    if not old_trip:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy chuyến đi gốc để tạo chuyến tiếp theo"
        )

    if old_trip.get("status") != "completed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Vui lòng hoàn thành chuyến đi hiện tại trước khi tạo chuyến đi đợt mới."
        )

    # Mức 2: Kiểm tra hạn ngày kết thúc của chiến dịch theo giờ Việt Nam (UTC+7)
    end_date_raw = old_trip.get("end_date")
    camp_id = old_trip.get("campaign_id")
    if camp_id:
        camp = await db.campaigns.find_one(
            {"$or": [{"id": camp_id}, {"_id": camp_id}], "is_deleted": {"$ne": True}},
            {"end_date": 1}
        )
        if camp and camp.get("end_date"):
            end_date_raw = camp.get("end_date")

    if end_date_raw:
        end_date_str = str(end_date_raw).strip()[:10]
        if len(end_date_str) == 10 and end_date_str[4] == "-" and end_date_str[7] == "-":
            today_vn = datetime.now(timezone(timedelta(hours=7))).strftime("%Y-%m-%d")
            if today_vn > end_date_str:
                parts = end_date_str.split("-")
                vn_display = f"{parts[2]}/{parts[1]}/{parts[0]}"
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Chiến dịch đã quá ngày kết thúc ({vn_display}), không thể tạo thêm chuyến đi mới."
                )

    new_trip = await trip_service.create_next_trip(trip_id, actor_user=current_user)
    if not new_trip:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy chuyến đi gốc để tạo chuyến tiếp theo"
        )
    return {
        "success": True,
        "message": "Đã tạo chuyến đi mới thành công!",
        "trip": new_trip,
        "trip_id": new_trip.get("id"),
        "trip_code": new_trip.get("trip_code")
    }


@router.post("/{trip_id}/reports", response_model=dict, status_code=status.HTTP_201_CREATED)
async def generate_report(
    trip_id: str,
    background_tasks: BackgroundTasks,
    request: Optional[ReportCreate] = None,
    current_user: dict = Depends(get_current_user)
):
    trip = await trip_service.get_trip(trip_id)
    if not trip:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Chuyến đi không tồn tại")
    
    created_at = request.created_at if request else None
    job = await report_service.start_report_generation_job(trip_id, created_at)
    
    background_tasks.add_task(
        report_service.process_report_job_background,
        job["id"],
        trip_id
    )
    return {"job_id": job["id"]}


@router.get("/{trip_id}/reports", response_model=List[ReportResponse])
async def get_trip_reports(
    trip_id: str,
    current_user: dict = Depends(get_current_user)
):
    reports = await report_service.get_trip_reports(trip_id)
    return [ReportResponse.model_validate(r) for r in reports]


@router.get("/reports/jobs/{job_id}", response_model=dict)
async def get_report_job_status(
    job_id: str,
    current_user: dict = Depends(get_current_user)
):
    job = await report_service.get_report_job_status(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job không tồn tại")
    
    return {
        "id": job["id"],
        "trip_id": job["trip_id"],
        "status": job["status"],
        "progress": job["progress"],
        "result_report_id": job.get("result_report_id"),
        "error_message": job.get("error_message"),
        "created_at": job["created_at"].isoformat() if hasattr(job["created_at"], 'isoformat') else str(job["created_at"]),
        "updated_at": job["updated_at"].isoformat() if hasattr(job["updated_at"], 'isoformat') else str(job["updated_at"])
    }
