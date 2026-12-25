import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Users,
  Plus,
  Search,
  ShieldCheck,
  UserCheck,
  Lock,
  Unlock,
  Mail,
  CheckCircle2,
  AlertCircle,
  UserPlus,
  X,
  Copy,
  Eye,
  KeyRound,
  Pencil
} from 'lucide-react';
import { authApi } from '../../../services/api';
import { User, UserRole } from '../../../types';
import { useAppStore } from '../../../store/useAppStore';
import { MobileAccordionList } from '../../../components/MobileAccordionList/MobileAccordionList';

export function AdminMembersPage() {
  const currentUser = useAppStore((state) => state.user);
  const [users, setUsers] = useState<User[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'admin' | 'staff'>('all');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [createdSetupLink, setCreatedSetupLink] = useState<string | null>(null);
  const [viewingUser, setViewingUser] = useState<User | null>(null);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [editFormData, setEditFormData] = useState({
    full_name: '',
    email: '',
    phone: '',
    role: 'staff' as UserRole,
  });
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [resettingUserId, setResettingUserId] = useState<string | null>(null);

  // New Member Form
  const [formData, setFormData] = useState({
    username: '',
    full_name: '',
    email: '',
    phone: '',
    position: 'Cán bộ / CTV',
    password: '',
    role: 'staff' as UserRole,
  });

  const loadUsers = async () => {
    try {
      setLoading(true);
      const data = await authApi.listUsers({ limit: 500 });
      setUsers(data);
    } catch (err) {
      console.error('Failed to load users:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadUsers();
  }, []);

  useEffect(() => {
    if (!successMsg) return;
    const timer = setTimeout(() => {
      setSuccessMsg(null);
      setCreatedSetupLink(null);
    }, 10000);
    return () => clearTimeout(timer);
  }, [successMsg]);

  const handleOpenCreateModal = () => {
    setModalError(null);
    setFormData({
      username: '',
      full_name: '',
      email: '',
      phone: '',
      position: 'Cán bộ / CTV',
      password: '',
      role: 'staff',
    });
    setIsModalOpen(true);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);

    const username = formData.username.trim();
    const email = formData.email.trim();
    const password = formData.password.trim();

    if (!username) {
      setModalError('Vui lòng nhập tên đăng nhập.');
      return;
    }
    if (username.length < 3) {
      setModalError('Tên đăng nhập phải có tối thiểu 3 ký tự.');
      return;
    }
    if (!email && !password) {
      setModalError('Vui lòng nhập Email (để gửi link đặt mật khẩu) hoặc nhập Mật khẩu trực tiếp.');
      return;
    }
    if (password && password.length < 6) {
      setModalError('Mật khẩu phải có tối thiểu 6 ký tự.');
      return;
    }

    try {
      setSubmitting(true);
      const created = await authApi.createUser({
        username,
        full_name: formData.full_name.trim() || undefined,
        email: email || undefined,
        phone: formData.phone.trim() || undefined,
        position: formData.position || undefined,
        password: password || undefined,
        role: formData.role,
      });

      setIsModalOpen(false);
      setFormData({
        username: '',
        full_name: '',
        email: '',
        phone: '',
        position: 'Cán bộ / CTV',
        password: '',
        role: 'staff',
      });
      setCreatedSetupLink(created.setup_link || null);
      setSuccessMsg(
        created.email_sent
          ? `Cấp tài khoản thành công! ${created.email_message || 'Đã gửi email link đặt mật khẩu & hướng dẫn.'}`
          : `Đã tạo tài khoản '${username}'. ${created.email_message || 'Hãy copy link đặt mật khẩu bên dưới để gửi cho nhân sự.'}`
      );
      loadUsers();
    } catch (err: any) {
      const detail = err.response?.data?.detail;
      let msg = 'Không thể tạo tài khoản.';
      if (typeof detail === 'string') {
        msg = detail;
      } else if (Array.isArray(detail)) {
        msg = detail
          .map((d: any) => {
            const f = d.loc ? d.loc[d.loc.length - 1] : '';
            if (f === 'password') return 'Mật khẩu phải có tối thiểu 6 ký tự.';
            if (f === 'username') return 'Tên đăng nhập phải có tối thiểu 3 ký tự.';
            return d.msg || 'Dữ liệu không hợp lệ.';
          })
          .join(' ');
      } else if (err.message) {
        msg = err.message;
      }
      setModalError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (targetUser: User) => {
    if (targetUser.id === currentUser?.id) {
      alert('Bạn không thể tự vô hiệu hóa tài khoản quản trị của chính mình.');
      return;
    }
    try {
      await authApi.updateUser(targetUser.id, {
        is_active: !targetUser.is_active,
      });
      loadUsers();
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Lỗi khi cập nhật trạng thái');
    }
  };

  const handleOpenEditModal = (u: User) => {
    setEditError(null);
    setEditingUser(u);
    setEditFormData({
      full_name: u.full_name || '',
      email: u.email || '',
      phone: u.phone || '',
      role: (u.role || 'staff') as UserRole,
    });
  };

  const handleUpdateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setEditError(null);
    try {
      setEditSubmitting(true);
      await authApi.updateUser(editingUser.id, {
        full_name: editFormData.full_name.trim() || undefined,
        email: editFormData.email.trim(),
        phone: editFormData.phone.trim(),
        role: editFormData.role,
      });
      setEditingUser(null);
      setSuccessMsg(`Đã cập nhật thông tin tài khoản '@${editingUser.username}'`);
      loadUsers();
    } catch (err: any) {
      setEditError(err.response?.data?.detail || 'Không thể cập nhật thông tin tài khoản.');
    } finally {
      setEditSubmitting(false);
    }
  };

  const handleSendResetPasswordLink = async (u: User) => {
    if (!u.email) {
      alert('Tài khoản này chưa có Email. Vui lòng bấm Sửa để thêm Email trước.');
      return;
    }
    if (!window.confirm(`Gửi email kèm link đặt lại mật khẩu cho '${u.username}' (${u.email})?`)) return;
    try {
      setResettingUserId(u.id);
      const res = await authApi.sendResetPasswordLink(u.id);
      setCreatedSetupLink(res.setup_link || null);
      setSuccessMsg(
        res.email_sent
          ? res.email_message
          : `Đã tạo link đặt lại mật khẩu cho '${u.username}'. ${res.email_message}`
      );
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Không thể gửi link đặt lại mật khẩu.');
    } finally {
      setResettingUserId(null);
    }
  };

  const filteredUsers = users.filter((u) => {
    const matchesRole =
      roleFilter === 'all' ||
      (roleFilter === 'admin' && (u.role === 'admin' || u.is_admin)) ||
      (roleFilter === 'staff' && u.role === 'staff' && !u.is_admin);

    const term = searchTerm.toLowerCase();
    const matchesSearch =
      u.username.toLowerCase().includes(term) ||
      (u.full_name && u.full_name.toLowerCase().includes(term)) ||
      (u.email && u.email.toLowerCase().includes(term));

    return matchesRole && matchesSearch;
  });

  return (
    <div className="space-y-3 sm:space-y-5">
      {/* Header */}
      <div className="bg-white px-3 py-2.5 sm:px-5 sm:py-4 rounded-lg border border-slate-200/80 shadow-xs flex items-center justify-between gap-2.5 sm:gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-[#0f3b7d] text-white flex items-center justify-center shadow-xs shrink-0">
            <Users className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-[15px] sm:text-xl font-bold text-slate-900 tracking-tight leading-snug">
              <span className="sm:hidden">Quản lý Thành viên</span>
              <span className="hidden sm:inline">Quản Lý Thành Viên & Phân Quyền</span>
            </h1>
            <p className="hidden sm:block text-xs text-slate-500 mt-0.5">
              Quản trị danh sách nhân sự, phân cấp quyền hạn (Admin / Staff) và trạng thái hoạt động.
            </p>
          </div>
        </div>

        <button
          onClick={handleOpenCreateModal}
          className="bg-[#0f3b7d] hover:bg-[#0c2f64] text-white font-semibold py-2 px-3 sm:px-4 rounded-lg transition duration-200 flex items-center justify-center gap-1.5 text-xs sm:text-sm shadow-xs active:scale-95 cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Thêm mới</span>
        </button>
      </div>

      {successMsg && (
        <div className="p-3.5 sm:p-4 bg-emerald-50 border border-emerald-200 rounded-[5px] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-emerald-800 text-xs sm:text-sm animate-slide-up">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-semibold">{successMsg}</div>
              {createdSetupLink && (
                <div className="text-[11px] font-mono bg-white/80 border border-emerald-200 rounded px-2 py-1 break-all text-slate-700">
                  {createdSetupLink}
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {createdSetupLink && (
              <button
                type="button"
                onClick={() => navigator.clipboard.writeText(createdSetupLink)}
                className="px-2.5 py-1.5 rounded bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100 text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy link
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSuccessMsg(null);
                setCreatedSetupLink(null);
              }}
              className="p-1 text-emerald-600 hover:text-emerald-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="bg-white rounded-[5px] border border-slate-200/80 p-4 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="relative flex-1 w-full">
          <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
            <Search className="w-4 h-4" />
          </div>
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Tìm kiếm theo username, họ tên, email..."
            className="w-full pl-10 pr-4 py-2 text-sm bg-slate-50 border border-slate-300 rounded-[5px] focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          {(['all', 'admin', 'staff'] as const).map((r) => (
            <button
              key={r}
              onClick={() => setRoleFilter(r)}
              className={`px-3.5 py-1.5 rounded-[5px] text-xs font-semibold capitalize transition ${
                roleFilter === r
                  ? 'bg-[#0f3b7d] text-white'
                  : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200/80'
              }`}
            >
              {r === 'all' ? 'Tất cả' : r === 'admin' ? 'Quản trị viên' : 'Cán bộ'}
            </button>
          ))}
        </div>
      </div>

      {/* Users Table / Grid */}
      <div className="bg-white rounded-[5px] border border-slate-200/80 shadow-xs overflow-hidden">
        {loading ? (
          <div className="text-center py-16">
            <div className="w-8 h-8 border-3 border-blue-600/30 border-t-blue-600 rounded-full animate-spin mx-auto mb-3" />
            <p className="text-sm text-slate-500 font-medium">Đang tải danh sách thành viên...</p>
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="text-center py-16">
            <Users className="w-12 h-12 text-slate-300 mx-auto mb-3" />
            <p className="text-base font-bold text-slate-700">Không tìm thấy thành viên phù hợp</p>
          </div>
        ) : (
          <>
          <MobileAccordionList
            items={filteredUsers}
            getKey={(u: User) => u.id}
            className="border-0 rounded-none"
            renderSummary={(u: User) => {
              const isAdmin = u.role === 'admin' || u.is_admin;
              return {
                title: u.full_name || u.username,
                subtitle: `@${u.username}${u.email ? ` • ${u.email}` : ''}`,
                badge: (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                      isAdmin
                        ? 'bg-amber-50 text-amber-800 border border-amber-200/60'
                        : 'bg-blue-50 text-[#0f3b7d] border border-blue-200/60'
                    }`}
                  >
                    {isAdmin ? 'Admin' : 'Cán bộ'}
                  </span>
                ),
              };
            }}
            renderDetails={(u: User) => {
              const isCurrent = u.id === currentUser?.id;
              return (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Trạng thái:</span>
                    <span className={`font-semibold ${u.is_active ? 'text-emerald-600' : 'text-red-500'}`}>
                      {u.is_active ? 'Hoạt động' : 'Đã khóa'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setViewingUser(u)}
                      className="px-2.5 py-1 bg-blue-50 text-[#0f3b7d] border border-blue-200 rounded text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Eye className="w-3 h-3" />
                      Xem
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenEditModal(u)}
                      className="px-2.5 py-1 bg-slate-100 text-slate-700 border border-slate-200 rounded text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      Sửa
                    </button>
                    <button
                      type="button"
                      disabled={resettingUserId === u.id}
                      onClick={() => handleSendResetPasswordLink(u)}
                      className="px-2.5 py-1 bg-amber-50 text-amber-800 border border-amber-200 rounded text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <KeyRound className="w-3 h-3" />
                      Đặt lại MK
                    </button>
                    {!isCurrent && (
                      <button
                        type="button"
                        onClick={() => handleToggleActive(u)}
                        className="px-2.5 py-1 bg-slate-100 text-slate-700 rounded text-[11px] font-bold cursor-pointer"
                      >
                        {u.is_active ? 'Khóa' : 'Mở khóa'}
                      </button>
                    )}
                  </div>
                </div>
              );
            }}
          />
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-600">
              <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200/80">
                <tr>
                  <th className="px-6 py-3.5">Họ tên & Tài khoản</th>
                  <th className="px-6 py-3.5">Địa chỉ Email</th>
                  <th className="px-6 py-3.5">Vai trò (RBAC)</th>
                  <th className="px-6 py-3.5">Trạng thái</th>
                  <th className="px-6 py-3.5 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredUsers.map((u) => {
                  const isAdmin = u.role === 'admin' || u.is_admin;
                  const isCurrent = u.id === currentUser?.id;

                  return (
                    <tr key={u.id} className="hover:bg-slate-50/70 transition">
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-[#0f3b7d] text-white flex items-center justify-center font-bold text-xs uppercase shrink-0">
                            {u.full_name
                              ? u.full_name.charAt(0)
                              : u.username.charAt(0)}
                          </div>
                          <div>
                            <p className="font-bold text-slate-900 leading-tight">
                              {u.full_name || u.username}
                              {isCurrent && (
                                <span className="ml-1.5 text-[10px] text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded font-medium">
                                  Bạn
                                </span>
                              )}
                            </p>
                            <p className="text-xs text-slate-400 mt-0.5 font-mono">
                              @{u.username}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="px-6 py-4 text-xs">
                        {u.email ? (
                          <div className="flex items-center gap-1.5 text-slate-600">
                            <Mail className="w-3.5 h-3.5 text-slate-400" />
                            <span>{u.email}</span>
                          </div>
                        ) : (
                          <span className="text-slate-400 italic">Chưa có email</span>
                        )}
                      </td>

                      <td className="px-6 py-4">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold ${
                            isAdmin
                              ? 'bg-amber-50 text-amber-800 border border-amber-200/60'
                              : 'bg-blue-50 text-[#0f3b7d] border border-blue-200/60'
                          }`}
                        >
                          {isAdmin ? (
                            <>
                              <ShieldCheck className="w-3.5 h-3.5 text-amber-600" />
                              <span>Quản trị viên</span>
                            </>
                          ) : (
                            <>
                              <UserCheck className="w-3.5 h-3.5 text-[#0f3b7d]" />
                              <span>Cán bộ</span>
                            </>
                          )}
                        </span>
                      </td>

                      <td className="px-6 py-4">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-semibold ${
                            u.is_active
                              ? 'text-emerald-600'
                              : 'text-red-500 line-through'
                          }`}
                        >
                          <span
                            className={`w-2 h-2 rounded-full ${
                              u.is_active ? 'bg-emerald-500' : 'bg-red-500'
                            }`}
                          />
                          <span>{u.is_active ? 'Hoạt động' : 'Đã khóa'}</span>
                        </span>
                      </td>

                      <td className="px-6 py-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => setViewingUser(u)}
                            title="Xem thông tin tài khoản"
                            className="p-1.5 text-slate-400 hover:text-[#0f3b7d] hover:bg-blue-50 rounded-lg transition cursor-pointer"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleOpenEditModal(u)}
                            title="Chỉnh sửa thông tin tài khoản (Email, SĐT, Họ tên)"
                            className="p-1.5 text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 rounded-lg transition cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleSendResetPasswordLink(u)}
                            disabled={resettingUserId === u.id}
                            title="Gửi email đặt lại mật khẩu"
                            className="p-1.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition cursor-pointer disabled:opacity-50"
                          >
                            <KeyRound className="w-4 h-4" />
                          </button>
                          {!isCurrent && (
                            <>
                              <button
                                onClick={() => handleToggleActive(u)}
                                title={u.is_active ? 'Khóa tài khoản' : 'Kích hoạt lại'}
                                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition"
                              >
                                {u.is_active ? (
                                  <Lock className="w-4 h-4" />
                                ) : (
                                  <Unlock className="w-4 h-4 text-emerald-600" />
                                )}
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      {/* Modal Thêm Thành Viên Mới - Dùng createPortal gắn vào body để phủ kín 100% màn hình, không bị hở trắng phía trên Header */}
      {isModalOpen &&
        createPortal(
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs overflow-y-auto">
            <div className="bg-white rounded-lg max-w-xl w-full p-6 shadow-2xl border border-slate-200 my-8 max-h-[90vh] overflow-y-auto animate-slide-up">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
                <div>
                  <h3 className="text-lg font-bold text-slate-900">
                    Cấp Tài Khoản Thành Viên Mới
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Nhập thông tin hồ sơ và phân cấp quyền hạn cho nhân sự mới.
                  </p>
                </div>
                <button
                  onClick={() => setIsModalOpen(false)}
                  className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg transition hover:bg-slate-100 cursor-pointer"
                  title="Đóng"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Thông báo lỗi nếu có */}
              {modalError && (
                <div className="mb-4 p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl flex items-start gap-2.5 animate-shake">
                  <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                  <span className="font-semibold leading-relaxed">{modalError}</span>
                </div>
              )}

              <form onSubmit={handleCreateUser} autoComplete="off" className="space-y-4">
                {/* Ngăn chặn trình duyệt tự động điền tài khoản admin đã lưu */}
                <div className="sr-only" aria-hidden="true" style={{ position: 'absolute', opacity: 0, height: 0, width: 0, zIndex: -1 }}>
                  <input type="text" name="chrome_autofill_decoy_user" tabIndex={-1} autoComplete="off" />
                  <input type="password" name="chrome_autofill_decoy_pass" tabIndex={-1} autoComplete="off" />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                    Họ và tên
                  </label>
                  <input
                    id="new_member_fullname"
                    name="new_member_fullname"
                    type="text"
                    autoComplete="off"
                    value={formData.full_name}
                    onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
                    placeholder="Nhập họ và tên..."
                    className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none transition"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                    Tên đăng nhập *
                  </label>
                  <input
                    id="new_member_username"
                    name="new_member_username"
                    type="text"
                    autoComplete="off"
                    readOnly
                    onFocus={(e) => { e.currentTarget.readOnly = false; }}
                    value={formData.username}
                    onChange={(e) => {
                      setFormData({ ...formData, username: e.target.value.toLowerCase().trim() });
                      if (modalError) setModalError(null);
                    }}
                    placeholder="namtv"
                    minLength={3}
                    maxLength={50}
                    className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none transition"
                    required
                  />
                  <p className="text-[10px] text-slate-400 mt-1">Tối thiểu 3 ký tự (viết liền)</p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                    Số điện thoại
                  </label>
                  <input
                    id="new_member_phone"
                    name="new_member_phone"
                    type="tel"
                    autoComplete="off"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    placeholder="0901234567"
                    className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none transition"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                    Địa chỉ Email (nếu chưa có thì nhập mật khẩu bên dưới)
                  </label>
                  <input
                    id="new_member_email"
                    name="new_member_email"
                    type="email"
                    autoComplete="off"
                    readOnly
                    onFocus={(e) => { e.currentTarget.readOnly = false; }}
                    value={formData.email}
                    onChange={(e) => {
                      setFormData({ ...formData, email: e.target.value });
                      if (modalError) setModalError(null);
                    }}
                    placeholder="namtv@gmail.com"
                    className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none transition"
                  />
                </div>

                {!formData.email.trim() && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                      Mật khẩu khởi tạo * (tối thiểu 6 ký tự)
                    </label>
                    <input
                      type="text"
                      autoComplete="off"
                      value={formData.password}
                      onChange={(e) => {
                        setFormData({ ...formData, password: e.target.value });
                        if (modalError) setModalError(null);
                      }}
                      placeholder="Ctv1010@"
                      className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none transition"
                    />
                  </div>
                )}

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                      Quyền hệ thống
                    </label>
                    <select
                      value={formData.role}
                      onChange={(e) => setFormData({ ...formData, role: e.target.value as UserRole })}
                      className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none cursor-pointer"
                    >
                      <option value="staff">Cộng tác viên (CTV)</option>
                      <option value="admin">Quản trị viên (Admin)</option>
                    </select>
                  </div>

                <div className="flex items-center gap-3 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="flex-1 py-2.5 px-4 rounded-xl border border-slate-300 text-slate-600 font-semibold text-xs hover:bg-slate-50 transition cursor-pointer"
                  >
                    Hủy bỏ
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-[#0f3b7d] hover:bg-[#0c2f64] text-white font-semibold text-xs transition cursor-pointer disabled:opacity-60 flex items-center justify-center gap-1.5 shadow-sm"
                  >
                    {submitting ? (
                      <>
                        <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        <span>Đang tạo...</span>
                      </>
                    ) : (
                      <>
                      <UserPlus className="w-4 h-4" />
                      <span>Tạo tài khoản</span>
                    </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* Modal Chỉnh Sửa Tài Khoản */}
      {editingUser &&
        createPortal(
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs overflow-y-auto">
            <div className="bg-white rounded-lg max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-200 my-8 animate-slide-up">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
                <div>
                  <h3 className="text-base sm:text-lg font-bold text-slate-900">
                    Chỉnh sửa tài khoản
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Tên đăng nhập: <strong className="text-[#0f3b7d]">@{editingUser.username}</strong> (cố định)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg transition hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleUpdateUser} className="space-y-4">
                {editError && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{editError}</span>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                    Họ và tên
                  </label>
                  <input
                    type="text"
                    value={editFormData.full_name}
                    onChange={(e) => setEditFormData({ ...editFormData, full_name: e.target.value })}
                    placeholder="Nhập họ và tên..."
                    className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none transition"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                    Địa chỉ Email
                  </label>
                  <input
                    type="email"
                    value={editFormData.email}
                    onChange={(e) => {
                      setEditFormData({ ...editFormData, email: e.target.value });
                      if (editError) setEditError(null);
                    }}
                    placeholder="email@domain.com"
                    className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none transition"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                    Số điện thoại
                  </label>
                  <input
                    type="tel"
                    value={editFormData.phone}
                    onChange={(e) => setEditFormData({ ...editFormData, phone: e.target.value })}
                    placeholder="0901234567"
                    className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none transition"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                    Quyền hệ thống
                  </label>
                  <select
                    value={editFormData.role}
                    onChange={(e) => setEditFormData({ ...editFormData, role: e.target.value as UserRole })}
                    disabled={editingUser.id === currentUser?.id}
                    className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none cursor-pointer disabled:opacity-60"
                  >
                    <option value="staff">Cộng tác viên (CTV)</option>
                    <option value="admin">Quản trị viên (Admin)</option>
                  </select>
                </div>

                <div className="flex items-center gap-3 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setEditingUser(null)}
                    className="flex-1 py-2.5 px-4 rounded-xl border border-slate-300 text-slate-600 font-semibold text-xs hover:bg-slate-50 transition cursor-pointer"
                  >
                    Hủy bỏ
                  </button>
                  <button
                    type="submit"
                    disabled={editSubmitting}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-[#0f3b7d] hover:bg-[#0c2f64] text-white font-semibold text-xs transition cursor-pointer disabled:opacity-60"
                  >
                    {editSubmitting ? 'Đang lưu...' : 'Lưu thay đổi'}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* Modal Xem Chi Tiết Tài Khoản */}
      {viewingUser &&
        createPortal(
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs overflow-y-auto">
            <div className="bg-white rounded-lg max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-200 my-8 animate-slide-up">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
                <div>
                  <h3 className="text-base sm:text-lg font-bold text-slate-900">
                    Thông tin tài khoản
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    @{viewingUser.username}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setViewingUser(null)}
                  className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg transition hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-3 text-xs sm:text-sm">
                <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-3 space-y-2">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Họ và tên:</span>
                    <span className="font-bold text-slate-900 text-right">{viewingUser.full_name || 'Chưa cập nhật'}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Tên đăng nhập:</span>
                    <span className="font-mono font-semibold text-[#0f3b7d]">{viewingUser.username}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Số điện thoại:</span>
                    <span className="font-mono text-slate-800">{viewingUser.phone || 'Chưa cập nhật'}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Email:</span>
                    <span className="text-slate-800 text-right break-all">{viewingUser.email || 'Chưa có'}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Quyền hệ thống:</span>
                    <span className="font-semibold text-slate-800">
                      {viewingUser.role === 'admin' || viewingUser.is_admin ? 'Quản trị viên (Admin)' : 'Cộng tác viên (CTV)'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Trạng thái:</span>
                    <span className={`font-semibold ${viewingUser.is_active ? 'text-emerald-600' : 'text-red-500'}`}>
                      {viewingUser.is_active ? 'Hoạt động' : 'Đã khóa'}
                    </span>
                  </div>
                  {viewingUser.created_at && (
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">Ngày tạo:</span>
                      <span className="text-slate-700">
                        {new Date(viewingUser.created_at).toLocaleString('vi-VN')}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 mt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setViewingUser(null)}
                  className="px-4 py-2 rounded-lg bg-[#0f3b7d] hover:bg-[#0c2f64] text-white font-semibold text-xs transition cursor-pointer"
                >
                  Đóng
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
