import React, { useEffect, useCallback, useState, useMemo, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, RefreshCw, MapPin, Menu, Utensils, Search, X, QrCode, StickyNote } from 'lucide-react';
import polyline from '@mapbox/polyline';

import { MapView, BottomSheet, WaypointInfoModal, TripAuditHistoryModal, QuickNoteModal } from '../../components';
import { Portal } from '../../components/common/Portal';
import { tripApi, ticketApi, reportApi } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { useWatchPosition } from '../../hooks';
import { calculateDistance, formatDistance, buildGoogleMapsDirectionsUrl, getGoogleMapsPlaceUrl } from '../../utils';
import type { Waypoint } from '../../types';

export const TripMapPage: React.FC = () => {
  const { tripId } = useParams<{ tripId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Tự động theo dõi GPS liên tục theo thời gian thực (Live Real-time GPS Tracking)
  const {
    location: geoLocation,
    error: geoError,
    refresh: refreshLocation
  } = useWatchPosition({
    enableHighAccuracy: true,
    timeout: 10000,
    maximumAge: 1000,
  });

  const {
    currentLocation,
    setCurrentLocation,
    nextHop,
    alternatives,
    setNextHop,
    bottomSheetExpanded,
    setBottomSheetExpanded,
    isLoadingNextHop,
    setIsLoadingNextHop,
  } = useAppStore();

  const [menuOpen, setMenuOpen] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showQuickNoteModal, setShowQuickNoteModal] = useState(false);
  const [showCreateNextTripModal, setShowCreateNextTripModal] = useState(false);
  const [checkInModalData, setCheckInModalData] = useState<{
    waypoint: Waypoint;
    distance: number;
    distanceText: string;
    isWithinRange: boolean;
  } | null>(null);
  const [route, setRoute] = useState<{ lat: number; lng: number }[] | null>(null);
  const [routeOptions, setRouteOptions] = useState<Array<{
    index: number;
    label: string;
    summary?: string;
    distance_meters: number;
    distance_text: string;
    duration_seconds: number;
    duration_text: string;
    points: { lat: number; lng: number }[];
  }>>([]);
  const [selectedRouteIndex, setSelectedRouteIndex] = useState<number>(0);
  const [showVisitedSheet, setShowVisitedSheet] = useState(false);
  const [waypointTickets, setWaypointTickets] = useState<Record<string, number>>({});
  const [centerTrigger, setCenterTrigger] = useState(0);

  // Nearby places (temp markers)
  const [nearbyPlaces, setNearbyPlaces] = useState<Array<{
    place_id: string;
    name: string;
    address: string;
    lat: number;
    lng: number;
    rating?: number;
    reviews?: number;
    type?: string;
    dist_to_route_m?: number;
    dist_to_route_text?: string;
  }>>([]);
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false);
  const [showFoodSearch, setShowFoodSearch] = useState(false);
  const [foodQuery, setFoodQuery] = useState('');

  // Waypoint info modal
  const [selectedWaypoint, setSelectedWaypoint] = useState<Waypoint | null>(null);
  const [showWaypointModal, setShowWaypointModal] = useState(false);

  // Toast for undo check-in
  const [showUndoToast, setShowUndoToast] = useState(false);
  const [lastCheckedInWaypoint, setLastCheckedInWaypoint] = useState<Waypoint | null>(null);
  const [addSuccessToast, setAddSuccessToast] = useState<string | null>(null);
  const autoCheckedInRef = useRef<Set<string>>(new Set());

  // Fetch trip data
  const { data: trip, isLoading: tripLoading, refetch: refetchTrip } = useQuery({
    queryKey: ['trip', tripId],
    queryFn: () => tripApi.getTrip(tripId!),
    enabled: !!tripId,
    staleTime: 30000,
    refetchOnWindowFocus: false,
  });

  // Hỗ trợ hiển thị điểm dừng từ cả waypoints lẫn fallback destinations
  const rawWaypointsSource = useMemo(() => {
    if (trip?.waypoints && trip.waypoints.length > 0) {
      return trip.waypoints;
    }
    if ((trip as any)?.destinations && (trip as any).destinations.length > 0) {
      return (trip as any).destinations;
    }
    return [];
  }, [trip]);

  const isTripCompleted = trip?.status === 'completed';

  // Kiểm tra chiến dịch đã quá ngày kết thúc (end_date < hôm nay theo giờ VN UTC+7)
  const { isCampaignExpired, campaignEndDateDisplay } = useMemo(() => {
    const rawEnd = (trip as any)?.campaign_end_date || (trip as any)?.end_date;
    if (!rawEnd || typeof rawEnd !== 'string') {
      return { isCampaignExpired: false, campaignEndDateDisplay: '' };
    }
    const endDateStr = rawEnd.trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endDateStr)) {
      return { isCampaignExpired: false, campaignEndDateDisplay: '' };
    }
    const nowVn = new Date(Date.now() + 7 * 3600 * 1000);
    const todayVnStr = nowVn.toISOString().slice(0, 10);
    const [y, m, d] = endDateStr.split('-');
    return {
      isCampaignExpired: todayVnStr > endDateStr,
      campaignEndDateDisplay: `${d}/${m}/${y}`,
    };
  }, [trip]);

  const displayWaypoints = useMemo(() => {
    return rawWaypointsSource
      .map((waypoint: any, index: number) => {
        const lat = Number(waypoint.lat ?? waypoint.latitude);
        const lng = Number(waypoint.lng ?? waypoint.longitude);

        return {
          ...waypoint,
          id: waypoint.id || `waypoint-${index}`,
          name: waypoint.name || `Điểm dừng ${index + 1}`,
          lat,
          lng,
          type: waypoint.type || 'SCHOOL',
          visit_order: waypoint.visit_order || waypoint.order || (index + 1),
          is_visited: isTripCompleted ? true : Boolean(waypoint.is_visited || waypoint.visited),
        };
      })
      .filter((waypoint: any) => Number.isFinite(waypoint.lat) && Number.isFinite(waypoint.lng))
      .sort((a: any, b: any) => (a.visit_order || 0) - (b.visit_order || 0));
  }, [rawWaypointsSource, isTripCompleted]);

  // Giải mã toàn bộ tuyến đường tổng thể (Trip Route Polyline)
  const tripRoute = useMemo(() => {
    const t = trip as any;
    if (t?.route_geometry && Array.isArray(t.route_geometry) && t.route_geometry.length > 1) {
      return t.route_geometry.map((pt: any) => ({
        lat: Number(pt[0]),
        lng: Number(pt[1])
      }));
    }
    if (t?.polyline) {
      try {
        const decoded = polyline.decode(t.polyline);
        return decoded.map((pt: [number, number]) => ({ lat: pt[0], lng: pt[1] }));
      } catch (e) {
        console.error('Error decoding trip polyline:', e);
      }
    }
    return undefined;
  }, [trip]);

  const mapName = trip?.name || (trip as (typeof trip & { title?: string }) | undefined)?.title || 'Bản đồ chuyến đi';

  // Reset state when trip changes
  useEffect(() => {
    setRoute(null);
    setNextHop(null, []);
  }, [tripId, setNextHop]);

  // Cập nhật vị trí GPS trực tiếp vào store khi có tín hiệu
  useEffect(() => {
    if (geoLocation) {
      setCurrentLocation(geoLocation);
    }
  }, [geoLocation, setCurrentLocation]);

  // Khởi tạo vị trí mặc định nếu chưa bật GPS
  useEffect(() => {
    if (!currentLocation && trip) {
      const t = trip as any;
      if (t.current_lat && t.current_lng) {
        setCurrentLocation({ lat: t.current_lat, lng: t.current_lng });
      } else if (t.start_point?.lat && t.start_point?.lng) {
        setCurrentLocation({ lat: t.start_point.lat, lng: t.start_point.lng });
      }
    }
  }, [trip, currentLocation, setCurrentLocation]);

  // Fetch next hop when location changes
  const fetchNextHop = useCallback(async () => {
    if (!tripId || !currentLocation) return;
    if (isTripCompleted) {
      setNextHop(null as any, []);
      setRoute(null);
      setRouteOptions([]);
      setSelectedRouteIndex(0);
      return;
    }

    setIsLoadingNextHop(true);
    try {
      const response = await tripApi.getNextHop(tripId, {
        current_lat: currentLocation.lat,
        current_lng: currentLocation.lng,
      });
      setNextHop(response.recommended, response.alternatives);

      // Fetch route (kèm các tuyến thay thế từ vị trí hiện tại -> điểm trường tiếp theo)
      if (response.recommended) {
        try {
          const routeData = await tripApi.getDirections(
            tripId,
            currentLocation.lat,
            currentLocation.lng,
            response.recommended.waypoint.lat,
            response.recommended.waypoint.lng
          );

          if (routeData?.routes && routeData.routes.length > 0) {
            const parsedOptions = routeData.routes
              .map((r, idx) => {
                let pts: { lat: number; lng: number }[] = [];
                if (Array.isArray(r.route_geometry) && r.route_geometry.length > 1) {
                  pts = r.route_geometry.map(([lat, lng]) => ({ lat, lng }));
                } else if (r.polyline) {
                  pts = polyline.decode(r.polyline).map(([lat, lng]: [number, number]) => ({ lat, lng }));
                }
                return {
                  index: typeof r.index === 'number' ? r.index : idx,
                  label: r.label || (idx === 0 ? 'Tuyến tối ưu' : `Tuyến thay thế ${idx}`),
                  summary: r.summary || '',
                  distance_meters: r.distance_meters,
                  distance_text: r.distance_text,
                  duration_seconds: r.duration_seconds,
                  duration_text: r.duration_text,
                  points: pts,
                };
              })
              .filter((r) => r.points.length > 1);

            if (parsedOptions.length > 0) {
              setRouteOptions(parsedOptions);
              setSelectedRouteIndex(parsedOptions[0].index);
              setRoute(parsedOptions[0].points);
            } else {
              setRouteOptions([]);
              setSelectedRouteIndex(0);
              setRoute([
                currentLocation,
                { lat: response.recommended.waypoint.lat, lng: response.recommended.waypoint.lng }
              ]);
            }
          } else if (routeData?.polyline) {
            const decoded = polyline.decode(routeData.polyline);
            const routePoints = decoded.map(([lat, lng]: [number, number]) => ({ lat, lng }));
            setRouteOptions([]);
            setSelectedRouteIndex(0);
            setRoute(routePoints);
          } else {
            // Fallback: straight line
            setRouteOptions([]);
            setSelectedRouteIndex(0);
            setRoute([
              currentLocation,
              { lat: response.recommended.waypoint.lat, lng: response.recommended.waypoint.lng }
            ]);
          }
        } catch (err) {
          console.error('Error fetching route:', err);
          setRouteOptions([]);
          setSelectedRouteIndex(0);
          setRoute([
            currentLocation,
            { lat: response.recommended.waypoint.lat, lng: response.recommended.waypoint.lng }
          ]);
        }
      } else {
        setRoute(null);
        setRouteOptions([]);
        setSelectedRouteIndex(0);
      }
    } catch (error) {
      console.error('Error fetching next hop:', error);
      setRoute(null);
      setRouteOptions([]);
      setSelectedRouteIndex(0);
    } finally {
      setIsLoadingNextHop(false);
    }
  }, [tripId, currentLocation, setIsLoadingNextHop, setNextHop, isTripCompleted]);

  // Fetch on initial load only (not on every location change)
  useEffect(() => {
    if (isTripCompleted) {
      setNextHop(null as any, []);
      setRoute(null);
      return;
    }
    if (currentLocation && trip && !nextHop) {
      fetchNextHop();
    }
  }, [currentLocation, trip, nextHop, fetchNextHop, isTripCompleted, setNextHop]);

  // Fetch tickets for visited waypoints (ưu tiên dữ liệu embedded trong waypoint để tránh spam API)
  useEffect(() => {
    if (!trip?.waypoints) return;

    const ticketMap: Record<string, number> = {};
    const missingVisitedIds: string[] = [];

    trip.waypoints.forEach((w: any) => {
      if (w.tickets_count !== undefined) {
        ticketMap[w.id] = w.tickets_count;
      } else if (Array.isArray(w.tickets) && w.tickets.length > 0) {
        const sumCollected = w.tickets.reduce(
          (sum: number, t: any) => sum + (t.tickets_collected || 0),
          0
        );
        ticketMap[w.id] = sumCollected > 0 ? sumCollected : w.tickets.length;
      } else if (w.visited_at) {
        missingVisitedIds.push(w.id);
      }
    });

    setWaypointTickets((prev) => ({ ...prev, ...ticketMap }));

    if (missingVisitedIds.length === 0) return;

    // Fallback qua API nếu có điểm chưa có sẵn tickets
    const fetchMissingTickets = async () => {
      try {
        const ticketPromises = missingVisitedIds.map(async (waypointId) => {
          try {
            const tickets = await ticketApi.getAll(waypointId);
            const totalTickets = tickets.reduce(
              (sum, ticket: any) => sum + (ticket.tickets_collected || (ticket.student_name ? 1 : 0) || 0),
              0
            );
            return { waypointId, count: totalTickets };
          } catch {
            return { waypointId, count: 0 };
          }
        });

        const results = await Promise.all(ticketPromises);
        setWaypointTickets((prev) => {
          const next = { ...prev };
          results.forEach(({ waypointId, count }) => {
            next[waypointId] = count;
          });
          return next;
        });
      } catch (error) {
        console.error('Error fetching tickets:', error);
      }
    };

    fetchMissingTickets();
  }, [trip?.waypoints]);

  // Check-in mutation
  const checkInMutation = useMutation({
    mutationFn: ({ waypointId, remote, lat, lng }: { waypointId: string; remote: boolean; lat?: number; lng?: number }) =>
      tripApi.checkIn(tripId!, {
        waypoint_id: waypointId,
        lat: lat ?? currentLocation?.lat,
        lng: lng ?? currentLocation?.lng,
        remote: remote,
        visited_at: new Date().toISOString(),  // Send exact device timestamp
      }),
    onSuccess: (data, { waypointId }) => {
      if (data.success) {
        // Show toast with undo option
        const waypoint = displayWaypoints.find((w: any) => w.id === waypointId) || (data.waypoint as Waypoint);
        if (waypoint) {
          setLastCheckedInWaypoint(waypoint);
          setShowUndoToast(true);

          // Auto hide toast after 10 seconds
          setTimeout(() => {
            setShowUndoToast(false);
          }, 10000);
        }
      } else {
        // Show error message from backend
        alert(data.message || 'Check-in thất bại');
      }

      queryClient.invalidateQueries({ queryKey: ['trip', tripId] });
      refetchTrip();
      fetchNextHop();
    },
    onError: (error: any) => {
      alert(error?.response?.data?.detail || 'Lỗi khi check-in');
    },
  });

  // Undo check-in mutation
  const undoCheckInMutation = useMutation({
    mutationFn: (waypointId: string) =>
      tripApi.undoCheckIn(tripId!, waypointId),
    onSuccess: (data) => {
      if (data.success) {
        setShowUndoToast(false);
        setLastCheckedInWaypoint(null);
        alert(data.message || 'Đã hoàn tác check-in');
      } else {
        alert(data.message || 'Không thể hoàn tác');
      }

      queryClient.invalidateQueries({ queryKey: ['trip', tripId] });
      fetchNextHop();
    },
    onError: (error: any) => {
      alert(error?.response?.data?.detail || 'Lỗi khi hoàn tác');
    },
  });

  // Navigate to Google Maps bám sát 100% tuyến đường đã định tuyến
  const handleNavigate = useCallback(
    (waypoint: Waypoint) => {
      // Ưu tiên 1: Link Google Maps chính chủ từ file Excel mở trực tiếp trang địa điểm (Place Card)
      if (waypoint.google_map_url) {
        window.open(waypoint.google_map_url, '_blank', 'noopener,noreferrer');
        return;
      }

      if (!currentLocation) {
        const url = getGoogleMapsPlaceUrl(waypoint);
        window.open(url, '_blank', 'noopener,noreferrer');
        return;
      }

      // Nếu đang chỉ đường đến điểm khuyến nghị (nextHop) và đã có route geometry
      const isNextHop = nextHop?.waypoint?.id === waypoint.id;
      const activeGeometry = isNextHop && route && route.length >= 10 ? route : undefined;

      const url = buildGoogleMapsDirectionsUrl(
        currentLocation,
        { lat: waypoint.lat, lng: waypoint.lng },
        activeGeometry
      );
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    [currentLocation, nextHop, route]
  );

  // Chọn tuyến đường thay thế cho chặng hiện tại (từ GPS hiện tại -> điểm trường tiếp theo)
  const handleSelectRoute = useCallback(
    (routeIdx: number) => {
      const target = routeOptions.find((r) => r.index === routeIdx);
      if (!target) return;
      setSelectedRouteIndex(target.index);
      setRoute(target.points);
    },
    [routeOptions]
  );

  // Đồng bộ thông số km / phút hiển thị theo tuyến thay thế đang chọn
  const activeNextHop = useMemo(() => {
    if (!nextHop) return null;
    const selectedOpt = routeOptions.find((r) => r.index === selectedRouteIndex);
    if (!selectedOpt) return nextHop;
    return {
      ...nextHop,
      distance_meters: selectedOpt.distance_meters,
      distance_text: selectedOpt.distance_text,
      duration_seconds: selectedOpt.duration_seconds,
      duration_text: selectedOpt.duration_text,
    };
  }, [nextHop, routeOptions, selectedRouteIndex]);

  // Hoàn thành ghé quán ăn/điểm dừng chân (không cần kiểm tra bán kính GPS 30m, không thu phiếu)
  const handleCompleteRestStop = useCallback(async (waypoint: Waypoint) => {
    if (!tripId) return;

    const confirmed = window.confirm(
      `Xác nhận bạn đã ghé "${waypoint.name}" xong để hệ thống chuyển tiếp sang điểm trường tiếp theo trong lộ trình?`
    );
    if (!confirmed) return;

    try {
      const res = await tripApi.checkIn(tripId, {
        waypoint_id: waypoint.id,
        remote: true,
        visited_at: new Date().toISOString(),
      });

      if (res.success) {
        setAddSuccessToast(`✓ Đã ghé "${waypoint.name}"! Tuyến đường đã tự động chuyển sang chặng tiếp theo.`);
        setTimeout(() => setAddSuccessToast(null), 5000);

        await queryClient.invalidateQueries({ queryKey: ['trip', tripId] });
        await refetchTrip();
        await fetchNextHop();
      } else {
        alert(res.message || 'Không thể cập nhật trạng thái điểm dừng.');
      }
    } catch (err: any) {
      console.error('Error completing rest stop:', err);
      alert(err?.response?.data?.detail || 'Lỗi khi cập nhật điểm dừng.');
    }
  }, [tripId, queryClient, refetchTrip, fetchNextHop]);

  // Xóa quán ăn / điểm dừng chân khỏi lộ trình
  const handleRemoveRestStop = useCallback(async (waypointId: string) => {
    if (!tripId) return;

    const wp = displayWaypoints.find((w: any) => w.id === waypointId);
    const name = wp?.name || 'Điểm dừng';

    const confirmed = window.confirm(`Bạn có chắc muốn xóa "${name}" khỏi tuyến đường di chuyển?`);
    if (!confirmed) return;

    try {
      await tripApi.deleteWaypoint(tripId, waypointId);
      setAddSuccessToast(`Đã xóa "${name}" khỏi tuyến đường.`);
      setTimeout(() => setAddSuccessToast(null), 4000);

      await queryClient.invalidateQueries({ queryKey: ['trip', tripId] });
      await refetchTrip();
      await fetchNextHop();
    } catch (err: any) {
      console.error('Error removing rest stop:', err);
      alert(err?.response?.data?.detail || 'Lỗi khi xóa điểm dừng.');
    }
  }, [tripId, displayWaypoints, queryClient, refetchTrip, fetchNextHop]);

  // Check-in handler với quy tắc bán kính 200m
  const handleCheckIn = useCallback(
    (waypoint: Waypoint) => {
      if (isTripCompleted) return;
      // Nếu là quán ăn / điểm dừng chân, chuyển ngay sang xử lý ghé quán (không bán kính GPS 200m, không phiếu)
      if (waypoint.type === 'REST_STOP') {
        handleCompleteRestStop(waypoint);
        return;
      }

      if (!currentLocation) {
        alert('Không xác định được vị trí GPS của bạn. Vui lòng bật định vị hoặc kiểm tra kết nối.');
        return;
      }

      const distance = calculateDistance(
        currentLocation.lat,
        currentLocation.lng,
        waypoint.lat,
        waypoint.lng
      );

      const distanceText = formatDistance(distance);
      const isWithinRange = distance <= 200; // Quy chuẩn bán kính check-in <= 200m

      // Mở Form thông báo xác nhận Check-in thay vì window.confirm
      setCheckInModalData({
        waypoint,
        distance,
        distanceText,
        isWithinRange,
      });
    },
    [currentLocation, handleCompleteRestStop]
  );

  const handleConfirmCheckIn = () => {
    if (!checkInModalData) return;
    const { waypoint, isWithinRange } = checkInModalData;
    checkInMutation.mutate({ waypointId: waypoint.id, remote: !isWithinRange });
    setCheckInModalData(null);
  };

  // Tự động check-in khi GPS thật đi vào bán kính <= 200m của điểm trường chưa ghé
  useEffect(() => {
    if (!tripId || isTripCompleted || !geoLocation || checkInMutation.isPending) return;
    const candidates: Array<{ waypoint: Waypoint; dist: number }> = displayWaypoints
      .filter(
        (w: Waypoint) =>
          !w.is_visited &&
          w.type !== 'REST_STOP' &&
          !autoCheckedInRef.current.has(w.id)
      )
      .map((w: Waypoint) => ({
        waypoint: w,
        dist: calculateDistance(geoLocation.lat, geoLocation.lng, w.lat, w.lng),
      }))
      .filter((item: { waypoint: Waypoint; dist: number }) => item.dist <= 200)
      .sort((a: { dist: number }, b: { dist: number }) => a.dist - b.dist);

    if (candidates.length === 0) return;
    const target = candidates[0].waypoint;
    autoCheckedInRef.current.add(target.id);
    if (checkInModalData?.waypoint?.id === target.id) {
      setCheckInModalData(null);
    }
    checkInMutation.mutate({
      waypointId: target.id,
      remote: false,
      lat: geoLocation.lat,
      lng: geoLocation.lng,
    });
  }, [tripId, isTripCompleted, geoLocation, displayWaypoints, checkInMutation, checkInModalData]);

  // Center on current location
  const handleCenterLocation = useCallback(() => {
    refreshLocation();
    setCenterTrigger((prev) => prev + 1);
  }, [refreshLocation]);

  // Tìm kiếm quán/chỗ bán đồ ăn theo từ khóa bám sát dọc theo tuyến đường (cách đường <= 250m)
  const handleFindFood = useCallback(async (customQuery?: string) => {
    const rawQ = customQuery !== undefined ? customQuery : foodQuery;
    const q = rawQ.trim() || 'đồ ăn';

    const activeRouteGeometry = route && route.length >= 2
      ? route
      : (tripRoute && tripRoute.length >= 2 ? tripRoute : null);

    if (!activeRouteGeometry && !currentLocation) {
      alert('Không xác định được vị trí hoặc lộ trình di chuyển.');
      return;
    }

    setIsSearchingPlaces(true);
    try {
      if (activeRouteGeometry && activeRouteGeometry.length >= 2) {
        // Tìm quán bán đồ ăn theo từ khóa q SÁT LỀ ĐƯỜNG dọc theo tuyến đường (cách đường <= 250m)
        const result = await tripApi.searchPlacesAlongRoute(
          activeRouteGeometry,
          q,
          250,
          tripId
        );

        if (result.success && result.places.length > 0) {
          setNearbyPlaces(result.places);
        } else {
          alert(`Không tìm thấy quán/chỗ bán "${q}" nào nằm sát trục đường này trong phạm vi 250m. Bạn có thể thử từ khóa khác.`);
          setNearbyPlaces([]);
        }
      } else if (currentLocation) {
        // Fallback: Tìm quanh vị trí nếu chưa có đường đi
        const result = await tripApi.searchNearbyPlaces(
          currentLocation.lat,
          currentLocation.lng,
          q,
          1500
        );

        if (result.success && result.places.length > 0) {
          setNearbyPlaces(result.places);
        } else {
          alert(`Không tìm thấy điểm bán "${q}" nào gần bạn.`);
          setNearbyPlaces([]);
        }
      }
    } catch (error) {
      console.error('Error searching food places along route:', error);
      alert('Lỗi khi tìm kiếm quán bán đồ ăn dọc đường.');
    } finally {
      setIsSearchingPlaces(false);
    }
  }, [foodQuery, route, tripRoute, currentLocation, tripId]);

  // Thêm quán/điểm bán đồ ăn vào tuyến đường chính thức của chuyến đi
  const handleAddPlaceToRoute = useCallback(async (place: {
    place_id: string;
    name: string;
    address?: string;
    lat: number;
    lng: number;
    type?: string;
    dist_to_route_text?: string;
  }) => {
    if (!tripId) return;

    try {
      // 1. Thêm điểm dừng kiểu REST_STOP vào collection campaign_waypoints
      await tripApi.addWaypoint(tripId, {
        name: place.name,
        lat: place.lat,
        lng: place.lng,
        address: place.address || '',
        google_place_id: place.place_id,
        type: 'REST_STOP' as any,
        notes: place.dist_to_route_text
          ? `${place.dist_to_route_text} (${place.type || 'Quán ăn'})`
          : `Điểm dừng chân ăn uống (${place.type || 'Quán ăn'})`,
      });

      // 2. Refetch chuyến đi để nạp lại danh sách waypoints mới
      await queryClient.invalidateQueries({ queryKey: ['trip', tripId] });
      await refetchTrip();

      // 3. Tự động tính toán lại lộ trình và đề xuất Next-Hop (chuyển sang màu ĐỎ ngay lập tức)
      setBottomSheetExpanded(true);
      setShowVisitedSheet(false);
      await fetchNextHop();

      // 4. Loại bỏ quán khỏi danh sách tìm kiếm tạm thời để tránh trùng ghim
      setNearbyPlaces((prev) => prev.filter((p) => p.place_id !== place.place_id));

      // 5. Hiển thị thông báo Toast thành công
      setAddSuccessToast(`⭐ Đã thêm "${place.name}" vào tuyến đường! Điểm đến đã được cập nhật sang màu ĐỎ để bạn xuất phát đi tới ngay.`);
      setTimeout(() => {
        setAddSuccessToast(null);
      }, 5000);
    } catch (error) {
      console.error('Error adding place to route:', error);
      alert('Lỗi khi thêm điểm dừng vào tuyến đường.');
    }
  }, [tripId, queryClient, refetchTrip, fetchNextHop, setBottomSheetExpanded]);

  const handleCompleteTripAndReport = async () => {
    if (!tripId) return;
    // Nếu chuyến đi đã hoàn thành -> chuyển thẳng sang xem báo cáo, không gọi lại API tạo báo cáo mới
    if (isTripCompleted) {
      navigate(`/reports?campaign_id=${(trip as any)?.campaign_id || tripId}`);
      return;
    }
    if (!window.confirm('Xác nhận hoàn thành chuyến đi và lập báo cáo tổng kết tuyển sinh?')) {
      return;
    }

    const loadingToast = document.createElement('div');
    loadingToast.id = 'report-loading-toast';
    loadingToast.className = 'fixed top-4 right-4 z-[9999] bg-[#0F3A66] text-white px-5 py-3.5 rounded-[5px] shadow-lg flex items-center gap-3 text-xs max-w-sm';
    loadingToast.innerHTML = `
      <div class="animate-spin rounded-full h-4 w-4 border-2 border-white/30 border-t-white"></div>
      <div>
        <div class="font-bold">Đang hoàn thành & lập báo cáo...</div>
        <div class="opacity-80 text-[11px]">Vui lòng đợi trong giây lát</div>
      </div>
    `;
    document.body.appendChild(loadingToast);

    try {
      const res = await tripApi.completeTrip(tripId);
      loadingToast.remove();
      if (res && res.report_id) {
        navigate(`/reports/${res.report_id}`);
      } else {
        navigate('/reports');
      }
    } catch (err: any) {
      console.error('Failed to complete trip & create report:', err);
      try {
        const { job_id } = await reportApi.generateReport(tripId);
        const jobStatus = await reportApi.getJobStatus(job_id);
        loadingToast.remove();
        if (jobStatus.result_report_id) {
          navigate(`/reports/${jobStatus.result_report_id}`);
        } else {
          navigate('/reports');
        }
      } catch (e) {
        loadingToast.remove();
        alert('Có lỗi khi tạo báo cáo. Vui lòng kiểm tra trong danh sách báo cáo.');
        navigate('/reports');
      }
    }
  };

  // Tạo chuyến đi mới tiếp theo cho đợt tuyển sinh tiếp theo
  const [isCreatingNextTrip, setIsCreatingNextTrip] = useState(false);
  const handleOpenCreateNextTripModal = () => {
    setMenuOpen(false);
    setShowCreateNextTripModal(true);
  };

  const handleConfirmCreateNextTrip = async () => {
    if (!tripId) return;

    setIsCreatingNextTrip(true);

    try {
      const res = await tripApi.createNextTrip(tripId);
      if (res.success && res.trip_id) {
        setShowCreateNextTripModal(false);
        setAddSuccessToast(`🎉 Đã tạo chuyến đi mới [${res.trip_code || ''}]! Đang chuyển hướng...`);
        setTimeout(() => {
          navigate(`/trips/${res.trip_id}/map`);
        }, 1200);
      } else {
        alert(res.message || 'Không thể tạo chuyến đi mới.');
      }
    } catch (err: any) {
      console.error('Error creating next trip:', err);
      alert(err?.response?.data?.detail || 'Lỗi khi tạo chuyến đi mới.');
    } finally {
      setIsCreatingNextTrip(false);
    }
  };

  // Handle waypoint marker click
  const handleWaypointClick = useCallback((waypoint: Waypoint) => {
    // Không mở modal thông tin trường học cho quán ăn / điểm dừng chân
    if (waypoint.type === 'REST_STOP') {
      return;
    }
    setSelectedWaypoint(waypoint);
    setShowWaypointModal(true);
  }, []);

  if (tripLoading) {
    return (
      <div className="h-screen flex items-center justify-center">
        <div className="spinner" />
      </div>
    );
  }

  if (!trip) {
    return (
      <div className="h-screen flex items-center justify-center">
        <div className="text-center">
          <p className="text-gray-600">Không tìm thấy chuyến đi</p>
          <button
            onClick={() => navigate('/')}
            className="mt-4 text-primary-500 font-medium"
          >
            Quay lại
          </button>
        </div>
      </div>
    );
  }

  const unvisitedWaypoints = displayWaypoints.filter((w: any) => !w.is_visited);
  const visitedWaypoints = displayWaypoints
    .filter((w: any) => w.is_visited)
    .sort((a: any, b: any) => new Date(b.visited_at!).getTime() - new Date(a.visited_at!).getTime());
  // Chỉ đếm trường chưa đi (SCHOOL), không tính các loại khác
  const unvisitedSchools = unvisitedWaypoints.filter((w: any) => w.type === 'SCHOOL');
  const tripCode = (trip as any)?.trip_code;

  return (
    <div className="h-screen w-full flex flex-col overflow-hidden bg-gray-50">
      {/* Header - Fixed & Smart HUD */}
      <div className="flex-shrink-0 bg-white border-b border-slate-200 shadow-xs z-30 px-4 py-2.5 relative">
        <div className="flex items-center justify-between">
          <button
            onClick={() => navigate('/staff/campaigns')}
            className="bg-slate-100 p-2 rounded-full hover:bg-slate-200 text-slate-700 transition cursor-pointer"
            title="Quay lại danh sách chiến dịch"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <div className="text-center flex-1 mx-3 min-w-0">
            <div className="flex items-center justify-center gap-2">
              <h1 className="font-bold text-slate-800 text-sm truncate" title={mapName}>
                {mapName}
              </h1>
              {tripCode && (
                <span className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-blue-50 text-[#0f3b7d] text-[10px] font-bold border border-blue-200">
                  {tripCode}
                </span>
              )}
            </div>

            <div className="flex items-center justify-center gap-2 mt-0.5">
              <span className="text-[11px] font-medium text-slate-500">
                Tiến độ: <strong className="text-[#0f3b7d]">{visitedWaypoints.length}/{Math.max(1, displayWaypoints.length)}</strong> điểm dừng ({Math.round((visitedWaypoints.length / Math.max(1, displayWaypoints.length)) * 100)}%)
              </span>
            </div>

            {/* Mini Progress Bar */}
            <div className="w-full max-w-xs mx-auto bg-slate-100 h-1.5 rounded-full mt-1.5 overflow-hidden">
              <div
                className="bg-blue-600 h-full transition-all duration-500 rounded-full"
                style={{
                  width: `${Math.round((visitedWaypoints.length / Math.max(1, displayWaypoints.length)) * 100)}%`,
                }}
              />
            </div>
          </div>

          <button
            onClick={() => setMenuOpen(true)}
            className="bg-slate-100 p-2 rounded-full hover:bg-slate-200 text-slate-700 transition cursor-pointer"
            title="Menu tùy chọn"
          >
            <Menu className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Map Container - Flex grow to fill available space */}
      <div className="flex-1 relative bg-slate-100">
        <MapView
          key={tripId}
          currentLocation={currentLocation}
          waypoints={displayWaypoints}
          recommended={activeNextHop}
          route={route || undefined}
          alternativeRoutes={routeOptions}
          selectedRouteIndex={selectedRouteIndex}
          onSelectRoute={handleSelectRoute}
          tripRoute={tripRoute}
          onWaypointClick={handleWaypointClick}
          onNavigate={handleNavigate}
          onCompleteRestStop={isTripCompleted ? undefined : handleCompleteRestStop}
          onRemoveRestStop={isTripCompleted ? undefined : handleRemoveRestStop}
          centerTrigger={centerTrigger}
          nearbyPlaces={isTripCompleted ? [] : nearbyPlaces}
          onAddPlaceToRoute={isTripCompleted ? undefined : handleAddPlaceToRoute}
        />

        {/* Banner chế độ chỉ xem khi chuyến đi đã hoàn thành (né cụm nút zoom +/- góc trên trái) */}
        {isTripCompleted && (
          <div className="absolute top-3 left-14 right-16 md:right-auto z-[999] pointer-events-auto">
            <div className="bg-slate-900/90 backdrop-blur-md text-white rounded-xl shadow-lg px-3.5 py-2 inline-flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                <span>Chuyến đi đã hoàn thành — Chế độ chỉ xem</span>
              </span>
              {isCampaignExpired && campaignEndDateDisplay && (
                <span className="text-[11px] text-slate-300">
                  (Hết hạn {campaignEndDateDisplay})
                </span>
              )}
            </div>
          </div>
        )}

        {/* Nút tròn 1, 2, 3 chọn tuyến đường thay thế đặt ngay phía trên khung lộ trình (BottomSheet) */}
        {!isTripCompleted && !bottomSheetExpanded && activeNextHop && !showFoodSearch && routeOptions.length > 1 && (
          <div className="absolute bottom-[214px] sm:bottom-[224px] left-3 right-3 sm:left-4 sm:right-auto z-[1001] pointer-events-auto flex items-center gap-2">
            <div className="flex items-center gap-1 bg-white/95 backdrop-blur-md p-1 rounded-full shadow-md border border-slate-200/90 shrink-0">
              {routeOptions.map((opt, idx) => {
                const isActive = opt.index === selectedRouteIndex;
                return (
                  <button
                    key={opt.index}
                    type="button"
                    onClick={() => handleSelectRoute(opt.index)}
                    title={`${opt.label} · ${opt.distance_text} (${opt.duration_text})${opt.summary ? ` - Qua ${opt.summary}` : ''}`}
                    className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full font-extrabold text-xs flex items-center justify-center transition-all cursor-pointer ${
                      isActive
                        ? 'bg-[#0f3b7d] text-white shadow-xs scale-105'
                        : 'bg-slate-100 hover:bg-blue-50 text-[#0f3b7d]'
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
            {(() => {
              const activeOpt = routeOptions.find((o) => o.index === selectedRouteIndex) || routeOptions[0];
              if (!activeOpt) return null;
              return (
                <div className="bg-white/95 backdrop-blur-md rounded-xl shadow-md border border-slate-200/90 px-2.5 py-1.5 text-[11px] leading-tight text-slate-700 min-w-0 max-w-[210px] sm:max-w-[280px]">
                  <div className="truncate">
                    <span className="font-bold text-[#0f3b7d]">{activeOpt.label}</span>
                    <span className="text-slate-500"> · {activeOpt.distance_text}</span>
                  </div>
                  {activeOpt.summary && (
                    <div className="text-[10px] text-slate-500 truncate hidden sm:block">
                      Qua {activeOpt.summary}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}


        {/* Floating Food Search Card */}
        {showFoodSearch && (
          <div className="absolute top-3 left-14 right-16 md:left-auto md:right-20 md:w-96 z-[1000] bg-white/95 backdrop-blur-md rounded-2xl shadow-2xl border border-orange-200 p-3 sm:p-3.5 pointer-events-auto transition-all">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <div className="p-1.5 bg-orange-100 text-orange-600 rounded-lg">
                  <Utensils className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 text-sm">Tìm món ăn dọc lộ trình</h3>
                  <p className="text-[11px] text-slate-500">Tìm quán sát mép đường xe chạy (≤ 250m)</p>
                </div>
              </div>
              <button
                onClick={() => setShowFoodSearch(false)}
                className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
                title="Đóng bảng tìm kiếm"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Search Input Form */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleFindFood(foodQuery);
              }}
              className="flex gap-2 my-2"
            >
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={foodQuery}
                  onChange={(e) => setFoodQuery(e.target.value)}
                  placeholder="Gõ món: quán phở, quán cơm, bánh mì..."
                  className="w-full pl-9 pr-7 py-2 text-xs md:text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent bg-slate-50 focus:bg-white"
                  autoFocus
                />
                {foodQuery && (
                  <button
                    type="button"
                    onClick={() => setFoodQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-bold"
                  >
                    ×
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={isSearchingPlaces || !foodQuery.trim()}
                className="px-3.5 py-2 bg-orange-500 hover:bg-orange-600 active:bg-orange-700 disabled:opacity-50 text-white text-xs font-semibold rounded-xl shadow-sm transition-colors flex items-center justify-center min-w-[60px]"
              >
                {isSearchingPlaces ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  'Tìm'
                )}
              </button>
            </form>

            {/* Quick suggestions chips */}
            <div>
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Gợi ý nhanh:</div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { label: 'Quán phở', icon: '🍲' },
                  { label: 'Quán cơm', icon: '🍚' },
                  { label: 'Bánh mì', icon: '🥖' },
                  { label: 'Bún bò', icon: '🍜' },
                  { label: 'Cà phê', icon: '☕' },
                  { label: 'Đồ ăn vặt', icon: '🍢' },
                  { label: 'Quán chay', icon: '🥗' },
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => {
                      setFoodQuery(item.label);
                      handleFindFood(item.label);
                    }}
                    disabled={isSearchingPlaces}
                    className={`text-xs px-2.5 py-1 rounded-lg border transition-all flex items-center gap-1 ${
                      foodQuery.toLowerCase() === item.label.toLowerCase()
                        ? 'bg-orange-500 text-white border-orange-500 shadow-sm font-medium'
                        : 'bg-slate-50 hover:bg-orange-50 text-slate-700 border-slate-200 hover:border-orange-200'
                    }`}
                  >
                    <span>{item.icon}</span>
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Search Results Summary */}
            {nearbyPlaces.length > 0 && (
              <div className="mt-2.5 pt-2.5 border-t border-slate-100 flex flex-col gap-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-emerald-700 font-semibold flex items-center gap-1">
                    ✅ Tìm thấy {nearbyPlaces.length} điểm bán sát đường
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setNearbyPlaces([]);
                    }}
                    className="text-red-500 hover:text-red-600 font-medium hover:underline text-[11px]"
                  >
                    Xóa ghim
                  </button>
                </div>

                {/* List of found places with quick "Thêm" button */}
                <div className="max-h-48 overflow-y-auto flex flex-col gap-1.5 pr-1">
                  {nearbyPlaces.slice(0, 6).map((place) => (
                    <div
                      key={place.place_id}
                      className="p-2 bg-slate-50 hover:bg-orange-50/50 rounded-xl border border-slate-200/80 flex items-center justify-between gap-2 text-xs transition-colors"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-slate-800 truncate">{place.name}</div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                          {place.dist_to_route_text && (
                            <span className="text-emerald-700 font-medium">🚗 {place.dist_to_route_text}</span>
                          )}
                          {place.rating && <span>⭐ {place.rating}</span>}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAddPlaceToRoute(place)}
                        className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold rounded-lg shadow-sm flex items-center gap-1 shrink-0 transition"
                        title="Thêm điểm này vào tuyến đường"
                      >
                        ➕ Thêm
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Floating Buttons (Top-Right) */}
        <div className="absolute right-4 top-4 z-[1000] flex flex-col gap-3 pointer-events-auto">
          {/* Recalculate button (chỉ hiện khi chuyến đi chưa hoàn thành) */}
          {!isTripCompleted && (
            <button
              onClick={fetchNextHop}
              disabled={isLoadingNextHop}
              className={`bg-white p-3 rounded-full shadow-lg hover:bg-gray-50 active:bg-gray-100 ${
                isLoadingNextHop ? 'animate-spin' : ''
              }`}
              title="Tính lại lộ trình"
            >
              <RefreshCw className="w-5 h-5 text-primary-600" />
            </button>
          )}

          {/* Center on location */}
          <button
            onClick={handleCenterLocation}
            className="bg-white p-3 rounded-full shadow-lg hover:bg-gray-50 active:bg-gray-100"
            title="Về vị trí của tôi"
          >
            <MapPin className="w-5 h-5 text-slate-700" />
          </button>

          {/* Các nút thao tác thực địa (Ẩn hoàn toàn khi chuyến đi đã hoàn thành) */}
          {!isTripCompleted && (
            <>
              {/* Quick QR Survey Button */}
              <button
                onClick={() => navigate(`/trips/${tripId}/qr`)}
                className="bg-white p-3 rounded-full shadow-lg hover:bg-indigo-50 active:bg-indigo-100 text-indigo-700 transition cursor-pointer"
                title="Mở trang mã QR Khảo sát trường học"
              >
                <QrCode className="w-5 h-5" />
              </button>

              {/* Quick Field Note Button */}
              <button
                onClick={() => setShowQuickNoteModal(true)}
                className="bg-white p-3 rounded-full shadow-lg hover:bg-amber-50 active:bg-amber-100 text-amber-600 transition cursor-pointer"
                title="Ghi chú nhanh thực địa"
              >
                <StickyNote className="w-5 h-5" />
              </button>

              {/* Find nearby places button */}
              <div className="relative">
                <button
                  onClick={() => setShowFoodSearch((prev) => !prev)}
                  className={`p-3 rounded-full shadow-lg transition-all ${
                    showFoodSearch || nearbyPlaces.length > 0
                      ? 'bg-orange-600 text-white ring-4 ring-orange-200 shadow-orange-300'
                      : 'bg-orange-500 hover:bg-orange-600 active:bg-orange-700 text-white'
                  }`}
                  title="Tìm quán / chỗ bán đồ ăn dọc tuyến đường"
                >
                  <Utensils className={`w-5 h-5 ${isSearchingPlaces ? 'animate-pulse' : ''}`} />
                </button>
                {nearbyPlaces.length > 0 && (
                  <span className="absolute -top-1 -right-1 bg-red-500 text-white text-[10px] font-bold w-5 h-5 flex items-center justify-center rounded-full border-2 border-white shadow">
                    {nearbyPlaces.length}
                  </span>
                )}
              </div>

              {/* Clear nearby places if showing */}
              {nearbyPlaces.length > 0 && (
                <button
                  onClick={() => {
                    setNearbyPlaces([]);
                    setShowFoodSearch(false);
                  }}
                  className="bg-red-500 p-3 rounded-full shadow-lg hover:bg-red-600 active:bg-red-700 text-white font-bold"
                  title="Xóa địa điểm tìm được"
                >
                  ×
                </button>
              )}
            </>
          )}
        </div>

        {/* Floating Route Card / Timeline Liên hoàn (Khớp chính xác 100% Hình 2) */}
        <BottomSheet
          isExpanded={bottomSheetExpanded}
          onToggle={() => setBottomSheetExpanded(!bottomSheetExpanded)}
          recommended={activeNextHop}
          alternatives={alternatives}
          totalUnvisited={unvisitedSchools.length}
          totalUnvisitedSchools={unvisitedSchools.length}
          isLoading={isLoadingNextHop}
          onNavigate={handleNavigate}
          onCheckIn={handleCheckIn}
          onSelectWaypoint={handleWaypointClick}
          onCompleteRestStop={handleCompleteRestStop}
          onRemoveRestStop={handleRemoveRestStop}
          onCompleteTripAndReport={handleCompleteTripAndReport}
          currentLocation={currentLocation}
          allWaypoints={displayWaypoints}
          visitedWaypoints={visitedWaypoints}
          waypointTickets={waypointTickets}
          trip={trip}
          showVisitedSheet={showVisitedSheet}
          onToggleVisitedSheet={(show) => setShowVisitedSheet(show)}
        />
      </div>

      {/* Menu Overlay */}
      {menuOpen && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 z-[9999]"
          onClick={() => setMenuOpen(false)}
        >
          <div
            className="absolute left-0 top-0 bottom-0 w-72 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b">
              <h2 className="font-bold text-lg">{mapName}</h2>
              <p className="text-sm text-gray-500">
                {trip.visited_count}/{trip.total_waypoints} điểm
              </p>
            </div>

            <div className="p-4 space-y-2">
              {!isTripCompleted && (
                <button
                  onClick={() => {
                    navigate(`/trips/${tripId}/edit`);
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-3 p-3 rounded-[5px] hover:bg-gray-100"
                >
                  <span>✏️</span>
                  <span>Chỉnh sửa chuyến đi</span>
                </button>
              )}

              <button
                onClick={() => {
                  setShowHistoryModal(true);
                  setMenuOpen(false);
                }}
                className="w-full flex items-center gap-3 p-3 rounded-[5px] hover:bg-gray-100 text-left"
              >
                <span>📜</span>
                <span>Lịch sử chỉnh sửa lộ trình</span>
              </button>

              {!isTripCompleted && (
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    navigate(`/trips/${tripId}/qr`);
                  }}
                  className="w-full flex items-center gap-3 p-3 rounded-[5px] hover:bg-indigo-50 text-indigo-800 text-left font-medium transition cursor-pointer"
                >
                  <span>📱</span>
                  <span>Mã QR Khảo sát tuyển sinh</span>
                </button>
              )}

              {isTripCompleted ? (
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    navigate(`/reports?campaign_id=${(trip as any)?.campaign_id || tripId}`);
                  }}
                  className="w-full flex items-center gap-3 p-3 rounded-[5px] hover:bg-emerald-50 text-emerald-800 text-left font-medium transition cursor-pointer"
                >
                  <span>📊</span>
                  <span>Xem Báo cáo tuyển sinh</span>
                </button>
              ) : (
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    handleCompleteTripAndReport();
                  }}
                  className="w-full flex items-center gap-3 p-3 rounded-[5px] hover:bg-emerald-50 text-emerald-800 text-left font-medium transition cursor-pointer"
                >
                  <span>📊</span>
                  <span>Hoàn thành &amp; Báo cáo tuyển sinh</span>
                </button>
              )}

              {/* Chỉ cho phép tạo chuyến đi tiếp theo nếu chiến dịch CHƯA quá ngày kết thúc (end_date) */}
              {!isCampaignExpired && (
                <button
                  onClick={handleOpenCreateNextTripModal}
                  disabled={isCreatingNextTrip}
                  className="w-full flex items-center gap-3 p-3 rounded-[5px] hover:bg-blue-50 text-[#0f3b7d] text-left font-bold transition cursor-pointer"
                  title="Tạo chuyến đi tiếp theo cho đợt tuyển sinh mới"
                >
                  <span>🚗</span>
                  <span>Chuyến đi mới</span>
                </button>
              )}
            </div>

            {/* Location Error */}
            {geoError && (
              <div className="p-4 m-4 bg-red-50 rounded-lg">
                <p className="text-red-600 text-sm">{geoError}</p>
                <button
                  onClick={refreshLocation}
                  className="text-primary-500 text-sm font-medium mt-2"
                >
                  Thử lại
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Waypoint Info Modal */}
      <WaypointInfoModal
        waypoint={selectedWaypoint}
        isOpen={showWaypointModal}
        readOnly={isTripCompleted}
        onClose={() => {
          setShowWaypointModal(false);
          setSelectedWaypoint(null);
        }}
      />

      {/* Undo Check-in Toast */}
      {showUndoToast && lastCheckedInWaypoint && (
        <div className="fixed bottom-24 left-4 right-4 z-50 animate-slide-up">
          <div className="bg-green-600 text-white p-4 rounded-lg shadow-lg flex items-center justify-between">
            <div className="flex-1">
              <p className="font-semibold">✓ Đã check-in tại {lastCheckedInWaypoint.name}</p>
              <p className="text-sm text-green-100">Nhấm nhầm? Bạn có 10 giây để hoàn tác</p>
            </div>
            <button
              onClick={() => {
                if (lastCheckedInWaypoint) {
                  undoCheckInMutation.mutate(lastCheckedInWaypoint.id);
                }
              }}
              disabled={undoCheckInMutation.isPending}
              className="ml-4 px-4 py-2 bg-white text-green-600 rounded-lg font-semibold hover:bg-green-50 active:bg-green-100 disabled:opacity-50"
            >
              {undoCheckInMutation.isPending ? 'Đang xử lý...' : 'Hoàn tác'}
            </button>
            <button
              onClick={() => setShowUndoToast(false)}
              className="ml-2 text-white hover:text-green-100"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Toast thông báo thêm điểm dừng chân/quán ăn thành công */}
      {addSuccessToast && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-[9999] max-w-md w-[calc(100%-2rem)] animate-bounce">
          <div className="bg-red-600 text-white px-4 py-3 rounded-2xl shadow-2xl flex items-center justify-between gap-3 border border-red-400">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-bold">
              <span>🍽️</span>
              <span>{addSuccessToast}</span>
            </div>
            <button
              onClick={() => setAddSuccessToast(null)}
              className="p-1 hover:bg-red-700 rounded-lg text-white"
            >
              ✕
            </button>
          </div>
        </div>
      )}



      {/* Quick Field Note Modal */}
      <QuickNoteModal
        isOpen={showQuickNoteModal}
        onClose={() => setShowQuickNoteModal(false)}
        trip={trip}
        currentWaypoint={nextHop || (displayWaypoints && displayWaypoints[0])}
        allWaypoints={displayWaypoints}
        onNoteSaved={() => {
          queryClient.invalidateQueries({ queryKey: ['trip', tripId] });
        }}
      />

      {/* Modal Lịch sử chỉnh sửa lộ trình */}
      <TripAuditHistoryModal
        tripId={tripId!}
        isOpen={showHistoryModal}
        onClose={() => setShowHistoryModal(false)}
        tripName={mapName}
      />

      {/* Pop up xác nhận tạo chuyến đi mới */}
      {showCreateNextTripModal && (
        <Portal>
          <div className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-lg shadow-2xl max-w-md w-full border border-slate-100 overflow-hidden animate-scale-up">
            {/* Header */}
            <div className="bg-[#0f3b7d] px-6 py-4 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-white/15 flex items-center justify-center text-lg shrink-0">
                  🚗
                </div>
                <div>
                  <h3 className="font-bold text-base leading-tight">Xác nhận tạo chuyến đi mới</h3>
                  <p className="text-xs text-blue-200">Khởi tạo đợt tuyển sinh tiếp theo</p>
                </div>
              </div>
              <button
                onClick={() => !isCreatingNextTrip && setShowCreateNextTripModal(false)}
                disabled={isCreatingNextTrip}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-white/80 hover:text-white hover:bg-white/10 transition disabled:opacity-50 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content Body */}
            <div className="p-6 space-y-4">
              <p className="text-slate-800 text-sm leading-relaxed">
                Tạo chuyến đi tiếp theo cho đợt tuyển sinh mới dựa trên danh sách các điểm trường của lộ trình này?
              </p>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5 text-xs text-slate-600 leading-normal">
                <div className="flex items-start gap-2">
                  <span className="text-emerald-600 font-bold text-sm leading-none mt-0.5">✓</span>
                  <span>
                    <strong className="text-slate-700">Bảo lưu dữ liệu:</strong> Hệ thống sẽ bảo lưu 100% chuyến đi, lịch sử check-in và báo cáo hiện tại.
                  </span>
                </div>
                <div className="flex items-start gap-2">
                  <span className="text-blue-600 font-bold text-sm leading-none mt-0.5">✓</span>
                  <span>
                    <strong className="text-slate-700">Sinh chuyến mới:</strong> Tự động tạo chuyến đi mới với mã đợt kế tiếp để chuẩn bị triển khai.
                  </span>
                </div>
              </div>
            </div>

            {/* Footer Buttons */}
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowCreateNextTripModal(false)}
                disabled={isCreatingNextTrip}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-medium hover:bg-slate-100 transition cursor-pointer disabled:opacity-50 text-sm"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleConfirmCreateNextTrip}
                disabled={isCreatingNextTrip}
                className="px-5 py-2 rounded-lg bg-[#0f3b7d] hover:bg-[#0c2f64] text-white font-semibold shadow transition flex items-center gap-2 cursor-pointer disabled:opacity-50 text-sm"
              >
                {isCreatingNextTrip ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Đang xử lý...</span>
                  </>
                ) : (
                  <span>Xác Nhận</span>
                )}
              </button>
            </div>
          </div>
        </div>
        </Portal>
      )}

      {/* Pop up Form thông báo xác nhận Check-in thực địa (Bán kính 200m) */}
      {checkInModalData && (
        <Portal>
          <div className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-lg shadow-2xl max-w-md w-full border border-slate-100 overflow-hidden animate-scale-up">
            {/* Header */}
            <div className={`px-6 py-4 text-white flex items-center justify-between ${
              checkInModalData.isWithinRange
                ? 'bg-gradient-to-r from-emerald-600 to-teal-700'
                : 'bg-gradient-to-r from-amber-600 to-orange-600'
            }`}>
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-white/20 flex items-center justify-center text-xl shadow-inner shrink-0">
                  {checkInModalData.isWithinRange ? '📍' : '⚠️'}
                </div>
                <div>
                  <h3 className="font-bold text-base leading-tight">
                    {checkInModalData.isWithinRange ? 'Xác nhận Check-in' : 'Cảnh báo khoảng cách Check-in'}
                  </h3>
                  <p className="text-xs text-white/90">
                    {checkInModalData.isWithinRange ? 'Vị trí GPS trong bán kính hợp lệ' : 'Khoảng cách vượt quá bán kính quy định'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setCheckInModalData(null)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-white/80 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content Body */}
            <div className="p-6 space-y-4">
              <div>
                <p className="text-xs uppercase tracking-wider font-bold text-slate-400 mb-1">Điểm đến</p>
                <h4 className="text-base font-bold text-slate-800 leading-snug">
                  {checkInModalData.waypoint.name}
                </h4>
                {checkInModalData.waypoint.address && (
                  <p className="text-xs text-slate-500 mt-1">{checkInModalData.waypoint.address}</p>
                )}
              </div>

              {/* Distance card */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 flex items-center justify-between">
                <div>
                  <span className="text-xs text-slate-500 block">Khoảng cách hiện tại</span>
                  <span className="text-lg font-black text-slate-800">{checkInModalData.distanceText}</span>
                </div>
                <div className="text-right">
                  <span className="text-xs text-slate-500 block">Quy chuẩn bán kính</span>
                  <span className="text-xs font-bold text-[#0f3b7d] bg-blue-50 px-2 py-0.5 rounded border border-blue-200 inline-block mt-0.5">
                    ≤ 200m
                  </span>
                </div>
              </div>

              {/* Status explanation */}
              {checkInModalData.isWithinRange ? (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-xs text-emerald-800 space-y-1">
                  <p className="font-bold flex items-center gap-1.5 text-emerald-900">
                    <span>✅</span> Vị trí hợp lệ!
                  </p>
                  <p className="leading-relaxed">
                    Bạn đang có mặt trong bán kính 200m của điểm trường. Hệ thống sẽ ghi nhận lịch sử đến trường và cập nhật trạng thái làm việc.
                  </p>
                </div>
              ) : (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-xs text-amber-900 space-y-1.5">
                  <p className="font-bold flex items-center gap-1.5 text-amber-950">
                    <span>⚠️</span> Vượt quá bán kính 200m
                  </p>
                  <p className="leading-relaxed text-amber-800">
                    Bạn đang cách điểm đến {checkInModalData.distanceText}. Nếu bạn đã có mặt thực tế tại trường (do sai số định vị GPS), bạn vẫn có thể bấm Xác Nhận để gửi yêu cầu Check-in.
                  </p>
                </div>
              )}
            </div>

            {/* Footer Buttons */}
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setCheckInModalData(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-medium hover:bg-slate-100 transition cursor-pointer text-sm"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleConfirmCheckIn}
                disabled={checkInMutation.isPending}
                className={`px-5 py-2 rounded-lg text-white font-semibold shadow transition flex items-center gap-2 cursor-pointer text-sm ${
                  checkInModalData.isWithinRange
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-[#0f3b7d] hover:bg-[#0c2f64]'
                }`}
              >
                {checkInMutation.isPending ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Đang xử lý...</span>
                  </>
                ) : (
                  <span>Xác Nhận Check-in</span>
                )}
              </button>
            </div>
          </div>
        </div>
        </Portal>
      )}
    </div>
  );
};

export default TripMapPage;

