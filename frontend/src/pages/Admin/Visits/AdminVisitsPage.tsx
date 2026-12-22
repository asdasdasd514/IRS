import React, { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  History,
  Search,
  Trash2,
  Route,
  Clock,
  UserCheck,
  Users,
  CheckCircle2,
  X,
  Eye,
  Navigation,
  RefreshCw,
  Building2,
  StickyNote,
  Filter,
} from 'lucide-react';
import { visitApi, campaignApi, schoolApi } from '../../../services/api';
import { formatDateTime } from '../../../utils/formatters';
import { Portal } from '../../../components/common/Portal';
import { SearchableSelect } from '../../../components/common/SearchableSelect';
import { useAppStore } from '../../../store/useAppStore';
import { MobileAccordionList } from '../../../components/MobileAccordionList/MobileAccordionList';

export const AdminVisitsPage: React.FC = () => {
  const user = useAppStore((state) => state.user);
  const isAdmin = Boolean(user?.is_admin || user?.role === 'admin');
  // Filter states
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedSchoolId, setSelectedSchoolId] = useState('');
  const [selectedCampaignId, setSelectedCampaignId] = useState('');
  const [selectedYear, setSelectedYear] = useState('');
  const [showMobileFilters, setShowMobileFilters] = useState(false);

  // Detail Modal state
  const [selectedVisitDetail, setSelectedVisitDetail] = useState<any | null>(null);

  // Toast
  const [toastMessage, setToastMessage] = useState<string | null>(null);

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

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // Delete Visit
  const handleDeleteVisit = async (visitId: string, isCheckin?: boolean) => {
    const confirmMsg = isCheckin
      ? 'Ẩn dòng check-in này khỏi Lịch sử tham quan? (Trạng thái đã check-in trên bản đồ vẫn được giữ nguyên)'
      : 'Bạn có chắc chắn muốn xóa lịch sử tham quan này?';
    if (!window.confirm(confirmMsg)) return;
    try {
      await visitApi.deleteVisit(visitId);
      showToast(isCheckin ? 'Đã ẩn dòng check-in khỏi lịch sử!' : 'Đã xóa lịch sử thành công!');
      refetch();
      refetchGlobalStats();
    } catch (err) {
      console.error('Error deleting visit:', err);
      alert('Không thể xóa bản ghi này hoặc bản ghi không tồn tại');
    }
  };

  return (
    <div className="space-y-6 animate-fade-in pb-12">
      {/* Toast thông báo */}
      {toastMessage && (
        <div className="fixed top-20 right-6 z-[9999] bg-emerald-600 text-white px-4 py-2.5 rounded-lg shadow-xl text-xs font-bold flex items-center gap-2 animate-bounce">
          <CheckCircle2 className="w-4 h-4 text-white" />
          <span>{toastMessage}</span>
        </div>
      )}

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
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-4">
        {/* Card 1: Tổng lượt ghé */}
        <div className="bg-white rounded-lg border border-slate-200/80 p-3 sm:p-5 shadow-xs flex items-center gap-2.5 sm:gap-4">
          <div className="w-9 h-9 sm:w-12 sm:h-12 rounded-lg bg-blue-50 text-[#0f3b7d] flex items-center justify-center shrink-0">
            <History className="w-4 h-4 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-400 block truncate">
              Tổng lượt ghé
            </span>
            <div className="text-lg sm:text-2xl font-black text-slate-900 mt-0.5">
              {stats.total_visits.toLocaleString('vi-VN')}
            </div>
            <span className="hidden sm:block text-[11px] text-slate-500">Check-in thực tế các chuyến đi</span>
          </div>
        </div>

        {/* Card 2: Điểm trường đã tới */}
        <div className="bg-white rounded-lg border border-slate-200/80 p-3 sm:p-5 shadow-xs flex items-center gap-2.5 sm:gap-4">
          <div className="w-9 h-9 sm:w-12 sm:h-12 rounded-lg bg-purple-50 text-purple-700 flex items-center justify-center shrink-0">
            <Building2 className="w-4 h-4 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-400 block truncate">
              Điểm trường
            </span>
            <div className="text-lg sm:text-2xl font-black text-slate-900 mt-0.5">
              {stats.total_schools.toLocaleString('vi-VN')}
            </div>
            <span className="hidden sm:block text-[11px] text-slate-500">Đã cập nhật tự động lượt đến</span>
          </div>
        </div>

        {/* Card 3: Chuyến đi đã triển khai */}
        <div className="col-span-2 sm:col-span-1 bg-white rounded-lg border border-slate-200/80 p-3 sm:p-5 shadow-xs flex items-center gap-2.5 sm:gap-4">
          <div className="w-9 h-9 sm:w-12 sm:h-12 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
            <Route className="w-4 h-4 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-400 block truncate">
              Chuyến đi đã triển khai
            </span>
            <div className="text-lg sm:text-2xl font-black text-slate-900 mt-0.5">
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
                subtitle: `${formatDateTime(visit.visit_date) || 'Chưa có'} • ${visit.trip_code || visit.trip_name || 'Chuyến đi'}`,
              })}
              renderDetails={(visit: any) => (
                <div className="space-y-1.5">
                  {visit.school_address && (
                    <div>
                      <span className="text-slate-500">Địa chỉ:</span> {visit.school_address}
                    </div>
                  )}
                  {visit.leader_name && (
                    <div>
                      <span className="text-slate-500">Đoàn:</span> {visit.leader_name}
                    </div>
                  )}
                  {visit.visit_content && (
                    <div>
                      <span className="text-slate-500">Nội dung:</span> {visit.visit_content}
                    </div>
                  )}
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setSelectedVisitDetail(visit)}
                      className="px-2.5 py-1 bg-[#0f3b7d] text-white rounded text-[11px] font-bold cursor-pointer"
                    >
                      Xem chi tiết
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => handleDeleteVisit(visit.id, visit.is_checkin)}
                        className="px-2.5 py-1 bg-red-50 text-red-600 border border-red-200 rounded text-[11px] font-bold cursor-pointer"
                      >
                        Xóa
                      </button>
                    )}
                  </div>
                </div>
              )}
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
                      <span className="font-bold text-xs text-[#0f3b7d] block flex items-center gap-1">
                        <Navigation className="w-3 h-3 text-[#0f3b7d] shrink-0" />
                        <span>{visit.trip_code || visit.trip_name || 'Chuyến đi'}</span>
                      </span>
                      {visit.campaign_name && (
                        <span className="text-[10px] text-slate-400 block truncate mt-0.5">
                          {visit.campaign_name}
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-3 text-slate-600 text-xs">
                      {visit.leader_name && (
                        <div className="flex items-center gap-1 font-medium text-[11px] text-slate-800">
                          <UserCheck className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                          <span>Trưởng đoàn: <strong>{visit.leader_name}</strong></span>
                        </div>
                      )}
                      {visit.members_names && (
                        <div className="flex items-center gap-1 text-[11px] text-slate-500 mt-0.5">
                          <Users className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                          <span className="truncate max-w-xs">{visit.members_names}</span>
                        </div>
                      )}
                      {!visit.leader_name && !visit.members_names && (
                        <span className="text-slate-400 italic text-[11px]">Đoàn công tác tuyển sinh</span>
                      )}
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
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => handleDeleteVisit(visit.id, visit.is_checkin)}
                            className="p-1.5 rounded-[5px] text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                            title={
                              visit.is_checkin
                                ? 'Ẩn dòng check-in khỏi lịch sử tham quan'
                                : 'Xóa nhật ký tham quan'
                            }
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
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
              className="bg-white rounded-lg shadow-2xl max-w-3xl w-full max-h-[90vh] overflow-hidden flex flex-col border border-slate-200"
              onClick={(e) => e.stopPropagation()}
            >
            {/* Modal Header */}
            <div className="p-4 sm:p-5 bg-white border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-blue-50 text-[#0f3b7d] border border-blue-100 flex items-center justify-center shrink-0">
                  <History className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
                    Chi Tiết Lượt Tham Quan & Tư Liệu
                  </h3>
                  <p className="text-xs text-slate-500 font-medium">
                    {selectedVisitDetail.school_name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedVisitDetail(null)}
                className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg cursor-pointer transition hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 sm:p-6 overflow-y-auto space-y-5 text-xs text-slate-700">
              {/* Thẻ 1: Thông tin chuyến thăm */}
              <div className="bg-slate-50 rounded-[5px] border border-slate-200/80 p-4 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2 pb-2.5 border-b border-slate-200">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-[#0f3b7d]" />
                    <span className="font-bold text-sm text-slate-900">
                      {selectedVisitDetail.school_name}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-slate-400 font-semibold block text-[11px]">ĐỊA CHỈ TRƯỜNG</span>
                    <span className="text-slate-700 font-medium">{selectedVisitDetail.school_address || 'Chưa có thông tin'}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-semibold block text-[11px]">THỜI GIAN GHÉ THĂM</span>
                    <span className="text-slate-700 font-medium flex items-center gap-1 mt-0.5">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      <span>{formatDateTime(selectedVisitDetail.visit_date) || 'Chưa có thông tin'}</span>
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-semibold block text-[11px]">CHIẾN DỊCH</span>
                    <span className="text-slate-700 font-medium">{selectedVisitDetail.campaign_name || 'Chiến dịch tuyển sinh'}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-semibold block text-[11px]">CHUYẾN ĐI / ĐỢT</span>
                    <span className="text-[#0f3b7d] font-bold">{selectedVisitDetail.trip_name || selectedVisitDetail.trip_code || 'Chuyến đi'}</span>
                  </div>
                  <div className="sm:col-span-2">
                    <span className="text-slate-400 font-semibold block text-[11px]">ĐOÀN CÔNG TÁC</span>
                    <div className="text-slate-700 mt-0.5">
                      <strong>Trưởng đoàn:</strong> {selectedVisitDetail.leader_name || 'Chưa phân công'}
                      {selectedVisitDetail.members_names && (
                        <span> | <strong>Thành viên:</strong> {selectedVisitDetail.members_names}</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="pt-2.5 border-t border-slate-200">
                  <span className="text-slate-400 font-semibold block text-[11px]">NỘI DUNG GHI NHẬN</span>
                  <p className="mt-1 text-slate-800 leading-relaxed font-normal whitespace-pre-wrap bg-white p-2.5 rounded-[5px] border border-slate-200">
                    {selectedVisitDetail.visit_content}
                  </p>
                </div>
              </div>

              {/* Thẻ 2: Ghi chú & Đánh giá thực địa tại trường trong chiến dịch */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-xs uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                    <StickyNote className="w-4 h-4 text-[#0f3b7d]" />
                    <span>Ghi chú & Đánh giá thực địa tại trường</span>
                    <span className="text-slate-400 font-normal">({selectedVisitDetail.school_notes?.length || 0} ghi chú)</span>
                  </h4>
                </div>

                {selectedVisitDetail.school_notes && selectedVisitDetail.school_notes.length > 0 ? (
                  <div className="space-y-2">
                    {selectedVisitDetail.school_notes.map((note: any, nIdx: number) => (
                      <div
                        key={note.id || nIdx}
                        className="p-3 bg-white rounded-[5px] border border-slate-200/80 shadow-2xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap text-[11px]">
                          <span className="font-bold text-slate-800">
                            {note.category || '📝 Ghi chú'}
                          </span>
                          <span className="text-slate-400">
                            {note.created_at ? new Date(note.created_at).toLocaleDateString('vi-VN') : ''}
                            {note.author_name ? ` • Bởi ${note.author_name}` : ''}
                          </span>
                        </div>
                        <p className="text-slate-700 leading-relaxed font-normal text-xs whitespace-pre-wrap">
                          {note.content}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-4 bg-slate-50 rounded-[5px] border border-slate-200 text-center text-slate-400 text-xs">
                    Chưa có ghi chú hoặc đánh giá thực địa bổ sung nào cho trường này trong chiến dịch.
                  </div>
                )}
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
