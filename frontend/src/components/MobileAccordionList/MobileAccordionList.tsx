import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';

export interface MobileAccordionSummary {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  badge?: React.ReactNode;
}

interface MobileAccordionListProps<T> {
  items: T[];
  getKey: (item: T, index: number) => string | number;
  renderSummary: (item: T, index: number) => MobileAccordionSummary;
  renderDetails: (item: T, index: number) => React.ReactNode;
  emptyText?: string;
  footer?: React.ReactNode;
  className?: string;
}

export function MobileAccordionList<T>({
  items,
  getKey,
  renderSummary,
  renderDetails,
  emptyText = 'Chưa có dữ liệu',
  footer,
  className = '',
}: MobileAccordionListProps<T>) {
  const [openKeys, setOpenKeys] = useState<Record<string, boolean>>({});

  const toggleKey = (keyStr: string) => {
    setOpenKeys((prev) => ({ ...prev, [keyStr]: !prev[keyStr] }));
  };

  if (!items || items.length === 0) {
    return (
      <div
        className={`md:hidden rounded-[6px] border border-slate-200 bg-white p-4 text-center text-xs text-slate-400 italic ${className}`}
      >
        {emptyText}
      </div>
    );
  }

  return (
    <div
      className={`md:hidden rounded-[6px] border border-slate-200 bg-white divide-y divide-slate-200 overflow-hidden ${className}`}
    >
      {items.map((item, idx) => {
        const keyStr = String(getKey(item, idx));
        const isOpen = !!openKeys[keyStr];
        const summary = renderSummary(item, idx);

        return (
          <div key={keyStr} className="bg-white">
            <button
              type="button"
              onClick={() => toggleKey(keyStr)}
              aria-expanded={isOpen}
              className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50 active:bg-slate-100 transition-colors cursor-pointer"
            >
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-slate-900 line-clamp-2 break-words leading-snug">
                  {summary.title}
                </div>
                {summary.subtitle && (
                  <div className="text-[11px] text-slate-500 truncate mt-0.5">
                    {summary.subtitle}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {summary.badge}
                <ChevronDown
                  className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                    isOpen ? 'rotate-180 text-[#0f3b7d]' : ''
                  }`}
                />
              </div>
            </button>

            {isOpen && (
              <div className="px-3 pb-3 pt-2 bg-slate-50/70 border-t border-slate-100 text-xs text-slate-700 space-y-2 break-words">
                {renderDetails(item, idx)}
              </div>
            )}
          </div>
        );
      })}

      {footer && (
        <div className="px-3 py-2.5 bg-slate-100/80 border-t border-slate-200 text-xs font-bold text-slate-900">
          {footer}
        </div>
      )}
    </div>
  );
}
