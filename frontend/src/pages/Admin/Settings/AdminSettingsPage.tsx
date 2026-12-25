import { useState, useEffect } from 'react';
import {
  User,
  Shield,
  Key,
  Lock,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Save,
  Link2,
  Unlink,
  RefreshCw,
  FolderOpen,
  Folder,
  ChevronRight,
  X,
  Search
} from 'lucide-react';
import { useAppStore } from '../../../store/useAppStore';
import { authApi, googleFormsApi } from '../../../services/api';

export function AdminSettingsPage() {
  const { user, setAuth } = useAppStore();
  const isAdmin = Boolean(user?.is_admin || user?.role === 'admin');

  // --- Thông tin cá nhân State ---
  const [fullName, setFullName] = useState(user?.full_name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [isUpdatingProfile, setIsUpdatingProfile] = useState(false);
  const [profileMessage, setProfileMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // --- Đổi mật khẩu State ---
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPass, setShowCurrentPass] = useState(false);
  const [showNewPass, setShowNewPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [isChangingPass, setIsChangingPass] = useState(false);
  const [passMessage, setPassMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // --- Kết nối Google OAuth State ---
  const [googleStatus, setGoogleStatus] = useState<{
    configured: boolean;
    connected: boolean;
    google_email?: string | null;
    connected_at?: string | null;
    export_folder_id?: string;
    export_folder_name?: string;
  }>({ configured: false, connected: false, google_email: null, connected_at: null, export_folder_id: '', export_folder_name: '' });
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleMessage, setGoogleMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // --- Cấu hình Folder Drive xuất Google Sheets ---
  const [folderInput, setFolderInput] = useState('');
  const [savingFolder, setSavingFolder] = useState(false);
  const [showDrivePicker, setShowDrivePicker] = useState(false);
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveFolders, setDriveFolders] = useState<Array<{ id: string; name: string }>>([]);
  const [drivePath, setDrivePath] = useState<Array<{ id: string; name: string }>>([{ id: 'root', name: 'My Drive' }]);
  const [driveSearch, setDriveSearch] = useState('');

  const loadGoogleStatus = async () => {
    try {
      setGoogleLoading(true);
      const res = await googleFormsApi.getStatus();
      setGoogleStatus({
        configured: !!res.configured,
        connected: !!res.connected,
        google_email: res.google_email || null,
        connected_at: res.connected_at || null,
        export_folder_id: res.export_folder_id || '',
        export_folder_name: res.export_folder_name || '',
      });
      setFolderInput(res.export_folder_id || '');
    } catch (err) {
      console.error('Failed to load Google OAuth status:', err);
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleSaveExportFolder = async (customId?: string, customName?: string) => {
    const targetId = customId !== undefined ? customId : folderInput;
    setSavingFolder(true);
    setGoogleMessage(null);
    try {
      const res = await googleFormsApi.setExportFolder(targetId, customName || '');
      setGoogleStatus((prev) => ({
        ...prev,
        export_folder_id: res.export_folder_id,
        export_folder_name: res.export_folder_name,
      }));
      setFolderInput(res.export_folder_id || '');
      setGoogleMessage({
        type: 'success',
        text: res.export_folder_id
          ? `Đã lưu thư mục Google Drive: "${res.export_folder_name || res.export_folder_id}".`
          : 'Đã đặt lại về thư mục mặc định "IRS Admissions" trên Google Drive.',
      });
    } catch (err: any) {
      setGoogleMessage({
        type: 'error',
        text: err.response?.data?.detail || 'Không thể lưu thư mục Google Drive.',
      });
    } finally {
      setSavingFolder(false);
    }
  };

  const loadDriveFolders = async (folderId: string = 'root', search: string = '') => {
    setDriveLoading(true);
    try {
      const res = await googleFormsApi.listForms(search, folderId);
      const folders = (res.forms || [])
        .filter((f) => f.is_folder)
        .map((f) => ({ id: f.id || f.form_id, name: f.name }));
      setDriveFolders(folders);
    } catch (err: any) {
      setGoogleMessage({
        type: 'error',
        text: err.response?.data?.detail || 'Không thể tải danh sách thư mục Google Drive.',
      });
    } finally {
      setDriveLoading(false);
    }
  };

  const openDrivePicker = () => {
    setShowDrivePicker(true);
    setDrivePath([{ id: 'root', name: 'My Drive' }]);
    setDriveSearch('');
    loadDriveFolders('root', '');
  };

  useEffect(() => {
    loadGoogleStatus();
    const allowedOrigins = new Set<string>([window.location.origin]);
    const apiEnv = import.meta.env.VITE_API_URL;
    if (apiEnv && /^https?:\/\//i.test(apiEnv)) {
      try {
        allowedOrigins.add(new URL(apiEnv).origin);
      } catch {
        // ignore invalid env URL
      }
    }
    if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
      allowedOrigins.add(`${window.location.protocol}//${window.location.hostname}:8000`);
    }
    const onMessage = (event: MessageEvent) => {
      if (!allowedOrigins.has(event.origin)) return;
      if (event.data?.type === 'IRS_GOOGLE_OAUTH_RESULT') {
        if (event.data.success) {
          setGoogleMessage({
            type: 'success',
            text: `Đã kết nối thành công với tài khoản ${event.data.google_email || 'Google'}!`,
          });
          loadGoogleStatus();
        } else if (event.data.message) {
          setGoogleMessage({ type: 'error', text: event.data.message });
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const handleConnectGoogle = async () => {
    setGoogleMessage(null);
    try {
      const res = await googleFormsApi.getAuthorizeUrl();
      if (!res?.auth_url) return;
      const w = 520;
      const h = 640;
      const left = window.screenX + (window.outerWidth - w) / 2;
      const top = window.screenY + (window.outerHeight - h) / 2;
      window.open(
        res.auth_url,
        'IRSGoogleOAuth',
        `width=${w},height=${h},left=${left},top=${top},resizable=yes,scrollbars=yes`
      );
    } catch (err: any) {
      setGoogleMessage({
        type: 'error',
        text: err?.response?.data?.detail || 'Không thể mở trang đăng nhập Google.',
      });
    }
  };

  const handleDisconnectGoogle = async () => {
    const ok = window.confirm('Bạn có chắc muốn ngắt kết nối tài khoản Google khỏi hệ thống IRS?');
    if (!ok) return;
    setGoogleMessage(null);
    try {
      setGoogleLoading(true);
      await googleFormsApi.disconnect();
      setGoogleStatus((prev) => ({ ...prev, connected: false, google_email: null, connected_at: null }));
      setGoogleMessage({ type: 'success', text: 'Đã ngắt kết nối tài khoản Google.' });
    } catch (err: any) {
      setGoogleMessage({
        type: 'error',
        text: err?.response?.data?.detail || 'Không thể ngắt kết nối tài khoản Google.',
      });
    } finally {
      setGoogleLoading(false);
    }
  };

  // Đồng bộ thông tin cá nhân khi user store thay đổi
  useEffect(() => {
    if (user) {
      setFullName(user.full_name || '');
      setEmail(user.email || '');
      setPhone(user.phone || '');
    }
  }, [user]);

  // Đánh giá độ mạnh mật khẩu
  const getPasswordStrength = (pass: string) => {
    if (!pass) return { score: 0, label: 'Chưa nhập', color: 'bg-slate-200' };
    let score = 0;
    if (pass.length >= 6) score += 1;
    if (pass.length >= 8) score += 1;
    if (/[A-Z]/.test(pass) && /[a-z]/.test(pass)) score += 1;
    if (/[0-9]/.test(pass)) score += 1;
    if (/[^A-Za-z0-9]/.test(pass)) score += 1;

    if (score <= 2) return { score: 1, label: 'Yếu', color: 'bg-red-500' };
    if (score <= 3) return { score: 2, label: 'Trung bình', color: 'bg-amber-500' };
    return { score: 3, label: 'Mạnh', color: 'bg-emerald-500' };
  };

  const passStrength = getPasswordStrength(newPassword);

  // Cập nhật thông tin cá nhân
  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsUpdatingProfile(true);
    setProfileMessage(null);

    try {
      const updated = await authApi.updateProfile({
        full_name: fullName.trim(),
        email: email.trim(),
        phone: phone.trim(),
      });

      const token = localStorage.getItem('token') || '';
      setAuth(updated, token);
      // Không dùng setAuthStoreUser vì nó ghi đè localStorage['user'] chỉ với 3 trường làm mất id/username/is_admin

      setProfileMessage({
        type: 'success',
        text: 'Cập nhật thông tin hồ sơ cá nhân thành công!',
      });
    } catch (err: any) {
      setProfileMessage({
        type: 'error',
        text: err.response?.data?.detail || 'Không thể cập nhật thông tin cá nhân.',
      });
    } finally {
      setIsUpdatingProfile(false);
    }
  };

  // Đổi mật khẩu
  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassMessage(null);

    if (!currentPassword) {
      setPassMessage({ type: 'error', text: 'Vui lòng nhập mật khẩu hiện tại.' });
      return;
    }
    if (newPassword.length < 6) {
      setPassMessage({ type: 'error', text: 'Mật khẩu mới phải có tối thiểu 6 ký tự.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPassMessage({ type: 'error', text: 'Mật khẩu xác nhận không khớp với mật khẩu mới.' });
      return;
    }
    if (currentPassword === newPassword) {
      setPassMessage({ type: 'error', text: 'Mật khẩu mới không được trùng với mật khẩu hiện tại.' });
      return;
    }

    setIsChangingPass(true);
    try {
      const res = await authApi.changePassword(currentPassword, newPassword);
      setPassMessage({
        type: 'success',
        text: res.message || 'Cập nhật mật khẩu thành công!',
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      setPassMessage({
        type: 'error',
        text: err.response?.data?.detail || 'Cập nhật mật khẩu thất bại. Vui lòng kiểm tra lại.',
      });
    } finally {
      setIsChangingPass(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-fade-in-up pb-12">
      {/* Header */}
      <div className="bg-white px-3 py-2.5 sm:px-5 sm:py-4 rounded-lg border border-slate-200/80 shadow-xs">
        <h1 className="text-[15px] sm:text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2.5">
          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-[#0f3b7d] text-white flex items-center justify-center shadow-xs shrink-0">
            <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <span>Hồ Sơ Cá Nhân &amp; Bảo Mật</span>
        </h1>
        <p className="hidden sm:block text-xs text-slate-500 mt-1">
          Quản lý thông tin tài khoản công tác và cập nhật mật khẩu đăng nhập hệ thống IRS.
        </p>
      </div>

      {/* Main Grid: Thông tin cá nhân & Đổi mật khẩu */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Khối trái: Thông tin cá nhân */}
        <div className="lg:col-span-6 space-y-6">
          <div className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-xs space-y-5">
            <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
              <div className="w-10 h-10 rounded-lg bg-blue-50 flex items-center justify-center text-blue-600 shrink-0">
                <User className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Thông Tin Cá Nhân
                </h3>
                <p className="text-xs text-slate-500">
                  Họ tên, email và số điện thoại công tác thực địa
                </p>
              </div>
            </div>

            {profileMessage && (
              <div
                className={`p-3.5 rounded-2xl text-xs font-semibold flex items-center gap-2.5 ${
                  profileMessage.type === 'success'
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'bg-red-50 text-red-800 border border-red-200'
                }`}
              >
                {profileMessage.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                )}
                <span>{profileMessage.text}</span>
              </div>
            )}

            <form onSubmit={handleUpdateProfile} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">
                  Tên đăng nhập (Username)
                </label>
                <input
                  type="text"
                  value={user?.username || ''}
                  disabled
                  className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-100 text-slate-500 border border-slate-200 font-medium cursor-not-allowed"
                />
                <span className="text-[10.5px] text-slate-400">
                  Tên đăng nhập dùng để định danh tài khoản và không thể thay đổi
                </span>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">
                  Họ và tên
                </label>
                <input
                  type="text"
                  required
                  placeholder="Nhập họ và tên của bạn"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-white border border-slate-200 focus:focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-medium"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    Email liên hệ
                  </label>
                  <input
                    type="email"
                    placeholder="email@domain.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-300 text-slate-900 focus:bg-white focus:border-[#0f3b7d] focus:ring-2 focus:ring-blue-500/20 outline-none transition font-medium"
                  />
                  <p className="text-[10.5px] text-slate-400">
                    Email dùng để nhận thông báo &amp; khôi phục mật khẩu
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    Số điện thoại
                  </label>
                  <input
                    type="tel"
                    placeholder="Số điện thoại"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-white border border-slate-200 focus:focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-medium"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">
                  Vai trò trong hệ thống
                </label>
                <div>
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black bg-blue-50 text-blue-700 border border-blue-200/60 uppercase tracking-wide">
                    <Shield className="w-3.5 h-3.5" />
                    {user?.role === 'admin' ? 'Quản trị viên (Admin)' : 'Cộng tác viên (CTV)'}
                  </span>
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isUpdatingProfile}
                  className="flex items-center justify-center gap-2 w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-md shadow-blue-500/20 transition-all disabled:opacity-50"
                >
                  {isUpdatingProfile ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>Đang lưu...</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>Lưu Thay Đổi</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>

        {/* Khối phải: Đổi mật khẩu */}
        <div className="lg:col-span-6 space-y-6">
          <div className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-xs space-y-5">
            <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
              <div className="w-10 h-10 rounded-lg bg-amber-50 flex items-center justify-center text-amber-600 shrink-0">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Đổi Mật Khẩu
                </h3>
                <p className="text-xs text-slate-500">
                  Thay đổi mật khẩu đăng nhập an toàn cho tài khoản của bạn
                </p>
              </div>
            </div>

            {passMessage && (
              <div
                className={`p-3.5 rounded-2xl text-xs font-semibold flex items-center gap-2.5 ${
                  passMessage.type === 'success'
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'bg-red-50 text-red-800 border border-red-200'
                }`}
              >
                {passMessage.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                )}
                <span>{passMessage.text}</span>
              </div>
            )}

            <form onSubmit={handleChangePassword} className="space-y-4">
              {/* Mật khẩu hiện tại */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">
                  Mật khẩu hiện tại
                </label>
                <div className="relative">
                  <input
                    type={showCurrentPass ? 'text' : 'password'}
                    required
                    placeholder="Nhập mật khẩu hiện tại"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full pl-3.5 pr-10 py-2.5 text-xs rounded-xl bg-white border border-slate-200 focus:focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-medium"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPass(!showCurrentPass)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    {showCurrentPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Mật khẩu mới */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">
                  Mật khẩu mới
                </label>
                <div className="relative">
                  <input
                    type={showNewPass ? 'text' : 'password'}
                    required
                    placeholder="Tối thiểu 6 ký tự"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full pl-3.5 pr-10 py-2.5 text-xs rounded-xl bg-white border border-slate-200 focus:focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-medium"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPass(!showNewPass)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    {showNewPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {/* Thanh đo độ mạnh mật khẩu */}
                {newPassword && (
                  <div className="pt-1.5 space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">Độ mạnh mật khẩu:</span>
                      <span className="font-bold text-slate-700">{passStrength.label}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 h-1.5">
                      <div className={`rounded-full ${passStrength.score >= 1 ? passStrength.color : 'bg-slate-200'}`} />
                      <div className={`rounded-full ${passStrength.score >= 2 ? passStrength.color : 'bg-slate-200'}`} />
                      <div className={`rounded-full ${passStrength.score >= 3 ? passStrength.color : 'bg-slate-200'}`} />
                    </div>
                  </div>
                )}
              </div>

              {/* Xác nhận mật khẩu mới */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">
                  Xác nhận mật khẩu mới
                </label>
                <div className="relative">
                  <input
                    type={showConfirmPass ? 'text' : 'password'}
                    required
                    placeholder="Nhập lại mật khẩu mới"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full pl-3.5 pr-10 py-2.5 text-xs rounded-xl bg-white border border-slate-200 focus:focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-medium"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPass(!showConfirmPass)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    {showConfirmPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Nút submit: Cập nhật */}
              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isChangingPass}
                  className="flex items-center justify-center gap-2 w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-md shadow-emerald-500/20 transition-all disabled:opacity-50"
                >
                  {isChangingPass ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>Đang cập nhật...</span>
                    </>
                  ) : (
                    <>
                      <Key className="w-4 h-4" />
                      <span>Cập nhật</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* Khối Kết Nối Tài Khoản Google (Chỉ Admin) */}
      {isAdmin && (
      <div className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-50 flex items-center justify-center text-indigo-600 shrink-0">
              <Link2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Kết Nối Tài Khoản Google (Google Forms & Drive)
              </h3>
              <p className="text-xs text-slate-500">
                Liên kết 1 lần để chọn trực tiếp Google Form từ Google Drive và tự động đồng bộ phiếu khảo sát về chiến dịch IRS.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {googleLoading ? (
              <span className="text-xs text-slate-400 font-semibold flex items-center gap-1.5">
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                Đang kiểm tra...
              </span>
            ) : googleStatus.connected ? (
              <button
                type="button"
                onClick={handleDisconnectGoogle}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-bold transition cursor-pointer"
              >
                <Unlink className="w-3.5 h-3.5" />
                <span>Ngắt kết nối</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleConnectGoogle}
                disabled={!googleStatus.configured}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0f3b7d] hover:bg-[#0c2f64] disabled:opacity-50 text-white text-xs font-bold shadow-md shadow-blue-900/15 transition cursor-pointer"
              >
                <Link2 className="w-4 h-4" />
                <span>Kết nối tài khoản Google</span>
              </button>
            )}
          </div>
        </div>

        {googleMessage && (
          <div
            className={`p-3.5 rounded-2xl text-xs font-semibold flex items-center gap-2.5 ${
              googleMessage.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-red-50 text-red-800 border border-red-200'
            }`}
          >
            {googleMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
            )}
            <span>{googleMessage.text}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 rounded-2xl border border-slate-200/80 p-4 text-xs">
          <div className="flex items-center gap-2.5">
            <span
              className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                googleStatus.connected ? 'bg-emerald-500' : 'bg-slate-300'
              }`}
            />
            {googleStatus.connected ? (
              <span className="text-slate-700">
                Trạng thái: <strong className="text-emerald-700">Đã kết nối</strong> với tài khoản{' '}
                <strong className="text-slate-900">{googleStatus.google_email || 'Google'}</strong>.
              </span>
            ) : (
              <span className="text-slate-600">
                {googleStatus.configured
                  ? 'Chưa kết nối tài khoản Google. Hãy bấm nút Kết nối để sử dụng Google Form trong các chiến dịch.'
                  : 'Máy chủ chưa cấu hình GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET.'}
              </span>
            )}
          </div>

          {googleStatus.connected && (
            <span className="text-[11px] text-slate-500 font-medium">
              Quyền: Google Drive, Forms &amp; Sheets
            </span>
          )}
        </div>

        {/* Cấu hình thư mục Google Drive lưu file Google Sheets */}
        {googleStatus.connected && (
          <div className="bg-slate-50/70 rounded-2xl border border-slate-200/80 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div className="flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-[#0f3b7d]" />
                <span className="text-xs font-bold text-slate-800">
                  Thư mục Google Drive lưu file xuất (Google Sheets)
                </span>
              </div>
              {googleStatus.export_folder_id ? (
                <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                  Đang dùng: {googleStatus.export_folder_name || googleStatus.export_folder_id}
                </span>
              ) : (
                <span className="text-[11px] font-medium text-slate-500">
                  Mặc định: Thư mục &quot;IRS Admissions&quot;
                </span>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={folderInput}
                onChange={(e) => setFolderInput(e.target.value)}
                placeholder="Dán Folder ID hoặc link thư mục Google Drive (https://drive.google.com/drive/folders/...)"
                className="flex-1 bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d]"
              />
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={openDrivePicker}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold transition cursor-pointer"
                >
                  <Folder className="w-3.5 h-3.5 text-amber-500" />
                  <span>Chọn từ Drive</span>
                </button>
                <button
                  type="button"
                  disabled={savingFolder}
                  onClick={() => handleSaveExportFolder()}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0f3b7d] hover:bg-[#0c2f64] disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingFolder ? 'Đang lưu...' : 'Lưu thư mục'}</span>
                </button>
                {googleStatus.export_folder_id && (
                  <button
                    type="button"
                    disabled={savingFolder}
                    onClick={() => handleSaveExportFolder('', '')}
                    className="px-2.5 py-2 rounded-xl text-xs font-semibold text-slate-500 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                    title="Đặt lại về mặc định"
                  >
                    Mặc định
                  </button>
                )}
              </div>
            </div>
            <p className="text-[11px] text-slate-500">
              Khi bấm &quot;Mở Google Sheets&quot; ở Khảo sát hoặc Báo cáo, hệ thống sẽ tự tạo thư mục con theo{' '}
              <strong>&lt;Tên chiến dịch&gt; - &lt;Ngày&gt;</strong> bên trong thư mục bạn chọn ở trên.
            </p>
          </div>
        )}
      </div>
      )}

      {/* Modal chọn thư mục Google Drive */}
      {showDrivePicker && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[80vh]">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
              <div className="flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-[#0f3b7d]" />
                <h4 className="text-sm font-bold text-slate-900">Chọn Thư Mục Google Drive</h4>
              </div>
              <button
                type="button"
                onClick={() => setShowDrivePicker(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-3 border-b border-slate-100 space-y-2.5">
              <div className="flex items-center gap-1 flex-wrap text-xs">
                {drivePath.map((node, idx) => (
                  <div key={node.id} className="flex items-center gap-1">
                    {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-400" />}
                    <button
                      type="button"
                      onClick={() => {
                        const nextPath = drivePath.slice(0, idx + 1);
                        setDrivePath(nextPath);
                        loadDriveFolders(node.id, driveSearch);
                      }}
                      className={`px-2 py-0.5 rounded-md font-semibold transition cursor-pointer ${
                        idx === drivePath.length - 1
                          ? 'bg-blue-50 text-[#0f3b7d]'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {node.name}
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={driveSearch}
                    onChange={(e) => setDriveSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        loadDriveFolders(drivePath[drivePath.length - 1].id, driveSearch);
                      }
                    }}
                    placeholder="Tìm theo tên thư mục..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-[#0f3b7d]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => loadDriveFolders(drivePath[drivePath.length - 1].id, driveSearch)}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Tìm
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-1 min-h-[220px]">
              {driveLoading ? (
                <div className="flex items-center justify-center py-12 text-xs text-slate-400 gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Đang tải thư mục...</span>
                </div>
              ) : driveFolders.length === 0 ? (
                <div className="text-center py-12 text-xs text-slate-400">
                  Không có thư mục con nào trong thư mục này.
                </div>
              ) : (
                driveFolders.map((f) => (
                  <div
                    key={f.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl hover:bg-slate-50 border border-transparent hover:border-slate-200/80 transition"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setDrivePath((prev) => [...prev, f]);
                        loadDriveFolders(f.id, '');
                      }}
                      className="flex items-center gap-2.5 text-left flex-1 min-w-0 cursor-pointer"
                    >
                      <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                      <span className="text-xs font-semibold text-slate-800 truncate">{f.name}</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setShowDrivePicker(false);
                        await handleSaveExportFolder(f.id, f.name);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#0f3b7d] hover:bg-[#0c2f64] text-white text-[11px] font-bold shrink-0 cursor-pointer"
                    >
                      Chọn
                    </button>
                  </div>
                ))
              )}
            </div>

            {drivePath.length > 1 && (
              <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/60 flex items-center justify-between">
                <span className="text-[11px] text-slate-500 truncate">
                  Thư mục đang mở: <strong>{drivePath[drivePath.length - 1].name}</strong>
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    const current = drivePath[drivePath.length - 1];
                    setShowDrivePicker(false);
                    await handleSaveExportFolder(current.id, current.name);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shrink-0 cursor-pointer"
                >
                  Chọn thư mục hiện tại
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
export default AdminSettingsPage;
