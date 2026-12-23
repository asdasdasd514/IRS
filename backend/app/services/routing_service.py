"""
Dynamic Next-Hop Routing Service
Thuật toán định tuyến bước kế tiếp động cho tuyển sinh
Uses SerpAPI for Google Maps data
"""

from typing import List, Optional, Tuple, Dict, Any
from app.core.config import settings
from app.core.cache import distance_matrix_cache, directions_cache
from app.schemas import NextHopCandidate, WaypointResponse
import logging
import math
import time
import polyline

logger = logging.getLogger(__name__)

TIME_THRESHOLD_SECONDS = 300
AUTO_CHECKIN_RADIUS_METERS = 50


class RoutingService:
    def __init__(self):
        self.serpapi_key = settings.SERPAPI_KEY
    
    async def get_osrm_single_source_table(
        self,
        origin: Tuple[float, float],
        targets: List[Tuple[float, float]]
    ) -> Optional[List[float]]:
        """
        Tính toán khoảng cách đường bộ 1-đến-N (từ vị trí hiện tại đến toàn bộ danh sách mục tiêu)
        chỉ bằng 1 request async duy nhất qua OSRM Table Service (sources=0).
        Giảm số lần gọi HTTP từ N xuống 1, không block event loop của FastAPI.
        """
        if not targets:
            return []

        # Cache key làm tròn 3 chữ số thập phân (~100m) để hấp thụ GPS jitter
        cache_key = "val_source0:" + f"{round(origin[0], 3)},{round(origin[1], 3)};" + ";".join(
            f"{round(p[0], 3)},{round(p[1], 3)}" for p in targets
        )
        cached = distance_matrix_cache.get(cache_key)
        if cached is not None:
            return cached

        # 1. Ưu tiên Valhalla sources_to_targets (OSM mới nhất, chặn phà/đò)
        try:
            import httpx
            val_payload = {
                "sources": [{"lat": float(origin[0]), "lon": float(origin[1])}],
                "targets": [{"lat": float(p[0]), "lon": float(p[1])} for p in targets],
                "costing": "auto",
                "costing_options": {"auto": {"use_ferry": 0.0}},
                "units": "km",
            }
            async with httpx.AsyncClient(timeout=4.0) as client:
                v_resp = await client.post(
                    "https://valhalla1.openstreetmap.de/sources_to_targets",
                    json=val_payload,
                    headers={"User-Agent": "IRS-Admissions-App/1.0"},
                )
                if v_resp.status_code == 200:
                    v_data = v_resp.json()
                    rows = v_data.get("sources_to_targets") or []
                    if rows and isinstance(rows[0], list):
                        dist_list = [
                            float(cell["distance"]) * 1000.0
                            if isinstance(cell, dict) and cell.get("distance") is not None
                            else None
                            for cell in rows[0]
                        ]
                        if any(d is not None for d in dist_list):
                            distance_matrix_cache.set(cache_key, dist_list, ttl=600)
                            return dist_list
        except Exception as ve:
            logger.debug(f"Valhalla single-source table skipped, falling back to OSRM: {ve}")

        # 2. Fallback sang OSRM
        try:
            import httpx
            coords_str = f"{origin[1]},{origin[0]};" + ";".join(f"{p[1]},{p[0]}" for p in targets)
            url = f"http://router.project-osrm.org/table/v1/driving/{coords_str}?sources=0&annotations=distance"

            async with httpx.AsyncClient(timeout=2.5) as client:
                resp = await client.get(url, headers={"User-Agent": "IRS-Admissions-App/1.0"})
                if resp.status_code == 200:
                    data = resp.json()
                    if data.get("code") == "Ok" and "distances" in data and len(data["distances"]) > 0:
                        row = data["distances"][0]
                        dist_list = [float(d) if d is not None else None for d in row[1:]]
                        distance_matrix_cache.set(cache_key, dist_list, ttl=600)
                        return dist_list
        except Exception as e:
            logger.debug(f"OSRM Table single-source skipped: {e}")
        return None

    async def find_next_hop(
        self,
        current_lat: float,
        current_lng: float,
        unvisited_waypoints: List[Any]
    ) -> Tuple[Optional[NextHopCandidate], List[NextHopCandidate]]:
        if not unvisited_waypoints:
            return None, []

        candidates = []
        target_coords: List[Tuple[float, float]] = []
        parsed_wps = []

        for wp in unvisited_waypoints:
            try:
                lat = float(wp.get("lat") if isinstance(wp, dict) else getattr(wp, "lat", 0.0))
                lng = float(wp.get("lng") if isinstance(wp, dict) else getattr(wp, "lng", 0.0))
                parsed_wps.append((wp, lat, lng))
                target_coords.append((lat, lng))
            except Exception as e:
                logger.warning(f"Error parsing waypoint {wp}: {e}")

        if not parsed_wps:
            return None, []

        # 1. Gọi 1 request duy nhất tới OSRM Table Service cho tất cả các điểm cùng lúc (non-blocking)
        osrm_distances = await self.get_osrm_single_source_table((current_lat, current_lng), target_coords)

        for idx, (wp, lat, lng) in enumerate(parsed_wps):
            try:
                dist_m = None
                if osrm_distances and idx < len(osrm_distances) and osrm_distances[idx] is not None:
                    dist_m = float(osrm_distances[idx])
                
                # Fallback nhanh nếu OSRM không khả dụng hoặc timeout:
                if dist_m is None or dist_m <= 0:
                    dist_m = self._haversine(current_lat, current_lng, lat, lng) * 1.25

                dur_s = self.calculate_vietnam_travel_duration_seconds(dist_m)
                dist_txt = f"{dist_m / 1000:.1f} km" if dist_m >= 1000 else f"{int(dist_m)} m"
                dur_txt = self._format_duration_text(dur_s)

                wp_resp = WaypointResponse.model_validate(wp) if not isinstance(wp, WaypointResponse) else wp
                candidate = NextHopCandidate(
                    waypoint=wp_resp,
                    duration_seconds=dur_s,
                    duration_text=dur_txt,
                    distance_meters=int(dist_m),
                    distance_text=dist_txt,
                    is_recommended=False
                )
                candidates.append(candidate)
            except Exception as e:
                logger.warning(f"Error computing candidate for waypoint {wp}: {e}")

        if not candidates:
            return None, []

        # Tối ưu hóa thứ tự: Tôn trọng kế hoạch lộ trình đã định (visit_order hoặc preferred_visit_time)
        def get_itinerary_priority(c: NextHopCandidate):
            wp = c.waypoint
            wp_type = getattr(wp, "type", None)
            if wp_type is None and isinstance(wp, dict):
                wp_type = wp.get("type")
            elif hasattr(wp, "model_dump"):
                wp_type = wp.model_dump().get("type")
            if hasattr(wp_type, "value"):
                wp_type = wp_type.value

            # Điểm dừng chân / Quán ăn (REST_STOP) được ưu tiên hàng đầu để xe rẽ vào ăn uống ngay lập tức (lên đỏ)
            is_rest_stop = 0 if str(wp_type).upper() == "REST_STOP" else 1

            # 1. Giờ hẹn đến trường (preferred_visit_time)
            time_mins = None
            pref_time = getattr(wp, "preferred_visit_time", None) or (wp.model_dump().get("preferred_visit_time") if hasattr(wp, "model_dump") else None)
            if pref_time and isinstance(pref_time, str) and ":" in pref_time:
                try:
                    parts = pref_time.strip().split(":")
                    time_mins = int(parts[0]) * 60 + int(parts[1])
                except Exception:
                    time_mins = None

            # 2. Thứ tự ghé thăm đã phân bổ (visit_order)
            order = getattr(wp, "visit_order", None)
            if order is None or order <= 0:
                order = 9999

            has_time = 0 if time_mins is not None else 1
            time_val = time_mins if time_mins is not None else 9999

            return (is_rest_stop, has_time, time_val, order, c.distance_meters)

        has_planned_schedule = any(
            (getattr(c.waypoint, "visit_order", 0) or 0) > 0 or getattr(c.waypoint, "preferred_visit_time", None)
            for c in candidates
        )

        if has_planned_schedule:
            candidates.sort(key=get_itinerary_priority)
        else:
            candidates.sort(key=lambda x: x.distance_meters + x.duration_seconds * 10)

        recommended = candidates[0]
        recommended.is_recommended = True
        alternatives = candidates[1:]

        return recommended, alternatives
    
    async def _get_distance_matrix(
        self,
        origin_lat: float,
        origin_lng: float,
        destinations: List[Any]
    ) -> List[NextHopCandidate]:
        candidates = []
        
        for wp in destinations:
            try:
                lat = wp.get("lat") if isinstance(wp, dict) else wp.lat
                lng = wp.get("lng") if isinstance(wp, dict) else wp.lng
                wp_name = wp.get("name") if isinstance(wp, dict) else wp.name
                
                # Cache key làm tròn 4 chữ số thập phân (~11m sai số) để hạn chế trượt cache do rung lắc GPS
                cache_key = f"{round(origin_lat, 4)},{round(origin_lng, 4)}->{round(lat, 4)},{round(lng, 4)}"
                results = distance_matrix_cache.get(cache_key)
                
                if results is None:
                    # Dùng Haversine fallback tính khoảng cách an toàn, không tốn credit SerpAPI
                    dist_m = self._haversine(origin_lat, origin_lng, lat, lng) * 1.25
                    dur_s = self.calculate_vietnam_travel_duration_seconds(dist_m)
                    results = {
                        "directions": [{
                            "duration": dur_s,
                            "distance": dist_m
                        }]
                    }
                    distance_matrix_cache.set(cache_key, results, ttl=600)
                else:
                    logger.info(f"⚡ [Cache Hit Distance Matrix]: {cache_key}")
                
                if "directions" in results and len(results["directions"]) > 0:
                    direction = results["directions"][0]
                    duration_raw = direction.get("duration", "N/A")
                    distance_raw = direction.get("distance", "N/A")
                    
                    if isinstance(duration_raw, (int, float)):
                        duration_seconds = int(duration_raw)
                        hours = duration_seconds // 3600
                        minutes = (duration_seconds % 3600) // 60
                        duration_text = f"{hours} giờ {minutes} phút" if hours > 0 else f"{minutes} phút"
                    else:
                        duration_text = str(duration_raw) if duration_raw else "N/A"
                        duration_seconds = self._parse_duration(duration_text)
                    
                    if isinstance(distance_raw, (int, float)):
                        distance_meters = int(distance_raw)
                        distance_text = f"{distance_meters / 1000:.1f} km" if distance_meters >= 1000 else f"{distance_meters} m"
                    else:
                        distance_text = str(distance_raw) if distance_raw else "N/A"
                        distance_meters = self._parse_distance(distance_text)
                    
                    wp_resp = WaypointResponse.model_validate(wp) if not isinstance(wp, WaypointResponse) else wp
                    candidate = NextHopCandidate(
                        waypoint=wp_resp,
                        duration_seconds=duration_seconds,
                        duration_text=duration_text,
                        distance_meters=distance_meters,
                        distance_text=distance_text,
                        is_recommended=False
                    )
                    candidates.append(candidate)
                else:
                    distance = self._haversine(origin_lat, origin_lng, lat, lng)
                    duration_seconds = int(distance / (30 * 1000 / 3600))
                    wp_resp = WaypointResponse.model_validate(wp) if not isinstance(wp, WaypointResponse) else wp
                    candidate = NextHopCandidate(
                        waypoint=wp_resp,
                        duration_seconds=duration_seconds,
                        duration_text=f"{duration_seconds // 60} phút",
                        distance_meters=int(distance),
                        distance_text=f"{distance / 1000:.1f} km",
                        is_recommended=False
                    )
                    candidates.append(candidate)
                    
            except Exception as e:
                logger.warning(f"Error fetching directions for waypoint: {e}")
                lat = wp.get("lat") if isinstance(wp, dict) else wp.lat
                lng = wp.get("lng") if isinstance(wp, dict) else wp.lng
                distance = self._haversine(origin_lat, origin_lng, lat, lng)
                duration_seconds = int(distance / (30 * 1000 / 3600))
                wp_resp = WaypointResponse.model_validate(wp) if not isinstance(wp, WaypointResponse) else wp
                candidate = NextHopCandidate(
                    waypoint=wp_resp,
                    duration_seconds=duration_seconds,
                    duration_text=f"{duration_seconds // 60} phút",
                    distance_meters=int(distance),
                    distance_text=f"{distance / 1000:.1f} km",
                    is_recommended=False
                )
                candidates.append(candidate)
        
        return candidates
    
    def _parse_duration(self, duration_text: str) -> int:
        try:
            total_seconds = 0
            if "giờ" in duration_text or "tiếng" in duration_text:
                parts = duration_text.lower().replace("tiếng", "giờ").split("giờ")
                hours = int(''.join(filter(str.isdigit, parts[0])))
                total_seconds += hours * 3600
                if len(parts) > 1 and "phút" in parts[1]:
                    minutes = int(''.join(filter(str.isdigit, parts[1])))
                    total_seconds += minutes * 60
            elif "phút" in duration_text:
                minutes = int(''.join(filter(str.isdigit, duration_text)))
                total_seconds = minutes * 60
            else:
                total_seconds = int(''.join(filter(str.isdigit, duration_text))) * 60
            return total_seconds
        except:
            return 0
    
    def _parse_distance(self, distance_text: str) -> int:
        try:
            distance_text = distance_text.lower().replace(",", ".")
            if "km" in distance_text:
                km = float(''.join(c for c in distance_text.split("km")[0] if c.isdigit() or c == '.'))
                return int(km * 1000)
            elif "m" in distance_text:
                meters = float(''.join(c for c in distance_text.split("m")[0] if c.isdigit() or c == '.'))
                return int(meters)
            else:
                return 0
        except:
            return 0
    
    def _haversine(self, lat1: float, lng1: float, lat2: float, lng2: float) -> float:
        R = 6371000
        phi1, phi2 = math.radians(lat1), math.radians(lat2)
        dphi = math.radians(lat2 - lat1)
        dlambda = math.radians(lng2 - lng1)
        
        a = math.sin(dphi/2)**2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda/2)**2
        c = 2 * math.atan2(math.sqrt(a), math.sqrt(1-a))
        return R * c
    
    def _apply_selection_logic(self, candidates: List[NextHopCandidate]) -> NextHopCandidate:
        if len(candidates) < 2:
            return candidates[0]
        best = candidates[0]
        for candidate in candidates[1:]:
            time_diff = candidate.duration_seconds - best.duration_seconds
            if (time_diff <= TIME_THRESHOLD_SECONDS and candidate.distance_meters < best.distance_meters):
                best = candidate
        return best
    
    async def _find_next_hop_haversine(
        self,
        current_lat: float,
        current_lng: float,
        waypoints: List[Any]
    ) -> Tuple[Optional[NextHopCandidate], List[NextHopCandidate]]:
        candidates = []
        for wp in waypoints:
            lat = wp.get("lat") if isinstance(wp, dict) else wp.lat
            lng = wp.get("lng") if isinstance(wp, dict) else wp.lng
            distance = self._haversine(current_lat, current_lng, lat, lng)
            duration_seconds = int(distance / (30 * 1000 / 3600))
            
            wp_resp = WaypointResponse.model_validate(wp) if not isinstance(wp, WaypointResponse) else wp
            candidate = NextHopCandidate(
                waypoint=wp_resp,
                duration_seconds=duration_seconds,
                duration_text=f"{duration_seconds // 60} phút",
                distance_meters=int(distance),
                distance_text=f"{distance / 1000:.1f} km",
                is_recommended=False
            )
            candidates.append(candidate)
        
        candidates.sort(key=lambda x: x.distance_meters)
        if candidates:
            candidates[0].is_recommended = True
            return candidates[0], candidates[1:]
        return None, []
    
    def check_auto_checkin(
        self,
        current_lat: float,
        current_lng: float,
        waypoint_lat: float,
        waypoint_lng: float,
        radius_meters: int = AUTO_CHECKIN_RADIUS_METERS
    ) -> bool:
        distance = self._haversine(current_lat, current_lng, waypoint_lat, waypoint_lng)
        return distance <= radius_meters
    
    @staticmethod
    def _osrm_route_uses_ferry(route: dict) -> bool:
        for leg in route.get("legs") or []:
            for step in leg.get("steps") or []:
                if (step.get("mode") or "").lower() == "ferry":
                    return True
        return False

    def get_osrm_multi_route(self, points: List[Tuple[float, float]]) -> Optional[dict]:
        """
        Truy vấn định tuyến đường bộ thực tế qua OSRM (Open Source Routing Machine).
        points: [(lat, lng), ...]
        Returns: {
            "distance_meters": float,
            "duration_seconds": int,
            "duration_text": str,
            "route_geometry": List[List[float]], # [[lat, lng], ...]
            "polyline": str,
            "legs": List[dict]
        }
        """
        if len(points) < 2:
            return None
        
        cache_key = "multi_v4:" + ";".join(f"{round(p[0], 4)},{round(p[1], 4)}" for p in points)
        cached = directions_cache.get(cache_key)
        if cached is not None:
            return cached

        # 1. Ưu tiên Valhalla (OpenStreetMap mới nhất) để đồng bộ hoàn toàn giữa lúc tạo chiến dịch và lúc triển khai
        try:
            import urllib.request
            import json

            val_body: Dict[str, Any] = {
                "locations": [{"lat": float(p[0]), "lon": float(p[1])} for p in points],
                "costing": "auto",
                "costing_options": {"auto": {"use_ferry": 0.0}},
                "units": "km",
            }
            if len(points) == 2:
                val_body["alternates"] = 2

            val_payload = json.dumps(val_body).encode("utf-8")
            val_req = urllib.request.Request(
                "https://valhalla1.openstreetmap.de/route",
                data=val_payload,
                headers={
                    "Content-Type": "application/json",
                    "User-Agent": "IRS-Admissions-App/1.0",
                },
                method="POST",
            )
            with urllib.request.urlopen(val_req, timeout=8) as val_resp:
                val_data = json.loads(val_resp.read().decode())

            candidate_trips = []
            if isinstance(val_data.get("trip"), dict):
                candidate_trips.append(val_data["trip"])
            for alt in val_data.get("alternates") or []:
                if isinstance(alt, dict) and isinstance(alt.get("trip"), dict):
                    candidate_trips.append(alt["trip"])

            # Chọn phương án ngắn nhất (đồng bộ với tiêu chí sắp xếp tuyến chính ở Triển khai)
            best_trip = None
            best_dist = float("inf")
            for t in candidate_trips:
                t_legs = t.get("legs") or []
                t_dist = float((t.get("summary") or {}).get("length", 0.0)) * 1000.0
                if t_legs and t_dist > 0 and t_dist < best_dist:
                    best_dist = t_dist
                    best_trip = t

            val_legs = (best_trip or {}).get("legs") or []
            if best_trip and val_legs:
                dist_m = best_dist
                all_coords: List[List[float]] = []
                processed_legs = []

                for leg_idx, leg in enumerate(val_legs):
                    leg_dist = float((leg.get("summary") or {}).get("length", 0.0)) * 1000.0
                    leg_dur = self.calculate_vietnam_travel_duration_seconds(leg_dist)
                    shape = leg.get("shape") or ""
                    leg_coords = [[float(lat), float(lng)] for lat, lng in polyline.decode(shape, 6)] if shape else []
                    for pt in leg_coords:
                        if not all_coords or all_coords[-1] != pt:
                            all_coords.append(pt)

                    processed_legs.append({
                        "leg_index": leg_idx,
                        "distance_meters": leg_dist,
                        "duration_seconds": leg_dur,
                        "distance_text": f"{leg_dist / 1000:.1f} km" if leg_dist >= 1000 else f"{int(leg_dist)} m",
                        "duration_text": self._format_duration_text(leg_dur),
                        "geometry": leg_coords,
                    })

                if len(all_coords) >= 2 and dist_m > 0:
                    total_dur_s = self.calculate_vietnam_travel_duration_seconds(dist_m)
                    res = {
                        "distance_meters": dist_m,
                        "duration_seconds": total_dur_s,
                        "duration_text": self._format_duration_text(total_dur_s),
                        "route_geometry": all_coords,
                        "polyline": polyline.encode(all_coords),
                        "legs": processed_legs,
                    }
                    directions_cache.set(cache_key, res, ttl=300)
                    return res
        except Exception as e:
            logger.warning(f"Valhalla multi-route skipped, falling back to OSRM: {e}")

        # 2. Fallback sang OSRM nếu Valhalla không khả dụng
        try:
            import urllib.request
            import json

            # OSRM expects {lng},{lat}
            coords_str = ";".join(f"{p[1]},{p[0]}" for p in points)
            url = f"http://router.project-osrm.org/route/v1/driving/{coords_str}?overview=full&geometries=geojson&steps=true&alternatives=true"
            req = urllib.request.Request(url, headers={"User-Agent": "IRS-Admissions-App/1.0"})
            
            with urllib.request.urlopen(req, timeout=8) as resp:
                data = json.loads(resp.read().decode())
            
            raw_routes = data.get("routes") or []
            if not raw_routes:
                return None
            
            non_ferry_routes = [r for r in raw_routes if not self._osrm_route_uses_ferry(r)]
            route = (non_ferry_routes or raw_routes)[0]
            dist_m = float(route.get("distance", 0.0))
            
            # Convert [lng, lat] GeoJSON to [lat, lng] for Leaflet
            coords = [[c[1], c[0]] for c in route.get("geometry", {}).get("coordinates", [])]
            encoded = polyline.encode(coords) if coords else ""
            
            # Vận tốc lái xe thực tế theo mô hình giao thông Việt Nam
            total_dur_s = self.calculate_vietnam_travel_duration_seconds(dist_m)
            
            # Xử lý từng chặng (legs) với tọa độ chi tiết của từng chặng
            processed_legs = []
            for leg_idx, leg in enumerate(route.get("legs", [])):
                leg_dist = float(leg.get("distance", 0.0))
                leg_dur = self.calculate_vietnam_travel_duration_seconds(leg_dist)
                
                # Trích xuất tọa độ chi tiết của chặng từ steps
                leg_coords = []
                for step in leg.get("steps", []):
                    for c in step.get("geometry", {}).get("coordinates", []):
                        pt = [c[1], c[0]]
                        if not leg_coords or leg_coords[-1] != pt:
                            leg_coords.append(pt)
                
                processed_legs.append({
                    "leg_index": leg_idx,
                    "distance_meters": leg_dist,
                    "duration_seconds": leg_dur,
                    "distance_text": f"{leg_dist / 1000:.1f} km" if leg_dist >= 1000 else f"{int(leg_dist)} m",
                    "duration_text": self._format_duration_text(leg_dur),
                    "geometry": leg_coords
                })
            
            res = {
                "distance_meters": dist_m,
                "duration_seconds": total_dur_s,
                "duration_text": self._format_duration_text(total_dur_s),
                "route_geometry": coords,
                "polyline": encoded,
                "legs": processed_legs
            }
            directions_cache.set(cache_key, res, ttl=300)
            return res
        except Exception as e:
            logger.warning(f"Error fetching route from OSRM: {e}")
            return None

    def get_osrm_table_matrix(self, points: List[Tuple[float, float]]) -> Optional[dict]:
        """
        Lấy ma trận khoảng cách đường bộ thực tế (mét) và thời gian (giây) giữa tất cả các điểm
        bằng 1 request duy nhất qua OSRM Table Service.
        points: [(lat, lng), ...]
        """
        if len(points) < 2:
            return None

        cache_key = "val_table_v2:" + ";".join(f"{round(p[0], 4)},{round(p[1], 4)}" for p in points)
        cached = distance_matrix_cache.get(cache_key)
        if cached is not None:
            return cached

        # 1. Ưu tiên Valhalla sources_to_targets (OSM mới nhất, chặn phà/đò)
        try:
            import urllib.request
            import json

            locs = [{"lat": float(p[0]), "lon": float(p[1])} for p in points]
            val_payload = json.dumps({
                "sources": locs,
                "targets": locs,
                "costing": "auto",
                "costing_options": {"auto": {"use_ferry": 0.0}},
                "units": "km",
            }).encode("utf-8")
            val_req = urllib.request.Request(
                "https://valhalla1.openstreetmap.de/sources_to_targets",
                data=val_payload,
                headers={"Content-Type": "application/json", "User-Agent": "IRS-Admissions-App/1.0"},
                method="POST",
            )
            with urllib.request.urlopen(val_req, timeout=8) as val_resp:
                val_data = json.loads(val_resp.read().decode())

            rows = val_data.get("sources_to_targets") or []
            if rows and len(rows) == len(points):
                distances = []
                durations = []
                for r_idx, row in enumerate(rows):
                    d_row = []
                    t_row = []
                    for c_idx, cell in enumerate(row):
                        if isinstance(cell, dict) and cell.get("distance") is not None:
                            dist_m = float(cell["distance"]) * 1000.0
                        elif r_idx == c_idx:
                            dist_m = 0.0
                        else:
                            # Nếu Valhalla không nối được cặp này trong matrix -> ước lượng Haversine * 1.3 để không bao giờ trả None
                            dist_m = self._haversine(
                                points[r_idx][0], points[r_idx][1],
                                points[c_idx][0], points[c_idx][1],
                            ) * 1.3
                        d_row.append(dist_m)
                        t_row.append(self.calculate_vietnam_travel_duration_seconds(dist_m))
                    distances.append(d_row)
                    durations.append(t_row)
                res = {"distances": distances, "durations": durations}
                distance_matrix_cache.set(cache_key, res, ttl=600)
                return res
        except Exception as ve:
            logger.warning(f"Valhalla table matrix skipped, falling back to OSRM: {ve}")

        # 2. Fallback sang OSRM
        try:
            import urllib.request
            import json

            coords_str = ";".join(f"{p[1]},{p[0]}" for p in points)
            url = f"http://router.project-osrm.org/table/v1/driving/{coords_str}?annotations=distance,duration"
            req = urllib.request.Request(url, headers={"User-Agent": "IRS-Admissions-App/1.0"})

            with urllib.request.urlopen(req, timeout=8) as resp:
                data = json.loads(resp.read().decode())

            if data.get("code") == "Ok" and "distances" in data:
                res = {
                    "distances": data["distances"],
                    "durations": data.get("durations", [])
                }
                distance_matrix_cache.set(cache_key, res, ttl=600)
                return res
        except Exception as e:
            logger.warning(f"Error calling OSRM Table API: {e}")
        return None

    def solve_tsp_optimal_sequence(
        self,
        start_point: Tuple[float, float],
        destinations: List[Dict[str, Any]],
        dist_matrix: List[List[float]]
    ) -> List[int]:
        """
        Tìm thứ tự ghé thăm tối ưu toàn cục (0-indexed destinations) dựa trên ma trận khoảng cách đường bộ.
        - Tự động tôn trọng thứ tự ưu tiên (priority).
        - Nếu số điểm đến <= 8: Kiểm tra toàn bộ hoán vị (Brute-Force Permutations) để tìm lời giải tối ưu 100%.
        - Nếu số điểm đến > 8: Sử dụng thuật toán Nearest Neighbor kết hợp 2-Opt heuristic.
        """
        import itertools
        n = len(destinations)
        if n <= 1:
            return list(range(n))

        def get_priority(d: Dict[str, Any]) -> int:
            p = d.get("priority")
            if p is not None:
                try:
                    val = int(p)
                    if val > 0:
                        return val
                except (ValueError, TypeError):
                    pass
            return 999999

        # Kiểm tra xem có ràng buộc priority không
        priorities = [get_priority(d) for d in destinations]
        has_different_priorities = len(set(priorities)) > 1

        if n <= 8:
            best_perm = None
            min_score = float("inf")

            for perm in itertools.permutations(range(1, n + 1)):
                # Tính tổng quãng đường đường bộ thực tế: Start -> perm[0] -> perm[1] -> ...
                total_dist = float(dist_matrix[0][perm[0]] or 0.0)
                for i in range(len(perm) - 1):
                    total_dist += float(dist_matrix[perm[i]][perm[i + 1]] or 0.0)

                # Tie-breaker nhẹ theo priority: nếu quãng đường bằng nhau, ưu tiên thứ tự priority
                priority_penalty = 0.0
                if has_different_priorities:
                    for idx_in_perm, p_node in enumerate(perm):
                        priority_penalty += priorities[p_node - 1] * (idx_in_perm + 1) * 0.01

                score = total_dist + priority_penalty

                if score < min_score:
                    min_score = score
                    best_perm = perm

            if best_perm is not None:
                return [idx - 1 for idx in best_perm]

        # Heuristic 2-opt cho trường hợp nhiều điểm (> 8)
        # Bắt đầu bằng Nearest Neighbor
        unvisited = list(range(1, n + 1))
        curr = 0
        tour = []
        while unvisited:
            next_node = min(unvisited, key=lambda x: dist_matrix[curr][x])
            tour.append(next_node)
            unvisited.remove(next_node)
            curr = next_node

        # 2-Opt optimization
        improved = True
        while improved:
            improved = False
            for i in range(len(tour) - 1):
                for j in range(i + 1, len(tour)):
                    prev_node = 0 if i == 0 else tour[i - 1]
                    next_node = tour[j + 1] if j + 1 < len(tour) else None

                    cur_dist = dist_matrix[prev_node][tour[i]]
                    if next_node:
                        cur_dist += dist_matrix[tour[j]][next_node]

                    new_dist = dist_matrix[prev_node][tour[j]]
                    if next_node:
                        new_dist += dist_matrix[tour[i]][next_node]

                    if new_dist < cur_dist - 1e-4:
                        tour[i:j + 1] = reversed(tour[i:j + 1])
                        improved = True
                        break
                if improved:
                    break

        return [idx - 1 for idx in tour]

    def get_osrm_trip_optimal_order(
        self,
        start_point: Tuple[float, float],
        destinations: List[Tuple[float, float]]
    ) -> Optional[List[int]]:
        """
        Sử dụng OSRM Trip API (TSP solver) để tìm thứ tự ghé thăm tối ưu theo đường bộ thực tế.
        Trả về danh sách index tối ưu của destinations (0-indexed).
        start_point là điểm cố định đầu tiên (source=first).
        """
        if not destinations:
            return None

        try:
            import urllib.request
            import json

            # Build coords: start_point + all destinations
            all_points = [start_point] + list(destinations)
            coords_str = ";".join(f"{p[1]},{p[0]}" for p in all_points)

            # source=first: cố định điểm xuất phát, roundtrip=false: không quay về
            url = (
                f"http://router.project-osrm.org/trip/v1/driving/{coords_str}"
                f"?source=first&roundtrip=false&geometries=geojson&overview=full"
            )
            req = urllib.request.Request(url, headers={"User-Agent": "IRS-Admissions-App/1.0"})

            with urllib.request.urlopen(req, timeout=10) as resp:
                data = json.loads(resp.read().decode())

            if data.get("code") != "Ok" or not data.get("trips"):
                logger.warning(f"OSRM Trip API returned non-OK: {data.get('code')}")
                return None

            # waypoints chứa thứ tự tối ưu (waypoint_index) cho mỗi điểm
            waypoints = data.get("waypoints", [])
            if not waypoints or len(waypoints) != len(all_points):
                return None

            # Tạo mapping: trip_index -> original_index
            # waypoints[i].waypoint_index = vị trí trong trip tối ưu
            trip_order = sorted(range(len(waypoints)), key=lambda i: waypoints[i].get("waypoint_index", i))

            # Bỏ start_point (index 0), trả về thứ tự destination (original index - 1)
            dest_order = [idx - 1 for idx in trip_order if idx > 0]

            logger.info(f"🗺️ [OSRM Trip TSP]: Thứ tự tối ưu destinations = {dest_order}")
            return dest_order

        except Exception as e:
            logger.warning(f"Error calling OSRM Trip API: {e}")
            return None

    def get_osrm_pairwise_distance(self, lat1: float, lng1: float, lat2: float, lng2: float) -> Optional[float]:
        """
        Lấy khoảng cách đường bộ thực tế (mét) giữa 2 điểm qua OSRM Route API.
        Dùng cho Dynamic Next-Hop khi OSRM Trip API thất bại.
        """
        cache_key = f"val_dist:{round(lat1, 4)},{round(lng1, 4)}->{round(lat2, 4)},{round(lng2, 4)}"
        cached = distance_matrix_cache.get(cache_key)
        if cached is not None:
            return cached

        # 1. Ưu tiên Valhalla
        try:
            import urllib.request
            import json

            val_payload = json.dumps({
                "locations": [{"lat": float(lat1), "lon": float(lng1)}, {"lat": float(lat2), "lon": float(lng2)}],
                "costing": "auto",
                "costing_options": {"auto": {"use_ferry": 0.0}},
                "units": "km",
            }).encode("utf-8")
            val_req = urllib.request.Request(
                "https://valhalla1.openstreetmap.de/route",
                data=val_payload,
                headers={"Content-Type": "application/json", "User-Agent": "IRS-Admissions-App/1.0"},
                method="POST",
            )
            with urllib.request.urlopen(val_req, timeout=5) as val_resp:
                val_data = json.loads(val_resp.read().decode())
            length_km = (val_data.get("trip") or {}).get("summary", {}).get("length")
            if length_km is not None:
                dist_m = float(length_km) * 1000.0
                distance_matrix_cache.set(cache_key, dist_m, ttl=600)
                return dist_m
        except Exception as ve:
            logger.debug(f"Valhalla pairwise distance skipped, falling back to OSRM: {ve}")

        # 2. Fallback sang OSRM
        try:
            import urllib.request
            import json

            coords_str = f"{lng1},{lat1};{lng2},{lat2}"
            url = f"http://router.project-osrm.org/route/v1/driving/{coords_str}?overview=false"
            req = urllib.request.Request(url, headers={"User-Agent": "IRS-Admissions-App/1.0"})

            with urllib.request.urlopen(req, timeout=5) as resp:
                data = json.loads(resp.read().decode())

            if data.get("routes"):
                dist_m = float(data["routes"][0].get("distance", 0.0))
                distance_matrix_cache.set(cache_key, dist_m, ttl=600)
                return dist_m
        except Exception as e:
            logger.warning(f"Error fetching OSRM pairwise distance: {e}")

        return None

    def calculate_vietnam_travel_duration_seconds(self, distance_meters: float) -> int:
        """
        Tính thời gian di chuyển đơn điệu tăng (piecewise additive) theo điều kiện giao thông Việt Nam:
        - 0  -> 5 km  (nội thị, nhiều ngã tư đèn đỏ): 25 km/h
        - 5  -> 20 km (trục chính đô thị):            35 km/h
        - 20 -> 50 km (quốc lộ / tỉnh lộ liên huyện): 45 km/h
        - > 50 km     (quốc lộ / cao tốc liên tỉnh):  55 km/h
        Đảm bảo 100% đi xa hơn luôn tốn nhiều thời gian hơn (không bị nhảy cóc ngược).
        """
        if distance_meters <= 0:
            return 0
        dist_km = distance_meters / 1000.0
        total_hours = 0.0

        seg1 = min(dist_km, 5.0)
        total_hours += seg1 / 25.0

        if dist_km > 5.0:
            seg2 = min(dist_km - 5.0, 15.0)
            total_hours += seg2 / 35.0

        if dist_km > 20.0:
            seg3 = min(dist_km - 20.0, 30.0)
            total_hours += seg3 / 45.0

        if dist_km > 50.0:
            seg4 = dist_km - 50.0
            total_hours += seg4 / 55.0

        return max(60, int(round(total_hours * 3600.0)))

    def _format_duration_text(self, duration_seconds: int) -> str:
        if duration_seconds < 60:
            return "1 phút"
        minutes = round(duration_seconds / 60)
        if minutes < 60:
            return f"{minutes} phút"
        hours = minutes // 60
        rem_mins = minutes % 60
        if rem_mins == 0:
            return f"{hours} giờ"
        return f"{hours} giờ {rem_mins} phút"

    def get_osrm_single_leg_optimized(
        self,
        p1: Tuple[float, float],
        p2: Tuple[float, float]
    ) -> Optional[dict]:
        """
        Tính toán lộ trình độc lập cho 1 chặng từ p1 -> p2 qua OSRM Driving Engine.
        Áp dụng tổng quát cho mọi cặp tọa độ trên toàn quốc:
        - Gọi OSRM routing với alternatives=true để lấy các phương án đường đi thực tế.
        - Tối ưu hóa lựa chọn tuyến đường chính (đại lộ/quốc lộ lớn) có thời gian và quãng đường ngắn nhất.
        - Hiệu chỉnh thời gian di chuyển chuẩn xác theo vận tốc giao thông Việt Nam (~30 km/h thay vì vận tốc châu Âu 62 km/h của OSRM demo).
        """
        lat1, lng1 = p1
        lat2, lng2 = p2

        cache_key = f"single_leg_v7:{round(lat1, 4)},{round(lng1, 4)}->{round(lat2, 4)},{round(lng2, 4)}"
        cached = directions_cache.get(cache_key)
        if cached is not None:
            return cached

        # 1. Ưu tiên Valhalla (OpenStreetMap mới nhất) để đồng bộ 100% giữa tạo chiến dịch & triển khai
        try:
            import urllib.request
            import json

            val_payload = json.dumps({
                "locations": [{"lat": float(lat1), "lon": float(lng1)}, {"lat": float(lat2), "lon": float(lng2)}],
                "costing": "auto",
                "costing_options": {"auto": {"use_ferry": 0.0}},
                "alternates": 2,
                "units": "km",
            }).encode("utf-8")
            val_req = urllib.request.Request(
                "https://valhalla1.openstreetmap.de/route",
                data=val_payload,
                headers={"Content-Type": "application/json", "User-Agent": "IRS-Admissions-App/1.0"},
                method="POST",
            )
            with urllib.request.urlopen(val_req, timeout=8) as val_resp:
                val_data = json.loads(val_resp.read().decode())

            candidate_trips = []
            if isinstance(val_data.get("trip"), dict):
                candidate_trips.append(val_data["trip"])
            for alt in val_data.get("alternates") or []:
                if isinstance(alt, dict) and isinstance(alt.get("trip"), dict):
                    candidate_trips.append(alt["trip"])

            best_trip = None
            best_dist = float("inf")
            for t in candidate_trips:
                t_legs = t.get("legs") or []
                t_dist = float((t.get("summary") or {}).get("length", 0.0)) * 1000.0
                if t_legs and t_legs[0].get("shape") and t_dist > 0 and t_dist < best_dist:
                    best_dist = t_dist
                    best_trip = t

            if best_trip:
                legs = best_trip.get("legs") or []
                dist_m = best_dist
                coords = [[float(lat), float(lng)] for lat, lng in polyline.decode(legs[0]["shape"], 6)]
                if len(coords) >= 2 and dist_m > 0:
                    dur_s = self.calculate_vietnam_travel_duration_seconds(dist_m)
                    best_res = {
                        "distance_meters": dist_m,
                        "duration_seconds": dur_s,
                        "distance_text": f"{dist_m / 1000:.1f} km" if dist_m >= 1000 else f"{int(dist_m)} m",
                        "duration_text": self._format_duration_text(dur_s),
                        "geometry": coords,
                    }
                    directions_cache.set(cache_key, best_res, ttl=300)
                    return best_res
        except Exception as e:
            logger.warning(f"Valhalla single leg skipped, falling back to OSRM: {e}")

        # 2. Fallback sang OSRM nếu Valhalla không phản hồi
        try:
            import urllib.request
            import json

            # Gọi OSRM Driving Engine trực tiếp cho mọi cặp tọa độ bất kỳ (hoàn toàn tổng quát cho toàn quốc)
            url = f"http://router.project-osrm.org/route/v1/driving/{lng1},{lat1};{lng2},{lat2}?overview=full&geometries=geojson&steps=true&alternatives=true"
            req = urllib.request.Request(url, headers={"User-Agent": "IRS-Admissions-App/1.0"})

            with urllib.request.urlopen(req, timeout=8) as resp:
                data = json.loads(resp.read().decode())

            routes = data.get("routes", [])
            if routes:
                non_ferry = [r for r in routes if not self._osrm_route_uses_ferry(r)]
                routes = non_ferry or routes
                best_route = min(
                    routes,
                    key=lambda r: float(r.get("distance", 0.0)) + float(r.get("duration", 0.0)) * 10.0
                )
                dist_m = float(best_route.get("distance", 0.0))
                coords = [[c[1], c[0]] for c in best_route.get("geometry", {}).get("coordinates", [])]
                
                # Tính thời gian thực tế theo mô hình giao thông Việt Nam (tránh 34km mà 34 phút do OSRM mặc định vận tốc châu Âu)
                dur_s = self.calculate_vietnam_travel_duration_seconds(dist_m)

                best_res = {
                    "distance_meters": dist_m,
                    "duration_seconds": dur_s,
                    "distance_text": f"{dist_m / 1000:.1f} km" if dist_m >= 1000 else f"{int(dist_m)} m",
                    "duration_text": self._format_duration_text(dur_s),
                    "geometry": coords
                }

                directions_cache.set(cache_key, best_res, ttl=300)
                return best_res

        except Exception as e:
            logger.warning(f"Error fetching single leg route from OSRM: {e}")

        return None

    async def get_osrm_alternative_routes(
        self,
        origin: Tuple[float, float],
        dest: Tuple[float, float],
        max_alternatives: int = 3
    ) -> List[dict]:
        """
        Truy vấn OSRM lấy tối đa 3 phương án đường đi thực tế (tuyến chính + tuyến thay thế)
        từ vị trí hiện tại (origin) đến điểm trường mục tiêu (dest).
        Kèm tên trục đường chính (summary) để tài xế dễ chọn tuyến né kẹt xe.
        """
        lat1, lng1 = origin
        lat2, lng2 = dest
        try:
            import httpx
            url = (
                f"http://router.project-osrm.org/route/v1/driving/"
                f"{lng1},{lat1};{lng2},{lat2}"
                f"?overview=full&geometries=geojson&steps=true&alternatives={max_alternatives}"
            )
            async with httpx.AsyncClient(timeout=8.0) as client:
                resp = await client.get(url, headers={"User-Agent": "IRS-Admissions-App/1.0"})
                if resp.status_code != 200:
                    return []
                data = resp.json()

            raw_routes = data.get("routes") or []
            if not raw_routes:
                return []

            non_ferry_routes = [r for r in raw_routes if not self._osrm_route_uses_ferry(r)]
            raw_routes = non_ferry_routes or raw_routes

            # Sắp xếp tuyến tối ưu nhất lên đầu theo quãng đường + thời gian
            sorted_routes = sorted(
                raw_routes,
                key=lambda r: float(r.get("distance", 0.0)) + float(r.get("duration", 0.0)) * 10.0
            )[:max_alternatives]

            parsed_routes: List[dict] = []
            seen_signatures = set()

            for r in sorted_routes:
                dist_m = float(r.get("distance", 0.0))
                coords = [[c[1], c[0]] for c in r.get("geometry", {}).get("coordinates", [])]
                if len(coords) < 2:
                    continue

                # Trích xuất tên trục đường chính (summary) từ leg hoặc step dài nhất
                summary = ""
                legs = r.get("legs") or []
                if legs:
                    summary = (legs[0].get("summary") or "").strip()
                    if not summary:
                        steps = legs[0].get("steps") or []
                        longest_step = max(
                            (s for s in steps if (s.get("name") or "").strip()),
                            key=lambda s: float(s.get("distance", 0.0)),
                            default=None
                        )
                        if longest_step:
                            summary = (longest_step.get("name") or "").strip()

                # Khử trùng lặp nếu 2 tuyến giống hệt nhau về quãng đường & trục đường
                sig = (round(dist_m, -1), summary.lower())
                if sig in seen_signatures:
                    continue
                seen_signatures.add(sig)

                dur_s = self.calculate_vietnam_travel_duration_seconds(dist_m)
                encoded = polyline.encode(coords)
                idx = len(parsed_routes)
                label = "Tuyến tối ưu" if idx == 0 else f"Tuyến thay thế {idx}"

                parsed_routes.append({
                    "index": idx,
                    "label": label,
                    "summary": summary,
                    "distance_meters": int(round(dist_m)),
                    "distance_text": f"{dist_m / 1000:.1f} km" if dist_m >= 1000 else f"{int(dist_m)} m",
                    "duration_seconds": dur_s,
                    "duration_text": self._format_duration_text(dur_s),
                    "route_geometry": coords,
                    "polyline": encoded,
                    "is_recommended": idx == 0
                })

            return parsed_routes
        except Exception as e:
            logger.warning(f"Error fetching alternative routes from OSRM: {e}")
            return []

    async def get_valhalla_alternative_routes(
        self,
        origin: Tuple[float, float],
        dest: Tuple[float, float],
        max_alternatives: int = 3
    ) -> List[dict]:
        """
        Truy vấn Valhalla (OpenStreetMap cập nhật mới nhất) lấy tối đa 3 phương án đường đi thực tế
        (tuyến chính + tối đa 2 tuyến thay thế) từ origin -> dest.
        """
        lat1, lng1 = origin
        lat2, lng2 = dest
        try:
            import httpx
            payload = {
                "locations": [
                    {"lat": lat1, "lon": lng1},
                    {"lat": lat2, "lon": lng2},
                ],
                "costing": "auto",
                "costing_options": {"auto": {"use_ferry": 0.0}},
                "alternates": max(0, max_alternatives - 1),
                "units": "km",
            }
            async with httpx.AsyncClient(timeout=8.0) as client:
                resp = await client.post(
                    "https://valhalla1.openstreetmap.de/route",
                    json=payload,
                    headers={"User-Agent": "IRS-Admissions-App/1.0"},
                )
                if resp.status_code != 200:
                    return []
                data = resp.json()

            raw_trips = []
            if isinstance(data.get("trip"), dict):
                raw_trips.append(data["trip"])
            for alt in data.get("alternates") or []:
                if isinstance(alt, dict) and isinstance(alt.get("trip"), dict):
                    raw_trips.append(alt["trip"])

            if not raw_trips:
                return []

            parsed_routes: List[dict] = []
            seen_signatures = set()

            for trip in raw_trips:
                summary_obj = trip.get("summary") or {}
                dist_m = float(summary_obj.get("length", 0.0)) * 1000.0
                if dist_m <= 0:
                    continue

                legs = trip.get("legs") or []
                coords: List[List[float]] = []
                road_summary = ""

                if legs:
                    leg0 = legs[0]
                    shape = leg0.get("shape") or ""
                    if shape:
                        # Valhalla sử dụng polyline6 (precision=6)
                        decoded = polyline.decode(shape, 6)
                        coords = [[float(lat), float(lng)] for lat, lng in decoded]

                    # Lấy tên trục đường chính từ maneuver dài nhất có street_names
                    maneuvers = leg0.get("maneuvers") or []
                    best_len = -1.0
                    for m in maneuvers:
                        names = m.get("street_names") or []
                        m_len = float(m.get("length", 0.0))
                        if names and m_len > best_len:
                            best_len = m_len
                            road_summary = str(names[0]).strip()

                if len(coords) < 2:
                    continue

                sig = (round(dist_m, -1), road_summary.lower())
                if sig in seen_signatures:
                    continue
                seen_signatures.add(sig)

                dur_s = self.calculate_vietnam_travel_duration_seconds(dist_m)
                # Mã hóa lại theo polyline5 tiêu chuẩn cho Frontend (@mapbox/polyline)
                encoded_p5 = polyline.encode(coords)
                idx = len(parsed_routes)
                label = "Tuyến tối ưu" if idx == 0 else f"Tuyến thay thế {idx}"

                parsed_routes.append({
                    "index": idx,
                    "label": label,
                    "summary": road_summary,
                    "distance_meters": int(round(dist_m)),
                    "distance_text": f"{dist_m / 1000:.1f} km" if dist_m >= 1000 else f"{int(dist_m)} m",
                    "duration_seconds": dur_s,
                    "duration_text": self._format_duration_text(dur_s),
                    "route_geometry": coords,
                    "polyline": encoded_p5,
                    "is_recommended": idx == 0,
                })

                if len(parsed_routes) >= max_alternatives:
                    break

            # Sắp xếp tuyến ngắn & tối ưu nhất lên đầu, đồng bộ lại index và label
            parsed_routes.sort(key=lambda r: r["distance_meters"])
            for i, r in enumerate(parsed_routes):
                r["index"] = i
                r["label"] = "Tuyến tối ưu" if i == 0 else f"Tuyến thay thế {i}"
                r["is_recommended"] = i == 0

            return parsed_routes
        except Exception as e:
            logger.warning(f"Error fetching alternative routes from Valhalla OSM: {e}")
            return []

    async def get_directions(
        self,
        origin_lat: float,
        origin_lng: float,
        dest_lat: float,
        dest_lng: float
    ) -> Optional[dict]:
        # Cache key làm tròn 3 chữ số thập phân (~100m) để hấp thụ GPS jitter và tăng tối đa tỷ lệ trúng cache
        cache_key = f"dir_v3:{round(origin_lat, 3)},{round(origin_lng, 3)}->{round(dest_lat, 3)},{round(dest_lng, 3)}"
        cached_result = directions_cache.get(cache_key)
        if cached_result is not None:
            logger.info(f"⚡ [Cache Hit Directions]: {cache_key}")
            return cached_result

        # 1. Ưu tiên Valhalla (dữ liệu OpenStreetMap mới nhất, hỗ trợ tới 3 tuyến)
        alt_routes = await self.get_valhalla_alternative_routes(
            (origin_lat, origin_lng),
            (dest_lat, dest_lng),
            max_alternatives=3
        )

        # 2. Fallback sang OSRM (alternatives=3) nếu Valhalla không phản hồi
        if not alt_routes:
            alt_routes = await self.get_osrm_alternative_routes(
                (origin_lat, origin_lng),
                (dest_lat, dest_lng),
                max_alternatives=3
            )

        if alt_routes:
            primary = alt_routes[0]
            direction_result = {
                "polyline": primary["polyline"],
                "route_geometry": primary["route_geometry"],
                "duration_text": primary["duration_text"],
                "distance_text": primary["distance_text"],
                "summary": primary.get("summary", ""),
                "routes": alt_routes,
                "steps": []
            }
            # Lưu cache 15 phút (900 giây)
            directions_cache.set(cache_key, direction_result, ttl=900)
            return direction_result

        # 2. Fallback về hàm OSRM cơ bản nếu call alternatives thất bại
        osrm_res = self.get_osrm_multi_route([(origin_lat, origin_lng), (dest_lat, dest_lng)])
        if osrm_res:
            dist_txt = f"{osrm_res['distance_meters'] / 1000:.1f} km" if osrm_res['distance_meters'] >= 1000 else f"{int(osrm_res['distance_meters'])} m"
            fallback_route = {
                "index": 0,
                "label": "Tuyến tối ưu",
                "summary": "",
                "distance_meters": int(round(osrm_res["distance_meters"])),
                "distance_text": dist_txt,
                "duration_seconds": osrm_res["duration_seconds"],
                "duration_text": osrm_res["duration_text"],
                "route_geometry": osrm_res["route_geometry"],
                "polyline": osrm_res["polyline"],
                "is_recommended": True
            }
            direction_result = {
                "polyline": osrm_res["polyline"],
                "route_geometry": osrm_res["route_geometry"],
                "duration_text": osrm_res["duration_text"],
                "distance_text": dist_txt,
                "summary": "",
                "routes": [fallback_route],
                "steps": []
            }
            directions_cache.set(cache_key, direction_result, ttl=900)
            return direction_result

        return None

    def plan_dynamic_next_hop_route(
        self,
        start_point: Dict[str, float],
        destinations: List[Dict[str, Any]]
    ) -> Tuple[List[Dict[str, Any]], float, int, List[List[float]], str, str]:
        """
        Thuật toán Định tuyến Bước Kế tiếp Động (Dynamic Next-Hop Routing) cho Tuyển sinh:
        - Tối ưu hóa thứ tự ghé thăm trường theo hàm mục tiêu Next-Hop.
        - Tích hợp động cơ đường bộ OSRM: vẽ đường uốn lượn thực tế như Google Maps.
        - Tính thời gian di chuyển chuẩn xác theo vận tốc giao thông Việt Nam (~25.5 km/h).
        - KHÔNG cộng dồn thời gian tư vấn 45 phút vào thời gian di chuyển.
        
        Output:
            Tuple[ordered_destinations, total_distance_meters, total_duration_seconds, route_geometry, polyline, duration_text]
        """
        if not destinations:
            return [], 0.0, 0, [], "", "0 phút"

        unvisited = list(destinations)
        ordered = []
        curr_lat, curr_lng = start_point["lat"], start_point["lng"]

        def get_dest_priority(dest_dict: Dict[str, Any]) -> int:
            p = dest_dict.get("priority")
            if p is not None:
                try:
                    val = int(p)
                    if val > 0:
                        return val
                except (ValueError, TypeError):
                    pass
            return 999999

        def get_dest_time_minutes(dest_dict: Dict[str, Any]) -> Optional[int]:
            t = dest_dict.get("preferred_visit_time") or dest_dict.get("preferred_time")
            if t and isinstance(t, str):
                parts = t.strip().split(":")
                if len(parts) >= 2:
                    try:
                        return int(parts[0]) * 60 + int(parts[1])
                    except (ValueError, TypeError):
                        pass
            return None

        # 1. Xác định thứ tự các điểm dừng (Destination Ordering)
        # Phân loại: Điểm có cài đặt khung giờ ghé thăm (timed) và điểm linh hoạt (flexible)
        timed_dests = [d for d in destinations if get_dest_time_minutes(d) is not None]
        flexible_dests = [d for d in destinations if get_dest_time_minutes(d) is None]

        if timed_dests:
            # Nếu người dùng có cài đặt khung giờ ghé thăm:
            # BẮT BUỘC tôn trọng mốc thời gian của người dùng theo trình tự thời gian trong ngày
            # (ví dụ: ĐH Gia Định 06:30 sáng phải đi trước, ĐH Bình Dương 16:30 chiều phải đi sau)
            timed_ordered = sorted(timed_dests, key=lambda d: get_dest_time_minutes(d))

            if not flexible_dests:
                ordered = [dict(d) for d in timed_ordered]
            else:
                # Nếu có thêm các điểm linh hoạt (không cài giờ):
                # Chèn các điểm linh hoạt vào vị trí tối ưu cự ly nhất (Cheapest Insertion)
                curr_route = [dict(d) for d in timed_ordered]
                flex_unvisited = list(flexible_dests)

                while flex_unvisited:
                    min_p = min(get_dest_priority(d) for d in flex_unvisited)
                    flex_pool = [d for d in flex_unvisited if get_dest_priority(d) == min_p]

                    best_dest = None
                    best_insert_pos = len(curr_route)
                    min_extra_dist = float("inf")

                    for flex_cand in flex_pool:
                        f_lat, f_lng = flex_cand.get("lat", 0.0), flex_cand.get("lng", 0.0)
                        f_stay = int(flex_cand["visit_duration_minutes"]) if flex_cand.get("visit_duration_minutes") is not None else 0

                        for pos in range(len(curr_route) + 1):
                            prev_lat = start_point["lat"] if pos == 0 else curr_route[pos - 1].get("lat", 0.0)
                            prev_lng = start_point["lng"] if pos == 0 else curr_route[pos - 1].get("lng", 0.0)

                            if pos == len(curr_route):
                                extra_dist = self._haversine(prev_lat, prev_lng, f_lat, f_lng)
                            else:
                                next_item = curr_route[pos]
                                next_lat = next_item.get("lat", 0.0)
                                next_lng = next_item.get("lng", 0.0)
                                next_time = get_dest_time_minutes(next_item)

                                # Kiểm tra khe thời gian hợp lệ để không gây chồng giờ / lùi giờ
                                d_prev_f = self._haversine(prev_lat, prev_lng, f_lat, f_lng) * 1.25
                                d_f_next = self._haversine(f_lat, f_lng, next_lat, next_lng) * 1.25
                                t_prev_f = max(1, round(self.calculate_vietnam_travel_duration_seconds(d_prev_f) / 60))
                                t_f_next = max(1, round(self.calculate_vietnam_travel_duration_seconds(d_f_next) / 60))

                                if next_time is not None:
                                    if pos == 0:
                                        # Chèn trước điểm hẹn đầu tiên: yêu cầu xuất phát không sớm hơn 05:30
                                        req_start = next_time - t_f_next - f_stay - t_prev_f
                                        if req_start < 5 * 60 + 30:
                                            continue
                                    else:
                                        prev_item = curr_route[pos - 1]
                                        prev_time = get_dest_time_minutes(prev_item)
                                        if prev_time is not None:
                                            prev_stay = int(prev_item["visit_duration_minutes"]) if prev_item.get("visit_duration_minutes") is not None else 0
                                            prev_dep = prev_time + prev_stay
                                            if prev_dep + t_prev_f + f_stay + t_f_next > next_time:
                                                continue

                                dist_before = self._haversine(prev_lat, prev_lng, next_lat, next_lng)
                                dist_after = (
                                    self._haversine(prev_lat, prev_lng, f_lat, f_lng)
                                    + self._haversine(f_lat, f_lng, next_lat, next_lng)
                                )
                                extra_dist = dist_after - dist_before

                            if extra_dist < min_extra_dist:
                                min_extra_dist = extra_dist
                                best_dest = flex_cand
                                best_insert_pos = pos

                    if best_dest:
                        curr_route.insert(best_insert_pos, dict(best_dest))
                        flex_unvisited.remove(best_dest)
                    else:
                        # Không có khe giữa phù hợp -> xếp nối tiếp vào cuối lộ trình
                        curr_route.append(dict(flex_pool[0]))
                        flex_unvisited.remove(flex_pool[0])

                ordered = curr_route
        else:
            # Nếu KHÔNG có trường nào cài giờ cụ thể (Linh hoạt hoàn toàn):
            # Tối ưu hóa toàn cục cự ly ngắn nhất theo ma trận đường bộ OSRM (Global TSP Road Solver)
            all_matrix_pts = [(curr_lat, curr_lng)] + [(d.get("lat", 0.0), d.get("lng", 0.0)) for d in unvisited]
            matrix_res = self.get_osrm_table_matrix(all_matrix_pts)

            if matrix_res and matrix_res.get("distances"):
                dist_matrix = matrix_res["distances"]
                optimal_indices = self.solve_tsp_optimal_sequence((curr_lat, curr_lng), unvisited, dist_matrix)
                logger.info(f"✅ [OSRM Table Matrix TSP]: Thứ tự tối ưu toàn cục = {optimal_indices}")
                ordered = [dict(unvisited[i]) for i in optimal_indices]
            else:
                # Fallback 1: OSRM Trip API (TSP solver)
                dest_coords = [(d.get("lat", 0.0), d.get("lng", 0.0)) for d in unvisited]
                optimal_order = self.get_osrm_trip_optimal_order((curr_lat, curr_lng), dest_coords)

                if optimal_order is not None and len(optimal_order) == len(unvisited):
                    logger.info(f"✅ [OSRM Trip TSP]: Thứ tự tối ưu = {optimal_order}")
                    ordered = [dict(unvisited[i]) for i in optimal_order]
                else:
                    # Fallback 2: OSRM pairwise distance greedy
                    remaining = list(unvisited)
                    c_lat, c_lng = curr_lat, curr_lng

                    while remaining:
                        best_dest = None
                        best_dist = float("inf")

                        for dest in remaining:
                            d_lat = dest.get("lat", 0.0)
                            d_lng = dest.get("lng", 0.0)

                            road_dist = self.get_osrm_pairwise_distance(c_lat, c_lng, d_lat, d_lng)
                            dist_m = road_dist if road_dist is not None else self._haversine(c_lat, c_lng, d_lat, d_lng) * 1.3

                            if dist_m < best_dist:
                                best_dist = dist_m
                                best_dest = dest

                        if best_dest:
                            ordered.append(dict(best_dest))
                            remaining.remove(best_dest)
                            c_lat = best_dest.get("lat", 0.0)
                            c_lng = best_dest.get("lng", 0.0)
                        else:
                            break

        # 2. Định tuyến từng chặng độc lập & Tính toán tiến trình thời gian đơn điệu (không lùi giờ)
        total_distance = 0.0
        total_duration = 0
        all_route_coords = []

        curr_pt = (start_point["lat"], start_point["lng"])

        def format_clock(minutes: int) -> str:
            h = (minutes // 60) % 24
            m = minutes % 60
            return f"{h:02d}:{m:02d}"

        # Tính trước toàn bộ các chặng để xác định chính xác Giờ xuất phát khuyến nghị
        computed_legs = []
        for dest in ordered:
            target_pt = (dest["lat"], dest["lng"])
            leg_res = self.get_osrm_single_leg_optimized(curr_pt, target_pt)
            if leg_res and leg_res.get("geometry"):
                leg_dist = leg_res["distance_meters"]
                leg_dur = leg_res["duration_seconds"]
                leg_geom = leg_res["geometry"]
                leg_dist_txt = leg_res["distance_text"]
                leg_dur_txt = leg_res["duration_text"]
            else:
                leg_dist = self._haversine(curr_pt[0], curr_pt[1], target_pt[0], target_pt[1]) * 1.25
                leg_dur = self.calculate_vietnam_travel_duration_seconds(leg_dist)
                leg_geom = [[curr_pt[0], curr_pt[1]], [target_pt[0], target_pt[1]]]
                leg_dist_txt = f"{leg_dist / 1000:.1f} km"
                leg_dur_txt = self._format_duration_text(leg_dur)
            computed_legs.append((leg_dist, leg_dur, leg_geom, leg_dist_txt, leg_dur_txt))
            curr_pt = target_pt

        # Xác định giờ xuất phát:
        # - Ưu tiên giờ xuất phát người dùng chọn (start_point.departure_time)
        # - Nếu không có và điểm đầu có cài giờ hẹn -> tính ngược: Giờ hẹn điểm 1 - Thời gian chạy chặng 1
        # - Mặc định 07:30 sáng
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

        custom_start_mins = parse_hhmm(start_point.get("departure_time") or start_point.get("start_departure_time"))

        lunch_enabled = start_point.get("lunch_break_enabled")
        if lunch_enabled is None:
            lunch_enabled = False
        lunch_start_mins = parse_hhmm(start_point.get("lunch_break_start") or "11:30") if lunch_enabled else None
        lunch_end_mins = parse_hhmm(start_point.get("lunch_break_end") or "13:30") if lunch_enabled else None
        if lunch_start_mins is not None and lunch_end_mins is not None and lunch_start_mins >= lunch_end_mins:
            lunch_start_mins = None
            lunch_end_mins = None

        if custom_start_mins is not None:
            start_dep_mins = custom_start_mins
        elif ordered and get_dest_time_minutes(ordered[0]) is not None:
            first_user_time = get_dest_time_minutes(ordered[0])
            first_travel_mins = max(1, round(computed_legs[0][1] / 60))
            start_dep_mins = max(0, first_user_time - first_travel_mins)
        else:
            start_dep_mins = 7 * 60 + 30  # Mặc định 07:30 sáng

        start_departure_str = format_clock(start_dep_mins)
        current_time_cursor = start_dep_mins

        for idx, dest in enumerate(ordered):
            leg_dist, leg_dur, leg_geom, leg_dist_txt, leg_dur_txt = computed_legs[idx]
            stay_mins = int(dest["visit_duration_minutes"]) if dest.get("visit_duration_minutes") is not None else 0
            travel_mins = max(1, round(leg_dur / 60))
            earliest_arrival = current_time_cursor + travel_mins
            user_set_time = get_dest_time_minutes(dest)

            if user_set_time is not None:
                if earliest_arrival <= user_set_time:
                    arrival_mins = user_set_time
                    is_conflict = False
                else:
                    # Không thể tới sớm hơn thời gian chạy xe thực tế -> giữ giờ thực tế & đánh dấu trễ hẹn
                    arrival_mins = earliest_arrival
                    is_conflict = True
                # Giữ nguyên giờ hẹn người dùng nhập trong preferred_visit_time
                dest["preferred_visit_time"] = dest.get("preferred_visit_time") or format_clock(user_set_time)
            else:
                # Điểm linh hoạt: làm tròn lên mốc 5 phút cho lịch trình gọn đẹp, KHÔNG ghi đè preferred_visit_time
                arrival_mins = ((earliest_arrival + 4) // 5) * 5
                # Tự động né giờ nghỉ trưa nếu bật
                if lunch_start_mins is not None and lunch_end_mins is not None:
                    if lunch_start_mins <= arrival_mins < lunch_end_mins or (
                        arrival_mins < lunch_end_mins and (arrival_mins + stay_mins) > (lunch_start_mins + 15)
                    ):
                        arrival_mins = lunch_end_mins
                is_conflict = False
                dest["preferred_visit_time"] = None

            departure_mins = arrival_mins + stay_mins

            dest["distance_meters"] = leg_dist
            dest["duration_seconds"] = leg_dur
            dest["distance_text"] = leg_dist_txt
            dest["duration_text"] = leg_dur_txt
            dest["leg_geometry"] = leg_geom
            dest["order"] = idx + 1
            dest["visit_duration_minutes"] = stay_mins
            dest["estimated_arrival_time"] = format_clock(arrival_mins)
            dest["departure_time"] = format_clock(departure_mins) if stay_mins > 0 else None
            dest["start_departure_time"] = start_departure_str
            dest["is_schedule_conflict"] = is_conflict
            dest["overflow_next_day"] = departure_mins >= 24 * 60

            # Cập nhật con trỏ thời gian (luôn tiến tới, không bao giờ lùi)
            current_time_cursor = departure_mins

            total_distance += leg_dist
            total_duration += leg_dur

            if not all_route_coords:
                all_route_coords.extend(leg_geom)
            else:
                if leg_geom:
                    all_route_coords.extend(leg_geom[1:] if leg_geom[0] == all_route_coords[-1] else leg_geom)

        encoded_polyline = polyline.encode(all_route_coords) if len(all_route_coords) >= 2 else ""
        duration_text = self._format_duration_text(total_duration)

        return ordered, total_distance, total_duration, all_route_coords, encoded_polyline, duration_text


routing_service = RoutingService()

