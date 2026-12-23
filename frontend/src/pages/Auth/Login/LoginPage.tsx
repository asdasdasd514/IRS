import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Lock, User, LogIn, AlertCircle } from 'lucide-react';
import { useAppStore } from '../../../store/useAppStore';
import { authApi } from '../../../services/api';
import { BrandLogo } from '../../../components/BrandLogo/BrandLogo';
import { CompassPreloader } from '../../../components/common/CompassPreloader';

export function LoginPage() {
  const navigate = useNavigate();
  const setAuth = useAppStore((state) => state.setAuth);
  const startSplitTransition = useAppStore((state) => state.startSplitTransition);
  const isPreloadCompleted = useAppStore((state) => state.isPreloadCompleted);
  const setPreloadCompleted = useAppStore((state) => state.setPreloadCompleted);
  const splitUsername = useAppStore((state) => state.splitUsername);

  const [usernameOrEmail, setUsernameOrEmail] = useState(() => splitUsername || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [isLoaded, setIsLoaded] = useState(() => isPreloadCompleted);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      // 1. Gửi yêu cầu đăng nhập bằng Username HOẶC Email
      const loginRes = await authApi.login(usernameOrEmail.trim(), password);
      const token = loginRes.access_token;

      // Lưu token vào localStorage
      localStorage.setItem('token', token);

      // 2. Lấy thông tin user đầy đủ (Role, Permissions)
      const user = loginRes.user || (await authApi.getMe());

      // 3. Kích hoạt hiệu ứng cắt đôi màn hình (1 bên lên, 1 bên xuống)
      startSplitTransition(usernameOrEmail.trim(), 'open');

      // 4. Cập nhật phiên đăng nhập và chuyển hướng:
      // Trang đích sẽ hiển thị ngay lập tức phía sau 2 nửa màn hình đang tách ra!
      setAuth(user, token);

      const isAdmin = user.is_admin || user.role === 'admin';
      navigate(isAdmin ? '/admin/map' : '/', { replace: true });
    } catch (err: any) {
      console.error('Login error:', err);
      const msg =
        err.response?.data?.detail ||
        'Tài khoản hoặc mật khẩu không chính xác. Vui lòng thử lại.';
      setError(msg);
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#0a2550] via-[#0f3b7d] to-[#134e9c] flex items-center justify-center p-4 relative overflow-hidden">
      {/* Hiệu ứng Preloader La Bàn chỉ chạy lần đầu khi nạp hệ thống, không chạy lại khi đăng xuất */}
      {!isPreloadCompleted && (
        <CompassPreloader
          onFinished={() => {
            setIsLoaded(true);
            setPreloadCompleted(true);
          }}
        />
      )}

      {/* Lưới tọa độ bản đồ mờ tinh tế ở nền */}
      <div
        className="absolute inset-0 pointer-events-none opacity-[0.07]"
        style={{
          backgroundImage:
            'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.85) 1px, transparent 0)',
          backgroundSize: '28px 28px',
        }}
      />

      {/* Các quầng sáng xanh biển chuyển động nhẹ */}
      <div className="absolute -top-36 -left-36 w-[440px] h-[440px] rounded-full bg-sky-400/25 blur-3xl pointer-events-none animate-drift-glow" />
      <div className="absolute -bottom-36 -right-36 w-[460px] h-[460px] rounded-full bg-blue-300/20 blur-3xl pointer-events-none animate-drift-glow-reverse" />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[560px] h-[560px] rounded-full bg-sky-500/10 blur-3xl pointer-events-none animate-pulse-soft" />

      {/* Hộp đăng nhập: Khi đã nạp trước đó sẽ đứng tĩnh 100% không chạy lại transition để chống nhấp sáng */}
      <div
        className={`w-full max-w-[350px] sm:max-w-[400px] bg-white/95 backdrop-blur-md rounded-2xl shadow-2xl shadow-[#061836]/40 border border-white/25 p-5 sm:p-7 relative z-10 ${
          isPreloadCompleted
            ? 'blur-0 opacity-100 pointer-events-auto animate-fade-in-up'
            : isLoaded
            ? 'blur-0 opacity-100 pointer-events-auto transition-all duration-700 ease-out'
            : 'blur-md opacity-35 pointer-events-none select-none transition-all duration-700 ease-out'
        }`}
      >
        {/* Brand Header with Floating Logo */}
        <div className="flex flex-col items-center justify-center text-center mb-4 sm:mb-5">
          <div className="animate-float-slow">
            <BrandLogo
              size="lg"
              layout="vertical"
              textColor="text-slate-900"
              subtextColor="text-slate-500"
              className="mb-0.5"
            />
          </div>
        </div>

        {/* Error Alert */}
        {error && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200/80 rounded-xl flex items-start gap-2.5 text-red-700 text-xs sm:text-sm animate-slide-up">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5 sm:space-y-4">
          {/* Username or Email Input */}
          <div>
            <label
              htmlFor="usernameOrEmail"
              className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5"
            >
              Tài khoản hoặc Email
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                <User className="w-4 h-4" />
              </div>
              <input
                id="usernameOrEmail"
                type="text"
                autoComplete="username"
                value={usernameOrEmail}
                onChange={(e) => setUsernameOrEmail(e.target.value)}
                placeholder="admin hoặc email@domain.com"
                className="w-full pl-10 pr-4 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-800 font-medium focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none transition"
                required
              />
            </div>
          </div>

          {/* Password Input */}
          <div>
            <label
              htmlFor="password"
              className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5"
            >
              Mật khẩu
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                <Lock className="w-4 h-4" />
              </div>
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full pl-10 pr-10 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl placeholder:text-slate-400 placeholder:tracking-widest placeholder:font-mono focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none transition tracking-widest font-mono"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-600"
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          {/* Submit Button with Ocean Blue Gradient, Shimmer Sweep and Click Bounce */}
          <button
            type="submit"
            disabled={loading}
            className="w-full mt-1 bg-gradient-to-r from-[#0f3b7d] via-[#1552ad] to-[#1d6ae5] hover:from-[#0c2f64] hover:via-[#124696] hover:to-[#1552ad] active:scale-[0.98] text-white font-bold text-sm py-2.5 px-4 rounded-xl transition-all duration-200 flex items-center justify-center gap-2 shadow-lg shadow-[#0f3b7d]/30 btn-shimmer disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {loading ? (
              <>
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                <span>Đang kiểm tra thông tin...</span>
              </>
            ) : (
              <>
                <LogIn className="w-4 h-4" />
                <span>Đăng nhập hệ thống</span>
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
