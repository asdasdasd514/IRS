import { Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { useEffect } from 'react';
import { HomePage } from './pages/Home/HomePage';
import { TripMapPage } from './pages/TripMap/TripMapPage';
import { CreateTripPage } from './pages/CreateTrip/CreateTripPage';
import { EditTripPage } from './pages/EditTrip/EditTripPage';
import { LoginPage } from './pages/Auth/Login/LoginPage';
import { RegisterPage } from './pages/Auth/Register/RegisterPage';
import { AdminDashboardPage } from './pages/Admin/Dashboard/AdminDashboardPage';
import { AdminMapPage } from './pages/Admin/Map/AdminMapPage';
import { AdminCampaignsPage } from './pages/Admin/Campaigns/AdminCampaignsPage';
import { AdminLocationsPage } from './pages/Admin/Locations/AdminLocationsPage';
import { AdminSchoolDetailPage } from './pages/Admin/Locations/AdminSchoolDetailPage';
import { AdminMembersPage } from './pages/Admin/Members/AdminMembersPage';
import { AdminLogsPage } from './pages/Admin/Logs/AdminLogsPage';
import { ReportPage } from './pages/Report/ReportPage';
import { ReportsListPage } from './pages/ReportsList/ReportsListPage';
import { StaffCampaignsPage } from './pages/Staff/StaffCampaignsPage';
import { PublicSurveyPage } from './pages/PublicSurvey/PublicSurveyPage';
import { AdminSurveysPage } from './pages/Admin/Surveys/AdminSurveysPage';
import { AdminNotesPage } from './pages/Admin/Notes/AdminNotesPage';
import { AdminVisitsPage } from './pages/Admin/Visits/AdminVisitsPage';
import { AdminSettingsPage } from './pages/Admin/Settings/AdminSettingsPage';
import { TripQrPage } from './pages/TripQr/TripQrPage';
import { MainLayout } from './layouts/MainLayout';
import { useAppStore } from './store/useAppStore';
import { authApi } from './services/api';
import { SplitShutterTransition } from './components/common/SplitShutterTransition';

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
      <Route
        path="/register"
        element={
          <PublicAuthRoute>
            <RegisterPage />
          </PublicAuthRoute>
        }
      />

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
        <Route path="locations/:schoolId" element={<AdminSchoolDetailPage />} />
        <Route path="schools/:schoolId" element={<AdminSchoolDetailPage />} />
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
      <Route
        path="/schools/:schoolId"
        element={
          <ProtectedRoute>
            <AdminSchoolDetailPage />
          </ProtectedRoute>
        }
      />

      {/* Public Student Survey Form via QR Code (Không yêu cầu đăng nhập) */}
      <Route path="/survey/:tripId/:waypointId" element={<PublicSurveyPage />} />

      {/* Catch-all redirect */}
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
    </>
  );
}

export default App;
