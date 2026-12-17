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

// Trích xuất địa danh/tỉnh thành ngắn gọn khớp phong cách Hình 2 ("Đồng Nai → BR Vũng Tàu")
function extractLocationName(name: string, address?: string): string {
  const text = `${address || ''} ${name || ''}`.toLowerCase();
  if (text.includes('vũng tàu') || text.includes('bà rịa') || text.includes('brvt')) return 'BR Vũng Tàu';
  if (text.includes('đồng nai') || text.includes('biên hòa') || text.includes('long thành') || text.includes('nhơn trạch')) return 'Đồng Nai';
  if (text.includes('bình dương') || text.includes('thủ dầu một') || text.includes('dĩ an') || text.includes('thuận an')) return 'Bình Dương';
  if (text.includes('hồ chí minh') || text.includes('tp.hcm') || text.includes('sài gòn') || text.includes('thủ đức')) return 'TP. Hồ Chí Minh';
  if (text.includes('tây ninh')) return 'Tây Ninh';
  if (text.includes('bình phước')) return 'Bình Phước';
  if (text.includes('long an')) return 'Long An';
  if (text.includes('tiền giang') || text.includes('mỹ tho')) return 'Tiền Giang';
  if (text.includes('cần thơ')) return 'Cần Thơ';
  if (text.includes('bình thuận') || text.includes('phan thiết')) return 'Bình Thuận';
  if (text.includes('lâm đồng') || text.includes('đà lạt')) return 'Lâm Đồng';
  return name.replace('Trường THPT ', '').replace('Trường Đại học ', 'ĐH ').replace('THPT ', '');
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

  // Xác định điểm đầu và điểm cuối cho phụ đề lộ trình (VD: "Đồng Nai → BR Vũng Tàu")
  const { startName, routeSubtitle } = useMemo(() => {
    let sName = trip?.start_point?.name || '';
    let sAddress = trip?.start_point?.address || '';
    let eName = '';
    let eAddress = '';

    if (!sName && allWaypoints.length > 0) {
      sName = allWaypoints[0].name;
      sAddress = allWaypoints[0].address || '';
    }
    if (allWaypoints.length > 1) {
      eName = allWaypoints[allWaypoints.length - 1].name;
      eAddress = allWaypoints[allWaypoints.length - 1].address || '';
    } else if (trip?.destinations && trip.destinations.length > 0) {
      eName = trip.destinations[trip.destinations.length - 1].name;
      eAddress = trip.destinations[trip.destinations.length - 1].address || '';
    }

    if (!sName) sName = 'Điểm xuất phát';
    if (!eName) eName = recommended?.waypoint?.name || 'Điểm đến';

    const cleanS = extractLocationName(sName, sAddress);
    const cleanE = extractLocationName(eName, eAddress);

    return {
      startName: sName,
      endName: eName,
      routeSubtitle: `${cleanS} → ${cleanE}`,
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
  const isInsideCheckInRange = distToRecommended !== null && distToRecommended <= 30;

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

    // c) Xác định điểm tiếp theo (recommended) - điểm cần đi tới ngay bây giờ (Màu ĐỎ ⭐)
    const recWp = recommended?.waypoint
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

      const arrTime = (wp as any).preferred_visit_time || (wp as any).estimated_arrival_time;
      const depTime = (wp as any).departure_time;
      let timeText = arrTime && depTime
        ? `Đến ${arrTime} · Rời ${depTime}`
        : arrTime
        ? `Đến ${arrTime}`
        : (isRec && recommended?.duration_text ? `Đến sau ${recommended.duration_text}` : 'Theo thứ tự chặng');

      if (wp.is_visited) {
        timeText = wp.visited_at
          ? `Đã ghé: ${new Date(wp.visited_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`
          : 'Đã hoàn tất check-in';
      }

      return {
        isStart: false,
        id: wp.id,
        name: wp.name,
        timeText: isFinalDestination ? `Điểm kết thúc • ${timeText}` : timeText,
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
      className={`absolute bottom-4 left-4 z-[1000] w-[calc(100%-2rem)] max-w-sm sm:max-w-md bg-white/98 backdrop-blur-md rounded-[5px] shadow-2xl border border-slate-200/90 transition-all duration-300 pointer-events-auto flex flex-col overflow-hidden ${
        isExpanded ? 'max-h-[82vh]' : ''
      }`}
    >
      {!isExpanded ? (
        /* ========================================================================= */
        /* 1. GIAO DIỆN KHI GỘP XUỐNG: HIỂN THỊ TRỰC TIẾP ĐIỂM TỚI (COMPACT VIEW)     */
        /* ========================================================================= */
        isLoading ? (
          <div className="p-4 bg-white flex items-center justify-center gap-2.5 text-xs text-slate-600 font-medium">
            <div className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
            <span>Đang tối ưu chặng tiếp theo...</span>
          </div>
        ) : recommended ? (
          <div className="p-3.5 sm:p-4 bg-white space-y-2.5">
            {/* Hàng 1: Icon, Tên điểm tới, Thời gian, Khoảng cách và Nút mở rộng */}
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                {/* Biểu tượng ô tô / điểm đến bo góc 5px */}
                <div
                  className={`w-10 h-10 rounded-[5px] flex items-center justify-center shrink-0 shadow-xs mt-0.5 ${
                    isRecommendedRestStop
                      ? 'bg-orange-50 text-orange-600 border border-orange-200'
                      : 'bg-[#E8F1FC] text-[#1A56DB] border border-blue-200'
                  }`}
                >
                  {isRecommendedRestStop ? <Utensils className="w-5 h-5" /> : <Car className="w-5 h-5" />}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="px-1.5 py-0.5 rounded-[5px] bg-red-50 text-red-600 text-[10px] font-bold border border-red-200 flex items-center gap-1">
                      ⭐ {isRecommendedRestStop ? 'Điểm ăn uống' : 'Điểm tiếp theo'} · Còn {totalUnvisitedSchools}
                    </span>
                  </div>

                  <h3
                    className={`text-sm sm:text-base font-bold truncate mt-1 ${
                      isRecommendedRestStop ? 'text-red-600' : 'text-slate-900'
                    }`}
                    title={recommended.waypoint.name}
                  >
                    {isRecommendedRestStop && '🍽️ '}
                    {recommended.waypoint.name}
                  </h3>

                  <div className="flex items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 font-medium mt-1 flex-wrap">
                    <span className="text-blue-600 font-bold flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      {recommended.duration_text}
                    </span>
                    <span className="text-emerald-600 font-semibold flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5" />
                      {recommended.distance_text}
                    </span>
                    {((recommended.waypoint as any).preferred_visit_time || (recommended.waypoint as any).estimated_arrival_time) && (
                      <span className="text-indigo-700 font-bold bg-indigo-50 px-1.5 py-0.5 rounded text-[11px]">
                        Đến {(recommended.waypoint as any).preferred_visit_time || (recommended.waypoint as any).estimated_arrival_time}
                        {(recommended.waypoint as any).departure_time ? ` · Rời ${(recommended.waypoint as any).departure_time}` : ''}
                      </span>
                    )}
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
              <div className="flex items-center gap-2 pt-1 border-t border-slate-100">
                <button
                  onClick={() => onNavigate(recommended.waypoint)}
                  className="flex-1 bg-blue-600 hover:bg-blue-700 text-white py-2 px-3 rounded-[5px] font-bold flex items-center justify-center gap-1.5 text-xs shadow-xs transition cursor-pointer"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  Chỉ đường tới quán
                </button>
                {onCompleteRestStop && (
                  <button
                    onClick={() => onCompleteRestStop(recommended.waypoint)}
                    className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white py-2 px-3 rounded-[5px] font-bold flex items-center justify-center gap-1.5 text-xs shadow-xs transition cursor-pointer"
                    title="Xác nhận đã ghé ăn uống xong để tiếp tục đi đến trường tiếp theo"
                  >
                    <CheckCircle className="w-3.5 h-3.5" />
                    Đã ghé xong
                  </button>
                )}
                {onRemoveRestStop && (
                  <button
                    onClick={() => onRemoveRestStop(recommended.waypoint.id)}
                    className="px-3 py-2 bg-slate-100 hover:bg-red-50 text-slate-500 hover:text-red-600 rounded-[5px] font-bold text-xs transition cursor-pointer"
                    title="Xóa quán khỏi lộ trình"
                  >
                    ✕
                  </button>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2 pt-1 border-t border-slate-100">
                <button
                  onClick={() => onNavigate(recommended.waypoint)}
                  className="flex-1 bg-blue-600 hover:bg-blue-700 text-white py-2 px-3 rounded-[5px] font-bold flex items-center justify-center gap-1.5 text-xs shadow-xs transition cursor-pointer"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  Chỉ đường
                </button>
                <button
                  onClick={() => onCheckIn(recommended.waypoint)}
                  className={`flex-1 py-2 px-3 rounded-[5px] font-bold flex items-center justify-center gap-1.5 text-xs shadow-xs transition cursor-pointer ${
                    isInsideCheckInRange
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white ring-2 ring-emerald-300 animate-pulse'
                      : 'bg-emerald-500 hover:bg-emerald-600 text-white'
                  }`}
                >
                  <CheckCircle className="w-3.5 h-3.5" />
                  {isInsideCheckInRange ? 'Check-in (Đã tới)' : 'Check-in'}
                </button>
                <button
                  onClick={() => onSelectWaypoint(recommended.waypoint)}
                  className="px-2.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-[5px] text-xs font-semibold flex items-center gap-1 transition cursor-pointer"
                  title="Xem thông tin chi tiết trường"
                >
                  <Info className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Chi tiết</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="p-3.5 sm:p-4 bg-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-[5px] bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <div className="min-w-0">
                <h4 className="text-xs sm:text-sm font-bold text-slate-900 truncate">Đã hoàn thành!</h4>
                <p className="text-[11px] sm:text-xs text-slate-500 font-medium truncate">
                  Đã check-in {visitedWaypoints.length} điểm
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
              {onCompleteTripAndReport && (
                <button
                  onClick={onCompleteTripAndReport}
                  className="flex-1 sm:flex-initial px-3 py-2 sm:py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-[5px] text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer shadow-xs active:scale-[0.98]"
                  title={
                    trip?.status === 'completed'
                      ? 'Xem báo cáo tổng kết chuyến đi'
                      : 'Hoàn thành chuyến đi và lập báo cáo tổng kết'
                  }
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>{trip?.status === 'completed' ? 'Báo cáo' : 'Tạo báo cáo'}</span>
                </button>
              )}
              <button
                onClick={onToggle}
                className="flex-1 sm:flex-initial px-3 py-2 sm:py-1.5 bg-[#0F3A66] hover:bg-[#0c2e52] text-white rounded-[5px] text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer shrink-0 shadow-2xs"
              >
                <span>Lộ trình</span>
                <ChevronUp className="w-4 h-4" />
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
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0 bg-white">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-[5px] bg-[#E8F1FC] text-[#1A56DB] flex items-center justify-center shrink-0">
                <Car className="w-4 h-4" />
              </div>

              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 leading-tight whitespace-nowrap">
                  Chi tiết lộ trình
                </h3>
                <p className="text-[11px] sm:text-xs text-slate-500 font-medium truncate mt-0.5">{routeSubtitle}</p>
              </div>
            </div>

            {/* Nút hành động góc phải */}
            <div className="flex items-center gap-1.5 shrink-0">
              {onCompleteTripAndReport && (
                <button
                  onClick={onCompleteTripAndReport}
                  className="px-2 py-1.5 rounded-[5px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 transition shadow-xs cursor-pointer"
                  title={
                    trip?.status === 'completed'
                      ? 'Xem báo cáo tổng kết tuyển sinh'
                      : 'Hoàn thành chuyến đi & Lập báo cáo tuyển sinh'
                  }
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span className="text-[11px]">Báo cáo</span>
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
            <div className="px-4 py-1.5 bg-slate-50 border-b border-slate-100 flex items-center gap-2 shrink-0">
              <button
                onClick={() => onToggleVisitedSheet(false)}
                className={`flex-1 py-1.5 px-3 rounded-[5px] text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                  !showVisitedSheet
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-200/60'
                }`}
              >
                <span>Lộ trình ({allWaypoints.filter(w => !w.is_visited).length})</span>
              </button>
              <button
                onClick={() => onToggleVisitedSheet(true)}
                className={`flex-1 py-1.5 px-3 rounded-[5px] text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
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
            <div className="flex items-center justify-center py-6">
              <div className="w-5 h-5 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
              <span className="ml-2.5 text-xs text-slate-600 font-medium">Đang tối ưu chặng tiếp theo...</span>
            </div>
          )}

      {/* ========================================================================= */}
      {/* 2. EXPANDED VIEW - TIMELINE LỘ TRÌNH (ĐI TRƯỚC Ở DƯỚI, TIẾP THEO Ở TRÊN) */}
      {/* ========================================================================= */}
      {!isLoading && isExpanded && !showVisitedSheet && (
        <div className="p-4 sm:p-5 pt-3 overflow-y-auto flex-1 relative bg-white">
          {/* Đường kẻ dọc xám liên tục kết nối các chặng (Chạy dọc từ trên xuống dưới) */}
          <div className={`absolute left-[27px] sm:left-[31px] top-7 bottom-8 w-[2px] z-0 ${
            isBottomUp
              ? 'bg-gradient-to-t from-slate-200 via-blue-200 to-[#0F3A66]'
              : 'bg-slate-200'
          }`} />

          {/* Gợi ý hướng di chuyển */}
          {isBottomUp && (
            <div className="flex items-center justify-end text-[10px] text-slate-400 font-medium pb-1.5 gap-1">
              <span>Hướng lộ trình: từ dưới lên trên</span>
              <span className="text-blue-600 font-bold">▲</span>
            </div>
          )}

          <div className="space-y-6 relative z-10">
            {timelineNodes.map((node) => {
              if (node.isLunchBreak) {
                return (
                  <div key={node.id} className="flex items-center gap-3 py-0.5">
                    <div className="w-6 h-6 rounded-full border-2 border-amber-400 bg-amber-50 text-amber-600 flex items-center justify-center ring-4 ring-white text-[11px] shrink-0">
                      ☕
                    </div>
                    <div className="px-2.5 py-1 rounded-[5px] bg-amber-50/90 border border-amber-200 text-[11px] font-semibold text-amber-800">
                      {node.timeText}
                    </div>
                  </div>
                );
              }

              // 1. Render Icon cho từng loại điểm
              let nodeIcon = (
                // Vòng tròn xám nhạt trung gian (Khớp THPT Phú Mỹ trong Hình 2)
                <div className="w-6 h-6 rounded-full border-[3.5px] border-[#CBD5E1] bg-white ring-4 ring-white shadow-xs shrink-0 mt-0.5" />
              );

              if (node.isStart) {
                // Điểm xuất phát: Vòng tròn rỗng viền xanh navy đậm (Khớp hình 2)
                nodeIcon = (
                  <div className="w-6 h-6 rounded-full border-[3.5px] border-[#0F3A66] bg-white ring-4 ring-white shadow-xs shrink-0 mt-0.5" />
                );
              } else if (node.isLast && !node.isRec && !node.isVisited) {
                // Điểm kết thúc: Hình tròn xanh đậm chứa ghim định vị (Khớp THPT Vũng Tàu trong Hình 2)
                nodeIcon = (
                  <div className="w-6 h-6 rounded-full bg-[#0F3A66] text-white flex items-center justify-center ring-4 ring-white shadow-xs shrink-0 mt-0.5">
                    <MapPin className="w-3.5 h-3.5" />
                  </div>
                );
              } else if (node.isRec) {
                // ĐIỂM TIẾP THEO / ĐIỂM ĂN UỐNG MỚI THÊM (NỔI BẬT MÀU ĐỎ ⭐)
                nodeIcon = (
                  <div className="w-6 h-6 rounded-full bg-red-500 text-white flex items-center justify-center ring-4 ring-red-100 shadow-md animate-pulse text-[11px] font-bold shrink-0 mt-0.5">
                    ⭐
                  </div>
                );
              } else if (node.isVisited) {
                // Đã check-in: Màu xanh lá có dấu check
                nodeIcon = (
                  <div className="w-6 h-6 rounded-full bg-emerald-500 text-white flex items-center justify-center ring-4 ring-white shadow-xs text-xs font-bold shrink-0 mt-0.5">
                    ✓
                  </div>
                );
              } else if (node.isRestStop) {
                // Quán ăn chưa tới lượt: Viền cam biểu tượng thìa dĩa
                nodeIcon = (
                  <div className="w-6 h-6 rounded-full border-[2.5px] border-orange-500 bg-orange-50 text-orange-600 flex items-center justify-center ring-4 ring-white shadow-xs text-[11px] shrink-0 mt-0.5">
                    🍽️
                  </div>
                );
              }

              return (
                <div
                  key={node.id}
                  ref={node.isRec ? recommendedRef : undefined}
                  className={`flex items-start gap-3.5 p-2.5 rounded-[5px] transition ${
                    node.isRec ? 'bg-red-50/70 border border-red-200' : 'hover:bg-slate-50'
                  }`}
                >
                  {nodeIcon}

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h4 className={`font-bold text-sm leading-snug ${
                        node.isRec
                          ? 'text-red-600'
                          : node.isVisited && !node.isStart
                          ? 'text-slate-500 line-through'
                          : 'text-slate-900'
                      }`}>
                        {node.isRestStop && '🍽️ '}
                        {node.name}
                      </h4>

                      {/* Huy hiệu */}
                      {node.isStart && (
                        <span className="px-1.5 py-0.2 rounded-[5px] bg-blue-50 text-blue-700 text-[10px] font-bold border border-blue-200">
                          Khởi hành
                        </span>
                      )}
                      {node.isRec && (
                        <span className="px-2 py-0.5 rounded-[5px] bg-red-500 text-white font-bold text-[10px] shadow-xs">
                          {node.isRestStop ? '⭐ Điểm ăn uống (Đi tới ngay)' : '⭐ Điểm tiếp theo'}
                        </span>
                      )}
                      {node.isRestStop && !node.isRec && (
                        <span className="px-2 py-0.5 rounded-[5px] bg-orange-100 text-orange-700 font-semibold text-[10px] border border-orange-200">
                          Quán ăn
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-500 font-medium mt-0.5 flex items-center gap-2">
                      <span>{node.timeText}</span>
                      {node.isRec && recommended?.distance_text && (
                        <span className="text-emerald-700 font-semibold">📍 {recommended.distance_text}</span>
                      )}
                    </p>

                    {/* Nút hành động nhanh trong thẻ */}
                    {node.isRec && node.waypoint && (
                      <div className="flex gap-2 mt-2 pt-1.5 border-t border-red-100">
                        {node.isRestStop ? (
                          <>
                            <button
                              onClick={() => onNavigate(node.waypoint!)}
                              className="bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white py-1.5 px-3 rounded-[5px] text-xs font-bold flex items-center gap-1 shadow-xs transition cursor-pointer"
                            >
                              <Navigation className="w-3.5 h-3.5" />
                              Chỉ đường tới quán
                            </button>
                            {onCompleteRestStop && (
                              <button
                                onClick={() => onCompleteRestStop(node.waypoint!)}
                                className="bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white py-1.5 px-3 rounded-[5px] text-xs font-bold flex items-center gap-1 shadow-xs transition cursor-pointer"
                                title="Xác nhận đã ghé xong để tiếp tục sang trường tiếp theo"
                              >
                                <CheckCircle className="w-3.5 h-3.5" />
                                Đã ghé xong
                              </button>
                            )}
                            {onRemoveRestStop && (
                              <button
                                onClick={() => onRemoveRestStop(node.waypoint!.id)}
                                className="bg-slate-100 hover:bg-red-50 text-slate-600 hover:text-red-600 py-1.5 px-2.5 rounded-[5px] text-xs font-semibold flex items-center gap-1 transition cursor-pointer"
                                title="Xóa quán khỏi lộ trình"
                              >
                                ✕ Xóa
                              </button>
                            )}
                          </>
                        ) : (
                          <>
                            <button
                              onClick={() => onNavigate(node.waypoint!)}
                              className="bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white py-1.5 px-3 rounded-[5px] text-xs font-bold flex items-center gap-1 shadow-xs transition cursor-pointer"
                            >
                              <Navigation className="w-3.5 h-3.5" />
                              Chỉ đường
                            </button>
                            <button
                              onClick={() => onCheckIn(node.waypoint!)}
                              className="bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white py-1.5 px-3 rounded-[5px] text-xs font-bold flex items-center gap-1 shadow-xs transition cursor-pointer"
                            >
                              <CheckCircle className="w-3.5 h-3.5" />
                              Check-in
                            </button>
                            <button
                              onClick={() => onSelectWaypoint(node.waypoint!)}
                              className="bg-slate-100 hover:bg-slate-200 text-slate-700 py-1.5 px-2.5 rounded-[5px] text-xs font-semibold flex items-center gap-1 transition cursor-pointer"
                            >
                              <Info className="w-3.5 h-3.5" />
                              Chi tiết
                            </button>
                          </>
                        )}
                      </div>
                    )}

                    {/* Nút xóa nhanh nếu là quán ăn chưa tới lượt */}
                    {!node.isRec && node.isRestStop && !node.isVisited && node.waypoint && onRemoveRestStop && (
                      <div className="flex gap-2 mt-1.5">
                        <button
                          onClick={() => onRemoveRestStop(node.waypoint!.id)}
                          className="text-[11px] text-slate-400 hover:text-red-500 font-medium flex items-center gap-1 transition"
                        >
                          ✕ Xóa quán khỏi lộ trình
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
