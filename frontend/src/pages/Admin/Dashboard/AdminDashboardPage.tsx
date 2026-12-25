import React, { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ClipboardCheck,
  Users,
  Flag,
  TrendingUp,
  Building2,
  Calendar,
  RefreshCw,
  ArrowUpRight,
  BarChart3,
  Inbox,
  Compass,
  Clock,
  ArrowRight,
  Plus,
} from 'lucide-react';
import { dashboardApi, campaignApi, visitApi } from '../../../services/api';
import { AnimatedCounter } from '../../../components/common/AnimatedCounter';
import { useAppStore } from '../../../store/useAppStore';

export const AdminDashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAppStore();
  const isAdmin = Boolean(user?.is_admin || user?.role === 'admin');
  const campaignsTarget = isAdmin ? '/admin/campaigns' : '/staff/campaigns';
  const [hoveredMajor, setHoveredMajor] = useState<string | null>(null);
  const [trendPeriod, setTrendPeriod] = useState<'day' | 'month' | 'year'>('day');

  // Lấy dữ liệu thống kê tổng hợp thực tế từ backend endpoint /api/dashboard/stats
  const {
    data: dashboardData,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ['dashboard-stats', trendPeriod],
    queryFn: () => dashboardApi.getStats(undefined, trendPeriod),
    staleTime: 10000,
  });

  // Lấy danh sách chiến dịch trực tiếp để đồng bộ tức thời
  const { data: directCampaigns = [] } = useQuery({
    queryKey: ['dashboard-campaigns'],
    queryFn: () => campaignApi.getAll(),
    staleTime: 10000,
  });

  // Lấy 4 lượt ghé thăm trường gần nhất để cân chiều cao với cột phải
  const { data: visitsData } = useQuery({
    queryKey: ['dashboard-recent-visits'],
    queryFn: () => visitApi.getVisits({ limit: 4 }),
    staleTime: 10000,
  });
  const recentVisits = (visitsData?.items || []).slice(0, 4);

  // Dữ liệu thực tế từ Database (Mặc định là 0 nếu chưa có dữ liệu)
  const kpi = dashboardData?.kpi_metrics || {
    visitedSchools: 0,
    totalSchools: 0,
    totalSurveys: 0,
    surveyGrowthRate: '0%',
    totalCampaigns: 0,
    activeCampaigns: 0,
    totalUsers: 0,
    activeBusCrews: 0,
    totalDistanceKm: 0,
    distanceTargetKm: 2500,
    activeStaff: 0,
    totalReports: 0,
    targetProvinces: 0,
  };

  const topMajors = dashboardData?.top_majors || [];
  const weeklyTrend = useMemo(
    () => dashboardData?.weekly_trend || [],
    [dashboardData?.weekly_trend]
  );

  // Danh sách Chiến dịch đang triển khai (Active / Deployed / Assigned)
  const activeCampaigns = useMemo(() => {
    if (Array.isArray(dashboardData?.active_campaigns)) {
      return dashboardData.active_campaigns;
    }
    const activeStatuses = ['assigned', 'in_progress', 'active', 'ongoing', 'deployed'];
    const inactiveStatuses = ['completed', 'cancelled', 'archived', 'closed', 'draft'];
    return directCampaigns.filter((c: any) => {
      const st = String(c.status || '').toLowerCase();
      if (inactiveStatuses.includes(st)) return false;
      return (
        activeStatuses.includes(st) ||
        Boolean(c.deployed_trip_id) ||
        Boolean(c.team?.leader_name)
      );
    });
  }, [dashboardData?.active_campaigns, directCampaigns]);

  // Phân tách Chiến dịch đang triển khai vs Chiến dịch quá hạn (theo ngày kết thúc/bắt đầu)
  const { runningCampaigns, overdueCampaigns } = useMemo(() => {
    const todayYmd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
    const running: any[] = [];
    const overdue: any[] = [];
    for (const c of activeCampaigns) {
      const rawRef = String(c.end_date || c.start_date || '').trim();
      const refYmd = /^\d{4}-\d{2}-\d{2}/.test(rawRef) ? rawRef.slice(0, 10) : '';
      if (refYmd && refYmd < todayYmd) {
        overdue.push(c);
      } else {
        running.push(c);
      }
    }
    return { runningCampaigns: running, overdueCampaigns: overdue };
  }, [activeCampaigns]);

  // Danh sách Chiến dịch gần nhất (Recent Campaigns)
  const recentCampaigns = useMemo(() => {
    if (Array.isArray(dashboardData?.recent_campaigns) && dashboardData.recent_campaigns.length > 0) {
      return dashboardData.recent_campaigns;
    }
    return directCampaigns.slice(0, 5);
  }, [dashboardData?.recent_campaigns, directCampaigns]);

  // Định dạng ngày hiển thị dd/mm/yyyy
  const formatDate = (dateStr?: string | null) => {
    if (!dateStr) return '';
    try {
      const cleanStr = String(dateStr).trim();
      const datePart = cleanStr.includes('T') ? cleanStr.split('T')[0] : cleanStr.split(' ')[0];
      const parts = datePart.split('-');
      if (parts.length === 3 && parts[0].length === 4) {
        return `${parts[2]}/${parts[1]}/${parts[0]}`;
      }
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return dateStr;
      return `${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getFullYear()}`;
    } catch {
      return String(dateStr);
    }
  };

  // Badge trạng thái chiến dịch (tự động nhận diện quá hạn nếu chưa hoàn thành/hủy)
  const getStatusBadge = (status?: string, camp?: any) => {
    const s = String(status || '').toLowerCase();
    const inactiveStatuses = ['completed', 'cancelled', 'archived', 'closed', 'draft'];
    if (camp && !inactiveStatuses.includes(s)) {
      const todayYmd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
      const rawRef = String(camp.end_date || camp.start_date || '').trim();
      const refYmd = /^\d{4}-\d{2}-\d{2}/.test(rawRef) ? rawRef.slice(0, 10) : '';
      if (refYmd && refYmd < todayYmd) {
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 shrink-0">
            Quá hạn
          </span>
        );
      }
    }
    if (s === 'deployed') {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          Đã triển khai
        </span>
      );
    }
    if (s === 'assigned' || s === 'in_progress' || s === 'active') {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
          Đang triển khai
        </span>
      );
    }
    if (s === 'completed') {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200 shrink-0">
          Hoàn thành
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
        Lên kế hoạch
      </span>
    );
  };

  const maxBarSurveys = useMemo(
    () => Math.max(...weeklyTrend.map((d) => d.surveys || 0), 1),
    [weeklyTrend]
  );

  return (
    <div className="space-y-3 sm:space-y-5 max-w-[1600px] mx-auto bg-slate-50 min-h-screen">
      {/* 1. Header Toolbar */}
      <div className="flex items-center justify-between gap-2.5 sm:gap-4 bg-white px-3 py-2.5 sm:px-5 sm:py-4 rounded-lg border border-slate-200/80 shadow-xs">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-[#0f3b7d] text-white flex items-center justify-center shadow-xs shrink-0">
              <TrendingUp className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-[15px] sm:text-xl font-bold text-slate-900 tracking-tight leading-snug">
                <span className="sm:hidden">Tổng quan Tuyển sinh</span>
                <span className="hidden sm:inline">Bảng Điều Khiển Tổng Quan Tuyển Sinh</span>
              </h1>
              <p className="hidden sm:block text-xs text-slate-500 mt-0.5">
                Theo dõi thời gian thực tiến độ tiếp cận trường học, thu thập phiếu và lộ trình các chuyến đi
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => refetch()}
            disabled={isFetching}
            className="flex items-center gap-1.5 px-2.5 py-1.5 sm:px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 shadow-xs transition-colors cursor-pointer disabled:opacity-50"
            title="Làm mới số liệu"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-slate-600 ${isFetching ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{isFetching ? 'Đang tải...' : 'Cập nhật'}</span>
          </button>
        </div>
      </div>

      {/* 2. KHỐI 1: HÀNG THẺ CHỈ SỐ KPI CỐT LÕI (4 Metric Cards) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        {/* Card 1: Tổng số trường */}
        <div className="bg-white p-3 sm:p-5 rounded-lg border border-slate-200/80 shadow-xs hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] sm:text-xs font-semibold text-slate-500 leading-tight">Tổng Số Trường</span>
            <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
          </div>
          <div className="mt-2 sm:mt-3">
            <div className="text-lg sm:text-2xl font-bold text-slate-900 flex items-baseline gap-1">
              <AnimatedCounter value={kpi.totalSchools} />
              <span className="text-xs sm:text-sm font-semibold text-slate-500">trường</span>
            </div>
            <div className="mt-1.5 sm:mt-2.5 flex items-center justify-between text-[11px] sm:text-xs text-slate-600">
              <span>Đã tiếp cận:</span>
              <span className="font-semibold text-blue-600">{kpi.visitedSchools}</span>
            </div>
            <div className="w-full bg-slate-100 rounded-full h-1 sm:h-1.5 mt-1 sm:mt-1.5 overflow-hidden">
              <div
                className="bg-blue-600 h-1 sm:h-1.5 rounded-full transition-all duration-1000"
                style={{ width: `${kpi.totalSchools > 0 ? (kpi.visitedSchools / kpi.totalSchools) * 100 : 0}%` }}
              />
            </div>
          </div>
        </div>

        {/* Card 2: Tổng phiếu khảo sát thu thập */}
        <div className="bg-white p-3 sm:p-5 rounded-lg border border-slate-200/80 shadow-xs hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] sm:text-xs font-semibold text-slate-500 leading-tight">Phiếu Khảo Sát</span>
            <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
          </div>
          <div className="mt-2 sm:mt-3">
            <div className="text-lg sm:text-2xl font-bold text-slate-900 flex items-baseline gap-1">
              <AnimatedCounter value={kpi.totalSurveys} />
              <span className="text-xs sm:text-sm font-semibold text-slate-500">phiếu</span>
            </div>
            <div className="mt-1.5 sm:mt-2.5 flex items-center gap-1 text-[11px] sm:text-xs">
              <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded-md truncate">
                <ArrowUpRight className="w-3 h-3 shrink-0" />
                {kpi.totalSurveys > 0 ? `${kpi.totalSurveys} phiếu` : 'Chưa có'}
              </span>
              <span className="hidden sm:inline text-slate-400">thu thập qua QR</span>
            </div>
            <div className="w-full bg-slate-100 rounded-full h-1 sm:h-1.5 mt-1 sm:mt-1.5 overflow-hidden">
              <div
                className="bg-purple-600 h-1 sm:h-1.5 rounded-full transition-all duration-1000"
                style={{ width: `${kpi.totalSurveys > 0 ? 100 : 0}%` }}
              />
            </div>
          </div>
        </div>

        {/* Card 3: Chiến dịch */}
        <div className="bg-white p-3 sm:p-5 rounded-lg border border-slate-200/80 shadow-xs hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] sm:text-xs font-semibold text-slate-500 leading-tight">Chiến Dịch</span>
            <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <Flag className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
          </div>
          <div className="mt-2 sm:mt-3">
            <div className="text-lg sm:text-2xl font-bold text-slate-900 flex items-baseline gap-1">
              <AnimatedCounter value={kpi.totalCampaigns ?? kpi.activeCampaigns ?? 0} />
              <span className="text-xs sm:text-sm font-semibold text-slate-500">chiến dịch</span>
            </div>
            <div className="mt-1.5 sm:mt-2.5 flex items-center justify-between gap-1 text-[11px] sm:text-xs">
              <span className="font-medium text-slate-600 truncate">
                <span className="font-bold text-emerald-600">{runningCampaigns.length}</span> chạy
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded-md shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {runningCampaigns.length > 0 ? 'Đang chạy' : 'Kế hoạch'}
              </span>
            </div>
            <div className="w-full bg-slate-100 rounded-full h-1 sm:h-1.5 mt-1 sm:mt-1.5 overflow-hidden">
              <div
                className="bg-emerald-500 h-1 sm:h-1.5 rounded-full transition-all duration-1000"
                style={{ width: `${(kpi.totalCampaigns || activeCampaigns.length) > 0 ? 100 : 0}%` }}
              />
            </div>
          </div>
        </div>

        {/* Card 4: Số người dùng (tài khoản) */}
        <div className="bg-white p-3 sm:p-5 rounded-lg border border-slate-200/80 shadow-xs hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] sm:text-xs font-semibold text-slate-500 leading-tight">Người Dùng</span>
            <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
              <Users className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
          </div>
          <div className="mt-2 sm:mt-3">
            <div className="text-lg sm:text-2xl font-bold text-slate-900 flex items-baseline gap-1">
              <AnimatedCounter value={kpi.totalUsers ?? 1} />
              <span className="text-xs sm:text-sm font-semibold text-slate-500">tài khoản</span>
            </div>
            <div className="mt-1.5 sm:mt-2.5 flex items-center justify-between text-[11px] sm:text-xs text-slate-600">
              <span className="hidden sm:inline">Tài khoản hệ thống</span>
              <span className="text-amber-600 font-semibold">Hoạt động</span>
            </div>
            <div className="w-full bg-slate-100 rounded-full h-1 sm:h-1.5 mt-1 sm:mt-1.5 overflow-hidden">
              <div
                className="bg-amber-500 h-1 sm:h-1.5 rounded-full transition-all duration-1000"
                style={{ width: `${kpi.totalUsers && kpi.totalUsers > 0 ? 100 : 50}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* 3. KHỐI CHÍNH: CỘT TRÁI (TOP NGÀNH, TIẾN ĐỘ & LỊCH SỬ GHÉ THĂM) - CỘT PHẢI (QUÁ HẠN, ĐANG TRIỂN KHAI & GẦN NHẤT) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-6 items-stretch">
        {/* ========================================================================= */}
        {/* CỘT TRÁI (7 CỘT): TOP NGÀNH HỌC, TIẾN ĐỘ & LỊCH SỬ GHÉ THĂM */}
        {/* ========================================================================= */}
        <div className="lg:col-span-7 xl:col-span-7 space-y-3 sm:space-y-5 flex flex-col h-full">
          {/* Biểu đồ 1: Top Ngành Học Thu Hút Sự Quan Tâm */}
          <div className="bg-white p-3 sm:p-5 rounded-lg border border-slate-200/80 shadow-xs flex flex-col justify-between min-h-[210px]">
            <div>
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-blue-600" />
                    Top Ngành Học Được Quan Tâm
                  </h2>
                </div>
                <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                  {kpi.totalSurveys > 0 ? `${kpi.totalSurveys} phiếu` : 'Khảo sát'}
                </span>
              </div>

              {topMajors.length === 0 ? (
                <div className="flex flex-col items-center justify-center mt-4 min-h-[215px] text-center text-slate-400">
                  <Inbox className="w-6 h-6 text-slate-300 mb-1.5 stroke-1.5" />
                  <p className="text-xs font-semibold text-slate-500">Chưa có dữ liệu</p>
                </div>
              ) : (
                <div className="space-y-3 mt-4 min-h-[215px]">
                  {topMajors.slice(0, 5).map((item, idx) => {
                    const barGradients = [
                      'from-blue-500 to-indigo-600',
                      'from-indigo-500 to-purple-600',
                      'from-emerald-500 to-teal-600',
                      'from-amber-500 to-orange-600',
                      'from-rose-500 to-pink-600',
                    ];
                    const barTextColors = [
                      'text-blue-600',
                      'text-indigo-600',
                      'text-emerald-600',
                      'text-amber-600',
                      'text-rose-600',
                    ];
                    const gradientCls = barGradients[idx % barGradients.length];
                    const textCls = barTextColors[idx % barTextColors.length];
                    return (
                    <div
                      key={item.major}
                      className="space-y-1.5 cursor-pointer group"
                      onMouseEnter={() => setHoveredMajor(item.major)}
                      onMouseLeave={() => setHoveredMajor(null)}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-800 group-hover:text-blue-600 transition-colors">
                          {item.major}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="text-slate-400 font-normal">{item.count.toLocaleString()} phiếu</span>
                          <span className={`font-bold ${textCls}`}>{item.percentage}%</span>
                        </div>
                      </div>
                      <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden p-0.5">
                        <div
                          className={`h-full rounded-full bg-gradient-to-r ${gradientCls} transition-all duration-700 ${
                            hoveredMajor === item.major ? 'scale-y-125' : ''
                          }`}
                          style={{ width: `${Math.max(Math.min(item.percentage, 100), 4)}%` }}
                        />
                      </div>
                    </div>
                  );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Biểu đồ 2: Tiến Độ Thu Thập Phiếu Khảo Sát (Cột dọc theo ngày) */}
          <div className="bg-white p-3 sm:p-5 rounded-lg border border-slate-200/80 shadow-xs flex flex-col justify-between">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-emerald-600" />
                  Tiến Độ Thu Thập Phiếu Khảo Sát
                </h2>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                  <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200/70">
                    {(
                      [
                        { key: 'day', label: '7 ngày' },
                        { key: 'month', label: 'Tháng' },
                        { key: 'year', label: 'Năm' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setTrendPeriod(opt.key)}
                        className={`px-2 py-0.5 rounded-md transition cursor-pointer ${
                          trendPeriod === opt.key
                            ? 'bg-white text-slate-900 shadow-2xs font-bold'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  {weeklyTrend.length > 0 && (
                    <>
                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                        {weeklyTrend.reduce((sum, d) => sum + (d.surveys || 0), 0)} phiếu
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                        TB {(weeklyTrend.reduce((sum, d) => sum + (d.surveys || 0), 0) / weeklyTrend.length).toFixed(1)}/
                        {trendPeriod === 'day' ? 'ngày' : trendPeriod === 'month' ? 'tháng' : 'năm'}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {weeklyTrend.length === 0 ? (
                <div className="flex flex-col items-center justify-center pt-2 min-h-[275px] text-center text-slate-400">
                  <Calendar className="w-6 h-6 text-slate-300 mb-1.5 stroke-1.5" />
                  <p className="text-xs font-semibold text-slate-500">Chưa có dữ liệu</p>
                </div>
              ) : (
                <div className="pt-2 min-h-[275px] flex flex-col justify-end">
                  <div className="flex gap-2.5">
                    {/* Y-Axis labels */}
                    <div className="flex flex-col justify-between h-60 pt-6 pb-0.5 text-[10px] font-medium text-slate-400 text-right w-6 shrink-0 tabular-nums">
                      <span>{maxBarSurveys}</span>
                      <span>{Math.ceil(maxBarSurveys / 2)}</span>
                      <span>0</span>
                    </div>

                    {/* Chart Plot Area */}
                    <div className="relative flex-1 h-60 border-b border-slate-200">
                      {/* Horizontal dashed gridlines */}
                      <div className="absolute inset-x-0 top-6 bottom-0 flex flex-col justify-between pointer-events-none">
                        <div className="border-t border-dashed border-slate-100 w-full" />
                        <div className="border-t border-dashed border-slate-100 w-full" />
                        <div />
                      </div>

                      {/* Bars */}
                      <div className="relative z-10 flex items-end justify-around gap-3 sm:gap-5 h-full px-4 sm:px-6 pt-6">
                        {weeklyTrend.map((d, idx) => {
                          const pct = Math.max(Math.round((d.surveys / maxBarSurveys) * 100), 10);
                          const colStyles = [
                            { bar: 'bg-blue-600', text: 'text-blue-700' },
                            { bar: 'bg-indigo-600', text: 'text-indigo-700' },
                            { bar: 'bg-emerald-600', text: 'text-emerald-700' },
                            { bar: 'bg-amber-500', text: 'text-amber-700' },
                            { bar: 'bg-rose-600', text: 'text-rose-700' },
                            { bar: 'bg-cyan-600', text: 'text-cyan-700' },
                            { bar: 'bg-purple-600', text: 'text-purple-700' },
                          ];
                          const style = colStyles[idx % colStyles.length];
                          return (
                            <div
                              key={d.week}
                              className="flex-1 max-w-[72px] h-full flex flex-col items-center justify-end group"
                              title={`${d.week}: ${d.surveys} phiếu (Lũy kế ${d.cumulativeSurveys})`}
                            >
                              <div className="w-full h-full flex items-end justify-center">
                                <div
                                  className={`w-9 sm:w-12 rounded-none ${style.bar} group-hover:opacity-90 transition-all duration-200 relative`}
                                  style={{ height: `${pct}%` }}
                                >
                                  <span className={`absolute -top-5 left-1/2 -translate-x-1/2 text-[11px] font-bold ${style.text} tabular-nums`}>
                                    {d.surveys}
                                  </span>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* X-Axis date labels */}
                  <div className="flex gap-2.5 pt-2.5">
                    <div className="w-6 shrink-0" />
                    <div className="flex-1 flex items-center justify-around gap-3 sm:gap-5 px-4 sm:px-6">
                      {weeklyTrend.map((d) => (
                        <span key={d.week} className="flex-1 max-w-[72px] text-center text-[11px] font-semibold text-slate-500 truncate">
                          {d.week}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Khối 3 (Cột trái): Lịch Sử Ghé Thăm Gần Đây (giãn flex-1 để cân đáy với cột phải) */}
          <div className="bg-white p-3 sm:p-5 rounded-lg border border-slate-200/80 shadow-xs flex flex-col justify-between flex-1">
            <div>
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-blue-50 text-[#0f3b7d] flex items-center justify-center shrink-0">
                    <Building2 className="w-4 h-4" />
                  </div>
                  <h2 className="text-base font-bold text-slate-900">Lịch Sử Ghé Thăm Gần Đây</h2>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/admin/visits')}
                  className="text-xs font-bold text-blue-700 hover:text-blue-900 transition cursor-pointer shrink-0"
                >
                  Xem tất cả
                </button>
              </div>

              {recentVisits.length === 0 ? (
                <div className="flex flex-col items-center justify-center min-h-[236px] text-center text-slate-400">
                  <Building2 className="w-6 h-6 text-slate-300 mb-1.5 stroke-1.5" />
                  <p className="text-xs font-semibold text-slate-500">Chưa có dữ liệu</p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 mt-2 min-h-[236px]">
                  {recentVisits.map((v: any) => {
                    const visitDate = v.visit_date || v.visited_at || v.created_at;
                    return (
                      <div
                        key={v.id || v._id}
                        onClick={() => navigate('/admin/visits')}
                        className="py-2.5 px-1.5 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer group flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-xs sm:text-sm text-slate-800 group-hover:text-blue-700 truncate">
                            {v.school_name || 'Điểm trường'}
                          </p>
                          {visitDate && (
                            <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1">
                              <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
                              <span>{formatDate(visitDate)}</span>
                            </p>
                          )}
                        </div>
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold shrink-0">
                          Đã ghé
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* CỘT PHẢI (5 CỘT): QUÁ HẠN (NẾU CÓ) -> ĐANG TRIỂN KHAI -> GẦN NHẤT */}
        {/* ========================================================================= */}
        <div className="lg:col-span-5 xl:col-span-5 space-y-3 sm:space-y-5 flex flex-col h-full">
          {/* KHỐI ĐẦU BÊN PHẢI: CHIẾN DỊCH QUÁ HẠN (NẾU CÓ) */}
          {overdueCampaigns.length > 0 && (
            <div className="bg-white p-3 sm:p-5 rounded-lg border border-amber-200 shadow-xs">
              <div className="flex items-center justify-between pb-3 border-b border-amber-100">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                    <Clock className="w-4 h-4" />
                  </div>
                  <h2 className="text-base font-bold text-slate-900">Chiến Dịch Quá Hạn</h2>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-200">
                    {overdueCampaigns.length} quá hạn
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate(isAdmin ? '/admin/campaigns?tab=assignment' : '/staff/campaigns')}
                    className="text-xs font-bold text-amber-700 hover:text-amber-900 transition cursor-pointer"
                  >
                    Xem tất cả
                  </button>
                </div>
              </div>

              <div className="divide-y divide-amber-100 mt-2 min-h-[236px]">
                {overdueCampaigns.slice(0, 4).map((camp: any) => {
                  const targetTripId = camp.deployed_trip_id || camp.id;
                  return (
                    <div
                      key={camp.id || camp._id}
                      onClick={() =>
                        navigate(
                          isAdmin
                            ? (targetTripId
                                ? `/admin/campaigns?tab=assignment&editTripId=${encodeURIComponent(String(targetTripId))}`
                                : '/admin/campaigns?tab=assignment')
                            : '/staff/campaigns'
                        )
                      }
                      className="py-2.5 px-1.5 rounded-lg hover:bg-amber-50/50 transition-colors cursor-pointer group flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-xs sm:text-sm text-slate-900 group-hover:text-amber-700 truncate">
                          {camp.name}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1">
                          <Calendar className="w-3 h-3 text-amber-600 shrink-0" />
                          <span>
                            {camp.start_date ? formatDate(camp.start_date) : ''}
                            {camp.end_date && camp.end_date !== camp.start_date ? ` → ${formatDate(camp.end_date)}` : ''}
                          </span>
                        </p>
                      </div>
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold shrink-0">
                        Quá hạn
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* KHỐI CHIẾN DỊCH ĐANG TRIỂN KHAI */}
          <div className="bg-white p-3 sm:p-5 rounded-lg border border-slate-200/80 shadow-xs flex flex-col justify-between">
            <div>
              {/* Header Khối */}
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                    <Compass className="w-4 h-4" />
                  </div>
                  <h2 className="text-base font-bold text-slate-900">Chiến Dịch Đang Triển Khai</h2>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold ${
                    runningCampaigns.length > 0
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-slate-100 text-slate-500 border border-slate-200'
                  }`}>
                    {runningCampaigns.length > 0 && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />}
                    {runningCampaigns.length} đang chạy
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate(campaignsTarget)}
                    className="text-xs font-bold text-blue-700 hover:text-blue-900 transition cursor-pointer"
                  >
                    Xem tất cả
                  </button>
                </div>
              </div>

              {/* Danh sách chiến dịch đang triển khai */}
              {runningCampaigns.length === 0 ? (
                <div className="flex flex-col items-center justify-center min-h-[236px] text-center text-slate-400">
                  <p className="text-xs font-semibold text-slate-500 mb-2.5">Chưa có chiến dịch</p>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => navigate('/admin/campaigns')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#0f3b7d] hover:bg-[#0c2f64] text-white text-xs font-bold rounded-lg shadow-xs transition cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Phân bổ chiến dịch</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="divide-y divide-slate-100 mt-2 min-h-[236px]">
                  {runningCampaigns.slice(0, 4).map((camp: any) => (
                    <div
                      key={camp.id || camp._id}
                      onClick={() => navigate(campaignsTarget)}
                      className="py-2.5 px-1.5 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer group flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-xs sm:text-sm text-slate-900 group-hover:text-blue-700 truncate">
                          {camp.name}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1">
                          <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
                          <span>
                            {camp.start_date ? formatDate(camp.start_date) : 'Đang triển khai'}
                            {camp.end_date && camp.end_date !== camp.start_date ? ` → ${formatDate(camp.end_date)}` : ''}
                          </span>
                        </p>
                      </div>
                      {getStatusBadge(camp.status)}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => navigate(campaignsTarget)}
                className="text-blue-700 font-bold hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <span>{isAdmin ? 'Điều phối toàn bộ đoàn xe' : 'Xem chuyến đi triển khai'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* KHỐI 2 (Ở DƯỚI): CHIẾN DỊCH GẦN NHẤT */}
          <div className="bg-white p-3 sm:p-5 rounded-lg border border-slate-200/80 shadow-xs flex flex-col justify-between flex-1">
            <div>
              {/* Header Khối */}
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                    <Clock className="w-4 h-4" />
                  </div>
                  <h2 className="text-base font-bold text-slate-900">Chiến Dịch Gần Nhất</h2>
                </div>

                <button
                  type="button"
                  onClick={() => navigate(campaignsTarget)}
                  className="text-xs font-bold text-blue-700 hover:text-blue-900 transition cursor-pointer shrink-0"
                >
                  Xem tất cả
                </button>
              </div>

              {/* Danh sách chiến dịch gần nhất */}
              {recentCampaigns.length === 0 ? (
                <div className="flex flex-col items-center justify-center min-h-[236px] text-center text-slate-400">
                  <p className="text-xs font-semibold text-slate-500">Chưa có chiến dịch</p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 mt-2 min-h-[236px]">
                  {recentCampaigns.slice(0, 4).map((camp: any) => {
                    const dateDisplay = camp.start_date
                      ? formatDate(camp.start_date)
                      : (camp.created_at ? formatDate(camp.created_at) : '');

                    return (
                      <div
                        key={camp.id || camp._id}
                        onClick={() => navigate(campaignsTarget)}
                        className="py-2.5 px-1.5 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer group flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-xs sm:text-sm text-slate-800 group-hover:text-blue-700 truncate">
                            {camp.name}
                          </p>
                          {dateDisplay && (
                            <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1">
                              <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
                              <span>{dateDisplay}</span>
                            </p>
                          )}
                        </div>
                        {getStatusBadge(camp.status, camp)}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AdminDashboardPage;
