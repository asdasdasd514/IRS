import { NavLink, useLocation } from 'react-router-dom';
import { LayoutGrid, X, LogOut } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { NAV_GROUPS, BOTTOM_NAV_ITEMS, MAIN_NAV_ITEMS, type NavItemConfig } from './sidebarNavConfig';

interface MobileBottomNavProps {
  menuOpen: boolean;
  onOpenMenu: () => void;
  onCloseMenu: () => void;
}

export function MobileBottomNav({ menuOpen, onOpenMenu, onCloseMenu }: MobileBottomNavProps) {
  const { user, startSplitTransition, zaloUnreadCount } = useAppStore();
  const location = useLocation();
  const userRole = user?.role || (user?.is_admin ? 'admin' : 'staff');

  const primaryIds = ['dashboard', 'map', 'staff-campaigns', 'reports'];

  const primaryItems = primaryIds
    .map((id) => MAIN_NAV_ITEMS.find((it) => it.id === id && it.roles.includes(userRole)))
    .filter((it): it is NonNullable<typeof it> => Boolean(it));

  const primaryPaths = new Set(primaryItems.map((it) => it.path));
  const isMoreActive =
    menuOpen ||
    [...MAIN_NAV_ITEMS, ...BOTTOM_NAV_ITEMS].some(
      (it) =>
        it.roles.includes(userRole) &&
        !primaryPaths.has(it.path) &&
        (location.pathname === it.path || location.pathname.startsWith(`${it.path}/`))
    );

  const secondaryGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter(
      (item) => item.roles.includes(userRole) && !primaryPaths.has(item.path)
    ),
  })).filter((group) => group.items.length > 0);

  const extraBottomItems = BOTTOM_NAV_ITEMS.filter(
    (item) => item.roles.includes(userRole) && !primaryPaths.has(item.path)
  );
  if (extraBottomItems.length > 0) {
    const sysGroup = secondaryGroups.find((g) => g.id === 'system');
    if (sysGroup) {
      sysGroup.items = [...sysGroup.items, ...extraBottomItems];
    } else {
      secondaryGroups.push({ id: 'system', title: 'Hệ thống', items: extraBottomItems });
    }
  }

  // Với Staff/CTV: nhóm Quản lý chỉ có 1 mục (Địa điểm) và Hệ thống chỉ có 1 mục (Cài đặt)
  // -> Đưa cả 2 xuống hàng cuối chia đôi trái/phải chung 1 dòng cho gọn 2 hàng
  const mgmtGroup = secondaryGroups.find((g) => g.id === 'management');
  const sysGroup = secondaryGroups.find((g) => g.id === 'system');
  const useCompactSplitRow = Boolean(
    mgmtGroup &&
      sysGroup &&
      mgmtGroup.items.length === 1 &&
      sysGroup.items.length === 1
  );

  const fullWidthGroups = useCompactSplitRow
    ? secondaryGroups.filter((g) => g.id !== 'management' && g.id !== 'system')
    : secondaryGroups;

  const renderTile = (item: NavItemConfig) => {
    const Icon = item.icon;
    return (
      <NavLink
        key={item.id}
        to={item.path}
        onClick={onCloseMenu}
        className={({ isActive }) =>
          `relative flex flex-col items-center justify-center gap-1.5 p-2.5 rounded-xl border text-center transition-all duration-150 active:scale-[0.97] ${
            isActive
              ? 'bg-blue-50 border-blue-200 text-[#0f3b7d]'
              : 'bg-slate-50/70 border-slate-200/70 text-slate-700 hover:bg-slate-100'
          }`
        }
      >
        {item.path === '/admin/zalo' && zaloUnreadCount > 0 && (
          <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 min-w-[18px] rounded-full bg-red-500 text-white text-[10px] font-bold leading-none">
            {zaloUnreadCount > 99 ? '99+' : zaloUnreadCount}
          </span>
        )}
        <Icon className="w-5 h-5 shrink-0" />
        <span className="text-[11px] font-semibold leading-tight line-clamp-2">
          {item.label}
        </span>
      </NavLink>
    );
  };

  return (
    <>
      {/* Backdrop mờ dần êm ái cho Bottom Sheet "Thêm" */}
      <div
        className={`fixed inset-0 z-40 bg-slate-900/45 backdrop-blur-[2px] lg:hidden transition-opacity duration-300 ease-out ${
          menuOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        onClick={onCloseMenu}
        aria-hidden={!menuOpen}
      />

      {/* Bottom Sheet màu trắng trượt mở mượt mà */}
      <div
        className={`fixed inset-x-0 bottom-0 z-50 lg:hidden bg-white rounded-t-2xl border-t border-slate-200 shadow-2xl will-change-transform transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] max-h-[82vh] flex flex-col ${
          menuOpen ? 'translate-y-0 opacity-100' : 'translate-y-full opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300" />
        </div>

        <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between shrink-0">
          <span className="text-sm font-bold text-slate-900">Tất cả chức năng</span>
          <button
            type="button"
            onClick={onCloseMenu}
            aria-label="Đóng menu"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 pb-6 overflow-y-auto space-y-4">
          {fullWidthGroups.map((group) => (
            <div key={group.id} className="space-y-2">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider px-1">
                {group.title}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {group.items.map((item) => renderTile(item))}
              </div>
            </div>
          ))}

          {/* Hàng dưới cùng chia đôi cho Staff/CTV: Trái = Quản lý (Địa điểm), Phải = Hệ thống (Cài đặt) */}
          {useCompactSplitRow && mgmtGroup && sysGroup && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider px-1">
                  {mgmtGroup.title}
                </div>
                {renderTile(mgmtGroup.items[0])}
              </div>
              <div className="space-y-2">
                <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider px-1">
                  {sysGroup.title}
                </div>
                {renderTile(sysGroup.items[0])}
              </div>
            </div>
          )}

          {/* Nút Đăng xuất ở cuối menu Thêm */}
          <div className="pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => {
                onCloseMenu();
                startSplitTransition(user?.username || 'admin', 'close');
              }}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 border border-red-200/70 text-xs font-bold transition-all duration-150 active:scale-[0.98] cursor-pointer"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span>Đăng xuất</span>
            </button>
          </div>
        </div>
      </div>

      {/* Thanh Bottom Tab Bar cố định trên điện thoại */}
      <nav className="fixed bottom-0 inset-x-0 z-30 lg:hidden bg-white/95 backdrop-blur-md border-t border-slate-200/90 shadow-[0_-4px_16px_rgba(15,23,42,0.06)]">
        <div className="grid grid-cols-5 h-16 px-1">
          {primaryItems.map((item) => {
            const Icon = item.icon;
            const shortLabel =
              item.id === 'dashboard'
                ? 'Tổng quan'
                : item.id === 'staff-campaigns'
                  ? 'Triển khai'
                  : item.label;
            return (
              <NavLink
                key={item.id}
                to={item.path}
                onClick={onCloseMenu}
                className={({ isActive }) =>
                  `flex flex-col items-center justify-center gap-1 rounded-lg mx-0.5 my-1 transition-all duration-150 active:scale-95 ${
                    isActive
                      ? 'text-[#0f3b7d] bg-blue-50/80 font-bold'
                      : 'text-slate-500 hover:text-slate-800 font-medium'
                  }`
                }
              >
                <Icon className="w-[18px] h-[18px] shrink-0" />
                <span className="text-[10px] leading-none truncate max-w-full px-1">
                  {shortLabel}
                </span>
              </NavLink>
            );
          })}

          <button
            type="button"
            onClick={menuOpen ? onCloseMenu : onOpenMenu}
            className={`relative flex flex-col items-center justify-center gap-1 rounded-lg mx-0.5 my-1 transition-all duration-150 active:scale-95 cursor-pointer ${
              isMoreActive
                ? 'text-[#0f3b7d] bg-blue-50/80 font-bold'
                : 'text-slate-500 hover:text-slate-800 font-medium'
            }`}
          >
            {zaloUnreadCount > 0 && (
              <span className="absolute top-1 right-2.5 px-1 min-w-[16px] h-4 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center leading-none">
                {zaloUnreadCount > 99 ? '99+' : zaloUnreadCount}
              </span>
            )}
            <LayoutGrid className="w-[18px] h-[18px] shrink-0" />
            <span className="text-[10px] leading-none">Thêm</span>
          </button>
        </div>
      </nav>
    </>
  );
}
