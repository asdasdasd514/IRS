import React, { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  History,
  Search,
  Route,
  Clock,
  Users,
  X,
  Eye,
  Navigation,
  RefreshCw,
  Building2,
  Filter,
} from 'lucide-react';
import { visitApi, campaignApi, schoolApi } from '../../../services/api';
import { formatDateTime } from '../../../utils/formatters';
import { Portal } from '../../../components/common/Portal';
import { SearchableSelect } from '../../../components/common/SearchableSelect';
import { MobileAccordionList } from '../../../components/MobileAccordionList/MobileAccordionList';

export const AdminVisitsPage: React.FC = () => {
  // Filter states
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedSchoolId, setSelectedSchoolId] = useState('');
  const [selectedCampaignId, setSelectedCampaignId] = useState('');
  const [selectedYear, setSelectedYear] = useState('');
  const [showMobileFilters, setShowMobileFilters] = useState(false);

  // Detail Modal state
  const [selectedVisitDetail, setSelectedVisitDetail] = useState<any | null>(null);

  // Queries
  const { data: schools = [] } = useQuery({
    queryKey: ['schools-for-visits'],
    queryFn: () => schoolApi.getAll(),
  });

  const { data: campaigns = [] } = useQuery({
    queryKey: ['campaigns-for-visits'],
    queryFn: () => campaignApi.getAll(),
  });

  // Global stats query
  const { data: globalStatsData, refetch: refetchGlobalStats } = useQuery({
    queryKey: ['visits-global-stats'],
    queryFn: () => visitApi.getVisits({ limit: 1 }),
  });

  // Main visits list query
  const {
    data: visitsData,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: [
      'visits-list',
      selectedSchoolId,
      selectedCampaignId,
      searchTerm,
    ],
    queryFn: () =>
      visitApi.getVisits({
        school_id: selectedSchoolId || undefined,
        campaign_id: selectedCampaignId || undefined,
        search: searchTerm.trim() || undefined,
        limit: 200,
      }),
    placeholderData: (previousData) => previousData,
  });

  const visitsList = visitsData?.items || [];
  const availableYears = useMemo(() => {
    const years = new Set<string>([String(new Date().getFullYear())]);
    visitsList.forEach((v: any) => {
      const raw = v.visit_date || v.visited_at || v.created_at;
      if (raw) {
        const d = new Date(raw);
        if (!isNaN(d.getTime())) years.add(String(d.getFullYear()));
      }
    });
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [visitsList]);

  const filteredVisits = useMemo(() => {
    if (!selectedYear) return visitsList;
    return visitsList.filter((v: any) => {
      const raw = v.visit_date || v.visited_at || v.created_at;
      if (!raw) return false;
      const d = new Date(raw);
      return !isNaN(d.getTime()) && String(d.getFullYear()) === selectedYear;
    });
  }, [visitsList, selectedYear]);
  const stats = globalStatsData?.stats || visitsData?.stats || {
    total_visits: 0,
    total_schools: 0,
    total_trips: 0,
    total_images: 0,
  };

  const getStaffSummary = (visit: any): string => {
    const rawParts = [
      ...(visit?.leader_name ? [String(visit.leader_name)] : []),
      ...(visit?.members_names ? String(visit.members_names).split(/[,;|]+/) : []),
    ]
      .map((s) => s.trim())
      .filter(Boolean);
    const unique = Array.from(new Set(rawParts));
    return unique.join(', ');
  };

  return (
    <div className="space-y-6 animate-fade-in pb-12">
      {/* Top Header */}
      <div className="bg-white px-3 py-2.5 sm:px-5 sm:py-4 rounded-lg border border-slate-200/80 shadow-xs flex items-center justify-between gap-2.5 sm:gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-[#0f3b7d] text-white flex items-center justify-center shadow-xs shrink-0">
              <History className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-[15px] sm:text-xl font-bold text-slate-900 tracking-tight leading-snug">
                <span className="sm:hidden">Lịch sử Tham quan</span>
                <span className="hidden sm:inline">Quản lý Lịch Sử Tham Quan</span>
              </h1>
              <p className="hidden sm:block text-xs text-slate-500 mt-0.5">
                Theo dõi tất cả lượt check-in thực tế và nhật ký tiếp xúc tại các điểm trường
              </p>
            </div>
          </div>
        </div>

        {/* Action buttons */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              refetch();
              refetchGlobalStats();
            }}
            disabled={isLoading}
            className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 transition shadow-xs cursor-pointer"
            title="Làm mới dữ liệu"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-[#0f3b7d]' : ''}`} />
          </button>
        </div>
      </div>

      {/* KPI Stats Cards */}
      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        {/* Card 1: Tổng lượt ghé */}
        <div className="bg-white rounded-lg border border-slate-200/80 p-2.5 sm:p-5 shadow-xs flex flex-col sm:flex-row items-center sm:items-center gap-1.5 sm:gap-4 text-center sm:text-left">
          <div className="w-8 h-8 sm:w-12 sm:h-12 rounded-lg bg-blue-50 text-[#0f3b7d] flex items-center justify-center shrink-0">
            <History className="w-4 h-4 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] sm:text-xs font-semibold uppercase tracking-wider text-slate-400 block truncate">
              Lượt ghé
            </span>
            <div className="text-base sm:text-2xl font-black text-slate-900 mt-0.5">
              {stats.total_visits.toLocaleString('vi-VN')}
            </div>
            <span className="hidden sm:block text-[11px] text-slate-500">Check-in thực tế các chuyến đi</span>
          </div>
        </div>

        {/* Card 2: Điểm trường đã tới */}
        <div className="bg-white rounded-lg border border-slate-200/80 p-2.5 sm:p-5 shadow-xs flex flex-col sm:flex-row items-center sm:items-center gap-1.5 sm:gap-4 text-center sm:text-left">
          <div className="w-8 h-8 sm:w-12 sm:h-12 rounded-lg bg-purple-50 text-purple-700 flex items-center justify-center shrink-0">
            <Building2 className="w-4 h-4 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] sm:text-xs font-semibold uppercase tracking-wider text-slate-400 block truncate">
              Điểm trường
            </span>
            <div className="text-base sm:text-2xl font-black text-slate-900 mt-0.5">
              {stats.total_schools.toLocaleString('vi-VN')}
            </div>
            <span className="hidden sm:block text-[11px] text-slate-500">Đã cập nhật tự động lượt đến</span>
          </div>
        </div>

        {/* Card 3: Chuyến đi đã triển khai */}
        <div className="bg-white rounded-lg border border-slate-200/80 p-2.5 sm:p-5 shadow-xs flex flex-col sm:flex-row items-center sm:items-center gap-1.5 sm:gap-4 text-center sm:text-left">
          <div className="w-8 h-8 sm:w-12 sm:h-12 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
            <Route className="w-4 h-4 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] sm:text-xs font-semibold uppercase tracking-wider text-slate-400 block truncate">
              <span className="sm:hidden">Chuyến đi</span>
              <span className="hidden sm:inline">Chuyến đi đã triển khai</span>
            </span>
            <div className="text-base sm:text-2xl font-black text-slate-900 mt-0.5">
              {stats.total_trips.toLocaleString('vi-VN')}
            </div>
            <span className="hidden sm:block text-[11px] text-slate-500">Đoàn tuyển sinh các khu vực</span>
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white rounded-[5px] border border-slate-200/80 p-2.5 sm:p-4 shadow-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
          {/* Tìm kiếm + nút Lọc mobile */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Tìm theo trường, nội dung, cán bộ..."
                className="w-full pl-9 pr-3 py-2 rounded-[5px] border border-slate-200 text-xs sm:text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:border-[#0f3b7d] transition bg-white"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowMobileFilters((prev) => !prev)}
              className={`sm:hidden px-3 py-2 rounded-[5px] border text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer transition ${
                showMobileFilters || selectedSchoolId || selectedCampaignId || selectedYear
                  ? 'bg-blue-50 border-[#0f3b7d] text-[#0f3b7d]'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>Lọc</span>
            </button>
          </div>

          {/* Lọc theo Điểm trường */}
          <div className={showMobileFilters ? 'block' : 'hidden sm:block'}>
            <SearchableSelect
              value={selectedSchoolId}
              onChange={setSelectedSchoolId}
              clearValue=""
              placeholder={`Tất cả điểm trường (${schools.length})`}
              searchPlaceholder="Tìm điểm trường..."
              options={[
                { value: '', label: `Tất cả điểm trường (${schools.length})` },
                ...schools.map((s: any) => ({ value: s.id || s._id, label: s.name })),
              ]}
              buttonClassName="py-2 text-xs sm:text-sm"
            />
          </div>

          {/* Lọc theo Chiến dịch */}
          <div className={showMobileFilters ? 'block' : 'hidden sm:block'}>
            <SearchableSelect
              value={selectedCampaignId}
              onChange={setSelectedCampaignId}
              clearValue=""
              placeholder={`Tất cả chiến dịch (${campaigns.length})`}
              searchPlaceholder="Tìm chiến dịch..."
              options={[
                { value: '', label: `Tất cả chiến dịch (${campaigns.length})` },
                ...campaigns.map((c: any) => ({ value: c.id || c._id, label: c.name })),
              ]}
              buttonClassName="py-2 text-xs sm:text-sm"
            />
          </div>

          {/* Lọc theo Năm */}
          <div className={`${showMobileFilters ? 'flex' : 'hidden sm:flex'} items-center gap-2`}>
            <select
              aria-label="Lọc theo năm"
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              className="w-full py-2 px-3 rounded-[5px] border border-slate-200 text-xs sm:text-sm text-slate-700 bg-white focus:outline-none focus:border-[#0f3b7d] transition cursor-pointer"
            >
              <option value="">Tất cả năm</option>
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  Năm {yr}
                </option>
              ))}
            </select>

            {(selectedSchoolId || selectedCampaignId || selectedYear || searchTerm) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedSchoolId('');
                  setSelectedCampaignId('');
                  setSelectedYear('');
                  setSearchTerm('');
                }}
                title="Xóa tất cả bộ lọc"
                className="px-2.5 py-2 bg-red-50 text-red-600 border border-red-200 rounded-[5px] text-xs font-bold hover:bg-red-100 transition whitespace-nowrap cursor-pointer flex items-center gap-1 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                <span>Xóa</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* TABLE DATA LIST */}
      <div className="bg-white rounded-[5px] border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="md:hidden">
          {isLoading ? (
            <div className="py-10 text-center text-slate-400">
              <div className="w-7 h-7 border-2 border-slate-300 border-t-[#0f3b7d] rounded-full animate-spin mx-auto mb-2" />
              <span className="text-xs">Đang tải danh sách lịch sử tham quan...</span>
            </div>
          ) : (
            <MobileAccordionList
              items={filteredVisits}
              getKey={(visit: any, idx: number) => visit.id || idx}
              emptyText="Không tìm thấy lượt tham quan nào phù hợp"
              className="border-0 rounded-none"
              renderSummary={(visit: any) => ({
                title: visit.school_name || 'Điểm trường',
                subtitle: `${formatDateTime(visit.visit_date) || 'Chưa có'} • ${visit.trip_name || visit.campaign_name || 'Chuyến đi'}`,
              })}
              renderDetails={(visit: any) => {
                const staffStr = getStaffSummary(visit);
                return (
                  <div className="space-y-2 text-xs">
                    {staffStr && (
                      <div className="flex items-center gap-1.5 text-slate-700">
                        <Users className="w-3.5 h-3.5 text-[#0f3b7d] shrink-0" />
                        <span className="font-medium truncate">{staffStr}</span>
                      </div>
                    )}
                    {visit.visit_content && (
                      <p className="text-slate-600 line-clamp-2 leading-relaxed">
                        {visit.visit_content}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedVisitDetail(visit)}
                      className="w-full py-2 bg-[#0f3b7d] text-white rounded-[5px] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Xem chi tiết</span>
                    </button>
                  </div>
                );
              }}
            />
          )}
        </div>
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-100 text-slate-800 font-bold border-b border-slate-200 text-left">
                <th className="py-3 px-3 text-center w-12">STT</th>
                <th className="py-3 px-3 w-36">Thời Gian Ghé</th>
                <th className="py-3 px-3 w-56">Điểm Trường</th>
                <th className="py-3 px-3 w-48">Chuyến Đi / Đợt</th>
                <th className="py-3 px-3 w-52">Đoàn Tuyển Sinh</th>
                <th className="py-3 px-3">Nội Dung Thực Địa</th>
                <th className="py-3 px-3 text-center w-24">Thao Tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    <div className="w-7 h-7 border-2 border-slate-300 border-t-[#0f3b7d] rounded-full animate-spin mx-auto mb-2" />
                    Đang tải danh sách lịch sử tham quan...
                  </td>
                </tr>
              ) : filteredVisits.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    <History className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <p className="font-semibold text-slate-600">Không tìm thấy lượt tham quan nào phù hợp</p>
                    <p className="text-[11px] text-slate-400 mt-1">
                      Thử điều chỉnh lại bộ lọc tìm kiếm.
                    </p>
                  </td>
                </tr>
              ) : (
                filteredVisits.map((visit, idx) => (
                  <tr key={visit.id || idx} className="hover:bg-slate-50/80 transition group">
                    <td className="py-3 px-3 text-center font-bold text-slate-400">
                      {idx + 1}
                    </td>

                    <td className="py-3 px-3 text-slate-600">
                      <div className="flex items-center gap-1 font-medium text-[11px]">
                        <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>
                          {formatDateTime(visit.visit_date) || 'Chưa có thông tin'}
                        </span>
                      </div>
                    </td>

                    <td className="py-3 px-3">
                      <span className="font-bold text-slate-900 block text-xs">
                        {visit.school_name}
                      </span>
                      {visit.school_address && (
                        <span className="text-[11px] text-slate-400 block truncate max-w-xs mt-0.5">
                          {visit.school_address}
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-3">
                      <span className="font-bold text-xs text-[#0f3b7d] flex items-center gap-1">
                        <Navigation className="w-3 h-3 text-[#0f3b7d] shrink-0" />
                        <span className="truncate">{visit.trip_name || visit.campaign_name || 'Chuyến đi'}</span>
                      </span>
                      {visit.campaign_name && visit.campaign_name !== visit.trip_name && (
                        <span className="text-[10px] text-slate-400 block truncate mt-0.5">
                          {visit.campaign_name}
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-3 text-slate-600 text-xs">
                      {(() => {
                        const staffStr = getStaffSummary(visit);
                        return staffStr ? (
                          <div className="flex items-start gap-1.5 text-[11px] text-slate-700 font-medium">
                            <Users className="w-3.5 h-3.5 text-[#0f3b7d] shrink-0 mt-0.5" />
                            <span className="line-clamp-2 max-w-[190px]">{staffStr}</span>
                          </div>
                        ) : (
                          <span className="text-slate-400 italic text-[11px]">Đoàn công tác</span>
                        );
                      })()}
                    </td>

                    <td className="py-3 px-3 max-w-xs">
                      <p
                        className="text-slate-800 leading-relaxed font-normal line-clamp-2 text-xs"
                        title={visit.visit_content}
                      >
                        {visit.visit_content}
                      </p>
                    </td>

                    <td className="py-3 px-3 text-center">
                      <div className="flex items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedVisitDetail(visit)}
                          className="px-2.5 py-1.5 rounded-[5px] bg-[#0f3b7d] hover:bg-[#0c2f64] text-white text-[11px] font-bold flex items-center gap-1 transition shadow-2xs cursor-pointer"
                          title="Xem chi tiết lượt tham quan & tư liệu thực địa"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Xem</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL CHI TIẾT LƯỢT THAM QUAN & TƯ LIỆU */}
      {selectedVisitDetail && (
        <Portal>
          <div
            className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in"
            onClick={() => setSelectedVisitDetail(null)}
          >
            <div
              className="bg-white rounded-xl shadow-2xl max-w-xl w-full max-h-[88dvh] overflow-hidden flex flex-col border border-slate-200"
              onClick={(e) => e.stopPropagation()}
            >
            {/* Modal Header */}
            <div className="px-4 py-3 sm:px-5 sm:py-4 bg-white border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-blue-50 text-[#0f3b7d] border border-blue-100 flex items-center justify-center shrink-0">
                  <History className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                    Chi Tiết Lượt Tham Quan
                  </h3>
                  <p className="text-[11px] text-slate-500 font-medium truncate">
                    {selectedVisitDetail.school_name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedVisitDetail(null)}
                className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg cursor-pointer transition hover:bg-slate-100 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 sm:p-5 overflow-y-auto space-y-3 text-xs text-slate-700 bg-slate-50/40">
              <div className="bg-white rounded-lg border border-slate-200/80 p-3.5 sm:p-4 space-y-3 shadow-2xs">
                <div className="flex items-center gap-2 pb-2.5 border-b border-slate-100">
                  <Building2 className="w-4 h-4 text-[#0f3b7d] shrink-0" />
                  <span className="font-bold text-sm text-slate-900">
                    {selectedVisitDetail.school_name}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="bg-slate-50/80 p-2.5 rounded-[5px] border border-slate-100">
                    <span className="text-slate-400 font-bold block text-[10px] uppercase mb-0.5">Địa chỉ</span>
                    <span className="text-slate-700 font-medium">{selectedVisitDetail.school_address || 'Chưa có thông tin'}</span>
                  </div>
                  <div className="bg-slate-50/80 p-2.5 rounded-[5px] border border-slate-100">
                    <span className="text-slate-400 font-bold block text-[10px] uppercase mb-0.5">Thời gian ghé thăm</span>
                    <span className="text-slate-800 font-bold flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-[#0f3b7d]" />
                      <span>{formatDateTime(selectedVisitDetail.visit_date) || 'Chưa có thông tin'}</span>
                    </span>
                  </div>
                  <div className="bg-slate-50/80 p-2.5 rounded-[5px] border border-slate-100">
                    <span className="text-slate-400 font-bold block text-[10px] uppercase mb-0.5">Chiến dịch</span>
                    <span className="text-slate-700 font-medium">{selectedVisitDetail.campaign_name || 'Chiến dịch tuyển sinh'}</span>
                  </div>
                  <div className="bg-slate-50/80 p-2.5 rounded-[5px] border border-slate-100">
                    <span className="text-slate-400 font-bold block text-[10px] uppercase mb-0.5">Chuyến đi / Đợt</span>
                    <span className="text-[#0f3b7d] font-bold block">{selectedVisitDetail.trip_name || selectedVisitDetail.trip_code || 'Chuyến đi'}</span>
                    {selectedVisitDetail.trip_code && selectedVisitDetail.trip_code !== selectedVisitDetail.trip_name && (
                      <code className="inline-block mt-1 px-1.5 py-0.5 rounded bg-blue-50 text-[#0f3b7d] border border-blue-200 text-[10px] font-semibold">
                        Mã chuyến: {selectedVisitDetail.trip_code}
                      </code>
                    )}
                  </div>
                  <div className="sm:col-span-2 bg-slate-50/80 p-2.5 rounded-[5px] border border-slate-100">
                    <span className="text-slate-400 font-bold block text-[10px] uppercase mb-1">Đoàn công tác</span>
                    <div className="flex flex-wrap gap-1.5">
                      {(getStaffSummary(selectedVisitDetail)
                        ? getStaffSummary(selectedVisitDetail).split(', ')
                        : ['Đoàn công tác tuyển sinh']
                      ).map((name, sIdx) => (
                        <span
                          key={sIdx}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-[#0f3b7d] border border-blue-200 text-[11px] font-semibold"
                        >
                          <Users className="w-3 h-3" />
                          {name}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="pt-1">
                  <span className="text-slate-400 font-bold block text-[10px] uppercase mb-1">Nội dung ghi nhận</span>
                  <p className="text-slate-800 leading-relaxed whitespace-pre-wrap bg-slate-50 p-2.5 rounded-[5px] border border-slate-200/80">
                    {selectedVisitDetail.visit_content}
                  </p>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end">
              <button
                type="button"
                onClick={() => setSelectedVisitDetail(null)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-lg text-xs transition cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
        </Portal>
      )}
    </div>
  );
};

export default AdminVisitsPage;
