import React, { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { Ticket } from '../../types';
import { ticketApi } from '../../services/api';
import {
  Trash2,
  User,
  Phone,
  GraduationCap,
  Calendar,
  FileText,
  CheckCircle2,
  Plus,
  Layers,
  X,
} from 'lucide-react';

interface TicketTabProps {
  waypointId: string;
  tickets: Ticket[];
  isLoading: boolean;
  readOnly?: boolean;
  contextMode?: 'trip' | 'school';
  canAddManualTickets?: boolean;
  isAdmin?: boolean;
  currentUserId?: string;
  onUpdate: () => void;
}

const isRegisteredStudentTicket = (ticket: Ticket): boolean => {
  if (!ticket || ticket.source === 'MANUAL_COUNT') return false;
  const hasName = Boolean(ticket.student_name && ticket.student_name.trim());
  const hasPhone = Boolean(ticket.phone && ticket.phone.trim());
  return hasName || hasPhone;
};

const formatTicketDate = (dateStr?: string) => {
  if (!dateStr) return '';
  try {
    const raw = String(dateStr).trim();
    const hasTz = raw.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(raw);
    const d = new Date(hasTz ? raw : `${raw}Z`);
    if (isNaN(d.getTime())) return String(dateStr);
    return `${d.toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Ho_Chi_Minh',
    })}, ${d.toLocaleDateString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
    })}`;
  } catch {
    return String(dateStr);
  }
};

export const TicketTab: React.FC<TicketTabProps> = ({
  waypointId,
  tickets,
  isLoading,
  readOnly = false,
  contextMode = 'trip',
  canAddManualTickets = false,
  isAdmin = false,
  currentUserId = '',
  onUpdate,
}) => {
  const [showAddForm, setShowAddForm] = useState(false);
  const [countInput, setCountInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: (payload: { tickets_collected: number; notes?: string }) =>
      ticketApi.create(waypointId, {
        tickets_collected: payload.tickets_collected,
        notes: payload.notes,
        source: 'MANUAL_COUNT',
      }),
    onSuccess: () => {
      setCountInput('');
      setNotesInput('');
      setFormError(null);
      setShowAddForm(false);
      onUpdate();
    },
    onError: (err: any) => {
      setFormError(err?.response?.data?.detail || 'Không thể lưu số lượng phiếu khảo sát. Vui lòng thử lại.');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (ticketId: string) => ticketApi.delete(ticketId),
    onSuccess: () => {
      onUpdate();
    },
    onError: (err: any) => {
      alert(err?.response?.data?.detail || 'Bạn không có quyền xóa bản ghi phiếu này.');
    },
  });

  const handleSubmitManualCount = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(countInput.trim(), 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
      setFormError('Vui lòng nhập số lượng phiếu hợp lệ (lớn hơn 0).');
      return;
    }
    setFormError(null);
    createMutation.mutate({
      tickets_collected: parsed,
      notes: notesInput.trim() || undefined,
    });
  };

  // Phân tách phiếu của chuyến đi hiện tại vs toàn bộ lịch sử trường học (qua tất cả chiến dịch)
  const {
    scopedTickets,
    scopedManualTickets,
    scopedStudentTickets,
    scopedTotalTickets,
    scopedTotalStudents,
    allSchoolTotalTickets,
    allSchoolTotalStudents,
    currentCampaignTotalTickets,
    campaignBreakdown,
  } = useMemo(() => {
    const allTotalTks = tickets.reduce((sum, t) => sum + Math.max(0, Number(t.tickets_collected || 1)), 0);
    const allStudentList = tickets.filter(isRegisteredStudentTicket);
    const allTotalStudents = allStudentList.length;

    const currentWpTickets =
      contextMode === 'trip'
        ? tickets.filter((t) => t.is_current_waypoint !== false)
        : tickets;

    const currentCampTickets =
      contextMode === 'trip'
        ? tickets.filter((t) => t.is_current_campaign || t.is_current_waypoint !== false)
        : tickets;

    const currentTotalTks = currentWpTickets.reduce(
      (sum, t) => sum + Math.max(0, Number(t.tickets_collected || 1)),
      0
    );
    const currentCampTotalTks = currentCampTickets.reduce(
      (sum, t) => sum + Math.max(0, Number(t.tickets_collected || 1)),
      0
    );

    const manualList = currentWpTickets.filter((t) => !isRegisteredStudentTicket(t));
    const studentList = currentWpTickets.filter(isRegisteredStudentTicket);

    // Gom tổng số phiếu & học sinh đăng ký theo từng chiến dịch (cho chế độ xem Địa điểm & so sánh nhiều chiến dịch)
    const campMap = new Map<
      string,
      {
        campaign_id: string;
        campaign_name: string;
        total_tickets: number;
        total_students: number;
        is_current: boolean;
      }
    >();
    tickets.forEach((t) => {
      const cKey = String(t.campaign_id || t.trip_id || 'general');
      const cName = t.campaign_name || t.trip_name || 'Chiến dịch tuyển sinh';
      const existing = campMap.get(cKey) || {
        campaign_id: cKey,
        campaign_name: cName,
        total_tickets: 0,
        total_students: 0,
        is_current: false,
      };
      existing.total_tickets += Math.max(0, Number(t.tickets_collected || 1));
      if (isRegisteredStudentTicket(t)) {
        existing.total_students += 1;
      }
      if (t.is_current_campaign || t.is_current_waypoint) {
        existing.is_current = true;
      }
      campMap.set(cKey, existing);
    });

    const breakdown = Array.from(campMap.values()).sort((a, b) => {
      if (a.is_current !== b.is_current) return a.is_current ? -1 : 1;
      return b.total_tickets - a.total_tickets;
    });

    return {
      scopedTickets: currentWpTickets,
      scopedManualTickets: manualList,
      scopedStudentTickets: studentList,
      scopedTotalTickets: currentTotalTks,
      scopedTotalStudents: studentList.length,
      allSchoolTotalTickets: allTotalTks,
      allSchoolTotalStudents: allTotalStudents,
      currentCampaignTotalTickets: currentCampTotalTks,
      campaignBreakdown: breakdown,
    };
  }, [tickets, contextMode]);

  const canDeleteTicket = (ticket: Ticket) => {
    if (isAdmin && !readOnly) return true;
    if (
      canAddManualTickets &&
      ticket.source === 'MANUAL_COUNT' &&
      currentUserId &&
      ticket.collected_by_staff_id === currentUserId
    ) {
      return true;
    }
    return false;
  };

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-slate-400">
        <div className="w-8 h-8 border-3 border-blue-600/30 border-t-[#0f3b7d] rounded-full animate-spin mb-3" />
        <p className="text-xs font-semibold">Đang tải danh sách phiếu thu...</p>
      </div>
    );
  }

  const displayTotalTickets = contextMode === 'school' ? allSchoolTotalTickets : scopedTotalTickets;
  const displayTotalStudents = contextMode === 'school' ? allSchoolTotalStudents : scopedTotalStudents;
  const otherCampaignTickets = Math.max(0, allSchoolTotalTickets - currentCampaignTotalTickets);
  const manualTotalCount = scopedManualTickets.reduce(
    (sum, t) => sum + Math.max(0, Number(t.tickets_collected || 0)),
    0
  );

  return (
    <div className="space-y-4 pb-4">
      {/* 1. HAI THẺ THỐNG KÊ CHÍNH */}
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-gradient-to-br from-blue-50 to-slate-50 p-3.5 sm:p-4 rounded-[5px] border border-blue-100/80">
          <p className="text-[11px] sm:text-xs font-semibold text-blue-700 uppercase tracking-wider mb-1">
            Tổng số phiếu khảo sát
          </p>
          <div className="flex items-baseline gap-1.5">
            <span className="text-2xl sm:text-3xl font-black text-[#0f3b7d]">{displayTotalTickets}</span>
            <span className="text-xs font-medium text-slate-500">phiếu</span>
          </div>
          {contextMode === 'trip' && otherCampaignTickets > 0 && (
            <p className="text-[11px] text-slate-500 mt-1">
              Tổng trường mọi chiến dịch: <strong className="text-[#0f3b7d]">{allSchoolTotalTickets}</strong> phiếu
            </p>
          )}
        </div>

        <div className="bg-gradient-to-br from-emerald-50 to-slate-50 p-3.5 sm:p-4 rounded-[5px] border border-emerald-100/80">
          <p className="text-[11px] sm:text-xs font-semibold text-emerald-700 uppercase tracking-wider mb-1">
            Học sinh đăng ký
          </p>
          <div className="flex items-baseline gap-1.5">
            <span className="text-2xl sm:text-3xl font-black text-emerald-800">{displayTotalStudents}</span>
            <span className="text-xs font-medium text-slate-500">học sinh</span>
          </div>
          {contextMode === 'trip' && allSchoolTotalStudents > scopedTotalStudents && (
            <p className="text-[11px] text-slate-500 mt-1">
              Tổng trường mọi chiến dịch: <strong className="text-emerald-700">{allSchoolTotalStudents}</strong> học sinh
            </p>
          )}
        </div>
      </div>

      {/* 2. THANH TÓM TẮT CHIẾN DỊCH (Khi trường có dữ liệu ở nhiều chiến dịch hoặc đang xem ở Trang Địa điểm) */}
      {contextMode === 'trip' && otherCampaignTickets > 0 && (
        <div className="bg-blue-50/70 border border-blue-200/80 rounded-[5px] px-3 py-2 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 font-semibold text-[#0f3b7d]">
            <Layers className="w-3.5 h-3.5 shrink-0" />
            Chiến dịch này: <strong>{currentCampaignTotalTickets} phiếu</strong>
          </span>
          <span className="text-slate-600">
            Các chiến dịch khác: <strong>{otherCampaignTickets} phiếu</strong> • Tổng tích lũy trường:{' '}
            <strong className="text-[#0f3b7d]">{allSchoolTotalTickets} phiếu</strong>
          </span>
        </div>
      )}

      {contextMode === 'school' && campaignBreakdown.length > 0 && (
        <div className="bg-slate-50/80 border border-slate-200/80 rounded-[5px] p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#0f3b7d]" />
              Tổng hợp theo chiến dịch ({campaignBreakdown.length})
            </span>
            <span className="text-[11px] font-bold text-[#0f3b7d]">
              Tổng cộng: {allSchoolTotalTickets} phiếu
            </span>
          </div>
          <div className="divide-y divide-slate-200/70 bg-white rounded-[5px] border border-slate-200/70">
            {campaignBreakdown.map((c) => (
              <div
                key={c.campaign_id}
                className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
              >
                <span className="font-semibold text-slate-800 truncate">{c.campaign_name}</span>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="px-2 py-0.5 rounded bg-blue-50 text-[#0f3b7d] font-bold border border-blue-100">
                    {c.total_tickets} phiếu
                  </span>
                  <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold border border-emerald-100">
                    {c.total_students} HS đăng ký
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. NÚT & FORM THÊM PHIẾU KHẢO SÁT (Chỉ hiện trong lúc triển khai chuyến đi) */}
      {canAddManualTickets && (
        <div className="bg-white border border-slate-200/90 rounded-[6px] p-3 shadow-2xs">
          {!showAddForm ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-slate-600">
                Nhập số lượng phiếu giấy thu được tại trường (các lần nhập sẽ tự động cộng dồn).
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAddForm(true);
                  setFormError(null);
                }}
                className="px-3.5 py-2 rounded-[5px] bg-[#0f3b7d] hover:bg-[#0c2f64] text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Thêm phiếu khảo sát</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmitManualCount} className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-[#0f3b7d] uppercase tracking-wider flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5" />
                  Thêm số lượng phiếu khảo sát
                </h4>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddForm(false);
                    setFormError(null);
                  }}
                  className="p-1 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {formError && (
                <div className="p-2 rounded bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Số lượng phiếu <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={countInput}
                    onChange={(e) => setCountInput(e.target.value)}
                    placeholder="VD: 150"
                    className="w-full px-3 py-2 text-sm font-bold text-slate-900 border border-slate-300 rounded-[5px] focus:outline-none focus:border-[#0f3b7d] focus:ring-2 focus:ring-blue-500/15"
                    autoFocus
                    required
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Ghi chú (tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={notesInput}
                    onChange={(e) => setNotesInput(e.target.value)}
                    placeholder="VD: Thu phiếu giấy khối 12 (10/11 lớp)"
                    className="w-full px-3 py-2 text-xs text-slate-800 border border-slate-300 rounded-[5px] focus:outline-none focus:border-[#0f3b7d] focus:ring-2 focus:ring-blue-500/15"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddForm(false);
                    setFormError(null);
                  }}
                  disabled={createMutation.isPending}
                  className="px-3 py-1.5 rounded-[5px] border border-slate-300 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={createMutation.isPending}
                  className="px-4 py-1.5 rounded-[5px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold shadow-xs transition cursor-pointer"
                >
                  {createMutation.isPending ? 'Đang lưu...' : 'Lưu & Cộng dồn'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* 4. CÁC LẦN NHẬP SỐ LƯỢNG PHIẾU (Chỉ hiện trong chế độ triển khai chuyến đi, không làm rối trang Địa điểm) */}
      {contextMode === 'trip' && scopedManualTickets.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 uppercase tracking-wider">
            <span>Phiếu nhập số lượng trong chuyến đi ({scopedManualTickets.length} lần)</span>
            <span className="text-[#0f3b7d]">+{manualTotalCount} phiếu</span>
          </div>
          <div className="space-y-1.5">
            {scopedManualTickets.map((ticket) => {
              const formattedDate = formatTicketDate(ticket.collection_date || ticket.created_at);
              return (
                <div
                  key={ticket.id}
                  className="bg-blue-50/40 border border-blue-200/70 rounded-[5px] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2 py-0.5 rounded bg-[#0f3b7d] text-white font-extrabold text-[11px]">
                        +{ticket.tickets_collected || 0} phiếu
                      </span>
                      {ticket.notes && (
                        <span className="text-slate-700 font-medium truncate">{ticket.notes}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2.5 text-[10.5px] text-slate-500 mt-1 flex-wrap">
                      <span>
                        Người nhập:{' '}
                        <strong className="text-slate-700">
                          {ticket.collected_by_staff_name || 'Cán bộ tuyển sinh'}
                        </strong>
                      </span>
                      {formattedDate && (
                        <span className="flex items-center gap-1 text-slate-400">
                          <Calendar className="w-3 h-3" />
                          {formattedDate}
                        </span>
                      )}
                    </div>
                  </div>
                  {canDeleteTicket(ticket) && (
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(`Xác nhận xóa lần nhập +${ticket.tickets_collected} phiếu này?`)) {
                          deleteMutation.mutate(ticket.id);
                        }
                      }}
                      title="Xóa lần nhập này"
                      className="text-slate-400 hover:text-red-600 p-1 hover:bg-red-50 rounded transition shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 5. DANH SÁCH HỌC SINH ĐĂNG KÝ (Chỉ phiếu có đầy đủ thông tin học sinh: tên / SĐT từ QR, Scan, Google Form) */}
      {scopedStudentTickets.length === 0 ? (
        scopedTickets.length === 0 ? (
          <div className="text-center py-12 bg-slate-50/60 rounded-[5px] border border-dashed border-slate-200">
            <FileText className="w-10 h-10 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-bold text-slate-700">Chưa có phiếu thu thập nào</p>
            <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
              Bấm &ldquo;Thêm phiếu khảo sát&rdquo; để nhập số lượng phiếu giấy, hoặc quét mã QR / scan phiếu để ghi nhận danh sách học sinh đăng ký.
            </p>
          </div>
        ) : (
          <div className="text-center py-8 bg-slate-50/60 rounded-[5px] border border-dashed border-slate-200">
            <FileText className="w-8 h-8 text-slate-300 mx-auto mb-1.5" />
            <p className="text-xs font-bold text-slate-600">Chưa có học sinh đăng ký chi tiết (tên, SĐT)</p>
            <p className="text-[11px] text-slate-400 mt-0.5 max-w-sm mx-auto">
              Danh sách học sinh đăng ký sẽ hiển thị tại đây khi học sinh quét QR hoặc cán bộ scan/tải phiếu lên mục Khảo sát.
            </p>
          </div>
        )
      ) : (
        <div className="space-y-2.5">
          <div className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
            Danh sách học sinh đăng ký ({scopedStudentTickets.length} học sinh)
          </div>
          {scopedStudentTickets.map((ticket, index) => {
            const studentDisplayName =
              ticket.student_name && ticket.student_name.trim()
                ? ticket.student_name.trim()
                : `Học sinh #${index + 1}`;

            const formattedDate = formatTicketDate(ticket.collection_date || ticket.created_at);

            const sourceLabel =
              ticket.source === 'QR_ONLINE'
                ? 'QR Online'
                : ticket.source === 'PAPER_SCAN'
                ? 'Scan phiếu giấy'
                : ticket.source === 'GOOGLE_FORM_API' || ticket.source === 'GOOGLE_FORM_WEBHOOK'
                ? 'Google Form'
                : ticket.source === 'GOOGLE_SHEET_IMPORT'
                ? 'Google Sheet'
                : ticket.source;

            const extraAnswers =
              ticket.answers && typeof ticket.answers === 'object'
                ? Object.entries(ticket.answers).filter(([k]) => {
                    const kl = k.trim().toLowerCase();
                    if (['student_name', 'phone', 'grade', 'majors', 'notes'].includes(kl)) return false;
                    if (
                      kl.includes('họ và tên') ||
                      kl.includes('họ tên') ||
                      kl.includes('tên học sinh') ||
                      kl.includes('điện thoại') ||
                      kl.includes('sđt') ||
                      kl.includes('khối') ||
                      kl.includes('lớp') ||
                      kl.includes('ngành')
                    ) {
                      return false;
                    }
                    return true;
                  })
                : [];

            return (
              <div
                key={ticket.id}
                className="bg-white border border-slate-200/80 rounded-[5px] p-3 shadow-xs hover:border-blue-200 hover:shadow-sm transition space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-7 h-7 rounded-full bg-blue-50 text-[#0f3b7d] flex items-center justify-center shrink-0">
                      <User className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="font-bold text-slate-900 text-sm truncate">
                          {studentDisplayName}
                        </h4>
                        {ticket.phone && (
                          <a
                            href={`tel:${ticket.phone}`}
                            className="inline-flex items-center gap-1 text-xs font-mono font-bold text-[#0f3b7d] hover:underline"
                          >
                            <Phone className="w-3 h-3 text-slate-400" />
                            {ticket.phone}
                          </a>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                        {ticket.grade && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 font-semibold text-[#0f3b7d]">
                            Lớp: {ticket.grade}
                          </span>
                        )}
                        {contextMode === 'school' && ticket.campaign_name && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 font-semibold text-slate-600">
                            {ticket.campaign_name}
                          </span>
                        )}
                        {sourceLabel && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-50 font-semibold text-purple-700">
                            {sourceLabel}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {canDeleteTicket(ticket) && (
                    <button
                      onClick={() => {
                        if (window.confirm(`Xác nhận xóa phiếu của "${studentDisplayName}"?`)) {
                          deleteMutation.mutate(ticket.id);
                        }
                      }}
                      title="Xóa phiếu này"
                      className="text-slate-400 hover:text-red-600 p-1 hover:bg-red-50 rounded transition shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {ticket.interested_majors && ticket.interested_majors.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 pt-1.5 border-t border-slate-100">
                    <GraduationCap className="w-3.5 h-3.5 text-[#0f3b7d] shrink-0 mr-0.5" />
                    {ticket.interested_majors.map((major, mIdx) => (
                      <span
                        key={mIdx}
                        className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200/60 text-[11px] font-medium"
                      >
                        {major}
                      </span>
                    ))}
                  </div>
                )}

                {extraAnswers.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1.5 border-t border-slate-100">
                    {extraAnswers.map(([qTitle, ansVal]) => (
                      <div
                        key={qTitle}
                        className="px-2 py-1 bg-slate-50 rounded-[5px] border border-slate-200/60 text-[11px] truncate"
                        title={`${qTitle}: ${Array.isArray(ansVal) ? ansVal.join(', ') : String(ansVal ?? '')}`}
                      >
                        <span className="font-semibold text-slate-700">{qTitle}: </span>
                        <span className="text-slate-600">
                          {Array.isArray(ansVal) ? ansVal.join(', ') : String(ansVal ?? '')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-500 pt-1.5 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span>
                      CTV thu:{' '}
                      <strong className="text-slate-700">
                        {ticket.collected_by_staff_name || 'Chưa gắn CTV'}
                      </strong>
                    </span>
                    {formattedDate && (
                      <span className="flex items-center gap-1 text-slate-400">
                        <Calendar className="w-3 h-3 text-slate-400" />
                        Ngày thu: {formattedDate}
                      </span>
                    )}
                  </div>
                  <span className="flex items-center gap-1 text-emerald-600 font-medium">
                    <CheckCircle2 className="w-3 h-3" />
                    Đã ghi nhận
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
