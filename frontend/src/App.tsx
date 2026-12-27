import { Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import React, { Suspense, lazy, useEffect } from 'react';

class RouteErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; isChunkError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, isChunkError: false };
  }

  static getDerivedStateFromError(error: any) {
    const msg = String(error?.message || error || '');
    const isChunkErr =
      /Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(msg);
    return { hasError: true, isChunkError: isChunkErr };
  }

  componentDidCatch(error: any) {
    console.error('RouteErrorBoundary caught error:', error);
    const msg = String(error?.message || error || '');
    const isChunkErr =
      /Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(msg);
    if (isChunkErr && !sessionStorage.getItem('irs_chunk_reloaded')) {
      sessionStorage.setItem('irs_chunk_reloaded', '1');
      window.location.reload();
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 p-4 text-center space-y-3">
          <p className="text-sm font-bold text-slate-800">
            {this.state.isChunkError
              ? 'Trang vừa được cập nhật phiên bản mới'
              : 'Đã xảy ra lỗi hiển thị tạm thời'}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-lg bg-[#0f3b7d] text-white text-xs font-bold cursor-pointer"
          >
            Tải lại trang
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
import { MainLayout } from './layouts/MainLayout';
import { useAppStore } from './store/useAppStore';
import { authApi } from './services/api';
import { SplitShutterTransition } from './components/common/SplitShutterTransition';

const HomePage = lazy(() => import('./pages/Home/HomePage').then((m) => ({ default: m.HomePage })));
const TripMapPage = lazy(() => import('./pages/TripMap/TripMapPage').then((m) => ({ default: m.TripMapPage })));
const AdminDashboardPage = lazy(() => import('./pages/Admin/Dashboard/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage })));
const AdminCampaignsPage = lazy(() => import('./pages/Admin/Campaigns/AdminCampaignsPage').then((m) => ({ default: m.AdminCampaignsPage })));
const StaffCampaignsPage = lazy(() => import('./pages/Staff/StaffCampaignsPage').then((m) => ({ default: m.StaffCampaignsPage })));
const AdminNotesPage = lazy(() => import('./pages/Admin/Notes/AdminNotesPage').then((m) => ({ default: m.AdminNotesPage })));
const AdminVisitsPage = lazy(() => import('./pages/Admin/Visits/AdminVisitsPage').then((m) => ({ default: m.AdminVisitsPage })));
const AdminSettingsPage = lazy(() => import('./pages/Admin/Settings/AdminSettingsPage').then((m) => ({ default: m.AdminSettingsPage })));

const CreateTripPage = lazy(() => import('./pages/CreateTrip/CreateTripPage').then((m) => ({ default: m.CreateTripPage })));
const EditTripPage = lazy(() => import('./pages/EditTrip/EditTripPage').then((m) => ({ default: m.EditTripPage })));
const LoginPage = lazy(() => import('./pages/Auth/Login/LoginPage').then((m) => ({ default: m.LoginPage })));
const SetPasswordPage = lazy(() => import('./pages/Auth/SetPassword/SetPasswordPage').then((m) => ({ default: m.SetPasswordPage })));
const GuidePage = lazy(() => import('./pages/Guide/GuidePage').then((m) => ({ default: m.GuidePage })));
const AdminMapPage = lazy(() => import('./pages/Admin/Map/AdminMapPage').then((m) => ({ default: m.AdminMapPage })));
const AdminLocationsPage = lazy(() => import('./pages/Admin/Locations/AdminLocationsPage').then((m) => ({ default: m.AdminLocationsPage })));
const AdminMembersPage = lazy(() => import('./pages/Admin/Members/AdminMembersPage').then((m) => ({ default: m.AdminMembersPage })));
const AdminLogsPage = lazy(() => import('./pages/Admin/Logs/AdminLogsPage').then((m) => ({ default: m.AdminLogsPage })));
const ReportPage = lazy(() => import('./pages/Report/ReportPage').then((m) => ({ default: m.ReportPage })));
const ReportsListPage = lazy(() => import('./pages/ReportsList/ReportsListPage').then((m) => ({ default: m.ReportsListPage })));
const PublicSurveyPage = lazy(() => import('./pages/PublicSurvey/PublicSurveyPage').then((m) => ({ default: m.PublicSurveyPage })));
const AdminSurveysPage = lazy(() => import('./pages/Admin/Surveys/AdminSurveysPage').then((m) => ({ default: m.AdminSurveysPage })));
const AdminZaloBotPage = lazy(() => import('./pages/Admin/Zalo/AdminZaloBotPage').then((m) => ({ default: m.AdminZaloBotPage })));
const TripQrPage = lazy(() => import('./pages/TripQr/TripQrPage').then((m) => ({ default: m.TripQrPage })));

// Loading Screen khi xác thực token
function AuthLoadingScreen() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50">
      <div className="w-9 h-9 border-3 border-blue-600/30 border-t-[#0f3b7d] rounded-full animate-spin mb-3" />
      <p className="text-xs font-semibold text-slate-500">Đang kiểm tra phiên đăng nhập...</p>
    </div>
  );
}

// Route Guard kiểm tra đăng nhập cho Field Staff
function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { token, user, authChecked } = useAppStore();

  if (!token) {
    return <Navigate to="/login" replace />;
  }

  // Đang kiểm tra token lần đầu nếu chưa có thông tin user
  if (!user && !authChecked) {
    return <AuthLoadingScreen />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
}

// Route Guard cho giao diện chính có Layout & Sidebar (Hỗ trợ cả Admin & Staff)
function PortalLayoutRoute({ children }: { children: React.ReactNode }) {
  const { token, user, authChecked } = useAppStore();

  if (!token) {
    return <Navigate to="/login" replace />;
  }

  if (!user && !authChecked) {
    return <AuthLoadingScreen />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
}

// Route Guard chỉ dành cho Quản trị viên (Admin RBAC)
function AdminOnlyRoute({ children }: { children: React.ReactNode }) {
  const { token, user, authChecked } = useAppStore();

  if (!token) {
    return <Navigate to="/login" replace />;
  }

  if (!user && !authChecked) {
    return <AuthLoadingScreen />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  const isAdmin = user?.role === 'admin' || user?.is_admin;
  if (!isAdmin) {
    return <Navigate to="/staff/campaigns" replace />;
  }

  return <>{children}</>;
}

// Public Route Guard (Nếu đã đăng nhập mà vào /login hay /register thì giữ ở trang tương ứng)
function PublicAuthRoute({ children }: { children: React.ReactNode }) {
  const { token, user } = useAppStore();

  if (token && user) {
    const isAdmin = user.role === 'admin' || user.is_admin;
    return <Navigate to={isAdmin ? "/admin/dashboard" : "/staff/campaigns"} replace />;
  }

  return <>{children}</>;
}

// Điều hướng trang gốc "/"
function RootRoute() {
  const { token, user, authChecked } = useAppStore();

  if (!token) {
    return <Navigate to="/login" replace />;
  }

  if (!user && !authChecked) {
    return <AuthLoadingScreen />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  const isAdmin = user.role === 'admin' || user.is_admin;
  if (isAdmin) {
    return <Navigate to="/admin/dashboard" replace />;
  }

  // Cán bộ thực địa: chuyển thẳng tới trang Chiến dịch phân bổ của Staff!
  return <Navigate to="/staff/campaigns" replace />;
}

function App() {
  const navigate = useNavigate();
  const {
    token,
    setAuth,
    setAuthChecked,
    isSplitTransition,
    splitDirection,
    finishSplitTransition,
    logout,
  } = useAppStore();

  const handleTransitionComplete = () => {
    if (splitDirection === 'close') {
      logout();
      navigate('/login', { replace: true });
      // Giữ shutter che thêm 120ms để LoginPage mount và paint xong hoàn toàn bên dưới
      setTimeout(() => {
        finishSplitTransition();
      }, 120);
    } else {
      finishSplitTransition();
    }
  };

  // Tự động tải lại 1 lần nếu gặp lỗi preload chunk sau khi deploy bản mới
  useEffect(() => {
    const handlePreloadError = () => {
      if (!sessionStorage.getItem('irs_chunk_reloaded')) {
        sessionStorage.setItem('irs_chunk_reloaded', '1');
        window.location.reload();
      }
    };
    window.addEventListener('vite:preloadError', handlePreloadError);
    return () => window.removeEventListener('vite:preloadError', handlePreloadError);
  }, []);

  // Kiểm tra tính hợp lệ của token khi khởi động
  useEffect(() => {
    const checkAuth = async () => {
      if (token) {
        try {
          const user = await authApi.getMe();
          setAuth(user, token);
        } catch (err) {
          console.error('Session expired or invalid:', err);
          setAuth(null, null);
        }
      } else {
        setAuthChecked(true);
      }
    };
    checkAuth();
  }, []);

  return (
    <>
      {/* Hiệu ứng cắt đôi màn hình: 'open' khi đăng nhập, 'close' khi đăng xuất */}
      {isSplitTransition && (
        <SplitShutterTransition
          direction={splitDirection}
          onComplete={handleTransitionComplete}
        />
      )}
      <RouteErrorBoundary>
      <Suspense fallback={<AuthLoadingScreen />}>
      <Routes>
      {/* Auth Routes */}
      <Route
        path="/login"
        element={
          <PublicAuthRoute>
            <LoginPage />
          </PublicAuthRoute>
        }
      />
      <Route path="/register" element={<Navigate to="/login" replace />} />
      <Route path="/set-password" element={<SetPasswordPage />} />
      <Route
        path="/guide"
        element={
          <PortalLayoutRoute>
            <MainLayout />
          </PortalLayoutRoute>
        }
      >
        <Route index element={<GuidePage />} />
      </Route>

      {/* Admin Module with shared Layout & Sidebar */}
      <Route
        path="/admin"
        element={
          <PortalLayoutRoute>
            <MainLayout />
          </PortalLayoutRoute>
        }
      >
        <Route index element={<Navigate to="/admin/dashboard" replace />} />
        <Route path="dashboard" element={<AdminDashboardPage />} />
        <Route path="map" element={<AdminMapPage />} />
        <Route
          path="campaigns"
          element={
            <AdminOnlyRoute>
              <AdminCampaignsPage />
            </AdminOnlyRoute>
          }
        />
        <Route
          path="locations"
          element={
            <AdminOnlyRoute>
              <AdminLocationsPage />
            </AdminOnlyRoute>
          }
        />
        <Route path="locations/:schoolId" element={<Navigate to="/admin/locations" replace />} />
        <Route path="schools/:schoolId" element={<Navigate to="/admin/locations" replace />} />
        <Route
          path="members"
          element={
            <AdminOnlyRoute>
              <AdminMembersPage />
            </AdminOnlyRoute>
          }
        />
        <Route path="surveys" element={<AdminSurveysPage />} />
        <Route path="notes" element={<AdminNotesPage />} />
        <Route path="visits" element={<AdminVisitsPage />} />
        <Route
          path="logs"
          element={
            <AdminOnlyRoute>
              <AdminLogsPage />
            </AdminOnlyRoute>
          }
        />
        <Route
          path="zalo"
          element={
            <AdminOnlyRoute>
              <AdminZaloBotPage />
            </AdminOnlyRoute>
          }
        />
        <Route path="settings" element={<AdminSettingsPage />} />
      </Route>

      {/* Alias cho /notes và /visits */}
      <Route path="/notes" element={<Navigate to="/admin/notes" replace />} />
      <Route path="/visits" element={<Navigate to="/admin/visits" replace />} />
      <Route path="/settings" element={<Navigate to="/admin/settings" replace />} />

      {/* Staff Dedicated Module with shared Layout & Sidebar */}
      <Route
        path="/staff"
        element={
          <PortalLayoutRoute>
            <MainLayout />
          </PortalLayoutRoute>
        }
      >
        <Route index element={<Navigate to="/staff/campaigns" replace />} />
        <Route path="campaigns" element={<StaffCampaignsPage />} />
      </Route>

      {/* Root Route: Phân quyền điều hướng khi vào trang chủ / */}
      <Route path="/" element={<RootRoute />} />

      {/* Field / Staff Protected Routes */}
      <Route
        path="/trips"
        element={
          <ProtectedRoute>
            <HomePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/trips/new"
        element={
          <ProtectedRoute>
            <CreateTripPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/trips/:tripId"
        element={
          <ProtectedRoute>
            <TripMapPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/trips/:tripId/map"
        element={
          <ProtectedRoute>
            <TripMapPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/trips/:tripId/qr"
        element={
          <ProtectedRoute>
            <TripQrPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/trips/:tripId/edit"
        element={
          <ProtectedRoute>
            <EditTripPage />
          </ProtectedRoute>
        }
      />
      {/* Reports Module with shared Layout & Sidebar */}
      <Route
        path="/reports"
        element={
          <PortalLayoutRoute>
            <MainLayout />
          </PortalLayoutRoute>
        }
      >
        <Route index element={<ReportsListPage />} />
        <Route path="summary/:campaignId" element={<ReportPage />} />
        <Route path=":reportId" element={<ReportPage />} />
      </Route>
      <Route path="/schools/:schoolId" element={<Navigate to="/" replace />} />

      {/* Public Student Survey Form via QR Code (Không yêu cầu đăng nhập) */}
      <Route path="/survey/:tripId/:waypointId" element={<PublicSurveyPage />} />

      {/* Catch-all redirect */}
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
    </Suspense>
    </RouteErrorBoundary>
    </>
  );
}

export default App;
