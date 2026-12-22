import { useState, useRef, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ShieldCheck, ChevronDown, LogOut, HelpCircle } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

interface HeaderProps {
  onOpenMobileMenu?: () => void;
  title?: string;
  subtitle?: string;
}

export function Header({ title, subtitle }: HeaderProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, startSplitTransition } = useAppStore();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const userRole = user?.role || (user?.is_admin ? 'admin' : 'staff');

  const getBreadcrumbTitle = () => {
    if (title) return title;
    if (location.pathname.startsWith('/staff/campaigns')) return 'Triển Khai Chiến Dịch';
    if (location.pathname.startsWith('/admin/campaigns')) return 'Quản Lý Chiến Dịch Tuyển Sinh';
    if (location.pathname.startsWith('/admin/locations')) return 'Quản Lý Địa Điểm Trường';
    if (location.pathname.startsWith('/admin/members')) return 'Quản Lý Tài Khoản Nhân Sự';
    if (location.pathname.startsWith('/admin/surveys')) return 'Quản Lý Phiếu Khảo Sát';
    if (location.pathname.startsWith('/admin/notes')) return 'Ghi Chú Thực Địa';
    if (location.pathname.startsWith('/admin/visits')) return 'Lịch Sử Tham Quan';
    if (location.pathname.startsWith('/admin/settings')) return 'Cài Đặt Hệ Thống';
    if (location.pathname.startsWith('/admin/logs')) return 'Nhật Ký Hệ Thống';
    if (location.pathname.startsWith('/admin/map')) return 'Bản Đồ Tuyển Sinh';
    if (location.pathname.startsWith('/reports')) return 'Báo Cáo Tuyển Sinh';
    if (location.pathname.startsWith('/guide')) return 'Hướng Dẫn Sử Dụng';
    return userRole === 'admin' ? 'Bảng Quản Trị Hệ Thống' : 'Cổng Cán Bộ Thực Địa';
  };

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    }
    if (dropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [dropdownOpen]);

  const handleLogout = () => {
    setDropdownOpen(false);
    startSplitTransition(user?.username || 'admin', 'close');
  };

  return (
    <header className="h-16 bg-white border-b border-slate-200/80 px-4 sm:px-6 lg:px-8 flex items-center justify-between shrink-0 relative z-30">
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
        <div className="min-w-0 flex-1">
          {title ? (
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 leading-tight truncate">
                {title}
              </h2>
              {subtitle && (
                <p className="text-xs text-slate-500 hidden sm:block truncate">
                  {subtitle}
                </p>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2 text-xs text-slate-500 min-w-0">
              <span className="hidden sm:inline font-semibold text-[#0f3b7d] shrink-0">IRS Admissions</span>
              <span className="hidden sm:inline shrink-0">/</span>
              <span className="text-slate-800 sm:text-slate-700 font-bold sm:font-medium truncate">
                {getBreadcrumbTitle()}
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 sm:gap-3">
        {/* Role badge */}
        <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 border border-blue-200/60 text-[#0f3b7d] text-xs font-semibold">
          <ShieldCheck className="w-3.5 h-3.5 text-[#0f3b7d]" />
          <span>{userRole === 'admin' ? 'Quyền Quản Trị Viên' : 'Quyền Cán Bộ'}</span>
        </div>


        {/* Nút tròn ? Hướng dẫn sử dụng (hiển thị cả trên laptop & điện thoại) */}
        <button
          type="button"
          onClick={() => navigate('/guide')}
          title="Hướng dẫn sử dụng"
          aria-label="Hướng dẫn sử dụng"
          className={`w-8 h-8 rounded-full border flex items-center justify-center transition cursor-pointer shrink-0 ${
            location.pathname.startsWith('/guide')
              ? 'bg-[#0f3b7d] text-white border-[#0f3b7d]'
              : 'bg-slate-50 hover:bg-blue-50 text-slate-600 hover:text-[#0f3b7d] border-slate-200'
          }`}
        >
          <HelpCircle className="w-4 h-4" />
        </button>

        {/* Mobile: chỉ hiển thị ảnh Avatar gọn, không dropdown */}
        <div className="lg:hidden w-8 h-8 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center font-bold text-xs uppercase shadow-xs shrink-0">
          {user?.full_name
            ? user.full_name.charAt(0)
            : user?.username
            ? user.username.charAt(0)
            : 'U'}
        </div>

        {/* Desktop: User Account Menu with Logout Dropdown in Top-Right Corner */}
        <div className="hidden lg:block relative pl-2 border-l border-slate-200" ref={dropdownRef}>
          <button
            onClick={() => setDropdownOpen((prev) => !prev)}
            className="flex items-center gap-2 sm:gap-2.5 p-1 sm:p-1.5 rounded-xl hover:bg-slate-100 transition duration-150 border border-transparent hover:border-slate-200 group"
          >
            <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center font-bold text-xs uppercase shadow-xs shrink-0 group-hover:scale-105 group-hover:shadow-md transition-all duration-200">
              {user?.full_name
                ? user.full_name.charAt(0)
                : user?.username
                ? user.username.charAt(0)
                : 'U'}
            </div>

            <div className="hidden sm:block text-left min-w-0">
              <p className="text-xs font-bold text-slate-800 leading-tight truncate max-w-[140px]">
                {user?.full_name || user?.username || 'Người dùng'}
              </p>
              <div className="flex items-center gap-1 mt-0.5">
                <span
                  className={`inline-block w-1.5 h-1.5 rounded-full ${
                    userRole === 'admin' ? 'bg-amber-500' : 'bg-emerald-500'
                  }`}
                />
                <span className="text-[10.5px] text-slate-500 capitalize">
                  {userRole === 'admin' ? 'Quản Trị Viên' : 'Cán Bộ'}
                </span>
              </div>
            </div>

            <ChevronDown
              className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${
                dropdownOpen ? 'rotate-180 text-slate-700' : ''
              }`}
            />
          </button>

          {/* Dropdown Menu */}
          {dropdownOpen && (
            <div className="absolute right-0 mt-2 w-60 bg-white rounded-xl shadow-2xl border border-slate-200/90 py-1.5 z-50 animate-scale-in">
              {/* User summary */}
              <div className="px-4 py-3 border-b border-slate-100">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-full bg-[#0f3b7d] text-white flex items-center justify-center font-bold text-sm uppercase shadow-xs shrink-0">
                    {user?.full_name
                      ? user.full_name.charAt(0)
                      : user?.username
                      ? user.username.charAt(0)
                      : 'U'}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">
                      {user?.full_name || user?.username || 'Người dùng'}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {user?.email || (user?.username ? `@${user.username}` : '')}
                    </p>
                  </div>
                </div>

                <div className="mt-2.5 pt-2 border-t border-slate-50 flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">Vai trò:</span>
                  <span className="font-semibold text-[#0f3b7d]">
                    {userRole === 'admin' ? 'Quản trị viên' : 'Cán bộ tuyển sinh'}
                  </span>
                </div>
              </div>

              {/* Logout button */}
              <div className="p-1.5">
                <button
                  onClick={handleLogout}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 rounded-xl transition duration-150"
                >
                  <LogOut className="w-4 h-4 text-red-500" />
                  <span>Đăng xuất</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
