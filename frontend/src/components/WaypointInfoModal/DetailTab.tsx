import React from 'react';
import {
  School,
  ExternalLink,
  Phone,
  Mail,
  Globe,
  GraduationCap,
  Building2,
  Clock,
  StickyNote
} from 'lucide-react';
import type { Waypoint, WaypointDetail } from '../../types';

interface DetailTabProps {
  waypoint?: Waypoint;
  waypointId?: string;
  detail: WaypointDetail | undefined;
  isLoading: boolean;
  onUpdate?: () => void;
}

const parseSafeDate = (dateVal?: string | Date | null): Date | null => {
  if (!dateVal) return null;
  if (dateVal instanceof Date) return dateVal;
  const str = String(dateVal);
  const hasTimezone = str.endsWith('Z') || str.includes('+') || (str.includes('T') && str.lastIndexOf('-') > str.indexOf('T'));
  const normalized = hasTimezone ? str : `${str}Z`;
  const d = new Date(normalized);
  return isNaN(d.getTime()) ? new Date(str) : d;
};

export const DetailTab: React.FC<DetailTabProps> = ({ waypoint, detail, isLoading }) => {
  const isOtherLocation =
    String(
      (waypoint as any)?.location_type ||
      (waypoint as any)?.school?.location_type ||
      (detail as any)?.location_type ||
      ''
    ).toLowerCase() === 'other';
  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-slate-400">
        <div className="w-8 h-8 border-3 border-blue-600/30 border-t-[#0f3b7d] rounded-full animate-spin mb-3" />
        <p className="text-xs font-semibold">Đang tải thông tin trường học...</p>
      </div>
    );
  }

  const hotlinePhone = detail?.contact_phone || detail?.representative_phone || detail?.principal_phone;
  const phoneLines = hotlinePhone
    ? hotlinePhone.split(/\s*[/\n]\s*/).map((l) => l.trim()).filter(Boolean)
    : [];

  return (
    <div className="space-y-4 pb-4">
      {/* Khối 1: Số Điện Thoại Liên Hệ (Contact Phone), Email (Contract_Email) & Website */}
      {(phoneLines.length > 0 || detail?.contact_email || detail?.website || detail?.facebook) && (
        <div className="bg-white border border-slate-200/80 rounded-[5px] p-4 shadow-xs space-y-3">
          {phoneLines.length > 0 && (
            <div className="bg-gradient-to-r from-blue-50/80 to-slate-50 border border-blue-100 rounded-[5px] p-3.5 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#0f3b7d] uppercase tracking-wider">
                <Phone className="w-4 h-4 text-[#0f3b7d] shrink-0" />
                <span>Số Điện Thoại Liên Hệ</span>
              </div>
              <div className="space-y-1.5 pl-6">
                {phoneLines.map((line, idx) => (
                  <div key={idx} className="flex items-start gap-2 text-slate-900">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#0f3b7d] shrink-0 mt-2" />
                    <span className="font-mono font-bold text-sm tracking-wide leading-relaxed break-words">
                      {line}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {detail?.contact_email && (
            <div className="bg-slate-50 border border-slate-200/60 rounded-[5px] p-3 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
                <Mail className="w-4 h-4 text-[#0f3b7d] shrink-0" />
                <span>Email liên hệ:</span>
              </div>
              <a
                href={`mailto:${detail.contact_email}`}
                className="inline-flex items-center gap-1.5 text-blue-600 hover:text-blue-800 hover:underline font-bold text-xs sm:text-sm truncate max-w-full font-mono"
              >
                <span className="truncate">{detail.contact_email}</span>
              </a>
            </div>
          )}

          {detail?.website && (
            <div className="bg-slate-50 border border-slate-200/60 rounded-[5px] p-3 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
                <Globe className="w-4 h-4 text-slate-500 shrink-0" />
                <span>Website nhà trường:</span>
              </div>
              <a
                href={detail.website.startsWith('http') ? detail.website : `https://${detail.website}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-blue-600 hover:text-blue-800 hover:underline font-bold text-xs sm:text-sm truncate max-w-full"
              >
                <span className="truncate">{detail.website}</span>
                <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-80" />
              </a>
            </div>
          )}

          {detail?.facebook && (
            <div className="bg-slate-50 border border-slate-200/60 rounded-[5px] p-3 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
                <ExternalLink className="w-4 h-4 text-indigo-500 shrink-0" />
                <span>Facebook nhà trường:</span>
              </div>
              <a
                href={detail.facebook.startsWith('http') ? detail.facebook : `https://${detail.facebook}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-indigo-600 hover:text-indigo-800 hover:underline font-bold text-xs sm:text-sm truncate max-w-full"
              >
                <span className="truncate">{detail.facebook}</span>
                <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-80" />
              </a>
            </div>
          )}
        </div>
      )}

      {/* Khối 2: Ban Giám Hiệu nhà trường (chỉ hiện khi có dữ liệu) */}
      {(detail?.principal_name || detail?.vice_principal_name) && (
        <div className="bg-white border border-slate-200/80 rounded-[5px] p-4 shadow-xs space-y-3">
          <h3 className="font-bold text-slate-800 flex items-center gap-2 text-xs uppercase tracking-wider">
            <GraduationCap className="w-4 h-4 text-[#0f3b7d]" />
            <span>Ban Giám Hiệu Nhà Trường</span>
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {detail.principal_name && (
              <div className="p-3 bg-slate-50 rounded-[5px] border border-slate-200/60">
                <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
                  Hiệu trưởng
                </span>
                <p className="font-bold text-slate-800 text-sm mt-0.5">
                  {detail.principal_name}
                </p>
                {detail.principal_phone && (
                  <p className="text-xs text-slate-600 mt-1 font-mono font-medium">
                    SĐT: {detail.principal_phone}
                  </p>
                )}
              </div>
            )}

            {detail.vice_principal_name && (
              <div className="p-3 bg-slate-50 rounded-[5px] border border-slate-200/60">
                <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
                  Phó hiệu trưởng
                </span>
                <p className="font-bold text-slate-800 text-sm mt-0.5">
                  {detail.vice_principal_name}
                </p>
                {detail.vice_principal_phone && (
                  <p className="text-xs text-slate-600 mt-1 font-mono font-medium">
                    SĐT: {detail.vice_principal_phone}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Khối 3: Thống kê tuyển sinh từ trước tới nay (Counter Cache) */}
      <div className="bg-white border border-slate-200/80 rounded-[5px] p-4 shadow-xs space-y-3">
        <h3 className="font-bold text-slate-800 flex items-center gap-2 text-xs uppercase tracking-wider">
          <Building2 className="w-4 h-4 text-[#0f3b7d]" />
          <span>{isOtherLocation ? 'Lịch Sử Ghé Thăm' : 'Chỉ Số Thực Địa Tuyển Sinh'}</span>
        </h3>

        <div className={`grid gap-2 sm:gap-3 ${isOtherLocation ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'}`}>
          <div className="p-2.5 sm:p-3 bg-blue-50/60 rounded-lg border border-blue-100">
            <span className="text-[10px] sm:text-[11px] font-bold text-blue-700 block mb-0.5 uppercase tracking-wider">
              Đã ghé qua
            </span>
            <div className="text-lg sm:text-xl font-black text-[#0f3b7d]">
              {detail?.total_visits || 0} <span className="text-xs font-semibold text-blue-600">lần</span>
            </div>
          </div>

          {!isOtherLocation && (
            <div className="p-2.5 sm:p-3 bg-emerald-50/60 rounded-lg border border-emerald-100">
              <span className="text-[10px] sm:text-[11px] font-bold text-emerald-700 block mb-0.5 uppercase tracking-wider">
                Phiếu thu về
              </span>
              <div className="text-lg sm:text-xl font-black text-emerald-800">
                {detail?.total_tickets || 0} <span className="text-xs font-semibold text-emerald-600">phiếu</span>
              </div>
            </div>
          )}

          <div className={`${isOtherLocation ? 'col-span-1' : 'col-span-2 sm:col-span-1'} p-2.5 sm:p-3 bg-amber-50/60 rounded-lg border border-amber-100 flex sm:block items-center justify-between gap-2`}>
            <span className="text-[10px] sm:text-[11px] font-bold text-amber-700 sm:block sm:mb-0.5 uppercase tracking-wider">
              Lần ghé gần nhất
            </span>
            <div className="text-xs font-bold text-amber-900 sm:mt-1 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span>
                {(() => {
                  const d = parseSafeDate(detail?.last_visited_at);
                  return d
                    ? `${d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}, ${d.toLocaleDateString('vi-VN')}`
                    : 'Chưa có lượt ghé';
                })()}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Khối 4: Ghi chú & Lưu ý thực địa (hiển thị đầy đủ tất cả ghi chú của trường) */}
      {(() => {
        const fieldNotes = Array.isArray(detail?.field_notes) ? detail!.field_notes : [];
        const rawNoteStr = (detail?.notes || '').trim();
        // Chỉ hiển thị thêm ô ghi chú hồ sơ chung nếu nội dung khác với toàn bộ danh sách field_notes
        const hasExtraGeneralNote =
          Boolean(rawNoteStr) &&
          !fieldNotes.some((fn: any) => String(fn?.content || '').trim() === rawNoteStr);

        const getNoteTagStyle = (category?: string) => {
          const c = String(category || '').toLowerCase();
          if (c.includes('tiềm năng')) return 'bg-amber-100 text-amber-800 border-amber-200';
          if (c.includes('lưu ý')) return 'bg-rose-100 text-rose-700 border-rose-200';
          return 'bg-blue-50 text-[#0f3b7d] border-blue-200';
        };

        const hasNotesBlock = fieldNotes.length > 0 || hasExtraGeneralNote;
        if (!hasNotesBlock && !detail?.admissions_info && !detail?.description) return null;

        return (
          <div className="space-y-3">
            {hasNotesBlock && (
              <div className="bg-white border border-slate-200/80 rounded-[5px] p-4 shadow-xs space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-bold text-slate-800 flex items-center gap-2 text-xs uppercase tracking-wider">
                    <StickyNote className="w-4 h-4 text-amber-600" />
                    <span>Ghi Chú &amp; Lưu Ý Thực Địa</span>
                  </h3>
                  {fieldNotes.length > 0 && (
                    <span className="text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                      {fieldNotes.length} ghi chú
                    </span>
                  )}
                </div>

                {fieldNotes.length > 0 && (
                  <div className="space-y-2">
                    {fieldNotes.map((fn: any, idx: number) => {
                      const d = parseSafeDate(fn.created_at || fn.updated_at);
                      const timeText = d
                        ? `${d.toLocaleTimeString('vi-VN', {
                            hour: '2-digit',
                            minute: '2-digit',
                            timeZone: 'Asia/Ho_Chi_Minh',
                          })}, ${d.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`
                        : '';
                      return (
                        <div
                          key={fn.id || idx}
                          className="p-3 bg-amber-50/40 rounded-[5px] border border-amber-200/60 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`text-[10px] px-2 py-0.5 rounded-full font-bold border ${getNoteTagStyle(
                                  fn.category
                                )}`}
                              >
                                {fn.category || 'Ghi chú'}
                              </span>
                              {fn.trip_name && (
                                <span className="text-[10.5px] font-semibold text-[#0f3b7d]">
                                  {fn.trip_name}
                                </span>
                              )}
                            </div>
                            <div className="text-[10.5px] text-slate-500 flex items-center gap-1.5 flex-wrap">
                              {fn.author_name && (
                                <span className="font-semibold text-slate-700">{fn.author_name}</span>
                              )}
                              {timeText && <span>• {timeText}</span>}
                            </div>
                          </div>
                          <div className="text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
                            {fn.content}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {hasExtraGeneralNote && (
                  <div className="p-3 bg-slate-50 rounded-[5px] border border-slate-200/70 space-y-1">
                    {fieldNotes.length > 0 && (
                      <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                        Ghi chú hồ sơ trường
                      </div>
                    )}
                    <div className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                      {rawNoteStr}
                    </div>
                  </div>
                )}
              </div>
            )}

            {detail?.admissions_info && (
              <div className="bg-white border border-slate-200/80 rounded-[5px] p-4 shadow-xs space-y-2">
                <h3 className="font-bold text-slate-800 flex items-center gap-2 text-xs uppercase tracking-wider">
                  <GraduationCap className="w-4 h-4 text-emerald-600" />
                  <span>Thông Tin Tuyển Sinh Của Trường</span>
                </h3>
                <div className="p-3 bg-emerald-50/40 rounded-[5px] border border-emerald-200/60 text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                  {detail.admissions_info}
                </div>
              </div>
            )}

            {detail?.description && (
              <div className="bg-white border border-slate-200/80 rounded-[5px] p-4 shadow-xs space-y-2">
                <h3 className="font-bold text-slate-800 flex items-center gap-2 text-xs uppercase tracking-wider">
                  <School className="w-4 h-4 text-indigo-600" />
                  <span>Giới Thiệu Trường</span>
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap">
                  {detail.description}
                </p>
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
};
