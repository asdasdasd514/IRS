import React, { useState, useEffect } from 'react';
import { X, Navigation, ExternalLink, Pencil } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Waypoint } from '../../types';
import { waypointDetailApi, visitLogApi, ticketApi } from '../../services/api';
import { getGoogleMapsPlaceUrl } from '../../utils/navigation';
import { computeGroupedTicketTotal, computeSingleWaypointTickets } from '../../utils/ticketCounts';
import { DetailTab } from './DetailTab';
import { VisitLogTab } from './VisitLogTab';
import { TicketTab } from './TicketTab';
import { Portal } from '../common/Portal';
import { useAppStore } from '../../store/useAppStore';

interface WaypointInfoModalProps {
  waypoint: Waypoint | null;
  isOpen: boolean;
  readOnly?: boolean;
  contextMode?: 'trip' | 'school';
  onClose: () => void;
  onEditSchool?: (schoolId: string) => void;
}

type TabType = 'detail' | 'visits' | 'tickets';

export const WaypointInfoModal: React.FC<WaypointInfoModalProps> = ({
  waypoint,
  isOpen,
  readOnly = false,
  contextMode = 'trip',
  onClose,
  onEditSchool,
}) => {
  const [activeTab, setActiveTab] = useState<TabType>('detail');
  const queryClient = useQueryClient();
  const user = useAppStore((state) => state.user);
  const isAdmin = Boolean(user?.is_admin || user?.role === 'admin');
  const effectiveReadOnly = readOnly || !isAdmin;
  // Khi đang triển khai chuyến đi (chưa hoàn thành), cả CTV lẫn Admin đều có thể nhập bổ sung số lượng phiếu khảo sát
  const canAddManualTickets = contextMode === 'trip' && !readOnly;

  // Quán ăn / điểm dừng chân không hiển thị modal này
  const isRestStop = waypoint?.type === 'REST_STOP';

  // Fetch data for all 3 parts
  const { data: detail, isLoading: detailLoading } = useQuery({
    queryKey: ['waypoint-detail', waypoint?.id],
    queryFn: () => waypointDetailApi.get(waypoint!.id),
    enabled: !!waypoint && !isRestStop && isOpen,
  });

  // Chỉ SCHOOL (không phải Địa điểm khác) mới có tab Phiếu
  const resolvedLocationType = String(
    (waypoint as any)?.location_type ||
    (waypoint as any)?.school?.location_type ||
    (detail as any)?.location_type ||
    ''
  ).toLowerCase();
  const isOtherLocation = resolvedLocationType === 'other';
  const showTicketsTab = Boolean(waypoint && waypoint.type === 'SCHOOL' && !isOtherLocation);

  const { data: visitLogs = [], isLoading: logsLoading } = useQuery({
    queryKey: ['visit-logs', waypoint?.id],
    queryFn: () => visitLogApi.getAll(waypoint!.id),
    enabled: !!waypoint && !isRestStop && isOpen,
  });

  const { data: tickets = [], isLoading: ticketsLoading } = useQuery({
    queryKey: ['tickets', waypoint?.id],
    queryFn: () => ticketApi.getAll(waypoint!.id),
    enabled: !!waypoint && !isRestStop && !isOtherLocation && isOpen,
  });

  const handleTabChange = (tab: TabType) => {
    setActiveTab(tab);
  };

  const invalidateAll = () => {
    if (waypoint) {
      queryClient.invalidateQueries({ queryKey: ['waypoint-detail', waypoint.id] });
      queryClient.invalidateQueries({ queryKey: ['visit-logs', waypoint.id] });
      queryClient.invalidateQueries({ queryKey: ['tickets', waypoint.id] });
    }
    queryClient.invalidateQueries({ queryKey: ['trip'] });
    queryClient.invalidateQueries({ queryKey: ['trips'] });
    queryClient.invalidateQueries({ queryKey: ['reports'] });
    queryClient.invalidateQueries({ queryKey: ['schools'] });
  };

  const tabTicketCount = React.useMemo(() => {
    const scoped =
      contextMode === 'trip'
        ? tickets.filter((t) => t.is_current_waypoint !== false)
        : tickets;
    return contextMode === 'trip'
      ? computeSingleWaypointTickets(scoped)
      : computeGroupedTicketTotal(scoped);
  }, [tickets, contextMode]);

  useEffect(() => {
    if (isOpen && !showTicketsTab && activeTab === 'tickets') {
      setActiveTab('detail');
    }
  }, [isOpen, showTicketsTab, activeTab]);

  if (!isOpen || !waypoint || isRestStop) return null;

  return (
    <Portal>
      <div className="fixed inset-0 z-[9999] bg-black bg-opacity-50 flex items-end sm:items-center sm:justify-center">
        <div className="bg-white w-full sm:max-w-3xl sm:rounded-lg rounded-t-lg max-h-[84dvh] flex flex-col animate-slide-up shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex-shrink-0 flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-3 p-3.5 sm:p-4 border-b border-slate-200">
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap min-w-0">
                <h2 className="text-base sm:text-xl font-bold text-slate-900 leading-snug">{waypoint.name}</h2>
                {waypoint.code && (
                  <span className="text-[10px] font-mono text-slate-600 bg-slate-100 px-2 py-0.5 rounded font-bold shrink-0">
                    {waypoint.code}
                  </span>
                )}
              </div>
              <div className="flex sm:hidden items-center gap-1 shrink-0">
                {isAdmin && onEditSchool && (
                  <button
                    type="button"
                    onClick={() => onEditSchool(waypoint.school_id || waypoint.id)}
                    className="p-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200/80 transition cursor-pointer"
                    title="Chỉnh sửa thông tin trường học & tọa độ"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                )}
                <button
                  onClick={onClose}
                  className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                  title="Đóng"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            {waypoint.address && (
              <p className="text-xs text-slate-500 mt-1 line-clamp-2">{waypoint.address}</p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {(waypoint.google_map_url || (waypoint.lat && waypoint.lng)) && (
              <a
                href={getGoogleMapsPlaceUrl({
                  google_map_url: waypoint.google_map_url || (detail as any)?.google_map_url,
                  notes: waypoint.notes || (detail as any)?.notes,
                  name: waypoint.name,
                  address: waypoint.address,
                  lat: waypoint.lat,
                  lng: waypoint.lng,
                })}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0f3b7d] hover:bg-[#0c2f64] text-white text-xs font-bold transition shadow-xs cursor-pointer"
                title="Mở Google Maps chỉ đường"
              >
                <Navigation className="w-3.5 h-3.5" />
                <span>Chỉ đường Google Maps</span>
                <ExternalLink className="w-3 h-3 opacity-70" />
              </a>
            )}
            {isAdmin && onEditSchool && (
              <button
                type="button"
                onClick={() => onEditSchool(waypoint.school_id || waypoint.id)}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200/80 text-xs font-bold transition shadow-xs cursor-pointer"
                title="Chỉnh sửa thông tin trường học & tọa độ"
              >
                <Pencil className="w-3.5 h-3.5 text-amber-700" />
                <span>Chỉnh sửa</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="hidden sm:inline-flex p-1.5 hover:bg-slate-100 rounded-lg text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
              title="Đóng"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex-shrink-0 flex border-b border-slate-200 bg-slate-50 text-xs sm:text-sm">
          <button
            onClick={() => handleTabChange('detail')}
            className={`flex-1 py-3 px-4 font-bold transition-colors cursor-pointer ${
              activeTab === 'detail'
                ? 'text-[#0f3b7d] border-b-2 border-[#0f3b7d] bg-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            📋 Chi tiết
          </button>
          <button
            onClick={() => handleTabChange('visits')}
            className={`flex-1 py-3 px-4 font-bold transition-colors cursor-pointer ${
              activeTab === 'visits'
                ? 'text-[#0f3b7d] border-b-2 border-[#0f3b7d] bg-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            🏫 Lịch sử ({visitLogs.length})
          </button>
          {showTicketsTab && (
            <button
              onClick={() => handleTabChange('tickets')}
              className={`flex-1 py-3 px-4 font-bold transition-colors cursor-pointer ${
                activeTab === 'tickets'
                  ? 'text-[#0f3b7d] border-b-2 border-[#0f3b7d] bg-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              🎫 Phiếu ({tabTicketCount})
            </button>
          )}
        </div>

        {/* Tab Content - Linh hoạt theo màn hình mobile và desktop */}
        <div className="flex-1 overflow-y-auto p-4 sm:min-h-[420px]">
          {activeTab === 'detail' && (
            <DetailTab
              waypoint={waypoint}
              waypointId={waypoint.id}
              detail={detail}
              isLoading={detailLoading}
              onUpdate={invalidateAll}
            />
          )}
          {activeTab === 'visits' && (
            <VisitLogTab
              waypointId={waypoint.id}
              logs={visitLogs}
              isLoading={logsLoading}
              readOnly={effectiveReadOnly}
              onUpdate={invalidateAll}
            />
          )}
          {activeTab === 'tickets' && showTicketsTab && (
            <TicketTab
              waypointId={waypoint.id}
              tickets={tickets}
              isLoading={ticketsLoading}
              readOnly={effectiveReadOnly}
              contextMode={contextMode}
              canAddManualTickets={canAddManualTickets}
              isAdmin={isAdmin}
              currentUserId={user?.id ? String(user.id) : ''}
              onUpdate={invalidateAll}
            />
          )}
        </div>
      </div>
    </div>
    </Portal>
  );
};
