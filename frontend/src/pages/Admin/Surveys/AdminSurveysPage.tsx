import { useState, useEffect, useMemo } from 'react';
import {
  ClipboardCheck,
  Search,
  Building2,
  Users,
  Sparkles,
  FileSpreadsheet,
  RefreshCw,
  Phone,
  GraduationCap,
  Filter,
  X,
  ChevronLeft,
  ChevronRight,
  Eye,
  Camera,
} from 'lucide-react';
import { surveyApi } from '../../../services/api';
import { AnimatedCounter } from '../../../components/common/AnimatedCounter';
import { exportSurveysToExcel, buildSurveyExportPayload } from '../../../utils/surveyExcelExporter';
import { useGoogleConnected, exportAndOpenGoogleSheet } from '../../../utils/googleSheetsExport';
import { Portal } from '../../../components/common/Portal';
import { SearchableSelect } from '../../../components/common/SearchableSelect';
import { MobileAccordionList } from '../../../components/MobileAccordionList/MobileAccordionList';
import { PaperSurveyScanModal } from '../../../components/PaperSurveyScanModal';
import { formatDateTime } from '../../../utils/formatters';

export function AdminSurveysPage() {
  const googleConnected = useGoogleConnected();
  const [exportingSheet, setExportingSheet] = useState(false);
  const [showScanModal, setShowScanModal] = useState(false);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<{
    summary: {
      total_tickets: number;
      total_schools: number;
      top_majors: Array<{ major: string; count: number }>;
    };
    filters_meta: {
      campaigns: Array<{ id: string; name: string }>;
      schools: Array<{ id: string; name: string }>;
      majors: string[];
    };
    responses: any[];
  }>({
    summary: { total_tickets: 0, total_schools: 0, top_majors: [] },
    filters_meta: { campaigns: [], schools: [], majors: [] },
    responses: [],
  });

  // Thống kê tổng quan cố định toàn hệ thống (không bị đổi khi gõ tìm kiếm)
  const [globalSummary, setGlobalSummary] = useState<{
    total_tickets: number;
    total_schools: number;
    top_majors: Array<{ major: string; count: number }>;
  }>({ total_tickets: 0, total_schools: 0, top_majors: [] });

  // Filter states
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCampaign, setSelectedCampaign] = useState('all');
  const [selectedSchool, setSelectedSchool] = useState('all');
  const [selectedMajor, setSelectedMajor] = useState('all');
  const [selectedYear, setSelectedYear] = useState('all');
  const [showMobileFilters, setShowMobileFilters] = useState(false);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 15;

  // Selected item for detail view modal
  const [selectedTicket, setSelectedTicket] = useState<any | null>(null);

  const fetchSurveys = async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const res = await surveyApi.getAllSurveyResponses({
        campaign_id: selectedCampaign !== 'all' ? selectedCampaign : undefined,
        school_id: selectedSchool !== 'all' ? selectedSchool : undefined,
        major: selectedMajor !== 'all' ? selectedMajor : undefined,
        search: searchTerm.trim() ? searchTerm.trim() : undefined,
      });

      if (res && res.success) {
        if (res.summary && (res.summary.total_tickets > 0 || globalSummary.total_tickets === 0)) {
          setGlobalSummary(res.summary);
        }
        setData({
          summary: res.summary || { total_tickets: 0, total_schools: 0, top_majors: [] },
          filters_meta: res.filters_meta || { campaigns: [], schools: [], majors: [] },
          responses: res.responses || [],
        });
        if (!silent) setCurrentPage(1);
      }
    } catch (err) {
      console.error('Failed to fetch surveys:', err);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchSurveys(false);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchTerm, selectedCampaign, selectedSchool, selectedMajor]);

  // Tự động đồng bộ ngầm mỗi 10 giây khi đang mở trang Phiếu khảo sát
  useEffect(() => {
    const interval = setInterval(() => {
      fetchSurveys(true);
    }, 10000);
    return () => clearInterval(interval);
  }, [searchTerm, selectedCampaign, selectedSchool, selectedMajor]);

  // On-enter search
  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchSurveys(false);
  };

  const handleResetFilters = () => {
    setSearchTerm('');
    setSelectedCampaign('all');
    setSelectedSchool('all');
    setSelectedMajor('all');
    setSelectedYear('all');
  };

  const extractResponseYear = (r: any): string | null => {
    const raw = r.raw_date || r.submitted_at || r.created_at;
    if (!raw) return null;
    const str = String(raw).trim();
    // Hỗ trợ định dạng DD/MM/YYYY HH:MM hoặc DD/MM/YYYY
    const vnMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (vnMatch) return vnMatch[3];
    const isoMatch = str.match(/^(\d{4})-\d{2}-\d{2}/);
    if (isoMatch) return isoMatch[1];
    const d = new Date(str);
    return !isNaN(d.getTime()) ? String(d.getFullYear()) : null;
  };

  const availableYears = useMemo(() => {
    const years = new Set<string>([String(new Date().getFullYear())]);
    data.responses.forEach((r: any) => {
      const y = extractResponseYear(r);
      if (y) years.add(y);
    });
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [data.responses]);

  const filteredResponses = useMemo(() => {
    if (selectedYear === 'all') return data.responses;
    return data.responses.filter((r: any) => extractResponseYear(r) === selectedYear);
  }, [data.responses, selectedYear]);

  // Pagination calculation
  const totalPages = Math.ceil(filteredResponses.length / pageSize) || 1;
  const paginatedResponses = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredResponses.slice(start, start + pageSize);
  }, [filteredResponses, currentPage, pageSize]);

  const handleExport = async () => {
    let campaignLabel = '';
    if (selectedCampaign !== 'all') {
      const c = data.filters_meta.campaigns.find((item) => item.id === selectedCampaign);
      if (c) campaignLabel = c.name;
    }
    const label = campaignLabel || 'Toàn hệ thống';
    const exportList = filteredResponses;
    if (googleConnected) {
      try {
        setExportingSheet(true);
        const { title, headerRow, dataRows } = buildSurveyExportPayload(exportList, label);
        const todayLabel = new Date().toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
        await exportAndOpenGoogleSheet({
          file_name: `Khao_sat_tuyen_sinh_${label}_${todayLabel}`,
          sheet_title: title,
          headers: headerRow,
          rows: dataRows,
          campaign_name: label,
          date_label: todayLabel,
        });
      } catch {
        // Đã hiển thị thông báo lỗi trong helper
      } finally {
        setExportingSheet(false);
      }
      return;
    }
    await exportSurveysToExcel(exportList, label);
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Top Header */}
      <div className="bg-white px-3 py-3 sm:px-5 sm:py-4 rounded-xl border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-[#0f3b7d] text-white flex items-center justify-center shadow-xs shrink-0">
              <ClipboardCheck className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-[15px] sm:text-xl font-bold text-slate-900 tracking-tight leading-snug truncate">
                <span className="sm:hidden">Quản lý Khảo sát</span>
                <span className="hidden sm:inline">Quản lý Phiếu Khảo Sát</span>
              </h1>
              <p className="hidden sm:block text-xs text-slate-500 mt-0.5">
                Tổng hợp thông tin học sinh đăng ký nguyện vọng tuyển sinh qua mã QR tại các điểm trường
              </p>
            </div>
          </div>

          {/* Nút làm mới trên mobile đặt cùng hàng tiêu đề */}
          <button
            type="button"
            onClick={() => fetchSurveys(false)}
            disabled={loading}
            className="sm:hidden p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 transition shadow-xs cursor-pointer shrink-0"
            title="Làm mới dữ liệu"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-[#0f3b7d]' : ''}`} />
          </button>
        </div>

        {/* Action buttons */}
        <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowScanModal(true)}
            className="px-3 py-2 rounded-lg bg-[#0f3b7d] hover:bg-[#0c2f64] text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition shadow-xs cursor-pointer"
            title="Scan phiếu khảo sát giấy hoặc dán thông tin"
          >
            <Camera className="w-4 h-4" />
            <span>Scan phiếu</span>
          </button>

          <button
            type="button"
            onClick={() => fetchSurveys(false)}
            disabled={loading}
            className="hidden sm:inline-flex p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 transition shadow-xs cursor-pointer"
            title="Làm mới dữ liệu"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-[#0f3b7d]' : ''}`} />
          </button>

          <button
            type="button"
            onClick={handleExport}
            disabled={filteredResponses.length === 0 || exportingSheet}
            className="px-3 py-2 sm:px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition shadow-xs cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>
              {googleConnected
                ? (exportingSheet ? 'Đang mở...' : `Google Sheets (${filteredResponses.length})`)
                : `Xuất Excel (${filteredResponses.length})`}
            </span>
          </button>
        </div>
      </div>

      {/* KPI Stats Cards (Luôn hiển thị tổng toàn hệ thống cố định) */}
      {(() => {
        const displaySummary = globalSummary.total_tickets > 0 ? globalSummary : data.summary;
        return (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-4">
            {/* Card 1: Tổng số phiếu */}
            <div className="bg-white rounded-lg border border-slate-200/80 p-3 sm:p-5 shadow-xs card-interactive flex items-center gap-2.5 sm:gap-4 animate-fade-in-up delay-50">
              <div className="w-9 h-9 sm:w-12 sm:h-12 rounded-lg bg-gradient-to-tr from-blue-50 to-indigo-50 border border-blue-200/50 text-[#0f3b7d] flex items-center justify-center shrink-0 shadow-xs">
                <Users className="w-4 h-4 sm:w-6 sm:h-6 text-blue-600" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-400 block truncate">
                  Tổng số phiếu
                </span>
                <div className="text-lg sm:text-2xl font-black text-slate-900 mt-0.5">
                  <AnimatedCounter value={displaySummary.total_tickets} />
                </div>
                <span className="hidden sm:block text-[11px] text-slate-500">100% học sinh quét QR online</span>
              </div>
            </div>

            {/* Card 2: Số điểm trường */}
            <div className="bg-white rounded-lg border border-slate-200/80 p-3 sm:p-5 shadow-xs card-interactive flex items-center gap-2.5 sm:gap-4 animate-fade-in-up delay-100">
              <div className="w-9 h-9 sm:w-12 sm:h-12 rounded-lg bg-gradient-to-tr from-purple-50 to-pink-50 border border-purple-200/50 text-purple-700 flex items-center justify-center shrink-0 shadow-xs">
                <Building2 className="w-4 h-4 sm:w-6 sm:h-6 text-purple-600" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-400 block truncate">
                  Điểm trường
                </span>
                <div className="text-lg sm:text-2xl font-black text-slate-900 mt-0.5">
                  <AnimatedCounter value={displaySummary.total_schools} />
                </div>
                <span className="hidden sm:block text-[11px] text-slate-500">Đã cập nhật tự động tổng số phiếu</span>
              </div>
            </div>

            {/* Card 3: Top ngành hot */}
            <div className="col-span-2 sm:col-span-1 bg-white rounded-lg border border-slate-200/80 p-3 sm:p-5 shadow-xs card-interactive flex items-center gap-2.5 sm:gap-4 animate-fade-in-up delay-150">
              <div className="w-9 h-9 sm:w-12 sm:h-12 rounded-lg bg-gradient-to-tr from-amber-50 to-orange-50 border border-amber-200/50 text-amber-600 flex items-center justify-center shrink-0 shadow-xs">
                <Sparkles className="w-4 h-4 sm:w-6 sm:h-6 text-amber-600" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-400 block truncate">
                  Ngành quan tâm nhất
                </span>
                <div className="text-sm sm:text-base font-bold text-slate-900 truncate mt-0.5" title={displaySummary.top_majors[0]?.major || 'Chưa có'}>
                  {displaySummary.top_majors[0]?.major || 'Chưa có dữ liệu'}
                </div>
                <span className="text-[11px] text-amber-700 font-semibold">
                  {displaySummary.top_majors[0] ? `${displaySummary.top_majors[0].count} học sinh quan tâm` : 'Chờ học sinh gửi phiếu'}
                </span>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Filter and Search Bar */}
      <div className="bg-white rounded-[5px] border border-slate-200/80 p-2.5 sm:p-4 shadow-xs space-y-2.5 sm:space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 sm:gap-3 items-center">
          {/* Search box + Mobile Filter toggle */}
          <div className="md:col-span-3 flex items-center gap-2">
            <form onSubmit={handleSearchSubmit} className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Tìm theo tên học sinh, số điện thoại..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-8 py-2 rounded-[5px] border border-slate-200 text-xs sm:text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:border-[#0f3b7d] transition"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('');
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </form>
            <button
              type="button"
              onClick={() => setShowMobileFilters((prev) => !prev)}
              className={`md:hidden px-3 py-2 rounded-[5px] border text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer transition ${
                showMobileFilters || selectedCampaign !== 'all' || selectedSchool !== 'all' || selectedMajor !== 'all' || selectedYear !== 'all'
                  ? 'bg-blue-50 border-[#0f3b7d] text-[#0f3b7d]'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>Lọc</span>
            </button>
          </div>

          {/* Select Campaign */}
          <div className={`md:col-span-3 ${showMobileFilters ? 'block' : 'hidden md:block'}`}>
            <SearchableSelect
              value={selectedCampaign}
              onChange={setSelectedCampaign}
              clearValue="all"
              placeholder="Tất cả chiến dịch"
              searchPlaceholder="Tìm chiến dịch..."
              options={[
                { value: 'all', label: 'Tất cả chiến dịch' },
                ...data.filters_meta.campaigns.map((c) => ({ value: c.id, label: c.name })),
              ]}
              buttonClassName="py-2 text-xs sm:text-sm"
            />
          </div>

          {/* Select School */}
          <div className={`md:col-span-3 ${showMobileFilters ? 'block' : 'hidden md:block'}`}>
            <SearchableSelect
              value={selectedSchool}
              onChange={setSelectedSchool}
              clearValue="all"
              placeholder="Tất cả điểm trường"
              searchPlaceholder="Tìm điểm trường..."
              options={[
                { value: 'all', label: 'Tất cả điểm trường' },
                ...data.filters_meta.schools.map((s) => ({ value: s.id, label: s.name })),
              ]}
              buttonClassName="py-2 text-xs sm:text-sm"
            />
          </div>

          {/* Select Major */}
          <div className={`md:col-span-2 ${showMobileFilters ? 'block' : 'hidden md:block'}`}>
            <SearchableSelect
              value={selectedMajor}
              onChange={setSelectedMajor}
              clearValue="all"
              placeholder="Tất cả ngành"
              searchPlaceholder="Tìm ngành học..."
              options={[
                { value: 'all', label: 'Tất cả ngành' },
                ...data.filters_meta.majors.map((m) => ({ value: m, label: m })),
              ]}
              buttonClassName="py-2 text-xs sm:text-sm"
            />
          </div>

          {/* Select Year */}
          <div className={`md:col-span-1 ${showMobileFilters ? 'block' : 'hidden md:block'}`}>
            <select
              aria-label="Lọc theo năm"
              value={selectedYear}
              onChange={(e) => {
                setSelectedYear(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full py-2 px-2.5 rounded-[5px] border border-slate-200 text-xs sm:text-sm text-slate-700 bg-white focus:outline-none focus:border-[#0f3b7d] transition cursor-pointer"
            >
              <option value="all">Tất cả năm</option>
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  Năm {yr}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Active filters tag & Reset */}
        {(selectedCampaign !== 'all' || selectedSchool !== 'all' || selectedMajor !== 'all' || selectedYear !== 'all' || searchTerm) && (
          <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs text-slate-500">
            <div className="flex items-center gap-1.5 flex-wrap">
              <Filter className="w-3.5 h-3.5 text-slate-400" />
              <span>Đang lọc:</span>
              {selectedCampaign !== 'all' && (
                <span className="px-2 py-0.5 rounded-[5px] bg-blue-50 text-[#0f3b7d] font-semibold text-[11px]">
                  Chiến dịch: {data.filters_meta.campaigns.find((c) => c.id === selectedCampaign)?.name}
                </span>
              )}
              {selectedSchool !== 'all' && (
                <span className="px-2 py-0.5 rounded-[5px] bg-purple-50 text-purple-700 font-semibold text-[11px]">
                  Trường: {data.filters_meta.schools.find((s) => s.id === selectedSchool)?.name}
                </span>
              )}
              {selectedMajor !== 'all' && (
                <span className="px-2 py-0.5 rounded-[5px] bg-emerald-50 text-emerald-700 font-semibold text-[11px]">
                  Ngành: {selectedMajor}
                </span>
              )}
              {selectedYear !== 'all' && (
                <span className="px-2 py-0.5 rounded-[5px] bg-amber-50 text-amber-800 font-semibold text-[11px]">
                  Năm: {selectedYear}
                </span>
              )}
              {searchTerm && (
                <span className="px-2 py-0.5 rounded-[5px] bg-slate-100 text-slate-700 font-semibold text-[11px]">
                  Từ khóa: "{searchTerm}"
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={handleResetFilters}
              className="text-[#0f3b7d] hover:underline font-bold cursor-pointer text-xs"
            >
              Xóa bộ lọc
            </button>
          </div>
        )}
      </div>

      {/* Main Data Table */}
      <div className="bg-white rounded-[5px] border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="md:hidden">
          {loading ? (
            <div className="py-10 text-center text-slate-400">
              <div className="w-7 h-7 border-2 border-blue-600/30 border-t-[#0f3b7d] rounded-full animate-spin mx-auto mb-2" />
              <span className="text-xs font-semibold">Đang tải danh sách phiếu khảo sát...</span>
            </div>
          ) : (
            <MobileAccordionList
              items={paginatedResponses}
              getKey={(item: any, idx: number) => item.id || idx}
              emptyText="Chưa có phiếu khảo sát nào phù hợp"
              className="border-0 rounded-none"
              renderSummary={(item: any) => ({
                title: item.student_name || 'Học sinh',
                subtitle: `${item.phone || '--'} • ${item.school_name || 'Điểm trường'}`,
                badge: item.grade ? (
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                    Lớp {item.grade}
                  </span>
                ) : undefined,
              })}
              renderDetails={(item: any) => (
                <div className="space-y-1.5">
                  <div>
                    <span className="text-slate-500">SĐT:</span>{' '}
                    <a href={`tel:${item.phone}`} className="font-mono font-bold text-blue-700">
                      {item.phone || '--'}
                    </a>
                  </div>
                  <div>
                    <span className="text-slate-500">Chiến dịch:</span> {item.campaign_name || '—'}
                  </div>
                  <div>
                    <span className="text-slate-500">CTV thu:</span>{' '}
                    <span className="font-semibold text-slate-800">
                      {item.collected_by_staff_name || 'Chưa gắn CTV'}
                    </span>
                  </div>
                  {Array.isArray(item.interested_majors) && item.interested_majors.length > 0 && (
                    <div>
                      <span className="text-slate-500">Ngành quan tâm:</span>{' '}
                      {item.interested_majors.join(', ')}
                    </div>
                  )}
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] text-slate-400">
                      {item.created_at ? formatDateTime(item.created_at) : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedTicket(item)}
                      className="px-2.5 py-1 bg-[#0f3b7d] text-white rounded text-[11px] font-bold cursor-pointer"
                    >
                      Xem chi tiết
                    </button>
                  </div>
                </div>
              )}
            />
          )}
        </div>
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600">
            <thead className="bg-slate-50 border-b border-slate-200/80 text-slate-500 font-bold uppercase text-[11px] tracking-wider">
              <tr>
                <th className="py-3.5 px-4 text-center w-12">STT</th>
                <th className="py-3.5 px-4 min-w-[160px]">Học sinh</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Số điện thoại</th>
                <th className="py-3.5 px-4 min-w-[180px]">Điểm trường</th>
                <th className="py-3.5 px-4 min-w-[150px]">Chiến dịch</th>
                <th className="py-3.5 px-4 min-w-[140px]">CTV thu</th>
                <th className="py-3.5 px-4 min-w-[200px]">Ngành quan tâm</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Thời gian gửi</th>
                <th className="py-3.5 px-4 text-right">Chi tiết</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    <div className="w-7 h-7 border-2 border-blue-600/30 border-t-[#0f3b7d] rounded-full animate-spin mx-auto mb-2" />
                    <span className="text-xs font-semibold">Đang tải danh sách phiếu khảo sát...</span>
                  </td>
                </tr>
              ) : paginatedResponses.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    <ClipboardCheck className="w-10 h-10 mx-auto text-slate-300 mb-2 stroke-1" />
                    <p className="text-sm font-semibold text-slate-600">Chưa có phiếu khảo sát nào phù hợp</p>
                    <p className="text-xs text-slate-400 mt-1">
                      Thử điều chỉnh lại bộ lọc hoặc quét mã QR tại các điểm trường để thu thập phiếu mới.
                    </p>
                  </td>
                </tr>
              ) : (
                paginatedResponses.map((item, index) => {
                  const stt = (currentPage - 1) * pageSize + index + 1;
                  return (
                    <tr
                      key={item.id || index}
                      className="hover:bg-slate-50/70 transition-colors group cursor-pointer"
                      onClick={() => setSelectedTicket(item)}
                    >
                      <td className="py-3 px-4 text-center text-slate-400 font-medium">{stt}</td>

                      {/* Họ tên & Lớp */}
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900 group-hover:text-[#0f3b7d] transition-colors">
                          {item.student_name}
                        </div>
                        {item.grade ? (
                          <span className="inline-block px-1.5 py-0.2 rounded-[5px] bg-slate-100 text-slate-600 text-[10px] font-semibold mt-0.5">
                            Lớp {item.grade}
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-400 italic">Chưa ghi lớp</span>
                        )}
                      </td>

                      {/* SĐT */}
                      <td className="py-3 px-4 whitespace-nowrap">
                        <a
                          href={`tel:${item.phone}`}
                          onClick={(e) => e.stopPropagation()}
                          className="font-mono font-bold text-blue-700 hover:underline flex items-center gap-1.5"
                        >
                          <Phone className="w-3 h-3 text-slate-400" />
                          <span>{item.phone || '--'}</span>
                        </a>
                      </td>

                      {/* Trường */}
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800 line-clamp-1" title={item.school_name}>
                          {item.school_name}
                        </div>
                        <div className="text-[11px] text-slate-400 flex items-center gap-1 mt-0.5">
                          <Building2 className="w-3 h-3 shrink-0" />
                          <span className="truncate">{item.trip_name || 'Đợt thực địa'}</span>
                        </div>
                      </td>

                      {/* Chiến dịch */}
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-700 line-clamp-1" title={item.campaign_name}>
                          {item.campaign_name}
                        </div>
                      </td>

                      {/* CTV thu phiếu */}
                      <td className="py-3 px-4">
                        {item.collected_by_staff_name ? (
                          <div>
                            <div className="font-semibold text-slate-800 line-clamp-1" title={item.collected_by_staff_name}>
                              {item.collected_by_staff_name}
                            </div>
                            {item.collected_by_username && (
                              <div className="text-[10px] text-slate-400 font-mono">@{item.collected_by_username}</div>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400 italic">Chưa gắn CTV</span>
                        )}
                      </td>

                      {/* Ngành quan tâm */}
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap gap-1 max-w-xs">
                          {Array.isArray(item.interested_majors) && item.interested_majors.length > 0 ? (
                            item.interested_majors.map((m: string, mIdx: number) => (
                              <span
                                key={mIdx}
                                className="px-2 py-0.5 rounded-[5px] bg-blue-50 text-[#0f3b7d] font-semibold text-[10px]"
                              >
                                {m}
                              </span>
                            ))
                          ) : (
                            <span className="text-slate-400 text-[11px] italic">Chưa chọn ngành</span>
                          )}
                        </div>
                      </td>

                      {/* Thời gian */}
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="text-slate-700 font-medium">{item.created_at || '--'}</div>
                        {item.source === 'PAPER_SCAN' ? (
                          <span className="inline-block px-1.5 py-0.2 rounded-[5px] bg-blue-50 text-[#0f3b7d] font-bold text-[9px] mt-0.5">
                            Scan phiếu
                          </span>
                        ) : (item.source === 'GOOGLE_FORM_API' || item.source === 'GOOGLE_FORM_WEBHOOK' || item.source === 'GOOGLE_FORM') ? (
                          <span className="inline-block px-1.5 py-0.2 rounded-[5px] bg-amber-50 text-amber-700 font-bold text-[9px] mt-0.5">
                            Google Form
                          </span>
                        ) : item.source === 'GOOGLE_SHEET_IMPORT' ? (
                          <span className="inline-block px-1.5 py-0.2 rounded-[5px] bg-purple-50 text-purple-700 font-bold text-[9px] mt-0.5">
                            Import Sheet
                          </span>
                        ) : (
                          <span className="inline-block px-1.5 py-0.2 rounded-[5px] bg-emerald-50 text-emerald-700 font-bold text-[9px] mt-0.5">
                            QR Online
                          </span>
                        )}
                      </td>

                      {/* Chi tiết */}
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedTicket(item);
                          }}
                          className="p-1.5 rounded-[5px] hover:bg-slate-100 text-slate-400 hover:text-[#0f3b7d] transition cursor-pointer"
                          title="Xem chi tiết phiếu"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {totalPages > 1 && (
          <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex items-center justify-between">
            <div className="text-xs text-slate-500 font-medium">
              Hiển thị <span className="font-bold text-slate-800">{(currentPage - 1) * pageSize + 1}</span> -{' '}
              <span className="font-bold text-slate-800">
                {Math.min(currentPage * pageSize, filteredResponses.length)}
              </span>{' '}
              trong tổng số <span className="font-bold text-slate-800">{filteredResponses.length}</span> phiếu
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="p-1.5 rounded-[5px] border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <span className="text-xs font-bold text-slate-700 px-2">
                Trang {currentPage} / {totalPages}
              </span>

              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                className="p-1.5 rounded-[5px] border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Ticket Detail Modal */}
      {selectedTicket && (
        <Portal>
          <div className="fixed inset-0 z-[9999] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-lg shadow-2xl max-w-lg w-full overflow-hidden border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
              {/* Modal Header */}
              <div className="px-6 py-4 bg-white border-b border-slate-100 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-blue-50 text-[#0f3b7d] border border-blue-100 flex items-center justify-center shrink-0">
                    <GraduationCap className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-base text-slate-900">Thông Tin Phiếu Khảo Sát</h3>
                    <p className="text-xs text-slate-500">Chi tiết nguyện vọng của học sinh</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedTicket(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

            {/* Modal Body */}
            <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto text-xs sm:text-sm">
              <div className="grid grid-cols-2 gap-4 pb-4 border-b border-slate-100">
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Họ và tên
                  </span>
                  <div className="text-base font-bold text-slate-900 mt-0.5">
                    {selectedTicket.student_name}
                  </div>
                </div>
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Số điện thoại
                  </span>
                  <div className="mt-0.5">
                    <a
                      href={`tel:${selectedTicket.phone}`}
                      className="text-base font-bold text-[#0f3b7d] hover:underline flex items-center gap-1.5"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      <span>{selectedTicket.phone}</span>
                    </a>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 pb-4 border-b border-slate-100">
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Khối lớp
                  </span>
                  <div className="font-semibold text-slate-800 mt-0.5">
                    {selectedTicket.grade ? `Lớp ${selectedTicket.grade}` : 'Chưa cập nhật'}
                  </div>
                </div>
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Thời gian gửi phiếu
                  </span>
                  <div className="font-semibold text-slate-800 mt-0.5">
                    {selectedTicket.created_at || '--'}
                  </div>
                </div>
                {selectedTicket.birth_date && (
                  <div>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Ngày sinh
                    </span>
                    <div className="font-semibold text-slate-800 mt-0.5">{selectedTicket.birth_date}</div>
                  </div>
                )}
                {selectedTicket.email && (
                  <div>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Email
                    </span>
                    <div className="font-semibold text-slate-800 mt-0.5 break-all">{selectedTicket.email}</div>
                  </div>
                )}
              </div>

              <div className="space-y-1 pb-4 border-b border-slate-100">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Điểm trường & Điểm đến
                </span>
                <div className="font-bold text-slate-900 flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>{selectedTicket.school_name}</span>
                </div>
                <div className="text-xs text-slate-500 pl-6">
                  Chiến dịch: <strong>{selectedTicket.campaign_name}</strong>
                  {selectedTicket.trip_name && ` • Đợt: ${selectedTicket.trip_name}`}
                </div>
                <div className="text-xs text-slate-500 pl-6">
                  CTV thu phiếu:{' '}
                  <strong className="text-slate-800">
                    {selectedTicket.collected_by_staff_name || 'Chưa gắn CTV'}
                  </strong>
                  {selectedTicket.collected_by_username && (
                    <span className="text-slate-400 font-mono ml-1">(@{selectedTicket.collected_by_username})</span>
                  )}
                </div>
              </div>

              {/* Ngành quan tâm */}
              <div className="space-y-1.5 pb-4 border-b border-slate-100">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Nguyện vọng & Ngành học quan tâm
                </span>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {Array.isArray(selectedTicket.interested_majors) && selectedTicket.interested_majors.length > 0 ? (
                    selectedTicket.interested_majors.map((m: string, idx: number) => (
                      <span
                        key={idx}
                        className="px-2.5 py-1 rounded-[5px] bg-blue-50 text-[#0f3b7d] font-bold text-xs border border-blue-200/50"
                      >
                        ✓ {m}
                      </span>
                    ))
                  ) : (
                    <span className="text-slate-400 italic">Không chọn ngành cụ thể</span>
                  )}
                </div>
              </div>

              {/* Ảnh phiếu đã scan (mặt trước & mặt sau nếu có) */}
              {(selectedTicket.scan_image_url || selectedTicket.scan_back_image_url) && (
                <div className="space-y-2 pb-4 border-b border-slate-100">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block">
                    Ảnh phiếu đã scan
                  </span>
                  <div className={`grid gap-2.5 ${selectedTicket.scan_image_url && selectedTicket.scan_back_image_url ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
                    {selectedTicket.scan_image_url && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-slate-600">
                            {selectedTicket.scan_back_image_url ? 'Mặt trước' : 'Ảnh scan'}
                          </span>
                          <a
                            href={selectedTicket.scan_image_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-bold text-[#0f3b7d] hover:underline"
                          >
                            Mở ảnh gốc ↗
                          </a>
                        </div>
                        <a
                          href={selectedTicket.scan_image_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block rounded-lg overflow-hidden border border-slate-200 bg-slate-50"
                        >
                          <img
                            src={selectedTicket.scan_image_url}
                            alt={`Ảnh mặt trước ${selectedTicket.student_name || ''}`}
                            className="w-full max-h-56 object-contain mx-auto"
                          />
                        </a>
                      </div>
                    )}
                    {selectedTicket.scan_back_image_url && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-slate-600">Mặt sau</span>
                          <a
                            href={selectedTicket.scan_back_image_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-bold text-[#0f3b7d] hover:underline"
                          >
                            Mở ảnh gốc ↗
                          </a>
                        </div>
                        <a
                          href={selectedTicket.scan_back_image_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block rounded-lg overflow-hidden border border-slate-200 bg-slate-50"
                        >
                          <img
                            src={selectedTicket.scan_back_image_url}
                            alt={`Ảnh mặt sau ${selectedTicket.student_name || ''}`}
                            className="w-full max-h-56 object-contain mx-auto"
                          />
                        </a>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Chi tiết câu trả lời tùy biến */}
              {selectedTicket.answers &&
                typeof selectedTicket.answers === 'object' &&
                Object.keys(selectedTicket.answers).length > 0 && (
                  <div className="space-y-2 pt-3 border-t border-slate-100">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block">
                      Chi tiết câu trả lời khảo sát
                    </span>
                    <div className="space-y-2">
                      {Object.entries(selectedTicket.answers).map(([qTitle, ansVal]) => (
                        <div
                          key={qTitle}
                          className="p-2.5 bg-slate-50 rounded-[5px] border border-slate-200/60 text-xs"
                        >
                          <div className="font-semibold text-slate-700">{qTitle}</div>
                          <div className="text-slate-600 mt-0.5 break-words">
                            {Array.isArray(ansVal) ? ansVal.join(', ') : String(ansVal ?? '')}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
              <span className="text-[11px] text-slate-400 font-mono">
                ID: {selectedTicket.id?.slice(0, 8)}...
              </span>
              <button
                type="button"
                onClick={() => setSelectedTicket(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs cursor-pointer transition"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
        </Portal>
      )}
      <PaperSurveyScanModal
        isOpen={showScanModal}
        onClose={() => setShowScanModal(false)}
        onSaved={() => fetchSurveys(false)}
      />
    </div>
  );
}

export default AdminSurveysPage;
