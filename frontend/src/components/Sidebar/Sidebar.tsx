import { NavLink } from 'react-router-dom';
import { useAppStore } from '../../store/useAppStore';
import { NAV_GROUPS, BOTTOM_NAV_ITEMS } from './sidebarNavConfig';
import { BrandLogo } from '../BrandLogo/BrandLogo';

interface SidebarProps {
  onCloseMobile?: () => void;
}

// Icon La Bàn Định Hướng Trắng Sáng với Kim Xoay 360 Độ Liên Tục
function AnimatedCompass() {
  return (
    <div
      className="relative flex items-center justify-center shrink-0 ml-auto"
      style={{ width: '24px', height: '24px' }}
      title="Đang kích hoạt"
    >
      <svg
        style={{ width: '24px', height: '24px' }}
        viewBox="0 0 28 28"
        fill="none"
        className="drop-shadow-[0_0_6px_rgba(255,255,255,0.65)]"
      >
        <circle
          cx="14"
          cy="14"
          r="11.5"
          stroke="#ffffff"
          strokeWidth="2"
          strokeOpacity="0.95"
        />
      </svg>

      <div
        className="absolute inset-0 flex items-center justify-center animate-compass-spin"
        style={{ transformOrigin: 'center center' }}
      >
        <svg
          style={{ width: '18px', height: '18px' }}
          viewBox="0 0 28 28"
          fill="none"
          className="drop-shadow-[0_0_8px_rgba(255,255,255,0.9)]"
        >
          <polygon points="14,3.5 17.5,14 14,11.5 10.5,14" fill="#ffffff" />
          <polygon points="14,24.5 17.5,14 14,16.5 10.5,14" fill="#bae6fd" />
          <circle cx="14" cy="14" r="2.6" fill="#ffffff" stroke="#0f3b7d" strokeWidth="1" />
        </svg>
      </div>
    </div>
  );
}

export function Sidebar({ onCloseMobile }: SidebarProps) {
  const { user, sidebarCollapsed, toggleSidebar, zaloUnreadCount } = useAppStore();

  const isCollapsed = Boolean(sidebarCollapsed && !onCloseMobile);
  const userRole = user?.role || (user?.is_admin ? 'admin' : 'staff');

  const filteredNavGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => item.roles.includes(userRole)),
  })).filter((group) => group.items.length > 0);

  const filteredBottomItems = BOTTOM_NAV_ITEMS.filter((item) =>
    item.roles.includes(userRole)
  );

  return (
    <aside
      className={`${
        isCollapsed ? 'w-20' : 'w-64'
      } bg-gradient-to-b from-[#0f3b7d] via-[#0d336d] to-[#0a2858] text-blue-100 h-screen flex flex-col border-r border-white/10 select-none shrink-0 transition-all duration-300 ease-in-out shadow-lg z-20 relative`}
    >
      {/* Brand Header */}
      {isCollapsed ? (
        <div className="pt-5 pb-4 px-2 flex flex-col items-center justify-center border-b border-white/10">
          <div
            role="button"
            onClick={toggleSidebar}
            className="cursor-pointer hover:scale-105 transition active:scale-95"
            title="Bấm vào logo để mở rộng sidebar"
          >
            <BrandLogo size="md" showText={false} variant="concept1" />
          </div>
        </div>
      ) : (
        <div className="px-5 pt-5 pb-4 flex items-center border-b border-white/10">
          <div
            role="button"
            onClick={!onCloseMobile ? toggleSidebar : undefined}
            className={`flex items-center min-w-0 select-none ${
              !onCloseMobile ? 'cursor-pointer group' : ''
            }`}
            title={!onCloseMobile ? 'Bấm vào logo để thu gọn sidebar' : undefined}
          >
            <BrandLogo size="md" showText={true} textColor="text-white" variant="concept1" />
          </div>
        </div>
      )}

      {/* Main Navigation Container */}
      <div className="relative flex-1 min-h-0 overflow-hidden">
        {/* Navigation scroll area */}
        <nav
          className={`h-full ${
            isCollapsed ? 'px-2 py-3' : 'px-3 py-3'
          } space-y-4 overflow-y-auto overflow-x-hidden`}
        >
          {filteredNavGroups.map((group, gIdx) => (
            <div key={group.id} className="space-y-1">
              {isCollapsed ? (
                gIdx > 0 && <div className="my-2 border-t border-white/10 mx-2" title={group.title} />
              ) : (
                <div className="px-3.5 pt-1 pb-1 text-[10px] font-bold text-sky-200/80 uppercase tracking-wider">
                  {group.title}
                </div>
              )}
              <div className="space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.id}
                      to={item.path}
                      onClick={onCloseMobile}
                      title={isCollapsed ? `${group.title}: ${item.label}` : undefined}
                      className={({ isActive }) =>
                        `flex items-center ${
                          isCollapsed
                            ? 'justify-center p-2.5 rounded-lg'
                            : 'gap-3 px-3.5 py-2.5 rounded-lg text-xs'
                        } transition-colors duration-150 group relative border ${
                          isActive
                            ? 'bg-white/20 border-white/30 text-white font-bold shadow-sm'
                            : 'border-transparent text-white/90 hover:text-white hover:bg-white/10 font-medium'
                        }`
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {/* Thanh nhấn xanh biển sáng gọn ở mép trái */}
                          {isActive && (
                            <span
                              className={`absolute ${
                                isCollapsed ? '-left-2' : '-left-3'
                              } inset-y-1.5 w-1 bg-sky-300 rounded-r-full z-30 transition-all duration-200`}
                            />
                          )}

                          <Icon
                            className={`w-4.5 h-4.5 shrink-0 transition-colors duration-150 ${
                              isActive
                                ? 'text-white'
                                : 'text-white/85 group-hover:text-white'
                            }`}
                          />

                          {!isCollapsed && (
                            <>
                              <span className="flex-1 text-[13px] truncate">
                                {item.label}
                              </span>

                              {item.path === '/admin/zalo' && zaloUnreadCount > 0 ? (
                                <span className="text-[10px] px-2 py-0.5 rounded-full bg-red-500 text-white font-bold shrink-0 shadow-xs">
                                  {zaloUnreadCount > 99 ? '99+' : zaloUnreadCount}
                                </span>
                              ) : item.badge ? (
                                <span className="text-[10px] px-2 py-0.5 rounded-full bg-sky-400/25 text-white border border-sky-300/40 font-semibold shrink-0">
                                  {item.badge}
                                </span>
                              ) : isActive ? (
                                <AnimatedCompass />
                              ) : null}
                            </>
                          )}

                          {isCollapsed && ((item.path === '/admin/zalo' && zaloUnreadCount > 0) || item.badge) && (
                            <span className={`absolute top-1.5 right-1.5 w-2 h-2 rounded-full ring-2 ring-[#0f3b7d] ${
                              item.path === '/admin/zalo' && zaloUnreadCount > 0 ? 'bg-red-500' : 'bg-sky-300'
                            }`} />
                          )}
                        </>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </div>

      {/* Bottom Section */}
      <div
        className={`p-3 border-t border-white/10 space-y-1.5 shrink-0 relative ${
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
                `flex items-center ${
                  isCollapsed
                    ? 'justify-center p-2.5 rounded-lg w-full'
                    : 'gap-3 px-3.5 py-2.5 rounded-lg text-xs'
                } transition-colors duration-150 group relative border ${
                  isActive
                    ? 'bg-white/20 border-white/30 text-white font-bold shadow-sm'
                    : 'border-transparent text-white/90 hover:text-white hover:bg-white/10 font-medium'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <span
                      className={`absolute ${
                        isCollapsed ? '-left-2' : '-left-3'
                      } inset-y-1.5 w-1 bg-sky-300 rounded-r-full z-30 transition-all duration-200`}
                    />
                  )}

                  <Icon
                    className={`w-4.5 h-4.5 shrink-0 transition-colors duration-150 ${
                      isActive
                        ? 'text-white'
                        : 'text-white/85 group-hover:text-white'
                    }`}
                  />
                  {!isCollapsed && (
                    <>
                      <span className="flex-1 text-[13px] truncate">
                        {item.label}
                      </span>
                      {isActive && <AnimatedCompass />}
                    </>
                  )}
                </>
              )}
            </NavLink>
          );
        })}
      </div>
    </aside>
  );
}
export default Sidebar;
