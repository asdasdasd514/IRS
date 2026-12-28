import React, { useState, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  StickyNote,
  Search,
  Plus,
  Trash2,
  Edit3,
  Eye,
  Route,
  Clock,
  User,
  CheckCircle2,
  X,
  AlertCircle,
  RefreshCw,
  Building2,
  Filter,
} from 'lucide-react';
import { noteApi, campaignApi, tripApi, schoolApi } from '../../../services/api';
import type { FieldNote } from '../../../types';
import { AnimatedCounter } from '../../../components/common/AnimatedCounter';
import { Portal } from '../../../components/common/Portal';
import { SearchableSelect } from '../../../components/common/SearchableSelect';
import { useAppStore } from '../../../store/useAppStore';
import { MobileAccordionList } from '../../../components/MobileAccordionList/MobileAccordionList';

export const FIELD_NOTE_TAGS = [
  { label: '📝 Ghi chú', value: 'Ghi chú', badgeColor: 'bg-blue-50 text-blue-800 border-blue-300' },
  { label: '🌟 Tiềm năng', value: 'Tiềm năng', badgeColor: 'bg-amber-50 text-amber-800 border-amber-300' },
  { label: '⚠️ Lưu ý', value: 'Lưu ý', badgeColor: 'bg-rose-50 text-rose-800 border-rose-300' },
];

const getTagBadgeStyle = (category?: string) => {
  if (!category) return 'bg-blue-50 text-blue-800 border-blue-200';
  const c = category.toLowerCase();
  if (c.includes('tiềm năng')) return 'bg-amber-50 text-amber-800 border-amber-300';
  if (c.includes('lưu ý')) return 'bg-rose-50 text-rose-800 border-rose-300';
  return 'bg-blue-50 text-blue-800 border-blue-300';
};

export const AdminNotesPage: React.FC = () => {
  const user = useAppStore((state) => state.user);
  const isAdmin = Boolean(user?.is_admin || user?.role === 'admin');

  const canManageNote = (note: any) => {
    if (isAdmin) return true;
    if (note.author_id && user?.id && note.author_id === user.id) return true;
    if (note.author_name && (note.author_name === user?.full_name || note.author_name === user?.username)) return true;
    return false;
  };
  // Filter states
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedSchoolId, setSelectedSchoolId] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedCampaignId, setSelectedCampaignId] = useState('');
  const [selectedYear, setSelectedYear] = useState('');
  const [showMobileFilters, setShowMobileFilters] = useState(false);

  // Modal create/edit/view states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<FieldNote | null>(null);
  const [viewingNote, setViewingNote] = useState<FieldNote | null>(null);
  const [formSchoolName, setFormSchoolName] = useState('');
  const [formCategory, setFormCategory] = useState('Ghi chú');
  const [formTripId, setFormTripId] = useState('');
  const [formContent, setFormContent] = useState('');
  const [formAuthorName, setFormAuthorName] = useState('Cán bộ tuyển sinh');
  const [formError, setFormError] = useState<string | null>(null);

  // Toast
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Fetch Danh sách trường học cho dropdown filter
  const { data: schools = [] } = useQuery({
    queryKey: ['schools-list-for-notes'],
    queryFn: () => schoolApi.getAll(),
  });

  // Fetch Danh sách chiến dịch & chuyến đi cho dropdown filter
  const { data: campaigns = [] } = useQuery({
    queryKey: ['campaigns-list-for-notes'],
    queryFn: () => campaignApi.getAll(),
  });

  const { data: trips = [] } = useQuery({
    queryKey: ['trips-list-for-notes'],
    queryFn: () => tripApi.getTrips(),
  });

  // Fetch thống kê tổng quan cố định (luôn giữ tổng toàn hệ thống, không thay đổi theo ô tìm kiếm)
  const { data: globalStatsData, refetch: refetchGlobalStats } = useQuery({
    queryKey: ['field-notes-global-stats'],
    queryFn: () => noteApi.getNotes({ limit: 1 }),
  });

  // Fetch danh sách ghi chú theo bộ lọc
  const {
    data: notesData,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: [
      'field-notes',
      selectedSchoolId,
      selectedCategory,
      selectedCampaignId,
      searchTerm,
    ],
    queryFn: () =>
      noteApi.getNotes({
        school_id: selectedSchoolId || undefined,
        category: selectedCategory || undefined,
        campaign_id: selectedCampaignId || undefined,
        search: searchTerm.trim() || undefined,
        limit: 200,
      }),
    placeholderData: (previousData) => previousData,
  });

  const notesList = notesData?.items || [];
  const availableYears = useMemo(() => {
    const years = new Set<string>([String(new Date().getFullYear())]);
    notesList.forEach((n: any) => {
      if (n.created_at) {
        const d = new Date(n.created_at);
        if (!isNaN(d.getTime())) years.add(String(d.getFullYear()));
      }
    });
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [notesList]);

  const filteredNotes = useMemo(() => {
    if (!selectedYear) return notesList;
    return notesList.filter((n: any) => {
      if (!n.created_at) return false;
      const d = new Date(n.created_at);
      return !isNaN(d.getTime()) && String(d.getFullYear()) === selectedYear;
    });
  }, [notesList, selectedYear]);
  const stats = globalStatsData?.stats || notesData?.stats || {
    total_notes: 0,
    total_schools: 0,
    total_trips: 0,
  };

  // Tự động gán author từ user session (reactive khi đổi tài khoản)
  useEffect(() => {
    if (user?.full_name) {
      setFormAuthorName(user.full_name);
      return;
    }
    if (user?.username) {
      setFormAuthorName(user.username);
      return;
    }
    try {
      const stored = localStorage.getItem('user');
      if (stored) {
        const u = JSON.parse(stored);
        if (u.full_name) setFormAuthorName(u.full_name);
        else if (u.username) setFormAuthorName(u.username);
      }
    } catch {
      // ignore
    }
  }, [user?.full_name, user?.username]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // Xử lý mở modal thêm mới
  const handleOpenCreateModal = () => {
    setEditingNote(null);
    setFormSchoolName('');
    setFormCategory('Ghi chú');
    setFormTripId(trips.length > 0 ? trips[0].id : '');
    setFormContent('');
    setFormAuthorName(user?.full_name || user?.username || 'Cán bộ tuyển sinh');
    setFormError(null);
    setIsModalOpen(true);
  };

  // Xử lý mở modal sửa
  const handleOpenEditModal = (note: FieldNote) => {
    setEditingNote(note);
    setFormSchoolName(note.school_name || '');
    setFormCategory(note.category || 'Ghi chú');
    setFormTripId(note.trip_id || '');
    setFormContent(note.content);
    setFormAuthorName(note.author_name || 'Cán bộ tuyển sinh');
    setFormError(null);
    setIsModalOpen(true);
  };

  // Submit Form Lưu / Sửa ghi chú
  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formContent.trim()) {
      setFormError('Vui lòng nhập nội dung ghi chú');
      return;
    }

    try {
      if (editingNote) {
        // Cập nhật
        await noteApi.updateNote(editingNote.id, {
          content: formContent.trim(),
          category: formCategory,
          school_name: formSchoolName.trim() || undefined,
        });
        showToast('Đã cập nhật ghi chú thành công!');
      } else {
        // Tạo mới
        const selectedTripObj = trips.find((t: any) => t.id === formTripId);
        await noteApi.createNote({
          trip_id: formTripId || undefined,
          trip_name: selectedTripObj?.name,
          campaign_id: selectedTripObj?.campaign_id,
          school_name: formSchoolName.trim() || 'Điểm trường thực địa',
          category: formCategory,
          content: formContent.trim(),
          author_name: formAuthorName,
        });
        showToast('Đã thêm ghi chú mới thành công!');
      }

      setIsModalOpen(false);
      refetch();
      refetchGlobalStats();
    } catch (err) {
      console.error('Error saving note:', err);
      setFormError('Lỗi khi lưu ghi chú, vui lòng kiểm tra lại');
    }
  };

  // Xóa ghi chú
  const handleDeleteNote = async (noteId: string) => {
    if (!window.confirm('Bạn có chắc chắn muốn xóa ghi chú này?')) return;
    try {
      await noteApi.deleteNote(noteId);
      showToast('Đã xóa ghi chú thành công!');
      refetch();
      refetchGlobalStats();
    } catch (err) {
      console.error('Error deleting note:', err);
      alert('Không thể xóa ghi chú');
    }
  };


  return (
    <div className="space-y-6 animate-fade-in pb-12">
      {/* Toast thông báo */}
      {toastMessage && (
        <div className="fixed top-20 right-6 z-[9999] bg-emerald-600 text-white px-4 py-2.5 rounded-lg shadow-xl text-xs font-bold flex items-center gap-2 animate-bounce">
          <CheckCircle2 className="w-4 h-4 text-white" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Top Header */}
      <div className="bg-white px-3 py-2.5 sm:px-5 sm:py-4 rounded-lg border border-slate-200/80 shadow-xs flex items-center justify-between gap-2.5 sm:gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-[#0f3b7d] text-white flex items-center justify-center shadow-xs shrink-0">
              <StickyNote className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-[15px] sm:text-xl font-bold text-slate-900 tracking-tight leading-snug">
                <span className="sm:hidden">Quản lý Ghi chú</span>
                <span className="hidden sm:inline">Quản lý Ghi Chú Thực Địa</span>
              </h1>
              <p className="hidden sm:block text-xs text-slate-500 mt-0.5">
                Tổng hợp, phân loại và theo dõi tất cả đánh giá thực địa từ các đợt công tác tuyển sinh
              </p>
            </div>
          </div>
        </div>

        {/* Action buttons */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              refetch();
              refetchGlobalStats();
            }}
            disabled={isLoading}
            className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 transition shadow-xs cursor-pointer"
            title="Làm mới dữ liệu"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-[#0f3b7d]' : ''}`} />
          </button>

          <button
            onClick={handleOpenCreateModal}
            className="px-3 py-2 sm:px-4 rounded-lg bg-[#0f3b7d] hover:bg-[#0c2f64] active:scale-95 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition shadow-xs cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Thêm mới</span>
          </button>
        </div>
      </div>

      {/* KPI Stats Cards with Hover Lift and Animated Counter */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-4">
        {/* Card 1: Tổng số ghi chú */}
        <div className="bg-white rounded-lg border border-slate-200/80 p-3 sm:p-5 shadow-xs card-interactive flex items-center gap-2.5 sm:gap-4 animate-fade-in-up delay-50">
          <div className="w-9 h-9 sm:w-12 sm:h-12 rounded-lg bg-gradient-to-tr from-blue-50 to-indigo-50 border border-blue-200/50 text-[#0f3b7d] flex items-center justify-center shrink-0 shadow-xs">
            <StickyNote className="w-4 h-4 sm:w-6 sm:h-6 text-blue-600" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-400 block truncate">
              Tổng ghi chú
            </span>
            <div className="text-lg sm:text-2xl font-black text-slate-900 mt-0.5">
              <AnimatedCounter value={stats.total_notes} />
            </div>
            <span className="hidden sm:block text-[11px] text-slate-500">Đánh giá &amp; phản hồi thực tế</span>
          </div>
        </div>

        {/* Card 2: Điểm trường có nhận xét */}
        <div className="bg-white rounded-lg border border-slate-200/80 p-3 sm:p-5 shadow-xs card-interactive flex items-center gap-2.5 sm:gap-4 animate-fade-in-up delay-100">
          <div className="w-9 h-9 sm:w-12 sm:h-12 rounded-lg bg-gradient-to-tr from-purple-50 to-pink-50 border border-purple-200/50 text-purple-700 flex items-center justify-center shrink-0 shadow-xs">
            <Building2 className="w-4 h-4 sm:w-6 sm:h-6 text-purple-600" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-400 block truncate">
              Điểm trường
            </span>
            <div className="text-lg sm:text-2xl font-black text-slate-900 mt-0.5">
              <AnimatedCounter value={stats.total_schools} />
            </div>
            <span className="hidden sm:block text-[11px] text-slate-500">Các trường đã có dữ liệu trao đổi</span>
          </div>
        </div>

        {/* Card 3: Đợt công tác ghi nhận */}
        <div className="col-span-2 sm:col-span-1 bg-white rounded-lg border border-slate-200/80 p-3 sm:p-5 shadow-xs card-interactive flex items-center gap-2.5 sm:gap-4 animate-fade-in-up delay-150">
          <div className="w-9 h-9 sm:w-12 sm:h-12 rounded-lg bg-gradient-to-tr from-amber-50 to-orange-50 border border-amber-200/50 text-amber-600 flex items-center justify-center shrink-0 shadow-xs">
            <Route className="w-4 h-4 sm:w-6 sm:h-6 text-amber-600" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-400 block truncate">
              Đợt công tác ghi nhận
            </span>
            <div className="text-lg sm:text-2xl font-black text-slate-900 mt-0.5">
              <AnimatedCounter value={stats.total_trips} />
            </div>
            <span className="hidden sm:block text-[11px] text-slate-500">Từ các đợt tuyển sinh thực địa</span>
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white rounded-[5px] border border-slate-200/80 p-2.5 sm:p-4 shadow-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
          {/* Tìm kiếm từ khóa + nút Lọc mobile */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Tìm theo nội dung, cán bộ..."
                className="w-full pl-9 pr-3 py-2 rounded-[5px] border border-slate-200 text-xs sm:text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:border-[#0f3b7d] transition bg-white"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowMobileFilters((prev) => !prev)}
              className={`sm:hidden px-3 py-2 rounded-[5px] border text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer transition ${
                showMobileFilters || selectedSchoolId || selectedCategory || selectedCampaignId || selectedYear
                  ? 'bg-blue-50 border-[#0f3b7d] text-[#0f3b7d]'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>Lọc</span>
            </button>
          </div>

          {/* Lọc theo Điểm trường */}
          <div className={showMobileFilters ? 'block' : 'hidden sm:block'}>
            <SearchableSelect
              value={selectedSchoolId}
              onChange={setSelectedSchoolId}
              clearValue=""
              placeholder={`Tất cả điểm trường (${schools.length})`}
              searchPlaceholder="Tìm điểm trường..."
              options={[
                { value: '', label: `Tất cả điểm trường (${schools.length})` },
                ...schools.map((s: any) => ({ value: s.id || s._id, label: s.name })),
              ]}
              buttonClassName="py-2 text-xs sm:text-sm"
            />
          </div>

          {/* Lọc theo Chiến dịch */}
          <div className={showMobileFilters ? 'block' : 'hidden sm:block'}>
            <SearchableSelect
              value={selectedCampaignId}
              onChange={setSelectedCampaignId}
              clearValue=""
              placeholder={`Tất cả chiến dịch (${campaigns.length})`}
              searchPlaceholder="Tìm chiến dịch..."
              options={[
                { value: '', label: `Tất cả chiến dịch (${campaigns.length})` },
                ...campaigns.map((c: any) => ({ value: c.id || c._id, label: c.name })),
              ]}
              buttonClassName="py-2 text-xs sm:text-sm"
            />
          </div>

          {/* Lọc theo Phân loại */}
          <div className={`${showMobileFilters ? 'flex' : 'hidden sm:flex'} items-center gap-2`}>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="w-full py-2 px-3 rounded-[5px] border border-slate-200 text-xs sm:text-sm text-slate-700 bg-white focus:outline-none focus:border-[#0f3b7d] transition cursor-pointer"
            >
              <option value="">Tất cả phân loại</option>
              {FIELD_NOTE_TAGS.map((tag) => (
                <option key={tag.value} value={tag.value}>
                  {tag.label}
                </option>
              ))}
            </select>

            <select
              aria-label="Lọc theo năm"
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              className="w-28 shrink-0 py-2 px-2.5 rounded-[5px] border border-slate-200 text-xs sm:text-sm text-slate-700 bg-white focus:outline-none focus:border-[#0f3b7d] transition cursor-pointer"
            >
              <option value="">Tất cả năm</option>
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  Năm {yr}
                </option>
              ))}
            </select>

            {(selectedSchoolId || selectedCategory || selectedCampaignId || selectedYear || searchTerm) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedSchoolId('');
                  setSelectedCategory('');
                  setSelectedCampaignId('');
                  setSelectedYear('');
                  setSearchTerm('');
                }}
                title="Xóa tất cả bộ lọc"
                className="px-2.5 py-2 bg-red-50 text-red-600 border border-red-200 rounded-[5px] text-xs font-bold hover:bg-red-100 transition whitespace-nowrap cursor-pointer flex items-center gap-1 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                <span>Xóa</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* TABLE DATA LIST */}
      <div className="bg-white rounded-lg border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="md:hidden">
          {isLoading ? (
            <div className="py-10 text-center text-slate-400">
              <div className="w-7 h-7 border-2 border-slate-300 border-t-[#0f3b7d] rounded-full animate-spin mx-auto mb-2" />
              <span className="text-xs">Đang tải danh sách ghi chú...</span>
            </div>
          ) : (
            <MobileAccordionList
              items={filteredNotes}
              getKey={(note: any, idx: number) => note.id || idx}
              emptyText="Không tìm thấy ghi chú nào phù hợp"
              className="border-0 rounded-none"
              renderSummary={(note: any) => ({
                title: note.school_name || 'Điểm thực địa',
                subtitle: note.content || '',
                badge: (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${getTagBadgeStyle(
                      note.category
                    )}`}
                  >
                    {note.category || 'Ghi chú'}
                  </span>
                ),
              })}
              renderDetails={(note: any) => (
                <div className="space-y-1.5">
                  <p className="text-slate-800 whitespace-pre-wrap">{note.content}</p>
                  <div className="text-[11px] text-slate-500">
                    {note.author_name || 'Cán bộ'} • {note.trip_name || 'Chuyến đi'}
                  </div>
                  {canManageNote(note) && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleOpenEditModal(note)}
                        className="px-2.5 py-1 bg-slate-100 text-slate-700 rounded text-[11px] font-bold cursor-pointer"
                      >
                        Sửa
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteNote(note.id)}
                        className="px-2.5 py-1 bg-red-50 text-red-600 border border-red-200 rounded text-[11px] font-bold cursor-pointer"
                      >
                        Xóa
                      </button>
                    </div>
                  )}
                </div>
              )}
            />
          )}
        </div>
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-100 text-slate-800 font-bold border-b border-slate-200 text-left">
                <th className="py-3 px-3 text-center w-12">STT</th>
                <th className="py-3 px-3 w-36">Thời Gian Ghi</th>
                <th className="py-3 px-3 w-52">Điểm Trường</th>
                <th className="py-3 px-3 w-40">Phân Loại / Tag</th>
                <th className="py-3 px-3 w-44">Chuyến Đi / Đợt</th>
                <th className="py-3 px-3">Nội Dung Ghi Chú & Đánh Giá</th>
                <th className="py-3 px-3 w-32">Cán Bộ Ghi</th>
                <th className="py-3 px-3 text-center w-20">Thao Tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {isLoading ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">
                    <div className="w-7 h-7 border-2 border-slate-300 border-t-[#0f3b7d] rounded-full animate-spin mx-auto mb-2" />
                    Đang tải danh sách ghi chú...
                  </td>
                </tr>
              ) : filteredNotes.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">
                    <StickyNote className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <p className="font-semibold text-slate-600">Không tìm thấy ghi chú nào phù hợp</p>
                    <p className="text-[11px] text-slate-400 mt-1">
                      Thử điều chỉnh lại bộ lọc hoặc tạo thêm ghi chú mới.
                    </p>
                  </td>
                </tr>
              ) : (
                filteredNotes.map((note, idx) => (
                  <tr key={note.id || idx} className="hover:bg-slate-50/80 transition group">
                    <td className="py-3 px-3 text-center font-bold text-slate-400">
                      {idx + 1}
                    </td>
                    <td className="py-3 px-3 text-slate-600">
                      <div className="flex items-center gap-1 font-medium text-[11px]">
                        <Clock className="w-3 h-3 text-slate-400" />
                        <span>
                          {(() => {
                            const raw = String(note.created_at || '');
                            const normalized =
                              raw && !raw.endsWith('Z') && !/[+-]\d{2}:?\d{2}$/.test(raw)
                                ? `${raw}Z`
                                : raw;
                            return new Date(normalized).toLocaleString('vi-VN', {
                              timeZone: 'Asia/Ho_Chi_Minh',
                              hour: '2-digit',
                              minute: '2-digit',
                              day: '2-digit',
                              month: '2-digit',
                              year: 'numeric',
                            });
                          })()}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <span className="font-bold text-slate-900 block">
                        {note.school_name || 'Điểm thực địa'}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${getTagBadgeStyle(
                          note.category
                        )}`}
                      >
                        {note.category || 'Ghi chú'}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-slate-600">
                      <span className="font-medium text-[11px] block text-[#0f3b7d]">
                        {note.trip_name || 'Chuyến đi'}
                      </span>
                      {note.campaign_name && (
                        <span className="text-[10px] text-slate-400 block truncate">
                          {note.campaign_name}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 max-w-xs">
                      <p
                        onClick={() => setViewingNote(note)}
                        className="text-slate-800 leading-relaxed font-normal line-clamp-2 text-xs cursor-pointer hover:text-[#0f3b7d] transition"
                        title="Bấm để xem đầy đủ nội dung ghi chú"
                      >
                        {note.content}
                      </p>
                    </td>
                    <td className="py-3 px-3 text-slate-600 font-medium">
                      <div className="flex items-center gap-1 text-[11px]">
                        <User className="w-3 h-3 text-slate-400" />
                        <span>{note.author_name || 'Cán bộ'}</span>
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center">
                      <div className="flex items-center justify-center gap-1 opacity-85 group-hover:opacity-100 transition">
                        <button
                          type="button"
                          onClick={() => setViewingNote(note)}
                          className="p-1.5 rounded hover:bg-blue-50 text-slate-600 hover:text-[#0f3b7d] transition cursor-pointer"
                          title="Xem chi tiết ghi chú"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {canManageNote(note) && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleOpenEditModal(note)}
                              className="p-1.5 rounded hover:bg-slate-200 text-slate-600 hover:text-blue-700 transition cursor-pointer"
                              title="Sửa ghi chú"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteNote(note.id)}
                              className="p-1.5 rounded hover:bg-red-50 text-slate-400 hover:text-red-600 transition cursor-pointer"
                              title="Xóa ghi chú"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL THÊM / SỬA GHI CHÚ */}
      {isModalOpen && (
        <Portal>
          <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-4 animate-fade-in">
            <div className="bg-white rounded-lg shadow-2xl border border-slate-200/90 w-full max-w-lg overflow-hidden flex flex-col animate-scale-in">
            {/* Header */}
            <div className="px-5 py-4 bg-white border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-blue-50 text-[#0f3b7d] border border-blue-100 flex items-center justify-center shrink-0">
                  <StickyNote className="w-4 h-4" />
                </div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  {editingNote ? 'Chỉnh Sửa Ghi Chú' : 'Thêm Ghi Chú Mới'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Error banner */}
            {formError && (
              <div className="bg-red-50 text-red-700 border-b border-red-200 px-4 py-2 text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            {/* Form */}
            <form onSubmit={handleSubmitForm} className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Tên điểm trường học
                </label>
                <input
                  type="text"
                  value={formSchoolName}
                  onChange={(e) => setFormSchoolName(e.target.value)}
                  placeholder="Nhập tên trường / địa điểm..."
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-[6px] focus:outline-none focus:border-[#0f3b7d] focus:ring-2 focus:ring-blue-500/15 transition"
                />
              </div>

              {!editingNote && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Gắn với Chuyến đi (Đợt công tác)
                  </label>
                  <select
                    value={formTripId}
                    onChange={(e) => setFormTripId(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-[6px] focus:outline-none focus:border-[#0f3b7d] focus:ring-2 focus:ring-blue-500/15 cursor-pointer transition"
                  >
                    <option value="">Không gắn chuyến đi cụ thể</option>
                    {trips.map((t: any) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Chọn Tag Phân loại */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Phân loại & Đánh giá:
                </label>
                <div className="flex flex-wrap gap-2">
                  {FIELD_NOTE_TAGS.map((tag) => {
                    const isSelected = formCategory === tag.value;
                    return (
                      <button
                        key={tag.value}
                        type="button"
                        onClick={() => setFormCategory(tag.value)}
                        className={`px-3 py-1.5 text-xs font-bold rounded-lg border transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-[#0f3b7d] text-white border-[#0f3b7d] shadow-xs'
                            : `${tag.badgeColor} hover:brightness-95`
                        }`}
                      >
                        {tag.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nội dung ghi chú & đánh giá <span className="text-red-500">*</span>
                </label>
                <textarea
                  rows={4}
                  value={formContent}
                  onChange={(e) => setFormContent(e.target.value)}
                  placeholder="Nhập nội dung nhận xét, đánh giá thực địa..."
                  className="w-full p-3 text-xs border border-slate-200 rounded-[6px] focus:outline-none focus:border-[#0f3b7d] focus:ring-2 focus:ring-blue-500/15 resize-none leading-relaxed transition"
                  autoFocus
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Cán bộ thực hiện ghi
                </label>
                <input
                  type="text"
                  value={formAuthorName}
                  onChange={(e) => setFormAuthorName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-[6px] text-slate-700 focus:outline-none focus:border-[#0f3b7d] focus:ring-2 focus:ring-blue-500/15 transition"
                />
              </div>

              <div className="-mx-5 -mb-5 mt-4 px-5 py-3.5 bg-slate-50/80 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-slate-600 hover:text-slate-800 hover:bg-slate-100 rounded-[6px] transition cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 text-xs font-bold bg-[#0f3b7d] hover:bg-[#0c2f64] text-white rounded-[6px] shadow-xs transition cursor-pointer"
                >
                  {editingNote ? 'Cập nhật' : 'Tạo mới'}
                </button>
              </div>
            </form>
          </div>
        </div>
        </Portal>
      )}

      {/* MODAL XEM CHI TIẾT GHI CHÚ */}
      {viewingNote && (
        <Portal>
          <div
            className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-4 animate-fade-in"
            onClick={() => setViewingNote(null)}
          >
            <div
              className="bg-white rounded-lg shadow-2xl border border-slate-200/90 w-full max-w-lg overflow-hidden flex flex-col animate-scale-in max-h-[88vh]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-4 bg-white border-b border-slate-100 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-blue-50 text-[#0f3b7d] border border-blue-100 flex items-center justify-center shrink-0">
                    <StickyNote className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                      {viewingNote.school_name || 'Chi tiết ghi chú thực địa'}
                    </h2>
                    <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${getTagBadgeStyle(
                          viewingNote.category
                        )}`}
                      >
                        {viewingNote.category || 'Ghi chú'}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {(() => {
                          const raw = String(viewingNote.created_at || '');
                          if (!raw) return '';
                          const normalized =
                            !raw.endsWith('Z') && !/[+-]\d{2}:?\d{2}$/.test(raw) ? `${raw}Z` : raw;
                          return new Date(normalized).toLocaleString('vi-VN', {
                            timeZone: 'Asia/Ho_Chi_Minh',
                            hour: '2-digit',
                            minute: '2-digit',
                            day: '2-digit',
                            month: '2-digit',
                            year: 'numeric',
                          });
                        })()}
                      </span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setViewingNote(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 space-y-4 overflow-y-auto">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="bg-slate-50 border border-slate-200/80 rounded-[6px] p-2.5">
                    <div className="text-[10px] font-bold text-slate-400 uppercase mb-0.5 flex items-center gap-1">
                      <Route className="w-3 h-3" /> Chiến dịch / Chuyến đi
                    </div>
                    <div className="font-semibold text-[#0f3b7d]">
                      {viewingNote.trip_name || 'Chuyến đi'}
                    </div>
                    {viewingNote.campaign_name && (
                      <div className="text-[11px] text-slate-500 mt-0.5">{viewingNote.campaign_name}</div>
                    )}
                  </div>
                  <div className="bg-slate-50 border border-slate-200/80 rounded-[6px] p-2.5">
                    <div className="text-[10px] font-bold text-slate-400 uppercase mb-0.5 flex items-center gap-1">
                      <User className="w-3 h-3" /> Người ghi chú
                    </div>
                    <div className="font-semibold text-slate-800">
                      {viewingNote.author_name || 'Cán bộ tuyển sinh'}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                    Nội dung ghi chú
                  </div>
                  <div className="p-3.5 bg-slate-50/70 border border-slate-200 rounded-[6px] text-sm text-slate-800 leading-relaxed whitespace-pre-wrap break-words">
                    {viewingNote.content}
                  </div>
                </div>
              </div>

              <div className="px-5 py-3 bg-slate-50/80 border-t border-slate-100 flex items-center justify-end gap-2">
                {canManageNote(viewingNote) && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = viewingNote;
                      setViewingNote(null);
                      handleOpenEditModal(target);
                    }}
                    className="px-4 py-2 text-xs font-bold text-[#0f3b7d] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-[6px] transition cursor-pointer flex items-center gap-1.5"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Chỉnh sửa</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setViewingNote(null)}
                  className="px-4 py-2 text-xs font-bold bg-[#0f3b7d] hover:bg-[#0c2f64] text-white rounded-[6px] transition cursor-pointer"
                >
                  Đóng
                </button>
              </div>
            </div>
          </div>
        </Portal>
      )}
    </div>
  );
};

export default AdminNotesPage;
