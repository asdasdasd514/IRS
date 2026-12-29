import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  School,
  Download,
  Layers,
  ChevronDown,
} from 'lucide-react';
import { reportApi, campaignApi } from '../../services/api';
import {
  exportReportToExcel,
  exportCampaignSummaryToExcel,
  buildReportGoogleSheetPayload,
  buildCampaignSummaryGoogleSheetPayload,
} from '../../utils/reportExcelExporter';
import { useGoogleConnected, exportAndOpenGoogleSheet, openGoogleSheetPopup } from '../../utils/googleSheetsExport';
import { formatDate, formatDateTime } from '../../utils/formatters';
import { computeSingleWaypointTickets } from '../../utils/ticketCounts';
import { MobileAccordionList } from '../../components/MobileAccordionList/MobileAccordionList';

export const ReportPage: React.FC = () => {
  const { reportId, campaignId } = useParams<{ reportId?: string; campaignId?: string }>();
  const navigate = useNavigate();
  const googleConnected = useGoogleConnected();

  // Mode: 'summary' hoặc 'round'
  const [viewMode, setViewMode] = useState<'summary' | 'round'>(campaignId ? 'summary' : 'round');
  const [currentReportId, setCurrentReportId] = useState<string | null>(reportId || null);
  const [downloading, setDownloading] = useState(false);

  // 1. Fetch báo cáo đợt hiện tại nếu có
  const { data: currentReport, isLoading: isLoadingReport } = useQuery({
    queryKey: ['report', currentReportId],
    queryFn: () => reportApi.getReport(currentReportId!),
    enabled: !!currentReportId,
  });

  // Xác định campaignId mục tiêu
  const targetCampaignId = campaignId || currentReport?.campaign_id;

  // 2. Fetch dữ liệu tổng hợp toàn chiến dịch (Real-time auto-aggregated)
  const { data: campaignSummary, isLoading: isLoadingSummary } = useQuery({
    queryKey: ['campaign-summary-report', targetCampaignId],
    queryFn: () => campaignApi.getSummaryReport(targetCampaignId!),
    enabled: !!targetCampaignId,
  });

  // Đồng bộ viewMode khi URL thay đổi
  useEffect(() => {
    if (campaignId) {
      setViewMode('summary');
    } else if (reportId) {
      setViewMode('round');
      setCurrentReportId(reportId);
    }
  }, [campaignId, reportId]);

  // Nếu mở bằng reportId và đã load được báo cáo, đồng bộ state
  useEffect(() => {
    if (currentReport && !campaignId && viewMode === 'round') {
      setCurrentReportId(currentReport.id);
    }
  }, [currentReport, campaignId, viewMode]);

  // Phương án A: Chiến dịch chỉ có đúng 1 đợt đã có báo cáo -> tự động mở thẳng báo cáo đợt đó
  useEffect(() => {
    if (!campaignSummary) return;
    const completed = (campaignSummary.rounds_data || []).filter((r: any) => Boolean(r?.report_id));
    if (completed.length === 1) {
      const onlyReportId = completed[0].report_id;
      if (currentReportId !== onlyReportId) {
        setCurrentReportId(onlyReportId);
      }
      if (viewMode !== 'round') {
        setViewMode('round');
      }
    }
  }, [campaignSummary, currentReportId, viewMode]);

  const renderStaffTicketStatsSection = (stats: any[] | undefined, heading: string) => {
    if (!Array.isArray(stats) || stats.length === 0) return null;
    const totalStaffTickets = stats.reduce((acc, item) => acc + (Number(item?.total_tickets) || 0), 0);

    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-sm font-extrabold text-slate-800 uppercase tracking-wide">
            {heading}
          </h2>
          <span className="text-[11px] font-semibold text-slate-500">
            Tổng {stats.length} mục • {totalStaffTickets} phiếu
          </span>
        </div>
        <MobileAccordionList
          items={stats}
          getKey={(st: any, idx: number) => st.staff_id || idx}
          renderSummary={(st: any) => ({
            title: st.staff_name || 'Cán bộ',
            subtitle: st.username ? `@${st.username}` : undefined,
            badge: (
              <span className="inline-block px-2 py-0.5 rounded-[4px] bg-blue-50 text-[#0f3b7d] text-[11px] font-extrabold border border-blue-200">
                {st.total_tickets || 0} phiếu
              </span>
            ),
          })}
          renderDetails={(st: any) => (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500">Chi tiết theo trường:</div>
              {Array.isArray(st.schools) && st.schools.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {st.schools.map((sc: any, sIdx: number) => (
                    <span
                      key={sIdx}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-white text-slate-700 text-[11px] border border-slate-200"
                    >
                      <span>{sc.school_name}:</span>
                      <strong className="text-slate-900">{sc.tickets}</strong>
                    </span>
                  ))}
                </div>
              ) : (
                <span className="text-slate-400">Chưa có chi tiết trường</span>
              )}
            </div>
          )}
        />
        <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-[5px]">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-100 text-slate-800 font-bold border-b border-slate-200 text-left">
                <th className="py-2.5 px-3 text-center w-12">STT</th>
                <th className="py-2.5 px-3 w-56">Cán Bộ Thu Phiếu</th>
                <th className="py-2.5 px-3 text-center w-36">Số Phiếu Thu Được</th>
                <th className="py-2.5 px-3">Chi Tiết Theo Trường</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {stats.map((st: any, idx: number) => (
                <tr key={st.staff_id || idx} className="hover:bg-slate-50/70 transition-colors">
                  <td className="py-2.5 px-3 text-center text-slate-500">{idx + 1}</td>
                  <td className="py-2.5 px-3">
                    <div className="font-bold text-slate-900">{st.staff_name || 'Cán bộ'}</div>
                    {st.username && (
                      <div className="text-[11px] text-slate-400 font-mono">@{st.username}</div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    <span className="inline-block px-2.5 py-0.5 rounded-[4px] bg-blue-50 text-[#0f3b7d] font-extrabold border border-blue-200">
                      {st.total_tickets || 0} phiếu
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-slate-600">
                    {Array.isArray(st.schools) && st.schools.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {st.schools.map((sc: any, sIdx: number) => (
                          <span
                            key={sIdx}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-slate-100 text-slate-700 text-[11px] border border-slate-200"
                          >
                            <span>{sc.school_name}:</span>
                            <strong className="text-slate-900">{sc.tickets}</strong>
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  // Trích xuất danh sách học sinh đăng ký rõ ràng (có tên hoặc SĐT, loại trừ phiếu nhập số lượng MANUAL_COUNT)
  const extractRegisteredStudentsFromSchools = (schoolsData: any[] = []) => {
    const list: any[] = [];
    const seen = new Set<string>();
    (schoolsData || []).forEach((sch: any) => {
      const schName = sch?.name || 'Điểm trường';
      (sch?.tickets || []).forEach((t: any) => {
        if (!t || t.is_deleted || t.source === 'MANUAL_COUNT') return;
        const hasName = Boolean(t.student_name && String(t.student_name).trim());
        const hasPhone = Boolean(t.phone && String(t.phone).trim());
        if (!hasName && !hasPhone) return;
        const tid = String(t.id || '');
        if (tid && seen.has(tid)) return;
        if (tid) seen.add(tid);
        list.push({
          id: tid || `${schName}-${list.length}`,
          student_name: String(t.student_name || 'Khuyết danh').trim(),
          phone: String(t.phone || '').trim(),
          grade: String(t.grade || '').trim(),
          interested_majors: Array.isArray(t.interested_majors) ? t.interested_majors : [],
          school_name: schName,
          collected_by_staff_name: t.collected_by_staff_name || null,
          source: t.source || 'QR_ONLINE',
          created_at: t.created_at || t.collection_date || '',
        });
      });
    });
    return list;
  };

  const renderRegisteredStudentsSection = (students: any[] = [], heading: string) => {
    const safeList = Array.isArray(students) ? students : [];
    const getSourceLabel = (src?: string) =>
      src === 'QR_ONLINE'
        ? 'QR Online'
        : src === 'PAPER_SCAN'
        ? 'Scan phiếu'
        : src === 'GOOGLE_FORM_API' || src === 'GOOGLE_FORM_WEBHOOK'
        ? 'Google Form'
        : src === 'GOOGLE_SHEET_IMPORT'
        ? 'Google Sheet'
        : src || 'Khảo sát';

    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs sm:text-sm font-bold text-slate-900 uppercase tracking-wide min-w-0">
            {heading}
          </h3>
          <span className="text-[11px] text-emerald-700 font-bold whitespace-nowrap shrink-0">
            ({safeList.length} học sinh)
          </span>
        </div>

        {safeList.length === 0 ? (
          <div className="p-4 text-center text-xs text-slate-400 bg-slate-50/60 border border-dashed border-slate-200 rounded-[5px]">
            Chưa có học sinh điền form (tên, SĐT) trong phạm vi báo cáo này.
          </div>
        ) : (
          <>
            <MobileAccordionList
              items={safeList}
              getKey={(st: any, idx: number) => st.id || idx}
              renderSummary={(st: any) => ({
                title: st.student_name || 'Khuyết danh',
                subtitle: `${st.phone || 'Chưa có SĐT'} • ${st.school_name || ''}`,
                badge: (
                  <span className="inline-block px-2 py-0.5 rounded-[4px] bg-emerald-50 text-emerald-700 text-[10px] font-bold border border-emerald-200">
                    {getSourceLabel(st.source)}
                  </span>
                ),
              })}
              renderDetails={(st: any) => (
                <div className="space-y-1 text-xs">
                  {st.grade && (
                    <div>
                      <span className="text-slate-500">Lớp:</span> <strong>{st.grade}</strong>
                    </div>
                  )}
                  {Array.isArray(st.interested_majors) && st.interested_majors.length > 0 && (
                    <div>
                      <span className="text-slate-500">Ngành quan tâm:</span>{' '}
                      <span className="text-emerald-800 font-medium">{st.interested_majors.join(', ')}</span>
                    </div>
                  )}
                  <div>
                    <span className="text-slate-500">CTV thu:</span>{' '}
                    <strong>{st.collected_by_staff_name || 'Chưa gắn CTV'}</strong>
                  </div>
                  {st.created_at && (
                    <div>
                      <span className="text-slate-500">Thời gian:</span> {formatDateTime(st.created_at)}
                    </div>
                  )}
                </div>
              )}
            />
            <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-[5px]">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-slate-800 font-bold border-b border-slate-200 text-left">
                    <th className="py-2.5 px-3 text-center w-12">STT</th>
                    <th className="py-2.5 px-3">Họ và Tên Học Sinh</th>
                    <th className="py-2.5 px-3 w-32">Số Điện Thoại</th>
                    <th className="py-2.5 px-3 w-20">Lớp</th>
                    <th className="py-2.5 px-3">Ngành Quan Tâm</th>
                    <th className="py-2.5 px-3">Điểm Trường</th>
                    <th className="py-2.5 px-3 w-36">CTV Thu</th>
                    <th className="py-2.5 px-3 w-28">Nguồn</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {safeList.map((st: any, idx: number) => (
                    <tr key={st.id || idx} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-2 px-3 text-center text-slate-400 font-bold">{idx + 1}</td>
                      <td className="py-2 px-3 font-bold text-slate-900">{st.student_name || 'Khuyết danh'}</td>
                      <td className="py-2 px-3 font-mono font-semibold text-[#0f3b7d]">{st.phone || '—'}</td>
                      <td className="py-2 px-3 text-slate-600">{st.grade || '—'}</td>
                      <td className="py-2 px-3 text-emerald-800 font-medium">
                        {Array.isArray(st.interested_majors) && st.interested_majors.length > 0
                          ? st.interested_majors.join(', ')
                          : '—'}
                      </td>
                      <td className="py-2 px-3 text-slate-700">{st.school_name || '—'}</td>
                      <td className="py-2 px-3 text-slate-700 font-medium">
                        {st.collected_by_staff_name || <span className="text-slate-400 italic">Chưa gắn CTV</span>}
                      </td>
                      <td className="py-2 px-3">
                        <span className="inline-block px-2 py-0.5 rounded bg-purple-50 text-purple-700 text-[10px] font-semibold border border-purple-100">
                          {getSourceLabel(st.source)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    );
  };

  // Định dạng điểm xuất phát (100% dữ liệu động từ API/Database)
  const formatStartPoint = (point?: any) => {
    if (!point) return 'Chưa cập nhật';
    if (typeof point === 'string') return point;
    const name = point.name?.trim();
    const address = point.address?.trim();
    if (name && address) {
      if (address.toLowerCase().includes(name.toLowerCase())) return address;
      return `${name} (${address})`;
    }
    return name || address || 'Chưa cập nhật';
  };

  // Định dạng danh sách cán bộ tuyển sinh (100% dữ liệu động từ API/Database)
  const formatStaffList = (staff?: any, fallbackLeader?: string) => {
    if (Array.isArray(staff) && staff.length > 0) {
      const names = staff
        .map((s: any) => (typeof s === 'string' ? s : s?.name))
        .filter(Boolean);
      if (names.length > 0) {
        return Array.from(new Set(names)).join(', ');
      }
    }
    return fallbackLeader || 'Chưa phân công';
  };

  const formatCampaignDateRange = (start?: string, end?: string, rounds?: any[]) => {
    const formatSingle = (val?: string) => {
      if (!val) return '';
      return formatDate(val);
    };
    let s = formatSingle(start);
    let e = formatSingle(end);

    if ((!s || !e) && rounds && rounds.length > 0) {
      const dates = rounds
        .map((r: any) => formatSingle(r.date))
        .filter(Boolean);
      if (dates.length > 0) {
        if (!s) s = dates[0];
        if (!e) e = dates[dates.length - 1];
      }
    }

    if (s && e) return s === e ? s : `${s} - ${e}`;
    return s || e || 'Chưa thiết lập';
  };

  // Danh sách các đợt có trong chiến dịch (chỉ coi là nhiều đợt khi >= 2 đợt đã có báo cáo)
  const roundsList = campaignSummary?.rounds_data || [];
  const completedRounds = roundsList.filter((r: any) => Boolean(r?.report_id));
  const isMultiRound = completedRounds.length >= 2;

  // Xuất file Excel hoặc Google Sheets thích ứng với chế độ đang xem
  const handleExportExcel = async () => {
    const prePopup = googleConnected ? openGoogleSheetPopup() : null;
    try {
      setDownloading(true);
      const exportAsSummary = viewMode === 'summary' && isMultiRound && Boolean(campaignSummary);

      if (exportAsSummary && campaignSummary) {
        const rounds = campaignSummary.rounds_data || [];
        const roundReports = await Promise.all(
          rounds.map((r: any) =>
            r?.report_id ? reportApi.getReport(r.report_id).catch(() => null) : Promise.resolve(null)
          )
        );
        if (googleConnected) {
          await exportAndOpenGoogleSheet(buildCampaignSummaryGoogleSheetPayload(campaignSummary, roundReports), prePopup);
          setDownloading(false);
          return;
        }
        await exportCampaignSummaryToExcel(campaignSummary, roundReports);
        setTimeout(() => setDownloading(false), 800);
        return;
      }

      // Ưu tiên xuất đúng 1 đợt nếu đang xem đơn lẻ hoặc chiến dịch chỉ có 1 báo cáo
      let targetRoundReport = currentReport;
      if (!targetRoundReport && completedRounds.length === 1 && completedRounds[0]?.report_id) {
        targetRoundReport = await reportApi.getReport(completedRounds[0].report_id).catch(() => undefined);
      }

      if (targetRoundReport) {
        if (googleConnected) {
          await exportAndOpenGoogleSheet(buildReportGoogleSheetPayload(targetRoundReport), prePopup);
          setDownloading(false);
          return;
        }
        await exportReportToExcel(targetRoundReport);
        setTimeout(() => setDownloading(false), 800);
        return;
      }

      if (viewMode === 'summary' && campaignSummary) {
        if (googleConnected) {
          await exportAndOpenGoogleSheet(buildCampaignSummaryGoogleSheetPayload(campaignSummary, []), prePopup);
          setDownloading(false);
          return;
        }
        await exportCampaignSummaryToExcel(campaignSummary, []);
        setTimeout(() => setDownloading(false), 800);
        return;
      }

      if (prePopup && !prePopup.closed) {
        prePopup.close();
      }
      setDownloading(false);
    } catch (err) {
      if (prePopup && !prePopup.closed) prePopup.close();
      console.error('Failed to export:', err);
      setDownloading(false);
    }
  };

  const isLoading =
    (viewMode === 'summary' && isLoadingSummary) ||
    (viewMode === 'round' && isLoadingReport) ||
    (Boolean(campaignId) && completedRounds.length === 1 && (isLoadingReport || !currentReportId));

  if (isLoading) {
    return (
      <div className="py-20 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-9 h-9 border-3 border-[#0f3b7d]/30 border-t-[#0f3b7d] rounded-full animate-spin" />
          <p className="text-xs font-semibold text-slate-500">Đang tải báo cáo tuyển sinh...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-6 animate-fade-in pb-12">
      {/* ================= 1. THANH ĐIỀU HƯỚNG & DROPDOWN MENU CHỌN BÁO CÁO ================= */}
      <div className="bg-white p-3 sm:p-4 rounded-[5px] border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 print:hidden">
        <button
          onClick={() => navigate('/reports')}
          className="order-1 flex items-center gap-1.5 text-xs font-bold text-slate-700 hover:text-slate-900 px-3 py-2 rounded-[5px] bg-slate-100 hover:bg-slate-200 transition cursor-pointer shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Danh sách</span>
        </button>

        {/* DROPDOWN MENU: CHỈ HIỂN THỊ KHI CHIẾN DỊCH CÓ TỪ 2 ĐỢT BÁO CÁO TRỞ LÊN */}
        <div className="order-3 md:order-2 w-full md:w-auto md:flex-1 md:max-w-md min-w-0">
          {targetCampaignId && isMultiRound ? (
            <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 min-w-0 w-full">
              <span className="hidden sm:flex text-xs font-bold text-slate-600 whitespace-nowrap items-center gap-1.5 shrink-0">
                <Layers className="w-3.5 h-3.5 text-[#0f3b7d]" />
                <span>Báo cáo:</span>
              </span>
              <div className="relative w-full min-w-0">
                <select
                  value={viewMode === 'summary' ? 'summary' : (currentReportId || '')}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === 'summary') {
                      setViewMode('summary');
                    } else {
                      setCurrentReportId(val);
                      setViewMode('round');
                    }
                  }}
                  className="w-full pl-3 pr-8 py-2 bg-slate-50 hover:bg-white focus:bg-white border border-slate-300 rounded-[5px] text-xs font-bold text-slate-800 shadow-2xs focus:outline-none focus:border-[#0f3b7d] focus:ring-1 focus:ring-[#0f3b7d] transition appearance-none cursor-pointer"
                >
                  <option value="summary">
                    📊 Báo Cáo Tổng Hợp Toàn Chiến Dịch ({completedRounds.length} đợt)
                  </option>
                  {roundsList.length > 0 && (
                    <optgroup label="─── Từng Đợt Riêng Lẻ ───">
                      {roundsList.map((rnd: any) => (
                        <option
                          key={rnd.trip_id}
                          value={rnd.report_id || rnd.trip_id}
                          disabled={!rnd.report_id}
                        >
                          🚗 {rnd.round_name} ({rnd.trip_code}) • {rnd.tickets_collected} phiếu {rnd.report_id ? '' : '(Chưa lập)'}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>
          ) : (
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 truncate">
                {currentReport?.trip_name || campaignSummary?.campaign_name || 'Báo Cáo Tuyển Sinh Thực Địa'}
              </h2>
            </div>
          )}
        </div>

        {/* NÚT EXPORT */}
        <div className="order-2 md:order-3 flex items-center gap-2 shrink-0">
          <button
            onClick={handleExportExcel}
            disabled={downloading}
            className="flex items-center gap-1.5 px-3 sm:px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white rounded-[5px] text-xs font-bold shadow-2xs transition cursor-pointer disabled:opacity-60"
            title={googleConnected ? 'Mở trực tiếp trên Google Sheets' : 'Xuất file Excel (.xlsx)'}
          >
            {downloading ? (
              <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>
              {downloading
                ? 'Đang xuất...'
                : (googleConnected ? 'Mở Google Sheets' : 'Xuất Excel')}
            </span>
          </button>
        </div>
      </div>

      {/* ================= 2. GIAO DIỆN CHẾ ĐỘ 1: BÁO CÁO TỔNG HỢP TOÀN CHIẾN DỊCH ================= */}
      {viewMode === 'summary' && campaignSummary && (
        <div className="bg-white rounded-[5px] border border-slate-200/90 shadow-xs p-3.5 sm:p-8 space-y-5 sm:space-y-6 print:shadow-none print:border-none print:p-0">
          {/* Header Báo Cáo Không Căn Giữa */}
          <div className="border-b border-slate-200 pb-4 flex items-center justify-between gap-3 flex-wrap">
            <h1 className="text-lg sm:text-2xl font-black text-[#0f3b7d] uppercase tracking-wide">
              BÁO CÁO TỔNG HỢP TOÀN CHIẾN DỊCH TUYỂN SINH
            </h1>
            <span className="px-2.5 py-0.5 rounded-[4px] bg-blue-50 text-blue-800 text-[11px] font-bold border border-blue-200">
              📊 {campaignSummary.total_rounds} ĐỢT CÔNG TÁC
            </span>
          </div>

          {/* 1. THÔNG TIN CHUNG CHIẾN DỊCH (Hiển thị danh sách bullet chuẩn như Hình 2) */}
          <div className="space-y-3">
            <h3 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
              1. Thông Tin Chung Chiến Dịch
            </h3>
            <ul className="list-disc pl-5 space-y-2 text-sm text-slate-800 marker:text-slate-900 leading-relaxed">
              <li>
                <strong className="font-bold text-slate-900">Tên chiến dịch:</strong>{' '}
                <span className="text-slate-800">{campaignSummary.campaign_name || 'Chiến dịch tuyển sinh'}</span>
              </li>
              <li className="hidden sm:list-item">
                <strong className="font-bold text-slate-900">Mã chiến dịch:</strong>{' '}
                <span className="inline-block px-2 py-0.5 bg-slate-100 text-slate-700 font-mono text-xs rounded border border-slate-200/80 align-middle">
                  {campaignSummary.campaign_id}
                </span>
              </li>
              {campaignSummary.campaign_code && campaignSummary.campaign_code !== campaignSummary.campaign_id && (
                <li>
                  <strong className="font-bold text-slate-900">Mã ký hiệu:</strong>{' '}
                  <span className="inline-block px-2 py-0.5 bg-slate-100 text-slate-700 font-mono text-xs rounded border border-slate-200/80 align-middle">
                    {campaignSummary.campaign_code}
                  </span>
                </li>
              )}
              <li>
                <strong className="font-bold text-slate-900">Thời gian chiến dịch:</strong>{' '}
                <span className="text-slate-800">
                  {formatCampaignDateRange(campaignSummary.start_date, campaignSummary.end_date, campaignSummary.rounds_data)}
                </span>
              </li>
              <li>
                <strong className="font-bold text-slate-900">Thời điểm lập báo cáo:</strong>{' '}
                <span className="text-slate-800">{formatDateTime(campaignSummary.created_at)}</span>
              </li>
              <li className="hidden sm:list-item">
                <strong className="font-bold text-slate-900">Trạng thái chiến dịch:</strong>{' '}
                <span className="text-slate-800">{campaignSummary.status || 'completed'}</span>
              </li>
              {campaignSummary.campaign_created_at && (
                <li className="hidden sm:list-item">
                  <strong className="font-bold text-slate-900">Thời gian khởi tạo:</strong>{' '}
                  <span className="text-slate-800">
                    {formatDateTime(campaignSummary.campaign_created_at)}
                  </span>
                </li>
              )}
              <li>
                <strong className="font-bold text-slate-900">Điểm xuất phát:</strong>{' '}
                <span className="text-slate-800">{formatStartPoint(campaignSummary.start_point)}</span>
              </li>
              <li>
                <strong className="font-bold text-slate-900">Đoàn cán bộ tuyển sinh:</strong>{' '}
                <span className="text-slate-800">
                  {formatStaffList(campaignSummary.assigned_staff, campaignSummary.leader_name)}
                </span>
              </li>
            </ul>
          </div>

          {/* 2. Kết Quả Thực Hiện (4 Thẻ Chỉ Số Cốt Lõi) */}
          <div className="space-y-2">
            <h3 className="text-xs sm:text-sm font-bold text-slate-900 uppercase tracking-wide">
              2. KẾT QUẢ THỰC HIỆN
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3.5">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 sm:p-4 text-center">
                <span className="text-[10px] sm:text-[11px] font-bold text-slate-500 uppercase tracking-wider block mb-0.5 sm:mb-1 truncate">
                  Quy Mô
                </span>
                <p className="text-base sm:text-2xl font-black text-[#0f3b7d]">
                  {campaignSummary.total_rounds}{' '}
                  <span className="block sm:inline text-[11px] sm:text-xs font-medium text-slate-600">đợt</span>
                </p>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 sm:p-4 text-center">
                <span className="text-[10px] sm:text-[11px] font-bold text-slate-500 uppercase tracking-wider block mb-0.5 sm:mb-1 truncate">
                  Điểm Trường
                </span>
                <p className="text-base sm:text-2xl font-black text-emerald-700">
                  {campaignSummary.total_schools}{' '}
                  <span className="block sm:inline text-[11px] sm:text-xs font-medium text-slate-600">trường</span>
                </p>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 sm:p-4 text-center">
                <span className="text-[10px] sm:text-[11px] font-bold text-slate-500 uppercase tracking-wider block mb-0.5 sm:mb-1 truncate">
                  Tổng Phiếu Thu
                </span>
                <p className="text-base sm:text-2xl font-black text-purple-700">
                  {campaignSummary.total_tickets}{' '}
                  <span className="block sm:inline text-[11px] sm:text-xs font-medium text-slate-600">phiếu</span>
                </p>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 sm:p-4 text-center">
                <span className="text-[10px] sm:text-[11px] font-bold text-slate-500 uppercase tracking-wider block mb-0.5 sm:mb-1 truncate">
                  Học Sinh Điền Form
                </span>
                <p className="text-base sm:text-2xl font-black text-teal-700">
                  {campaignSummary.total_registered_students ?? (campaignSummary.registered_students?.length || 0)}{' '}
                  <span className="block sm:inline text-[11px] sm:text-xs font-medium text-slate-600">học sinh</span>
                </p>
              </div>
            </div>
          </div>

          {/* 3. BẢNG TIẾN ĐỘ & PHIẾU THU THEO TỪNG ĐỢT */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs sm:text-sm font-bold text-slate-900 uppercase tracking-wide min-w-0">
                <span className="sm:hidden">3. Tiến độ theo đợt</span>
                <span className="hidden sm:inline">3. BẢNG TIẾN ĐỘ VÀ PHIẾU THU THEO TỪNG ĐỢT CÔNG TÁC</span>
              </h3>
              <span className="text-[11px] text-slate-500 font-medium whitespace-nowrap shrink-0">({campaignSummary.total_rounds} đợt)</span>
            </div>

            <MobileAccordionList
              items={campaignSummary.rounds_data || []}
              getKey={(rnd: any) => rnd.trip_id}
              renderSummary={(rnd: any) => ({
                title: `${rnd.round_name} • ${rnd.trip_code}`,
                subtitle: `${rnd.date || 'Chưa đặt'} • ${rnd.schools_count} trường`,
                badge: (
                  <span className="inline-block px-2 py-0.5 rounded-[4px] bg-purple-50 text-purple-700 text-[11px] font-extrabold border border-purple-200">
                    {rnd.tickets_collected} phiếu
                  </span>
                ),
              })}
              renderDetails={(rnd: any) => (
                <div className="space-y-1.5">
                  <div>
                    <span className="text-slate-500">Trưởng đoàn:</span>{' '}
                    <strong className="text-slate-800">{rnd.leader_name}</strong>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold ${
                        rnd.status === 'completed' || rnd.status === 'Hoàn thành'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-blue-100 text-blue-800'
                      }`}
                    >
                      {rnd.status === 'completed' ? 'Hoàn thành' : rnd.status}
                    </span>
                    {rnd.report_id && (
                      <button
                        type="button"
                        onClick={() => {
                          setCurrentReportId(rnd.report_id);
                          setViewMode('round');
                        }}
                        className="px-2.5 py-1 bg-[#0f3b7d] text-white rounded text-[11px] font-bold cursor-pointer"
                      >
                        Xem báo cáo đợt
                      </button>
                    )}
                  </div>
                </div>
              )}
              footer={
                <div className="flex items-center justify-between">
                  <span>TỔNG ({campaignSummary.total_rounds} đợt • {campaignSummary.total_schools} trường)</span>
                  <span className="text-purple-700">{campaignSummary.total_tickets} phiếu</span>
                </div>
              }
            />
            <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-[5px]">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-slate-800 font-bold border-b border-slate-200 text-left">
                    <th className="py-2.5 px-3 text-center w-20">Đợt</th>
                    <th className="py-2.5 px-3 w-36">Mã Chuyến Đi</th>
                    <th className="py-2.5 px-3 w-28">Ngày Đi</th>
                    <th className="py-2.5 px-3">Trưởng Đoàn</th>
                    <th className="py-2.5 px-3 text-center w-28">Số Trường</th>
                    <th className="py-2.5 px-3 text-center w-28">Số Phiếu Thu</th>
                    <th className="py-2.5 px-3 text-center w-32">Trạng Thái</th>
                    <th className="py-2.5 px-3 text-center w-20 print:hidden">Xem Đợt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {(campaignSummary.rounds_data || []).map((rnd: any) => (
                    <tr key={rnd.trip_id} className="hover:bg-slate-50/80 transition">
                      <td className="py-2.5 px-3 text-center font-bold text-slate-900">{rnd.round_name}</td>
                      <td className="py-2.5 px-3">
                        <code className="bg-slate-100 px-1.5 py-0.5 rounded text-[11px] font-semibold text-slate-700">
                          {rnd.trip_code}
                        </code>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{rnd.date || 'Chưa đặt'}</td>
                      <td className="py-2.5 px-3 font-medium text-slate-800">{rnd.leader_name}</td>
                      <td className="py-2.5 px-3 text-center font-semibold text-slate-800">{rnd.schools_count} trường</td>
                      <td className="py-2.5 px-3 text-center font-bold text-purple-700 text-sm">{rnd.tickets_collected}</td>
                      <td className="py-2.5 px-3 text-center">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold ${rnd.status === 'completed' || rnd.status === 'Hoàn thành'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-blue-100 text-blue-800'
                          }`}>
                          {rnd.status === 'completed' ? 'Hoàn thành' : rnd.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center print:hidden">
                        {rnd.report_id ? (
                          <button
                            type="button"
                            onClick={() => {
                              setCurrentReportId(rnd.report_id);
                              setViewMode('round');
                            }}
                            className="px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-200 rounded text-[11px] font-bold text-[#0f3b7d] transition cursor-pointer"
                          >
                            Xem
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400 italic">Chưa có</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {/* Hàng Tổng Cộng Căn Gióng Chuẩn Cột */}
                  <tr className="bg-slate-50 font-black text-slate-900 border-t-2 border-slate-200">
                    <td colSpan={4} className="py-2.5 px-3 uppercase text-xs text-left">
                      TỔNG CỘNG ({campaignSummary.total_rounds} ĐỢT)
                    </td>
                    <td className="py-2.5 px-3 text-center text-xs text-slate-900 font-extrabold">
                      {campaignSummary.total_schools} trường
                    </td>
                    <td className="py-2.5 px-3 text-center text-xs text-purple-700 font-black text-sm">
                      {campaignSummary.total_tickets} phiếu
                    </td>
                    <td colSpan={2} className="text-center text-slate-400 text-xs">
                      —
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* BẢNG 2: TỔNG HỢP KẾT QUẢ TÍCH LŨY THEO TỪNG ĐIỂM TRƯỜNG */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs sm:text-sm font-bold text-slate-900 uppercase tracking-wide min-w-0">
                <span className="sm:hidden">4. Kết quả theo trường</span>
                <span className="hidden sm:inline">4. BẢNG TỔNG HỢP HIỆU QUẢ TÍCH LŨY THEO TỪNG ĐIỂM TRƯỜNG</span>
              </h3>
              <span className="text-[11px] text-slate-500 font-medium whitespace-nowrap shrink-0">({campaignSummary.total_schools} trường)</span>
            </div>

            <MobileAccordionList
              items={campaignSummary.schools_data || []}
              getKey={(sch: any, idx: number) => sch.school_id || idx}
              renderSummary={(sch: any) => ({
                title: sch.name,
                subtitle: sch.rounds_display,
                badge: (
                  <span className="inline-block px-2 py-0.5 rounded-[4px] bg-purple-50 text-purple-700 text-[11px] font-extrabold border border-purple-200">
                    {sch.total_tickets} phiếu
                  </span>
                ),
              })}
              renderDetails={(sch: any) => (
                <div className="space-y-1">
                  <div>
                    <span className="text-slate-500">Địa chỉ:</span> {sch.address || 'Chưa cập nhật'}
                  </div>
                  {sch.contact_person && (
                    <div>
                      <span className="text-slate-500">Liên hệ:</span> {sch.contact_person}
                    </div>
                  )}
                  {sch.notes && (
                    <div>
                      <span className="text-slate-500">Ghi chú:</span> {sch.notes}
                    </div>
                  )}
                </div>
              )}
              footer={
                <div className="flex items-center justify-between">
                  <span>TỔNG ({campaignSummary.total_schools} trường)</span>
                  <span className="text-purple-700">{campaignSummary.total_tickets} phiếu</span>
                </div>
              }
            />
            <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-[5px]">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-slate-800 font-bold border-b border-slate-200 text-left">
                    <th className="py-2.5 px-3 text-center w-12">STT</th>
                    <th className="py-2.5 px-3 w-56">Tên Trường Học</th>
                    <th className="py-2.5 px-3 max-w-xs">Địa Chỉ</th>
                    <th className="py-2.5 px-3 text-center w-32">Các Đợt Đã Ghé</th>
                    <th className="py-2.5 px-3 text-center w-28">Tổng Phiếu Thu</th>
                    <th className="py-2.5 px-3">Ban Giám Hiệu / Người Liên Hệ</th>
                    <th className="py-2.5 px-3">Ghi Chú Đánh Giá Chung</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {(campaignSummary.schools_data || []).map((sch: any, idx: number) => (
                    <tr key={sch.school_id || idx} className="hover:bg-slate-50/80 transition">
                      <td className="py-2.5 px-3 text-center font-bold text-slate-400">{idx + 1}</td>
                      <td className="py-2.5 px-3 font-bold text-slate-900">{sch.name}</td>
                      <td className="py-2.5 px-3 text-slate-600 max-w-xs">{sch.address}</td>
                      <td className="py-2.5 px-3 text-center">
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-blue-50 text-blue-800 border border-blue-200">
                          {sch.rounds_display}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center font-black text-purple-700 text-sm">
                        {sch.total_tickets}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700">{sch.contact_person}</td>
                      <td className="py-2.5 px-3 text-slate-600 max-w-xs">{sch.notes || '—'}</td>
                    </tr>
                  ))}
                  {/* Hàng Tổng Cộng Căn Gióng Chuẩn Cột */}
                  <tr className="bg-slate-50 font-black text-slate-900 border-t-2 border-slate-200">
                    <td colSpan={4} className="py-2.5 px-3 uppercase text-xs text-left">
                      TỔNG ({campaignSummary.total_schools} TRƯỜNG ĐỐI TÁC)
                    </td>
                    <td className="py-2.5 px-3 text-center text-xs text-purple-700 font-black text-sm">
                      {campaignSummary.total_tickets} phiếu
                    </td>
                    <td colSpan={2} className="text-center text-slate-400 text-xs">
                      —
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* BẢNG 3: TỔNG THU TỪNG NGƯỜI */}
          {renderStaffTicketStatsSection(
            campaignSummary.staff_ticket_stats,
            '5. Tổng Thu Từng Người'
          )}

          {/* BẢNG 4: DANH SÁCH HỌC SINH (chỉ phiếu rõ ràng tên, SĐT thuộc chiến dịch này) */}
          {renderRegisteredStudentsSection(
            campaignSummary.registered_students || [],
            Array.isArray(campaignSummary.staff_ticket_stats) && campaignSummary.staff_ticket_stats.length > 0
              ? '6. Danh Sách Học Sinh'
              : '5. Danh Sách Học Sinh'
          )}

          {/* GHI CHÚ THỰC ĐỊA TOÀN CHIẾN DỊCH (Chỉ hiển thị nếu có ghi chú) */}
          {Array.isArray(campaignSummary.field_notes) && campaignSummary.field_notes.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-extrabold text-slate-800 uppercase tracking-wide">
                  {Array.isArray(campaignSummary.staff_ticket_stats) && campaignSummary.staff_ticket_stats.length > 0
                    ? '7. Ghi Chú Thực Địa Toàn Chiến Dịch'
                    : '6. Ghi Chú Thực Địa Toàn Chiến Dịch'}
                </h2>
                <span className="text-[11px] text-slate-500 font-medium whitespace-nowrap shrink-0">
                  ({campaignSummary.field_notes.length} ghi chú)
                </span>
              </div>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-[5px] bg-slate-50/40">
                {campaignSummary.field_notes.map((fn: any, idx: number) => (
                  <div key={fn.id || idx} className="p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-bold text-slate-900">
                        {fn.round_name && (
                          <span className="inline-block mr-1.5 px-1.5 py-0.5 rounded bg-blue-50 text-[#0f3b7d] border border-blue-200 text-[10px] font-bold">
                            {fn.round_name}
                          </span>
                        )}
                        {fn.school_name || 'Điểm trường'} • <span className="text-[#0f3b7d]">{fn.category || 'Ghi chú thực địa'}</span>
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {[fn.author_name, fn.created_at ? formatDateTime(fn.created_at) : ''].filter(Boolean).join(' • ')}
                      </span>
                    </div>
                    <p className="text-slate-700 leading-relaxed">{fn.content}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================= 3. GIAO DIỆN CHẾ ĐỘ 2: BÁO CÁO TỪNG ĐỢT LẺ ================= */}
      {viewMode === 'round' && (
        <>
          {currentReport ? (
            <div className="bg-white rounded-[5px] border border-slate-200/90 shadow-xs p-6 sm:p-8 space-y-6 print:shadow-none print:border-none print:p-0">
              {/* Header Báo Cáo Không Căn Giữa */}
              <div className="border-b border-slate-200 pb-4 flex items-center justify-between gap-3 flex-wrap">
                <h1 className="text-lg sm:text-2xl font-black text-[#0f3b7d] uppercase tracking-wide">
                  BÁO CÁO TỔNG KẾT CHIẾN DỊCH TUYỂN SINH
                </h1>
                <span className="px-2.5 py-0.5 rounded-[4px] bg-emerald-50 text-emerald-800 text-[11px] font-bold border border-emerald-200">
                  ✅ ĐÃ HOÀN THÀNH CÔNG TÁC
                </span>
              </div>

              {/* 1. THÔNG TIN CHUNG CHUYẾN ĐI (Hiển thị danh sách bullet chuẩn như Hình 2) */}
              <div className="space-y-3">
                <h3 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
                  1. Thông Tin Chung Chuyến Đi
                </h3>
                <ul className="list-disc pl-5 space-y-2 text-sm text-slate-800 marker:text-slate-900 leading-relaxed">
                  <li>
                    <strong className="font-bold text-slate-900">Tên chuyến đi / lộ trình:</strong>{' '}
                    <span className="text-slate-800">{currentReport.trip_name || 'Chuyến đi tuyển sinh'}</span>
                  </li>
                  <li>
                    <strong className="font-bold text-slate-900">Mã chuyến đi:</strong>{' '}
                    <span className="inline-block px-2 py-0.5 bg-slate-100 text-slate-700 font-mono text-xs rounded border border-slate-200/80 align-middle">
                      {currentReport.trip_id || currentReport.trip_code}
                    </span>
                  </li>
                  {currentReport.trip_code && currentReport.trip_code !== currentReport.trip_id && (
                    <li>
                      <strong className="font-bold text-slate-900">Mã ký hiệu:</strong>{' '}
                      <span className="inline-block px-2 py-0.5 bg-slate-100 text-slate-700 font-mono text-xs rounded border border-slate-200/80 align-middle">
                        {currentReport.trip_code}
                      </span>
                    </li>
                  )}
                  {currentReport.campaign_id && (
                    <li>
                      <strong className="font-bold text-slate-900">Mã chiến dịch liên kết:</strong>{' '}
                      <span className="inline-block px-2 py-0.5 bg-slate-100 text-slate-700 font-mono text-xs rounded border border-slate-200/80 align-middle">
                        {currentReport.campaign_id}
                      </span>
                    </li>
                  )}
                  <li>
                    <strong className="font-bold text-slate-900">Thời điểm lập báo cáo:</strong>{' '}
                    <span className="text-slate-800">{formatDateTime(currentReport.created_at)}</span>
                  </li>
                  <li>
                    <strong className="font-bold text-slate-900">Trạng thái chuyến đi:</strong>{' '}
                    <span className="text-slate-800">{currentReport.status || currentReport.trip_status || 'completed'}</span>
                  </li>
                  <li>
                    <strong className="font-bold text-slate-900">Thời gian khởi tạo:</strong>{' '}
                    <span className="text-slate-800">
                      {formatDateTime(currentReport.trip_created_at || currentReport.created_at)}
                    </span>
                  </li>
                  <li>
                    <strong className="font-bold text-slate-900">Điểm xuất phát:</strong>{' '}
                    <span className="text-slate-800">{formatStartPoint(currentReport.start_point)}</span>
                  </li>
                  <li>
                    <strong className="font-bold text-slate-900">Đoàn cán bộ tuyển sinh:</strong>{' '}
                    <span className="text-slate-800">
                      {formatStaffList(currentReport.assigned_staff, currentReport.leader_name)}
                    </span>
                  </li>
                </ul>
              </div>

              {/* 2. Kết Quả Thực Hiện (KPIs Căn Đều) */}
              {(() => {
                const roundRegisteredStudents = extractRegisteredStudentsFromSchools(currentReport.schools_data || []);
                return (
              <div className="space-y-2">
                <h3 className="text-xs sm:text-sm font-bold text-slate-900 uppercase tracking-wide">
                  2. KẾT QUẢ THỰC HIỆN
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3.5">
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 sm:p-4 flex items-center gap-2.5 sm:gap-3">
                    <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-blue-100 text-[#0f3b7d] flex items-center justify-center shrink-0">
                      <School className="w-4 h-4 sm:w-5 sm:h-5 text-[#0f3b7d]" />
                    </div>
                    <div className="min-w-0">
                      <span className="text-[10px] sm:text-[11px] font-bold text-slate-500 uppercase block truncate">Trường tiếp cận</span>
                      <p className="text-base sm:text-xl font-black text-slate-900">
                        {currentReport.schools_visited ?? 0}{' '}
                        <span className="text-[11px] sm:text-xs font-medium text-slate-500">/ {currentReport.total_schools}</span>
                      </p>
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 sm:p-4 flex items-center gap-2.5 sm:gap-3">
                    <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
                      <span className="text-base sm:text-lg">🎫</span>
                    </div>
                    <div className="min-w-0">
                      <span className="text-[10px] sm:text-[11px] font-bold text-slate-500 uppercase block truncate">Tổng phiếu thu</span>
                      <p className="text-base sm:text-xl font-black text-purple-700">
                        {currentReport.total_tickets} <span className="text-[11px] sm:text-xs font-medium text-slate-500">phiếu</span>
                      </p>
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 sm:p-4 flex items-center gap-2.5 sm:gap-3">
                    <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                      <span className="text-base sm:text-lg">🎓</span>
                    </div>
                    <div className="min-w-0">
                      <span className="text-[10px] sm:text-[11px] font-bold text-slate-500 uppercase block truncate">Học sinh điền form</span>
                      <p className="text-base sm:text-xl font-black text-emerald-700">
                        {roundRegisteredStudents.length} <span className="text-[11px] sm:text-xs font-medium text-slate-500">học sinh</span>
                      </p>
                    </div>
                  </div>
                </div>
              </div>
                );
              })()}

              {/* 3. Bảng Kết Quả Thực Địa Các Điểm Trường Căn Gióng Chuẩn Cột */}
              {(() => {
                const countSchoolFormStudents = (sch: any) =>
                  (Array.isArray(sch?.tickets) ? sch.tickets : []).filter(
                    (t: any) =>
                      t &&
                      !t.is_deleted &&
                      t.source !== 'MANUAL_COUNT' &&
                      ((t.student_name && String(t.student_name).trim()) || (t.phone && String(t.phone).trim()))
                  ).length;
                const totalRoundFormStudents = extractRegisteredStudentsFromSchools(currentReport.schools_data || []).length;

                return (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs sm:text-sm font-bold text-slate-900 uppercase tracking-wide min-w-0">
                    <span className="sm:hidden">3. Kết quả theo trường</span>
                    <span className="hidden sm:inline">3. BẢNG KẾT QUẢ THỰC ĐỊA CÁC ĐIỂM TRƯỜNG</span>
                  </h3>
                  <span className="text-[11px] text-slate-500 font-medium whitespace-nowrap shrink-0">
                    ({(currentReport.schools_data || []).length} trường)
                  </span>
                </div>

                <MobileAccordionList
                  items={currentReport.schools_data || []}
                  getKey={(sch: any, idx: number) => sch.school_id || idx}
                  emptyText="Chưa có thông tin điểm trường"
                  renderSummary={(sch: any) => {
                    const activeTickets = Array.isArray(sch.tickets)
                      ? sch.tickets.filter((t: any) => !t?.is_deleted)
                      : [];
                    const ticketsCount =
                      sch.tickets_collected != null
                        ? sch.tickets_collected
                        : computeSingleWaypointTickets(activeTickets);
                    const visitedTime = sch.visited_at
                      ? formatDateTime(sch.visited_at)
                      : sch.is_visited
                        ? 'Đã hoàn tất'
                        : 'Chưa tiếp cận';
                    return {
                      title: sch.name,
                      subtitle: visitedTime,
                      badge: (
                        <span className="inline-block px-2 py-0.5 rounded-[4px] bg-purple-50 text-purple-700 text-[11px] font-extrabold border border-purple-200">
                          {ticketsCount} phiếu
                        </span>
                      ),
                    };
                  }}
                  renderDetails={(sch: any) => (
                    <div className="space-y-1">
                      <div>
                        <span className="text-slate-500">Địa chỉ:</span> {sch.address || 'Chưa có'}
                      </div>
                      <div>
                        <span className="text-slate-500">Học sinh điền form:</span>{' '}
                        <strong className="text-emerald-700">{countSchoolFormStudents(sch)} học sinh</strong>
                      </div>
                    </div>
                  )}
                  footer={
                    currentReport.schools_data && currentReport.schools_data.length > 0 ? (
                      <div className="flex items-center justify-between gap-2">
                        <span>TỔNG CỘNG ({currentReport.schools_data.length} trường)</span>
                        <span className="text-purple-700">
                          {currentReport.total_tickets} phiếu • <span className="text-emerald-700">{totalRoundFormStudents} HS</span>
                        </span>
                      </div>
                    ) : undefined
                  }
                />
                <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-[5px]">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100 text-slate-800 font-bold border-b border-slate-200 text-left">
                        <th className="py-2.5 px-3 text-center w-12">STT</th>
                        <th className="py-2.5 px-3 w-56">Tên Trường Học</th>
                        <th className="py-2.5 px-3 max-w-xs">Địa Chỉ</th>
                        <th className="py-2.5 px-3 w-36">Thời Gian Ghé</th>
                        <th className="py-2.5 px-3 text-center w-28">Số Phiếu Thu</th>
                        <th className="py-2.5 px-3 text-center w-28">HS Điền Form</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700">
                      {(currentReport.schools_data && currentReport.schools_data.length > 0) ? (
                        currentReport.schools_data.map((sch: any, idx: number) => {
                          const activeTickets = Array.isArray(sch.tickets)
                            ? sch.tickets.filter((t: any) => !t?.is_deleted)
                            : [];
                          const ticketsCount =
                            sch.tickets_collected != null
                              ? sch.tickets_collected
                              : computeSingleWaypointTickets(activeTickets);
                          const formCount = countSchoolFormStudents(sch);
                          const visitedTime = sch.visited_at
                            ? formatDateTime(sch.visited_at)
                            : (sch.is_visited ? 'Đã hoàn tất' : 'Chưa tiếp cận');

                          return (
                            <tr key={sch.school_id || idx} className="hover:bg-slate-50/80 transition">
                              <td className="py-2.5 px-3 text-center font-bold text-slate-400">{idx + 1}</td>
                              <td className="py-2.5 px-3 font-bold text-slate-900">{sch.name}</td>
                              <td className="py-2.5 px-3 text-slate-600 max-w-xs">{sch.address || 'Chưa có'}</td>
                              <td className="py-2.5 px-3 text-slate-700">{visitedTime}</td>
                              <td className="py-2.5 px-3 text-center font-black text-purple-700 text-sm">{ticketsCount}</td>
                              <td className="py-2.5 px-3 text-center font-bold text-emerald-700 text-sm">{formCount}</td>
                            </tr>
                          );
                        })
                      ) : (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-slate-400">Chưa có thông tin điểm trường</td>
                        </tr>
                      )}
                      {/* Dòng tổng cộng căn gióng chuẩn cột */}
                      {currentReport.schools_data && currentReport.schools_data.length > 0 && (
                        <tr className="bg-slate-50 font-black text-slate-900 border-t-2 border-slate-200">
                          <td colSpan={4} className="py-2.5 px-3 uppercase text-xs text-left">
                            TỔNG CỘNG ({currentReport.schools_data.length} TRƯỜNG)
                          </td>
                          <td className="py-2.5 px-3 text-center text-xs text-purple-700 font-black text-sm">
                            {currentReport.total_tickets} phiếu
                          </td>
                          <td className="py-2.5 px-3 text-center text-xs text-emerald-700 font-black text-sm">
                            {totalRoundFormStudents} HS
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
                );
              })()}

              {/* 4. TỔNG THU TỪNG NGƯỜI */}
              {renderStaffTicketStatsSection(
                currentReport.staff_ticket_stats,
                '4. Tổng Thu Từng Người'
              )}

              {/* 5. DANH SÁCH HỌC SINH (chỉ phiếu rõ ràng tên, SĐT của đúng chuyến đi này) */}
              {renderRegisteredStudentsSection(
                extractRegisteredStudentsFromSchools(currentReport.schools_data || []),
                Array.isArray(currentReport.staff_ticket_stats) && currentReport.staff_ticket_stats.length > 0
                  ? '5. Danh Sách Học Sinh'
                  : '4. Danh Sách Học Sinh'
              )}

              {/* 6. GHI CHÚ THỰC ĐỊA TRONG CHUYẾN ĐI (Chỉ hiển thị nếu có ghi chú tạo trong chuyến đi) */}
              {Array.isArray(currentReport.field_notes) && currentReport.field_notes.length > 0 && (
                <div className="space-y-3">
                  <h2 className="text-sm font-extrabold text-slate-800 uppercase tracking-wide">
                    {Array.isArray(currentReport.staff_ticket_stats) && currentReport.staff_ticket_stats.length > 0
                      ? '6. Ghi Chú Thực Địa Trong Chuyến Đi'
                      : '5. Ghi Chú Thực Địa Trong Chuyến Đi'}
                  </h2>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-[5px] bg-slate-50/40">
                    {currentReport.field_notes.map((fn: any, idx: number) => (
                      <div key={fn.id || idx} className="p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="font-bold text-slate-900">
                            {fn.school_name || 'Điểm trường'} • <span className="text-[#0f3b7d]">{fn.category || 'Ghi chú thực địa'}</span>
                          </span>
                          <span className="text-[11px] text-slate-400">
                            {[fn.author_name, fn.created_at ? formatDateTime(fn.created_at) : ''].filter(Boolean).join(' • ')}
                          </span>
                        </div>
                        <p className="text-slate-700 leading-relaxed">{fn.content}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            </div>
          ) : (
            <div className="py-16 text-center bg-white rounded-[5px] border border-slate-200/80 p-6">
              <p className="text-slate-700 font-bold mb-2">Chưa chọn đợt báo cáo nào</p>
              <p className="text-xs text-slate-500 mb-4">Vui lòng chọn một đợt trên menu hoặc chuyển sang Báo cáo tổng hợp.</p>
              {campaignSummary && isMultiRound ? (
                <button
                  type="button"
                  onClick={() => setViewMode('summary')}
                  className="px-4 py-2 bg-[#0f3b7d] text-white text-xs font-bold rounded-[5px] transition cursor-pointer"
                >
                  Xem báo cáo tổng hợp toàn chiến dịch
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => navigate('/reports')}
                  className="px-4 py-2 bg-[#0f3b7d] text-white text-xs font-bold rounded-[5px] transition cursor-pointer"
                >
                  Quay lại danh sách báo cáo
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default ReportPage;
