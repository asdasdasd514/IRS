import React, { useState, useRef, useEffect, useMemo } from 'react';
import { ChevronDown, Search, Check, X } from 'lucide-react';
import { Portal } from './Portal';

export interface SearchableSelectOption {
  value: string;
  label: string;
  sublabel?: string;
}

export interface SearchableSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SearchableSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  clearable?: boolean;
  clearValue?: string;
  disabled?: boolean;
  searchableThreshold?: number;
  icon?: React.ReactNode;
  className?: string;
  buttonClassName?: string;
}

// Bỏ dấu tiếng Việt để gõ "dong phu" vẫn tìm ra "THPT Đồng Phú"
function normalizeVi(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  value,
  onChange,
  options,
  placeholder = 'Chọn...',
  searchPlaceholder = 'Tìm nhanh...',
  emptyText = 'Không tìm thấy kết quả phù hợp',
  clearable = true,
  clearValue = '',
  disabled = false,
  searchableThreshold = 6,
  icon,
  className = '',
  buttonClassName = '',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 240,
  });

  const triggerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value]
  );

  const showSearch = options.length >= searchableThreshold;

  const filteredOptions = useMemo(() => {
    const q = normalizeVi(query);
    if (!q) return options;
    return options.filter((opt) => {
      const hay = normalizeVi(`${opt.label} ${opt.sublabel || ''}`);
      return hay.includes(q);
    });
  }, [options, query]);

  const updatePosition = () => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const popW = Math.max(rect.width, 220);
    const maxPopH = 290;
    const margin = 8;

    let left = rect.left;
    if (left + popW > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - popW - margin);
    }

    let top = rect.bottom + 4;
    if (top + maxPopH > window.innerHeight - margin && rect.top - maxPopH - 4 > margin) {
      top = rect.top - maxPopH - 4;
    }

    setCoords({ top, left, width: popW });
  };

  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      return;
    }
    updatePosition();
    if (showSearch && window.innerWidth >= 768 && !('ontouchstart' in window)) {
      setTimeout(() => searchInputRef.current?.focus(), 20);
    }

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
  }, [isOpen, showSearch]);

  const isSelectedNonDefault = value !== clearValue && value !== '';

  return (
    <div ref={triggerRef} className={`relative ${className}`}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setIsOpen((o) => !o)}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-[5px] border text-xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
          isOpen
            ? 'bg-white border-[#0f3b7d] ring-1 ring-[#0f3b7d]/25'
            : 'bg-white hover:border-slate-300 border-slate-200'
        } ${buttonClassName}`}
      >
        <span className="flex items-center gap-2 min-w-0">
          {icon && <span className="shrink-0 text-slate-400">{icon}</span>}
          <span
            className={`truncate font-medium ${
              selectedOption && isSelectedNonDefault ? 'text-slate-800' : 'text-slate-600'
            }`}
          >
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>

        <span className="flex items-center gap-1 shrink-0">
          {clearable && isSelectedNonDefault && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                onChange(clearValue);
              }}
              className="p-0.5 rounded hover:bg-slate-200/80 text-slate-400 hover:text-slate-700 transition"
              title="Xóa lựa chọn"
            >
              <X className="w-3 h-3" />
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-150 ${
              isOpen ? 'rotate-180 text-[#0f3b7d]' : ''
            }`}
          />
        </span>
      </button>

      {isOpen && (
        <Portal>
          <div
            ref={popoverRef}
            style={{ top: coords.top, left: coords.left, width: coords.width }}
            className="fixed z-[10050] bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden animate-in fade-in duration-100"
          >
            {showSearch && (
              <div className="p-2 border-b border-slate-100 bg-slate-50/70">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={searchPlaceholder}
                    className="w-full pl-8 pr-7 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none focus:border-[#0f3b7d]"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="max-h-56 overflow-y-auto p-1 space-y-0.5">
              {filteredOptions.length === 0 ? (
                <div className="py-5 px-3 text-center text-xs text-slate-400">{emptyText}</div>
              ) : (
                filteredOptions.map((opt) => {
                  const isActive = opt.value === value;
                  return (
                    <button
                      key={opt.value || '__empty__'}
                      type="button"
                      onClick={() => {
                        onChange(opt.value);
                        setIsOpen(false);
                      }}
                      className={`w-full px-2.5 py-2 rounded-lg text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                        isActive
                          ? 'bg-blue-50 text-[#0f3b7d] font-bold'
                          : 'text-slate-700 hover:bg-slate-100/80 font-medium'
                      }`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{opt.label}</span>
                        {opt.sublabel && (
                          <span className="block truncate text-[10px] text-slate-400 font-normal">
                            {opt.sublabel}
                          </span>
                        )}
                      </span>
                      {isActive && <Check className="w-3.5 h-3.5 text-[#0f3b7d] shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </Portal>
      )}
    </div>
  );
};
