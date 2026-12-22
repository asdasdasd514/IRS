import { useState, useEffect, Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from '../components/Sidebar/Sidebar';
import { MobileBottomNav } from '../components/Sidebar/MobileBottomNav';
import { Header } from '../components/Header/Header';
import { useAppStore } from '../store/useAppStore';
import { zaloApi } from '../services/api';

export function MainLayout() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { user, token, setZaloUnreadCount } = useAppStore();
  const isAdmin = user?.role === 'admin' || user?.is_admin;

  useEffect(() => {
    if (!isAdmin || !token) return;
    let active = true;

    const refreshUnread = async () => {
      try {
        const res = await zaloApi.getInboxUnreadCount();
        if (active && typeof res?.unread_total === 'number') {
          setZaloUnreadCount(res.unread_total);
        }
      } catch {
        // ignore
      }
    };

    refreshUnread();

    const es = new EventSource(zaloApi.getInboxStreamUrl());
    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data?.type === 'new_message' || data?.type === 'thread_read') {
          refreshUnread();
        }
      } catch {
        // ignore
      }
    };

    return () => {
      active = false;
      es.close();
    };
  }, [isAdmin, token, setZaloUnreadCount]);

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-[#f8fafc]">
      {/* Desktop Sidebar */}
      <div className="hidden lg:block shrink-0">
        <Sidebar />
      </div>

      {/* Right Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-[100dvh] overflow-hidden">
        <Header onOpenMobileMenu={() => setMobileMenuOpen(true)} />

        {/* Main scrollable page container */}
        <main className="flex-1 overflow-y-auto overflow-x-hidden p-2.5 pb-20 sm:p-5 sm:pb-20 lg:p-6 lg:pb-6">
          <Suspense
            fallback={
              <div className="flex flex-col items-center justify-center py-20">
                <div className="w-7 h-7 border-2 border-blue-600/30 border-t-[#0f3b7d] rounded-full animate-spin mb-2" />
                <p className="text-xs font-medium text-slate-400">Đang tải trang...</p>
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </main>
      </div>

      {/* Mobile Bottom Navigation + Sheet "Thêm" */}
      <MobileBottomNav
        menuOpen={mobileMenuOpen}
        onOpenMenu={() => setMobileMenuOpen(true)}
        onCloseMenu={() => setMobileMenuOpen(false)}
      />
    </div>
  );
}
