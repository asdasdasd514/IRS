import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
  ChevronUp,
  ChevronDown,
  Navigation,
  CheckCircle,
  Clock,
  MapPin,
  Car,
  Info,
  CheckCircle2,
  ArrowUpDown,
  Utensils,
  FileSpreadsheet,
  Flag,
} from 'lucide-react';
import type { NextHopCandidate, Waypoint, Location } from '../../types';
import { calculateDistance } from '../../utils';

interface BottomSheetProps {
  isExpanded: boolean;
  onToggle: () => void;
  recommended: NextHopCandidate | null;
  alternatives: NextHopCandidate[];
  totalUnvisited: number;
  totalUnvisitedSchools: number;
  isLoading: boolean;
  onNavigate: (waypoint: Waypoint) => void;
  onCheckIn: (waypoint: Waypoint) => void;
  onSelectWaypoint: (waypoint: Waypoint) => void;
  onCompleteRestStop?: (waypoint: Waypoint) => void;
  onRemoveRestStop?: (waypointId: string) => void;
  onCompleteTripAndReport?: () => void;
  currentLocation: Location | null;
  allWaypoints?: Waypoint[];
  visitedWaypoints?: Waypoint[];
  waypointTickets?: Record<string, number>;
  trip?: any;
  showVisitedSheet?: boolean;
  onToggleVisitedSheet?: (show: boolean) => void;
}

export const BottomSheet: React.FC<BottomSheetProps> = ({
  isExpanded,
  onToggle,
  recommended,
  alternatives: _alternatives,
  totalUnvisited: _totalUnvisited,
  totalUnvisitedSchools,
  isLoading,
  onNavigate,
  onCheckIn,
  onSelectWaypoint,
  onCompleteRestStop,
  onRemoveRestStop,
  onCompleteTripAndReport,
  currentLocation,
  allWaypoints = [],
  visitedWaypoints = [],
  waypointTickets = {},
  trip,
  showVisitedSheet = false,
  onToggleVisitedSheet,
}) => {
  // Thứ tự hiển thị timeline: Mặc định false = Trên xuống dưới (Xuất phát ở trên, điểm cuối ở dưới) để dễ theo dõi theo giờ
  const [isBottomUp, setIsBottomUp] = useState(false);
  const recommendedRef = useRef<HTMLDivElement | null>(null);

  // Tự động cuộn tới điểm tiếp theo (Màu ĐỎ) khi mở rộng thẻ
  useEffect(() => {
    if (isExpanded && recommendedRef.current) {
      const timer = setTimeout(() => {
        recommendedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [isExpanded, isBottomUp]);

  // Xác định điểm đầu cho timeline
  const { startName } = useMemo(() => {
    let sName = trip?.start_point?.name || '';
    let eName = '';

    if (!sName && allWaypoints.length > 0) {
      sName = allWaypoints[0].name;
    }
    if (allWaypoints.length > 1) {
      eName = allWaypoints[allWaypoints.length - 1].name;
    } else if (trip?.destinations && trip.destinations.length > 0) {
      eName = trip.destinations[trip.destinations.length - 1].name;
    }

    if (!sName) sName = 'Điểm xuất phát';

    return {
      startName: sName.replace(/\s*\(-?\d+\.\d+,\s*-?\d+\.\d+\)\s*$/, ''),
      endName: eName || recommended?.waypoint?.name || 'Điểm đến',
    };
  }, [trip, allWaypoints, recommended]);

  // Kiểm tra điểm đề xuất có phải là điểm dừng chân/quán ăn không
  const isRecommendedRestStop = recommended?.waypoint?.type === 'REST_STOP';

  // Khoảng cách GPS thực tế từ vị trí hiện tại đến điểm đề xuất
  const distToRecommended = currentLocation && recommended
    ? calculateDistance(
        currentLocation.lat,
        currentLocation.lng,
        recommended.waypoint.lat,
        recommended.waypoint.lng
      )
    : null;
  const isInsideCheckInRange = distToRecommended !== null && distToRecommended <= 200;

  // Xây dựng danh sách toàn bộ các chặng timeline theo đúng trình tự thời gian
  const timelineNodes = useMemo(() => {
    // 1. Phân loại các điểm dừng:
    // a) Điểm đã ghé (visited): sắp xếp theo thời gian ghé hoặc visit_order
    const visitedList = allWaypoints
      .filter((w) => w.is_visited)
      .sort((a, b) => {
        const tA = a.visited_at ? new Date(a.visited_at).getTime() : 0;
        const tB = b.visited_at ? new Date(b.visited_at).getTime() : 0;
        return tA - tB || (a.visit_order || 0) - (b.visit_order || 0);
      });

    // b) Điểm chưa đi (unvisited)
    const unvisitedList = allWaypoints.filter((w) => !w.is_visited);

    // c) Xác định điểm tiếp theo (recommended) - chỉ active khi chuyến đi CHƯA hoàn thành
    const isCompletedTrip = trip?.status === 'completed';
    const recWp = isCompletedTrip
      ? null
      : recommended?.waypoint
      ? unvisitedList.find((w) => w.id === recommended.waypoint.id) || null
      : unvisitedList[0] || null;

    // d) Các điểm chưa đi còn lại (loại trừ điểm recommended)
    // Sắp xếp các điểm còn lại theo thứ tự ghé thăm (visit_order)
    const remainingUnvisited = unvisitedList
      .filter((w) => !recWp || w.id !== recWp.id)
      .sort((a, b) => {
        const orderA = a.visit_order ?? 999;
        const orderB = b.visit_order ?? 999;
        return orderA - orderB;
      });

    // e) Chuỗi hành trình từ Xuất phát -> Điểm đã ghé -> Điểm đến tiếp theo (ĐỎ) -> Các chặng tiếp theo -> Đích đến:
    const chronologicalWaypoints: Waypoint[] = [];
    chronologicalWaypoints.push(...visitedList);
    if (recWp) {
      chronologicalWaypoints.push(recWp);
    }
    chronologicalWaypoints.push(...remainingUnvisited);

    // Điểm kết thúc thực sự của toàn bộ chuyến đi là điểm chưa đi cuối cùng
    const finalWaypointId = remainingUnvisited.length > 0
      ? remainingUnvisited[remainingUnvisited.length - 1].id
      : (chronologicalWaypoints.length > 0 ? chronologicalWaypoints[chronologicalWaypoints.length - 1].id : null);

    // 2. Điểm xuất phát
    const startDepTime =
      trip?.start_point?.departure_time ||
      trip?.start_point?.start_departure_time ||
      trip?.destinations?.[0]?.start_departure_time ||
      trip?.start_point?.preferred_time ||
      '07:30';
    const startNode = {
      isStart: true,
      id: 'start-point',
      name: startName,
      timeText: `Khởi hành lúc ${startDepTime}`,
      arrTime: '',
      depTime: startDepTime,
      isRec: false,
      isVisited: true,
      isLast: false,
      isRestStop: false,
      isLunchBreak: false,
      waypoint: null as Waypoint | null,
    };

    // 3. Chuyển đổi các waypoints thành timeline nodes
    const waypointNodes = chronologicalWaypoints.map((wp) => {
      const isRec = recWp?.id === wp.id;
      const isRestStop = wp.type === 'REST_STOP';
      const isFinalDestination = wp.id === finalWaypointId && !isRec && !wp.is_visited;

      const fixedTime = (wp as any).preferred_visit_time;
      const arrTime = fixedTime || (wp as any).estimated_arrival_time;
      const vDur = (wp as any).visit_duration_minutes;
      const isFlexibleDur = vDur === 0;
      const depTime = isFlexibleDur ? '' : (wp as any).departure_time;
      let liveEtaText = '';
      if (isRec && recommended?.duration_seconds) {
        const etaDate = new Date(Date.now() + recommended.duration_seconds * 1000);
        const etaHHMM = etaDate.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
        liveEtaText = `Dự kiến đến ${etaHHMM} (${recommended.duration_text})`;
      }
      let timeText = !fixedTime && liveEtaText
        ? liveEtaText
        : arrTime && depTime
        ? `Đến ${arrTime} · Rời ${depTime}`
        : arrTime
        ? (isFlexibleDur ? `Dự kiến đến ${arrTime}` : `Đến ${arrTime}`)
        : (isRec && recommended?.duration_text ? `Đến sau ${recommended.duration_text}` : 'Theo thứ tự chặng');

      if (wp.is_visited) {
        const visitedDate = wp.visited_at
          ? new Date(/[zZ]$|[+-]\d{2}:?\d{2}$/.test(String(wp.visited_at).trim()) ? wp.visited_at : `${wp.visited_at}Z`)
          : null;
        timeText = visitedDate && !isNaN(visitedDate.getTime())
          ? `Đã ghé: ${visitedDate.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false })}`
          : 'Đã hoàn tất check-in';
      }

      return {
        isStart: false,
        id: wp.id,
        name: wp.name,
        timeText,
        arrTime: arrTime || '',
        depTime: depTime || '',
        isRec,
        isVisited: !!wp.is_visited,
        isLast: isFinalDestination,
        isRestStop,
        isLunchBreak: false,
        waypoint: wp,
      };
    });

    const parseHHMM = (val?: string): number | null => {
      const s = String(val || '').trim();
      if (!s || !s.includes(':')) return null;
      const [h, m] = s.split(':').map(Number);
      if (isNaN(h) || isNaN(m)) return null;
      return h * 60 + m;
    };

    const lunchEnabled = trip?.start_point?.lunch_break_enabled ?? false;
    const lunchStartStr = trip?.start_point?.lunch_break_start || '11:30';
    const lunchEndStr = trip?.start_point?.lunch_break_end || '13:30';
    const lunchStartMins = lunchEnabled ? parseHHMM(lunchStartStr) : null;
    const lunchEndMins = lunchEnabled ? parseHHMM(lunchEndStr) : null;

    const rawChronological = [startNode, ...waypointNodes];
    const fullChronologicalList: typeof rawChronological = [];
    let lunchInserted = false;
    for (let i = 0; i < rawChronological.length; i++) {
      const cur = rawChronological[i];
      if (
        !lunchInserted &&
        i > 0 &&
        lunchStartMins !== null &&
        lunchEndMins !== null &&
        lunchStartMins < lunchEndMins
      ) {
        const prevDep = parseHHMM(rawChronological[i - 1].depTime);
        const curArr = parseHHMM(cur.arrTime);
        if (prevDep !== null && curArr !== null && prevDep <= lunchStartMins + 15 && curArr >= lunchEndMins) {
          lunchInserted = true;
          fullChronologicalList.push({
            isStart: false,
            id: 'lunch-break-node',
            name: 'Nghỉ trưa',
            timeText: `Khung giờ nghỉ trưa (${lunchStartStr} – ${lunchEndStr})`,
            arrTime: lunchStartStr,
            depTime: lunchEndStr,
            isRec: false,
            isVisited: false,
            isLast: false,
            isRestStop: false,
            isLunchBreak: true,
            waypoint: null as Waypoint | null,
          });
        }
      }
      fullChronologicalList.push(cur);
    }

    // Nếu isBottomUp = true: Điểm đi trước (Xuất phát, đã đi, chặng trước) ở DƯỚI,
    // các điểm tiếp theo và đích đến ở BÊN TRÊN
    // -> Đảo ngược danh sách:
    // [Điểm kết thúc (TRÊN CÙNG), ..., Điểm tiếp theo (ĐỎ), (Đã đi...), Điểm xuất phát (DƯỚI CÙNG)]
    return isBottomUp ? [...fullChronologicalList].reverse() : fullChronologicalList;
  }, [startName, trip, allWaypoints, recommended, isBottomUp]);

  return (
    <div
      className={`absolute bottom-3 left-3 sm:bottom-4 sm:left-4 z-[1000] w-[calc(100%-1.5rem)] sm:w-[calc(100%-2rem)] max-w-sm sm:max-w-md bg-white/98 backdrop-blur-md rounded-[5px] shadow-2xl border border-slate-200/90 transition-all duration-300 pointer-events-auto flex flex-col overflow-hidden ${
        isExpanded ? 'max-h-[76dvh] sm:max-h-[82vh]' : ''
      }`}
    >
      {!isExpanded ? (
        /* ========================================================================= */
        /* 1. GIAO DIỆN KHI GỘP XUỐNG: HIỂN THỊ TRỰC TIẾP ĐIỂM TỚI (COMPACT VIEW)     */
        /* ========================================================================= */
        isLoading ? (
          <div className="p-3 bg-white flex items-center justify-center gap-2 text-xs text-slate-600 font-medium">
            <div className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
            <span>Đang tính lộ trình...</span>
          </div>
        ) : recommended ? (
          <div className="p-2.5 sm:p-3.5 bg-white space-y-2">
            {/* Hàng 1: Icon, Tên điểm tới, Thời gian, Khoảng cách và Nút mở rộng */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                {/* Biểu tượng ô tô / điểm đến bo góc 5px */}
                <div
                  className={`w-9 h-9 rounded-[5px] flex items-center justify-center shrink-0 shadow-xs ${
                    isRecommendedRestStop
                      ? 'bg-orange-50 text-orange-600 border border-orange-200'
                      : 'bg-[#E8F1FC] text-[#1A56DB] border border-blue-200'
                  }`}
                >
                  {isRecommendedRestStop ? <Utensils className="w-4 h-4" /> : <Car className="w-4 h-4" />}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="hidden sm:flex items-center gap-1.5 flex-wrap mb-0.5">
                    <span className="px-1.5 py-0.5 rounded-[5px] bg-red-50 text-red-600 text-[10px] font-bold border border-red-200 flex items-center gap-1">
                      ⭐ {isRecommendedRestStop ? 'Điểm ăn uống' : 'Tiếp theo'} · Còn {totalUnvisitedSchools}
                    </span>
                  </div>

                  <h3
                    className={`text-xs sm:text-sm font-bold truncate ${
                      isRecommendedRestStop ? 'text-red-600' : 'text-slate-900'
                    }`}
                    title={recommended.waypoint.name}
                  >
                    {isRecommendedRestStop && '🍽️ '}
                    {recommended.waypoint.name}
                  </h3>

                  <div className="flex items-center gap-x-2 text-[11px] sm:text-xs text-slate-500 font-medium mt-0.5 flex-wrap">
                    <span className="text-blue-600 font-bold flex items-center gap-1">
                      <Clock className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                      {recommended.duration_text}
                    </span>
                    <span className="text-emerald-600 font-semibold flex items-center gap-1">
                      <MapPin className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                      {recommended.distance_text}
                    </span>
                    <span className="sm:hidden text-slate-400 font-semibold">
                      · Còn {totalUnvisitedSchools}
                    </span>
                    {(() => {
                      const wpAny = recommended.waypoint as any;
                      const fixedTime = wpAny.preferred_visit_time;
                      const isFlexible = wpAny.visit_duration_minutes === 0;
                      const depTime = isFlexible ? '' : wpAny.departure_time;
                      let label = '';
                      if (!fixedTime && recommended.duration_seconds) {
                        const etaDate = new Date(Date.now() + recommended.duration_seconds * 1000);
                        const etaHHMM = etaDate.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
                        label = `Dự kiến ${etaHHMM}`;
                      } else if (fixedTime || wpAny.estimated_arrival_time) {
                        const arr = fixedTime || wpAny.estimated_arrival_time;
                        label = `${fixedTime ? 'Đến' : 'Dự kiến'} ${arr}${depTime ? ` · Rời ${depTime}` : ''}`;
                      }
                      if (!label) return null;
                      return (
                        <span className="hidden sm:inline-block text-indigo-700 font-bold bg-indigo-50 px-1.5 py-0.5 rounded text-[11px]">
                          {label}
                        </span>
                      );
                    })()}
                    {recommended.waypoint.address && (
                      <span className="text-slate-400 text-[11px] truncate max-w-[140px] hidden sm:inline" title={recommended.waypoint.address}>
                        {recommended.waypoint.address}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Nút bấm mở rộng toàn bộ lộ trình */}
              <button
                onClick={onToggle}
                className="p-1.5 px-2 rounded-[5px] hover:bg-slate-100 text-slate-700 border border-slate-200/90 bg-slate-50 text-xs font-bold transition flex items-center gap-1 cursor-pointer shrink-0 shadow-2xs"
                title="Mở rộng chi tiết lộ trình"
              >
                <span className="text-[11px] font-bold text-slate-700">Lộ trình</span>
                <ChevronUp className="w-4 h-4 text-slate-600" />
              </button>
            </div>

            {/* Hàng 2: Các nút hành động nhanh */}
            {isRecommendedRestStop ? (
              <div className="flex items-center gap-1.5 pt-1.5 border-t border-slate-100">
                <button
                  onClick={() => onNavigate(recommended.waypoint)}
                  className="flex-1 bg-blue-600 hover:bg-blue-700 text-white py-1.5 px-2.5 rounded-[5px] font-bold flex items-center justify-center gap-1.5 text-xs shadow-xs transition cursor-pointer"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  Chỉ đường
                </button>
                {onCompleteRestStop && (
                  <button
                    onClick={() => onCompleteRestStop(recommended.waypoint)}
                    className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white py-1.5 px-2.5 rounded-[5px] font-bold flex items-center justify-center gap-1.5 text-xs shadow-xs transition cursor-pointer"
                    title="Xác nhận đã ghé xong"
                  >
                    <CheckCircle className="w-3.5 h-3.5" />
                    Ghé xong
                  </button>
                )}
                {onRemoveRestStop && (
                  <button
                    onClick={() => onRemoveRestStop(recommended.waypoint.id)}
                    className="px-2.5 py-1.5 bg-slate-100 hover:bg-red-50 text-slate-500 hover:text-red-600 rounded-[5px] font-bold text-xs transition cursor-pointer"
                    title="Xóa quán"
                  >
                    ✕
                  </button>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-1.5 pt-1.5 border-t border-slate-100">
                <button
                  onClick={() => onNavigate(recommended.waypoint)}
                  className="flex-1 bg-blue-600 hover:bg-blue-700 text-white py-1.5 px-2.5 rounded-[5px] font-bold flex items-center justify-center gap-1.5 text-xs shadow-xs transition cursor-pointer"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  Chỉ đường
                </button>
                <button
                  onClick={() => onCheckIn(recommended.waypoint)}
                  className={`flex-1 py-1.5 px-2.5 rounded-[5px] font-bold flex items-center justify-center gap-1.5 text-xs shadow-xs transition cursor-pointer ${
                    isInsideCheckInRange
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white ring-2 ring-emerald-300 animate-pulse'
                      : 'bg-emerald-500 hover:bg-emerald-600 text-white'
                  }`}
                >
                  <CheckCircle className="w-3.5 h-3.5" />
                  {isInsideCheckInRange ? 'Đã tới' : 'Check-in'}
                </button>
                <button
                  onClick={() => onSelectWaypoint(recommended.waypoint)}
                  className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-[5px] text-xs font-semibold flex items-center gap-1 transition cursor-pointer"
                  title="Thông tin trường"
                >
                  <Info className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Chi tiết</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="p-2.5 sm:p-3.5 bg-white flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-[5px] bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h4 className="text-xs sm:text-sm font-bold text-slate-900 truncate">Đã hoàn thành!</h4>
                <p className="text-[11px] text-slate-500 font-medium truncate">
                  {visitedWaypoints.length} điểm đã ghé
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {onCompleteTripAndReport && (trip?.status === 'completed' || totalUnvisitedSchools === 0) && (
                <button
                  onClick={onCompleteTripAndReport}
                  className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-[5px] text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer shadow-xs"
                  title={
                    trip?.status === 'completed'
                      ? 'Xem báo cáo'
                      : 'Hoàn thành chuyến đi'
                  }
                >
                  {trip?.status === 'completed' ? (
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  <span>{trip?.status === 'completed' ? 'Báo cáo' : 'Hoàn thành'}</span>
                </button>
              )}
              <button
                onClick={onToggle}
                className="px-2.5 py-1.5 bg-[#0F3A66] hover:bg-[#0c2e52] text-white rounded-[5px] text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer shrink-0 shadow-2xs"
              >
                <span>Lộ trình</span>
                <ChevronUp className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )
      ) : (
        /* ========================================================================= */
        /* 2. GIAO DIỆN KHI MỞ RỘNG (EXPANDED): HEADER + TABS + TIMELINE CHI TIẾT   */
        /* ========================================================================= */
        <>
          {/* HEADER CARD */}
          <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0 bg-white">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-[5px] bg-[#E8F1FC] text-[#1A56DB] flex items-center justify-center shrink-0">
                <Car className="w-4 h-4" />
              </div>

              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 leading-tight whitespace-nowrap">
                  Lộ trình
                </h3>
                <p className="text-[11px] text-slate-500 font-medium truncate mt-0.5">
                  {totalUnvisitedSchools > 0 ? `Còn ${totalUnvisitedSchools} điểm cần đi` : 'Đã hoàn thành tất cả điểm'}
                </p>
              </div>
            </div>

            {/* Nút hành động góc phải */}
            <div className="flex items-center gap-1.5 shrink-0">
              {onCompleteTripAndReport && (trip?.status === 'completed' || totalUnvisitedSchools === 0) && (
                <button
                  onClick={onCompleteTripAndReport}
                  className="px-2 py-1.5 rounded-[5px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 transition shadow-xs cursor-pointer"
                  title={
                    trip?.status === 'completed'
                      ? 'Xem báo cáo tổng kết tuyển sinh'
                      : 'Hoàn thành chuyến đi'
                  }
                >
                  {trip?.status === 'completed' ? (
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  <span className="text-[11px]">{trip?.status === 'completed' ? 'Báo cáo' : 'Hoàn thành'}</span>
                </button>
              )}

              {!showVisitedSheet && (
                <button
                  onClick={() => setIsBottomUp(!isBottomUp)}
                  className="px-2 py-1.5 rounded-[5px] bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1 transition cursor-pointer"
                  title={isBottomUp ? 'Đổi sang Trên xuống' : 'Đổi sang Dưới lên'}
                >
                  <ArrowUpDown className="w-3.5 h-3.5 text-blue-600" />
                  <span className="text-[11px] font-bold text-slate-700">
                    {isBottomUp ? 'Dưới lên' : 'Trên xuống'}
                  </span>
                </button>
              )}

              <button
                onClick={onToggle}
                className="p-1.5 rounded-[5px] hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition cursor-pointer"
                title="Thu gọn thẻ"
              >
                <ChevronDown className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Tabs chuyển đổi Lộ trình chưa đi / Đã ghé */}
          {onToggleVisitedSheet && (
            <div className="px-3.5 py-1.5 bg-slate-50 border-b border-slate-100 flex items-center gap-2 shrink-0">
              <button
                onClick={() => onToggleVisitedSheet(false)}
                className={`flex-1 py-1.5 px-2.5 rounded-[5px] text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                  !showVisitedSheet
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-200/60'
                }`}
              >
                <span>Chưa đi ({allWaypoints.filter(w => !w.is_visited).length})</span>
              </button>
              <button
                onClick={() => onToggleVisitedSheet(true)}
                className={`flex-1 py-1.5 px-2.5 rounded-[5px] text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                  showVisitedSheet
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-200/60'
                }`}
              >
                <CheckCircle className="w-3.5 h-3.5" />
                <span>Đã đi ({visitedWaypoints.length})</span>
              </button>
            </div>
          )}

          {/* Loading state trong expanded */}
          {isLoading && (
            <div className="flex items-center justify-center py-5">
              <div className="w-5 h-5 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
              <span className="ml-2 text-xs text-slate-600 font-medium">Đang tính lộ trình...</span>
            </div>
          )}

      {/* ========================================================================= */}
      {/* 2. EXPANDED VIEW - TIMELINE LỘ TRÌNH (ĐI TRƯỚC Ở DƯỚI, TIẾP THEO Ở TRÊN) */}
      {/* ========================================================================= */}
      {!isLoading && isExpanded && !showVisitedSheet && (
        <div className="p-3.5 sm:p-5 pt-2.5 overflow-y-auto flex-1 bg-white">
          <div className="flex flex-col">
            {timelineNodes.map((node, idx) => {
              const isFirstRow = idx === 0;
              const isLastRow = idx === timelineNodes.length - 1;

              if (node.isLunchBreak) {
                return (
                  <div key={node.id} className="flex items-stretch gap-3">
                    <div className="flex flex-col items-center w-6 shrink-0">
                      <div className={`w-[2px] h-2.5 ${isFirstRow ? 'bg-transparent' : 'bg-slate-200'}`} />
                      <div className="w-6 h-6 rounded-full border-2 border-amber-400 bg-amber-50 text-amber-600 flex items-center justify-center text-[11px] shrink-0">
                        ☕
                      </div>
                      {!isLastRow && <div className="w-[2px] flex-1 bg-slate-200 min-h-[10px]" />}
                    </div>
                    <div className="flex-1 min-w-0 mb-2.5 sm:mb-3 flex items-center">
                      <div className="px-2.5 py-1 rounded-[5px] bg-amber-50/90 border border-amber-200 text-[11px] font-semibold text-amber-800">
                        {node.timeText}
                      </div>
                    </div>
                  </div>
                );
              }

              // 1. Render Icon cho từng loại điểm
              let nodeIcon = (
                <div className="w-6 h-6 rounded-full border-[3.5px] border-[#CBD5E1] bg-white shadow-xs shrink-0" />
              );

              if (node.isStart) {
                nodeIcon = (
                  <div className="w-6 h-6 rounded-full border-[3.5px] border-[#0F3A66] bg-white shadow-xs shrink-0" />
                );
              } else if (node.isLast && !node.isRec && !node.isVisited) {
                nodeIcon = (
                  <div className="w-6 h-6 rounded-full bg-rose-600 text-white flex items-center justify-center ring-4 ring-rose-50 shadow-xs shrink-0">
                    <Flag className="w-3.5 h-3.5" />
                  </div>
                );
              } else if (node.isRec) {
                nodeIcon = (
                  <div className="w-6 h-6 rounded-full bg-[#0f3b7d] text-white flex items-center justify-center ring-4 ring-blue-100 shadow-sm shrink-0">
                    <Navigation className="w-3 h-3" />
                  </div>
                );
              } else if (node.isVisited) {
                nodeIcon = (
                  <div className="w-6 h-6 rounded-full bg-emerald-500 text-white flex items-center justify-center shadow-xs text-xs font-bold shrink-0">
                    ✓
                  </div>
                );
              } else if (node.isRestStop) {
                nodeIcon = (
                  <div className="w-6 h-6 rounded-full border-[2.5px] border-orange-500 bg-orange-50 text-orange-600 flex items-center justify-center shadow-xs text-[11px] shrink-0">
                    🍽️
                  </div>
                );
              }

              return (
                <div
                  key={node.id}
                  ref={node.isRec ? recommendedRef : undefined}
                  className="flex items-stretch gap-3"
                >
                  {/* Cột trục dọc & icon: luôn thẳng hàng tuyệt đối và không cắt ngang thẻ */}
                  <div className="flex flex-col items-center w-6 shrink-0">
                    <div className={`w-[2px] h-3 ${isFirstRow ? 'bg-transparent' : 'bg-slate-200'}`} />
                    {nodeIcon}
                    {!isLastRow && <div className="w-[2px] flex-1 bg-slate-200 min-h-[12px]" />}
                  </div>

                  {/* Thẻ nội dung bên phải */}
                  <div
                    className={`flex-1 min-w-0 p-2.5 sm:p-3 rounded-xl transition ${
                      isLastRow ? '' : 'mb-2.5 sm:mb-3'
                    } ${
                      node.isRec
                        ? 'bg-[#f4f8ff] border border-blue-300 shadow-sm'
                        : node.isLast && !node.isVisited
                        ? 'bg-rose-50/60 border border-rose-200'
                        : 'hover:bg-slate-50 border border-transparent'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h4 className={`font-bold text-sm leading-snug truncate ${
                        node.isRec
                          ? 'text-slate-900'
                          : node.isVisited && !node.isStart
                          ? 'text-slate-400 line-through'
                          : 'text-slate-900'
                      }`}>
                        {node.isRestStop && '🍽️ '}
                        {node.name}
                      </h4>

                      {/* Huy hiệu */}
                      {node.isRec && (
                        <span className="shrink-0 px-2 py-0.5 rounded-md bg-[#0f3b7d] text-white font-bold text-[10px]">
                          {node.isRestStop ? 'Điểm ăn uống' : 'Tiếp theo'}
                        </span>
                      )}
                      {node.isLast && !node.isRec && !node.isVisited && (
                        <span className="shrink-0 px-2 py-0.5 rounded-md bg-rose-100 text-rose-700 font-bold text-[10px] border border-rose-200">
                          Điểm cuối
                        </span>
                      )}
                      {node.isStart && (
                        <span className="shrink-0 px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 font-semibold text-[10px] border border-slate-200">
                          Xuất phát
                        </span>
                      )}
                      {node.isRestStop && !node.isRec && (
                        <span className="shrink-0 px-2 py-0.5 rounded-md bg-orange-100 text-orange-700 font-semibold text-[10px] border border-orange-200">
                          Quán ăn
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-600 font-medium mt-1 flex items-center gap-2 flex-wrap">
                      <span>{node.timeText}</span>
                      {node.isRec && recommended?.distance_text && (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                          <MapPin className="w-3 h-3" />
                          {recommended.distance_text}
                        </span>
                      )}
                    </p>

                    {/* Nút hành động nhanh trong thẻ */}
                    {node.isRec && node.waypoint && (
                      <div className="flex items-center gap-2 mt-2.5 pt-2 border-t border-slate-100">
                        {node.isRestStop ? (
                          <>
                            <button
                              onClick={() => onNavigate(node.waypoint!)}
                              className="flex-1 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white py-2 px-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs transition cursor-pointer"
                            >
                              <Navigation className="w-3.5 h-3.5" />
                              Chỉ đường
                            </button>
                            {onCompleteRestStop && (
                              <button
                                onClick={() => onCompleteRestStop(node.waypoint!)}
                                className="flex-1 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white py-2 px-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs transition cursor-pointer"
                                title="Xác nhận đã ghé xong"
                              >
                                <CheckCircle className="w-3.5 h-3.5" />
                                Ghé xong
                              </button>
                            )}
                            {onRemoveRestStop && (
                              <button
                                onClick={() => onRemoveRestStop(node.waypoint!.id)}
                                className="bg-slate-100 hover:bg-red-50 text-slate-600 hover:text-red-600 py-2 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center transition cursor-pointer"
                                title="Xóa quán"
                              >
                                ✕
                              </button>
                            )}
                          </>
                        ) : (
                          <>
                            <button
                              onClick={() => onNavigate(node.waypoint!)}
                              className="flex-1 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white py-2 px-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs transition cursor-pointer"
                            >
                              <Navigation className="w-3.5 h-3.5" />
                              Chỉ đường
                            </button>
                            <button
                              onClick={() => onCheckIn(node.waypoint!)}
                              className="flex-1 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white py-2 px-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs transition cursor-pointer"
                            >
                              <CheckCircle className="w-3.5 h-3.5" />
                              Check-in
                            </button>
                            <button
                              onClick={() => onSelectWaypoint(node.waypoint!)}
                              className="bg-slate-100 hover:bg-slate-200 text-slate-700 py-1.5 px-2 rounded-[5px] text-xs font-semibold flex items-center gap-1 transition cursor-pointer"
                            >
                              <Info className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Chi tiết</span>
                            </button>
                          </>
                        )}
                      </div>
                    )}

                    {/* Nút xóa nhanh nếu là quán ăn chưa tới lượt */}
                    {!node.isRec && node.isRestStop && !node.isVisited && node.waypoint && onRemoveRestStop && (
                      <div className="flex gap-2 mt-1">
                        <button
                          onClick={() => onRemoveRestStop(node.waypoint!.id)}
                          className="text-[11px] text-slate-400 hover:text-red-500 font-medium flex items-center gap-1 transition"
                        >
                          ✕ Xóa quán
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 3. VIEW DANH SÁCH ĐÃ ĐI */}
      {/* ========================================================================= */}
      {!isLoading && showVisitedSheet && (
        <div className="p-4 sm:p-5 pt-3 overflow-y-auto flex-1 bg-white space-y-2.5">
          {visitedWaypoints.length === 0 ? (
            <div className="py-8 text-center text-slate-500 text-xs">
              <MapPin className="w-8 h-8 text-slate-300 mx-auto mb-1.5" />
              Chưa có điểm nào được check-in trong chuyến này
            </div>
          ) : (
            visitedWaypoints.map((wp) => {
              const isRestStop = wp.type === 'REST_STOP';

              return (
                <div
                  key={wp.id}
                  className="p-3 bg-slate-50 rounded-[5px] border border-slate-200/80 flex items-center justify-between gap-2"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <h5 className="font-bold text-slate-800 text-xs truncate">
                        {isRestStop && '🍽️ '}
                        {wp.name}
                      </h5>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {isRestStop
                        ? (wp.visited_at
                            ? `Đã ghé: ${new Date(wp.visited_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`
                            : 'Đã ghé ăn uống')
                        : (wp.visited_at
                            ? `Đã ghé: ${new Date(wp.visited_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`
                            : 'Đã hoàn tất check-in')}
                    </p>
                    {!isRestStop && waypointTickets[wp.id] !== undefined && waypointTickets[wp.id] > 0 && (
                      <span className="text-[10px] text-emerald-700 font-bold bg-emerald-50 px-1.5 py-0.5 rounded-[5px] border border-emerald-200 inline-block mt-1">
                        🎫 {waypointTickets[wp.id]} phiếu thu thập
                      </span>
                    )}
                  </div>

                  {/* Quán ăn không hiển thị nút Xem thông tin trường học */}
                  {!isRestStop && (
                    <button
                      onClick={() => onSelectWaypoint(wp)}
                      className="px-2.5 py-1.5 rounded-[5px] bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-semibold shrink-0 cursor-pointer"
                    >
                      Xem
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </>
  )}
</div>
  );
};

export default BottomSheet;
