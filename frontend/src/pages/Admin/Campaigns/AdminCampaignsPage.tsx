import { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { DatePicker } from '../../../components/common/DatePicker';
import { TimePicker } from '../../../components/common/TimePicker';
import { MobileAccordionList } from '../../../components/MobileAccordionList/MobileAccordionList';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  STREET_TILE_ATTRIBUTION,
  STREET_TILE_URL,
  VIETNAM_MAINLAND_BOUNDS,
  VIETNAM_MIN_ZOOM,
} from '../../../utils/mapTiles';
import {
  Compass,
  Plus,
  Building2,
  Clock,
  Sparkles,
  Search,
  MapPin,
  ArrowRight,
  ArrowLeft,
  Check,
  Eye,
  Trash2,
  X,
  Route,
  Users,
  UserCheck,
  UserPlus,
  Shield,
  AlertCircle,
  LayoutGrid,
  List,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Calendar,
  Edit,
  Navigation,
  CheckCircle2,
  FileSpreadsheet,
  QrCode,
  GripVertical,
} from 'lucide-react';
import { campaignApi, schoolApi, authApi, tripApi, reportApi } from '../../../services/api';
import { CampaignSurveyModal } from './CampaignSurveyModal';
import { Portal } from '../../../components/common/Portal';

const routeMarkerIcon = (color: string, label: string) =>
  L.divIcon({
    html: `
      <div style="
        width: 26px;
        height: 26px;
        border-radius: 9999px;
        background: ${color};
        border: 2.5px solid white;
        box-shadow: 0 3px 10px rgba(15, 59, 125, 0.25);
        display: flex;
        align-items: center;
        justify-content: center;
        color: white;
        font-size: 11px;
        font-weight: 700;
      ">${label}</div>
    `,
    className: '',
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    popupAnchor: [0, -12],
  });

function MapController({
  center,
  zoom,
  bounds,
}: {
  center?: [number, number];
  zoom?: number;
  bounds?: L.LatLngBoundsExpression;
}) {
  const map = useMap();
  useEffect(() => {
    if (center && !isNaN(center[0]) && !isNaN(center[1])) {
      map.flyTo(center, zoom || 15, { duration: 0.8 });
    } else if (bounds) {
      map.fitBounds(bounds, { padding: [35, 35], maxZoom: 15 });
    }
  }, [center, zoom, bounds, map]);
  return null;
}

const calculateDepartureTime = (visitTime?: string, durationMinutes: number = 60): string => {
  if (!visitTime) return '';
  const parts = visitTime.split(':');
  if (parts.length < 2) return '';
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  if (isNaN(h) || isNaN(m)) return '';
  const totalM = h * 60 + m + (durationMinutes || 60);
  const endH = Math.floor(totalM / 60) % 24;
  const endM = totalM % 60;
  return `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;
};

const computeFallbackSchedule = (destinations: any[], startPoint?: any) => {
  const parseHHMM = (val?: string): number | null => {
    const s = String(val || '').trim();
    if (!s || !s.includes(':')) return null;
    const [h, m] = s.split(':').map(Number);
    if (isNaN(h) || isNaN(m) || h < 0 || h >= 24 || m < 0 || m >= 60) return null;
    return h * 60 + m;
  };
  const fmtHHMM = (mins: number) => {
    const h = Math.floor(mins / 60) % 24;
    const m = mins % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  };
  const parseDurMins = (dest: any): number => {
    if (typeof dest?.duration_seconds === 'number' && dest.duration_seconds > 0) {
      return Math.max(1, Math.round(dest.duration_seconds / 60));
    }
    const txt = String(dest?.duration_text || '');
    const hMatch = txt.match(/(\d+)\s*giờ/);
    const mMatch = txt.match(/(\d+)\s*phút/);
    const total = (hMatch ? Number(hMatch[1]) * 60 : 0) + (mMatch ? Number(mMatch[1]) : 0);
    return total > 0 ? total : 20;
  };

  let cursor =
    parseHHMM(startPoint?.departure_time || startPoint?.start_departure_time || destinations?.[0]?.start_departure_time) ??
    7 * 60 + 30;
  const lunchEnabled = startPoint?.lunch_break_enabled ?? false;
  const lunchStart = lunchEnabled ? (parseHHMM(startPoint?.lunch_break_start) ?? 11 * 60 + 30) : null;
  const lunchEnd = lunchEnabled ? (parseHHMM(startPoint?.lunch_break_end) ?? 13 * 60 + 30) : null;

  return (destinations || []).map((dest) => {
    const stayMins = dest?.visit_duration_minutes !== undefined ? Number(dest.visit_duration_minutes) : 0;
    const isFlexible = stayMins === 0;
    const existingArr = dest?.preferred_visit_time || dest?.preferred_time || dest?.estimated_arrival_time;
    if (existingArr) {
      const parsedArr = parseHHMM(existingArr);
      const depStr = isFlexible ? '' : (dest?.departure_time || calculateDepartureTime(existingArr, stayMins));
      const parsedDep = parseHHMM(depStr);
      if (parsedDep !== null) cursor = parsedDep;
      else if (parsedArr !== null) cursor = parsedArr + (isFlexible ? 0 : stayMins);
      return { arrTime: existingArr, depTime: depStr };
    }
    const travelMins = parseDurMins(dest);
    let arrMins = Math.ceil((cursor + travelMins) / 5) * 5;
    if (lunchStart !== null && lunchEnd !== null && lunchStart < lunchEnd) {
      if ((arrMins >= lunchStart && arrMins < lunchEnd) || (!isFlexible && arrMins < lunchEnd && arrMins + stayMins > lunchStart + 15)) {
        arrMins = lunchEnd;
      }
    }
    if (isFlexible) {
      cursor = arrMins;
      return { arrTime: fmtHHMM(arrMins), depTime: '' };
    }
    const depMins = arrMins + stayMins;
    cursor = depMins;
    return { arrTime: fmtHHMM(arrMins), depTime: fmtHHMM(depMins) };
  });
};

function CampaignRouteMap({
  startPoint,
  destinations,
  routeGeometry,
  activeSchool,
  onSelectSchool,
}: {
  startPoint?: any;
  destinations: any[];
  routeGeometry?: [number, number][];
  activeSchool?: any;
  onSelectSchool?: (school: any) => void;
}) {
  const routePoints = [
    startPoint,
    ...(destinations || [])
  ].filter((p) => p && p.lat != null && p.lng != null && !isNaN(Number(p.lat)) && !isNaN(Number(p.lng)));

  const LEG_COLORS = [
    '#2563eb', // Chặng 1: Xanh dương đậm
    '#059669', // Chặng 2: Xanh ngọc
    '#7c3aed', // Chặng 3: Tím hoàng gia
    '#ea580c', // Chặng 4: Cam hổ phách
    '#db2777', // Chặng 5: Hồng ruby
    '#0891b2', // Chặng 6: Xanh mòng két
  ];

  const individualLegs = useMemo(() => {
    if (!destinations || destinations.length === 0) return [];
    return destinations.map((dest: any, idx: number) => {
      const prevName = idx === 0
        ? (startPoint?.name || 'Điểm xuất phát')
        : (destinations[idx - 1]?.name || `Điểm dừng ${idx}`);
      const geom = (dest.leg_geometry && Array.isArray(dest.leg_geometry) && dest.leg_geometry.length > 1)
        ? dest.leg_geometry
        : [];
      return {
        index: idx + 1,
        fromName: prevName,
        toName: dest.name || `Điểm dừng ${idx + 1}`,
        distanceText: dest.distance_text || '',
        durationText: dest.duration_text || '',
        geometry: geom,
        color: LEG_COLORS[idx % LEG_COLORS.length],
        dest,
      };
    });
  }, [destinations, startPoint]);

  const hasLegGeometries = individualLegs.length > 0 && individualLegs.some((l) => l.geometry.length > 1);

  if (routePoints.length === 0) {
    return (
      <div className="h-full min-h-[360px] rounded-[5px] border border-slate-200 bg-slate-50 flex flex-col items-center justify-center text-slate-400 p-6 text-center">
        <Building2 className="w-10 h-10 text-slate-300 mb-2" />
        <p className="font-semibold text-slate-600 text-sm">Chưa có dữ liệu tuyến đường</p>
        <p className="text-xs text-slate-400 mt-1">Danh sách trường học hoặc điểm xuất phát chưa có tọa độ GPS hợp lệ.</p>
      </div>
    );
  }

  const polylinePositions: [number, number][] =
    routeGeometry && routeGeometry.length > 1
      ? (routeGeometry as [number, number][])
      : (routePoints.map((point) => [Number(point.lat), Number(point.lng)]) as [number, number][]);

  const bounds = L.latLngBounds(polylinePositions as [number, number][]);

  const activeCenter: [number, number] | undefined =
    activeSchool?.lat != null && activeSchool?.lng != null && !isNaN(Number(activeSchool.lat)) && !isNaN(Number(activeSchool.lng))
      ? [Number(activeSchool.lat), Number(activeSchool.lng)]
      : undefined;

  // Hàm tạo độ lệch nhẹ để các chặng song hành/ngược chiều không bị đè mất nhau
  const getOffsetGeometry = (coords: [number, number][], legIdx: number): [number, number][] => {
    if (!coords || coords.length < 2 || legIdx === 0) return coords;
    const offset = (legIdx % 2 === 1 ? 1 : -1) * Math.ceil(legIdx / 2) * 0.00008;
    return coords.map(([lat, lng]) => [lat + offset, lng + offset]);
  };

  return (
    <div className="h-full min-h-[240px] sm:min-h-[380px] w-full overflow-hidden rounded-[5px] border border-slate-200 shadow-2xs relative">
      {/* Floating Legend hiển thị các chặng độc lập (ẩn trên mobile để không đè nút zoom +/-) */}
      {hasLegGeometries && individualLegs.length > 0 && (
        <div className="hidden sm:flex flex-wrap max-w-[calc(100%-56px)] absolute top-2.5 right-2.5 z-[1000] bg-white/95 backdrop-blur-xs px-3 py-1.5 rounded-[5px] border border-slate-200 shadow-md items-center gap-x-3 gap-y-1 text-[11px] pointer-events-auto">
          {individualLegs.map((leg, lIdx) => (
            <div key={lIdx} className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full shrink-0 shadow-xs" style={{ backgroundColor: leg.color }}></span>
              <span className="font-bold text-slate-800">Chặng {leg.index}:</span>
              <span className="text-slate-600 font-medium">{leg.distanceText || '...'}</span>
            </div>
          ))}
        </div>
      )}

      <MapContainer
        bounds={bounds}
        boundsOptions={{ padding: [35, 35] }}
        minZoom={VIETNAM_MIN_ZOOM}
        maxBounds={VIETNAM_MAINLAND_BOUNDS}
        maxBoundsViscosity={1.0}
        scrollWheelZoom={true}
        zoomControl={true}
        className="h-full min-h-[240px] sm:min-h-[380px] w-full"
      >
        <TileLayer
          attribution={STREET_TILE_ATTRIBUTION}
          url={STREET_TILE_URL}
        />

        <MapController center={activeCenter} zoom={15} bounds={!activeCenter ? bounds : undefined} />

        {/* Vẽ từng chặng với màu sắc riêng biệt hoặc đường polyline fallback */}
        {hasLegGeometries ? (
          individualLegs.map((leg, idx) => {
            if (leg.geometry.length < 2) return null;
            const isLegActive = activeSchool && (
              activeSchool.order === leg.index || 
              activeSchool.id === leg.dest.id || 
              activeSchool.school_id === leg.dest.school_id
            );
            const displayGeom = getOffsetGeometry(leg.geometry, idx);
            return (
              <Polyline
                key={`adm-leg-${idx}`}
                positions={displayGeom}
                color={leg.color}
                weight={isLegActive ? 7 : 5}
                opacity={isLegActive ? 1 : 0.88}
                eventHandlers={{
                  click: () => onSelectSchool && onSelectSchool(leg.dest),
                }}
              >
                <Popup>
                  <div className="p-1 min-w-[190px] text-xs">
                    <span 
                      className="inline-block px-1.5 py-0.5 rounded font-bold text-[10px] text-white uppercase mb-1"
                      style={{ backgroundColor: leg.color }}
                    >
                      Chặng {leg.index}
                    </span>
                    <h4 className="font-bold text-slate-800 text-xs">
                      {leg.fromName} ➔ {leg.toName}
                    </h4>
                    <div className="flex items-center gap-2 text-slate-600 text-[11px] mt-1">
                      <span>Khoảng cách: <strong>{leg.distanceText || 'N/A'}</strong></span>
                      <span>•</span>
                      <span>Thời gian: <strong>{leg.durationText || 'N/A'}</strong></span>
                    </div>
                  </div>
                </Popup>
              </Polyline>
            );
          })
        ) : (
          polylinePositions.length > 1 && (
            <Polyline
              positions={polylinePositions}
              color="#2563eb"
              weight={5}
              opacity={0.85}
            />
          )
        )}

        {/* Điểm xuất phát nếu có */}
        {startPoint && startPoint.lat != null && startPoint.lng != null && !isNaN(Number(startPoint.lat)) && (
          <Marker
            position={[Number(startPoint.lat), Number(startPoint.lng)]}
            icon={routeMarkerIcon('#0f3b7d', 'S')}
            eventHandlers={{
              click: () => onSelectSchool && onSelectSchool(startPoint),
            }}
          >
            <Popup>
              <div className="p-1 min-w-[180px] text-xs">
                <span className="inline-block px-1.5 py-0.5 rounded bg-blue-100 text-[#0f3b7d] font-bold text-[10px] uppercase mb-1">
                  Điểm xuất phát
                </span>
                <h4 className="font-bold text-slate-900 text-sm leading-snug">{startPoint.name}</h4>
                <p className="text-slate-600 text-[11px] mt-1">{startPoint.address || 'Không có địa chỉ'}</p>
              </div>
            </Popup>
          </Marker>
        )}

        {/* Các điểm trường mục tiêu */}
        {destinations.map((point, index) => {
          const lat = Number(point.lat);
          const lng = Number(point.lng);
          if (isNaN(lat) || isNaN(lng)) return null;

          const isActive =
            activeSchool &&
            ((point.school_id && activeSchool.school_id === point.school_id) ||
              (point.id && activeSchool.id === point.id) ||
              (activeSchool.lat === point.lat && activeSchool.lng === point.lng));

          return (
            <Marker
              key={`${point.school_id || point.id || point.name}-${index}`}
              position={[lat, lng]}
              icon={routeMarkerIcon(isActive ? '#ef4444' : '#16a34a', String(index + 1))}
              eventHandlers={{
                click: () => onSelectSchool && onSelectSchool(point),
              }}
            >
              <Popup>
                <div className="p-1 min-w-[210px] text-xs">
                  <div className="flex items-center gap-1.5 mb-1">
                    <span className="w-4 h-4 rounded-full bg-emerald-700 text-white flex items-center justify-center text-[10px] font-bold">
                      {index + 1}
                    </span>
                    <span className="text-emerald-800 font-bold uppercase text-[10px]">
                      Điểm dừng {index + 1}
                    </span>
                  </div>

                  <h4 className="font-bold text-slate-900 text-sm leading-snug">{point.name}</h4>
                  {point.code && (
                    <span className="inline-block mt-0.5 px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 font-mono font-bold text-[10px]">
                      Mã: {point.code}
                    </span>
                  )}
                  <p className="mt-1 text-slate-600 text-[11px] leading-relaxed">{point.address || 'Chưa có địa chỉ'}</p>

                  {(point.distance_text || point.duration_text) && (
                    <div className="mt-2 py-1 px-2 rounded-lg bg-blue-50 text-blue-900 text-[11px] font-medium flex items-center justify-between">
                      <span>Chặng đi:</span>
                      <strong>{point.distance_text} ~ {point.duration_text}</strong>
                    </div>
                  )}

                </div>
              </Popup>
            </Marker>
          );
        })}
      </MapContainer>
    </div>
  );
}

export function AdminCampaignsPage() {
  const navigate = useNavigate();
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [schools, setSchools] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const setActionMessage = (_msg: string | null) => {};
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  const [searchParams, setSearchParams] = useSearchParams();
  const handledEditTripRef = useRef<string | null>(null);

  // Tab chính: 'campaigns' (Chiến dịch) hoặc 'assignment' (Phân công)
  const [activeTab, setActiveTab] = useState<'campaigns' | 'assignment'>(() =>
    searchParams.get('tab') === 'assignment' ? 'assignment' : 'campaigns'
  );

  // Modal Xem chi tiết chiến dịch & Lộ trình Bản đồ
  const [selectedCampaignForView, setSelectedCampaignForView] = useState<any | null>(null);
  const [activeSchoolInView, setActiveSchoolInView] = useState<any | null>(null);

  // ID chiến dịch đang chỉnh sửa trong 4-step wizard (null nếu đang tạo mới)
  const [editingCampaignId, setEditingCampaignId] = useState<string | null>(null);

  // Danh sách tài khoản nhân sự hệ thống để gợi ý phân công
  const [systemUsers, setSystemUsers] = useState<any[]>([]);

  // Thông tin phân công đoàn công tác
  const [teamNotes, setTeamNotes] = useState('');
  const [teamDriverName, setTeamDriverName] = useState('');
  const [teamDriverPhone, setTeamDriverPhone] = useState('');
  const [savingAssignment, setSavingAssignment] = useState(false);
  const [campaignSearch, setCampaignSearch] = useState('');
  const [mobileStep2Tab, setMobileStep2Tab] = useState<'pick' | 'selected'>('pick');
  const [mobileAllocTab, setMobileAllocTab] = useState<'info' | 'staff' | 'map'>('info');
  const [expandedDestId, setExpandedDestId] = useState<string | null>(null);
  const [isMobileKeyboardOpen, setIsMobileKeyboardOpen] = useState(false);

  useEffect(() => {
    const checkViewport = () => {
      const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
      setIsMobileKeyboardOpen(window.innerWidth < 640 && h < 540);
    };
    checkViewport();
    window.addEventListener('resize', checkViewport);
    window.visualViewport?.addEventListener('resize', checkViewport);
    return () => {
      window.removeEventListener('resize', checkViewport);
      window.visualViewport?.removeEventListener('resize', checkViewport);
    };
  }, []);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
    try {
      const saved = localStorage.getItem('irs_campaign_view_mode');
      return saved === 'grid' || saved === 'list' ? saved : 'grid';
    } catch {
      return 'grid';
    }
  });
  const [allocationViewMode, setAllocationViewMode] = useState<'grid' | 'list'>(() => {
    try {
      const saved = localStorage.getItem('irs_allocation_view_mode');
      return saved === 'grid' || saved === 'list' ? saved : 'grid';
    } catch {
      return 'grid';
    }
  });

  // Tab Phân bổ: Modal phân bổ & Quản lý danh sách đã phân bổ
  const [isAllocationModalOpen, setIsAllocationModalOpen] = useState(false);
  const [allocationTripName, setAllocationTripName] = useState('');
  const [allocationStartDate, setAllocationStartDate] = useState('');
  const [allocationEndDate, setAllocationEndDate] = useState('');
  const [allocatedSearch, setAllocatedSearch] = useState('');
  const [viewingAllocatedTrip, setViewingAllocatedTrip] = useState<any | null>(null);
  const [surveyModalCampaign, setSurveyModalCampaign] = useState<any | null>(null);
  const [selectedAllocationCampaignId, setSelectedAllocationCampaignId] = useState<string | null>(null);
  const [selectedAllocationCampaign, setSelectedAllocationCampaign] = useState<any | null>(null);
  const [isCampaignDropdownOpen, setIsCampaignDropdownOpen] = useState(false);
  const [campaignDropdownSearch, setCampaignDropdownSearch] = useState('');
  const [staffSearch, setStaffSearch] = useState('');
  const [selectedStopIdForAllocation, setSelectedStopIdForAllocation] = useState<string>('START');
  const [stopAssignments, setStopAssignments] = useState<
    Record<string, Array<{ id: string; name: string; email?: string; phone?: string; role?: string }>>
  >({});
  const [, setDraggedStaff] = useState<any | null>(null);
  const [dragOverStopId, setDragOverStopId] = useState<string | null>(null);

  // Chế độ tự động phân bổ ngẫu nhiên
  const [isAutoAllocating, setIsAutoAllocating] = useState(false);
  const [autoAllocCounts, setAutoAllocCounts] = useState<Record<string, number | string>>({});

  // Danh sách các chuyến đi đã phân bổ (mỗi chuyến lưu riêng biệt)
  const [allocatedTrips, setAllocatedTrips] = useState<any[]>([]);
  const [tripReportMap, setTripReportMap] = useState<Record<string, string>>({});
  const [editingTripId, setEditingTripId] = useState<string | null>(null);

  // Prompt hỏi phân công ngay sau khi tạo chiến dịch thành công
  const [createdCampaignPrompt, setCreatedCampaignPrompt] = useState<any | null>(null);

  const handleSetViewMode = (mode: 'grid' | 'list') => {
    setViewMode(mode);
    try {
      localStorage.setItem('irs_campaign_view_mode', mode);
    } catch {
      // ignore
    }
  };

  const handleSetAllocationViewMode = (mode: 'grid' | 'list') => {
    setAllocationViewMode(mode);
    try {
      localStorage.setItem('irs_allocation_view_mode', mode);
    } catch {
      // ignore
    }
  };

  // New Campaign Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState(1);
  const [wizardLoading, setWizardLoading] = useState(false);
  const [campaignName, setCampaignName] = useState('');
  const [campaignNotes, setCampaignNotes] = useState('');
  const [schoolSearch, setSchoolSearch] = useState('');
  const [selectedDestinations, setSelectedDestinations] = useState<any[]>([]);
  const [startPoint, setStartPoint] = useState<any | null>(null);
  const [startDepartureTime, setStartDepartureTime] = useState<string>('07:30');
  const [lunchBreakEnabled, setLunchBreakEnabled] = useState<boolean>(false);
  const [lunchBreakStart, setLunchBreakStart] = useState<string>('11:30');
  const [lunchBreakEnd, setLunchBreakEnd] = useState<string>('13:30');
  const [routePreview, setRoutePreview] = useState<any | null>(null);

  // 3 Chế độ chọn Điểm xuất phát: 'gps' | 'custom' | 'schools'
  const [startPointMode, setStartPointMode] = useState<'gps' | 'custom' | 'schools'>('gps');
  const [isGettingGps, setIsGettingGps] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsSuccess, setGpsSuccess] = useState<string | null>(null);

  // State cho Địa điểm tùy ý
  const [customName, setCustomName] = useState('');
  const [customAddress, setCustomAddress] = useState('');
  const [customMapLink, setCustomMapLink] = useState('');
  const [customLat, setCustomLat] = useState('');
  const [customLng, setCustomLng] = useState('');
  const [isParsingCustomLink, setIsParsingCustomLink] = useState(false);
  const [customParseError, setCustomParseError] = useState<string | null>(null);
  const [customParseSuccess, setCustomParseSuccess] = useState<string | null>(null);

  const handleGetCurrentGps = () => {
    if (!navigator.geolocation) {
      setGpsError('Trình duyệt của bạn không hỗ trợ định vị GPS.');
      return;
    }

    setIsGettingGps(true);
    setGpsError(null);
    setGpsSuccess(null);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const accuracy = Math.round(pos.coords.accuracy || 0);

        setStartPoint({
          school_id: null,
          id: 'CURRENT_GPS',
          name: 'Vị trí GPS hiện tại của tôi',
          address: `Tọa độ thiết bị: ${lat}, ${lng} (Độ chính xác: ±${accuracy}m)`,
          lat,
          lng,
        });

        setIsGettingGps(false);
        setGpsSuccess(`Đã xác định vị trí GPS thành công: ${lat}, ${lng}`);
      },
      (err) => {
        setIsGettingGps(false);
        let msg = 'Không thể lấy vị trí GPS.';
        if (err.code === 1) {
          msg = 'Bạn đã từ chối quyền truy cập vị trí trên trình duyệt. Vui lòng cho phép quyền vị trí hoặc chọn mục "Địa điểm tùy ý".';
        } else if (err.code === 2) {
          msg = 'Không thể xác định tọa độ GPS lúc này. Vui lòng thử lại hoặc chọn mục "Địa điểm tùy ý".';
        } else if (err.code === 3) {
          msg = 'Hết thời gian chờ tín hiệu GPS. Vui lòng thử lại.';
        }
        setGpsError(msg);
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 10000,
      }
    );
  };

  const handleExtractCustomLocationCoords = () => {
    if (!customMapLink.trim()) {
      setCustomParseError('Vui lòng nhập link Google Maps hoặc chuỗi tọa độ.');
      return;
    }

    setCustomParseError(null);
    setCustomParseSuccess(null);
    setIsParsingCustomLink(true);

    const input = customMapLink.trim();

    // 1. Tọa độ trực tiếp dạng: 10.9574, 106.8427
    const coordMatch = input.match(/^(-?\d+\.\d+)[,\s]+(-?\d+\.\d+)$/);
    if (coordMatch) {
      const latVal = parseFloat(coordMatch[1]);
      const lngVal = parseFloat(coordMatch[2]);
      setCustomLat(latVal.toFixed(6));
      setCustomLng(lngVal.toFixed(6));
      setCustomParseSuccess(`✓ Đã nhận diện tọa độ: ${latVal.toFixed(6)}, ${lngVal.toFixed(6)}`);
      setIsParsingCustomLink(false);

      setStartPoint({
        school_id: null,
        id: 'CUSTOM_LOCATION',
        name: customName.trim() || 'Địa điểm tập trung tùy chọn',
        address: customAddress.trim() || `Tọa độ: ${latVal.toFixed(6)}, ${lngVal.toFixed(6)}`,
        lat: latVal,
        lng: lngVal,
      });
      return;
    }

    // 2. !3d<lat>!4d<lng>
    const lat3d = input.match(/!3d(-?\d+\.?\d*)/);
    const lng4d = input.match(/!4d(-?\d+\.?\d*)/);
    if (lat3d && lng4d) {
      const latVal = parseFloat(lat3d[1]);
      const lngVal = parseFloat(lng4d[1]);
      setCustomLat(latVal.toFixed(6));
      setCustomLng(lngVal.toFixed(6));
      setCustomParseSuccess(`✓ Đã trích xuất chính xác vị trí: ${latVal.toFixed(6)}, ${lngVal.toFixed(6)}`);
      setIsParsingCustomLink(false);

      setStartPoint({
        school_id: null,
        id: 'CUSTOM_LOCATION',
        name: customName.trim() || 'Địa điểm tập trung tùy chọn',
        address: customAddress.trim() || `Tọa độ: ${latVal.toFixed(6)}, ${lngVal.toFixed(6)}`,
        lat: latVal,
        lng: lngVal,
      });
      return;
    }

    // 3. @<lat>,<lng>
    const atMatch = input.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (atMatch) {
      const latVal = parseFloat(atMatch[1]);
      const lngVal = parseFloat(atMatch[2]);
      setCustomLat(latVal.toFixed(6));
      setCustomLng(lngVal.toFixed(6));
      setCustomParseSuccess(`✓ Đã nhận diện tọa độ bản đồ: ${latVal.toFixed(6)}, ${lngVal.toFixed(6)}`);
      setIsParsingCustomLink(false);

      setStartPoint({
        school_id: null,
        id: 'CUSTOM_LOCATION',
        name: customName.trim() || 'Địa điểm tập trung tùy chọn',
        address: customAddress.trim() || `Tọa độ: ${latVal.toFixed(6)}, ${lngVal.toFixed(6)}`,
        lat: latVal,
        lng: lngVal,
      });
      return;
    }

    setIsParsingCustomLink(false);
    setCustomParseError('Không tìm thấy tọa độ trong link Google Maps. Bạn có thể nhập trực tiếp số Vĩ độ và Kinh độ vào 2 ô bên dưới.');
  };

  const handleApplyCustomLocation = () => {
    const latNum = parseFloat(customLat);
    const lngNum = parseFloat(customLng);

    if (isNaN(latNum) || isNaN(lngNum) || latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180) {
      alert('Vui lòng nhập tọa độ (Vĩ độ & Kinh độ) hợp lệ.');
      return;
    }

    const name = customName.trim() || 'Địa điểm tập trung tùy chọn';
    const address = customAddress.trim() || `Tọa độ: ${latNum.toFixed(5)}, ${lngNum.toFixed(5)}`;

    setStartPoint({
      school_id: null,
      id: 'CUSTOM_LOCATION',
      name,
      address,
      lat: latNum,
      lng: lngNum,
    });
  };

  const resetWizard = () => {
    setWizardStep(1);
    setEditingCampaignId(null);
    setCampaignName('');
    setCampaignNotes('');
    setSchoolSearch('');
    setSelectedDestinations([]);
    setStartPoint(null);
    setStartDepartureTime('07:30');
    setLunchBreakEnabled(false);
    setLunchBreakStart('11:30');
    setLunchBreakEnd('13:30');
    setRoutePreview(null);
    setWizardLoading(false);
    setStartPointMode('gps');
    setGpsError(null);
    setGpsSuccess(null);
    setCustomName('');
    setCustomAddress('');
    setCustomMapLink('');
    setCustomLat('');
    setCustomLng('');
    setCustomParseError(null);
    setCustomParseSuccess(null);
  };

  const loadCampaigns = async () => {
    try {
      setLoading(true);
      const data = await campaignApi.getAll();
      setCampaigns(data);
    } catch (err) {
      console.error('Error fetching campaigns:', err);
    } finally {
      setLoading(false);
    }
  };

  const loadSchools = async () => {
    try {
      const data = await schoolApi.getAll();
      setSchools(data || []);
    } catch (err) {
      console.error('Error fetching schools:', err);
      setSchools([]);
    }
  };

  const loadSystemUsers = async () => {
    try {
      const users = await authApi.listUsers();
      setSystemUsers(Array.isArray(users) ? users : []);
    } catch {
      setSystemUsers([]);
    }
  };

  const loadAllocatedTrips = async () => {
    try {
      const data = await tripApi.getTrips();
      setAllocatedTrips(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('Error fetching allocated trips:', err);
      setAllocatedTrips([]);
    }
  };

  const loadReportsIndex = async () => {
    try {
      const reports = await reportApi.getAllReports();
      const map: Record<string, string> = {};
      if (Array.isArray(reports)) {
        reports.forEach((r: any) => {
          if (r?.trip_id && r?.id) {
            map[r.trip_id] = r.id;
          }
        });
      }
      setTripReportMap(map);
    } catch {
      setTripReportMap({});
    }
  };

  useEffect(() => {
    loadCampaigns();
    loadSchools();
    loadSystemUsers();
    loadAllocatedTrips();
    loadReportsIndex();
  }, []);

  const openCreateModal = async () => {
    resetWizard();
    await loadSchools();
    setIsModalOpen(true);
  };

  const filteredSchools = schools.filter((school) => {
    const q = schoolSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      school.name?.toLowerCase().includes(q) ||
      school.address?.toLowerCase().includes(q) ||
      school.code?.toLowerCase().includes(q)
    );
  });

  const toggleDestination = (school: any) => {
    setSelectedDestinations((prev) => {
      const exists = prev.some((item) => item.school_id === school.id);
      if (exists) {
        return prev.filter((item) => item.school_id !== school.id);
      }

      return [
        ...prev,
        {
          school_id: school.id,
          id: school.id,
          name: school.name,
          address: school.address || 'Không có địa chỉ',
          lat: Number(school.lat),
          lng: Number(school.lng),
          notes: school.notes || '',
          priority: undefined,
          preferred_visit_time: undefined,
          visit_duration_minutes: 0,
        },
      ];
    });
  };

  const updateDestinationVisitTime = (
    schoolId: string,
    time?: string,
    duration?: number,
    hoursInput?: string | number,
    extraStrings?: { duration_hours_str?: string; duration_mins_str?: string }
  ) => {
    setSelectedDestinations((prev) =>
      prev.map((item) =>
        item.school_id === schoolId || item.id === schoolId
          ? {
              ...item,
              preferred_visit_time: time && time.trim() ? time.trim() : undefined,
              visit_duration_minutes: duration !== undefined ? duration : (item.visit_duration_minutes !== undefined ? item.visit_duration_minutes : 0),
              visit_duration_hours: hoursInput !== undefined ? hoursInput : item.visit_duration_hours,
              ...(extraStrings || {}),
            }
          : item
      )
    );
  };


  const nextStep = async () => {
    if (wizardStep === 1 && !campaignName.trim()) {
      alert('Vui lòng nhập tên chiến dịch.');
      return;
    }

    if (wizardStep === 2 && selectedDestinations.length === 0) {
      alert('Vui lòng chọn ít nhất một trường để lập lộ trình.');
      return;
    }

    if (wizardStep === 3 && !startPoint) {
      alert('Vui lòng chọn điểm bắt đầu cho tuyến đi.');
      return;
    }

    if (wizardStep === 3) {
      // Chỉ tính toán xem trước lộ trình, KHÔNG tạo chiến dịch vào database
      await handlePreviewRoute();
      return;
    }

    setWizardStep((prev) => Math.min(prev + 1, 4));
  };

  const prevStep = () => {
    setWizardStep((prev) => Math.max(prev - 1, 1));
  };

  // Tính toán lộ trình tạm thời để xem trước (KHÔNG lưu database)
  const handlePreviewRoute = async (overrides?: {
    departure_time?: string;
    lunch_break_enabled?: boolean;
    lunch_break_start?: string;
    lunch_break_end?: string;
  }) => {
    if (!campaignName.trim() || selectedDestinations.length === 0 || !startPoint) {
      alert('Vui lòng hoàn tất thông tin chiến dịch trước khi xem lộ trình.');
      return;
    }

    const depTime = overrides?.departure_time ?? startDepartureTime;
    const lEnabled = overrides?.lunch_break_enabled ?? lunchBreakEnabled;
    const lStart = overrides?.lunch_break_start ?? lunchBreakStart;
    const lEnd = overrides?.lunch_break_end ?? lunchBreakEnd;
    setWizardLoading(true);
    try {
      const preview = await campaignApi.previewRoute({
        destinations: selectedDestinations,
        start_point: {
          lat: Number(startPoint.lat),
          lng: Number(startPoint.lng),
          name: startPoint.name,
          departure_time: depTime || '07:30',
          lunch_break_enabled: lEnabled,
          lunch_break_start: lStart || '11:30',
          lunch_break_end: lEnd || '13:30',
        },
      });
      setRoutePreview(preview);
      setWizardStep(4);
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Không thể tính toán lộ trình');
    } finally {
      setWizardLoading(false);
    }
  };

  // CHỈ LƯU VÀO DATABASE KHI NGƯỜI DÙNG BẤM NÚT XÁC NHẬN NÀY Ở BƯỚC 4
  // XÁC NHẬN TẠO MỚI HOẶC LƯU CHỈNH SỬA CHIẾN DỊCH Ở BƯỚC 4 CỦA WIZARD
  // (Chỉ chỉnh sửa bảng campaigns và route_plans, tuyệt đối KHÔNG can thiệp bảng phân công chuyến đi)
  const handleConfirmSaveCampaign = async () => {
    if (!campaignName.trim() || selectedDestinations.length === 0 || !startPoint) {
      alert('Vui lòng hoàn tất thông tin chiến dịch trước khi xác nhận.');
      return;
    }

    setWizardLoading(true);
    try {
      const payload: any = {
        name: campaignName.trim(),
        description: campaignNotes.trim() || undefined,
        notes: campaignNotes.trim() || undefined,
        destinations: routePreview?.destinations || selectedDestinations,
        start_point: startPoint ? {
          school_id: startPoint.school_id || startPoint.id,
          id: startPoint.id || startPoint.school_id,
          lat: Number(startPoint.lat),
          lng: Number(startPoint.lng),
          name: startPoint.name,
          address: startPoint.address,
          departure_time: startDepartureTime || '07:30',
          lunch_break_enabled: lunchBreakEnabled,
          lunch_break_start: lunchBreakStart || '11:30',
          lunch_break_end: lunchBreakEnd || '13:30',
        } : undefined,
      };

      if (routePreview) {
        if (routePreview.route_geometry) payload.route_geometry = routePreview.route_geometry;
        if (routePreview.polyline) payload.polyline = routePreview.polyline;
        if (routePreview.estimated_distance_km != null) payload.estimated_distance_km = routePreview.estimated_distance_km;
        if (routePreview.estimated_duration_minutes != null) payload.estimated_duration_minutes = routePreview.estimated_duration_minutes;
        if (routePreview.estimated_duration_text) payload.estimated_duration_text = routePreview.estimated_duration_text;
      }

      if (editingCampaignId) {
        // Chỉnh sửa chiến dịch: CHỈ cập nhật chiến dịch, không sửa bảng phân công
        await campaignApi.update(editingCampaignId, payload);

        // Lưu / cập nhật kết quả định tuyến vào route_plans
        if (startPoint) {
          try {
            await campaignApi.optimizeRoute(editingCampaignId, {
              lat: Number(startPoint.lat),
              lng: Number(startPoint.lng),
              name: startPoint.name,
              address: startPoint.address,
            });
          } catch (optErr) {
            console.warn('optimizeRoute warning:', optErr);
          }
        }

        const updatedId = editingCampaignId;
        setIsModalOpen(false);
        resetWizard();
        await loadCampaigns();

        if (selectedCampaignForView && (selectedCampaignForView.id === updatedId || selectedCampaignForView._id === updatedId)) {
          try {
            const fresh = await campaignApi.getById(updatedId);
            setSelectedCampaignForView(fresh);
          } catch {
            // ignore
          }
        }

        setActionMessage(`Đã cập nhật thành công chiến dịch "${payload.name}"!`);
      } else {
        // Tạo mới chiến dịch
        const created = await campaignApi.create(payload);

        // Lưu kết quả định tuyến vào route_plans
        await campaignApi.optimizeRoute(created.id, {
          lat: Number(startPoint.lat),
          lng: Number(startPoint.lng),
          name: startPoint.name,
          address: startPoint.address,
        });

        setIsModalOpen(false);
        resetWizard();
        await loadCampaigns();
        setActionMessage(`Đã tạo thành công chiến dịch "${created.name}" với lộ trình tối ưu!`);
        setCreatedCampaignPrompt(created);
      }
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Không thể lưu chiến dịch');
    } finally {
      setWizardLoading(false);
    }
  };

  const openViewCampaign = async (camp: any) => {
    setSelectedCampaignForView(camp);
    setActiveSchoolInView(null);
    try {
      const fullCamp = await campaignApi.getById(camp.id || camp._id);
      if (fullCamp) {
        setSelectedCampaignForView(fullCamp);
      }
    } catch (err) {
      console.error('Error loading full campaign details:', err);
    }
  };

  const handleDeleteCampaign = async (campaignId: string, name: string) => {
    if (!window.confirm(`Bạn có chắc chắn muốn xóa chiến dịch "${name}"?`)) {
      return;
    }
    try {
      setActionLoading(`del-${campaignId}`);
      await campaignApi.delete(campaignId);
      setActionMessage(`Đã xóa thành công chiến dịch "${name}".`);
      if (selectedCampaignForView && selectedCampaignForView.id === campaignId) {
        setSelectedCampaignForView(null);
      }
      await loadCampaigns();
      await loadAllocatedTrips();
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Lỗi khi xóa chiến dịch');
    } finally {
      setActionLoading(null);
    }
  };

  // MỞ 4-BƯỚC WIZARD ĐỂ CHỈNH SỬA CHIẾN DỊCH (Y hệt như lúc tạo mới chiến dịch)
  const openEditCampaign = async (camp: any) => {
    resetWizard();
    await loadSchools();

    const campId = camp.id || camp._id;
    setEditingCampaignId(campId);
    setCampaignName(camp.name || '');
    setCampaignNotes(camp.notes || camp.description || '');

    // Parse danh sách các trường mục tiêu
    const parsedDests = Array.isArray(camp.destinations)
      ? camp.destinations.map((d: any) => ({
          school_id: d.school_id || d.id,
          id: d.id || d.school_id,
          name: d.name,
          address: d.address || 'Không có địa chỉ',
          lat: Number(d.lat),
          lng: Number(d.lng),
          notes: d.notes || '',
          priority: d.priority,
          preferred_visit_time: d.preferred_visit_time || d.preferred_time,
          visit_duration_minutes: d.visit_duration_minutes !== undefined && d.visit_duration_minutes !== null ? Number(d.visit_duration_minutes) : 0,
          visit_duration_hours: d.visit_duration_minutes ? Number((d.visit_duration_minutes / 60).toFixed(2)) : 0,
        }))
      : [];
    setSelectedDestinations(parsedDests);

    // Parse điểm xuất phát
    if (camp.start_point && camp.start_point.lat != null && camp.start_point.lng != null) {
      setStartPoint({
        school_id: camp.start_point.school_id || camp.start_point.id,
        id: camp.start_point.id || camp.start_point.school_id,
        name: camp.start_point.name || 'Điểm xuất phát',
        address: camp.start_point.address || '',
        lat: Number(camp.start_point.lat),
        lng: Number(camp.start_point.lng),
      });
      setStartDepartureTime(
        camp.start_point.departure_time || camp.start_point.start_departure_time || '07:30'
      );
      setLunchBreakEnabled(camp.start_point.lunch_break_enabled ?? false);
      setLunchBreakStart(camp.start_point.lunch_break_start || '11:30');
      setLunchBreakEnd(camp.start_point.lunch_break_end || '13:30');
    } else {
      setStartPoint(null);
      setStartDepartureTime('07:30');
      setLunchBreakEnabled(false);
      setLunchBreakStart('11:30');
      setLunchBreakEnd('13:30');
    }

    // Nạp trước dữ liệu định tuyến nếu chiến dịch đã có
    if (camp.route_geometry || parsedDests.length > 0) {
      setRoutePreview({
        destinations: parsedDests,
        route_geometry: camp.route_geometry,
        polyline: camp.polyline,
        estimated_distance_km: camp.estimated_distance_km,
        estimated_duration_minutes: camp.estimated_duration_minutes,
        estimated_duration_text: camp.estimated_duration_text,
        total_destinations: parsedDests.length,
        optimized_order: parsedDests.map((d: any) => d.name),
      });
    } else {
      setRoutePreview(null);
    }

    setWizardStep(1);
    setIsModalOpen(true);
  };

  const extractStopAssignments = (camp: any) => {
    const map: Record<string, Array<{ id: string; name: string; email?: string; phone?: string; role?: string }>> = {};
    if (!camp) return map;

    // 1. Start point
    if (camp.start_point?.assigned_staff && Array.isArray(camp.start_point.assigned_staff)) {
      map['START'] = camp.start_point.assigned_staff;
    }

    // 2. Destinations
    if (Array.isArray(camp.destinations)) {
      camp.destinations.forEach((dest: any, idx: number) => {
        const key = dest.school_id || dest.id || `STOP_${idx}`;
        if (dest.assigned_staff && Array.isArray(dest.assigned_staff)) {
          map[key] = dest.assigned_staff;
        }
      });
    }

    // 3. Fallback team.stop_assignments
    if (camp.team?.stop_assignments && typeof camp.team.stop_assignments === 'object') {
      Object.entries(camp.team.stop_assignments).forEach(([k, v]) => {
        if (Array.isArray(v) && (!map[k] || map[k].length === 0)) {
          map[k] = v as any;
        }
      });
    }

    return map;
  };

  const assignStaffToStop = (stopKey: string, user: any) => {
    const staffObj = {
      id: String(user.id || user._id || user.username),
      name: user.full_name || user.username,
      email: user.email || '',
      phone: user.phone || '',
      role: user.role === 'admin' || user.is_admin ? 'Quản trị viên' : 'Cán bộ / CTV',
    };

    setStopAssignments((prev) => {
      const current = prev[stopKey] || [];
      if (current.some((s) => s.id === staffObj.id || s.name === staffObj.name)) {
        return prev;
      }
      return {
        ...prev,
        [stopKey]: [...current, staffObj],
      };
    });
  };

  const toggleStaffOnStop = (stopKey: string, user: any) => {
    const staffId = String(user.id || user._id || user.username);
    const staffName = user.full_name || user.username;

    setStopAssignments((prev) => {
      const current = prev[stopKey] || [];
      const exists = current.some((s) => s.id === staffId || s.name === staffName);
      if (exists) {
        return {
          ...prev,
          [stopKey]: current.filter((s) => s.id !== staffId && s.name !== staffName),
        };
      } else {
        const staffObj = {
          id: staffId,
          name: staffName,
          email: user.email || '',
          phone: user.phone || '',
          role: user.role === 'admin' || user.is_admin ? 'Quản trị viên' : 'Cán bộ / CTV',
        };
        return {
          ...prev,
          [stopKey]: [...current, staffObj],
        };
      }
    });
  };

  const removeStaffFromStop = (stopKey: string, staffIdOrName: string) => {
    setStopAssignments((prev) => {
      const current = prev[stopKey] || [];
      return {
        ...prev,
        [stopKey]: current.filter((s) => s.id !== staffIdOrName && s.name !== staffIdOrName),
      };
    });
  };

  const openAllocationModal = (camp?: any) => {
    if (camp) {
      const targetCampId = camp.campaign_id || camp.id || camp._id;
      const targetCamp =
        campaigns.find((c) => c.id === targetCampId || c._id === targetCampId) || camp;

      setSelectedAllocationCampaignId(targetCamp.id || targetCamp._id);
      setSelectedAllocationCampaign({
        ...targetCamp,
        start_point: camp.start_point || targetCamp.start_point,
        destinations:
          camp.destinations && camp.destinations.length > 0
            ? camp.destinations
            : targetCamp.destinations,
      });

      // Nếu là chuyến đi đã phân bổ (có trip_code hoặc id trong admission_trips)
      const tripId = camp.trip_code ? camp.id : (camp.deployed_trip_id || null);
      setEditingTripId(tripId);
      setAllocationTripName(
        camp.trip_code && camp.name
          ? camp.name
          : `Chuyến đi: ${targetCamp.name || ''}`
      );

      // Điền lại các dữ liệu đã phân bổ trước đó
      setAllocationStartDate(
        camp.start_date
          ? camp.start_date.split('T')[0]
          : targetCamp.start_date
          ? targetCamp.start_date.split('T')[0]
          : ''
      );
      setAllocationEndDate(
        camp.end_date
          ? camp.end_date.split('T')[0]
          : targetCamp.end_date
          ? targetCamp.end_date.split('T')[0]
          : ''
      );
      setTeamNotes(camp.team?.notes || targetCamp.team?.notes || '');
      setTeamDriverName(camp.team?.driver_name || targetCamp.team?.driver_name || '');
      setTeamDriverPhone(camp.team?.driver_phone || targetCamp.team?.driver_phone || '');

      // Trích xuất phân công các điểm dừng
      let loadedAssignments = extractStopAssignments(camp);
      if (Object.keys(loadedAssignments).length === 0) {
        loadedAssignments = extractStopAssignments(targetCamp);
      }
      setStopAssignments(loadedAssignments);
    } else {
      // Phân bổ MỚI: Bắt đầu hoàn toàn trống
      setSelectedAllocationCampaignId(null);
      setSelectedAllocationCampaign(null);
      setEditingTripId(null);
      setAllocationTripName('');
      setAllocationStartDate('');
      setAllocationEndDate('');
      setTeamNotes('');
      setTeamDriverName('');
      setTeamDriverPhone('');
      setStopAssignments({});
    }

    setSelectedStopIdForAllocation('START');
    setIsAutoAllocating(false);
    setAutoAllocCounts({});
    setCampaignDropdownSearch('');
    setIsCampaignDropdownOpen(false);
    setIsAllocationModalOpen(true);
  };

  const handleSelectCampaignInAllocation = (camp: any) => {
    setSelectedAllocationCampaignId(camp.id || camp._id);
    setSelectedAllocationCampaign(camp);
    // Khi chọn chiến dịch trong luồng phân bổ mới -> bắt đầu mới
    setEditingTripId(null);
    setAllocationTripName(`Chuyến đi: ${camp.name || ''}`);
    setAllocationStartDate('');
    setAllocationEndDate('');
    setTeamNotes('');
    setTeamDriverName('');
    setTeamDriverPhone('');
    setStopAssignments({});
    setSelectedStopIdForAllocation('START');
    setIsAutoAllocating(false);
    setAutoAllocCounts({});
    setIsCampaignDropdownOpen(false);
  };

  const handleStartAutoAllocate = () => {
    if (!selectedAllocationCampaign) {
      alert('Vui lòng chọn chiến dịch trước khi thực hiện tự động phân bổ.');
      return;
    }
    const initialCounts: Record<string, number | string> = {};
    if (selectedAllocationCampaign.start_point) {
      initialCounts['START'] = 0;
    }
    (selectedAllocationCampaign.destinations || []).forEach((dest: any, idx: number) => {
      const key = dest.school_id || dest.id || `STOP_${idx}`;
      const existing = (stopAssignments[key] || []).length;
      initialCounts[key] = existing > 0 ? existing : 1;
    });
    setAutoAllocCounts(initialCounts);
    setIsAutoAllocating(true);
  };

  const handleConfirmAutoAllocate = () => {
    if (!selectedAllocationCampaign) return;

    const availableStaff = systemUsers.filter((u) => u.is_active !== false);
    if (availableStaff.length === 0) {
      alert('Hệ thống chưa có tài khoản nhân sự nào để phân bổ.');
      return;
    }
    const pool = availableStaff;

    const stopsList: Array<{ key: string; count: number; name: string }> = [];
    if (selectedAllocationCampaign.start_point) {
      const c = Math.max(0, parseInt(String(autoAllocCounts['START'] ?? 0), 10) || 0);
      stopsList.push({
        key: 'START',
        count: c,
        name: selectedAllocationCampaign.start_point.name || 'Điểm xuất phát',
      });
    }

    (selectedAllocationCampaign.destinations || []).forEach((dest: any, idx: number) => {
      const key = dest.school_id || dest.id || `STOP_${idx}`;
      const c = Math.max(0, parseInt(String(autoAllocCounts[key] ?? 0), 10) || 0);
      stopsList.push({
        key: key,
        count: c,
        name: dest.name || `Điểm dừng ${idx + 1}`,
      });
    });

    const totalStaffNeeded = stopsList.reduce((sum, s) => sum + s.count, 0);
    if (totalStaffNeeded === 0) {
      alert('Vui lòng nhập số lượng người lớn hơn 0 cho ít nhất một điểm dừng.');
      return;
    }

    // Thuật toán Shuffle Fisher-Yates
    const shuffle = <T,>(arr: T[]): T[] => {
      const copy = [...arr];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    };

    let poolQueue = shuffle(pool);
    const newAssignments: Record<
      string,
      Array<{ id: string; name: string; email?: string; phone?: string; role?: string }>
    > = {
      ...stopAssignments,
    };

    stopsList.forEach(({ key, count }) => {
      const currentList = stopAssignments[key] || [];

      if (count <= 0) {
        newAssignments[key] = [];
        return;
      }

      if (count === currentList.length) {
        // Giữ nguyên toàn bộ nhân sự cũ
        newAssignments[key] = [...currentList];
        return;
      }

      if (count < currentList.length) {
        // Giảm số lượng -> giữ lại đúng số lượng nhân sự cũ ở đầu danh sách
        newAssignments[key] = currentList.slice(0, count);
        return;
      }

      // Tăng số lượng -> giữ nguyên nhân sự cũ, thêm ngẫu nhiên nhân sự mới vào sau
      const assignedForThisStop = [...currentList];
      const usedInThisStop = new Set<string>(currentList.map((s) => String(s.id)));

      let attempts = 0;
      while (assignedForThisStop.length < count && attempts < pool.length * 4) {
        attempts++;
        if (poolQueue.length === 0) {
          poolQueue = shuffle(pool);
        }
        const candidate = poolQueue.shift()!;
        const candidateId = String(candidate.id || candidate._id || candidate.username);

        if (!usedInThisStop.has(candidateId)) {
          usedInThisStop.add(candidateId);
          assignedForThisStop.push({
            id: candidateId,
            name: candidate.full_name || candidate.username,
            email: candidate.email || '',
            phone: candidate.phone || '',
            role:
              candidate.role === 'admin' || candidate.is_admin ? 'Quản trị viên' : 'Cán bộ / CTV',
          });
        }
      }

      newAssignments[key] = assignedForThisStop;
    });

    setStopAssignments(newAssignments);
    setIsAutoAllocating(false);
  };

  const handleSaveAllocation = async () => {
    if (!selectedAllocationCampaign) {
      alert('Vui lòng chọn lộ trình.');
      return;
    }

    if (!allocationStartDate) {
      alert('Vui lòng chọn ngày bắt đầu triển khai.');
      return;
    }

    const todayYmd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
    if (!editingTripId) {
      if (allocationStartDate && allocationStartDate < todayYmd) {
        alert('Ngày bắt đầu không được trước ngày hôm nay.');
        return;
      }
      if (allocationEndDate && allocationEndDate < todayYmd) {
        alert('Ngày kết thúc không được trước ngày hôm nay.');
        return;
      }
    }

    setSavingAssignment(true);
    try {
      // Thu thập tất cả nhân sự đã phân bổ qua các điểm dừng (Điểm bắt đầu [S] + các điểm dừng [1], [2]...)
      const uniqueStaffMap = new Map<string, any>();
      Object.values(stopAssignments).forEach((list) => {
        list.forEach((s) => {
          const key = s.id || s.name;
          if (!uniqueStaffMap.has(key)) {
            uniqueStaffMap.set(key, s);
          }
        });
      });
      const allAssignedList = Array.from(uniqueStaffMap.values());

      const updatedStartPoint = selectedAllocationCampaign.start_point
        ? {
            ...selectedAllocationCampaign.start_point,
            assigned_staff: stopAssignments['START'] || [],
          }
        : undefined;

      const updatedDestinations = (selectedAllocationCampaign.destinations || []).map((dest: any, idx: number) => {
        const key = dest.school_id || dest.id || `STOP_${idx}`;
        return {
          ...dest,
          assigned_staff: stopAssignments[key] || [],
        };
      });

      const deputyFromList = allAssignedList.length >= 2 ? allAssignedList[1] : undefined;
      const driverFromList = allAssignedList.length >= 3 ? allAssignedList[2] : undefined;
      const resolvedDriverName = teamDriverName.trim() || driverFromList?.name || undefined;
      const matchedDriverUser = resolvedDriverName
        ? systemUsers.find(
            (u) => (u.full_name || u.username).toLowerCase() === resolvedDriverName.trim().toLowerCase()
          )
        : undefined;
      const resolvedDriverPhone =
        teamDriverPhone.trim() || driverFromList?.phone || matchedDriverUser?.phone || undefined;

      const teamData = {
        leader_name: allAssignedList.length > 0 ? allAssignedList[0].name : undefined,
        deputy_leader_name: deputyFromList?.name || undefined,
        driver_name: resolvedDriverName,
        driver_phone: resolvedDriverPhone,
        members_count: allAssignedList.length,
        members: allAssignedList.map((s) => ({
          name: s.name,
          role: s.role || 'Cán bộ / CTV',
          email: s.email || '',
          phone: s.phone || '',
        })),
        stop_assignments: stopAssignments,
        notes: teamNotes.trim() || undefined,
      };

      const cId = selectedAllocationCampaign.id || selectedAllocationCampaign._id;
      const res = await campaignApi.allocate(cId, {
        trip_id: editingTripId || undefined,
        trip_name: allocationTripName.trim() || undefined,
        team: teamData,
        start_date: allocationStartDate || undefined,
        end_date: allocationEndDate || undefined,
        destinations: updatedDestinations,
        start_point: updatedStartPoint,
      });

      setCampaigns((prev) =>
        prev.map((c) =>
          (c.id === cId || c._id === cId)
            ? {
                ...c,
                team: teamData,
                start_date: allocationStartDate || undefined,
                end_date: allocationEndDate || undefined,
                destinations: updatedDestinations,
                start_point: updatedStartPoint,
                status: 'assigned',
                deployed_trip_id: res.trip_id || c.deployed_trip_id,
              }
            : c
        )
      );

      if (selectedCampaignForView && (selectedCampaignForView.id === cId || selectedCampaignForView._id === cId)) {
        setSelectedCampaignForView((prev: any) =>
          prev
            ? {
                ...prev,
                team: teamData,
                start_date: allocationStartDate || undefined,
                end_date: allocationEndDate || undefined,
                destinations: updatedDestinations,
                start_point: updatedStartPoint,
                status: 'assigned',
              }
            : null
        );
      }

      if (selectedAllocationCampaign && (selectedAllocationCampaign.id === cId || selectedAllocationCampaign._id === cId)) {
        setSelectedAllocationCampaign((prev: any) =>
          prev
            ? {
                ...prev,
                team: teamData,
                start_date: allocationStartDate || undefined,
                end_date: allocationEndDate || undefined,
                destinations: updatedDestinations,
                start_point: updatedStartPoint,
                status: 'assigned',
              }
            : null
        );
      }

      setActionMessage(`Đã lưu lịch chiến dịch thành công!`);
      setIsAutoAllocating(false);
      setAutoAllocCounts({});
      setEditingTripId(null);
      setIsAllocationModalOpen(false);
      await loadCampaigns();
      await loadAllocatedTrips();
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Lỗi khi lưu phân bổ nhân sự');
    } finally {
      setSavingAssignment(false);
    }
  };

  const handleUnallocate = async (camp: any) => {
    const cId = camp.id || camp._id;
    if (!window.confirm(`Bạn có chắc chắn muốn hủy phân bổ cho chiến dịch "${camp.name}"? Chuyến đi đã tạo sẽ được gỡ bỏ khỏi hệ thống.`)) {
      return;
    }

    try {
      await campaignApi.unallocate(cId);
      setCampaigns((prev) =>
        prev.map((c) =>
          (c.id === cId || c._id === cId)
            ? {
                ...c,
                team: undefined,
                start_date: undefined,
                end_date: undefined,
                status: 'planning',
                deployed_trip_id: undefined,
              }
            : c
        )
      );
      if (viewingAllocatedTrip && (viewingAllocatedTrip.id === cId || viewingAllocatedTrip._id === cId)) {
        setViewingAllocatedTrip(null);
      }
      await loadCampaigns();
      await loadAllocatedTrips();
      setActionMessage(`Đã hủy phân bổ cho chiến dịch "${camp.name}".`);
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Lỗi khi hủy phân bổ');
    }
  };

  const handleViewAllocatedTrip = async (camp: any) => {
    const parentCamp = campaigns.find(
      (c) => c.id === camp.campaign_id || c._id === camp.campaign_id
    );
    const effectiveRouteGeom =
      camp.route_geometry && Array.isArray(camp.route_geometry) && camp.route_geometry.length > 1
        ? camp.route_geometry
        : parentCamp?.route_geometry && Array.isArray(parentCamp.route_geometry) && parentCamp.route_geometry.length > 1
        ? parentCamp.route_geometry
        : undefined;

    const merged = {
      ...camp,
      start_point: camp.start_point || parentCamp?.start_point,
      route_geometry: effectiveRouteGeom,
      destinations: (camp.destinations && camp.destinations.length > 0) ? camp.destinations : parentCamp?.destinations,
    };
    setViewingAllocatedTrip(merged);

    // Nếu chưa có route_geometry đầy đủ, chủ động fetch chi tiết chiến dịch từ server
    if (!effectiveRouteGeom || effectiveRouteGeom.length <= 1) {
      const campId = camp.campaign_id || camp.id || camp._id;
      if (campId) {
        try {
          const fullCamp = await campaignApi.getById(campId);
          if (fullCamp?.route_geometry && fullCamp.route_geometry.length > 1) {
            setViewingAllocatedTrip((prev: any) =>
              prev
                ? {
                    ...prev,
                    route_geometry: fullCamp.route_geometry,
                    start_point: prev.start_point || fullCamp.start_point,
                    destinations: (prev.destinations && prev.destinations.length > 0) ? prev.destinations : fullCamp.destinations,
                  }
                : null
            );
          }
        } catch (e) {
          console.warn('Could not fetch full campaign for route geometry:', e);
        }
      }
    }
  };

  const formatDateDisplay = (dateStr?: string) => {
    if (!dateStr) return null;
    try {
      const parts = dateStr.split('T')[0].split('-');
      if (parts.length === 3) {
        return `${parts[2]}/${parts[1]}/${parts[0]}`;
      }
      return dateStr;
    } catch {
      return dateStr;
    }
  };

  const filteredCampaigns = campaigns.filter((camp) => {
    const q = campaignSearch.trim().toLowerCase();
    const matchQuery =
      !q ||
      camp.name?.toLowerCase().includes(q) ||
      camp.notes?.toLowerCase().includes(q) ||
      camp.description?.toLowerCase().includes(q) ||
      camp.destinations?.some((d: any) =>
        d.name?.toLowerCase().includes(q) ||
        d.address?.toLowerCase().includes(q) ||
        d.school_name?.toLowerCase().includes(q) ||
        d.school?.name?.toLowerCase().includes(q)
      );

    return matchQuery;
  });

  const ITEMS_PER_PAGE = 20;
  const [campaignPage, setCampaignPage] = useState(1);

  useEffect(() => {
    setCampaignPage(1);
  }, [campaignSearch, activeTab]);

  const totalCampaignPages = Math.ceil(filteredCampaigns.length / ITEMS_PER_PAGE);
  const paginatedCampaigns = filteredCampaigns.slice(
    (campaignPage - 1) * ITEMS_PER_PAGE,
    campaignPage * ITEMS_PER_PAGE
  );

  const dropdownFilteredCampaigns = useMemo(() => {
    const q = campaignDropdownSearch.trim().toLowerCase();
    if (!q) return campaigns;
    return campaigns.filter(
      (c) =>
        c.name?.toLowerCase().includes(q) ||
        c.notes?.toLowerCase().includes(q) ||
        c.description?.toLowerCase().includes(q)
    );
  }, [campaigns, campaignDropdownSearch]);

  const staffList = useMemo(() => {
    const staffs = systemUsers.filter((u) => u.is_active !== false);
    const source = staffs.length > 0 ? staffs : systemUsers;
    const q = staffSearch.trim().toLowerCase();
    if (!q) return source;
    return source.filter(
      (u) =>
        u.full_name?.toLowerCase().includes(q) ||
        u.username?.toLowerCase().includes(q) ||
        u.email?.toLowerCase().includes(q) ||
        u.phone?.toLowerCase().includes(q) ||
        u.position?.toLowerCase().includes(q)
    );
  }, [systemUsers, staffSearch]);

  const allocatedCampaigns = useMemo(() => {
    if (allocatedTrips.length > 0) {
      return allocatedTrips.map((t) => {
        const parentCamp = campaigns.find(
          (c) => c.id === t.campaign_id || c._id === t.campaign_id
        );
        const effectiveRouteGeom =
          t.route_geometry && Array.isArray(t.route_geometry) && t.route_geometry.length > 1
            ? t.route_geometry
            : parentCamp?.route_geometry && Array.isArray(parentCamp.route_geometry) && parentCamp.route_geometry.length > 1
            ? parentCamp.route_geometry
            : undefined;

        return {
          ...t,
          trip_id: t.id,
          trip_code: t.trip_code,
          deployed_trip_id: t.id,
          start_point: t.start_point || parentCamp?.start_point,
          route_geometry: effectiveRouteGeom,
          polyline: t.polyline || parentCamp?.polyline,
          destinations: (t.destinations && t.destinations.length > 0) ? t.destinations : parentCamp?.destinations,
        };
      });
    }
    return campaigns.filter(
      (c) => Boolean(c.team?.leader_name) || c.status === 'assigned' || Boolean(c.deployed_trip_id)
    );
  }, [allocatedTrips, campaigns]);

  // Hỗ trợ điều hướng từ trang Triển khai (nút "Dời lịch phân bổ") mở thẳng tab Phân bổ & modal sửa chuyến đi
  useEffect(() => {
    const tabParam = searchParams.get('tab');
    const editTripId = searchParams.get('editTripId');
    if (tabParam === 'assignment') {
      setActiveTab('assignment');
    }
    if (editTripId && handledEditTripRef.current !== editTripId && allocatedCampaigns.length > 0) {
      const target = allocatedCampaigns.find(
        (c) =>
          c.id === editTripId ||
          c.deployed_trip_id === editTripId ||
          c.trip_code === editTripId
      );
      if (target) {
        handledEditTripRef.current = editTripId;
        openAllocationModal(target);
        setSearchParams({}, { replace: true });
      }
    }
  }, [searchParams, allocatedCampaigns]);

  const filteredAllocatedCampaigns = useMemo(() => {
    const q = allocatedSearch.trim().toLowerCase();
    if (!q) return allocatedCampaigns;
    return allocatedCampaigns.filter(
      (c) =>
        c.name?.toLowerCase().includes(q) ||
        c.deployed_trip_id?.toLowerCase().includes(q) ||
        c.trip_code?.toLowerCase().includes(q) ||
        c.id?.toLowerCase().includes(q) ||
        c.team?.leader_name?.toLowerCase().includes(q) ||
        c.team?.members?.some((m: any) => m.name?.toLowerCase().includes(q))
    );
  }, [allocatedCampaigns, allocatedSearch]);

  const getStartPointInfo = (sp: any) => {
    if (!sp) return null;
    const matchedSchool = schools.find((s) => {
      if (sp.school_id && (s.id === sp.school_id || s._id === sp.school_id)) return true;
      if (s.name && sp.name && s.name.toLowerCase() === sp.name.toLowerCase()) return true;
      if (s.lat != null && s.lng != null && sp.lat != null && sp.lng != null) {
        return (
          Math.abs(Number(s.lat) - Number(sp.lat)) < 0.005 &&
          Math.abs(Number(s.lng) - Number(sp.lng)) < 0.005
        );
      }
      return false;
    });

    const name =
      (sp.name && sp.name !== 'Điểm xuất phát' && sp.name !== 'Start' ? sp.name : null) ||
      (matchedSchool && matchedSchool.name) ||
      sp.name ||
      'Điểm xuất phát';

    const address =
      sp.address ||
      (matchedSchool ? matchedSchool.address : '') ||
      '';

    return { name, address };
  };

  useEffect(() => {
    if (!selectedAllocationCampaignId) {
      setSelectedAllocationCampaign(null);
      return;
    }
    // Khi đang chỉnh sửa một chuyến đi đã phân bổ cụ thể (editingTripId != null),
    // giữ nguyên thông tin điểm dừng & phân công nhân sự của chính chuyến đó (không ghi đè bằng chuyến mới nhất của lộ trình gốc).
    if (editingTripId) {
      return;
    }
    const found = campaigns.find(
      (c) => (c.id || c._id) === selectedAllocationCampaignId
    );
    if (found) {
      setSelectedAllocationCampaign(found);
    }
    let cancelled = false;
    campaignApi
      .getById(selectedAllocationCampaignId)
      .then((full) => {
        if (!cancelled && full) {
          setSelectedAllocationCampaign(full);
        }
      })
      .catch((err) => console.error('Error fetching full campaign for allocation:', err));
    return () => {
      cancelled = true;
    };
  }, [selectedAllocationCampaignId, campaigns, editingTripId]);

  const totalAssignedStaffCount = useMemo(() => {
    const all = new Set<string>();
    Object.values(stopAssignments).forEach((list) => {
      list.forEach((s) => all.add(s.id || s.name));
    });
    return all.size;
  }, [stopAssignments]);

  const stepTitles = [
    'Thông tin chiến dịch',
    'Chọn trường mục tiêu',
    'Chọn điểm bắt đầu',
    'Xem trước lộ trình',
  ];

  return (
    <div className="space-y-3 sm:space-y-5 pb-8">
      {/* Header trang */}
      <div className="bg-white px-3 py-2.5 sm:px-5 sm:py-4 rounded-lg border border-slate-200/80 shadow-xs flex items-center justify-between gap-2.5 sm:gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-[#0f3b7d] text-white flex items-center justify-center shadow-xs shrink-0">
            <Compass className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-[15px] sm:text-xl font-bold text-slate-900 tracking-tight leading-snug">
              <span className="sm:hidden">Quản lý Chiến dịch</span>
              <span className="hidden sm:inline">Quản Lý Chiến Dịch Tuyển Sinh</span>
            </h1>
            <p className="hidden sm:block text-xs text-slate-500 mt-0.5">
              Quản lý và triển khai các chiến dịch tuyển sinh tại các điểm trường trên toàn quốc.
            </p>
          </div>
        </div>

        {activeTab === 'campaigns' ? (
          <button
            onClick={openCreateModal}
            className="bg-[#0f3b7d] hover:bg-[#0c2f64] text-white font-semibold py-2 px-3 sm:py-2 sm:px-4 rounded-lg transition duration-200 flex items-center justify-center gap-1.5 text-xs sm:text-sm shadow-xs cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Tạo mới</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => openAllocationModal()}
            className="bg-[#0f3b7d] hover:bg-[#0c2f64] text-white font-semibold py-2 px-3 sm:py-2 sm:px-4 rounded-lg transition duration-200 flex items-center justify-center gap-1.5 text-xs sm:text-sm shadow-xs cursor-pointer shrink-0"
          >
            <UserPlus className="w-4 h-4" />
            <span>Tạo chiến dịch</span>
          </button>
        )}
      </div>

      {/* Tab Switcher: Lộ trình / Chiến dịch */}
      <div className="grid grid-cols-2 sm:flex sm:items-center sm:gap-2 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setActiveTab('campaigns')}
          className={`flex items-center justify-center sm:justify-start gap-2 px-3 sm:px-6 py-2.5 sm:py-3 font-bold text-sm border-b-2 transition-all cursor-pointer ${
            activeTab === 'campaigns'
              ? 'border-[#0f3b7d] text-[#0f3b7d]'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Compass className="w-4 h-4 shrink-0" />
          <span>Lộ trình</span>
          <span
            className={`text-xs px-2 py-0.5 rounded-full font-bold transition ${
              activeTab === 'campaigns'
                ? 'bg-blue-100 text-[#0f3b7d]'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {campaigns.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('assignment')}
          className={`flex items-center justify-center sm:justify-start gap-2 px-3 sm:px-6 py-2.5 sm:py-3 font-bold text-sm border-b-2 transition-all cursor-pointer ${
            activeTab === 'assignment'
              ? 'border-[#0f3b7d] text-[#0f3b7d]'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Users className="w-4 h-4 shrink-0" />
          <span>Chiến dịch</span>
        </button>
      </div>

      {/* Search & Filter & View Switcher Bar (CHỈ HIỂN THỊ Ở TAB LỘ TRÌNH) */}
      {activeTab === 'campaigns' && (
        <div className="bg-white rounded-[5px] border border-slate-200/80 p-2 sm:px-4 sm:py-3 flex flex-row items-center justify-between gap-2 sm:gap-3 shadow-2xs">
        {/* Search box */}
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={campaignSearch}
            onChange={(e) => setCampaignSearch(e.target.value)}
            placeholder="Tìm kiếm lộ trình..."
            className="w-full pl-9 pr-8 py-1.5 text-sm bg-transparent placeholder:text-slate-400 text-slate-800 focus:outline-none"
          />
          {campaignSearch && (
            <button
              type="button"
              onClick={() => setCampaignSearch('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Right controls: View toggle */}
        <div className="flex items-center justify-end shrink-0">
          {/* View Switcher: Lưới / List (Chỉ icon) */}
          <div className="flex items-center bg-slate-100 p-1 rounded-[5px] border border-slate-200/60">
            <button
              type="button"
              onClick={() => handleSetViewMode('grid')}
              title="Hiển thị dạng lưới"
              className={`p-1.5 rounded-[5px] text-xs font-semibold transition cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-white text-[#0f3b7d] shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => handleSetViewMode('list')}
              title="Hiển thị dạng danh sách"
              className={`p-1.5 rounded-[5px] text-xs font-semibold transition cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white text-[#0f3b7d] shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 1: CHIẾN DỊCH */}
      {/* ========================================================================= */}
      {activeTab === 'campaigns' && (
        <>
          {loading ? (
            <div className="text-center py-16 bg-white rounded-[5px] border border-slate-200/80">
              <div className="w-8 h-8 border-3 border-blue-600/30 border-t-blue-600 rounded-full animate-spin mx-auto mb-3" />
              <p className="text-sm text-slate-500 font-medium">Đang tải danh sách chiến dịch...</p>
            </div>
          ) : campaigns.length === 0 ? (
            <div className="text-center py-16 bg-white rounded-[5px] border border-slate-200/80">
              <Compass className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <p className="text-base font-bold text-slate-700">Chưa có chiến dịch nào</p>
              <p className="text-xs text-slate-400 mt-1">
                Nhấn "Tạo chiến dịch mới" để bắt đầu quy hoạch đợt tuyển sinh.
              </p>
            </div>
          ) : filteredCampaigns.length === 0 ? (
            <div className="text-center py-16 bg-white rounded-[5px] border border-slate-200/80">
              <Search className="w-10 h-10 text-slate-300 mx-auto mb-3" />
              <p className="text-base font-bold text-slate-700">Không tìm thấy chiến dịch phù hợp</p>
              <p className="text-xs text-slate-400 mt-1">
                Vui lòng thử từ khóa khác hoặc xóa bộ lọc để xem tất cả chiến dịch.
              </p>
              <button
                type="button"
                onClick={() => setCampaignSearch('')}
                className="mt-4 px-4 py-2 rounded-[5px] bg-blue-50 text-[#0f3b7d] font-bold text-xs hover:bg-blue-100 transition cursor-pointer"
              >
                Xóa tìm kiếm
              </button>
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
              {paginatedCampaigns.map((camp) => (
                <div
                  key={camp.id || camp._id}
                  className="bg-white rounded-[5px] border border-slate-200/80 p-5 shadow-xs flex flex-col justify-between hover:shadow-md transition-shadow"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2 mb-3">
                      <h3 className="text-base font-bold text-slate-900 leading-snug">
                        {camp.name}
                      </h3>
                    </div>

                    <p className="text-xs text-slate-500 mb-4 line-clamp-2">
                      {camp.notes || camp.description || 'Chưa có ghi chú chiến dịch'}
                    </p>

                    <div className="space-y-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-slate-400" />
                          <span>Số trường mục tiêu:</span>
                        </div>
                        <strong className="text-slate-800 font-bold">{camp.destinations?.length || 0} trường</strong>
                      </div>

                      {camp.estimated_distance_km ? (
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5">
                            <Route className="w-3.5 h-3.5 text-blue-600" />
                            <span>Lộ trình tối ưu:</span>
                          </div>
                          <span className="font-bold text-blue-700">
                            {camp.estimated_distance_km} km {camp.estimated_duration_text ? `(~ ${camp.estimated_duration_text})` : ''}
                          </span>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 text-slate-400" />
                            <span>Thuật toán:</span>
                          </div>
                          <span className="font-semibold text-blue-700">Dynamic Next-Hop</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Action buttons trên Card: Xem chi tiết & Lộ trình, Sửa, Xóa (Đã bỏ nút Triển khai) */}
                  <div className="mt-5 pt-3 border-t border-slate-100 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openViewCampaign(camp)}
                      className="flex-1 py-2 px-3 rounded-[5px] bg-blue-50 hover:bg-blue-100 text-[#0f3b7d] text-xs font-bold flex items-center justify-center gap-1.5 transition shadow-2xs cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Xem chi tiết & Lộ trình</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditCampaign(camp)}
                      title="Chỉnh sửa chiến dịch"
                      className="p-2 rounded-[5px] border border-slate-200 text-slate-600 hover:text-blue-700 hover:bg-blue-50 hover:border-blue-200 transition text-xs cursor-pointer"
                    >
                      <Edit className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteCampaign(camp.id, camp.name)}
                      disabled={actionLoading === `del-${camp.id}`}
                      title="Xóa chiến dịch"
                      className="p-2 rounded-[5px] border border-slate-200 text-slate-400 hover:text-red-600 hover:bg-red-50 hover:border-red-200 transition text-xs cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            /* Hiển thị dạng List: Accordion 1 dòng trên mobile, Bảng trên PC */
            <div className="bg-white rounded-[5px] border border-slate-200/80 shadow-xs overflow-hidden">
              <MobileAccordionList
                items={paginatedCampaigns}
                getKey={(camp: any) => camp.id || camp._id}
                emptyText="Chưa có chiến dịch nào"
                className="border-0 rounded-none"
                renderSummary={(camp: any) => ({
                  title: camp.name,
                  subtitle: `${camp.destinations?.length || 0} trường${camp.estimated_distance_km ? ` • ${camp.estimated_distance_km} km` : ''}`,
                })}
                renderDetails={(camp: any) => (
                  <div className="space-y-2">
                    {(camp.notes || camp.description) && (
                      <div className="text-slate-600">{camp.notes || camp.description}</div>
                    )}
                    <div className="grid grid-cols-3 gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => openViewCampaign(camp)}
                        className="py-1.5 px-2 rounded-[5px] bg-blue-50 text-[#0f3b7d] text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Xem</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditCampaign(camp)}
                        className="py-1.5 px-2 rounded-[5px] bg-slate-100 text-slate-700 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Edit className="w-3.5 h-3.5" />
                        <span>Sửa</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteCampaign(camp.id, camp.name)}
                        disabled={actionLoading === `del-${camp.id}`}
                        className="py-1.5 px-2 rounded-[5px] bg-red-50 text-red-600 border border-red-200 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Xóa</span>
                      </button>
                    </div>
                  </div>
                )}
              />
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-600">
                  <thead className="bg-slate-50 border-b border-slate-200/80 text-slate-500 font-bold uppercase text-[11px] tracking-wider">
                    <tr>
                      <th className="py-3.5 px-5">Tên chiến dịch</th>
                      <th className="py-3.5 px-4">Số trường</th>
                      <th className="py-3.5 px-4">Lộ trình & Quãng đường</th>
                      <th className="py-3.5 px-5 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {paginatedCampaigns.map((camp) => (
                      <tr key={camp.id || camp._id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3.5 px-5">
                          <div className="font-bold text-slate-900 text-sm">{camp.name}</div>
                          {(camp.notes || camp.description) && (
                            <div className="text-slate-400 text-xs line-clamp-1 mt-0.5 max-w-md">
                              {camp.notes || camp.description}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-slate-700 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <Building2 className="w-3.5 h-3.5 text-slate-400" />
                            <span>{camp.destinations?.length || 0} trường</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          {camp.estimated_distance_km ? (
                            <div className="flex items-center gap-1.5 text-blue-700 font-bold">
                              <Route className="w-3.5 h-3.5" />
                              <span>{camp.estimated_distance_km} km</span>
                              {camp.estimated_duration_text && (
                                <span className="text-slate-400 font-normal text-[11px]">
                                  (~ {camp.estimated_duration_text})
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400 italic">Dynamic Next-Hop</span>
                          )}
                        </td>
                        <td className="py-3.5 px-5 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => openViewCampaign(camp)}
                              className="py-1.5 px-3 rounded-[5px] bg-blue-50 hover:bg-blue-100 text-[#0f3b7d] text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                              title="Xem chi tiết & Lộ trình"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Xem chi tiết</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditCampaign(camp)}
                              title="Chỉnh sửa chiến dịch"
                              className="p-1.5 rounded-[5px] border border-slate-200 text-slate-600 hover:text-blue-700 hover:bg-blue-50 hover:border-blue-200 transition cursor-pointer"
                            >
                              <Edit className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteCampaign(camp.id, camp.name)}
                              disabled={actionLoading === `del-${camp.id}`}
                              title="Xóa chiến dịch"
                              className="p-1.5 rounded-[5px] border border-slate-200 text-slate-400 hover:text-red-600 hover:bg-red-50 hover:border-red-200 transition cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Phân trang góc dưới bên phải nếu quá 20 chiến dịch */}
          {totalCampaignPages > 1 && (
            <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-2">
              <div className="text-xs text-slate-500 font-medium">
                Trang <span className="font-bold text-slate-800">{campaignPage}</span> / {totalCampaignPages} (Tổng {filteredCampaigns.length} chiến dịch)
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCampaignPage((p) => Math.max(p - 1, 1))}
                  disabled={campaignPage === 1}
                  className="p-2 rounded-[5px] border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs cursor-pointer"
                  title="Trang trước"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                {Array.from({ length: totalCampaignPages }, (_, i) => i + 1)
                  .filter((page) => page === 1 || page === totalCampaignPages || Math.abs(page - campaignPage) <= 1)
                  .map((page, idx, arr) => {
                    const prev = arr[idx - 1];
                    return (
                      <div key={page} className="flex items-center gap-1">
                        {prev && page - prev > 1 && (
                          <span className="px-1 text-slate-400 text-xs">...</span>
                        )}
                        <button
                          type="button"
                          onClick={() => setCampaignPage(page)}
                          className={`min-w-[34px] h-[34px] px-2.5 rounded-[5px] text-xs font-bold transition cursor-pointer ${
                            campaignPage === page
                              ? 'bg-[#0f3b7d] text-white shadow-2xs'
                              : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {page}
                        </button>
                      </div>
                    );
                  })}

                <button
                  type="button"
                  onClick={() => setCampaignPage((p) => Math.min(p + 1, totalCampaignPages))}
                  disabled={campaignPage === totalCampaignPages}
                  className="p-2 rounded-[5px] border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs cursor-pointer"
                  title="Trang sau"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: PHÂN BỔ (DANH SÁCH ĐÃ PHÂN BỔ & NÚT MỞ FORM PHÂN BỔ) */}
      {/* ========================================================================= */}
      {activeTab === 'assignment' && (
        <div className="space-y-4">
          {/* Thanh tìm kiếm & nút Chuyển đổi hiển thị (đồng bộ style như bên tab Lộ trình) */}
          <div className="bg-white rounded-[5px] border border-slate-200/80 p-2 sm:px-4 sm:py-3 flex flex-row items-center justify-between gap-2 sm:gap-3 shadow-2xs">
            {/* Search box */}
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={allocatedSearch}
                onChange={(e) => setAllocatedSearch(e.target.value)}
                placeholder="Tìm kiếm tuyến đi phân bổ..."
                className="w-full pl-9 pr-8 py-1.5 text-sm bg-transparent placeholder:text-slate-400 text-slate-800 focus:outline-none"
              />
              {allocatedSearch && (
                <button
                  type="button"
                  onClick={() => setAllocatedSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Right controls: View toggle */}
            <div className="flex items-center justify-end shrink-0">
              {/* View Switcher: Lưới / List (Chỉ icon) */}
              <div className="flex items-center bg-slate-100 p-1 rounded-[5px] border border-slate-200/60">
                <button
                  type="button"
                  onClick={() => handleSetAllocationViewMode('grid')}
                  title="Hiển thị dạng lưới"
                  className={`p-1.5 rounded-[5px] text-xs font-semibold transition cursor-pointer ${
                    allocationViewMode === 'grid'
                      ? 'bg-white text-[#0f3b7d] shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <LayoutGrid className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleSetAllocationViewMode('list')}
                  title="Hiển thị dạng danh sách"
                  className={`p-1.5 rounded-[5px] text-xs font-semibold transition cursor-pointer ${
                    allocationViewMode === 'list'
                      ? 'bg-white text-[#0f3b7d] shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <List className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Nội dung danh sách đã phân bổ */}
          {allocatedCampaigns.length === 0 ? (
            <div className="text-center py-16 bg-white rounded-[5px] border border-slate-200/80 p-8 shadow-xs flex flex-col items-center justify-center">
              <div className="w-14 h-14 rounded-full bg-blue-50 text-[#0f3b7d] flex items-center justify-center mb-3">
                <Users className="w-7 h-7" />
              </div>
              <h3 className="text-base font-bold text-slate-800">Chưa có tuyến đi nào được phân bổ</h3>
              <p className="text-xs text-slate-500 max-w-md mt-1 mb-5">
                Các chiến dịch sau khi được phân bổ nhân sự và thời gian bắt đầu - kết thúc sẽ hiển thị tại đây.
              </p>
              <button
                type="button"
                onClick={() => openAllocationModal()}
                className="h-10 px-5 rounded-[5px] bg-[#0f3b7d] hover:bg-[#0c2f64] text-white text-xs font-bold flex items-center gap-2 transition shadow-xs cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                <span>Phân bổ nhân sự ngay</span>
              </button>
            </div>
          ) : filteredAllocatedCampaigns.length === 0 ? (
            <div className="text-center py-12 bg-white rounded-[5px] border border-slate-200/80 p-6 shadow-xs">
              <Search className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-700">Không tìm thấy tuyến đi phù hợp với từ khóa</p>
              <button
                type="button"
                onClick={() => setAllocatedSearch('')}
                className="mt-2 text-xs text-blue-700 font-bold hover:underline"
              >
                Xóa tìm kiếm
              </button>
            </div>
          ) : allocationViewMode === 'grid' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {filteredAllocatedCampaigns.map((camp) => {
                const cId = camp.id || camp._id;
                const members = Array.isArray(camp.team?.members) ? camp.team.members : [];
                return (
                  <div
                    key={cId}
                    className="bg-white rounded-[5px] border border-slate-200/90 hover:border-slate-300 shadow-xs flex flex-col justify-between transition hover:shadow-sm overflow-hidden"
                  >
                    {/* Header Thẻ */}
                    <div className="p-4 border-b border-slate-100 bg-slate-50/50">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <h3 className="text-sm font-bold text-slate-900 truncate" title={camp.name}>
                            {camp.name}
                          </h3>
                          {(camp.trip_code || camp.deployed_trip_id) && (
                            <span className="inline-block mt-1 px-1.5 py-0.2 rounded-[5px] bg-slate-100 text-slate-600 font-mono font-bold text-[10px]">
                              Mã chuyến: {camp.trip_code || camp.deployed_trip_id}
                            </span>
                          )}
                        </div>
                        {camp.status === 'completed' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200 shrink-0">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Hoàn thành</span>
                          </span>
                        ) : (camp.status === 'in_progress' || camp.status === 'deployed') ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] text-[11px] font-bold bg-blue-100 text-blue-800 border border-blue-200 shrink-0">
                            <Navigation className="w-3 h-3" />
                            <span>Đang diễn ra</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                            <UserCheck className="w-3 h-3" />
                            <span>Đã phân bổ</span>
                          </span>
                        )}
                      </div>

                      {/* Banner Thời gian */}
                      <div className="mt-3 p-2 rounded-[5px] bg-blue-50/70 border border-blue-100/80 flex items-center gap-2 text-xs text-[#0f3b7d]">
                        <Calendar className="w-3.5 h-3.5 text-[#0f3b7d] shrink-0" />
                        <span className="font-bold">
                          {formatDateDisplay(camp.start_date) || (camp.created_at ? formatDateDisplay(String(camp.created_at)) : 'Chưa đặt ngày')}
                        </span>
                        <span className="text-slate-400 font-normal">→</span>
                        <span className="font-bold">
                          {formatDateDisplay(camp.end_date) || (camp.created_at ? formatDateDisplay(String(camp.created_at)) : 'Chưa đặt ngày')}
                        </span>
                      </div>
                    </div>

                    {/* Thân thẻ: Thông tin lộ trình & Đoàn công tác */}
                    <div className="p-4 space-y-3 flex-1 text-xs">
                      {/* Thống kê nhanh */}
                      <div className="grid grid-cols-3 gap-2 py-1 border-b border-slate-100">
                        <div className="p-1.5 rounded-[5px] bg-slate-50 text-center">
                          <span className="text-[10px] text-slate-400 font-bold block">Trường</span>
                          <span className="font-black text-slate-800 text-xs">{camp.destinations?.length || 0}</span>
                        </div>
                        <div className="p-1.5 rounded-[5px] bg-slate-50 text-center">
                          <span className="text-[10px] text-slate-400 font-bold block">Cự ly</span>
                          <span className="font-black text-blue-700 text-xs">
                            {camp.estimated_distance_km ? `${camp.estimated_distance_km} km` : '--'}
                          </span>
                        </div>
                        <div className="p-1.5 rounded-[5px] bg-slate-50 text-center">
                          <span className="text-[10px] text-slate-400 font-bold block">Thời gian</span>
                          <span className="font-black text-slate-800 text-xs truncate">
                            {camp.estimated_duration_text || (camp.estimated_duration_minutes ? `${camp.estimated_duration_minutes}p` : '--')}
                          </span>
                        </div>
                      </div>

                      {/* Thông tin đoàn */}
                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-center gap-2 text-slate-700">
                          <Shield className="w-3.5 h-3.5 text-[#0f3b7d] shrink-0" />
                          <span className="text-slate-400 font-medium">Trưởng đoàn:</span>
                          <span className="font-bold truncate">
                            {camp.team?.leader_name || 'Chưa chỉ định'}
                          </span>
                        </div>

                        {members.length > 0 && (
                          <div className="pt-1">
                            <div className="flex items-center gap-1.5 text-slate-400 text-[11px] mb-1">
                              <Users className="w-3 h-3 text-slate-400" />
                              <span>Thành viên ({members.length}):</span>
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {members.map((m: any, idx: number) => (
                                <span
                                  key={idx}
                                  className="px-1.5 py-0.5 rounded-[5px] bg-slate-100 text-slate-700 text-[10px] font-medium"
                                >
                                  {m.name}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}

                        {camp.team?.notes && (
                          <p className="text-[11px] text-slate-500 italic line-clamp-2 pt-1 border-t border-slate-50">
                            "{camp.team.notes}"
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Footer Thẻ: Hành động */}
                    <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleViewAllocatedTrip(camp)}
                          className="text-xs font-bold text-[#0f3b7d] hover:text-[#0c2f64] flex items-center gap-1 py-1 px-2 rounded-[5px] hover:bg-blue-50 transition cursor-pointer"
                          title="Xem lộ trình và bản đồ"
                        >
                          <Route className="w-3.5 h-3.5" />
                          <span>Xem lộ trình</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSurveyModalCampaign(camp)}
                          className="text-xs font-bold text-indigo-700 hover:text-indigo-900 flex items-center gap-1 py-1 px-2 rounded-[5px] hover:bg-indigo-50 transition cursor-pointer"
                          title="Khảo sát tuyển sinh & Mã QR"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>Khảo sát</span>
                        </button>
                        {Boolean(tripReportMap[camp.deployed_trip_id || camp.id]) && (
                          <button
                            type="button"
                            onClick={() => navigate(`/reports/summary/${camp.campaign_id || camp.id}`)}
                            className="text-xs font-bold text-emerald-700 hover:text-emerald-900 flex items-center gap-1 py-1 px-2 rounded-[5px] hover:bg-emerald-50 transition cursor-pointer"
                            title="Xem báo cáo tổng hợp của chiến dịch"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5" />
                            <span>Báo cáo</span>
                          </button>
                        )}
                      </div>

                      {camp.status !== 'completed' && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openAllocationModal(camp)}
                            className="p-1.5 rounded-[5px] text-slate-600 hover:text-blue-700 hover:bg-blue-50 transition cursor-pointer"
                            title="Chỉnh sửa phân bổ"
                          >
                            <Edit className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleUnallocate(camp)}
                            className="p-1.5 rounded-[5px] text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                            title="Hủy phân bổ"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* Hiển thị dạng List cho Phân bổ: Accordion 1 dòng trên mobile, Bảng trên PC */
            <div className="bg-white rounded-[5px] border border-slate-200/80 shadow-xs overflow-hidden">
              <MobileAccordionList
                items={filteredAllocatedCampaigns}
                getKey={(camp: any) => camp.id || camp._id}
                emptyText="Chưa có chuyến phân bổ nào"
                className="border-0 rounded-none"
                renderSummary={(camp: any) => ({
                  title: camp.name,
                  subtitle: `${camp.trip_code || camp.deployed_trip_id || ''} • ${camp.destinations?.length || 0} trường`,
                  badge:
                    camp.status === 'completed' ? (
                      <span className="px-1.5 py-0.5 rounded-[4px] text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                        Hoàn thành
                      </span>
                    ) : camp.status === 'in_progress' || camp.status === 'deployed' ? (
                      <span className="px-1.5 py-0.5 rounded-[4px] text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-200">
                        Đang diễn ra
                      </span>
                    ) : (
                      <span className="px-1.5 py-0.5 rounded-[4px] text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                        Đã phân bổ
                      </span>
                    ),
                })}
                renderDetails={(camp: any) => {
                  const members = Array.isArray(camp.team?.members) ? camp.team.members : [];
                  return (
                    <div className="space-y-2">
                      <div>
                        <span className="text-slate-500">Thời gian:</span>{' '}
                        {formatDateDisplay(camp.start_date) || (camp.created_at ? formatDateDisplay(String(camp.created_at)) : 'Chưa đặt')}
                        {' → '}
                        {formatDateDisplay(camp.end_date) || (camp.created_at ? formatDateDisplay(String(camp.created_at)) : 'Chưa đặt')}
                      </div>
                      <div>
                        <span className="text-slate-500">Trưởng đoàn:</span>{' '}
                        <strong>{camp.team?.leader_name || 'Chưa chỉ định'}</strong>
                        {members.length > 0 && ` (${members.map((m: any) => m.name).join(', ')})`}
                      </div>
                      {camp.estimated_distance_km && (
                        <div>
                          <span className="text-slate-500">Cự ly:</span> {camp.estimated_distance_km} km
                          {camp.estimated_duration_text ? ` (~${camp.estimated_duration_text})` : ''}
                        </div>
                      )}
                      <div className="space-y-1.5 pt-1">
                        <div className={`grid gap-1.5 ${tripReportMap[camp.deployed_trip_id || camp.id] ? 'grid-cols-3' : 'grid-cols-2'}`}>
                          <button
                            type="button"
                            onClick={() => handleViewAllocatedTrip(camp)}
                            className="py-1.5 px-2 rounded-[5px] bg-blue-50 text-[#0f3b7d] text-[11px] font-bold text-center cursor-pointer"
                          >
                            Lộ trình
                          </button>
                          <button
                            type="button"
                            onClick={() => setSurveyModalCampaign(camp)}
                            className="py-1.5 px-2 rounded-[5px] bg-indigo-50 text-indigo-700 text-[11px] font-bold text-center cursor-pointer"
                          >
                            Khảo sát
                          </button>
                          {Boolean(tripReportMap[camp.deployed_trip_id || camp.id]) && (
                            <button
                              type="button"
                              onClick={() => navigate(`/reports/summary/${camp.campaign_id || camp.id}`)}
                              className="py-1.5 px-2 rounded-[5px] bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold text-center cursor-pointer"
                            >
                              Báo cáo
                            </button>
                          )}
                        </div>
                        {camp.status !== 'completed' && (
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => openAllocationModal(camp)}
                              className="py-1.5 px-2 rounded-[5px] bg-slate-100 text-slate-700 text-[11px] font-bold text-center cursor-pointer"
                            >
                              Sửa phân bổ
                            </button>
                            <button
                              type="button"
                              onClick={() => handleUnallocate(camp)}
                              className="py-1.5 px-2 rounded-[5px] bg-red-50 text-red-600 border border-red-200 text-[11px] font-bold text-center cursor-pointer"
                            >
                              Hủy phân bổ
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                }}
              />
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-600">
                  <thead className="bg-slate-50 border-b border-slate-200/80 text-slate-500 font-bold uppercase text-[11px] tracking-wider">
                    <tr>
                      <th className="py-3.5 px-5">Chiến dịch / Mã chuyến</th>
                      <th className="py-3.5 px-4">Thời gian</th>
                      <th className="py-3.5 px-4">Lộ trình & Cự ly</th>
                      <th className="py-3.5 px-4">Đoàn công tác</th>
                      <th className="py-3.5 px-5 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredAllocatedCampaigns.map((camp) => {
                      const cId = camp.id || camp._id;
                      const members = Array.isArray(camp.team?.members) ? camp.team.members : [];
                      return (
                        <tr key={cId} className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-3.5 px-5">
                            <div className="font-bold text-slate-900 text-sm">{camp.name}</div>
                            <div className="flex items-center gap-1.5 flex-wrap mt-1">
                              {(camp.trip_code || camp.deployed_trip_id) && (
                                <span className="inline-block px-1.5 py-0.5 rounded-[5px] bg-slate-100 text-slate-600 font-mono font-bold text-[10px]">
                                  Mã: {camp.trip_code || camp.deployed_trip_id}
                                </span>
                              )}
                              {camp.status === 'completed' ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[5px] text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>Hoàn thành</span>
                                </span>
                              ) : (camp.status === 'in_progress' || camp.status === 'deployed') ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[5px] text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-200">
                                  <Navigation className="w-3 h-3" />
                                  <span>Đang diễn ra</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[5px] text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                  <UserCheck className="w-3 h-3" />
                                  <span>Đã phân bổ</span>
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="flex items-center gap-1.5 text-xs text-[#0f3b7d] font-bold">
                              <Calendar className="w-3.5 h-3.5 shrink-0" />
                              <span>{formatDateDisplay(camp.start_date) || (camp.created_at ? formatDateDisplay(String(camp.created_at)) : 'Chưa đặt')}</span>
                              <span className="text-slate-400 font-normal">→</span>
                              <span>{formatDateDisplay(camp.end_date) || (camp.created_at ? formatDateDisplay(String(camp.created_at)) : 'Chưa đặt')}</span>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="space-y-0.5">
                              <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                                <Building2 className="w-3.5 h-3.5 text-slate-400" />
                                <span>{camp.destinations?.length || 0} trường</span>
                              </div>
                              <div className="text-slate-500 text-[11px] flex items-center gap-2">
                                <span className="font-bold text-blue-700">
                                  {camp.estimated_distance_km ? `${camp.estimated_distance_km} km` : '--'}
                                </span>
                                {camp.estimated_duration_text && (
                                  <span className="text-slate-400">
                                    (~{camp.estimated_duration_text})
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="space-y-1">
                              <div className="flex items-center gap-1.5 text-slate-800 font-bold">
                                <Shield className="w-3.5 h-3.5 text-[#0f3b7d] shrink-0" />
                                <span className="truncate max-w-[150px]">{camp.team?.leader_name || 'Chưa chỉ định'}</span>
                              </div>
                              {members.length > 0 && (
                                <div className="text-[11px] text-slate-500 flex items-center gap-1">
                                  <Users className="w-3 h-3 text-slate-400 shrink-0" />
                                  <span className="truncate max-w-[200px]">
                                    {members.map((m: any) => m.name).join(', ')}
                                  </span>
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 px-5 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleViewAllocatedTrip(camp)}
                                className="py-1.5 px-2.5 rounded-[5px] bg-blue-50 hover:bg-blue-100 text-[#0f3b7d] text-xs font-bold flex items-center gap-1 transition cursor-pointer"
                                title="Xem lộ trình và bản đồ"
                              >
                                <Route className="w-3.5 h-3.5" />
                                <span>Xem lộ trình</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setSurveyModalCampaign(camp)}
                                className="py-1.5 px-2.5 rounded-[5px] bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold flex items-center gap-1 transition cursor-pointer"
                                title="Khảo sát tuyển sinh & Mã QR"
                              >
                                <QrCode className="w-3.5 h-3.5" />
                                <span>Khảo sát</span>
                              </button>
                              {Boolean(tripReportMap[camp.deployed_trip_id || camp.id]) && (
                                <button
                                  type="button"
                                  onClick={() => navigate(`/reports/summary/${camp.campaign_id || camp.id}`)}
                                  className="py-1.5 px-2.5 rounded-[5px] bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold flex items-center gap-1 transition cursor-pointer"
                                  title="Xem báo cáo tổng hợp của chiến dịch"
                                >
                                  <FileSpreadsheet className="w-3.5 h-3.5" />
                                  <span>Báo cáo</span>
                                </button>
                              )}
                              {camp.status !== 'completed' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openAllocationModal(camp)}
                                    className="p-1.5 rounded-[5px] text-slate-600 hover:text-blue-700 hover:bg-blue-50 transition cursor-pointer"
                                    title="Chỉnh sửa phân bổ"
                                  >
                                    <Edit className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleUnallocate(camp)}
                                    className="p-1.5 rounded-[5px] text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                                    title="Hủy phân bổ"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}


      {/* ========================================================================= */}
      {/* MODAL XEM CHI TIẾT CHIẾN DỊCH & LỘ TRÌNH BẢN ĐỒ (CAMPAIGN DETAIL & ROUTE MAP) */}
      {/* ========================================================================= */}
      {selectedCampaignForView && (
        <Portal>
          <div className="fixed inset-0 z-[9999] flex items-start sm:items-center justify-center p-2 sm:p-4 bg-slate-900/75 backdrop-blur-sm">
            <div className="bg-white rounded-lg max-w-6xl w-full max-h-[96dvh] sm:max-h-[92dvh] flex flex-col shadow-2xl border border-slate-200 animate-slide-up overflow-hidden">
            {/* Header Modal */}
            <div className="px-3.5 sm:px-6 py-3 sm:py-3.5 border-b border-slate-100 flex items-center justify-between gap-2.5 bg-slate-50/80 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-blue-100 text-[#0f3b7d] flex items-center justify-center font-bold shrink-0">
                  <Compass className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm sm:text-base font-bold text-slate-900 leading-tight truncate">
                      {selectedCampaignForView.name}
                    </h3>
                    {selectedCampaignForView.status === 'deployed' && (
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 shrink-0">
                        Đã triển khai
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => openEditCampaign(selectedCampaignForView)}
                  className="py-1.5 px-2.5 sm:px-3 rounded-lg bg-[#0f3b7d] hover:bg-[#0c2f64] text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-2xs whitespace-nowrap"
                >
                  <Edit className="w-3.5 h-3.5" />
                  <span className="hidden xs:inline sm:inline">Sửa</span>
                  <span className="hidden sm:inline">lộ trình</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCampaignForView(null);
                    setActiveSchoolInView(null);
                  }}
                  className="p-1.5 sm:p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition cursor-pointer"
                  title="Đóng"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Body: 2 Cột */}
            <div className="flex-1 overflow-y-auto lg:overflow-hidden p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
              {/* CỘT TRÁI: THÔNG TIN CHIẾN DỊCH, THỐNG KÊ & THỨ TỰ GHÉ THĂM */}
              <div className="lg:col-span-5 flex flex-col space-y-3.5 overflow-visible lg:overflow-y-auto lg:pr-1">
                {/* Thẻ chỉ số tổng quan (Khoảng cách, Thời gian, Số trường) */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-[5px] bg-slate-50 border border-slate-200/80 p-2.5 sm:p-3 shadow-2xs flex flex-col justify-between">
                    <span className="text-[10px] uppercase font-bold text-slate-400 whitespace-nowrap">Khoảng cách</span>
                    <p className="text-sm sm:text-base font-black text-slate-900 mt-1 whitespace-nowrap">
                      {selectedCampaignForView.estimated_distance_km ? `${selectedCampaignForView.estimated_distance_km} km` : '--'}
                    </p>
                  </div>
                  <div className="rounded-[5px] bg-slate-50 border border-slate-200/80 p-2.5 sm:p-3 shadow-2xs flex flex-col justify-between">
                    <span className="text-[10px] uppercase font-bold text-slate-400 whitespace-nowrap">Thời gian</span>
                    <p className="text-sm sm:text-base font-black text-blue-700 mt-1 whitespace-nowrap">
                      {selectedCampaignForView.estimated_duration_text || (selectedCampaignForView.estimated_duration_minutes ? `${selectedCampaignForView.estimated_duration_minutes}p` : '--')}
                    </p>
                  </div>
                  <div className="rounded-[5px] bg-slate-50 border border-slate-200/80 p-2.5 sm:p-3 shadow-2xs flex flex-col justify-between">
                    <span className="text-[10px] uppercase font-bold text-slate-400 whitespace-nowrap">Số trường</span>
                    <p className="text-sm sm:text-base font-black text-[#0f3b7d] mt-1 whitespace-nowrap">
                      {selectedCampaignForView.destinations?.length || 0} trường
                    </p>
                  </div>
                </div>

                {/* Ghi chú chiến dịch */}
                {(selectedCampaignForView.notes || selectedCampaignForView.description) && (
                  <div className="p-3 rounded-[5px] bg-slate-50/70 border border-slate-200/80 text-xs">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block mb-1">Mục tiêu & Ghi chú</span>
                    <p className="text-slate-600 leading-relaxed whitespace-pre-line">
                      {selectedCampaignForView.notes || selectedCampaignForView.description}
                    </p>
                  </div>
                )}

                {/* Điểm xuất phát nếu có */}
                {selectedCampaignForView.start_point && (
                  <div
                    onClick={() => setActiveSchoolInView({
                      ...selectedCampaignForView.start_point,
                      isStart: true,
                    })}
                    className="p-2.5 sm:p-3 rounded-[5px] border border-blue-200 bg-blue-50/50 hover:bg-blue-50 cursor-pointer transition flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-6 h-6 rounded-full bg-[#0f3b7d] text-white flex items-center justify-center font-bold text-[11px] shrink-0">
                        S
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1 min-w-0">
                          <span className="text-[10px] font-bold text-[#0f3b7d] uppercase shrink-0">Xuất phát:</span>
                          <strong className="text-slate-900 font-bold truncate">
                            {selectedCampaignForView.start_point.name || 'Điểm xuất phát'}
                          </strong>
                        </div>
                        <p className="text-[11px] text-slate-500 truncate">
                          {selectedCampaignForView.start_point.address ||
                            (selectedCampaignForView.start_point.lat && selectedCampaignForView.start_point.lng
                              ? `${Number(selectedCampaignForView.start_point.lat).toFixed(4)}, ${Number(selectedCampaignForView.start_point.lng).toFixed(4)}`
                              : '')}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 pl-8 sm:pl-0">
                      <span className="text-[10px] font-bold bg-blue-100 text-[#0f3b7d] px-2 py-0.5 rounded-full flex items-center gap-1 whitespace-nowrap">
                        <Clock className="w-3 h-3 shrink-0" />
                        {selectedCampaignForView.start_point?.departure_time || selectedCampaignForView.start_point?.start_departure_time || selectedCampaignForView.destinations?.[0]?.start_departure_time || '07:30'}
                      </span>
                      <span className="text-[10px] font-semibold text-blue-700 bg-white px-2 py-0.5 rounded-full border border-blue-200 whitespace-nowrap">
                        Xem vị trí
                      </span>
                    </div>
                  </div>
                )}

                {/* Danh sách các trường theo thứ tự lộ trình */}
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="flex items-center justify-between mb-2">
                    <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5 text-[#0f3b7d] shrink-0" />
                      <span>Lộ trình ghé thăm</span>
                    </h4>
                  </div>

                  <div className="space-y-2 overflow-y-auto max-h-[320px] pr-1 flex-1">
                    {(!selectedCampaignForView.destinations || selectedCampaignForView.destinations.length === 0) ? (
                      <div className="p-6 text-center border border-dashed border-slate-200 rounded-[5px] text-xs text-slate-400">
                        Chiến dịch này chưa có trường mục tiêu nào.
                      </div>
                    ) : (() => {
                      const viewSchedule = computeFallbackSchedule(
                        selectedCampaignForView.destinations,
                        selectedCampaignForView.start_point
                      );
                      return selectedCampaignForView.destinations.map((dest: any, idx: number) => {
                        const isFocused = activeSchoolInView && (
                          (dest.school_id && activeSchoolInView.school_id === dest.school_id) ||
                          (dest.id && activeSchoolInView.id === dest.id) ||
                          (activeSchoolInView.lat === dest.lat && activeSchoolInView.lng === dest.lng)
                        );
                        const sched = viewSchedule[idx] || {};

                        return (
                          <div
                            key={dest.school_id || dest.id || idx}
                            onClick={() => setActiveSchoolInView(dest)}
                            className={`p-3 rounded-[5px] border transition cursor-pointer flex items-center justify-between gap-2.5 ${
                              isFocused
                                ? 'border-[#0f3b7d] bg-blue-50/80 shadow-2xs ring-2 ring-[#0f3b7d]/20'
                                : 'border-slate-200/90 bg-white hover:border-slate-300 hover:bg-slate-50/70'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                                isFocused ? 'bg-blue-600 text-white' : 'bg-emerald-100 text-emerald-800'
                              }`}>
                                {idx + 1}
                              </span>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <p className="font-bold text-slate-900 text-xs truncate">
                                    {dest.name}
                                  </p>
                                  {(() => {
                                    const arrTime = dest.preferred_visit_time || dest.preferred_time || dest.estimated_arrival_time || sched.arrTime;
                                    const stayMins = dest.visit_duration_minutes !== undefined ? Number(dest.visit_duration_minutes) : 0;
                                    const depTime = stayMins === 0 ? '' : (dest.departure_time || sched.depTime || (arrTime ? calculateDepartureTime(arrTime, stayMins) : ''));
                                    const isFixed = Boolean(dest.preferred_visit_time || dest.preferred_time);
                                    if (arrTime) {
                                      return (
                                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-[5px] shrink-0 flex items-center gap-1 border ${
                                          isFixed
                                            ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                        }`}>
                                          <Clock className={`w-3 h-3 ${isFixed ? 'text-indigo-600' : 'text-emerald-600'}`} />
                                          {stayMins === 0 ? `Dự kiến đến ${arrTime}` : `Đến ${arrTime}${depTime ? ` · Rời ${depTime}` : ''} (${stayMins}p)`}
                                        </span>
                                      );
                                    }
                                    return null;
                                  })()}
                                  {dest.priority ? (
                                    <span className="text-[10px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-[5px] shrink-0">
                                      Ưu tiên {dest.priority}
                                    </span>
                                  ) : null}
                                  {dest.code && (
                                    <span className="text-[10px] font-mono font-bold bg-slate-100 text-slate-600 px-1.5 py-0.2 rounded-[5px] shrink-0">
                                      {dest.code}
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-slate-500 truncate mt-0.5">
                                  {dest.address || 'Chưa có địa chỉ'}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {(dest.distance_text || dest.duration_text) && (
                                <div className="text-right">
                                  <span className="text-[11px] font-bold text-blue-700 block">{dest.distance_text}</span>
                                  <span className="text-[10px] text-slate-400 block">~ {dest.duration_text}</span>
                                </div>
                              )}

                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                </div>
              </div>

              {/* CỘT PHẢI: BẢN ĐỒ LỘ TRÌNH CHIẾN DỊCH */}
              <div className="lg:col-span-7 flex flex-col lg:h-full rounded-[5px] border border-slate-200 bg-white p-3 shadow-xs lg:min-h-[460px]">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5 px-1 pt-0.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Compass className="w-4 h-4 text-[#0f3b7d] shrink-0" />
                    <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      Bản đồ lộ trình
                    </span>
                  </div>
                  <span className="text-[10px] text-blue-700 font-semibold bg-blue-50 px-2 py-0.5 rounded-full border border-blue-100 whitespace-nowrap">
                    Chạm điểm để xem
                  </span>
                </div>

                <div className="h-[260px] sm:h-[340px] lg:h-auto lg:flex-1 w-full rounded-[5px] overflow-hidden border border-slate-100">
                  <CampaignRouteMap
                    startPoint={selectedCampaignForView.start_point}
                    destinations={selectedCampaignForView.destinations || []}
                    routeGeometry={selectedCampaignForView.route_geometry}
                    activeSchool={activeSchoolInView}
                    onSelectSchool={(school) => setActiveSchoolInView(school)}
                  />
                </div>
              </div>
            </div>

            {/* Footer Modal */}
            <div className="px-4 sm:px-6 py-3 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
              <span className="text-xs text-slate-500">
                Tổng <strong>{selectedCampaignForView.destinations?.length || 0}</strong> điểm trường
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedCampaignForView(null);
                  setActiveSchoolInView(null);
                }}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold text-xs rounded-lg transition"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
        </Portal>
      )}



      {isModalOpen && (
        <Portal>
          <div className={`fixed inset-0 z-[9999] flex items-center justify-center ${isMobileKeyboardOpen ? 'p-1.5' : 'p-2.5 sm:p-4'} bg-slate-900/50 backdrop-blur-xs`}>
            <div className={`bg-white rounded-lg max-w-5xl w-full ${
              isMobileKeyboardOpen
                ? 'h-[96dvh]'
                : wizardStep === 2
                ? 'h-[82dvh]'
                : 'max-h-[88dvh]'
            } sm:h-auto sm:max-h-[92dvh] flex flex-col shadow-2xl border border-slate-200 animate-slide-up overflow-hidden`}>
            {/* Header: Cố định */}
            <div className="px-3.5 py-2.5 sm:px-6 sm:py-4 border-b border-slate-100 flex items-center justify-between bg-white shrink-0">
              <div className="min-w-0">
                <h3 className="text-base sm:text-lg font-black text-slate-900 truncate">
                  {editingCampaignId ? `Chỉnh sửa chiến dịch - ${stepTitles[wizardStep - 1]}` : stepTitles[wizardStep - 1]}
                  <span className="sm:hidden ml-1.5 text-xs font-semibold text-slate-400">({wizardStep}/4)</span>
                </h3>
                <p className="hidden sm:block text-xs text-slate-500 mt-0.5">
                  Bước {wizardStep}/4 - {editingCampaignId ? 'Cập nhật thông tin chiến dịch tuyển sinh' : 'Thiết lập thông tin chiến dịch tuyển sinh'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsModalOpen(false);
                  resetWizard();
                }}
                className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg hover:bg-slate-100 text-xs sm:text-sm font-semibold transition cursor-pointer shrink-0"
              >
                ✕ Đóng
              </button>
            </div>

            {/* Stepper: Căn giữa, ẩn khi bàn phím mobile mở để nhường chỗ cho danh sách kết quả */}
            <div className={`px-3 sm:px-6 py-2 sm:py-3 border-b border-slate-100 bg-slate-50/80 shrink-0 ${isMobileKeyboardOpen ? 'hidden sm:block' : ''}`}>
              <div className="max-w-xl mx-auto flex items-center justify-between">
                {[
                  { step: 1, title: 'Thông tin', shortTitle: 'Thông tin' },
                  { step: 2, title: 'Chọn trường', shortTitle: 'Trường' },
                  { step: 3, title: 'Điểm xuất phát', shortTitle: 'Xuất phát' },
                  { step: 4, title: 'Xem lộ trình', shortTitle: 'Lộ trình' },
                ].map((item, idx) => {
                  const isCurrent = wizardStep === item.step;
                  const isCompleted = wizardStep > item.step;
                  return (
                    <div key={item.step} className="flex items-center flex-1 last:flex-none">
                      <button
                        type="button"
                        onClick={() => {
                          if (item.step === 1) setWizardStep(1);
                          else if (item.step === 2 && campaignName.trim()) setWizardStep(2);
                          else if (item.step === 3 && campaignName.trim() && selectedDestinations.length > 0) setWizardStep(3);
                          else if (item.step === 4 && campaignName.trim() && selectedDestinations.length > 0 && startPoint) {
                            if (routePreview) setWizardStep(4);
                            else handlePreviewRoute();
                          }
                        }}
                        className="flex flex-col items-center cursor-pointer hover:opacity-85 transition bg-transparent border-0 focus:outline-none"
                      >
                        <div
                          className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-all duration-200 ${
                            isCompleted
                              ? 'bg-emerald-600 text-white shadow-xs'
                              : isCurrent
                              ? 'bg-[#0f3b7d] text-white ring-4 ring-blue-100 shadow-xs'
                              : 'bg-white text-slate-400 border border-slate-200'
                          }`}
                        >
                          {isCompleted ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : item.step}
                        </div>
                        <span
                          className={`text-[10px] sm:text-[11px] font-semibold mt-1 whitespace-nowrap ${
                            isCurrent
                              ? 'text-[#0f3b7d]'
                              : isCompleted
                              ? 'text-slate-700'
                              : 'text-slate-400'
                          }`}
                        >
                          <span className="sm:hidden">{item.shortTitle}</span>
                          <span className="hidden sm:inline">{item.title}</span>
                        </span>
                      </button>
                      {idx < 3 && (
                        <div
                          className={`h-0.5 flex-1 mx-1.5 sm:mx-3 -mt-3.5 transition-colors duration-200 ${
                            wizardStep > item.step ? 'bg-emerald-500' : 'bg-slate-200'
                          }`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Body: Cuộn mượt bên trong modal, không bao giờ tràn màn hình */}
            <div
              className="flex-1 overflow-y-auto p-3 sm:p-6 space-y-3 sm:space-y-4"
              onFocusCapture={(e) => {
                const el = e.target as HTMLElement | null;
                if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
                  setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 250);
                }
              }}
            >
              {wizardStep === 1 && (
                <div className="space-y-4 sm:min-h-[340px] flex flex-col sm:justify-center">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 uppercase mb-1.5">
                      Tên chiến dịch *
                    </label>
                    <input
                      type="text"
                      value={campaignName}
                      onChange={(e) => setCampaignName(e.target.value)}
                      placeholder="Nhập tên chiến dịch..."
                      className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-[5px] focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 uppercase mb-1.5">
                      Ghi chú / mục tiêu
                    </label>
                    <textarea
                      rows={5}
                      value={campaignNotes}
                      onChange={(e) => setCampaignNotes(e.target.value)}
                      placeholder="Mô tả đợt tuyển sinh, mục tiêu, lĩnh vực quan tâm..."
                      className="w-full p-3 text-sm bg-slate-50 border border-slate-300 rounded-[5px] focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none resize-none"
                    />
                  </div>
                </div>
              )}

              {wizardStep === 2 && (
                <div className="h-full lg:h-auto flex flex-col lg:block space-y-2.5 sm:space-y-3 min-h-0">
                  <div className="flex items-center justify-between gap-2 shrink-0">
                    <p className="text-xs text-slate-500">
                      Đã chọn: <strong className="text-blue-700 whitespace-nowrap">{selectedDestinations.length} trường</strong>
                    </p>
                    {selectedDestinations.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDestinations([]);
                          setMobileStep2Tab('pick');
                        }}
                        className="text-xs text-red-600 hover:underline cursor-pointer font-semibold whitespace-nowrap shrink-0"
                      >
                        Bỏ chọn tất cả
                      </button>
                    )}
                  </div>

                  {selectedDestinations.length > 0 && (
                    <div className="lg:hidden grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-[6px] border border-slate-200/80 shrink-0">
                      <button
                        type="button"
                        onClick={() => setMobileStep2Tab('pick')}
                        className={`py-2 px-2 rounded-[5px] text-xs font-bold transition cursor-pointer whitespace-nowrap ${
                          mobileStep2Tab === 'pick'
                            ? 'bg-white text-[#0f3b7d] shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Chọn trường
                      </button>
                      <button
                        type="button"
                        onClick={() => setMobileStep2Tab('selected')}
                        className={`py-2 px-2 rounded-[5px] text-xs font-bold transition cursor-pointer whitespace-nowrap ${
                          mobileStep2Tab === 'selected'
                            ? 'bg-white text-[#0f3b7d] shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Đã chọn &amp; Giờ ({selectedDestinations.length})
                      </button>
                    </div>
                  )}

                  <div className={selectedDestinations.length > 0 ? 'flex-1 min-h-0 lg:flex-none grid grid-cols-1 lg:grid-cols-12 gap-4 lg:items-start' : 'flex-1 min-h-0 lg:flex-none flex flex-col lg:block space-y-2.5 lg:space-y-3'}>
                    {/* Cột trái (hoặc toàn màn hình khi chưa chọn): Danh sách trường */}
                    <div className={selectedDestinations.length > 0 ? `h-full lg:h-auto flex flex-col lg:block lg:col-span-5 space-y-2.5 min-h-0 ${mobileStep2Tab === 'pick' ? 'flex' : 'hidden lg:block'}` : 'h-full lg:h-auto flex flex-col lg:block space-y-2.5 min-h-0'}>
                      <div className="relative shrink-0">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                        <input
                          type="text"
                          value={schoolSearch}
                          onChange={(e) => setSchoolSearch(e.target.value)}
                          placeholder="Tìm trường theo tên, mã hoặc địa chỉ..."
                          className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-[5px] focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none"
                        />
                      </div>

                      <div className="flex-1 min-h-0 lg:flex-none lg:h-[380px] overflow-y-auto space-y-2 pr-1 border border-slate-100 rounded-[5px] p-1.5 bg-slate-50/30">
                        {filteredSchools.length === 0 ? (
                          <div className="h-full flex flex-col items-center justify-center rounded-[5px] border border-dashed border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
                            <Building2 className="w-8 h-8 text-slate-300 mb-2" />
                            <p className="font-semibold text-slate-700">Không tìm thấy trường nào phù hợp</p>
                            <p className="text-xs text-slate-400 mt-1">Thử tìm kiếm với từ khóa khác</p>
                          </div>
                        ) : (
                          filteredSchools.map((school) => {
                            const isSelected = selectedDestinations.some((item) => item.school_id === school.id);
                            return (
                              <div
                                key={school.id}
                                onClick={() => toggleDestination(school)}
                                className={`cursor-pointer rounded-[5px] border p-2.5 transition ${
                                  isSelected
                                    ? 'border-[#0f3b7d] bg-blue-50/70 shadow-2xs'
                                    : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/80'
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <div
                                    className={`w-4 h-4 rounded-[4px] border flex items-center justify-center shrink-0 transition ${
                                      isSelected
                                        ? 'bg-[#0f3b7d] border-[#0f3b7d] text-white'
                                        : 'border-slate-300 bg-white'
                                    }`}
                                  >
                                    {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5">
                                      <p className="font-semibold text-slate-900 text-xs sm:text-sm truncate">{school.name}</p>
                                      {school.code && (
                                        <span className="text-[10px] font-bold bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded-[4px] shrink-0">
                                          {school.code}
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1 truncate">
                                      <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                                      <span className="truncate">{school.address || 'Chưa có địa chỉ'}</span>
                                    </p>
                                  </div>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>

                    {/* Cột phải: Danh sách trường đã chọn để nhập giờ ghé thăm */}
                    {selectedDestinations.length > 0 && (
                      <div className={`h-full lg:h-auto flex-col lg:block lg:col-span-7 space-y-2 min-h-0 ${mobileStep2Tab === 'selected' ? 'flex' : 'hidden lg:block'}`}>
                        <div className="hidden lg:flex items-center justify-between px-1 py-1.5 border-b border-slate-100">
                          <span className="text-xs font-bold text-[#0f3b7d] flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5" />
                            <span>Thời gian ghé thăm ({selectedDestinations.length})</span>
                          </span>
                          <span className="text-[11px] text-slate-400">Để trống giờ = tự động tối ưu</span>
                        </div>
                        <p className="lg:hidden text-[11px] text-slate-400 px-1 shrink-0">
                          Để trống giờ = tự động tối ưu
                        </p>

                        <div className="flex-1 min-h-0 lg:flex-none lg:h-[380px] overflow-y-auto space-y-2 pr-1 border border-blue-100 rounded-[5px] p-2 bg-blue-50/20">
                          {selectedDestinations.map((destItem, idx) => {
                            const vTime = destItem.preferred_visit_time || '';
                            const vDur = destItem.visit_duration_minutes !== undefined ? Number(destItem.visit_duration_minutes) : 0;
                            const isFlexible = vDur === 0;
                            const isExpanded = expandedDestId === destItem.school_id;
                            const hasCustomTime = Boolean(vTime || vDur > 0);
                            return (
                              <div
                                key={destItem.school_id}
                                className={`rounded-[6px] border bg-white transition shadow-2xs ${
                                  isExpanded ? 'border-[#0f3b7d]/50 p-3 space-y-2.5' : 'border-blue-200/80 p-2.5 hover:border-blue-300'
                                }`}
                              >
                                <div
                                  onClick={() => setExpandedDestId((prev) => (prev === destItem.school_id ? null : destItem.school_id))}
                                  className="flex items-center justify-between gap-2 cursor-pointer select-none"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span className="w-5 h-5 rounded-full bg-[#0f3b7d] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                                      {idx + 1}
                                    </span>
                                    <div className="min-w-0">
                                      <p className="font-bold text-slate-900 text-xs sm:text-sm truncate">{destItem.name}</p>
                                      <p className="text-[11px] text-slate-500 flex items-center gap-1 truncate mt-0.5">
                                        <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                                        <span className="truncate">{destItem.address || 'Chưa có địa chỉ'}</span>
                                      </p>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <span
                                      className={`px-2 py-0.5 rounded text-[10px] font-bold border whitespace-nowrap ${
                                        hasCustomTime
                                          ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                          : 'bg-slate-50 text-slate-500 border-slate-200'
                                      }`}
                                    >
                                      {vTime ? `${vTime}${vDur > 0 ? ` · ${vDur}p` : ''}` : vDur > 0 ? `${vDur}p` : 'Chỉnh giờ'}
                                    </span>
                                    <ChevronDown
                                      className={`w-4 h-4 text-slate-400 transition-transform ${isExpanded ? 'rotate-180 text-[#0f3b7d]' : ''}`}
                                    />
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedDestinations((prev) =>
                                          prev.filter((item) => item.school_id !== destItem.school_id)
                                        );
                                      }}
                                      className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded cursor-pointer shrink-0"
                                      title="Bỏ chọn trường này"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>

                                {isExpanded && (
                                  <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[11px] text-slate-500 font-medium">Giờ đến:</span>
                                      <TimePicker
                                        value={vTime}
                                        onChange={(val) => updateDestinationVisitTime(destItem.school_id, val, vDur)}
                                        placeholder="Tự động"
                                        className="w-[100px]"
                                        inputClassName="py-1 bg-white border-slate-300 shadow-2xs"
                                      />
                                    </div>

                                    {(() => {
                                      const curHours = Math.floor(vDur / 60);
                                      const curMins = vDur % 60;
                                      const hoursDisplay =
                                        destItem?.duration_hours_str !== undefined
                                          ? destItem.duration_hours_str
                                          : String(curHours);
                                      const minsDisplay =
                                        destItem?.duration_mins_str !== undefined
                                          ? destItem.duration_mins_str
                                          : String(curMins);
                                      return (
                                        <div className="flex flex-wrap items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-[5px] px-2.5 py-1">
                                          <span className="text-[11px] text-slate-500 font-medium">Ở lại:</span>
                                          <div className="flex items-center gap-1">
                                            <input
                                              type="text"
                                              inputMode="numeric"
                                              aria-label="Số giờ ở lại"
                                              value={hoursDisplay}
                                              onChange={(e) => {
                                                const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 2);
                                                const h = digits === '' ? 0 : Math.min(24, parseInt(digits, 10));
                                                const m = minsDisplay === '' ? 0 : Math.min(59, parseInt(minsDisplay, 10) || 0);
                                                const totalMins = h * 60 + m;
                                                updateDestinationVisitTime(
                                                  destItem.school_id,
                                                  vTime,
                                                  totalMins,
                                                  Number((totalMins / 60).toFixed(2)),
                                                  { duration_hours_str: digits }
                                                );
                                              }}
                                              onBlur={() => {
                                                const h = hoursDisplay === '' ? 0 : Math.min(24, parseInt(hoursDisplay, 10) || 0);
                                                const m = minsDisplay === '' ? 0 : Math.min(59, parseInt(minsDisplay, 10) || 0);
                                                const totalMins = h * 60 + m;
                                                updateDestinationVisitTime(
                                                  destItem.school_id,
                                                  vTime,
                                                  totalMins,
                                                  Number((totalMins / 60).toFixed(2)),
                                                  { duration_hours_str: undefined, duration_mins_str: undefined }
                                                );
                                              }}
                                              className="w-11 sm:w-12 text-xs font-bold text-slate-800 bg-white border border-slate-200 focus:border-[#0f3b7d] rounded px-1.5 py-1 outline-none text-center transition"
                                              placeholder="0"
                                            />
                                            <span className="text-[11px] text-slate-700 font-bold">giờ</span>
                                            <input
                                              type="text"
                                              inputMode="numeric"
                                              aria-label="Số phút ở lại"
                                              value={minsDisplay}
                                              onChange={(e) => {
                                                const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 2);
                                                const clampedDigits =
                                                  digits !== '' && parseInt(digits, 10) > 59 ? '59' : digits;
                                                const m = clampedDigits === '' ? 0 : parseInt(clampedDigits, 10);
                                                const h = hoursDisplay === '' ? 0 : Math.min(24, parseInt(hoursDisplay, 10) || 0);
                                                const totalMins = h * 60 + m;
                                                updateDestinationVisitTime(
                                                  destItem.school_id,
                                                  vTime,
                                                  totalMins,
                                                  Number((totalMins / 60).toFixed(2)),
                                                  { duration_mins_str: clampedDigits }
                                                );
                                              }}
                                              onBlur={() => {
                                                const h = hoursDisplay === '' ? 0 : Math.min(24, parseInt(hoursDisplay, 10) || 0);
                                                const m = minsDisplay === '' ? 0 : Math.min(59, parseInt(minsDisplay, 10) || 0);
                                                const totalMins = h * 60 + m;
                                                updateDestinationVisitTime(
                                                  destItem.school_id,
                                                  vTime,
                                                  totalMins,
                                                  Number((totalMins / 60).toFixed(2)),
                                                  { duration_hours_str: undefined, duration_mins_str: undefined }
                                                );
                                              }}
                                              className="w-11 sm:w-12 text-xs font-bold text-slate-800 bg-white border border-slate-200 focus:border-[#0f3b7d] rounded px-1.5 py-1 outline-none text-center transition"
                                              placeholder="0"
                                            />
                                            <span className="text-[11px] text-slate-700 font-bold">phút</span>
                                          </div>
                                          {isFlexible && (
                                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 border border-amber-200 text-amber-800 whitespace-nowrap">
                                              Linh hoạt
                                            </span>
                                          )}
                                        </div>
                                      );
                                    })()}

                                    {vTime && !isFlexible && (
                                      <span className="inline-flex items-center gap-1 px-2 py-1 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-[5px] text-[11px] font-semibold">
                                        <span>Rời:</span>
                                        <span className="font-bold">~{calculateDepartureTime(vTime, vDur)}</span>
                                      </span>
                                    )}
                                  </div>

                                  {vTime && (
                                    <button
                                      type="button"
                                      onClick={() => updateDestinationVisitTime(destItem.school_id, '', vDur)}
                                      className="text-[11px] text-red-600 hover:text-red-700 hover:bg-red-50 px-2 py-1 rounded-[5px] transition flex items-center gap-1 font-semibold cursor-pointer"
                                      title="Xóa giờ hẹn (trở về Tự động tối ưu)"
                                    >
                                      <X className="w-3 h-3" />
                                      Xóa giờ
                                    </button>
                                  )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {wizardStep === 3 && (
                <div className="space-y-3">
                  <p className="hidden sm:block text-xs text-slate-500">
                    Chọn 1 trong 3 phương thức để thiết lập điểm xuất phát cho lộ trình:
                  </p>

                  {/* Cài đặt Giờ xuất phát & Nghỉ trưa */}
                  <div className="flex flex-wrap items-center gap-3 bg-blue-50/60 border border-blue-200/80 rounded-[6px] px-3 py-2">
                    <div className="flex items-center gap-2">
                      <Clock className="w-3.5 h-3.5 text-[#0f3b7d]" />
                      <span className="text-xs font-bold text-[#0f3b7d] whitespace-nowrap">Giờ xuất phát:</span>
                      <TimePicker
                        value={startDepartureTime}
                        onChange={(val) => setStartDepartureTime(val || '07:30')}
                        placeholder="07:30"
                        className="w-[94px]"
                        inputClassName="py-1 bg-white border-slate-300 shadow-2xs"
                      />
                    </div>
                    <div className="h-4 w-px bg-blue-200 hidden sm:block" />
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={lunchBreakEnabled}
                          onChange={(e) => setLunchBreakEnabled(e.target.checked)}
                          className="rounded border-slate-300 text-[#0f3b7d] focus:ring-[#0f3b7d]"
                        />
                        <span>Nghỉ trưa:</span>
                      </label>
                      {lunchBreakEnabled ? (
                        <div className="flex items-center gap-1.5">
                          <TimePicker
                            value={lunchBreakStart}
                            onChange={(val) => setLunchBreakStart(val || '11:30')}
                            placeholder="11:30"
                            className="w-[88px]"
                            inputClassName="py-1 bg-white border-slate-300 shadow-2xs"
                          />
                          <span className="text-xs text-slate-400">–</span>
                          <TimePicker
                            value={lunchBreakEnd}
                            onChange={(val) => setLunchBreakEnd(val || '13:30')}
                            placeholder="13:30"
                            className="w-[88px]"
                            inputClassName="py-1 bg-white border-slate-300 shadow-2xs"
                          />
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400 italic">Không nghỉ trưa</span>
                      )}
                    </div>
                  </div>

                  {/* 3 Nút chọn chế độ (Segmented control) */}
                  <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setStartPointMode('gps')}
                      className={`flex items-center justify-center gap-1 py-2 px-1.5 text-[11px] sm:text-xs font-semibold rounded-md transition-all whitespace-nowrap ${
                        startPointMode === 'gps'
                          ? 'bg-[#0f3b7d] text-white shadow-sm'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                      }`}
                    >
                      <Navigation className="w-3.5 h-3.5 shrink-0" />
                      <span>Vị trí GPS</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setStartPointMode('custom')}
                      className={`flex items-center justify-center gap-1 py-2 px-1.5 text-[11px] sm:text-xs font-semibold rounded-md transition-all whitespace-nowrap ${
                        startPointMode === 'custom'
                          ? 'bg-[#0f3b7d] text-white shadow-sm'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                      }`}
                    >
                      <MapPin className="w-3.5 h-3.5 shrink-0" />
                      <span>Nhập địa chỉ</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setStartPointMode('schools')}
                      className={`flex items-center justify-center gap-1 py-2 px-1.5 text-[11px] sm:text-xs font-semibold rounded-md transition-all whitespace-nowrap ${
                        startPointMode === 'schools'
                          ? 'bg-[#0f3b7d] text-white shadow-sm'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                      }`}
                    >
                      <Building2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Chọn trường</span>
                    </button>
                  </div>

                  {/* Thông tin điểm xuất phát đang chọn (nếu có) */}
                  {startPoint && (
                    <div className="p-3 bg-emerald-50/80 border border-emerald-200 rounded-lg flex items-center justify-between text-xs transition">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-7 h-7 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                          <CheckCircle2 className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-slate-500 font-medium">Đã chọn:</span>
                            <span className="font-bold text-slate-900 truncate">{startPoint.name}</span>
                          </div>
                          <p className="text-[11px] text-slate-500 truncate mt-0.5">
                            {startPoint.address || `${Number(startPoint.lat).toFixed(5)}, ${Number(startPoint.lng).toFixed(5)}`}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setStartPoint(null)}
                        className="text-[11px] font-semibold text-rose-600 hover:text-rose-800 hover:bg-rose-50 px-2 py-1 rounded transition shrink-0 ml-2"
                      >
                        Bỏ chọn
                      </button>
                    </div>
                  )}

                  {/* NỘI DUNG TÙY CHỌN 1: GPS HIỆN TẠI */}
                  {startPointMode === 'gps' && (
                    <div className="p-3.5 bg-slate-50/60 border border-slate-200 rounded-lg space-y-2.5">
                      <button
                        type="button"
                        onClick={handleGetCurrentGps}
                        disabled={isGettingGps}
                        className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-[#0f3b7d] hover:bg-[#0c2f64] text-white font-semibold text-sm rounded-lg shadow-sm transition disabled:opacity-60 cursor-pointer"
                      >
                        <Navigation className={`w-4 h-4 ${isGettingGps ? 'animate-spin' : ''}`} />
                        <span>{isGettingGps ? 'Đang lấy tọa độ GPS...' : 'Lấy vị trí GPS hiện tại'}</span>
                      </button>

                      {gpsSuccess && (
                        <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-800 flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                          <span>{gpsSuccess}</span>
                        </div>
                      )}

                      {gpsError && (
                        <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-md text-xs text-rose-700 flex items-start gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0 text-rose-500 mt-0.5" />
                          <span className="leading-relaxed">{gpsError}</span>
                        </div>
                      )}

                      {!gpsSuccess && (
                        <p className="text-[11px] text-slate-400 text-center">
                          Bấm <em>&quot;Cho phép&quot;</em> khi trình duyệt hỏi quyền vị trí.
                        </p>
                      )}
                    </div>
                  )}

                  {/* NỘI DUNG TÙY CHỌN 2: ĐỊA ĐIỂM TÙY Ý */}
                  {startPointMode === 'custom' && (
                    <div className="p-4 bg-slate-50/60 border border-slate-200 rounded-lg space-y-3">
                      <div>
                        <h4 className="font-bold text-slate-800 text-sm">Địa điểm bất kỳ</h4>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Dán link Google Maps hoặc nhập tọa độ:
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Tên điểm xuất phát <span className="text-rose-500">*</span>
                          </label>
                          <input
                            type="text"
                            value={customName}
                            onChange={(e) => setCustomName(e.target.value)}
                            placeholder="Nhập tên địa điểm..."
                            className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Địa chỉ mô tả (tùy chọn)
                          </label>
                          <input
                            type="text"
                            value={customAddress}
                            onChange={(e) => setCustomAddress(e.target.value)}
                            placeholder="Nhập địa chỉ..."
                            className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none"
                          />
                        </div>
                      </div>

                      {/* Dán link Google Maps hoặc chuỗi tọa độ */}
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Dán Link Google Maps hoặc Tọa độ
                        </label>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={customMapLink}
                            onChange={(e) => setCustomMapLink(e.target.value)}
                            placeholder="Dán link Google Maps hoặc tọa độ..."
                            className="w-full min-w-0 sm:flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-md focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none font-mono"
                          />
                          <button
                            type="button"
                            onClick={handleExtractCustomLocationCoords}
                            disabled={isParsingCustomLink || !customMapLink.trim()}
                            className="w-full sm:w-auto px-3 py-2 bg-slate-800 hover:bg-slate-900 text-white font-semibold text-xs rounded-md shadow-sm transition disabled:opacity-50 shrink-0 cursor-pointer"
                          >
                            {isParsingCustomLink ? 'Đang lấy...' : 'Lấy tọa độ'}
                          </button>
                        </div>
                      </div>

                      {customParseSuccess && (
                        <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-800 flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                          <span>{customParseSuccess}</span>
                        </div>
                      )}

                      {customParseError && (
                        <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-md text-xs text-rose-700 flex items-center gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                          <span>{customParseError}</span>
                        </div>
                      )}

                      {/* Hoặc nhập thủ công tọa độ */}
                      <div className="p-2.5 bg-white border border-slate-200 rounded-md space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold text-slate-700">Tọa độ GPS</span>
                          <span className="hidden sm:inline text-[10px] text-slate-400">Có thể chỉnh sửa trực tiếp</span>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <span className="text-[10px] text-slate-500 block mb-0.5">Vĩ độ (Latitude)</span>
                            <input
                              type="number"
                              step="any"
                              value={customLat}
                              onChange={(e) => setCustomLat(e.target.value)}
                              placeholder="Nhập vĩ độ..."
                              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded focus:bg-white focus:border-[#0f3b7d] outline-none font-mono"
                            />
                          </div>
                          <div>
                            <span className="text-[10px] text-slate-500 block mb-0.5">Kinh độ (Longitude)</span>
                            <input
                              type="number"
                              step="any"
                              value={customLng}
                              onChange={(e) => setCustomLng(e.target.value)}
                              placeholder="Nhập kinh độ..."
                              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded focus:bg-white focus:border-[#0f3b7d] outline-none font-mono"
                            />
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={handleApplyCustomLocation}
                          className="w-full mt-1 py-2 px-3 bg-[#0f3b7d] hover:bg-[#0c2f64] text-white font-semibold text-xs rounded transition flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Áp dụng điểm xuất phát</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* NỘI DUNG TÙY CHỌN 3: DANH SÁCH TRƯỜNG */}
                  {startPointMode === 'schools' && (
                    <div className="space-y-2.5">
                      <div className="relative">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                        <input
                          type="text"
                          value={schoolSearch}
                          onChange={(e) => setSchoolSearch(e.target.value)}
                          placeholder="Tìm điểm bắt đầu theo tên trường hoặc địa chỉ..."
                          className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-md focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none"
                        />
                      </div>

                      {/* Hiển thị dạng LIST cố định chiều cao 340px */}
                      <div className="h-[340px] overflow-y-auto space-y-1.5 pr-1 border border-slate-200 rounded-lg p-1.5 bg-slate-50/40">
                        {schools.filter((school) => {
                          const q = schoolSearch.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            school.name?.toLowerCase().includes(q) ||
                            school.address?.toLowerCase().includes(q) ||
                            school.code?.toLowerCase().includes(q)
                          );
                        }).length === 0 ? (
                          <div className="h-full flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
                            <Building2 className="w-7 h-7 text-slate-300 mb-2" />
                            <p className="font-semibold text-slate-700">Không tìm thấy trường nào</p>
                            <p className="text-[11px] text-slate-400 mt-0.5">Thử tìm kiếm với từ khóa khác</p>
                          </div>
                        ) : (
                          schools
                            .filter((school) => {
                              const q = schoolSearch.trim().toLowerCase();
                              if (!q) return true;
                              return (
                                school.name?.toLowerCase().includes(q) ||
                                school.address?.toLowerCase().includes(q) ||
                                school.code?.toLowerCase().includes(q)
                              );
                            })
                            .map((school) => {
                              const isSelected = Boolean(
                                (startPoint?.school_id && startPoint.school_id === school.id) ||
                                (startPoint?.id && startPoint.id === school.id) ||
                                (startPoint?.lat != null && startPoint?.lng != null && Math.abs(Number(startPoint.lat) - Number(school.lat)) < 0.0001 && Math.abs(Number(startPoint.lng) - Number(school.lng)) < 0.0001)
                              );
                              return (
                                <div
                                  key={school.id}
                                  onClick={() => setStartPoint({
                                    school_id: school.id,
                                    id: school.id,
                                    name: school.name,
                                    address: school.address || 'Không có địa chỉ',
                                    lat: Number(school.lat),
                                    lng: Number(school.lng),
                                  })}
                                  className={`cursor-pointer rounded-md border p-2.5 flex items-center justify-between gap-3 transition ${
                                    isSelected
                                      ? 'border-[#0f3b7d] bg-blue-50/80 shadow-xs ring-1 ring-[#0f3b7d]'
                                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/80'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <div
                                      className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition ${
                                        isSelected
                                          ? 'border-[#0f3b7d] bg-[#0f3b7d]'
                                          : 'border-slate-300 bg-white'
                                      }`}
                                    >
                                      {isSelected && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                                    </div>
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-1.5">
                                        <p className="font-semibold text-slate-900 text-xs truncate">{school.name}</p>
                                        <span className="text-[9px] font-bold bg-slate-100 text-slate-600 px-1 py-0.2 rounded shrink-0">
                                          {Number(school.lat).toFixed(4)}, {Number(school.lng).toFixed(4)}
                                        </span>
                                      </div>
                                      <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1 truncate">
                                        <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                                        <span className="truncate">{school.address || 'Chưa có địa chỉ'}</span>
                                      </p>
                                    </div>
                                  </div>
                                  {isSelected && (
                                    <span className="text-[10px] font-bold text-[#0f3b7d] shrink-0 bg-blue-100 px-2 py-0.5 rounded-full">
                                      Điểm xuất phát
                                    </span>
                                  )}
                                </div>
                              );
                            })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {wizardStep === 4 && (
                <div>
                  {routePreview ? (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                      {/* CỘT BÊN TRÁI: THỐNG KÊ, ĐIỂM BẮT ĐẦU, DANH SÁCH TRƯỜNG & THỜI GIAN ĐI */}
                      <div className="lg:col-span-5 flex flex-col space-y-3">
                        {/* Thẻ thống kê thời gian & cự ly */}
                        <div className="grid grid-cols-3 gap-2">
                          <div className="rounded-[5px] bg-white p-2.5 sm:p-3 border border-emerald-100 shadow-2xs">
                            <p className="text-[10px] uppercase text-slate-500 font-bold">Khoảng cách</p>
                            <p className="font-black text-slate-900 text-sm sm:text-base mt-0.5 whitespace-nowrap">{routePreview.estimated_distance_km} km</p>
                            <p className="hidden sm:block text-[10px] text-slate-400 mt-0.5">Đường bộ</p>
                          </div>
                          <div className="rounded-[5px] bg-white p-2.5 sm:p-3 border border-emerald-100 shadow-2xs">
                            <p className="text-[10px] uppercase text-slate-500 font-bold">Thời gian</p>
                            <p className="font-black text-blue-700 text-sm sm:text-base mt-0.5 whitespace-nowrap">
                              {routePreview.estimated_duration_minutes >= 60
                                ? `${Math.floor(routePreview.estimated_duration_minutes / 60)}g ${routePreview.estimated_duration_minutes % 60}p`
                                : `${routePreview.estimated_duration_minutes}p`}
                            </p>
                            <p className="hidden sm:block text-[10px] text-slate-400 mt-0.5">~ {routePreview.estimated_duration_minutes} phút</p>
                          </div>
                          <div className="rounded-[5px] bg-white p-2.5 sm:p-3 border border-emerald-100 shadow-2xs">
                            <p className="text-[10px] uppercase text-slate-500 font-bold">Số trường</p>
                            <p className="font-black text-slate-900 text-sm sm:text-base mt-0.5">{routePreview.total_destinations}</p>
                            <p className="hidden sm:block text-[10px] text-slate-400 mt-0.5">Mục tiêu</p>
                          </div>
                        </div>

                        {/* Điểm xuất phát */}
                        <div className="rounded-[5px] border border-slate-200 bg-slate-50 p-2.5 sm:p-3 shadow-2xs space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-bold uppercase text-slate-500">Điểm xuất phát</span>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-bold text-[#0f3b7d]">Xuất phát:</span>
                              <TimePicker
                                value={startDepartureTime}
                                onChange={(val) => {
                                  const next = val || '07:30';
                                  setStartDepartureTime(next);
                                  handlePreviewRoute({ departure_time: next });
                                }}
                                placeholder="07:30"
                                className="w-[90px]"
                                inputClassName="py-0.5 text-xs bg-white border-blue-200 shadow-2xs"
                              />
                            </div>
                          </div>
                          <div>
                            <p className="text-xs sm:text-sm font-bold text-slate-900">{startPoint?.name}</p>
                            {startPoint?.address && (
                              <p className={`text-[11px] sm:text-xs text-slate-500 mt-0.5 line-clamp-1 ${
                                String(startPoint.address).startsWith('Tọa độ thiết bị:') ? 'hidden sm:block' : ''
                              }`}>
                                {startPoint.address}
                              </p>
                            )}
                          </div>
                          <div className="pt-2 border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={lunchBreakEnabled}
                                onChange={(e) => {
                                  const next = e.target.checked;
                                  setLunchBreakEnabled(next);
                                  handlePreviewRoute({ lunch_break_enabled: next });
                                }}
                                className="rounded border-slate-300 text-[#0f3b7d] focus:ring-[#0f3b7d]"
                              />
                              <span>Nghỉ trưa</span>
                            </label>
                            {lunchBreakEnabled ? (
                              <div className="flex items-center gap-1">
                                <TimePicker
                                  value={lunchBreakStart}
                                  onChange={(val) => {
                                    const next = val || '11:30';
                                    setLunchBreakStart(next);
                                    handlePreviewRoute({ lunch_break_start: next });
                                  }}
                                  placeholder="11:30"
                                  className="w-[82px]"
                                  inputClassName="py-0.5 text-[11px] bg-white border-slate-300"
                                />
                                <span className="text-[11px] text-slate-400">–</span>
                                <TimePicker
                                  value={lunchBreakEnd}
                                  onChange={(val) => {
                                    const next = val || '13:30';
                                    setLunchBreakEnd(next);
                                    handlePreviewRoute({ lunch_break_end: next });
                                  }}
                                  placeholder="13:30"
                                  className="w-[82px]"
                                  inputClassName="py-0.5 text-[11px] bg-white border-slate-300"
                                />
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400 italic">Tắt</span>
                            )}
                          </div>
                        </div>

                        {/* Thứ tự ghé thăm và thời gian đi */}
                        <div className="flex-1 flex flex-col min-h-0">
                          <div className="flex items-center justify-between mb-2">
                            <p className="text-[11px] uppercase text-slate-500 font-bold tracking-wider">
                              Lộ trình dự kiến
                            </p>
                            <span className="text-[10px] text-emerald-700 font-semibold bg-emerald-50 px-2 py-0.5 rounded-[5px]">
                              Đã tối ưu
                            </span>
                          </div>

                          <div className="space-y-2 overflow-y-auto max-h-[250px] pr-1 flex-1">
                            {routePreview.destinations && routePreview.destinations.length > 0 ? (
                              routePreview.destinations.map((dest: any, idx: number) => (
                                <div
                                  key={dest.school_id || dest.name + idx}
                                  className="flex items-center justify-between gap-2.5 rounded-[5px] bg-white border border-slate-200 p-2.5 text-xs text-slate-700 hover:border-slate-300 transition shadow-2xs"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <span className="flex items-center justify-center w-6 h-6 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold shrink-0">
                                      {idx + 1}
                                    </span>
                                    <div className="min-w-0">
                                      <div className="flex items-center flex-wrap gap-1.5">
                                        <p className="font-semibold text-slate-900 text-xs truncate">{dest.name}</p>
                                        {(() => {
                                          const arrTime = dest.estimated_arrival_time || dest.preferred_visit_time || dest.preferred_time;
                                          const stayMins = dest.visit_duration_minutes !== undefined ? Number(dest.visit_duration_minutes) : 0;
                                          const depTime = stayMins === 0 ? '' : (dest.departure_time || (arrTime ? calculateDepartureTime(arrTime, stayMins) : ''));
                                          const isFixed = Boolean(dest.preferred_visit_time || dest.preferred_time);
                                          if (!arrTime) {
                                            return dest.priority ? (
                                              <span className="text-[10px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-[5px] shrink-0">
                                                Ưu tiên {dest.priority}
                                              </span>
                                            ) : (
                                              <span className="text-[10px] text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded-[5px] shrink-0">
                                                Linh hoạt
                                              </span>
                                            );
                                          }
                                          return (
                                            <>
                                              <span
                                                className={`text-[10px] font-bold border px-1.5 py-0.5 rounded-[5px] shrink-0 flex items-center gap-1 ${
                                                  dest.is_schedule_conflict
                                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                                    : isFixed
                                                      ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                                }`}
                                              >
                                                <Clock className="w-3 h-3" />
                                                {stayMins === 0 ? `Dự kiến đến ${arrTime}` : `Đến ${arrTime}${depTime ? ` · Rời ${depTime}` : ''} (${stayMins}p)`}
                                              </span>
                                              {dest.is_schedule_conflict && (
                                                <span className="text-[10px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-[5px] shrink-0">
                                                  Trễ so với hẹn {dest.preferred_visit_time}
                                                </span>
                                              )}
                                            </>
                                          );
                                        })()}
                                      </div>
                                      <p className="text-[11px] text-slate-500 line-clamp-1">{dest.address}</p>
                                    </div>
                                  </div>
                                  {(dest.distance_text || dest.duration_text) && (
                                    <div className="text-right shrink-0">
                                      <span className="text-[11px] font-bold text-blue-700 block">{dest.distance_text}</span>
                                      <span className="text-[10px] text-slate-500 block">~ {dest.duration_text}</span>
                                    </div>
                                  )}
                                </div>
                              ))
                            ) : (
                              routePreview.optimized_order?.map((item: string, idx: number) => (
                                <div key={item + idx} className="flex items-center gap-2 rounded-[5px] bg-white border border-slate-200 p-2 text-xs text-slate-700">
                                  <span className="flex items-center justify-center w-6 h-6 rounded-full bg-blue-100 text-[#0f3b7d] text-[10px] font-bold">
                                    {idx + 1}
                                  </span>
                                  <span>{item}</span>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      </div>

                      {/* CỘT BÊN PHẢI: BẢN ĐỒ TUYẾN ĐƯỜNG */}
                      <div className="lg:col-span-7 flex flex-col lg:h-full rounded-[5px] border border-slate-200 bg-white p-2.5 shadow-xs lg:min-h-[420px]">
                        <div className="mb-2 flex items-center justify-between px-2 pt-1">
                          <div className="flex items-center gap-2">
                            <Compass className="w-4 h-4 text-blue-600" />
                            <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">Bản đồ tuyến chiến dịch</span>
                          </div>
                          <span className="text-[10px] text-blue-700 font-semibold bg-blue-50 px-2.5 py-0.5 rounded-[5px]">
                            Tuyến đường bộ
                          </span>
                        </div>
                        <div className="h-[260px] sm:h-[340px] lg:h-auto lg:flex-1 w-full rounded-[5px] overflow-hidden border border-slate-100">
                          <CampaignRouteMap
                            startPoint={startPoint}
                            destinations={routePreview.destinations || []}
                            routeGeometry={routePreview.route_geometry}
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="text-sm text-slate-500 text-center py-10">
                      Đang tính toán lộ trình tối ưu...
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer: Cố định (ẩn khi bàn phím mobile mở để nhường chỗ cho danh sách kết quả) */}
            <div className={`px-4 py-2.5 sm:px-6 sm:py-4 border-t border-slate-100 bg-slate-50/80 shrink-0 items-center justify-between gap-3 ${isMobileKeyboardOpen ? 'hidden sm:flex' : 'flex'}`}>
              <button
                type="button"
                onClick={wizardStep === 1 ? () => {
                  setIsModalOpen(false);
                  resetWizard();
                } : prevStep}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[5px] border border-slate-300 text-slate-600 font-semibold text-sm hover:bg-slate-50 transition"
              >
                <ArrowLeft className="w-4 h-4" />
                {wizardStep === 1 ? 'Hủy' : 'Quay lại'}
              </button>

              {wizardStep < 4 ? (
                <button
                  type="button"
                  onClick={nextStep}
                  disabled={wizardLoading}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[5px] bg-[#0f3b7d] text-white font-semibold text-sm hover:bg-[#0c2f64] transition disabled:opacity-60"
                >
                  {wizardLoading && wizardStep === 3 ? 'Đang tính toán lộ trình...' : 'Tiếp tục'}
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleConfirmSaveCampaign}
                  disabled={wizardLoading}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[5px] bg-[#0f3b7d] text-white font-semibold text-sm hover:bg-[#0c2f64] transition disabled:opacity-60 shadow-sm cursor-pointer"
                >
                  {wizardLoading ? 'Đang lưu...' : (editingCampaignId ? 'Lưu thay đổi chiến dịch' : 'Xác nhận tạo chiến dịch')}
                </button>
              )}
            </div>
          </div>
        </div>
        </Portal>
      )}

      {/* ========================================================================= */}
      {/* MODAL GỢI Ý PHÂN CÔNG NGAY SAU KHI TẠO CHIẾN DỊCH */}
      {/* ========================================================================= */}
      {createdCampaignPrompt && (
        <Portal>
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
            <div className="bg-white rounded-lg max-w-md w-full p-6 shadow-2xl border border-slate-200 animate-slide-up text-center space-y-4">
              <div className="w-14 h-14 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto shadow-xs">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div>
                <h3 className="text-base sm:text-lg font-bold text-slate-900">Chiến dịch đã tạo thành công!</h3>
                <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                  Chiến dịch <strong className="text-[#0f3b7d]">"{createdCampaignPrompt.name}"</strong> đã được lưu với lộ trình tối ưu. Bạn có muốn phân công cán bộ đoàn công tác ngay bây giờ không?
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setCreatedCampaignPrompt(null)}
                  className="py-2.5 px-3 rounded-lg border border-slate-300 text-slate-600 text-xs font-semibold hover:bg-slate-100 transition cursor-pointer"
                >
                  Để sau (Về danh sách)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const camp = createdCampaignPrompt;
                    setCreatedCampaignPrompt(null);
                    openAllocationModal(camp);
                  }}
                  className="py-2.5 px-3 rounded-lg bg-[#0f3b7d] hover:bg-[#0c2f64] text-white text-xs font-bold shadow-xs transition flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Phân công ngay</span>
                </button>
              </div>
            </div>
          </div>
        </Portal>
      )}

      {/* ========================================================================= */}
      {/* MODAL FORM PHÂN BỔ NHÂN SỰ & LỘ TRÌNH (ALL-IN-ONE ALLOCATION MODAL) */}
      {/* ========================================================================= */}
      {isAllocationModalOpen && (
        <Portal>
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-2 sm:p-5 bg-slate-900/60 backdrop-blur-xs">
            <div className="bg-white rounded-lg max-w-7xl w-full h-[90dvh] sm:h-auto sm:max-h-[94dvh] flex flex-col shadow-2xl border border-slate-200 animate-slide-up overflow-hidden">
            {/* Header Modal */}
            <div className="px-3.5 py-2.5 sm:px-6 sm:py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/80 shrink-0">
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-[#0f3b7d]/10 text-[#0f3b7d] flex items-center justify-center font-bold shrink-0">
                  <UserPlus className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-lg font-black text-slate-900 truncate">
                    Phân Bổ Nhân Sự &amp; Lịch Trình
                  </h3>
                  <p className="hidden sm:block text-xs text-slate-500 mt-0.5">
                    Chọn chiến dịch, thiết lập thời gian bắt đầu - kết thúc và phân công đoàn công tác
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setIsAllocationModalOpen(false);
                  setIsAutoAllocating(false);
                }}
                className="p-1.5 sm:p-2 rounded-[5px] text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* 3 Tab gọn trên Mobile */}
            {selectedAllocationCampaign && (
              <div className="lg:hidden px-3 pt-2.5 pb-1.5 border-b border-slate-100 bg-white shrink-0">
                <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-[6px] border border-slate-200/80">
                  <button
                    type="button"
                    onClick={() => setMobileAllocTab('info')}
                    className={`py-1.5 px-1.5 rounded-[5px] text-[11px] font-bold transition cursor-pointer whitespace-nowrap ${
                      mobileAllocTab === 'info' ? 'bg-white text-[#0f3b7d] shadow-2xs' : 'text-slate-600'
                    }`}
                  >
                    1. Thông tin
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileAllocTab('staff')}
                    className={`py-1.5 px-1.5 rounded-[5px] text-[11px] font-bold transition cursor-pointer whitespace-nowrap ${
                      mobileAllocTab === 'staff' ? 'bg-white text-[#0f3b7d] shadow-2xs' : 'text-slate-600'
                    }`}
                  >
                    2. Phân công ({totalAssignedStaffCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileAllocTab('map')}
                    className={`py-1.5 px-1.5 rounded-[5px] text-[11px] font-bold transition cursor-pointer whitespace-nowrap ${
                      mobileAllocTab === 'map' ? 'bg-white text-[#0f3b7d] shadow-2xs' : 'text-slate-600'
                    }`}
                  >
                    3. Bản đồ
                  </button>
                </div>
              </div>
            )}

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-3.5 sm:p-6 space-y-3.5 sm:space-y-5">
              {/* THANH CHỌN CHIẾN DỊCH & THỜI GIAN ĐI (START DATE - END DATE) */}
              <div className={`bg-slate-50/80 border border-slate-200/90 rounded-[5px] p-3 sm:p-4 shadow-2xs ${selectedAllocationCampaign && mobileAllocTab !== 'info' ? 'hidden lg:block' : ''}`}>
                <div className="grid grid-cols-2 lg:grid-cols-12 gap-2.5 sm:gap-4 items-center">
                  {/* Dropdown Chọn chiến dịch */}
                  <div className="col-span-2 lg:col-span-6">
                    <label className="text-xs font-bold text-slate-800 uppercase tracking-wider block mb-1.5 flex items-center gap-1.5">
                      <Compass className="w-3.5 h-3.5 text-[#0f3b7d]" />
                      <span>Chiến dịch tuyển sinh (*)</span>
                    </label>
                    <div className="relative w-full">
                      <button
                        type="button"
                        onClick={() => setIsCampaignDropdownOpen((prev) => !prev)}
                        className="w-full h-10 bg-white rounded-[5px] border border-slate-200 hover:border-slate-300 px-3.5 flex items-center justify-between gap-2.5 shadow-2xs transition text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-6 h-6 rounded-[5px] bg-blue-50 text-[#0f3b7d] flex items-center justify-center shrink-0">
                            <Compass className="w-3.5 h-3.5" />
                          </div>
                          <p className="text-xs font-bold text-slate-900 truncate">
                            {selectedAllocationCampaign?.name || 'Chọn chiến dịch để phân bổ...'}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0 ml-1">
                          {selectedAllocationCampaign && (
                            <span
                              role="button"
                              tabIndex={0}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedAllocationCampaignId(null);
                                setSelectedAllocationCampaign(null);
                                setIsCampaignDropdownOpen(false);
                              }}
                              title="Bỏ chọn chiến dịch"
                              className="p-1 rounded-[5px] text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </span>
                          )}
                          <ChevronDown
                            className={`w-3.5 h-3.5 text-slate-400 transition-transform shrink-0 ${
                              isCampaignDropdownOpen ? 'rotate-180' : ''
                            }`}
                          />
                        </div>
                      </button>

                      {/* Dropdown Popover */}
                      {isCampaignDropdownOpen && (
                        <>
                          <div
                            className="fixed inset-0 z-40"
                            onClick={() => setIsCampaignDropdownOpen(false)}
                          />
                          <div className="absolute left-0 top-full mt-1.5 w-full bg-white rounded-[5px] border border-slate-200 shadow-xl z-50 overflow-hidden flex flex-col">
                            <div className="p-2.5 border-b border-slate-100 bg-slate-50/70">
                              <div className="relative">
                                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                                <input
                                  type="text"
                                  value={campaignDropdownSearch}
                                  onChange={(e) => setCampaignDropdownSearch(e.target.value)}
                                  placeholder="Tìm kiếm chiến dịch..."
                                  className="w-full pl-9 pr-7 py-2 text-xs bg-white border border-slate-200 rounded-[5px] focus:outline-none focus:border-[#0f3b7d]"
                                />
                                {campaignDropdownSearch && (
                                  <button
                                    type="button"
                                    onClick={() => setCampaignDropdownSearch('')}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="max-h-64 overflow-y-auto p-1.5 space-y-1">
                              {dropdownFilteredCampaigns.length === 0 ? (
                                <div className="p-4 text-center text-xs text-slate-400">
                                  Không tìm thấy chiến dịch
                                </div>
                              ) : (
                                dropdownFilteredCampaigns.map((camp) => {
                                  const isSelected =
                                    (camp.id || camp._id) === selectedAllocationCampaignId;
                                  return (
                                    <button
                                      key={camp.id || camp._id}
                                      type="button"
                                      onClick={() => handleSelectCampaignInAllocation(camp)}
                                      className={`w-full text-left p-2.5 rounded-[5px] flex items-center justify-between gap-2 transition cursor-pointer ${
                                        isSelected
                                          ? 'bg-blue-50/80 text-[#0f3b7d] font-bold'
                                          : 'hover:bg-slate-50 text-slate-700'
                                      }`}
                                    >
                                      <div className="min-w-0">
                                        <p className="text-xs truncate font-semibold">{camp.name}</p>
                                        <p className="text-[11px] text-slate-400 mt-0.5">
                                          {camp.destinations?.length || 0} trường
                                          {camp.estimated_distance_km
                                            ? ` • ${camp.estimated_distance_km} km`
                                            : ''}
                                        </p>
                                      </div>
                                      {isSelected && (
                                        <Check className="w-4 h-4 text-[#0f3b7d] shrink-0" />
                                      )}
                                    </button>
                                  );
                                })
                              )}
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Ngày bắt đầu */}
                  <div className="col-span-1 lg:col-span-3">
                    <label className="text-[11px] sm:text-xs font-bold text-slate-800 uppercase tracking-wider block mb-1.5 flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      <span className="truncate">Bắt đầu (*)</span>
                    </label>
                    <DatePicker
                      value={allocationStartDate}
                      min={!editingTripId ? new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }) : undefined}
                      max={allocationEndDate || undefined}
                      onChange={(val) => {
                        setAllocationStartDate(val);
                        if (allocationEndDate && val > allocationEndDate) {
                          setAllocationEndDate(val);
                        }
                      }}
                      placeholder="Ngày bắt đầu"
                      clearable={false}
                      className="w-full"
                      inputClassName="h-9 sm:h-10 px-2.5 sm:px-3 bg-white border-slate-200 shadow-2xs text-xs"
                    />
                  </div>

                  {/* Ngày kết thúc */}
                  <div className="col-span-1 lg:col-span-3">
                    <label className="text-[11px] sm:text-xs font-bold text-slate-800 uppercase tracking-wider block mb-1.5 flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      <span className="truncate">Kết thúc</span>
                    </label>
                    <DatePicker
                      value={allocationEndDate}
                      min={allocationStartDate || (!editingTripId ? new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }) : undefined)}
                      onChange={setAllocationEndDate}
                      placeholder="Ngày kết thúc"
                      className="w-full"
                      inputClassName="h-9 sm:h-10 px-2.5 sm:px-3 bg-white border-slate-200 shadow-2xs text-xs"
                    />
                  </div>

                  {/* Tên riêng cho chuyến đi khi phân công (không đổi tên chiến dịch gốc) */}
                  <div className="col-span-2 lg:col-span-12 pt-0.5">
                    <label className="text-[11px] sm:text-xs font-bold text-slate-800 uppercase tracking-wider block mb-1.5 flex items-center justify-between gap-2">
                      <span>Tên chuyến đi / phân công</span>
                      <span className="hidden sm:inline text-[11px] font-medium normal-case text-slate-500">
                        Chỉ đổi tên chuyến này, giữ nguyên tên chiến dịch gốc
                      </span>
                    </label>
                    <input
                      type="text"
                      value={allocationTripName}
                      onChange={(e) => setAllocationTripName(e.target.value)}
                      placeholder="Nhập tên chuyến đi..."
                      className="w-full h-9 sm:h-10 px-3 bg-white border border-slate-200 rounded-[5px] text-xs font-semibold text-slate-900 focus:outline-none focus:border-[#0f3b7d] focus:ring-2 focus:ring-blue-500/15 transition shadow-2xs"
                    />
                  </div>

                  {/* Thông tin Tài xế (mặc định người 1 = Trưởng, người 2 = Phó, người 3 = Tài xế nếu không nhập ngoài) */}
                  <div className="col-span-1 lg:col-span-6">
                    <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
                      Tài xế ngoài (tùy chọn)
                    </label>
                    <input
                      type="text"
                      value={teamDriverName}
                      onChange={(e) => setTeamDriverName(e.target.value)}
                      placeholder="Để trống = lấy người thứ 3, hoặc nhập tên tài xế ngoài..."
                      className="w-full h-9 px-3 bg-white border border-slate-200 rounded-[5px] text-xs font-medium text-slate-900 focus:outline-none focus:border-[#0f3b7d]"
                    />
                  </div>

                  <div className="col-span-1 lg:col-span-6">
                    <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
                      SĐT Tài xế
                    </label>
                    <input
                      type="tel"
                      value={teamDriverPhone}
                      onChange={(e) => setTeamDriverPhone(e.target.value)}
                      placeholder="Nhập SĐT tài xế..."
                      className="w-full h-9 px-3 bg-white border border-slate-200 rounded-[5px] text-xs font-medium text-slate-900 focus:outline-none focus:border-[#0f3b7d]"
                    />
                  </div>
                </div>
              </div>

              {!selectedAllocationCampaign ? (
                <div className="bg-slate-50/50 rounded-[5px] border border-dashed border-slate-200 p-16 text-center flex flex-col items-center justify-center min-h-[360px]">
                  <Compass className="w-12 h-12 text-slate-300 mb-3" />
                  <p className="font-bold text-slate-700 text-sm">Vui lòng chọn một chiến dịch từ menu ở trên</p>
                  <p className="text-xs text-slate-400 mt-1 max-w-md">
                    Sau khi chọn chiến dịch, thông tin lộ trình và bản đồ tuyến đi sẽ xuất hiện tại đây để bạn gán nhân sự đoàn công tác.
                  </p>
                </div>
              ) : (
                /* NỘI DUNG 2 CỘT: TRÁI = THÔNG TIN + PHÂN CÔNG + LỘ TRÌNH + BẢN ĐỒ | PHẢI = CỘT STAFF */
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                  {/* CỘT TRÁI (lg:col-span-8) */}
                  <div className={`lg:col-span-8 space-y-4 sm:space-y-5 ${mobileAllocTab === 'info' || mobileAllocTab === 'map' || mobileAllocTab === 'staff' ? 'block' : ''}`}>
                    {/* 1. Tóm tắt thông tin chiến dịch & điểm dừng */}
                    <div className={`bg-white rounded-[5px] border border-slate-200/80 p-3.5 sm:p-5 shadow-xs ${mobileAllocTab === 'map' ? 'hidden lg:block' : ''}`}>
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-slate-100">
                        <div>
                          <h4 className="text-base font-bold text-slate-900">
                            {selectedAllocationCampaign.name}
                          </h4>
                          {selectedAllocationCampaign.description && (
                            <p className="text-xs text-slate-500 mt-0.5">
                              {selectedAllocationCampaign.description}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {totalAssignedStaffCount > 0 ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] text-xs font-bold bg-emerald-100 text-emerald-800">
                              <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                              <span>Đã phân bổ ({totalAssignedStaffCount} nhân sự)</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200/80">
                              <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                              <span>Chưa phân bổ</span>
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Thống kê nhanh: gọn 1 dòng trên mobile, 3 cột trên PC */}
                      <p className="sm:hidden text-[11px] text-slate-500 font-medium pt-1">
                        {selectedAllocationCampaign.destinations?.length || 0} trường
                        {selectedAllocationCampaign.estimated_distance_km ? ` • ${selectedAllocationCampaign.estimated_distance_km} km` : ''}
                      </p>
                      <div className="hidden sm:grid sm:grid-cols-3 gap-3 pt-3">
                        <div className="p-2.5 rounded-[5px] bg-slate-50 border border-slate-100 text-center">
                          <span className="text-[10px] font-bold uppercase text-slate-400">Số trường</span>
                          <p className="text-base font-black text-slate-900 mt-0.5">
                            {selectedAllocationCampaign.destinations?.length || 0}
                          </p>
                        </div>
                        <div className="p-2.5 rounded-[5px] bg-slate-50 border border-slate-100 text-center">
                          <span className="text-[10px] font-bold uppercase text-slate-400">Quãng đường</span>
                          <p className="text-base font-black text-blue-700 mt-0.5">
                            {selectedAllocationCampaign.estimated_distance_km ? `${selectedAllocationCampaign.estimated_distance_km} km` : '--'}
                          </p>
                        </div>
                        <div className="p-2.5 rounded-[5px] bg-slate-50 border border-slate-100 text-center">
                          <span className="text-[10px] font-bold uppercase text-slate-400">Thời gian đi</span>
                          <p className="text-base font-black text-slate-900 mt-0.5 truncate">
                            {selectedAllocationCampaign.estimated_duration_text || (selectedAllocationCampaign.estimated_duration_minutes ? `${selectedAllocationCampaign.estimated_duration_minutes} phút` : '--')}
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* 3. Lộ trình từ đầu đến cuối (Điểm xuất phát & Danh sách các trường) */}
                    <div className="bg-white rounded-[5px] border border-slate-200/80 p-5 shadow-xs space-y-3">
                      <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                        <div>
                          <h4 className="text-sm font-bold text-slate-900">Lộ trình các điểm dừng</h4>
                        </div>
                        <span className="text-xs text-slate-400 font-semibold shrink-0">
                          {(selectedAllocationCampaign.destinations?.length || 0) + (selectedAllocationCampaign.start_point ? 1 : 0)} điểm
                        </span>
                      </div>

                      {/* Điểm bắt đầu [S] */}
                      {selectedAllocationCampaign.start_point && (() => {
                        const spInfo = getStartPointInfo(selectedAllocationCampaign.start_point);
                        const isSelectedForAssign = selectedStopIdForAllocation === 'START';
                        const isDragOver = dragOverStopId === 'START';
                        const assignedList = stopAssignments['START'] || [];

                        return (
                          <div
                            onClick={() => setSelectedStopIdForAllocation('START')}
                            onDragOver={(e) => {
                              e.preventDefault();
                              e.dataTransfer.dropEffect = 'copy';
                              if (dragOverStopId !== 'START') setDragOverStopId('START');
                            }}
                            onDragLeave={() => {
                              if (dragOverStopId === 'START') setDragOverStopId(null);
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              setDragOverStopId(null);
                              try {
                                const raw = e.dataTransfer.getData('text/plain');
                                if (raw) {
                                  const u = JSON.parse(raw);
                                  assignStaffToStop('START', u);
                                }
                              } catch { /* ignore invalid drag payload */ }
                            }}
                            className={`p-3 rounded-[5px] border transition cursor-pointer shadow-2xs ${
                              isDragOver
                                ? 'border-dashed border-2 border-blue-600 bg-blue-100/80 ring-4 ring-blue-300'
                                : isSelectedForAssign
                                ? 'border-[#0f3b7d] bg-blue-50/90 ring-2 ring-[#0f3b7d]/30 shadow-xs'
                                : 'border-blue-100 bg-blue-50/50 hover:border-blue-300 hover:bg-blue-50/80'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <span
                                  className="w-7 h-7 rounded-[5px] bg-[#0f3b7d] text-white flex items-center justify-center text-xs font-bold shrink-0 shadow-2xs"
                                  title="Điểm xuất phát"
                                >
                                  S
                                </span>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <p className="font-bold text-slate-900 text-xs truncate">
                                      {spInfo?.name || 'Điểm xuất phát'}
                                    </p>
                                    <span className="text-[10px] font-bold bg-blue-100 text-[#0f3b7d] px-1.5 py-0.2 rounded-[5px] shrink-0">
                                      Xuất phát
                                    </span>
                                  </div>
                                  {spInfo?.address && (
                                    <p className="text-[11px] text-slate-500 truncate mt-0.5 flex items-center gap-1.5">
                                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                      <span>{spInfo.address}</span>
                                    </p>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                              </div>
                            </div>

                            {/* Danh sách nhân sự được phân công cho Điểm xuất phát */}
                            {(assignedList.length > 0 || isDragOver) && (
                              <div className="mt-2.5 pt-2 border-t border-blue-200/60 flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] font-bold text-slate-700 flex items-center gap-1">
                                  <UserCheck className="w-3.5 h-3.5 text-[#0f3b7d]" />
                                  Nhân sự phụ trách:
                                </span>
                                {isDragOver && assignedList.length === 0 && (
                                  <span className="text-[11px] text-blue-600 font-semibold italic">
                                    ⬇ Thả nhân sự vào đây
                                  </span>
                                )}
                                {assignedList.map((st, sIdx) => {
                                  const isL = sIdx === 0;
                                  const isD = sIdx === 1;
                                  const isDrv = teamDriverName.trim() ? st.name === teamDriverName.trim() : sIdx === 2;
                                  return (
                                    <span
                                      key={st.id || st.name}
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] border text-xs font-semibold shadow-2xs ${
                                        isL
                                          ? 'bg-amber-50 border-amber-300 text-amber-900'
                                          : isD
                                          ? 'bg-indigo-50 border-indigo-200 text-indigo-900'
                                          : isDrv
                                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                          : 'bg-white border-blue-200 text-[#0f3b7d]'
                                      }`}
                                    >
                                      <span>{st.name}</span>
                                      {(isL || isD || isDrv) && (
                                        <span className="text-[10px] font-bold opacity-80">
                                          ({isL ? 'Trưởng' : isD ? 'Phó đoàn' : 'Tài xế'})
                                        </span>
                                      )}
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          removeStaffFromStop('START', st.id || st.name);
                                        }}
                                        className="text-slate-400 hover:text-red-600 hover:bg-red-50 p-0.5 rounded-[3px] transition cursor-pointer"
                                        title="Xóa nhân sự khỏi điểm này"
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Danh sách các trường [1], [2], ... */}
                      <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                        {selectedAllocationCampaign.destinations && selectedAllocationCampaign.destinations.length > 0 ? (
                          selectedAllocationCampaign.destinations.map((dest: any, idx: number) => {
                            const stopKey = dest.school_id || dest.id || `STOP_${idx}`;
                            const isSelectedForAssign = selectedStopIdForAllocation === stopKey;
                            const isDragOver = dragOverStopId === stopKey;
                            const assignedList = stopAssignments[stopKey] || [];

                            return (
                              <div
                                key={stopKey}
                                onClick={() => setSelectedStopIdForAllocation(stopKey)}
                                onDragOver={(e) => {
                                  e.preventDefault();
                                  e.dataTransfer.dropEffect = 'copy';
                                  if (dragOverStopId !== stopKey) setDragOverStopId(stopKey);
                                }}
                                onDragLeave={() => {
                                  if (dragOverStopId === stopKey) setDragOverStopId(null);
                                }}
                                onDrop={(e) => {
                                  e.preventDefault();
                                  setDragOverStopId(null);
                                  try {
                                    const raw = e.dataTransfer.getData('text/plain');
                                    if (raw) {
                                      const u = JSON.parse(raw);
                                      assignStaffToStop(stopKey, u);
                                    }
                                  } catch { /* ignore invalid drag payload */ }
                                }}
                                className={`p-2.5 rounded-[5px] border transition cursor-pointer ${
                                  isDragOver
                                    ? 'border-dashed border-2 border-blue-600 bg-blue-100/80 ring-4 ring-blue-300'
                                    : isSelectedForAssign
                                    ? 'border-[#0f3b7d] bg-blue-50/80 ring-2 ring-[#0f3b7d]/30 shadow-xs'
                                    : 'border-slate-200/80 bg-white hover:border-slate-300 hover:bg-slate-50/80 shadow-2xs'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-3">
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <span
                                      className={`w-6 h-6 rounded-[5px] flex items-center justify-center text-xs font-bold shrink-0 ${
                                        isSelectedForAssign ? 'bg-[#0f3b7d] text-white' : 'bg-emerald-100 text-emerald-800'
                                      }`}
                                    >
                                      {idx + 1}
                                    </span>
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <p className="font-bold text-slate-900 text-xs truncate">
                                          {dest.name}
                                        </p>
                                        {(dest.preferred_visit_time || dest.preferred_time) ? (
                                          <span className="text-[10px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200 px-1.5 py-0.2 rounded-[5px] shrink-0 flex items-center gap-1">
                                            <Clock className="w-3 h-3 text-indigo-600" />
                                            {dest.preferred_visit_time || dest.preferred_time} ({(dest.visit_duration_minutes !== undefined && dest.visit_duration_minutes !== null ? Number(dest.visit_duration_minutes) : 0) === 0 ? 'Linh hoạt' : `${dest.visit_duration_minutes}p`})
                                          </span>
                                        ) : dest.priority ? (
                                          <span className="text-[10px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.2 rounded-[5px] shrink-0">
                                            Ưu tiên {dest.priority}
                                          </span>
                                        ) : null}
                                        {dest.code && (
                                          <span className="text-[10px] font-mono font-bold bg-slate-100 text-slate-600 px-1.5 py-0.2 rounded-[5px] shrink-0">
                                            {dest.code}
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[11px] text-slate-500 truncate mt-0.5">
                                        {dest.address || 'Chưa có địa chỉ'}
                                      </p>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-2 shrink-0">
                                    {(dest.distance_text || dest.duration_text) && (
                                      <div className="text-right">
                                        <span className="text-[11px] font-bold text-blue-700 block">{dest.distance_text}</span>
                                        <span className="text-[10px] text-slate-400 block">~ {dest.duration_text}</span>
                                      </div>
                                    )}
                                  </div>
                                </div>

                                {/* Nhân sự phụ trách cho chặng này */}
                                {(assignedList.length > 0 || isDragOver) && (
                                  <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
                                    <span className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                                      <UserCheck className="w-3.5 h-3.5 text-blue-700" />
                                      Nhân sự phụ trách:
                                    </span>
                                    {isDragOver && assignedList.length === 0 && (
                                      <span className="text-[11px] text-blue-600 font-semibold italic">
                                        ⬇ Thả nhân sự vào đây
                                      </span>
                                    )}
                                    {assignedList.map((st, sIdx) => {
                                      const isL = sIdx === 0;
                                      const isD = sIdx === 1;
                                      const isDrv = teamDriverName.trim() ? st.name === teamDriverName.trim() : sIdx === 2;
                                      return (
                                        <span
                                          key={st.id || st.name}
                                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] border text-xs font-semibold shadow-2xs ${
                                            isL
                                              ? 'bg-amber-50 border-amber-300 text-amber-900'
                                              : isD
                                              ? 'bg-indigo-50 border-indigo-200 text-indigo-900'
                                              : isDrv
                                              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                              : 'bg-blue-50 text-[#0f3b7d] border-blue-200'
                                          }`}
                                        >
                                          <span>{st.name}</span>
                                          {(isL || isD || isDrv) && (
                                            <span className="text-[10px] font-bold opacity-80">
                                              ({isL ? 'Trưởng' : isD ? 'Phó đoàn' : 'Tài xế'})
                                            </span>
                                          )}
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              removeStaffFromStop(stopKey, st.id || st.name);
                                            }}
                                            className="text-slate-400 hover:text-red-600 hover:bg-red-50 p-0.5 rounded-[3px] transition cursor-pointer"
                                            title="Xóa nhân sự khỏi điểm này"
                                          >
                                            <X className="w-3 h-3" />
                                          </button>
                                        </span>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })
                        ) : (
                          <div className="p-4 text-center text-xs text-slate-400">
                            Chiến dịch chưa có trường học nào
                          </div>
                        )}
                      </div>
                    </div>

                    {/* 4. Bản đồ trực quan tuyến đường (Chỉ mount khi đang hiển thị để tránh lỗi Leaflet 0x0 trên mobile) */}
                    {(mobileAllocTab === 'map' || typeof window === 'undefined' || window.innerWidth >= 1024) && (
                      <div className={`bg-white rounded-[5px] border border-slate-200/80 p-3 shadow-xs ${mobileAllocTab !== 'map' ? 'hidden lg:block' : ''}`}>
                        <div className="h-[300px] sm:h-[380px] w-full rounded-[5px] overflow-hidden border border-slate-100">
                          <CampaignRouteMap
                            startPoint={selectedAllocationCampaign.start_point}
                            destinations={selectedAllocationCampaign.destinations || []}
                            routeGeometry={selectedAllocationCampaign.route_geometry}
                            activeSchool={undefined}
                            onSelectSchool={undefined}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* CỘT PHẢI: KHUNG CỘT NHÂN SỰ HỆ THỐNG (lg:col-span-4) */}
                  <div className={`lg:col-span-4 bg-white rounded-[5px] border border-slate-200/80 p-3.5 sm:p-4 shadow-xs space-y-3 lg:sticky lg:top-4 ${mobileAllocTab !== 'staff' ? 'hidden lg:block' : ''}`}>
                    <div className="flex items-center justify-between pb-2.5 border-b border-slate-100">
                      <div className="flex items-center gap-2">
                        <Users className="w-4 h-4 text-[#0f3b7d]" />
                        <h4 className="text-sm font-bold text-slate-900">Danh Sách Nhân Sự</h4>
                      </div>
                      <span className="text-xs px-2 py-0.5 rounded-[5px] font-bold bg-blue-100 text-[#0f3b7d]">
                        {staffList.length}
                      </span>
                    </div>

                    {/* Tìm kiếm staff */}
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={staffSearch}
                        onChange={(e) => setStaffSearch(e.target.value)}
                        placeholder="Tìm nhân sự theo tên, email..."
                        className="w-full pl-8 pr-7 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-[5px] focus:outline-none focus:border-[#0f3b7d]"
                      />
                      {staffSearch && (
                        <button
                          type="button"
                          onClick={() => setStaffSearch('')}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    {/* Hướng dẫn thao tác */}
                    <div className="p-2 bg-slate-50 border border-slate-200 rounded text-[11px] text-slate-600">
                      Đang chọn:{' '}
                      <strong className="text-[#0f3b7d]">
                        {selectedStopIdForAllocation === 'START'
                          ? 'Điểm xuất phát [S]'
                          : selectedAllocationCampaign.destinations?.find(
                              (d: any, idx: number) => (d.school_id || d.id || `STOP_${idx}`) === selectedStopIdForAllocation
                            )?.name || selectedStopIdForAllocation}
                      </strong>
                      . Bấm hoặc kéo thả nhân sự vào điểm dừng.
                    </div>

                    {/* Danh sách staff hỗ trợ kéo thả và click gán */}
                    <div className="space-y-2 max-h-[500px] overflow-y-auto pr-1">
                      {staffList.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-400">
                          Không tìm thấy nhân sự
                        </div>
                      ) : (
                        staffList.map((user) => {
                          const userName = user.full_name || user.username;
                          const userId = String(user.id || user._id || user.username);
                          const currentStopList = stopAssignments[selectedStopIdForAllocation] || [];
                          const isAssignedToCurrent = currentStopList.some((s) => s.id === userId || s.name === userName);

                          // Đếm xem nhân sự này được phân công vào bao nhiêu điểm trên toàn lộ trình
                          let assignedStopsCount = 0;
                          Object.values(stopAssignments).forEach((list) => {
                            if (list.some((s) => s.id === userId || s.name === userName)) {
                              assignedStopsCount += 1;
                            }
                          });

                          return (
                            <div
                              key={user.id}
                              draggable={true}
                              onDragStart={(e) => {
                                e.dataTransfer.setData('text/plain', JSON.stringify(user));
                                setDraggedStaff(user);
                              }}
                              onDragEnd={() => {
                                setDraggedStaff(null);
                                setDragOverStopId(null);
                              }}
                              onClick={() => toggleStaffOnStop(selectedStopIdForAllocation, user)}
                              className={`p-2.5 rounded-[5px] border transition cursor-grab active:cursor-grabbing flex items-center justify-between gap-2 select-none ${
                                isAssignedToCurrent
                                  ? 'bg-blue-50/90 border-[#0f3b7d] ring-1 ring-[#0f3b7d]/30 shadow-2xs'
                                  : assignedStopsCount > 0
                                  ? 'bg-emerald-50/60 border-emerald-300 shadow-2xs'
                                  : 'bg-slate-50/60 border-slate-100 hover:bg-white hover:border-slate-300 hover:shadow-2xs'
                              }`}
                              title="Kéo thả vào điểm dừng hoặc bấm để phân công"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <GripVertical className="w-4 h-4 text-slate-400 shrink-0 cursor-grab" />
                                <div
                                  className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 uppercase ${
                                    isAssignedToCurrent
                                      ? 'bg-[#0f3b7d] text-white'
                                      : assignedStopsCount > 0
                                      ? 'bg-emerald-700 text-white'
                                      : 'bg-slate-700 text-white'
                                  }`}
                                >
                                  {userName.charAt(0)}
                                </div>
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-slate-900 truncate">
                                    {userName}
                                  </p>
                                  <p className="text-[11px] text-slate-400 truncate">
                                    {[user.phone, user.email].filter(Boolean).join(' • ') || `@${user.username}`}
                                  </p>
                                </div>
                              </div>

                              <div className="shrink-0 flex items-center gap-1">
                                {isAssignedToCurrent ? (
                                  <span className="text-[10px] font-bold bg-[#0f3b7d] text-white px-2 py-0.5 rounded-[5px]">
                                    ✓ Đang gán
                                  </span>
                                ) : assignedStopsCount > 0 ? (
                                  <span className="text-[10px] font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-[5px]">
                                    Đã gán ({assignedStopsCount} điểm)
                                  </span>
                                ) : (
                                  <span className="text-[10px] font-medium bg-slate-100 text-slate-600 px-2 py-0.5 rounded-[5px]">
                                    {user.role === 'admin' || user.is_admin ? 'Admin' : 'CTV'}
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Footer Modal */}
            <div className="px-3.5 py-2.5 sm:px-6 sm:py-3.5 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setIsAllocationModalOpen(false);
                  setIsAutoAllocating(false);
                }}
                className="h-9 px-3 sm:px-4 rounded-[5px] border border-slate-300 text-slate-600 text-xs font-semibold hover:bg-slate-100 transition cursor-pointer shrink-0"
              >
                <span className="sm:hidden">Hủy</span>
                <span className="hidden sm:inline">Hủy bỏ</span>
              </button>

              <div className="flex items-center gap-2 justify-end">
                {isAutoAllocating ? (
                  <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                    {/* Khung S 1 2: Nền trắng, viền xanh, kích thước nhỏ gọn tinh tế */}
                    <div className="flex items-center gap-1.5 p-1 bg-white rounded-[5px] border border-blue-400 shadow-2xs overflow-x-auto max-w-[280px] sm:max-w-md">
                      {/* Điểm S */}
                      {selectedAllocationCampaign?.start_point && (
                        <div
                          className="flex items-center bg-white border border-blue-500 rounded-[4px] px-1.5 py-0.5 shrink-0"
                          title={`Điểm xuất phát [S]: ${selectedAllocationCampaign.start_point.name || 'Điểm bắt đầu'}`}
                        >
                          <span className="font-bold text-[11px] text-[#0f3b7d] mr-1 select-none">S:</span>
                          <input
                            type="number"
                            min="0"
                            max="50"
                            value={autoAllocCounts['START'] ?? ''}
                            onChange={(e) =>
                              setAutoAllocCounts((prev) => ({
                                ...prev,
                                START: e.target.value,
                              }))
                            }
                            className="w-7 h-5 text-center text-xs font-bold text-slate-800 bg-transparent focus:outline-none"
                            placeholder="0"
                          />
                        </div>
                      )}

                      {/* Các điểm 1, 2, ... */}
                      {(selectedAllocationCampaign?.destinations || []).map((dest: any, idx: number) => {
                        const stopKey = dest.school_id || dest.id || `STOP_${idx}`;
                        return (
                          <div
                            key={stopKey}
                            className="flex items-center bg-white border border-blue-500 rounded-[4px] px-1.5 py-0.5 shrink-0"
                            title={`Điểm dừng [${idx + 1}]: ${dest.name || `Trường ${idx + 1}`}`}
                          >
                            <span className="font-bold text-[11px] text-[#0f3b7d] mr-1 select-none">{idx + 1}:</span>
                            <input
                              type="number"
                              min="0"
                              max="50"
                              value={autoAllocCounts[stopKey] ?? ''}
                              onChange={(e) =>
                                setAutoAllocCounts((prev) => ({
                                  ...prev,
                                  [stopKey]: e.target.value,
                                }))
                              }
                              className="w-7 h-5 text-center text-xs font-bold text-slate-800 bg-transparent focus:outline-none"
                              placeholder="0"
                            />
                          </div>
                        );
                      })}
                    </div>

                    {/* Nút Xác nhận màu xanh */}
                    <button
                      type="button"
                      onClick={handleConfirmAutoAllocate}
                      className="h-8 px-3 rounded-[5px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 transition shadow-2xs cursor-pointer shrink-0"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Xác nhận</span>
                    </button>

                    {/* Nút Hủy màu đỏ */}
                    <button
                      type="button"
                      onClick={() => setIsAutoAllocating(false)}
                      className="h-8 px-2.5 rounded-[5px] bg-red-600 hover:bg-red-700 text-white text-xs font-bold flex items-center gap-1 transition shadow-2xs cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Hủy</span>
                    </button>
                  </div>
                ) : (
                  /* Nút Tự động (bên trái nút Lưu & Phân bổ) */
                  <button
                    type="button"
                    onClick={handleStartAutoAllocate}
                    disabled={!selectedAllocationCampaign}
                    title="Tự động phân bổ ngẫu nhiên nhân sự"
                    className="h-9 px-3.5 rounded-[5px] bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 transition shadow-2xs disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Tự động</span>
                  </button>
                )}

                {/* Nút Lưu & Phân bổ chuyến đi */}
                <button
                  type="button"
                  onClick={handleSaveAllocation}
                  disabled={savingAssignment || !selectedAllocationCampaign}
                  className="h-9 px-5 rounded-[5px] bg-[#0f3b7d] hover:bg-[#0c2f64] text-white text-xs font-bold transition shadow-xs disabled:opacity-50 flex items-center gap-2 cursor-pointer shrink-0"
                >
                  {savingAssignment ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>Đang lưu vào hệ thống...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4 shrink-0" />
                      <span className="sm:hidden">Lưu &amp; Phân bổ</span>
                      <span className="hidden sm:inline">Lưu &amp; Phân bổ chuyến đi</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
        </Portal>
      )}

      {/* ========================================================================= */}
      {/* MODAL XEM NHANH LỘ TRÌNH & BẢN ĐỒ TUYẾN ĐI ĐÃ PHÂN BỔ */}
      {/* ========================================================================= */}
      {viewingAllocatedTrip && (
        <Portal>
          <div className="fixed inset-0 z-[9999] flex items-start sm:items-center justify-center p-2 sm:p-5 bg-slate-900/60 backdrop-blur-xs">
            <div className="bg-white rounded-lg max-w-6xl w-full max-h-[96dvh] sm:max-h-[92dvh] flex flex-col shadow-2xl border border-slate-200 animate-slide-up overflow-hidden">
            {/* Header */}
            <div className="px-3.5 sm:px-6 py-3 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/80 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold shrink-0">
                  <Route className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm sm:text-base font-bold text-slate-900 leading-tight truncate">
                      {viewingAllocatedTrip.name}
                    </h3>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold whitespace-nowrap shrink-0">
                      Đã phân bổ
                    </span>
                  </div>
                  {(viewingAllocatedTrip.trip_code || viewingAllocatedTrip.deployed_trip_id) && (
                    <p className="text-[11px] text-slate-500 mt-0.5 font-mono truncate">
                      {viewingAllocatedTrip.trip_code || String(viewingAllocatedTrip.deployed_trip_id).slice(0, 8)}
                    </p>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setViewingAllocatedTrip(null)}
                className="p-1.5 sm:p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Banner tóm tắt đoàn & thời gian */}
            <div className="px-3.5 sm:px-6 py-2 bg-blue-50/60 border-b border-blue-100/80 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] sm:text-xs">
              <div className="flex items-center gap-1.5 text-[#0f3b7d] font-bold">
                <Calendar className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {formatDateDisplay(viewingAllocatedTrip.start_date) || 'Chưa định ngày'}
                  {viewingAllocatedTrip.end_date && viewingAllocatedTrip.end_date !== viewingAllocatedTrip.start_date
                    ? ` → ${formatDateDisplay(viewingAllocatedTrip.end_date)}`
                    : ''}
                </span>
              </div>

              <div className="flex items-center gap-1.5 text-slate-700">
                <Shield className="w-3.5 h-3.5 text-[#0f3b7d] shrink-0" />
                <span className="font-semibold">{viewingAllocatedTrip.team?.leader_name || 'Chưa có trưởng đoàn'}</span>
              </div>
            </div>

            {/* Body: Lộ trình & Bản đồ */}
            <div className="flex-1 overflow-y-auto p-5">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                {/* Cột trái: Lộ trình các điểm dừng */}
                <div className="lg:col-span-5 flex flex-col space-y-3">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-[5px] bg-slate-50 p-2 sm:p-2.5 border border-slate-100 text-center flex flex-col justify-center">
                      <span className="text-[9px] sm:text-[10px] uppercase text-slate-400 font-bold block whitespace-nowrap">Khoảng cách</span>
                      <span className="font-black text-blue-700 text-xs sm:text-sm mt-0.5 block whitespace-nowrap">
                        {viewingAllocatedTrip.estimated_distance_km ? `${viewingAllocatedTrip.estimated_distance_km} km` : '--'}
                      </span>
                    </div>
                    <div className="rounded-[5px] bg-slate-50 p-2 sm:p-2.5 border border-slate-100 text-center flex flex-col justify-center">
                      <span className="text-[9px] sm:text-[10px] uppercase text-slate-400 font-bold block whitespace-nowrap">Thời gian</span>
                      <span className="font-black text-slate-800 text-xs sm:text-sm mt-0.5 block truncate whitespace-nowrap">
                        {viewingAllocatedTrip.estimated_duration_text || (viewingAllocatedTrip.estimated_duration_minutes ? `${viewingAllocatedTrip.estimated_duration_minutes}p` : '--')}
                      </span>
                    </div>
                    <div className="rounded-[5px] bg-slate-50 p-2 sm:p-2.5 border border-slate-100 text-center flex flex-col justify-center">
                      <span className="text-[9px] sm:text-[10px] uppercase text-slate-400 font-bold block whitespace-nowrap">Số trường</span>
                      <span className="font-black text-slate-800 text-xs sm:text-sm mt-0.5 block whitespace-nowrap">
                        {viewingAllocatedTrip.destinations?.length || 0}
                      </span>
                    </div>
                  </div>

                  {/* Điểm xuất phát */}
                  {viewingAllocatedTrip.start_point && (() => {
                    const spInfo = getStartPointInfo(viewingAllocatedTrip.start_point);
                    const startDep =
                      viewingAllocatedTrip.start_point?.departure_time ||
                      viewingAllocatedTrip.start_point?.start_departure_time ||
                      viewingAllocatedTrip.destinations?.[0]?.start_departure_time ||
                      '07:30';
                    const cleanStartName = (spInfo?.name || 'Điểm xuất phát').replace(/\s*\(-?\d+\.\d+,\s*-?\d+\.\d+\)\s*$/, '');
                    const cleanStartAddr = spInfo?.address && !/^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(spInfo.address.trim()) ? spInfo.address : '';
                    return (
                      <div className="p-2.5 sm:p-3 rounded-lg bg-blue-50/70 border border-blue-100 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-7 h-7 rounded-lg bg-[#0f3b7d] text-white flex items-center justify-center text-xs font-bold shrink-0">
                            S
                          </span>
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900 text-xs truncate">
                              {cleanStartName}
                            </p>
                            {cleanStartAddr && (
                              <p className="text-[11px] text-slate-500 truncate mt-0.5">{cleanStartAddr}</p>
                            )}
                          </div>
                        </div>
                        <span className="text-[10px] font-bold bg-blue-100 text-[#0f3b7d] px-2 py-0.5 rounded-full flex items-center gap-1 shrink-0">
                          <Clock className="w-3 h-3" />
                          {startDep}
                        </span>
                      </div>
                    );
                  })()}

                  {/* Danh sách trường */}
                  <div className="flex-1 overflow-y-auto space-y-2 max-h-[380px] pr-1">
                    {viewingAllocatedTrip.destinations && viewingAllocatedTrip.destinations.length > 0 ? (() => {
                      const allocSchedule = computeFallbackSchedule(
                        viewingAllocatedTrip.destinations,
                        viewingAllocatedTrip.start_point
                      );
                      return viewingAllocatedTrip.destinations.map((d: any, idx: number) => {
                        const sched = allocSchedule[idx] || {};
                        const arrTime = d.preferred_visit_time || d.preferred_time || d.estimated_arrival_time || sched.arrTime;
                        const stayMins = d.visit_duration_minutes !== undefined ? Number(d.visit_duration_minutes) : 0;
                        const depTime = stayMins === 0 ? '' : (d.departure_time || sched.depTime || (arrTime ? calculateDepartureTime(arrTime, stayMins) : ''));
                        const isFixed = Boolean(d.preferred_visit_time || d.preferred_time);
                        return (
                          <div
                            key={idx}
                            className="p-2.5 rounded-[5px] border border-slate-200/80 bg-white flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="w-6 h-6 rounded-[5px] bg-emerald-100 text-emerald-800 flex items-center justify-center text-xs font-bold shrink-0">
                                {idx + 1}
                              </span>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <p className="font-bold text-slate-900 truncate">{d.name}</p>
                                  {arrTime && (
                                    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-[5px] shrink-0 inline-flex items-center gap-1 border ${
                                      isFixed
                                        ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                        : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    }`}>
                                      <Clock className={`w-2.5 h-2.5 ${isFixed ? 'text-indigo-600' : 'text-emerald-600'}`} />
                                      {stayMins === 0 ? `Dự kiến đến ${arrTime}` : `Đến ${arrTime}${depTime ? ` · Rời ${depTime}` : ''} (${stayMins}p)`}
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-slate-400 truncate mt-0.5">{d.address || 'Chưa có địa chỉ'}</p>
                              </div>
                            </div>
                            {(d.distance_text || d.duration_text) && (
                              <div className="text-right shrink-0">
                                <span className="text-[10px] font-bold text-blue-700 block">{d.distance_text}</span>
                                <span className="text-[9px] text-slate-400 block">~ {d.duration_text}</span>
                              </div>
                            )}
                          </div>
                        );
                      });
                    })() : (
                      <div className="p-4 text-center text-xs text-slate-400">Không có trường học nào</div>
                    )}
                  </div>
                </div>

                {/* Cột phải: Bản đồ tuyến đường */}
                <div className="lg:col-span-7 h-[260px] sm:h-[340px] lg:h-[460px] rounded-[5px] overflow-hidden border border-slate-200 shadow-2xs">
                  <CampaignRouteMap
                    startPoint={
                      viewingAllocatedTrip.start_point ||
                      campaigns.find((c) => c.id === viewingAllocatedTrip.campaign_id || c._id === viewingAllocatedTrip.campaign_id)?.start_point
                    }
                    destinations={
                      (viewingAllocatedTrip.destinations && viewingAllocatedTrip.destinations.length > 0)
                        ? viewingAllocatedTrip.destinations
                        : (campaigns.find((c) => c.id === viewingAllocatedTrip.campaign_id || c._id === viewingAllocatedTrip.campaign_id)?.destinations || [])
                    }
                    routeGeometry={
                      viewingAllocatedTrip.route_geometry && viewingAllocatedTrip.route_geometry.length > 1
                        ? viewingAllocatedTrip.route_geometry
                        : (() => {
                            const pCamp = campaigns.find(
                              (c) => c.id === viewingAllocatedTrip.campaign_id || c._id === viewingAllocatedTrip.campaign_id
                            );
                            return pCamp?.route_geometry && pCamp.route_geometry.length > 1
                              ? pCamp.route_geometry
                              : undefined;
                          })()
                    }
                  />
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 py-3.5 border-t border-slate-100 bg-slate-50 flex items-center justify-between shrink-0">
              <button
                type="button"
                onClick={() => setViewingAllocatedTrip(null)}
                className="px-4 py-2 rounded-[5px] border border-slate-300 text-slate-600 text-xs font-semibold hover:bg-slate-100 transition cursor-pointer"
              >
                Đóng
              </button>

              <div className="flex items-center gap-2">
                {Boolean(tripReportMap[viewingAllocatedTrip.deployed_trip_id || viewingAllocatedTrip.id]) && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetCampId = viewingAllocatedTrip.campaign_id || viewingAllocatedTrip.id;
                      setViewingAllocatedTrip(null);
                      navigate(`/reports/summary/${targetCampId}`);
                    }}
                    className="px-3.5 py-2 rounded-[5px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                    title="Xem báo cáo tổng hợp của chiến dịch"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>Báo cáo tổng hợp</span>
                  </button>
                )}

                {viewingAllocatedTrip.status !== 'completed' && (
                  <button
                    type="button"
                    onClick={() => {
                      const camp = viewingAllocatedTrip;
                      setViewingAllocatedTrip(null);
                      openAllocationModal(camp);
                    }}
                    className="w-9 h-9 rounded-lg bg-[#0f3b7d] hover:bg-[#0c2f64] text-white transition shadow-xs flex items-center justify-center cursor-pointer shrink-0"
                    title="Chỉnh sửa phân bổ"
                  >
                    <Edit className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
        </Portal>
      )}

      {/* Modal Khảo Sát & Mã QR Tuyển Sinh */}
      {surveyModalCampaign && (
        <CampaignSurveyModal
          campaign={surveyModalCampaign}
          onClose={() => setSurveyModalCampaign(null)}
        />
      )}
    </div>
  );
}
