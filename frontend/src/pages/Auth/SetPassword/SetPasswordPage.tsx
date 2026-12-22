import React, { useState, useEffect } from 'react';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import { Lock, CheckCircle2, AlertCircle, Eye, EyeOff, ArrowRight } from 'lucide-react';
import { authApi } from '../../../services/api';

export function SetPasswordPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token') || '';

  const [checking, setChecking] = useState(true);
  const [tokenInfo, setTokenInfo] = useState<{ username?: string; email?: string; full_name?: string } | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const getPasswordStrength = (pw: string) => {
    if (!pw) return null;
    const hasLower = /[a-z]/.test(pw);
    const hasUpper = /[A-Z]/.test(pw);
    const hasDigit = /\d/.test(pw);
    const hasSpecial = /[^A-Za-z0-9]/.test(pw);
    const kinds = [hasLower, hasUpper, hasDigit, hasSpecial].filter(Boolean).length;
    if (pw.length < 8 || kinds <= 1) {
      return { level: 1, label: 'Yếu', textClass: 'text-red-600', barClass: 'bg-red-500' };
    }
    if (pw.length >= 8 && kinds >= 3) {
      return { level: 3, label: 'Mạnh', textClass: 'text-emerald-600', barClass: 'bg-emerald-500' };
    }
    return { level: 2, label: 'Trung bình', textClass: 'text-amber-600', barClass: 'bg-amber-500' };
  };
  const strength = getPasswordStrength(newPassword);

  useEffect(() => {
    const check = async () => {
      if (!token) {
        setTokenError('Thiếu mã xác thực đặt mật khẩu.');
        setChecking(false);
        return;
      }
      try {
        setChecking(true);
        const res = await authApi.verifySetupToken(token);
        setTokenInfo(res);
      } catch (err: any) {
        setTokenError(err?.response?.data?.detail || 'Liên kết đặt mật khẩu không hợp lệ hoặc đã hết hạn.');
      } finally {
        setChecking(false);
      }
    };
    check();
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    if (newPassword.length < 6) {
      setSubmitError('Mật khẩu mới phải có tối thiểu 6 ký tự.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setSubmitError('Mật khẩu xác nhận không khớp.');
      return;
    }
    try {
      setSubmitting(true);
      await authApi.setPasswordByToken(token, newPassword);
      setDone(true);
    } catch (err: any) {
      setSubmitError(err?.response?.data?.detail || 'Không thể đặt mật khẩu. Vui lòng thử lại.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-xl shadow-lg border border-slate-200 overflow-hidden">
        <div className="bg-[#0f3b7d] px-6 py-5 text-white">
          <h1 className="text-lg font-bold">Thiết lập mật khẩu tài khoản</h1>
          <p className="text-xs text-blue-100 mt-1">Hệ thống Quản lý &amp; Định tuyến Tuyển sinh IRS</p>
        </div>

        <div className="p-6">
          {checking ? (
            <div className="py-10 text-center space-y-3">
              <div className="w-8 h-8 border-3 border-blue-600/30 border-t-[#0f3b7d] rounded-full animate-spin mx-auto" />
              <p className="text-xs text-slate-500 font-medium">Đang kiểm tra liên kết...</p>
            </div>
          ) : tokenError ? (
            <div className="space-y-4">
              <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-red-700 text-xs flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{tokenError}</span>
              </div>
              <Link
                to="/login"
                className="w-full py-2.5 px-4 bg-[#0f3b7d] hover:bg-[#0c2f64] text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition"
              >
                <span>Về trang đăng nhập</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          ) : done ? (
            <div className="space-y-4 text-center py-2">
              <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">Đặt mật khẩu thành công!</h2>
                <p className="text-xs text-slate-500 mt-1">
                  Tài khoản <strong>{tokenInfo?.username}</strong> đã sẵn sàng để đăng nhập.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/login')}
                className="w-full py-2.5 px-4 bg-[#0f3b7d] hover:bg-[#0c2f64] text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <span>Đăng nhập ngay</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1">
                <div>
                  <span className="text-slate-500">Họ tên: </span>
                  <strong className="text-slate-800">{tokenInfo?.full_name || 'Chưa cập nhật'}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Tên đăng nhập: </span>
                  <strong className="text-[#0f3b7d]">{tokenInfo?.username}</strong>
                </div>
                {tokenInfo?.email && (
                  <div>
                    <span className="text-slate-500">Email: </span>
                    <span className="text-slate-700">{tokenInfo.email}</span>
                  </div>
                )}
              </div>

              {submitError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{submitError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Mật khẩu mới *</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Tối thiểu 6 ký tự"
                    minLength={6}
                    required
                    className="w-full pl-9 pr-10 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0f3b7d]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {strength && (
                  <div className="mt-1.5 space-y-1">
                    <div className="grid grid-cols-3 gap-1.5">
                      <div className={`h-1.5 rounded-full ${strength.level >= 1 ? strength.barClass : 'bg-slate-200'}`} />
                      <div className={`h-1.5 rounded-full ${strength.level >= 2 ? strength.barClass : 'bg-slate-200'}`} />
                      <div className={`h-1.5 rounded-full ${strength.level >= 3 ? strength.barClass : 'bg-slate-200'}`} />
                    </div>
                    <p className={`text-[11px] font-semibold ${strength.textClass}`}>
                      Độ mạnh: {strength.label}
                    </p>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Xác nhận mật khẩu *</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Nhập lại mật khẩu mới"
                    minLength={6}
                    required
                    className="w-full pl-9 pr-10 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0f3b7d]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {confirmPassword && (
                  <p className={`text-[11px] font-medium mt-1 ${newPassword === confirmPassword ? 'text-emerald-600' : 'text-red-500'}`}>
                    {newPassword === confirmPassword ? '✓ Mật khẩu khớp' : 'Mật khẩu xác nhận chưa khớp'}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 bg-[#0f3b7d] hover:bg-[#0c2f64] text-white rounded-lg text-xs font-bold transition cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Đang lưu...' : 'Xác nhận đặt mật khẩu'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export default SetPasswordPage;
