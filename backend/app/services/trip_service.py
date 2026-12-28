"""
Trip Service - Business logic for managing admission trips (MongoDB IRS Database)
Sử dụng collection `campaign_waypoints` để quản lý các điểm dừng trong chuyến đi/chiến dịch
và tự động tham chiếu thông tin hồ sơ trường từ collection `schools`.
"""

from typing import List, Optional, Dict, Any
from datetime import datetime, timezone, timedelta
from math import radians, sin, cos, sqrt, atan2
import uuid

from app.core.database import get_database
from app.schemas import (
    TripCreate, TripUpdate, TripResponse, TripListResponse,
    WaypointCreate, WaypointUpdate, WaypointResponse,
    CheckInRequest, CheckInResponse, WaypointType, TripStatus
)
from app.services.routing_service import routing_service
from app.core.cache import api_response_cache
from app.services.school_counter_service import increment_school_visit, decrement_school_visit
from app.services.log_service import log_trip_activity
import logging

logger = logging.getLogger(__name__)


def calculate_distance(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Tính khoảng cách giữa 2 điểm GPS theo công thức Haversine (mét)"""
    R = 6371000
    lat1_rad, lat2_rad = radians(lat1), radians(lat2)
    delta_lat, delta_lng = radians(lat2 - lat1), radians(lng2 - lng1)
    
    a = sin(delta_lat / 2) ** 2 + cos(lat1_rad) * cos(lat2_rad) * sin(delta_lng / 2) ** 2
    c = 2 * atan2(sqrt(a), sqrt(1 - a))
    return R * c


async def sync_waypoint_to_school(db, school_id: str, updated_fields: dict):
    """Đồng bộ ngược các thông tin Ban giám hiệu, đại diện từ waypoint về danh mục schools"""
    if not school_id:
        return
    
    school_set = {}
    board_updates = {}
    
    if "principal_name" in updated_fields and updated_fields["principal_name"]:
        board_updates["school_board.principal_name"] = updated_fields["principal_name"]
        school_set["principal_name"] = updated_fields["principal_name"]
    if "principal_phone" in updated_fields and updated_fields["principal_phone"]:
        board_updates["school_board.principal_phone"] = updated_fields["principal_phone"]
        school_set["principal_phone"] = updated_fields["principal_phone"]
    if "vice_principal_name" in updated_fields and updated_fields["vice_principal_name"]:
        board_updates["school_board.vice_principal_name"] = updated_fields["vice_principal_name"]
        school_set["vice_principal_name"] = updated_fields["vice_principal_name"]
    if "vice_principal_phone" in updated_fields and updated_fields["vice_principal_phone"]:
        board_updates["school_board.vice_principal_phone"] = updated_fields["vice_principal_phone"]
        school_set["vice_principal_phone"] = updated_fields["vice_principal_phone"]
        
    if "contact_phone" in updated_fields and updated_fields["contact_phone"]:
        school_set["contact_phone"] = updated_fields["contact_phone"]
    if "contact_email" in updated_fields and updated_fields["contact_email"]:
        school_set["contact_email"] = updated_fields["contact_email"]
    if "google_map_url" in updated_fields and updated_fields["google_map_url"]:
        school_set["google_map_url"] = updated_fields["google_map_url"]
    if "representative_name" in updated_fields and updated_fields["representative_name"]:
        school_set["representative_name"] = updated_fields["representative_name"]
    if "representative_phone" in updated_fields and updated_fields["representative_phone"]:
        school_set["representative_phone"] = updated_fields["representative_phone"]
    if "website" in updated_fields and updated_fields["website"]:
        school_set["website"] = updated_fields["website"]
    if "facebook" in updated_fields and updated_fields["facebook"]:
        school_set["facebook"] = updated_fields["facebook"]
    if "image_url" in updated_fields and updated_fields["image_url"]:
        school_set["image_url"] = updated_fields["image_url"]
    if "description" in updated_fields and updated_fields["description"]:
        school_set["description"] = updated_fields["description"]
    if "admissions_info" in updated_fields and updated_fields["admissions_info"]:
        school_set["admissions_info"] = updated_fields["admissions_info"]
    if "our_contact_person" in updated_fields and updated_fields["our_contact_person"]:
        school_set["our_contact_person"] = updated_fields["our_contact_person"]
    if "our_contact_role" in updated_fields and updated_fields["our_contact_role"]:
        school_set["our_contact_role"] = updated_fields["our_contact_role"]
    if "contact_process" in updated_fields and updated_fields["contact_process"]:
        school_set["contact_process"] = updated_fields["contact_process"]
    if "total_contact_attempts" in updated_fields and updated_fields["total_contact_attempts"] is not None:
        school_set["total_contact_attempts"] = updated_fields["total_contact_attempts"]

    school_set.update(board_updates)
    if school_set:
        school_set["updated_at"] = datetime.now(timezone.utc)
        await db.schools.update_one(
            {"$or": [{"id": school_id}, {"code": school_id}], "is_deleted": {"$ne": True}},
            {"$set": school_set}
        )


class TripService:
    async def create_trip(self, trip_data: TripCreate) -> dict:
        db = get_database()
        trip_id = str(uuid.uuid4())
        now = datetime.now(timezone.utc)

        trip_doc = {
            "id": trip_id,
            "name": trip_data.name,
            "campaign_id": trip_data.campaign_id,
            "trip_code": trip_data.trip_code,
            "status": TripStatus.ACTIVE.value,
            "current_lat": trip_data.current_lat,
            "current_lng": trip_data.current_lng,
            "team": trip_data.team.model_dump() if trip_data.team else None,
            "is_deleted": False,
            "created_at": now,
            "updated_at": now
        }
        await db.admission_trips.insert_one(trip_doc)

        waypoints_list = trip_data.waypoints or []
        raw_wps = [wp.model_dump() for wp in waypoints_list]
        
        # Tối ưu hóa thứ tự các trường bằng Dynamic Next-Hop Routing ngay lúc tạo
        if len(waypoints_list) >= 2:
            start_lat = trip_data.current_lat if trip_data.current_lat is not None else waypoints_list[0].lat
            start_lng = trip_data.current_lng if trip_data.current_lng is not None else waypoints_list[0].lng
            start_pt = {"lat": start_lat, "lng": start_lng}
            
            route_res = routing_service.plan_dynamic_next_hop_route(start_pt, raw_wps)
            ordered_wps = route_res[0] if isinstance(route_res, (list, tuple)) else route_res
        else:
            ordered_wps = raw_wps

        cw_docs = []
        for i, wp_dict in enumerate(ordered_wps):
            cw_id = str(uuid.uuid4())
            cw_doc = {
                "id": cw_id,
                "trip_id": trip_id,
                "campaign_id": trip_data.campaign_id or trip_id,
                "school_id": wp_dict.get("school_id"),
                "waypoint_id": wp_dict.get("waypoint_id") or wp_dict.get("id"),
                "name": wp_dict.get("name"),
                "lat": wp_dict.get("lat"),
                "lng": wp_dict.get("lng"),
                "address": wp_dict.get("address"),
                "type": wp_dict.get("type", "SCHOOL"),
                "visit_order": i + 1,
                "preferred_visit_time": wp_dict.get("preferred_visit_time") or wp_dict.get("preferred_time"),
                "visit_duration_minutes": wp_dict.get("visit_duration_minutes") if wp_dict.get("visit_duration_minutes") is not None else 0,
                "contact_name": wp_dict.get("contact_name"),
                "contact_phone": wp_dict.get("contact_phone"),
                "contact_email": wp_dict.get("contact_email"),
                "is_visited": False,
                "visited_at": None,
                "notes": wp_dict.get("notes"),
                "visit_logs": [],
                "tickets": [],
                "is_deleted": False,
                "created_at": now,
                "updated_at": now
            }
            if hasattr(cw_doc["type"], "value"):
                cw_doc["type"] = cw_doc["type"].value
            cw_docs.append(cw_doc)

        if cw_docs:
            await db.campaign_waypoints.insert_many(cw_docs)

        return await self.get_trip(trip_id)

    async def get_trip(self, trip_id: str) -> Optional[dict]:
        db = get_database()
        trip = await db.admission_trips.find_one({
            "$or": [{"id": trip_id}, {"trip_code": trip_id}, {"campaign_id": trip_id}],
            "is_deleted": {"$ne": True}
        })
        if not trip:
            return None
        trip_id = trip.get("id") or trip_id

        # Truy vấn các điểm dừng của chuyến đi từ campaign_waypoints (fallback waypoints)
        cursor = db.campaign_waypoints.find({"trip_id": trip_id, "is_deleted": {"$ne": True}}).sort("visit_order", 1)
        waypoints = await cursor.to_list(length=1000)
        if not waypoints:
            cursor_legacy = db.waypoints.find({"trip_id": trip_id, "is_deleted": {"$ne": True}}).sort("visit_order", 1)
            waypoints = await cursor_legacy.to_list(length=1000)

        # Fallback từ trip.destinations nếu chuyến đi được triển khai từ chiến dịch nhưng chưa tạo waypoints
        if not waypoints and trip.get("destinations"):
            destinations = trip.get("destinations", [])
            now = datetime.now(timezone.utc)
            cand_ids = [str(d.get("id")) for d in destinations if d.get("id")]
            taken_ids = set()
            if cand_ids:
                existing_other = await db.campaign_waypoints.find(
                    {"id": {"$in": cand_ids}}, {"id": 1}
                ).to_list(length=len(cand_ids) + 10)
                taken_ids = {str(doc["id"]) for doc in existing_other if doc.get("id")}

            cw_docs = []
            updated_dests = []
            dests_changed = False
            for i, dest in enumerate(destinations):
                raw_id = str(dest.get("id")) if dest.get("id") else ""
                if not raw_id or raw_id in taken_ids:
                    cw_id = str(uuid.uuid4())
                    dests_changed = True
                else:
                    cw_id = raw_id
                    taken_ids.add(cw_id)

                d_copy = dict(dest)
                d_copy["id"] = cw_id
                updated_dests.append(d_copy)

                cw_doc = {
                    "id": cw_id,
                    "trip_id": trip_id,
                    "campaign_id": trip.get("campaign_id") or trip_id,
                    "school_id": dest.get("school_id") or dest.get("id"),
                    "name": dest.get("name") or f"Điểm dừng {i + 1}",
                    "lat": float(dest.get("lat", 0.0)),
                    "lng": float(dest.get("lng", 0.0)),
                    "address": dest.get("address") or "",
                    "type": "SCHOOL",
                    "visit_order": int(dest.get("order") or (i + 1)),
                    "is_visited": bool(dest.get("is_visited", False)),
                    "visited_at": dest.get("visited_at"),
                    "preferred_visit_time": dest.get("preferred_visit_time"),
                    "estimated_arrival_time": dest.get("estimated_arrival_time"),
                    "departure_time": dest.get("departure_time"),
                    "visit_duration_minutes": dest.get("visit_duration_minutes") if dest.get("visit_duration_minutes") is not None else 0,
                    "notes": dest.get("notes") or "",
                    "visit_logs": [],
                    "tickets": [],
                    "assigned_staff": dest.get("assigned_staff") or [],
                    "contact_name": dest.get("contact_name") or dest.get("representative_name"),
                    "contact_phone": dest.get("contact_phone") or dest.get("representative_phone"),
                    "contact_email": dest.get("contact_email"),
                    "is_deleted": False,
                    "created_at": now,
                    "updated_at": now
                }
                cw_docs.append(cw_doc)

            if cw_docs:
                await db.campaign_waypoints.insert_many(cw_docs)
                if dests_changed:
                    await db.admission_trips.update_one(
                        {"id": trip_id},
                        {"$set": {"destinations": updated_dests, "updated_at": now}}
                    )
                cursor = db.campaign_waypoints.find({"trip_id": trip_id, "is_deleted": {"$ne": True}}).sort("visit_order", 1)
                waypoints = await cursor.to_list(length=1000)

        if waypoints and any(not w.get("is_visited") and not w.get("estimated_arrival_time") for w in waypoints):
            await self.recalculate_trip_schedule(db, trip_id)
            cursor = db.campaign_waypoints.find({"trip_id": trip_id, "is_deleted": {"$ne": True}}).sort("visit_order", 1)
            waypoints = await cursor.to_list(length=1000)

        # 1. Batch load toàn bộ thông tin trường học từ schools nếu có school_id (Tránh N+1 query)
        school_ids = [w["school_id"] for w in waypoints if w.get("school_id")]
        school_map = {}
        if school_ids:
            unique_ids = list(set(school_ids))
            schools_cursor = db.schools.find({
                "$or": [
                    {"id": {"$in": unique_ids}},
                    {"code": {"$in": unique_ids}}
                ],
                "is_deleted": {"$ne": True}
            })
            schools_list = await schools_cursor.to_list(length=len(unique_ids) + 10)
            for s in schools_list:
                s.pop("_id", None)
                if s.get("id"):
                    school_map[s["id"]] = s
                if s.get("code"):
                    school_map[s["code"]] = s

        for w in waypoints:
            w.pop("_id", None)
            sid = w.get("school_id")
            if sid and sid in school_map:
                w["school"] = school_map[sid]
                if school_map[sid].get("location_type"):
                    w["location_type"] = school_map[sid].get("location_type")
            # Tính sẵn tổng số phiếu thu thập của waypoint để frontend có dữ liệu tức thì
            w["tickets_count"] = sum(
                t.get("tickets_collected", 0)
                for t in w.get("tickets", [])
                if not t.get("is_deleted")
            )

        trip.pop("_id", None)
        trip["waypoints"] = waypoints
        trip["total_waypoints"] = len(waypoints)
        trip["visited_count"] = sum(1 for w in waypoints if w.get("is_visited"))
        trip["total_tickets"] = sum(
            t.get("tickets_collected", 0)
            for w in waypoints
            for t in w.get("tickets", [])
            if not t.get("is_deleted")
        )

        # Đính kèm mốc thời gian chiến dịch gốc để Frontend kiểm tra hạn tạo đợt mới
        camp_id = trip.get("campaign_id")
        if camp_id:
            camp = await db.campaigns.find_one(
                {"$or": [{"id": camp_id}, {"_id": camp_id}], "is_deleted": {"$ne": True}},
                {"start_date": 1, "end_date": 1, "status": 1}
            )
            if camp:
                trip["campaign_start_date"] = camp.get("start_date") or trip.get("start_date")
                trip["campaign_end_date"] = camp.get("end_date") or trip.get("end_date")
                trip["campaign_status"] = camp.get("status")
        if not trip.get("campaign_end_date") and trip.get("end_date"):
            trip["campaign_end_date"] = trip.get("end_date")

        return trip

    async def get_trips(self, status: Optional[str] = None) -> List[dict]:
        db = get_database()
        query = {"is_deleted": {"$ne": True}}
        if status:
            query["status"] = status.value if hasattr(status, 'value') else status

        cursor = db.admission_trips.find(query).sort("created_at", -1)
        trips = await cursor.to_list(length=1000)
        if not trips:
            return []

        trip_ids = [t["id"] for t in trips if "id" in t]

        # 2. Batch load toàn bộ waypoints của tất cả các chuyến đi trong 1 câu truy vấn duy nhất (Tránh N+1 query)
        wps_cursor = db.campaign_waypoints.find({
            "trip_id": {"$in": trip_ids},
            "is_deleted": {"$ne": True}
        })
        all_wps = await wps_cursor.to_list(length=len(trip_ids) * 100)

        wps_by_trip: Dict[str, list] = {}
        for wp in all_wps:
            tid = wp.get("trip_id")
            if tid:
                wps_by_trip.setdefault(tid, []).append(wp)

        # Fallback waypoints cũ nếu cần
        missing_trip_ids = [tid for tid in trip_ids if tid not in wps_by_trip]
        if missing_trip_ids:
            legacy_cursor = db.waypoints.find({
                "trip_id": {"$in": missing_trip_ids},
                "is_deleted": {"$ne": True}
            })
            legacy_wps = await legacy_cursor.to_list(length=len(missing_trip_ids) * 100)
            for wp in legacy_wps:
                tid = wp.get("trip_id")
                if tid:
                    wps_by_trip.setdefault(tid, []).append(wp)

        for trip in trips:
            trip.pop("_id", None)
            wps = wps_by_trip.get(trip["id"], [])

            trip["total_waypoints"] = len(wps)
            trip["visited_count"] = sum(1 for w in wps if w.get("is_visited"))
            trip["school_count"] = sum(1 for w in wps if w.get("type") == WaypointType.SCHOOL.value)
            trip["school_visited_count"] = sum(1 for w in wps if w.get("type") == WaypointType.SCHOOL.value and w.get("is_visited"))

            trip["total_tickets"] = sum(
                t.get("tickets_collected", 0)
                for w in wps
                for t in w.get("tickets", [])
                if not t.get("is_deleted")
            )

        return trips

    async def update_trip(self, trip_id: str, trip_data: TripUpdate, actor_user: Optional[dict] = None) -> Optional[dict]:
        db = get_database()
        old_trip = await db.admission_trips.find_one({"id": trip_id, "is_deleted": {"$ne": True}})
        if not old_trip:
            return None

        update_dict = trip_data.model_dump(exclude_unset=True)
        if not update_dict:
            return await self.get_trip(trip_id)

        if "status" in update_dict and hasattr(update_dict["status"], 'value'):
            update_dict["status"] = update_dict["status"].value

        update_dict["updated_at"] = datetime.now(timezone.utc)
        await db.admission_trips.update_one({"id": trip_id, "is_deleted": {"$ne": True}}, {"$set": update_dict})

        # Ghi nhật ký hệ thống nếu có thay đổi tên hoặc trạng thái
        try:
            if "name" in update_dict and update_dict["name"] != old_trip.get("name"):
                await log_trip_activity(
                    action_type="TRIP_EDIT_SESSION",
                    session_title="Chỉnh sửa lộ trình chuyến đi",
                    sub_action="UPDATE_NAME",
                    sub_label="Đổi tên chuyến đi",
                    description=f"Đã đổi tên chuyến đi từ '{old_trip.get('name')}' thành '{update_dict['name']}'",
                    trip_id=trip_id,
                    trip_name=update_dict["name"],
                    trip_code=old_trip.get("trip_code"),
                    actor_user=actor_user,
                    details={"old_name": old_trip.get("name"), "new_name": update_dict["name"]}
                )
            if "status" in update_dict and update_dict["status"] != old_trip.get("status"):
                await log_trip_activity(
                    action_type="TRIP_EDIT_SESSION",
                    session_title="Cập nhật trạng thái chuyến đi",
                    sub_action="UPDATE_STATUS",
                    sub_label="Thay đổi trạng thái",
                    description=f"Chuyển trạng thái chuyến đi thành '{update_dict['status']}'",
                    trip_id=trip_id,
                    trip_name=old_trip.get("name"),
                    trip_code=old_trip.get("trip_code"),
                    actor_user=actor_user,
                    details={"old_status": old_trip.get("status"), "new_status": update_dict["status"]}
                )
        except Exception as log_err:
            logger.warning(f"Error logging trip update: {log_err}")

        return await self.get_trip(trip_id)

    async def delete_trip(self, trip_id: str) -> bool:
        """Xóa mềm chuyến đi và các điểm dừng liên quan"""
        db = get_database()
        now = datetime.now(timezone.utc)
        res = await db.admission_trips.update_one(
            {"id": trip_id, "is_deleted": {"$ne": True}},
            {"$set": {"is_deleted": True, "deleted_at": now, "updated_at": now}}
        )
        if res.modified_count > 0:
            await db.campaign_waypoints.update_many(
                {"trip_id": trip_id, "is_deleted": {"$ne": True}},
                {"$set": {"is_deleted": True, "deleted_at": now, "updated_at": now}}
            )
            await db.waypoints.update_many(
                {"trip_id": trip_id, "is_deleted": {"$ne": True}},
                {"$set": {"is_deleted": True, "deleted_at": now, "updated_at": now}}
            )
            return True
        return False

    async def add_waypoint(self, trip_id: str, waypoint_data: WaypointCreate, actor_user: Optional[dict] = None) -> Optional[dict]:
        db = get_database()
        trip = await db.admission_trips.find_one({"id": trip_id, "is_deleted": {"$ne": True}})
        if not trip:
            return None

        cursor = db.campaign_waypoints.find({"trip_id": trip_id, "is_deleted": {"$ne": True}})
        existing_wps = await cursor.to_list(length=1000)

        # Fallback khởi tạo tự động từ destinations nếu campaign_waypoints chưa có dữ liệu
        if not existing_wps and trip.get("destinations"):
            destinations = trip.get("destinations", [])
            cand_ids = [str(d.get("id")) for d in destinations if d.get("id")]
            taken_ids = set()
            if cand_ids:
                existing_other = await db.campaign_waypoints.find(
                    {"id": {"$in": cand_ids}}, {"id": 1}
                ).to_list(length=len(cand_ids) + 10)
                taken_ids = {str(doc["id"]) for doc in existing_other if doc.get("id")}

            init_docs = []
            now_init = datetime.now(timezone.utc)
            for i, dest in enumerate(destinations):
                raw_id = str(dest.get("id")) if dest.get("id") else ""
                if not raw_id or raw_id in taken_ids:
                    cw_id_init = str(uuid.uuid4())
                else:
                    cw_id_init = raw_id
                    taken_ids.add(cw_id_init)

                init_docs.append({
                    "id": cw_id_init,
                    "trip_id": trip_id,
                    "campaign_id": trip.get("campaign_id") or trip_id,
                    "school_id": dest.get("school_id") or dest.get("id"),
                    "name": dest.get("name") or f"Điểm dừng {i + 1}",
                    "lat": float(dest.get("lat", 0.0)),
                    "lng": float(dest.get("lng", 0.0)),
                    "address": dest.get("address") or "",
                    "type": "SCHOOL",
                    "visit_order": int(dest.get("order") or (i + 1)),
                    "is_visited": bool(dest.get("is_visited", False)),
                    "visited_at": dest.get("visited_at"),
                    "preferred_visit_time": dest.get("preferred_visit_time"),
                    "estimated_arrival_time": dest.get("estimated_arrival_time"),
                    "departure_time": dest.get("departure_time"),
                    "visit_duration_minutes": dest.get("visit_duration_minutes") if dest.get("visit_duration_minutes") is not None else 0,
                    "notes": dest.get("notes") or "",
                    "visit_logs": [],
                    "tickets": [],
                    "assigned_staff": dest.get("assigned_staff") or [],
                    "is_deleted": False,
                    "created_at": now_init,
                    "updated_at": now_init
                })
            if init_docs:
                await db.campaign_waypoints.insert_many(init_docs)
                cursor = db.campaign_waypoints.find({"trip_id": trip_id, "is_deleted": {"$ne": True}})
                existing_wps = await cursor.to_list(length=1000)

        max_order = max([w.get("visit_order", 0) for w in existing_wps], default=0)

        cw_id = str(uuid.uuid4())
        now = datetime.now(timezone.utc)
        wp_data_dict = waypoint_data.model_dump(exclude_unset=True)
        if "type" in wp_data_dict and hasattr(wp_data_dict["type"], "value"):
            wp_data_dict["type"] = wp_data_dict["type"].value

        # Nếu là điểm quán ăn / dừng chân (REST_STOP) thêm vào giữa chuyến:
        # Xếp vào ngay trước điểm chưa đi gần nhất để xe ghé vào ngay lập tức
        is_rest_stop = str(wp_data_dict.get("type", "")).upper() == "REST_STOP"
        unvisited_wps = [w for w in existing_wps if not w.get("is_visited")]
        if is_rest_stop and unvisited_wps:
            min_unvisited_order = min([w.get("visit_order", 1) for w in unvisited_wps])
            # Tăng visit_order của các điểm chưa đi phía sau lên 1 bậc
            await db.campaign_waypoints.update_many(
                {"trip_id": trip_id, "visit_order": {"$gte": min_unvisited_order}, "is_visited": False},
                {"$inc": {"visit_order": 1}}
            )
            target_order = min_unvisited_order
        else:
            target_order = max_order + 1

        cw_doc = {
            **wp_data_dict,
            "id": cw_id,
            "trip_id": trip_id,
            "campaign_id": trip.get("campaign_id") or trip_id,
            "visit_order": target_order,
            "is_visited": False,
            "visited_at": None,
            "visit_logs": [],
            "tickets": [],
            "is_deleted": False,
            "created_at": now,
            "updated_at": now
        }

        await db.campaign_waypoints.insert_one(cw_doc)

        # Cập nhật thêm vào admission_trips.destinations nếu có danh sách này
        dest_item = {
            "id": cw_id,
            "name": cw_doc["name"],
            "lat": cw_doc["lat"],
            "lng": cw_doc["lng"],
            "address": cw_doc.get("address", ""),
            "type": cw_doc.get("type", "REST_STOP"),
            "order": target_order,
            "is_visited": False
        }
        await db.admission_trips.update_one(
            {"id": trip_id},
            {"$push": {"destinations": dest_item}, "$set": {"updated_at": now}}
        )

        # Xóa cache next-hop của trip để tính toán đề xuất điểm dừng chân màu ĐỎ ngay lập tức
        api_response_cache.clear_prefix(f"nexthop:{trip_id}")
        await self.recalculate_trip_schedule(db, trip_id)

        # Ghi nhật ký hệ thống: Thêm điểm dừng (gom vào session nếu đang trong đợt chỉnh sửa)
        try:
            is_food = str(cw_doc.get("type", "")).upper() == "REST_STOP"
            sub_label = "Thêm quán ăn dừng chân" if is_food else "Thêm điểm dừng vào lộ trình"
            await log_trip_activity(
                action_type="TRIP_EDIT_SESSION",
                session_title="Chỉnh sửa lộ trình chuyến đi",
                sub_action="ADD_WAYPOINT",
                sub_label=sub_label,
                description=f"Đã thêm điểm dừng '{cw_doc['name']}' ({'Quán ăn' if is_food else 'Trường học'}) vào lộ trình",
                trip_id=trip_id,
                trip_name=trip.get("name"),
                trip_code=trip.get("trip_code"),
                actor_user=actor_user,
                details={"waypoint_id": cw_id, "name": cw_doc["name"], "address": cw_doc.get("address", "")}
            )
        except Exception as log_err:
            logger.warning(f"Error logging add_waypoint: {log_err}")

        cw_doc.pop("_id", None)
        return cw_doc

    async def update_waypoint(self, waypoint_id: str, waypoint_data: WaypointUpdate, actor_user: Optional[dict] = None) -> Optional[dict]:
        db = get_database()
        update_dict = waypoint_data.model_dump(exclude_unset=True)
        now = datetime.now(timezone.utc)
        update_dict["updated_at"] = now

        if "type" in update_dict and hasattr(update_dict["type"], "value"):
            update_dict["type"] = update_dict["type"].value

        # Cập nhật trong campaign_waypoints
        res = await db.campaign_waypoints.update_one(
            {"id": waypoint_id, "is_deleted": {"$ne": True}},
            {"$set": update_dict}
        )
        # Fallback waypoints
        if res.matched_count == 0:
            await db.waypoints.update_one(
                {"id": waypoint_id, "is_deleted": {"$ne": True}},
                {"$set": update_dict}
            )

        updated_wp = await db.campaign_waypoints.find_one({"id": waypoint_id})
        if not updated_wp:
            updated_wp = await db.waypoints.find_one({"id": waypoint_id})

        if updated_wp and updated_wp.get("school_id"):
            await sync_waypoint_to_school(db, updated_wp["school_id"], update_dict)

        if updated_wp and updated_wp.get("trip_id") and any(
            k in update_dict for k in ("visit_order", "preferred_visit_time", "visit_duration_minutes", "lat", "lng")
        ):
            await self.recalculate_trip_schedule(db, updated_wp["trip_id"])
            reloaded = await db.campaign_waypoints.find_one({"id": waypoint_id})
            if reloaded:
                updated_wp = reloaded

        # Đồng bộ ngược lại vào admission_trips.destinations để giao diện danh sách luôn khớp
        if updated_wp and updated_wp.get("trip_id"):
            t_id = updated_wp["trip_id"]
            trip_doc = await db.admission_trips.find_one({"id": t_id, "is_deleted": {"$ne": True}})
            if trip_doc and isinstance(trip_doc.get("destinations"), list):
                dests = list(trip_doc["destinations"])
                changed = False
                for d in dests:
                    if (
                        d.get("id") == waypoint_id
                        or (updated_wp.get("school_id") and d.get("school_id") == updated_wp.get("school_id"))
                    ):
                        for sync_k in (
                            "name", "address", "lat", "lng", "notes", "type",
                            "visit_order", "priority", "preferred_visit_time",
                            "visit_duration_minutes", "estimated_arrival_time",
                            "departure_time", "is_visited",
                        ):
                            if sync_k in updated_wp and updated_wp[sync_k] is not None:
                                d[sync_k] = updated_wp[sync_k]
                        changed = True
                        break
                if changed:
                    if "visit_order" in update_dict:
                        dests.sort(key=lambda x: x.get("visit_order") if x.get("visit_order") is not None else 9999)
                    await db.admission_trips.update_one(
                        {"id": t_id},
                        {"$set": {"destinations": dests, "updated_at": now}}
                    )

        # Ghi nhật ký hệ thống: Cập nhật điểm dừng
        try:
            if updated_wp:
                t_id = updated_wp.get("trip_id")
                if t_id:
                    await log_trip_activity(
                        action_type="TRIP_EDIT_SESSION",
                        session_title="Chỉnh sửa lộ trình chuyến đi",
                        sub_action="UPDATE_WAYPOINT",
                        sub_label="Cập nhật điểm dừng",
                        description=f"Đã cập nhật thông tin/tọa độ điểm dừng '{updated_wp.get('name')}'",
                        trip_id=t_id,
                        actor_user=actor_user,
                        details={"waypoint_id": waypoint_id, "name": updated_wp.get("name")}
                    )
        except Exception as log_err:
            logger.warning(f"Error logging update_waypoint: {log_err}")

        if updated_wp:
            updated_wp.pop("_id", None)
        return updated_wp

    async def delete_waypoint(self, waypoint_id: str, actor_user: Optional[dict] = None) -> bool:
        """Xóa mềm điểm dừng nguyên tử"""
        db = get_database()
        wp_to_delete = await db.campaign_waypoints.find_one({"id": waypoint_id})
        if not wp_to_delete:
            wp_to_delete = await db.waypoints.find_one({"id": waypoint_id})

        now = datetime.now(timezone.utc)
        res = await db.campaign_waypoints.update_one(
            {"id": waypoint_id, "is_deleted": {"$ne": True}},
            {"$set": {"is_deleted": True, "deleted_at": now, "updated_at": now}}
        )
        if res.modified_count == 0:
            res = await db.waypoints.update_one(
                {"id": waypoint_id, "is_deleted": {"$ne": True}},
                {"$set": {"is_deleted": True, "deleted_at": now, "updated_at": now}}
            )
        api_response_cache.clear()
        if wp_to_delete and wp_to_delete.get("trip_id"):
            t_id = wp_to_delete["trip_id"]
            # Xóa khỏi admission_trips.destinations để không bị hiện lại hoặc hồi sinh khi tải lại chuyến đi
            trip_doc = await db.admission_trips.find_one({"id": t_id, "is_deleted": {"$ne": True}})
            if trip_doc and isinstance(trip_doc.get("destinations"), list):
                wp_sid = wp_to_delete.get("school_id")
                wp_name = wp_to_delete.get("name")
                new_dests = []
                removed = False
                for d in trip_doc["destinations"]:
                    if not removed and (
                        d.get("id") == waypoint_id
                        or (wp_sid and d.get("school_id") == wp_sid)
                        or (not d.get("id") and wp_name and d.get("name") == wp_name)
                    ):
                        removed = True
                        continue
                    new_dests.append(d)
                if removed:
                    await db.admission_trips.update_one(
                        {"id": t_id},
                        {"$set": {"destinations": new_dests, "updated_at": now}}
                    )
            await self.recalculate_trip_schedule(db, t_id)

        # Ghi nhật ký hệ thống: Xóa điểm dừng
        try:
            if wp_to_delete:
                t_id = wp_to_delete.get("trip_id")
                if t_id:
                    await log_trip_activity(
                        action_type="TRIP_EDIT_SESSION",
                        session_title="Chỉnh sửa lộ trình chuyến đi",
                        sub_action="DELETE_WAYPOINT",
                        sub_label="Xóa điểm dừng",
                        description=f"Đã xóa điểm dừng '{wp_to_delete.get('name')}' khỏi lộ trình",
                        trip_id=t_id,
                        actor_user=actor_user,
                        details={"waypoint_id": waypoint_id, "name": wp_to_delete.get("name")}
                    )
        except Exception as log_err:
            logger.warning(f"Error logging delete_waypoint: {log_err}")

        return res.modified_count > 0

    async def recalculate_trip_schedule(self, db, trip_id: str) -> None:
        """Tính lại estimated_arrival_time và departure_time theo đúng thứ tự visit_order hiện tại."""
        trip = await db.admission_trips.find_one({"id": trip_id, "is_deleted": {"$ne": True}})
        if not trip:
            return
        waypoints = await db.campaign_waypoints.find(
            {"trip_id": trip_id, "is_deleted": {"$ne": True}}
        ).sort("visit_order", 1).to_list(length=1000)
        if not waypoints:
            return

        start_pt = trip.get("start_point") or {}
        if (start_pt.get("lat") is None or start_pt.get("lng") is None) and trip.get("campaign_id"):
            camp = await db.campaigns.find_one({"id": trip["campaign_id"]}, {"start_point": 1})
            if camp and camp.get("start_point"):
                start_pt = camp["start_point"]

        def parse_hhmm(val: Any) -> Optional[int]:
            s = str(val or "").strip()
            if not s or ":" not in s:
                return None
            try:
                ch, cm = s.split(":", 1)
                ch_i, cm_i = int(ch), int(cm)
                if 0 <= ch_i < 24 and 0 <= cm_i < 60:
                    return ch_i * 60 + cm_i
            except (ValueError, TypeError):
                return None
            return None

        def fmt_hhmm(mins: int) -> str:
            h = (mins // 60) % 24
            m = mins % 60
            return f"{h:02d}:{m:02d}"

        curr_lat = float(start_pt.get("lat") if start_pt.get("lat") is not None else waypoints[0].get("lat", 0.0))
        curr_lng = float(start_pt.get("lng") if start_pt.get("lng") is not None else waypoints[0].get("lng", 0.0))

        start_mins = parse_hhmm(start_pt.get("departure_time") or start_pt.get("start_departure_time"))
        if start_mins is None:
            start_mins = 7 * 60 + 30

        lunch_enabled = start_pt.get("lunch_break_enabled")
        if lunch_enabled is None:
            lunch_enabled = False
        lunch_start = parse_hhmm(start_pt.get("lunch_break_start") or "11:30") if lunch_enabled else None
        lunch_end = parse_hhmm(start_pt.get("lunch_break_end") or "13:30") if lunch_enabled else None
        if lunch_start is not None and lunch_end is not None and lunch_start >= lunch_end:
            lunch_start = None
            lunch_end = None

        cursor_mins = start_mins
        now = datetime.now(timezone.utc)
        for wp in waypoints:
            w_lat = float(wp.get("lat", 0.0))
            w_lng = float(wp.get("lng", 0.0))
            leg_res = routing_service.get_osrm_single_leg_optimized((curr_lat, curr_lng), (w_lat, w_lng))
            if leg_res and leg_res.get("duration_seconds") is not None:
                dist_m = float(leg_res.get("distance_meters") or 0.0)
                dur_s = float(leg_res.get("duration_seconds") or 0.0)
            else:
                dist_m = routing_service._haversine(curr_lat, curr_lng, w_lat, w_lng) * 1.25
                dur_s = routing_service.calculate_vietnam_travel_duration_seconds(dist_m)
            travel_mins = max(1, round(dur_s / 60)) if dist_m > 50 else 0
            stay_mins = int(wp["visit_duration_minutes"]) if wp.get("visit_duration_minutes") is not None else (20 if str(wp.get("type", "")).upper() == "REST_STOP" else 0)

            if wp.get("is_visited") and wp.get("visited_at"):
                try:
                    vt = wp["visited_at"]
                    if isinstance(vt, str):
                        vt = datetime.fromisoformat(vt.replace("Z", "+00:00"))
                    if vt.tzinfo is None:
                        vt = vt.replace(tzinfo=timezone.utc)
                    vn_vt = vt.astimezone(timezone(timedelta(hours=7)))
                    arr_mins = vn_vt.hour * 60 + vn_vt.minute
                except Exception:
                    arr_mins = cursor_mins + travel_mins
                dep_mins = arr_mins + stay_mins
            else:
                earliest = cursor_mins + travel_mins
                pref_mins = parse_hhmm(wp.get("preferred_visit_time"))
                if pref_mins is not None:
                    arr_mins = pref_mins if earliest <= pref_mins else earliest
                else:
                    arr_mins = ((earliest + 4) // 5) * 5
                    if lunch_start is not None and lunch_end is not None:
                        if lunch_start <= arr_mins < lunch_end or (
                            arr_mins < lunch_end and (arr_mins + stay_mins) > (lunch_start + 15)
                        ):
                            arr_mins = lunch_end
                dep_mins = arr_mins + stay_mins

            arr_str = fmt_hhmm(arr_mins)
            dep_str = fmt_hhmm(dep_mins) if stay_mins > 0 else None
            await db.campaign_waypoints.update_one(
                {"_id": wp["_id"]},
                {"$set": {"estimated_arrival_time": arr_str, "departure_time": dep_str, "updated_at": now}},
            )
            cursor_mins = dep_mins
            curr_lat, curr_lng = w_lat, w_lng

    async def check_in(self, trip_id: str, checkin_data: CheckInRequest, max_distance: float = 200.0, actor_user: Optional[dict] = None) -> CheckInResponse:
        db = get_database()
        waypoint = await db.campaign_waypoints.find_one({
            "id": checkin_data.waypoint_id,
            "trip_id": trip_id,
            "is_deleted": {"$ne": True}
        })
        if not waypoint:
            waypoint = await db.waypoints.find_one({
                "id": checkin_data.waypoint_id,
                "trip_id": trip_id,
                "is_deleted": {"$ne": True}
            })

        if not waypoint:
            return CheckInResponse(success=False, waypoint=None, message="Không tìm thấy điểm dừng")

        if waypoint.get("is_visited"):
            waypoint.pop("_id", None)
            return CheckInResponse(
                success=False,
                waypoint=waypoint,
                message="Điểm dừng này đã được check-in trước đó"
            )

        # Quán ăn/dừng chân (REST_STOP) không yêu cầu giới hạn bán kính GPS 200m
        is_rest_stop = str(waypoint.get("type", "")).upper() == "REST_STOP"
        if checkin_data.lat and checkin_data.lng and not checkin_data.remote and not is_rest_stop:
            dist = calculate_distance(checkin_data.lat, checkin_data.lng, waypoint["lat"], waypoint["lng"])
            if dist > max_distance:
                waypoint.pop("_id", None)
                return CheckInResponse(
                    success=False,
                    waypoint=waypoint,
                    message=f"Bạn đang cách điểm đến {int(dist)}m. Vui lòng di chuyển đến gần trường (trong bán kính {int(max_distance)}m) để check-in!"
                )

        now = datetime.now(timezone.utc)
        visited_time = checkin_data.visited_at if checkin_data.visited_at else now
        
        await db.campaign_waypoints.update_one(
            {"id": checkin_data.waypoint_id},
            {"$set": {"is_visited": True, "visited_at": visited_time, "updated_at": now}}
        )
        await db.waypoints.update_one(
            {"id": checkin_data.waypoint_id},
            {"$set": {"is_visited": True, "visited_at": visited_time, "updated_at": now}}
        )

        current_lat = checkin_data.lat or waypoint["lat"]
        current_lng = checkin_data.lng or waypoint["lng"]
        await db.admission_trips.update_one(
            {"id": trip_id},
            {"$set": {"current_lat": current_lat, "current_lng": current_lng, "updated_at": now}}
        )

        # Giải pháp 1 (Counter Cache): Tăng biến đếm tổng số lần ghé vào bảng schools (O(1))
        school_id = waypoint.get("school_id")
        if school_id:
            await increment_school_visit(db, school_id, visited_time)

        updated_wp = await db.campaign_waypoints.find_one({"id": checkin_data.waypoint_id})
        if not updated_wp:
            updated_wp = await db.waypoints.find_one({"id": checkin_data.waypoint_id})
        if updated_wp:
            updated_wp.pop("_id", None)

        # Xóa cache next-hop để tính toán điểm đến tiếp theo ngay lập tức
        api_response_cache.clear_prefix(f"nexthop:{trip_id}")

        # Cập nhật lại giờ dự kiến cho các điểm dừng còn lại dựa trên giờ check-in thực tế
        try:
            await self.recalculate_trip_schedule(db, trip_id)
        except Exception as sched_err:
            logger.warning(f"Error recalculating schedule after check_in: {sched_err}")

        # Ghi nhật ký hệ thống: Check-in thực địa
        try:
            await log_trip_activity(
                action_type="CHECKIN_SESSION",
                session_title="Check-in thực địa",
                sub_action="CHECK_IN",
                sub_label="Check-in điểm dừng",
                description=f"Đoàn đã check-in làm việc tại '{updated_wp['name']}'",
                trip_id=trip_id,
                actor_user=actor_user,
                details={"waypoint_id": checkin_data.waypoint_id, "name": updated_wp["name"]}
            )
        except Exception as log_err:
            logger.warning(f"Error logging check_in: {log_err}")

        return CheckInResponse(
            success=True,
            waypoint=updated_wp,
            message=f"Đã check-in tại {updated_wp['name']}"
        )

    async def undo_check_in(self, trip_id: str, waypoint_id: str, actor_user: Optional[dict] = None) -> CheckInResponse:
        db = get_database()
        waypoint = await db.campaign_waypoints.find_one({"id": waypoint_id, "trip_id": trip_id})
        if not waypoint:
            waypoint = await db.waypoints.find_one({"id": waypoint_id, "trip_id": trip_id})

        if not waypoint:
            return CheckInResponse(success=False, waypoint=None, message="Không tìm thấy điểm dừng")

        if not waypoint.get("is_visited"):
            waypoint.pop("_id", None)
            return CheckInResponse(
                success=False,
                waypoint=waypoint,
                message="Điểm dừng này chưa được check-in"
            )

        now = datetime.now(timezone.utc)
        await db.campaign_waypoints.update_one(
            {"id": waypoint_id},
            {"$set": {"is_visited": False, "visited_at": None, "updated_at": now}}
        )
        await db.waypoints.update_one(
            {"id": waypoint_id},
            {"$set": {"is_visited": False, "visited_at": None, "updated_at": now}}
        )

        updated_wp = await db.campaign_waypoints.find_one({"id": waypoint_id})
        if not updated_wp:
            updated_wp = await db.waypoints.find_one({"id": waypoint_id})
        if updated_wp:
            updated_wp.pop("_id", None)

        # Giải pháp 1 (Counter Cache): Giảm biến đếm tổng số lần ghé vào bảng schools
        school_id = waypoint.get("school_id")
        if school_id:
            await decrement_school_visit(db, school_id)

        api_response_cache.clear_prefix(f"nexthop:{trip_id}")

        try:
            await self.recalculate_trip_schedule(db, trip_id)
        except Exception as sched_err:
            logger.warning(f"Error recalculating schedule after undo_check_in: {sched_err}")

        # Ghi nhật ký hệ thống: Hoàn tác check-in
        try:
            await log_trip_activity(
                action_type="CHECKIN_SESSION",
                session_title="Check-in thực địa",
                sub_action="UNDO_CHECK_IN",
                sub_label="Hoàn tác check-in",
                description=f"Đoàn đã hoàn tác check-in tại '{waypoint.get('name')}'",
                trip_id=trip_id,
                actor_user=actor_user,
                details={"waypoint_id": waypoint_id, "name": waypoint.get("name")}
            )
        except Exception as log_err:
            logger.warning(f"Error logging undo_check_in: {log_err}")

        return CheckInResponse(
            success=True,
            waypoint=updated_wp,
            message=f"Đã hoàn tác check-in tại {updated_wp['name']}"
        )

    async def get_unvisited_waypoints(self, trip_id: str) -> List[dict]:
        db = get_database()
        cursor = db.campaign_waypoints.find({
            "trip_id": trip_id,
            "is_visited": False,
            "is_deleted": {"$ne": True}
        }).sort("visit_order", 1)
        wps = await cursor.to_list(length=1000)
        if not wps:
            cursor2 = db.waypoints.find({
                "trip_id": trip_id,
                "is_visited": False,
                "is_deleted": {"$ne": True}
            }).sort("visit_order", 1)
            wps = await cursor2.to_list(length=1000)
        for w in wps:
            w.pop("_id", None)
        return wps

    async def reset_day(self, trip_id: str, current_lat: Optional[float] = None, current_lng: Optional[float] = None) -> Optional[dict]:
        db = get_database()
        trip = await db.admission_trips.find_one({"id": trip_id, "is_deleted": {"$ne": True}})
        if not trip:
            return None

        now = datetime.now(timezone.utc)
        update_dict = {"updated_at": now}
        if current_lat and current_lng:
            update_dict["current_lat"] = current_lat
            update_dict["current_lng"] = current_lng

        await db.admission_trips.update_one({"id": trip_id}, {"$set": update_dict})
        return await self.get_trip(trip_id)

    async def create_next_trip(self, trip_id: str, actor_user: Optional[dict] = None) -> Optional[dict]:
        """
        Tạo chuyến đi mới tiếp theo cho đợt tuyển sinh tiếp theo:
        - Nhân bản lộ trình gốc (các trường học mục tiêu)
        - Sinh mã chuyến mới tăng dần (ví dụ TRIP-XXXXXX-02 -> TRIP-XXXXXX-03)
        - Trạng thái 'assigned', tiến độ 0% sạch sẽ
        - Loại bỏ các quán ăn/điểm dừng chân của ngày cũ
        - Bảo lưu 100% chuyến đi và báo cáo cũ
        """
        db = get_database()
        old_trip = await db.admission_trips.find_one({"id": trip_id, "is_deleted": {"$ne": True}})
        if not old_trip:
            return None

        campaign_id = old_trip.get("campaign_id") or trip_id
        now = datetime.now(timezone.utc)
        vietnam_tz = timezone(timedelta(hours=7))
        today_str = datetime.now(vietnam_tz).strftime("%Y-%m-%d")

        # Đếm số chuyến đi đã có của chiến dịch này để sinh mã đợt tiếp theo
        count = await db.admission_trips.count_documents({"campaign_id": campaign_id, "is_deleted": {"$ne": True}})
        camp_code_prefix = campaign_id[:6].upper() if campaign_id else "IRS"
        new_trip_code = f"TRIP-{camp_code_prefix}-{count + 1:02d}"
        new_trip_id = str(uuid.uuid4())

        # Ưu tiên lấy danh sách điểm dừng thực tế từ campaign_waypoints (đã sắp xếp theo visit_order, loại bỏ điểm đã xóa)
        # Fallback về old_trip.destinations nếu chưa có campaign_waypoints
        old_wps = await db.campaign_waypoints.find(
            {"trip_id": trip_id, "is_deleted": {"$ne": True}}
        ).sort("visit_order", 1).to_list(length=1000)
        original_dests = old_wps if old_wps else old_trip.get("destinations", [])

        # Chỉ giữ các điểm dừng chính (bỏ REST_STOP cũ của ngày trước) và reset is_visited = False
        new_dests = []
        for d in original_dests:
            if str(d.get("type") or "").upper() == "REST_STOP":
                continue
            d_copy = dict(d)
            d_copy.pop("_id", None)
            orig_school_id = d.get("school_id") or d.get("id")
            d_copy["id"] = str(uuid.uuid4())
            d_copy["school_id"] = orig_school_id
            d_copy["is_visited"] = False
            d_copy["visited"] = False
            d_copy["visited_at"] = None
            d_copy["tickets_collected"] = 0
            d_copy["tickets"] = []
            d_copy["visit_logs"] = []
            d_copy["order"] = len(new_dests) + 1
            new_dests.append(d_copy)

        new_trip_name = old_trip.get("name", "Chuyến đi tuyển sinh")
        new_trip_doc = {
            "id": new_trip_id,
            "campaign_id": campaign_id,
            "name": new_trip_name,
            "trip_code": new_trip_code,
            "status": "assigned",
            "start_date": today_str,
            "end_date": today_str,
            "team": old_trip.get("team"),
            "current_lat": old_trip.get("start_point", {}).get("lat") if old_trip.get("start_point") else None,
            "current_lng": old_trip.get("start_point", {}).get("lng") if old_trip.get("start_point") else None,
            "destinations": new_dests,
            "start_point": old_trip.get("start_point"),
            "route_geometry": old_trip.get("route_geometry"),
            "polyline": old_trip.get("polyline"),
            "estimated_distance_km": old_trip.get("estimated_distance_km"),
            "estimated_duration_minutes": old_trip.get("estimated_duration_minutes"),
            "is_deleted": False,
            "created_at": now,
            "updated_at": now
        }
        await db.admission_trips.insert_one(new_trip_doc)

        # Tạo waypoints mới trong campaign_waypoints
        cw_docs = []
        for i, dest in enumerate(new_dests):
            cw_doc = {
                "id": dest["id"],
                "trip_id": new_trip_id,
                "campaign_id": campaign_id,
                "school_id": dest.get("school_id") or dest.get("id"),
                "name": dest.get("name") or f"Điểm dừng {i + 1}",
                "lat": float(dest.get("lat", 0.0)),
                "lng": float(dest.get("lng", 0.0)),
                "address": dest.get("address") or "",
                "type": dest.get("type") or "SCHOOL",
                "location_type": dest.get("location_type"),
                "visit_order": i + 1,
                "is_visited": False,
                "visited": False,
                "visited_at": None,
                "preferred_visit_time": dest.get("preferred_visit_time"),
                "visit_duration_minutes": dest.get("visit_duration_minutes") if dest.get("visit_duration_minutes") is not None else 0,
                "notes": dest.get("notes") or "",
                "visit_logs": [],
                "tickets": [],
                "assigned_staff": dest.get("assigned_staff") or [],
                "contact_name": dest.get("contact_name"),
                "contact_phone": dest.get("contact_phone"),
                "contact_email": dest.get("contact_email"),
                "is_deleted": False,
                "created_at": now,
                "updated_at": now
            }
            cw_docs.append(cw_doc)

        if cw_docs:
            await db.campaign_waypoints.insert_many(cw_docs)

        # Cập nhật campaign deployed_trip_id sang chuyến mới nhất
        if campaign_id:
            await db.campaigns.update_one(
                {"id": campaign_id},
                {"$set": {"deployed_trip_id": new_trip_id, "updated_at": now}}
            )

        try:
            await log_trip_activity(
                action_type="CREATE_NEXT_TRIP",
                session_title="Khởi tạo chuyến đi mới kế thừa lộ trình",
                sub_action="CLONE_TRIP",
                sub_label="Tạo chuyến đi mới",
                description=f"Đã tạo chuyến đi mới [{new_trip_code}] kế thừa từ lộ trình [{old_trip.get('trip_code')}]",
                trip_id=new_trip_id,
                trip_name=new_trip_name,
                trip_code=new_trip_code,
                actor_user=actor_user,
                details={"source_trip_id": trip_id, "source_trip_code": old_trip.get("trip_code")}
            )
        except Exception as log_err:
            logger.warning(f"Error logging create_next_trip: {log_err}")

        return await self.get_trip(new_trip_id)


trip_service = TripService()
