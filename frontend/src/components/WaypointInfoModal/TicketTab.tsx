import React from 'react';
import { useMutation } from '@tanstack/react-query';
import type { Ticket } from '../../types';
import { ticketApi } from '../../services/api';
import { Trash2, User, Phone, GraduationCap, Calendar, FileText, CheckCircle2 } from 'lucide-react';

interface TicketTabProps {
  waypointId: string;
  tickets: Ticket[];
  isLoading: boolean;
  readOnly?: boolean;
  onUpdate: () => void;
}

export const TicketTab: React.FC<TicketTabProps> = ({ tickets, isLoading, readOnly = false, onUpdate }) => {
  const deleteMutation = useMutation({
    mutationFn: (ticketId: string) => ticketApi.delete(ticketId),
    onSuccess: () => {
      onUpdate();
    },
  });

  // Calculate totals
  const totalTickets = tickets.reduce((sum, t) => sum + (t.tickets_collected || 1), 0);
  const totalStudents = tickets.length;

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-slate-400">
        <div className="w-8 h-8 border-3 border-blue-600/30 border-t-[#0f3b7d] rounded-full animate-spin mb-3" />
        <p className="text-xs font-semibold">Đang tải danh sách phiếu thu...</p>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-4">
      {/* Thống kê phiếu */}
      <div className="grid grid-cols-2 gap-3 mb-4">
        <div className="bg-gradient-to-br from-blue-50 to-slate-50 p-4 rounded-[5px] border border-blue-100/80">
          <p className="text-xs font-semibold text-blue-700 uppercase tracking-wider mb-1">
            Tổng số phiếu khảo sát
          </p>
          <div className="flex items-baseline gap-1.5">
            <span className="text-3xl font-black text-[#0f3b7d]">{totalTickets}</span>
            <span className="text-xs font-medium text-slate-500">phiếu</span>
          </div>
        </div>
        <div className="bg-gradient-to-br from-emerald-50 to-slate-50 p-4 rounded-[5px] border border-emerald-100/80">
          <p className="text-xs font-semibold text-emerald-700 uppercase tracking-wider mb-1">
            Học sinh đăng ký
          </p>
          <div className="flex items-baseline gap-1.5">
            <span className="text-3xl font-black text-emerald-800">{totalStudents}</span>
            <span className="text-xs font-medium text-slate-500">học sinh</span>
          </div>
        </div>
      </div>

      {/* Danh sách phiếu */}
      {tickets.length === 0 ? (
        <div className="text-center py-16 bg-slate-50/60 rounded-[5px] border border-dashed border-slate-200">
          <FileText className="w-10 h-10 text-slate-300 mx-auto mb-2" />
          <p className="text-sm font-bold text-slate-700">Chưa có phiếu thu thập nào</p>
          <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
            Phiếu tuyển sinh sẽ tự động cập nhật khi cán bộ tiếp cận thực địa hoặc học sinh quét mã QR khảo sát.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {tickets.map((ticket, index) => {
            const studentDisplayName =
              ticket.student_name && ticket.student_name.trim()
                ? ticket.student_name.trim()
                : `Phiếu khảo sát tuyển sinh #${index + 1}`;

            const dateStr = ticket.collection_date || ticket.created_at;
            let formattedDate = '';
            if (dateStr) {
              try {
                const raw = String(dateStr).trim();
                const hasTz = raw.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(raw);
                const d = new Date(hasTz ? raw : `${raw}Z`);
                formattedDate = `${d.toLocaleTimeString('vi-VN', {
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZone: 'Asia/Ho_Chi_Minh',
                })}, ${d.toLocaleDateString('vi-VN', {
                  timeZone: 'Asia/Ho_Chi_Minh',
                })}`;
              } catch {
                formattedDate = String(dateStr);
              }
            }

            const sourceLabel =
              ticket.source === 'QR_ONLINE'
                ? 'QR Online'
                : ticket.source === 'GOOGLE_FORM_API' || ticket.source === 'GOOGLE_FORM_WEBHOOK'
                ? 'Google Form'
                : ticket.source === 'GOOGLE_SHEET_IMPORT'
                ? 'Google Sheet'
                : ticket.source;

            // Lọc bỏ các câu trả lời đã hiển thị sẵn ở phần đầu thẻ (Tên, SĐT, Lớp, Ngành) để thẻ gọn gàng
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
                {/* Header gọn: Tên + SĐT + Badges + Nút xóa */}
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
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 font-semibold text-slate-600">
                          Lần {ticket.visit_number || 1}
                        </span>
                        {sourceLabel && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-50 font-semibold text-purple-700">
                            {sourceLabel}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {!readOnly && (
                    <button
                      onClick={() => {
                        if (window.confirm(`Xác nhận xóa phiếu của "${studentDisplayName}"?`)) {
                          deleteMutation.mutate(ticket.id);
                        }
                      }}
                      title="Xóa phiếu này"
                      className="text-slate-400 hover:text-red-600 p-1 hover:bg-red-50 rounded transition shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Ngành học quan tâm (gọn) */}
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

                {/* Chỉ hiển thị các câu trả lời mở rộng chưa có ở trên (2 cột gọn) */}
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

                {/* Footer: Người thu & Thời gian thu */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-500 pt-1.5 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span>
                      CTV thu:{' '}
                      <strong className="text-slate-700">
                        {(ticket as any).collected_by_staff_name || 'Chưa gắn CTV'}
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
