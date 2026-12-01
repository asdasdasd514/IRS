import React, { useState, useRef, useEffect } from 'react';
import { Clock, X } from 'lucide-react';
import { Portal } from './Portal';

export interface TimePickerProps {
  value: string; // HH:mm or ''
  onChange: (value: string) => void;
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  className?: string;
  inputClassName?: string;
}

const HOURS = Array.from({ length: 24 }, (_, i) => (i < 10 ? `0${i}` : `${i}`));
const MINUTES = ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'];
const QUICK_PRESETS = ['07:00', '07:30', '08:00', '09:00', '13:30', '14:00', '15:00', '16:00'];

export const TimePicker: React.FC<TimePickerProps> = ({
  value,
  onChange,
  placeholder = '--:--',
  clearable = true,
  disabled = false,
  className = '',
  inputClassName = '',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const triggerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const [selectedHour, selectedMinute] = value && value.includes(':') ? value.split(':') : ['07', '30'];

  const updatePosition = () => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const popW = 248;
    const popH = 310;
    const margin = 8;

    let left = rect.left;
    if (left + popW > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - popW - margin);
    }

    let top = rect.bottom + 6;
    if (top + popH > window.innerHeight - margin && rect.top - popH - 6 > margin) {
      top = rect.top - popH - 6;
    }

    setCoords({ top, left });
  };

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();

    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) {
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

  const handleSelectHour = (h: string) => {
    onChange(`${h}:${selectedMinute || '00'}`);
  };

  const handleSelectMinute = (m: string) => {
    onChange(`${selectedHour || '07'}:${m}`);
    setIsOpen(false);
  };

  return (
    <div ref={triggerRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setIsOpen((o) => !o)}
        className={`w-full flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-[5px] border transition text-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
          isOpen
            ? 'bg-white border-[#0f3b7d] ring-1 ring-[#0f3b7d]/25'
            : 'bg-slate-50 hover:bg-white border-slate-200 hover:border-slate-300'
        } ${inputClassName}`}
      >
        <span className="flex items-center gap-1.5 min-w-0">
          <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className={`font-semibold tabular-nums ${value ? 'text-slate-800' : 'text-slate-400'}`}>
            {value || placeholder}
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
            title="Xóa giờ"
          >
            <X className="w-3 h-3" />
          </span>
        )}
      </button>

      {isOpen && (
        <Portal>
          <div
            ref={popoverRef}
            style={{ top: coords.top, left: coords.left, width: 248 }}
            className="fixed z-[10050] bg-white rounded-xl border border-slate-200 shadow-2xl p-3 select-none space-y-2.5 animate-in fade-in duration-100"
          >
            {/* Gợi ý nhanh 1-click */}
            <div>
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                Chọn nhanh
              </div>
              <div className="grid grid-cols-4 gap-1">
                {QUICK_PRESETS.map((preset) => {
                  const isActive = value === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        onChange(preset);
                        setIsOpen(false);
                      }}
                      className={`py-1 rounded-md text-[11px] font-bold tabular-nums transition cursor-pointer ${
                        isActive
                          ? 'bg-[#0f3b7d] text-white'
                          : 'bg-slate-50 hover:bg-blue-50 text-slate-700 hover:text-[#0f3b7d]'
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2 cột Giờ & Phút */}
            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
              <div>
                <div className="text-[10px] font-bold text-slate-400 uppercase text-center mb-1">Giờ</div>
                <div className="h-36 overflow-y-auto space-y-0.5 pr-1">
                  {HOURS.map((h) => {
                    const isActive = value && selectedHour === h;
                    return (
                      <button
                        key={h}
                        type="button"
                        onClick={() => handleSelectHour(h)}
                        className={`w-full py-1 rounded-md text-xs font-semibold tabular-nums transition cursor-pointer ${
                          isActive
                            ? 'bg-[#0f3b7d] text-white'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {h} giờ
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="text-[10px] font-bold text-slate-400 uppercase text-center mb-1">Phút</div>
                <div className="h-36 overflow-y-auto space-y-0.5 pr-1">
                  {MINUTES.map((m) => {
                    const isActive = value && selectedMinute === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => handleSelectMinute(m)}
                        className={`w-full py-1 rounded-md text-xs font-semibold tabular-nums transition cursor-pointer ${
                          isActive
                            ? 'bg-[#0f3b7d] text-white'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {m} phút
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              {clearable && value ? (
                <button
                  type="button"
                  onClick={() => {
                    onChange('');
                    setIsOpen(false);
                  }}
                  className="text-xs font-semibold text-slate-500 hover:text-rose-600 cursor-pointer"
                >
                  Xóa giờ
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="text-xs font-bold text-[#0f3b7d] hover:underline cursor-pointer"
              >
                Xong
              </button>
            </div>
          </div>
        </Portal>
      )}
    </div>
  );
};
