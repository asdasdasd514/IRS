import React, { useState, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  FileSpreadsheet,
  Calendar,
  School,
  Search,
  Download,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  FileBarChart2,
  Award,
  Filter,
  ArrowUpDown,
  RotateCcw,
} from 'lucide-react';
import { reportApi, campaignApi } from '../../services/api';
import {
  exportReportToExcel,
  exportCampaignSummaryToExcel,
  buildReportGoogleSheetPayload,
  buildCampaignSummaryGoogleSheetPayload,
} from '../../utils/reportExcelExporter';
import { useGoogleConnected, exportAndOpenGoogleSheet, openGoogleSheetPopup } from '../../utils/googleSheetsExport';
import { formatDate } from '../../utils/formatters';
import { DatePicker } from '../../components/common/DatePicker';
import { SearchableSelect } from '../../components/common/SearchableSelect';
import type { ReportListItem } from '../../types';

interface CampaignGroup {
  campaignId: string;
  campaignName: string;
  campaignCode: string;
  startDate?: string;
  endDate?: string;
  leaderName?: string;
  targetSchoolsCount: number;
  totalTickets: number;
  roundsCount: number;
  reports: ReportListItem[];
}

// Chuyển chuỗi ISO/Date sang YYYY-MM-DD theo múi giờ Việt Nam (UTC+7) để lọc ngày chuẩn xác
const getVietnamDateKey = (rawDate?: string | Date | null): string => {
  if (!rawDate) return '';
  try {
    const str = String(rawDate).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
    const hasTz = str.endsWith('Z') || str.includes('+') || (str.includes('T') && str.lastIndexOf('-') > str.indexOf('T'));
    const d = rawDate instanceof Date ? rawDate : new Date(hasTz ? str : `${str}Z`);
    if (isNaN(d.getTime())) return '';
    const vn = new Date(d.getTime() + 7 * 3600 * 1000);
    return vn.toISOString().slice(0, 10);
  } catch {
    return '';
  }
};

export const ReportsListPage: React.FC = () => {
  const navigate = useNavigate();
  const googleConnected = useGoogleConnected();
  const [searchParams, setSearchParams] = useSearchParams();
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const campIdParam = searchParams.get('campaign_id');

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCampaignFilter, setSelectedCampaignFilter] = useState<string>(campIdParam || 'all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'tickets_desc'>('newest');
  const [expandedCampIds, setExpandedCampIds] = useState<Record<string, boolean>>(() =>
    campIdParam ? { [campIdParam]: true } : {}
  );
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadingCampId, setDownloadingCampId] = useState<string | null>(null);

  // Fetch tất cả báo cáo
  const { data: reports, isLoading: isLoadingReports } = useQuery({
    queryKey: ['reports'],
    queryFn: () => reportApi.getAllReports(),
  });

  // Fetch danh sách chiến dịch
  const { data: campaigns, isLoading: isLoadingCampaigns } = useQuery({
    queryKey: ['campaigns'],
    queryFn: () => campaignApi.getAll(),
  });


  // Gom nhóm dữ liệu CHA - CON (Chiến dịch làm Cha, các Đợt làm Con) + Lọc đa chiều & Sắp xếp
  const { campaignGroups, orphanReports, allCampaignOptions, totalFilteredRounds, totalFilteredTickets } = useMemo(() => {
    if (!reports) {
      return {
        campaignGroups: [],
        orphanReports: [],
        allCampaignOptions: [] as Array<{ campaignId: string; campaignCode: string; campaignName: string; roundsCount: number }>,
        totalFilteredRounds: 0,
        totalFilteredTickets: 0,
      };
    }

    const campMap = new Map<string, any>();
    (campaigns || []).forEach((c: any) => {
      campMap.set(c.id, c);
      if (c._id) campMap.set(c._id, c);
    });

    const groupsMap = new Map<string, CampaignGroup>();
    const orphans: ReportListItem[] = [];

    // Khởi tạo các nhóm từ danh sách chiến dịch hiện có
    (campaigns || []).forEach((c: any) => {
      const cId = c.id || c._id;
      const targetSchools = (c.destinations || []).length;
      groupsMap.set(cId, {
        campaignId: cId,
        campaignName: c.name || 'Chiến dịch tuyển sinh',
        campaignCode: c.code || `CAMP-${cId.slice(0, 6).toUpperCase()}`,
        startDate: c.start_date,
        endDate: c.end_date,
        leaderName: c.team?.leader_name || '',
        targetSchoolsCount: targetSchools,
        totalTickets: 0,
        roundsCount: 0,
        reports: [],
      });
    });

    // Phân bổ toàn bộ báo cáo vào từng nhóm Cha (chưa lọc để giữ đủ danh sách cho dropdown Chiến dịch)
    reports.forEach((rep: any) => {
      const cId = rep.campaign_id;
      if (cId && groupsMap.has(cId)) {
        const group = groupsMap.get(cId)!;
        group.reports.push(rep);
        group.totalTickets += rep.total_tickets || 0;
        group.roundsCount += 1;
        if (!group.leaderName && rep.leader_name) {
          group.leaderName = rep.leader_name;
        }
      } else if (cId) {
        let campName = rep.campaign_name || rep.trip_name || 'Chiến dịch tuyển sinh';
        campName = campName.replace(/\s*-\s*Đợt\s+\d+$/i, '').trim();

        let campCode = rep.campaign_code;
        if (!campCode) {
          campCode = cId.toUpperCase().startsWith('CAMP-')
            ? cId.toUpperCase()
            : `CAMP-${cId.slice(0, 6).toUpperCase()}`;
        }

        const group: CampaignGroup = {
          campaignId: cId,
          campaignName: campName,
          campaignCode: campCode,
          startDate: rep.created_at,
          endDate: undefined,
          leaderName: rep.leader_name || '',
          targetSchoolsCount: rep.total_schools || 0,
          totalTickets: rep.total_tickets || 0,
          roundsCount: 1,
          reports: [rep],
        };
        groupsMap.set(cId, group);
      } else {
        orphans.push(rep);
      }
    });

    // Danh sách toàn bộ chiến dịch có báo cáo cho dropdown (không bị co khi đang lọc)
    const allOptions = Array.from(groupsMap.values())
      .filter((g) => g.reports.length > 0)
      .map((g) => ({
        campaignId: g.campaignId,
        campaignCode: g.campaignCode,
        campaignName: g.campaignName.replace(/\s*-\s*Đợt\s+\d+$/i, '').trim(),
        roundsCount: g.reports.length,
      }));

    // Áp dụng lọc khoảng ngày (Từ ngày - Đến ngày theo giờ VN) ở cấp từng đợt báo cáo
    const isInDateRange = (createdAt?: string) => {
      if (!dateFrom && !dateTo) return true;
      const dKey = getVietnamDateKey(createdAt);
      if (!dKey) return false;
      if (dateFrom && dKey < dateFrom) return false;
      if (dateTo && dKey > dateTo) return false;
      return true;
    };

    let filteredGroups: CampaignGroup[] = [];
    groupsMap.forEach((grp) => {
      const matchedReports = grp.reports.filter((r) => isInDateRange(r.created_at));
      if (matchedReports.length === 0) return;

      matchedReports.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

      const earliestDate = matchedReports[0].created_at;
      const latestDate = matchedReports[matchedReports.length - 1].created_at;
      const cleanName = grp.campaignName.replace(/\s*-\s*Đợt\s+\d+$/i, '').trim();

      filteredGroups.push({
        ...grp,
        campaignName: cleanName,
        reports: matchedReports,
        roundsCount: matchedReports.length,
        totalTickets: matchedReports.reduce((sum, r) => sum + (r.total_tickets || 0), 0),
        targetSchoolsCount: grp.targetSchoolsCount || matchedReports[0].total_schools || 0,
        startDate: earliestDate,
        endDate:
          matchedReports.length > 1 && formatDate(earliestDate) !== formatDate(latestDate)
            ? latestDate
            : undefined,
      });
    });

    let filteredOrphans = orphans.filter((r) => isInDateRange(r.created_at));

    if (selectedCampaignFilter !== 'all') {
      filteredGroups = filteredGroups.filter((g) => g.campaignId === selectedCampaignFilter);
      filteredOrphans = [];
    }

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      filteredGroups = filteredGroups.filter((g) => {
        const matchCamp =
          g.campaignName.toLowerCase().includes(q) ||
          g.campaignCode.toLowerCase().includes(q) ||
          (g.leaderName && g.leaderName.toLowerCase().includes(q));
        const matchChild = g.reports.some(
          (r: any) =>
            r.trip_name?.toLowerCase().includes(q) ||
            r.trip_code?.toLowerCase().includes(q) ||
            r.id?.toLowerCase().includes(q)
        );
        return matchCamp || matchChild;
      });
      filteredOrphans = filteredOrphans.filter(
        (r: any) =>
          r.trip_name?.toLowerCase().includes(q) ||
          r.trip_code?.toLowerCase().includes(q) ||
          r.id?.toLowerCase().includes(q)
      );
    }

    // Sắp xếp danh sách chiến dịch theo tiêu chí người dùng chọn
    const getGroupLatestTime = (g: CampaignGroup) => {
      const lastRep = g.reports[g.reports.length - 1];
      return lastRep?.created_at ? new Date(lastRep.created_at).getTime() : 0;
    };

    filteredGroups.sort((a, b) => {
      if (sortBy === 'oldest') {
        return getGroupLatestTime(a) - getGroupLatestTime(b);
      }
      if (sortBy === 'tickets_desc') {
        if (b.totalTickets !== a.totalTickets) return b.totalTickets - a.totalTickets;
        return getGroupLatestTime(b) - getGroupLatestTime(a);
      }
      return getGroupLatestTime(b) - getGroupLatestTime(a);
    });

    const totalRounds =
      filteredGroups.reduce((sum, g) => sum + g.roundsCount, 0) + filteredOrphans.length;
    const totalTickets =
      filteredGroups.reduce((sum, g) => sum + g.totalTickets, 0) +
      filteredOrphans.reduce((sum, r) => sum + (r.total_tickets || 0), 0);

    return {
      campaignGroups: filteredGroups,
      orphanReports: filteredOrphans,
      allCampaignOptions: allOptions,
      totalFilteredRounds: totalRounds,
      totalFilteredTickets: totalTickets,
    };
  }, [reports, campaigns, selectedCampaignFilter, searchQuery, dateFrom, dateTo, sortBy]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() || selectedCampaignFilter !== 'all' || dateFrom || dateTo || sortBy !== 'newest'
  );

  const handleResetFilters = () => {
    setSearchQuery('');
    setSelectedCampaignFilter('all');
    setDateFrom('');
    setDateTo('');
    setSortBy('newest');
    setSearchParams({});
  };

  // Đóng/Mở nhóm Cha
  const toggleExpand = (campId: string) => {
    setExpandedCampIds((prev) => ({
      ...prev,
      [campId]: !Boolean(prev[campId]),
    }));
  };

  const isExpanded = (campId: string) => {
    // Mặc định đóng để giao diện gọn gàng, người dùng bấm mới mở ra
    return Boolean(expandedCampIds[campId]);
  };


  // Xuất file Excel hoặc mở Google Sheets báo cáo từng đợt
  const handleDownloadRoundExcel = async (e: React.MouseEvent, reportId: string) => {
    e.stopPropagation();
    const prePopup = googleConnected ? openGoogleSheetPopup() : null;
    try {
      setDownloadingId(reportId);
      const fullReport = await reportApi.getReport(reportId);
      if (fullReport) {
        if (googleConnected) {
          await exportAndOpenGoogleSheet(buildReportGoogleSheetPayload(fullReport), prePopup);
        } else {
          await exportReportToExcel(fullReport);
        }
      } else if (prePopup && !prePopup.closed) {
        prePopup.close();
      }
    } catch (err) {
      if (prePopup && !prePopup.closed) prePopup.close();
      console.error('Failed to export round:', err);
      if (!googleConnected) navigate(`/reports/${reportId}`);
    } finally {
      setDownloadingId(null);
    }
  };

  // Xuất file Excel hoặc mở Google Sheets báo cáo tổng hợp toàn chiến dịch
  const handleDownloadCampaignSummaryExcel = async (e: React.MouseEvent, campId: string) => {
    e.stopPropagation();
    const prePopup = googleConnected ? openGoogleSheetPopup() : null;
    try {
      setDownloadingCampId(campId);
      const summary = await campaignApi.getSummaryReport(campId);
      if (summary) {
        const rounds = summary.rounds_data || [];
        const roundReports = await Promise.all(
          rounds.map((r: any) =>
            r?.report_id ? reportApi.getReport(r.report_id).catch(() => null) : Promise.resolve(null)
          )
        );
        if (googleConnected) {
          await exportAndOpenGoogleSheet(buildCampaignSummaryGoogleSheetPayload(summary, roundReports), prePopup);
        } else {
          await exportCampaignSummaryToExcel(summary, roundReports);
        }
      } else if (prePopup && !prePopup.closed) {
        prePopup.close();
      }
    } catch (err) {
      if (prePopup && !prePopup.closed) prePopup.close();
      console.error('Failed to export campaign summary:', err);
      if (!googleConnected) navigate(`/reports/summary/${campId}`);
    } finally {
      setDownloadingCampId(null);
    }
  };

  const isLoading = isLoadingReports || isLoadingCampaigns;

  if (isLoading) {
    return (
      <div className="py-20 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-9 h-9 border-3 border-[#0f3b7d]/30 border-t-[#0f3b7d] rounded-full animate-spin" />
          <p className="text-xs font-semibold text-slate-500">Đang tải danh sách báo cáo...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 sm:space-y-5 animate-fade-in pb-4 sm:pb-10">
      {/* Top Header Card */}
      <div className="bg-white p-2.5 sm:p-5 rounded-[5px] border border-slate-200/80 shadow-xs sm:space-y-4">
        <div className="hidden sm:flex items-center gap-3">
          <div className="w-10 h-10 rounded-[5px] bg-[#0f3b7d]/10 text-[#0f3b7d] flex items-center justify-center shrink-0">
            <FileSpreadsheet className="w-5 h-5 text-[#0f3b7d]" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900 leading-tight">
              Báo Cáo Tổng Kết Tuyển Sinh
            </h1>
          </div>
        </div>

        {/* Thanh Tìm Kiếm & Bộ Lọc Đa Chiều */}
        <div className="space-y-3 sm:pt-3 sm:border-t sm:border-slate-100">
          {/* Hàng 1: Tìm kiếm + nút Lọc (mobile) + Dropdown Chiến dịch (PC) */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 sm:gap-3 items-center">
            <div className="sm:col-span-7 flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Tìm chiến dịch, mã đợt, trường..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-[5px] bg-slate-50 border border-slate-200 text-slate-800 placeholder-slate-400 focus:bg-white focus:border-[#0f3b7d] focus:ring-1 focus:ring-[#0f3b7d] focus:outline-none transition"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowMobileFilters((prev) => !prev)}
                className={`sm:hidden px-3 py-2 rounded-[5px] border text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer transition ${
                  showMobileFilters || selectedCampaignFilter !== 'all' || dateFrom || dateTo
                    ? 'bg-blue-50 border-[#0f3b7d] text-[#0f3b7d]'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                <Filter className="w-3.5 h-3.5" />
                <span>Lọc</span>
              </button>
            </div>

            <div className={`sm:col-span-5 ${showMobileFilters ? 'block' : 'hidden sm:block'}`}>
              <SearchableSelect
                value={selectedCampaignFilter}
                onChange={(val) => {
                  setSelectedCampaignFilter(val);
                  if (val === 'all') {
                    setSearchParams({});
                  } else {
                    setSearchParams({ campaign_id: val });
                    setExpandedCampIds((prev) => ({ ...prev, [val]: true }));
                  }
                }}
                clearValue="all"
                placeholder={`Tất cả chiến dịch (${allCampaignOptions.length})`}
                searchPlaceholder="Tìm chiến dịch..."
                icon={<Filter className="w-3.5 h-3.5" />}
                options={[
                  { value: 'all', label: `Tất cả chiến dịch (${allCampaignOptions.length})` },
                  ...allCampaignOptions.map((g) => ({
                    value: g.campaignId,
                    label: `[${g.campaignCode}] ${g.campaignName}`,
                    sublabel: `${g.roundsCount} đợt công tác`,
                  })),
                ]}
                buttonClassName="py-2 bg-slate-50 hover:bg-white"
              />
            </div>
          </div>

          {/* Hàng 2: Lọc khoảng ngày (Từ ngày - Đến ngày) + Sắp xếp + Xóa lọc */}
          <div className={`${showMobileFilters ? 'grid' : 'hidden sm:flex'} grid-cols-2 sm:flex-wrap sm:items-center gap-2.5`}>
            <DatePicker
              label="Từ ngày"
              value={dateFrom}
              max={dateTo || undefined}
              onChange={setDateFrom}
              placeholder="dd/mm/yyyy"
              className="w-full sm:w-auto sm:min-w-[175px]"
            />

            <DatePicker
              label="Đến ngày"
              value={dateTo}
              min={dateFrom || undefined}
              onChange={setDateTo}
              placeholder="dd/mm/yyyy"
              className="w-full sm:w-auto sm:min-w-[180px]"
            />

            <div className="relative col-span-2 sm:col-span-1 w-full sm:w-auto">
              <ArrowUpDown className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'newest' | 'oldest' | 'tickets_desc')}
                className="w-full sm:w-auto pl-8 pr-7 py-2 sm:py-1.5 text-xs rounded-[5px] bg-slate-50 border border-slate-200 text-slate-800 font-medium focus:bg-white focus:border-[#0f3b7d] focus:outline-none transition cursor-pointer appearance-none"
                title="Sắp xếp danh sách báo cáo"
              >
                <option value="newest">Mới nhất trước</option>
                <option value="oldest">Cũ nhất trước</option>
                <option value="tickets_desc">Nhiều phiếu thu nhất</option>
              </select>
              <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
            </div>

            {hasActiveFilters && (
              <div className="flex items-center gap-2 ml-auto">
                <span className="text-[11px] text-slate-500 font-medium">
                  Đang hiện <strong className="text-slate-800">{campaignGroups.length}</strong> chiến dịch ·{' '}
                  <strong className="text-slate-800">{totalFilteredRounds}</strong> đợt ·{' '}
                  <strong className="text-[#0f3b7d]">{totalFilteredTickets}</strong> phiếu
                </span>
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="px-2.5 py-1.5 rounded-[5px] bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1 transition cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Xóa lọc</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Danh sách Báo cáo dạng CHA - CON */}
      {campaignGroups.length === 0 && orphanReports.length === 0 ? (
        <div className="text-center py-16 bg-white border border-slate-200/80 rounded-[5px] p-8 shadow-xs">
          <FileSpreadsheet className="w-12 h-12 mx-auto mb-3 text-slate-300" />
          <p className="text-slate-800 font-bold text-base mb-1">Chưa tìm thấy báo cáo nào</p>
          <p className="text-slate-500 text-xs mb-4">
            {searchQuery
              ? 'Không có kết quả nào phù hợp với từ khóa tìm kiếm.'
              : 'Báo cáo sẽ được tạo tự động khi hoàn thành các đợt công tác thực địa.'}
          </p>
          <button
            onClick={() => navigate('/staff/campaigns')}
            className="px-4 py-2 bg-[#0f3b7d] hover:bg-[#0c2f64] text-white text-xs font-bold rounded-[5px] transition cursor-pointer"
          >
            Xem danh sách chiến dịch triển khai
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {campaignGroups.map((group) => {
            const isSingleRound = group.reports.length === 1;
            const singleReport = isSingleRound ? group.reports[0] : null;
            const open = !isSingleRound && isExpanded(group.campaignId);
            const isDownloadingAction =
              isSingleRound && singleReport
                ? downloadingId === singleReport.id
                : downloadingCampId === group.campaignId;

            return (
              <div
                key={group.campaignId}
                className="bg-white rounded-xl border border-slate-200/90 shadow-2xs overflow-hidden transition-all duration-200"
              >
                {/* ================= KHỐI CHA: CHIẾN DỊCH TUYỂN SINH (hoặc thẻ phẳng nếu chỉ 1 đợt) ================= */}
                <div
                  onClick={() =>
                    isSingleRound && singleReport
                      ? navigate(`/reports/${singleReport.id}`)
                      : toggleExpand(group.campaignId)
                  }
                  className={`p-3.5 sm:p-5 bg-white ${open ? 'border-b border-slate-100' : ''} cursor-pointer hover:bg-slate-50/70 transition flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 sm:gap-4`}
                >
                  <div className="flex items-start gap-3.5 min-w-0 flex-1">
                    <div className="hidden sm:flex w-11 h-11 rounded-xl bg-gradient-to-br from-blue-50 via-sky-50 to-indigo-100/90 border border-blue-200/80 text-[#0f3b7d] items-center justify-center shrink-0 shadow-xs">
                      <FileBarChart2 className="w-5 h-5" />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between sm:justify-start gap-2 mb-1">
                        <span className="hidden sm:inline-block px-2 py-0.5 rounded-[4px] bg-blue-100 text-[#0f3b7d] text-[10px] font-black uppercase tracking-wider border border-blue-200 shrink-0">
                          {group.campaignCode}
                        </span>
                        <h2 className="text-sm sm:text-base font-bold text-slate-900 leading-snug">
                          {group.campaignName}
                        </h2>
                        <span
                          className={`sm:hidden shrink-0 inline-flex items-center gap-1 font-bold px-2 py-0.5 rounded-md border text-[11px] ${
                            group.totalTickets > 0
                              ? 'text-[#0f3b7d] bg-blue-50 border-blue-200'
                              : 'text-slate-600 bg-slate-100 border-slate-200'
                          }`}
                        >
                          <strong>{group.totalTickets}</strong> phiếu
                        </span>
                      </div>

                      {/* Thông tin tóm tắt Cha */}
                      <div className="flex flex-wrap items-center gap-x-3 sm:gap-x-4 gap-y-1 text-[11px] sm:text-xs text-slate-600 mt-1">
                        {group.startDate && (
                          <div className="flex items-center gap-1 text-slate-500">
                            <Calendar className="w-3.5 h-3.5 text-slate-400" />
                            <span>
                              {formatDate(group.startDate)}
                              {group.endDate ? ` - ${formatDate(group.endDate)}` : ''}
                            </span>
                          </div>
                        )}

                        <div className="flex items-center gap-1 font-semibold text-slate-700">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#0f3b7d]" />
                          <span><strong>{group.roundsCount}</strong> <span className="hidden sm:inline">đợt công tác</span><span className="sm:hidden">đợt</span></span>
                        </div>

                        <div className="flex items-center gap-1 font-semibold text-slate-700">
                          <School className="w-3.5 h-3.5 text-blue-600" />
                          <span><strong>{group.targetSchoolsCount}</strong> <span className="hidden sm:inline">trường mục tiêu</span><span className="sm:hidden">trường</span></span>
                        </div>

                        <div
                          className={`hidden sm:flex items-center gap-1 font-bold px-2 py-0.5 rounded-md border ${
                            group.totalTickets > 0
                              ? 'text-[#0f3b7d] bg-blue-50 border-blue-200'
                              : 'text-slate-600 bg-slate-100 border-slate-200'
                          }`}
                        >
                          <span><strong>{group.totalTickets}</strong> phiếu thu</span>
                        </div>

                        {group.leaderName && (
                          <div className="hidden sm:flex items-center gap-1 text-[11px] text-amber-800 bg-amber-50 px-2 py-0.5 rounded-[4px] border border-amber-200 font-semibold">
                            <Award className="w-3 h-3 text-amber-600" />
                            <span>Trưởng đoàn: {group.leaderName}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Nút hành động Cấp Cha (hoặc trực tiếp cho báo cáo 1 đợt) */}
                  <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 w-full lg:w-auto pt-0.5 lg:pt-0" onClick={(e) => e.stopPropagation()}>
                    {/* NÚT 1: XEM BÁO CÁO */}
                    <button
                      type="button"
                      onClick={() =>
                        navigate(
                          isSingleRound && singleReport
                            ? `/reports/${singleReport.id}`
                            : `/reports/summary/${group.campaignId}`
                        )
                      }
                      className="flex-1 lg:flex-initial flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-blue-50 hover:bg-blue-100 active:scale-[0.99] text-[#0f3b7d] border border-blue-200 rounded-lg text-xs font-bold transition cursor-pointer"
                      title={
                        isSingleRound
                          ? 'Xem báo cáo chuyến đi'
                          : 'Xem báo cáo tổng hợp kết quả của toàn bộ các đợt'
                      }
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Xem</span>
                    </button>

                    {/* NÚT 2: EXPORT EXCEL / MỞ GOOGLE SHEETS */}
                    <button
                      type="button"
                      onClick={(e) =>
                        isSingleRound && singleReport
                          ? handleDownloadRoundExcel(e, singleReport.id)
                          : handleDownloadCampaignSummaryExcel(e, group.campaignId)
                      }
                      disabled={isDownloadingAction}
                      className="flex-1 lg:flex-initial flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white rounded-lg text-xs font-bold transition shadow-2xs cursor-pointer disabled:opacity-60"
                      title={
                        isSingleRound
                          ? (googleConnected ? 'Mở Google Sheets báo cáo chuyến đi' : 'Tải file Excel báo cáo chuyến đi (.xlsx)')
                          : (googleConnected ? 'Mở Google Sheets tổng hợp' : 'Tải nhanh file Excel tổng hợp nhiều đợt (.xlsx)')
                      }
                    >
                      {isDownloadingAction ? (
                        <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>{googleConnected ? 'Mở Google Sheets' : 'Xuất Excel'}</span>
                    </button>

                    {/* Nút mở rộng/thu gọn (chỉ hiện khi có từ 2 đợt báo cáo trở lên) */}
                    {!isSingleRound && (
                      <button
                        type="button"
                        onClick={() => toggleExpand(group.campaignId)}
                        className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-[5px] transition cursor-pointer"
                        title={open ? 'Thu gọn danh sách đợt con' : 'Xem các đợt con'}
                      >
                        {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                    )}
                  </div>
                </div>

                {/* ================= KHỐI CON: CÁC ĐỢT CỦA CHIẾN DỊCH (chỉ khi >= 2 đợt) ================= */}
                {!isSingleRound && open && (
                  <div className="divide-y divide-slate-100 bg-slate-50/50">
                    {group.reports.map((report: any, idx: number) => {
                      const roundLabel = report.round_name || `Đợt ${idx + 1}`;
                      const tripCode = report.trip_code && report.trip_code.length <= 24 ? report.trip_code : null;

                      return (
                        <div
                          key={report.id}
                          onClick={() => navigate(`/reports/${report.id}`)}
                          className="px-3.5 py-3 sm:px-6 sm:py-3.5 hover:bg-blue-50/40 cursor-pointer transition flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 group"
                        >
                          <div className="flex items-start sm:items-center gap-3 min-w-0">
                            {/* Icon từng đợt (ẩn trên mobile cho thoáng) */}
                            <div className="hidden sm:flex w-8 h-8 rounded-lg bg-white border border-slate-200 text-[#0f3b7d] items-center justify-center shrink-0 shadow-2xs group-hover:border-blue-300">
                              <FileSpreadsheet className="w-4 h-4" />
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between sm:justify-start gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="font-bold text-slate-900 text-xs sm:text-sm group-hover:text-[#0f3b7d] transition-colors">
                                    {roundLabel}
                                  </span>
                                  {tripCode && (
                                    <code className="text-[11px] font-semibold text-slate-600 bg-white px-1.5 py-0.5 rounded border border-slate-200">
                                      {tripCode}
                                    </code>
                                  )}
                                </div>
                                <span className="text-[11px] text-slate-500 font-medium shrink-0">
                                  {formatDate(report.created_at)}
                                </span>
                              </div>

                              {/* Thông số Đợt con */}
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 mt-1">
                                {report.leader_name && (
                                  <span className="text-[11px] text-slate-600">
                                    {report.leader_name}
                                  </span>
                                )}
                                <div className="flex items-center gap-1 text-slate-700 font-medium">
                                  <School className="w-3.5 h-3.5 text-blue-600" />
                                  <span><strong>{report.schools_visited ?? 0}/{report.total_schools ?? 0}</strong> trường</span>
                                </div>
                                <span
                                  className={`font-bold ${
                                    report.total_tickets > 0 ? 'text-[#0f3b7d]' : 'text-slate-500'
                                  }`}
                                >
                                  {report.total_tickets} phiếu
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Action Buttons Đợt Con */}
                          <div
                            className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0 w-full sm:w-auto"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => navigate(`/reports/${report.id}`)}
                              className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-lg text-xs font-semibold transition cursor-pointer"
                            >
                              <span>Xem</span>
                              <ExternalLink className="w-3 h-3 text-slate-400" />
                            </button>

                            <button
                              type="button"
                              onClick={(e) => handleDownloadRoundExcel(e, report.id)}
                              disabled={downloadingId === report.id}
                              className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-xs font-semibold transition cursor-pointer disabled:opacity-60"
                              title={googleConnected ? 'Mở Google Sheets của đợt này' : 'Tải file Excel của đợt này'}
                            >
                              {downloadingId === report.id ? (
                                <div className="w-3 h-3 border-2 border-emerald-600/30 border-t-emerald-600 rounded-full animate-spin" />
                              ) : (
                                <Download className="w-3 h-3 text-emerald-700" />
                              )}
                              <span>{googleConnected ? 'Google Sheets' : 'Xuất Excel'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {/* Nhóm các báo cáo độc lập nếu có */}
          {orphanReports.length > 0 && (
            <div className="bg-white rounded-[5px] border border-slate-200/90 shadow-2xs overflow-hidden">
              <div className="p-4 bg-slate-100/70 border-b border-slate-200 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700">Các báo cáo độc lập khác ({orphanReports.length})</span>
              </div>
              <div className="divide-y divide-slate-100">
                {orphanReports.map((report) => (
                  <div
                    key={report.id}
                    onClick={() => navigate(`/reports/${report.id}`)}
                    className="p-4 hover:bg-slate-50 cursor-pointer transition flex items-center justify-between gap-3"
                  >
                    <div>
                      <h4 className="text-xs font-bold text-slate-900">{report.trip_name}</h4>
                      <p className="text-[11px] text-slate-500 mt-0.5">{formatDate(report.created_at)}</p>
                    </div>
                    <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={(e) => handleDownloadRoundExcel(e, report.id)}
                        className="px-2.5 py-1 text-xs bg-emerald-600 text-white rounded-[5px] font-semibold cursor-pointer"
                      >
                        {googleConnected ? 'Mở Google Sheets' : 'Xuất Excel'}
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate(`/reports/${report.id}`)}
                        className="px-2.5 py-1 text-xs border border-slate-200 rounded-[5px]"
                      >
                        Xem
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default ReportsListPage;
