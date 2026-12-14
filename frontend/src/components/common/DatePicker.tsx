import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { Portal } from './Portal';

export interface DatePickerProps {
  value: string; // YYYY-MM-DD or ''
  onChange: (value: string) => void;
  min?: string; // YYYY-MM-DD
  max?: string; // YYYY-MM-DD
  label?: string;
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  className?: string;
  inputClassName?: string;
}

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const MONTHS = [
  'Tháng 1',
  'Tháng 2',
  'Tháng 3',
  'Tháng 4',
  'Tháng 5',
  'Tháng 6',
  'Tháng 7',
  'Tháng 8',
  'Tháng 9',
  'Tháng 10',
  'Tháng 11',
  'Tháng 12',
];

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function toYmd(year: number, monthIndex: number, day: number): string {
  return `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}

function getTodayVnYmd(): string {
  const vn = new Date(Date.now() + 7 * 3600 * 1000);
  return vn.toISOString().slice(0, 10);
}

function parseYmd(ymd?: string): { year: number; month: number; day: number } | null {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd.trim())) return null;
  const [y, m, d] = ymd.trim().split('-').map(Number);
  if (!y || !m || !d) return null;
  return { year: y, month: m - 1, day: d };
}

function formatDisplayVn(ymd?: string): string {
  const parsed = parseYmd(ymd);
  if (!parsed) return '';
  return `${pad2(parsed.day)}/${pad2(parsed.month + 1)}/${parsed.year}`;
}

export const DatePicker: React.FC<DatePickerProps> = ({
  value,
  onChange,
  min,
  max,
  label,
  placeholder = 'Chọn ngày',
  clearable = true,
  disabled = false,
  className = '',
  inputClassName = '',
}) => {
  const todayYmd = useMemo(() => getTodayVnYmd(), []);
  const parsedVal = useMemo(() => parseYmd(value), [value]);
  const parsedToday = useMemo(() => parseYmd(todayYmd)!, [todayYmd]);

  const [isOpen, setIsOpen] = useState(false);
  const [viewYear, setViewYear] = useState<number>(parsedVal?.year ?? parsedToday.year);
  const [viewMonth, setViewMonth] = useState<number>(parsedVal?.month ?? parsedToday.month);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 280,
  });

  const triggerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  // Đồng bộ tháng đang xem khi mở lịch
  useEffect(() => {
    if (isOpen) {
      const target = parseYmd(value) || parsedToday;
      setViewYear(target.year);
      setViewMonth(target.month);
    }
  }, [isOpen, value, parsedToday]);

  // Tính vị trí popover thông minh (tránh tràn màn hình dưới/phải)
  const updatePosition = () => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const popW = 284;
    const popH = 330;
    const margin = 8;

    let left = rect.left;
    if (left + popW > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - popW - margin);
    }

    let top = rect.bottom + 6;
    if (top + popH > window.innerHeight - margin && rect.top - popH - 6 > margin) {
      top = rect.top - popH - 6;
    }

    setCoords({ top, left, width: popW });
  };

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();

    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    const handleScrollResize = () => updatePosition();

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleScrollResize);
    window.addEventListener('scroll', handleScrollResize, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleScrollResize);
      window.removeEventListener('scroll', handleScrollResize, true);
    };
  }, [isOpen]);

  // Tính lưới 42 ô (6 tuần, bắt đầu từ Thứ 2)
  const calendarDays = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1);
    const startWeekday = (firstDay.getDay() + 6) % 7; // Mon=0 ... Sun=6
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const daysInPrevMonth = new Date(viewYear, viewMonth, 0).getDate();

    const cells: Array<{
      ymd: string;
      day: number;
      inCurrentMonth: boolean;
      isDisabled: boolean;
      isSunday: boolean;
    }> = [];

    for (let i = startWeekday - 1; i >= 0; i--) {
      const d = daysInPrevMonth - i;
      const pm = viewMonth === 0 ? 11 : viewMonth - 1;
      const py = viewMonth === 0 ? viewYear - 1 : viewYear;
      const ymd = toYmd(py, pm, d);
      cells.push({
        ymd,
        day: d,
        inCurrentMonth: false,
        isDisabled: Boolean((min && ymd < min) || (max && ymd > max)),
        isSunday: cells.length % 7 === 6,
      });
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const ymd = toYmd(viewYear, viewMonth, d);
      cells.push({
        ymd,
        day: d,
        inCurrentMonth: true,
        isDisabled: Boolean((min && ymd < min) || (max && ymd > max)),
        isSunday: cells.length % 7 === 6,
      });
    }

    const remaining = 42 - cells.length;
    for (let d = 1; d <= remaining; d++) {
      const nm = viewMonth === 11 ? 0 : viewMonth + 1;
      const ny = viewMonth === 11 ? viewYear + 1 : viewYear;
      const ymd = toYmd(ny, nm, d);
      cells.push({
        ymd,
        day: d,
        inCurrentMonth: false,
        isDisabled: Boolean((min && ymd < min) || (max && ymd > max)),
        isSunday: cells.length % 7 === 6,
      });
    }

    return cells;
  }, [viewYear, viewMonth, min, max]);

  const yearsRange = useMemo(() => {
    const base = parsedToday.year;
    const list: number[] = [];
    for (let y = base - 5; y <= base + 5; y++) list.push(y);
    return list;
  }, [parsedToday.year]);

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleSelectDay = (ymd: string, isDisabled: boolean) => {
    if (isDisabled) return;
    onChange(ymd);
    setIsOpen(false);
  };

  const canSelectToday = !((min && todayYmd < min) || (max && todayYmd > max));
  const displayStr = formatDisplayVn(value);

  return (
    <div ref={triggerRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setIsOpen((o) => !o)}
        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[5px] border transition text-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
          isOpen
            ? 'bg-white border-[#0f3b7d] ring-1 ring-[#0f3b7d]/25'
            : 'bg-slate-50 hover:bg-white border-slate-200 hover:border-slate-300'
        } ${inputClassName}`}
      >
        <span className="flex items-center gap-1.5 min-w-0">
          <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          {label && <span className="text-[11px] font-semibold text-slate-500 shrink-0">{label}</span>}
          <span className={`truncate font-medium ${displayStr ? 'text-slate-800' : 'text-slate-400'}`}>
            {displayStr || placeholder}
          </span>
        </span>

        {clearable && value && !disabled && (
          <span
            role="button"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              onChange('');
            }}
            className="p-0.5 rounded hover:bg-slate-200/80 text-slate-400 hover:text-slate-600 transition shrink-0"
            title="Xóa ngày"
          >
            <X className="w-3 h-3" />
          </span>
        )}
      </button>

      {isOpen && (
        <Portal>
          <div
            ref={popoverRef}
            style={{ top: coords.top, left: coords.left, width: coords.width }}
            className="fixed z-[10050] bg-white rounded-xl border border-slate-200 shadow-2xl p-3 select-none animate-in fade-in duration-100"
          >
            {/* Header: Chuyển tháng + Chọn nhanh Tháng / Năm */}
            <div className="flex items-center justify-between gap-1 mb-2.5">
              <button
                type="button"
                onClick={handlePrevMonth}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 transition cursor-pointer"
                title="Tháng trước"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-1">
                <select
                  value={viewMonth}
                  onChange={(e) => setViewMonth(Number(e.target.value))}
                  className="text-xs font-bold text-slate-800 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md px-1.5 py-1 focus:outline-none cursor-pointer"
                >
                  {MONTHS.map((mName, idx) => (
                    <option key={mName} value={idx}>
                      {mName}
                    </option>
                  ))}
                </select>
                <select
                  value={viewYear}
                  onChange={(e) => setViewYear(Number(e.target.value))}
                  className="text-xs font-bold text-slate-800 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md px-1.5 py-1 focus:outline-none cursor-pointer"
                >
                  {yearsRange.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={handleNextMonth}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 transition cursor-pointer"
                title="Tháng sau"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Thứ trong tuần */}
            <div className="grid grid-cols-7 gap-0.5 mb-1">
              {WEEKDAYS.map((wd, idx) => (
                <div
                  key={wd}
                  className={`text-center text-[10px] font-bold py-1 ${
                    idx === 6 ? 'text-rose-500' : 'text-slate-400'
                  }`}
                >
                  {wd}
                </div>
              ))}
            </div>

            {/* Lưới ngày */}
            <div className="grid grid-cols-7 gap-0.5">
              {calendarDays.map((cell) => {
                const isSelected = value === cell.ymd;
                const isToday = todayYmd === cell.ymd;
                return (
                  <button
                    key={cell.ymd}
                    type="button"
                    disabled={cell.isDisabled}
                    onClick={() => handleSelectDay(cell.ymd, cell.isDisabled)}
                    className={`h-8 w-full rounded-lg text-xs font-semibold flex items-center justify-center transition ${
                      cell.isDisabled
                        ? 'text-slate-300 cursor-not-allowed'
                        : isSelected
                        ? 'bg-[#0f3b7d] text-white shadow-xs cursor-pointer'
                        : isToday
                        ? 'bg-blue-50 text-[#0f3b7d] border border-blue-300 font-bold hover:bg-blue-100 cursor-pointer'
                        : cell.inCurrentMonth
                        ? cell.isSunday
                          ? 'text-rose-600 hover:bg-rose-50 cursor-pointer'
                          : 'text-slate-700 hover:bg-slate-100 cursor-pointer'
                        : 'text-slate-300 hover:bg-slate-50 cursor-pointer'
                    }`}
                  >
                    {cell.day}
                  </button>
                );
              })}
            </div>

            {/* Footer: Hôm nay & Xóa */}
            <div className="flex items-center justify-between pt-2.5 mt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={!canSelectToday}
                onClick={() => handleSelectDay(todayYmd, !canSelectToday)}
                className="text-xs font-bold text-[#0f3b7d] hover:underline disabled:opacity-40 disabled:no-underline cursor-pointer"
              >
                Hôm nay
              </button>
              {clearable && value ? (
                <button
                  type="button"
                  onClick={() => {
                    onChange('');
                    setIsOpen(false);
                  }}
                  className="text-xs font-semibold text-slate-500 hover:text-rose-600 cursor-pointer"
                >
                  Xóa
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Đóng
                </button>
              )}
            </div>
          </div>
        </Portal>
      )}
    </div>
  );
};
