import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { NAV_GROUPS, BOTTOM_NAV_ITEMS } from './sidebarNavConfig';

interface SidebarProps {
  onCloseMobile?: () => void;
}

export function Sidebar({ onCloseMobile }: SidebarProps) {
  const { user, sidebarCollapsed, toggleSidebar, zaloUnreadCount } = useAppStore();
  const location = useLocation();
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const isCollapsed = Boolean(sidebarCollapsed && !onCloseMobile);
  const userRole = user?.role || (user?.is_admin ? 'admin' : 'staff');

  const filteredNavGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => item.roles.includes(userRole)),
  })).filter((group) => group.items.length > 0);

  const filteredBottomItems = BOTTOM_NAV_ITEMS.filter((item) =>
    item.roles.includes(userRole)
  );

  // Tự động mở nhóm chứa trang đang truy cập nếu nhóm đó đang bị thu gọn
  useEffect(() => {
    const activeGroup = NAV_GROUPS.find((group) =>
      group.items.some(
        (item) =>
          location.pathname === item.path ||
          location.pathname.startsWith(`${item.path}/`)
      )
    );
    if (activeGroup) {
      setCollapsedGroups((prev) =>
        prev[activeGroup.id] ? { ...prev, [activeGroup.id]: false } : prev
      );
    }
  }, [location.pathname]);

  const toggleGroup = (groupId: string) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [groupId]: !prev[groupId],
    }));
  };

  return (
    <aside
      className={`${
        isCollapsed ? 'w-20' : 'w-64'
      } bg-white text-slate-700 h-screen flex flex-col border-r border-slate-200/90 select-none shrink-0 transition-[width] duration-300 ease-in-out shadow-[2px_0_12px_rgba(15,23,42,0.03)] z-20 relative`}
    >
      {/* Brand Header (gọn 1 dòng, nền pha xanh nhẹ) */}
      {isCollapsed ? (
        <div className="pt-4 pb-3.5 px-2 flex flex-col items-center justify-center border-b border-slate-100 bg-gradient-to-b from-[#f8fbff] to-white shrink-0">
          <div
            role="button"
            onClick={toggleSidebar}
            className="cursor-pointer group/logo relative flex items-center justify-center p-1 rounded-xl hover:bg-blue-50/70 transition-all duration-200 active:scale-95"
            title="Bấm vào logo để mở rộng sidebar"
          >
            <img
              src="/irs-logo.png"
              alt="IRS Admissions Logo"
              className="w-10 h-10 aspect-square object-contain rounded-xl transition-transform duration-300 group-hover/logo:scale-105 group-hover/logo:rotate-2 drop-shadow-2xs"
              draggable={false}
            />
          </div>
        </div>
      ) : (
        <div className="px-4 py-3.5 flex items-center border-b border-slate-100 bg-gradient-to-r from-[#f8fbff] to-white shrink-0">
          <div
            role="button"
            onClick={!onCloseMobile ? toggleSidebar : undefined}
            className={`flex items-center gap-2.5 min-w-0 w-full select-none group/logo ${
              !onCloseMobile ? 'cursor-pointer' : ''
            }`}
            title={!onCloseMobile ? 'Bấm vào logo để thu gọn sidebar' : undefined}
          >
            <div className="w-9 h-9 rounded-xl bg-white border border-blue-100 shadow-2xs flex items-center justify-center shrink-0 overflow-hidden transition-transform duration-300 group-hover/logo:scale-105 group-hover/logo:rotate-2">
              <img
                src="/irs-logo.png"
                alt="IRS Admissions Logo"
                className="w-8 h-8 object-contain"
                draggable={false}
              />
            </div>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="text-[15px] font-black tracking-tight text-[#0f3b7d] truncate">
                IRS Admissions
              </div>
              <div className="text-[10.5px] font-medium text-slate-400 truncate mt-0.5">
                Tuyển sinh Đại học Lạc Hồng
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Navigation Container */}
      <div className="relative flex-1 min-h-0 overflow-hidden">
        <nav
          className={`h-full ${
            isCollapsed ? 'px-2.5 py-3 space-y-2' : 'px-3 py-3 space-y-3'
          } overflow-y-auto overflow-x-hidden`}
        >
          {filteredNavGroups.map((group, gIdx) => {
            const isGroupCollapsed = Boolean(collapsedGroups[group.id]);

            if (isCollapsed) {
              return (
                <div key={group.id} className="space-y-1">
                  {gIdx > 0 && (
                    <div
                      className="my-2 border-t border-slate-100 mx-2"
                      title={group.title}
                    />
                  )}
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const showZaloDot =
                      item.path === '/admin/zalo' && zaloUnreadCount > 0;
                    return (
                      <NavLink
                        key={item.id}
                        to={item.path}
                        onClick={onCloseMobile}
                        title={`${group.title}: ${item.label}`}
                        className={({ isActive }) =>
                          `relative flex items-center justify-center p-2.5 rounded-lg transition-all duration-150 active:scale-95 group ${
                            isActive
                              ? 'bg-[#eff6ff] text-[#2563eb] ring-1 ring-blue-200/70 shadow-2xs'
                              : 'text-slate-500 hover:bg-slate-50 hover:text-[#0f3b7d]'
                          }`
                        }
                      >
                        {({ isActive }) => (
                          <>
                            <Icon
                              className={`w-[18px] h-[18px] shrink-0 transition-transform duration-150 group-hover:scale-105 ${
                                isActive
                                  ? 'text-[#2563eb]'
                                  : 'text-slate-400 group-hover:text-[#2563eb]'
                              }`}
                            />
                            {(showZaloDot || item.badge) && (
                              <span
                                className={`absolute top-1.5 right-1.5 w-2 h-2 rounded-full ring-2 ring-white ${
                                  showZaloDot
                                    ? 'bg-red-500 animate-pulse'
                                    : 'bg-blue-500'
                                }`}
                              />
                            )}
                          </>
                        )}
                      </NavLink>
                    );
                  })}
                </div>
              );
            }

            return (
              <div key={group.id}>
                {/* Tiêu đề nhóm có thể bấm thu gọn/mở rộng mượt */}
                <button
                  type="button"
                  onClick={() => toggleGroup(group.id)}
                  className="w-full px-2.5 py-1.5 flex items-center justify-between text-[10.5px] font-bold text-slate-400 hover:text-[#0f3b7d] uppercase tracking-wider rounded-md transition-colors duration-150 cursor-pointer group/hdr"
                  aria-expanded={!isGroupCollapsed}
                >
                  <span>{group.title}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-slate-400 group-hover/hdr:text-[#0f3b7d] transition-transform duration-200 ease-out ${
                      isGroupCollapsed ? '-rotate-90' : 'rotate-0'
                    }`}
                  />
                </button>

                {/* Danh sách mục con có đường kẻ dọc mảnh + chuyển động trượt êm */}
                <div
                  className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                    isGroupCollapsed
                      ? 'grid-rows-[0fr] opacity-0'
                      : 'grid-rows-[1fr] opacity-100'
                  }`}
                >
                  <div className="overflow-hidden">
                    <div className="mt-0.5 ml-3 pl-2.5 border-l border-slate-200/90 space-y-0.5 py-0.5">
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        const showZaloUnread =
                          item.path === '/admin/zalo' && zaloUnreadCount > 0;
                        return (
                          <NavLink
                            key={item.id}
                            to={item.path}
                            onClick={onCloseMobile}
                            className={({ isActive }) =>
                              `relative flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] transition-all duration-150 active:scale-[0.98] group ${
                                isActive
                                  ? 'bg-[#eff6ff] text-[#0f3b7d] font-bold'
                                  : 'text-slate-600 hover:bg-slate-50/90 hover:text-[#0f3b7d] font-medium'
                              }`
                            }
                          >
                            {({ isActive }) => (
                              <>
                                {/* Thanh nhấn xanh dương nổi trên đường kẻ dọc của nhóm */}
                                <span
                                  className={`absolute -left-[11.5px] inset-y-1.5 w-[2.5px] rounded-full bg-[#2563eb] transition-all duration-200 ${
                                    isActive
                                      ? 'opacity-100 scale-y-100'
                                      : 'opacity-0 scale-y-50'
                                  }`}
                                />

                                <div className="flex items-center gap-2.5 flex-1 min-w-0 transition-transform duration-150 group-hover:translate-x-0.5">
                                  <Icon
                                    className={`w-4 h-4 shrink-0 transition-colors duration-150 ${
                                      isActive
                                        ? 'text-[#2563eb]'
                                        : 'text-slate-400 group-hover:text-[#2563eb]'
                                    }`}
                                  />
                                  <span className="flex-1 truncate">
                                    {item.label}
                                  </span>
                                </div>

                                {showZaloUnread ? (
                                  <span className="text-[10px] px-1.5 py-0.5 min-w-[18px] text-center rounded-full bg-red-500 text-white font-bold shrink-0 shadow-2xs animate-pulse leading-none">
                                    {zaloUnreadCount > 99
                                      ? '99+'
                                      : zaloUnreadCount}
                                  </span>
                                ) : item.badge ? (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-50 text-[#2563eb] border border-blue-200 font-semibold shrink-0 leading-none">
                                    {item.badge}
                                  </span>
                                ) : null}
                              </>
                            )}
                          </NavLink>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </nav>
      </div>

      {/* Bottom Section (Cài đặt) */}
      <div
        className={`p-2.5 border-t border-slate-100 space-y-1 shrink-0 bg-white ${
          isCollapsed ? 'flex flex-col items-center' : ''
        }`}
      >
        {filteredBottomItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.id}
              to={item.path}
              onClick={onCloseMobile}
              title={isCollapsed ? item.label : undefined}
              className={({ isActive }) =>
                `relative flex items-center ${
                  isCollapsed
                    ? 'justify-center p-2.5 rounded-lg w-full'
                    : 'gap-2.5 px-3 py-2 rounded-md text-[13px]'
                } transition-all duration-150 active:scale-[0.98] group ${
                  isActive
                    ? 'bg-[#eff6ff] text-[#0f3b7d] font-bold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-[#0f3b7d] font-medium'
                }`
              }
            >
              {({ isActive }) => (
                <div
                  className={`flex items-center ${
                    isCollapsed ? 'justify-center' : 'gap-2.5 flex-1 min-w-0 transition-transform duration-150 group-hover:translate-x-0.5'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 transition-colors duration-150 ${
                      isActive
                        ? 'text-[#2563eb]'
                        : 'text-slate-400 group-hover:text-[#2563eb]'
                    }`}
                  />
                  {!isCollapsed && (
                    <span className="flex-1 truncate">{item.label}</span>
                  )}
                </div>
              )}
            </NavLink>
          );
        })}
      </div>
    </aside>
  );
}
export default Sidebar;
