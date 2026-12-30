import { useState, useEffect } from 'react';
import {
  Building2,
  Plus,
  Search,
  MapPin,
  Phone,
  Mail,
  ExternalLink,
  Navigation,
  CheckCircle2,
  AlertCircle,
  Globe,
  Trash2,
  Pencil,
  LayoutGrid,
  List,
  Eye,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { schoolApi, mapsApi } from '../../../services/api';
import { useAppStore } from '../../../store/useAppStore';
import { getGoogleMapsPlaceUrl } from '../../../utils/navigation';
import { WaypointInfoModal } from '../../../components/WaypointInfoModal/WaypointInfoModal';
import { Portal } from '../../../components/common/Portal';
import { MobileAccordionList } from '../../../components/MobileAccordionList/MobileAccordionList';

export function AdminLocationsPage() {
  const user = useAppStore((state) => state.user);
  const isAdmin = Boolean(user?.role === 'admin' || user?.is_admin);
  const [schools, setSchools] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingSchool, setEditingSchool] = useState<any | null>(null);
  const [selectedSchoolForDetail, setSelectedSchoolForDetail] = useState<any | null>(null);
  const [locationTypeFilter, setLocationTypeFilter] = useState<'all' | 'school' | 'other'>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
    try {
      const saved = localStorage.getItem('irs_location_view_mode');
      return saved === 'grid' || saved === 'list' ? saved : 'grid';
    } catch {
      return 'grid';
    }
  });

  const handleSetViewMode = (mode: 'grid' | 'list') => {
    setViewMode(mode);
    try {
      localStorage.setItem('irs_location_view_mode', mode);
    } catch {
      // ignore
    }
  };

  // Form State
  const [formData, setFormData] = useState({
    location_type: 'school' as 'school' | 'other',
    name: '',
    code: '',
    address: '',
    lat: '',
    lng: '',
    contact_phone: '',
    contact_email: '',
    principal_name: '',
    vice_principal_name: '',
    website: '',
    facebook: '',
    notes: '',
  });

  // Google Maps link input & parse state
  const [mapsLink, setMapsLink] = useState('');
  const [isParsingLink, setIsParsingLink] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parseSuccess, setParseSuccess] = useState<string | null>(null);
  const [actionSuccessMsg, setActionSuccessMsg] = useState<string | null>(null);

  const loadSchools = async () => {
    try {
      setLoading(true);
      const data = await schoolApi.getAll();
      setSchools(data);
    } catch (err) {
      console.error('Error fetching schools:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSchools();
  }, []);

  // Trích xuất tọa độ từ Google Maps (Ưu tiên tọa độ ghim địa điểm chính xác)
  const handleExtractFromGoogleMaps = async () => {
    if (!mapsLink.trim()) {
      setParseError('Vui lòng nhập hoặc dán link Google Maps.');
      return;
    }

    setParseError(null);
    setParseSuccess(null);
    setIsParsingLink(true);

    const input = mapsLink.trim();

    try {
      // 1. Kiểm tra nhanh chuỗi tọa độ trực tiếp dạng: 10.9574, 106.8427 hoặc 10.9574 106.8427
      const coordMatch = input.match(/^(-?\d+\.\d+)[,\s]+(-?\d+\.\d+)$/);
      if (coordMatch) {
        const latVal = parseFloat(coordMatch[1]);
        const lngVal = parseFloat(coordMatch[2]);
        setFormData((prev) => ({
          ...prev,
          lat: latVal.toFixed(6),
          lng: lngVal.toFixed(6),
        }));
        setParseSuccess(`✓ Đã nhận diện tọa độ: ${latVal.toFixed(6)}, ${lngVal.toFixed(6)}`);
        setIsParsingLink(false);
        return;
      }

      // 2. ƯU TIÊN SỐ 1: Tọa độ chính xác của địa điểm/ghim cắm mốc (!3d<lat>!4d<lng>)
      // Đây là vị trí CHÍNH XÁC của trường học, không phải tâm màn hình
      const lat3d = input.match(/!3d(-?\d+\.?\d*)/);
      const lng4d = input.match(/!4d(-?\d+\.?\d*)/);
      if (lat3d && lng4d) {
        const latVal = parseFloat(lat3d[1]);
        const lngVal = parseFloat(lng4d[1]);
        setFormData((prev) => ({
          ...prev,
          lat: latVal.toFixed(6),
          lng: lngVal.toFixed(6),
        }));
        setParseSuccess(`✓ Đã trích xuất chính xác vị trí trường: ${latVal.toFixed(6)}, ${lngVal.toFixed(6)}`);
        setIsParsingLink(false);
        return;
      }

      // 3. Kiểm tra tham số query (?q=lat,lng hoặc ?query=lat,lng hoặc ?ll=lat,lng)
      const qCoordMatch = input.match(/[?&](?:q|query|ll)=(-?\d+\.\d+)[,\s]+(-?\d+\.\d+)/);
      if (qCoordMatch) {
        const latVal = parseFloat(qCoordMatch[1]);
        const lngVal = parseFloat(qCoordMatch[2]);
        setFormData((prev) => ({
          ...prev,
          lat: latVal.toFixed(6),
          lng: lngVal.toFixed(6),
        }));
        setParseSuccess(`✓ Đã trích xuất tọa độ từ query: ${latVal.toFixed(6)}, ${lngVal.toFixed(6)}`);
        setIsParsingLink(false);
        return;
      }

      // 4. Nếu là link rút gọn (maps.app.goo.gl...) hoặc link đặc biệt, gọi Backend parser
      if (input.includes('goo.gl') || input.includes('maps.app') || !input.includes('/@')) {
        const res = await mapsApi.parseLink(input);
        if (res && res.latitude && res.longitude) {
          setFormData((prev) => ({
            ...prev,
            lat: res.latitude.toFixed(6),
            lng: res.longitude.toFixed(6),
          }));
          setParseSuccess(`✓ Đã lấy thành công từ Google Maps: ${res.latitude.toFixed(6)}, ${res.longitude.toFixed(6)}`);
          setIsParsingLink(false);
          return;
        }
      }

      // 5. Dự phòng cuối: Chỉ khi KHÔNG CÓ ghim địa điểm thì mới lấy tâm màn hình /@lat,lng
      const urlAtMatch = input.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
      if (urlAtMatch) {
        const latVal = parseFloat(urlAtMatch[1]);
        const lngVal = parseFloat(urlAtMatch[2]);
        setFormData((prev) => ({
          ...prev,
          lat: latVal.toFixed(6),
          lng: lngVal.toFixed(6),
        }));
        setParseSuccess(`✓ Đã nhận diện tọa độ: ${latVal.toFixed(6)}, ${lngVal.toFixed(6)}`);
        setIsParsingLink(false);
        return;
      }

      // 6. Thử gọi backend lần cuối
      const res = await mapsApi.parseLink(input);
      if (res && res.latitude && res.longitude) {
        setFormData((prev) => ({
          ...prev,
          lat: res.latitude.toFixed(6),
          lng: res.longitude.toFixed(6),
        }));
        setParseSuccess(`✓ Đã lấy thành công từ Google Maps: ${res.latitude.toFixed(6)}, ${res.longitude.toFixed(6)}`);
      } else {
        setParseError('Không thể tìm thấy tọa độ trong link này. Bạn có thể mở Google Maps, click chuột phải vào trường chọn "Sao chép tọa độ" rồi dán vào đây.');
      }
    } catch (err: any) {
      console.error('Error parsing maps link:', err);
      const msg =
        err.response?.data?.detail ||
        'Không thể phân tích link Google Maps. Bạn có thể mở Google Maps, click chuột phải vào trường chọn "Sao chép tọa độ" rồi dán vào đây.';
      setParseError(msg);
    } finally {
      setIsParsingLink(false);
    }
  };

  const handleOpenCreateModal = () => {
    if (!isAdmin) return;
    setEditingSchool(null);
    setFormData({
      location_type: 'school',
      name: '',
      code: '',
      address: '',
      lat: '',
      lng: '',
      contact_phone: '',
      contact_email: '',
      principal_name: '',
      vice_principal_name: '',
      website: '',
      facebook: '',
      notes: '',
    });
    setMapsLink('');
    setParseError(null);
    setParseSuccess(null);
    setIsModalOpen(true);
  };

  const getLocationType = (s: any): 'school' | 'other' => {
    if (s?.location_type === 'other' || s?.location_type === 'school') return s.location_type;
    const nm = String(s?.name || '').toLowerCase();
    if (/khách sạn|nhà hàng|quán|hotel|resort|điểm tập kết|điểm xuất phát/.test(nm)) return 'other';
    return 'school';
  };

  const handleOpenEditModal = (school: any) => {
    if (!isAdmin) return;
    setEditingSchool(school);
    setFormData({
      location_type: getLocationType(school),
      name: school.name || '',
      code: school.code || '',
      address: school.address || '',
      lat: school.lat ? String(school.lat) : '',
      lng: school.lng ? String(school.lng) : '',
      contact_phone: school.contact_phone || school.principal_phone || school.representative_phone || '',
      contact_email: school.contact_email || '',
      principal_name: school.principal_name || school.school_board?.principal_name || '',
      vice_principal_name: school.vice_principal_name || school.school_board?.vice_principal_name || '',
      website: school.website || '',
      facebook: school.facebook || '',
      notes: school.notes || '',
    });
    setMapsLink('');
    setParseError(null);
    setParseSuccess(null);
    setIsModalOpen(true);
  };

  const handleSaveSchool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    if (!formData.name.trim()) {
      alert('Vui lòng nhập tên trường học.');
      return;
    }

    if (!formData.lat || !formData.lng) {
      alert('Vui lòng cung cấp tọa độ (Kinh độ & Vĩ độ) từ Google Maps để định vị trên bản đồ.');
      return;
    }

    // Khi sửa: gửi chuỗi rỗng "" thay vì undefined để backend có thể xóa trắng các trường tùy chọn
    const optVal = (v: string) => {
      const trimmed = v.trim();
      return editingSchool ? trimmed : (trimmed || undefined);
    };
    const payload = {
      location_type: formData.location_type,
      name: formData.name.trim(),
      code: optVal(formData.code),
      address: optVal(formData.address),
      lat: parseFloat(formData.lat),
      lng: parseFloat(formData.lng),
      contact_phone: optVal(formData.contact_phone),
      contact_email: optVal(formData.contact_email),
      principal_name: optVal(formData.principal_name),
      vice_principal_name: optVal(formData.vice_principal_name),
      website: optVal(formData.website),
      facebook: optVal(formData.facebook),
      notes: optVal(formData.notes),
    };

    try {
      if (editingSchool) {
        await schoolApi.update(editingSchool.id || editingSchool._id, payload);
        setActionSuccessMsg(`Đã cập nhật trường "${formData.name.trim()}" thành công!`);
      } else {
        await schoolApi.create(payload);
        setActionSuccessMsg('Đã thêm trường học mới thành công và đồng bộ lên bản đồ!');
      }

      setIsModalOpen(false);
      setEditingSchool(null);
      setFormData({
        location_type: 'school',
        name: '',
        code: '',
        address: '',
        lat: '',
        lng: '',
        contact_phone: '',
        contact_email: '',
        principal_name: '',
        vice_principal_name: '',
        website: '',
        facebook: '',
        notes: '',
      });
      setMapsLink('');
      setParseError(null);
      setParseSuccess(null);

      setTimeout(() => setActionSuccessMsg(null), 4000);
      loadSchools();
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Không thể lưu trường học');
    }
  };

  const handleDeleteSchool = async (school: any) => {
    if (!isAdmin) return;
    if (!window.confirm(`Bạn có chắc muốn xóa trường "${school.name}" khỏi danh mục?`)) {
      return;
    }
    try {
      await schoolApi.delete(school.id || school._id);
      setActionSuccessMsg(`Đã xóa trường "${school.name}" thành công.`);
      setTimeout(() => setActionSuccessMsg(null), 3000);
      loadSchools();
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Lỗi khi xóa trường');
    }
  };

  const [currentPage, setCurrentPage] = useState(1);
  const ITEMS_PER_PAGE = 20;

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm]);

  const filteredSchools = schools.filter((s) => {
    if (locationTypeFilter !== 'all' && getLocationType(s) !== locationTypeFilter) {
      return false;
    }
    const term = searchTerm.toLowerCase();
    return (
      s.name?.toLowerCase().includes(term) ||
      s.code?.toLowerCase().includes(term) ||
      s.address?.toLowerCase().includes(term) ||
      s.principal_name?.toLowerCase().includes(term)
    );
  });

  const totalPages = Math.ceil(filteredSchools.length / ITEMS_PER_PAGE);
  const paginatedSchools = filteredSchools.slice(
    (currentPage - 1) * ITEMS_PER_PAGE,
    currentPage * ITEMS_PER_PAGE
  );

  return (
    <div className="space-y-3 sm:space-y-5">
      {/* Header */}
      <div className="bg-white px-3 py-2.5 sm:px-5 sm:py-4 rounded-lg border border-slate-200/80 shadow-xs flex items-center justify-between gap-2.5 sm:gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-[#0f3b7d] text-white flex items-center justify-center shadow-xs shrink-0">
            <Building2 className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-[15px] sm:text-xl font-bold text-slate-900 tracking-tight leading-snug">
              <span className="sm:hidden">{isAdmin ? 'Quản lý Địa điểm' : 'Danh sách Địa điểm'}</span>
              <span className="hidden sm:inline">{isAdmin ? 'Quản Lý Địa Điểm & Trường Học' : 'Danh Bạ Địa Điểm & Trường Học'}</span>
            </h1>
            <p className="hidden sm:block text-xs text-slate-500 mt-0.5">
              Hồ sơ danh bạ trường mục tiêu, ban giám hiệu và tọa độ GPS lấy từ Google Maps.
            </p>
          </div>
        </div>

        {isAdmin && (
          <button
            onClick={handleOpenCreateModal}
            className="bg-[#0f3b7d] hover:bg-[#0c2f64] text-white font-semibold py-2 px-3 sm:px-4 rounded-lg transition duration-200 flex items-center justify-center gap-1.5 text-xs sm:text-sm shadow-xs shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Thêm địa điểm</span>
          </button>
        )}
      </div>

      {/* Success Notification */}
      {actionSuccessMsg && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-[5px] flex items-center gap-3 text-emerald-800 text-sm animate-slide-up">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <span className="font-semibold">{actionSuccessMsg}</span>
        </div>
      )}



      {/* Search & Filter Bar with View Mode Toggle */}
      <div className="bg-white rounded-[5px] border border-slate-200/80 p-3 sm:p-4 shadow-xs space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <div className="relative flex-1">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
              <Search className="w-4 h-4" />
            </div>
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Tìm theo tên trường, địa điểm, mã, địa chỉ..."
              className="w-full pl-10 pr-4 py-2 text-sm bg-slate-50 border border-slate-300 rounded-[5px] focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none transition"
            />
          </div>

          {/* Nút chuyển đổi giao diện: Lưới hoặc Danh sách */}
          <div className="flex items-center bg-slate-100 p-1 rounded-[5px] border border-slate-200/80 shrink-0">
            <button
              type="button"
              onClick={() => handleSetViewMode('grid')}
              title="Hiển thị dạng lưới"
              className={`p-2 rounded-[5px] transition cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-white text-[#0f3b7d] shadow-xs'
                  : 'text-slate-400 hover:text-slate-700'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => handleSetViewMode('list')}
              title="Hiển thị dạng danh sách"
              className={`p-2 rounded-[5px] transition cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white text-[#0f3b7d] shadow-xs'
                  : 'text-slate-400 hover:text-slate-700'
              }`}
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Bộ lọc phân loại Trường học / Địa điểm khác */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {[
            { id: 'all', label: `Tất cả (${schools.length})` },
            { id: 'school', label: `Trường học (${schools.filter((s) => getLocationType(s) === 'school').length})` },
            { id: 'other', label: `Địa điểm khác (${schools.filter((s) => getLocationType(s) === 'other').length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setLocationTypeFilter(tab.id as 'all' | 'school' | 'other');
                setCurrentPage(1);
              }}
              className={`px-3 py-1.5 rounded-[5px] text-xs font-semibold transition cursor-pointer border ${
                locationTypeFilter === tab.id
                  ? 'bg-[#0f3b7d] text-white border-[#0f3b7d] shadow-2xs'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Schools Cards Grid or List */}
      {loading ? (
        <div className="text-center py-16 bg-white rounded-[5px] border border-slate-200/80">
          <div className="w-8 h-8 border-3 border-blue-600/30 border-t-blue-600 rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm text-slate-500 font-medium">Đang tải danh bạ trường học...</p>
        </div>
      ) : filteredSchools.length === 0 ? (
        <div className="text-center py-16 bg-white rounded-[5px] border border-slate-200/80">
          <Building2 className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="text-base font-bold text-slate-700">Chưa có trường học nào phù hợp</p>
          <p className="text-xs text-slate-400 mt-1">
            {isAdmin
              ? 'Nhấn nút "Thêm địa điểm" để bổ sung trường mới cùng tọa độ Google Maps.'
              : 'Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc phân loại.'}
          </p>
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {paginatedSchools.map((s) => (
            <div
              key={s.id || s._id}
              className="bg-white rounded-[5px] border border-slate-200/80 p-5 shadow-xs flex flex-col justify-between hover:shadow-md transition-shadow group"
            >
              <div>
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div
                    onClick={() => setSelectedSchoolForDetail(s)}
                    className="flex items-start gap-3 cursor-pointer group/title flex-1 min-w-0"
                    title="Bấm để xem nhanh thông tin địa điểm"
                  >
                    <div className="w-10 h-10 rounded-[5px] bg-blue-50 text-[#0f3b7d] group-hover/title:bg-[#0f3b7d] group-hover/title:text-white transition flex items-center justify-center shrink-0 font-bold text-sm">
                      <Building2 className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-base font-bold text-slate-900 group-hover/title:text-[#0f3b7d] leading-snug transition flex items-center gap-1.5">
                        <span className="truncate">{s.name}</span>
                      </h3>
                      <div className="flex items-center gap-2 mt-0.5">
                        {s.code && (
                          <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-slate-100 font-mono text-slate-600 font-semibold">
                            {s.code}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition shrink-0">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedSchoolForDetail(s);
                      }}
                      title="Xem thông tin chi tiết & lịch sử trường"
                      className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition cursor-pointer"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    {isAdmin && (
                      <>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenEditModal(s);
                          }}
                          title="Chỉnh sửa thông tin & tọa độ trường"
                          className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteSchool(s);
                          }}
                          title="Xóa trường này"
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="space-y-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
                  <div className="flex items-start gap-2">
                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    <span className="line-clamp-2">{s.address || 'Chưa cập nhật địa chỉ'}</span>
                  </div>

                  {s.contact_phone && (
                    <div className="flex items-center gap-2">
                      <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="text-[#0f3b7d] font-semibold">
                        {s.contact_phone}
                      </span>
                    </div>
                  )}

                  {/* Link Google Maps */}
                  {s.lat && s.lng ? (
                    <div className="pt-1 flex items-center">
                      <a
                        href={getGoogleMapsPlaceUrl(s)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] text-blue-600 hover:text-blue-800 flex items-center gap-1 font-medium hover:underline"
                      >
                        <MapPin className="w-3 h-3 shrink-0" />
                        <span>Google Maps</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  ) : (
                    <div className="text-[11px] text-amber-600 italic">
                      Chưa có vị trí bản đồ
                    </div>
                  )}
                </div>
              </div>

              {(s.website || s.facebook) && (
                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center gap-4 text-xs flex-wrap">
                  {s.website && (
                    <a
                      href={s.website.startsWith('http') ? s.website : `https://${s.website}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-blue-600 hover:underline flex items-center gap-1 font-medium truncate"
                    >
                      <Globe className="w-3 h-3 shrink-0" />
                      <span className="truncate">Website trường</span>
                    </a>
                  )}
                  {s.facebook && (
                    <a
                      href={s.facebook.startsWith('http') ? s.facebook : `https://${s.facebook}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-indigo-600 hover:underline flex items-center gap-1 font-medium truncate"
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" />
                      <span className="truncate">Facebook</span>
                    </a>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        /* View Mode List: Accordion 1 dòng trên mobile, Bảng đầy đủ trên PC */
        <div className="bg-white rounded-[5px] border border-slate-200/80 shadow-xs overflow-hidden">
          <MobileAccordionList
            items={paginatedSchools}
            getKey={(s: any) => s.id || s._id}
            emptyText="Chưa có trường học nào"
            className="border-0 rounded-none"
            renderSummary={(s: any) => ({
              title: s.name,
              subtitle: s.address || 'Chưa cập nhật',
              badge: s.code ? (
                <span className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[10px] font-semibold text-slate-600">
                  {s.code}
                </span>
              ) : undefined,
            })}
            renderDetails={(s: any) => (
              <div className="space-y-2.5">
                {( (s.lat && s.lng) || s.website || s.facebook ) && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                    {s.lat && s.lng && (
                      <a
                        href={getGoogleMapsPlaceUrl(s)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-blue-600 hover:underline font-medium"
                      >
                        <MapPin className="w-3.5 h-3.5" />
                        <span>Google Maps</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    {s.website && (
                      <a
                        href={s.website.startsWith('http') ? s.website : `https://${s.website}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-blue-600 hover:underline inline-flex items-center gap-1 font-medium"
                      >
                        <Globe className="w-3.5 h-3.5" />
                        <span>Website</span>
                      </a>
                    )}
                    {s.facebook && (
                      <a
                        href={s.facebook.startsWith('http') ? s.facebook : `https://${s.facebook}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-indigo-600 hover:underline inline-flex items-center gap-1 font-medium"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Facebook</span>
                      </a>
                    )}
                  </div>
                )}
                <div className={`grid ${isAdmin ? 'grid-cols-3' : 'grid-cols-1'} gap-2 pt-0.5`}>
                  <button
                    type="button"
                    onClick={() => setSelectedSchoolForDetail(s)}
                    className="py-2 px-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-xs font-bold text-center transition cursor-pointer"
                  >
                    {isAdmin ? 'Xem nhanh' : 'Xem chi tiết'}
                  </button>
                  {isAdmin && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleOpenEditModal(s)}
                        className="py-2 px-2 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 rounded-lg text-xs font-bold text-center transition cursor-pointer"
                      >
                        Sửa
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSchool(s)}
                        className="py-2 px-2 bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 rounded-lg text-xs font-bold text-center transition cursor-pointer"
                      >
                        Xóa
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          />
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50/90 border-b border-slate-200/80 text-slate-500 font-bold uppercase tracking-wider text-[11px]">
                  <th className="py-3.5 px-4">Tên trường & Mã</th>
                  <th className="py-3.5 px-4 min-w-[260px]">Địa chỉ chi tiết</th>
                  <th className="py-3.5 px-4 min-w-[130px]">Bản đồ</th>
                  <th className="py-3.5 px-4">Website / Facebook</th>
                  <th className="py-3.5 px-4 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedSchools.map((s) => (
                  <tr
                    key={s.id || s._id}
                    className="hover:bg-blue-50/40 transition group"
                  >
                    <td className="py-3.5 px-4">
                      <div
                        onClick={() => setSelectedSchoolForDetail(s)}
                        className="flex items-center gap-3 cursor-pointer group/school-item"
                        title="Bấm để xem nhanh thông tin"
                      >
                        <div className="w-8 h-8 rounded-lg bg-blue-50 text-[#0f3b7d] group-hover/school-item:bg-[#0f3b7d] group-hover/school-item:text-white transition flex items-center justify-center shrink-0 font-bold">
                          <Building2 className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 group-hover/school-item:text-[#0f3b7d] text-sm leading-snug transition">
                            {s.name}
                          </p>
                          {s.code && (
                            <span className="inline-block mt-0.5 text-[10px] px-1.5 py-0.2 rounded bg-slate-100 font-mono text-slate-600 font-semibold">
                              {s.code}
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex items-start gap-1.5 text-slate-600 max-w-sm">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        <span className="line-clamp-2">{s.address || 'Chưa cập nhật'}</span>
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      {s.lat && s.lng ? (
                        <a
                          href={getGoogleMapsPlaceUrl(s)}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs text-blue-600 hover:text-blue-800 hover:underline inline-flex items-center gap-1 font-medium"
                        >
                          <MapPin className="w-3.5 h-3.5 shrink-0" />
                          <span>Google Maps</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        <span className="text-amber-600 italic text-[11px]">Chưa có vị trí</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      {s.website || s.facebook ? (
                        <div className="flex flex-col gap-1">
                          {s.website && (
                            <a
                              href={s.website.startsWith('http') ? s.website : `https://${s.website}`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-blue-600 hover:underline inline-flex items-center gap-1 font-medium truncate max-w-[140px]"
                            >
                              <Globe className="w-3 h-3 shrink-0" />
                              <span className="truncate">Website</span>
                            </a>
                          )}
                          {s.facebook && (
                            <a
                              href={s.facebook.startsWith('http') ? s.facebook : `https://${s.facebook}`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-indigo-600 hover:underline inline-flex items-center gap-1 font-medium truncate max-w-[140px]"
                            >
                              <ExternalLink className="w-3 h-3 shrink-0" />
                              <span className="truncate">Facebook</span>
                            </a>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400 italic text-[11px]">—</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={() => setSelectedSchoolForDetail(s)}
                          title="Xem thông tin chi tiết & lịch sử trường"
                          className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition cursor-pointer"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {isAdmin && (
                          <>
                            <button
                              onClick={() => handleOpenEditModal(s)}
                              title="Chỉnh sửa thông tin & tọa độ trường"
                              className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition cursor-pointer"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleDeleteSchool(s)}
                              title="Xóa trường này"
                              className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Phân trang góc dưới bên phải nếu quá 20 trường */}
      {totalPages > 1 && (
        <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-2">
          <div className="text-xs text-slate-500 font-medium">
            Trang <span className="font-bold text-slate-800">{currentPage}</span> / {totalPages} (Tổng {filteredSchools.length} trường)
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
              disabled={currentPage === 1}
              className="p-2 rounded-[5px] border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs cursor-pointer"
              title="Trang trước"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            {Array.from({ length: totalPages }, (_, i) => i + 1)
              .filter((page) => page === 1 || page === totalPages || Math.abs(page - currentPage) <= 1)
              .map((page, idx, arr) => {
                const prev = arr[idx - 1];
                return (
                  <div key={page} className="flex items-center gap-1">
                    {prev && page - prev > 1 && (
                      <span className="px-1 text-slate-400 text-xs">...</span>
                    )}
                    <button
                      type="button"
                      onClick={() => setCurrentPage(page)}
                      className={`min-w-[34px] h-[34px] px-2.5 rounded-[5px] text-xs font-bold transition cursor-pointer ${
                        currentPage === page
                          ? 'bg-[#0f3b7d] text-white shadow-2xs'
                          : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {page}
                    </button>
                  </div>
                );
              })}

            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
              disabled={currentPage === totalPages}
              className="p-2 rounded-[5px] border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs cursor-pointer"
              title="Trang sau"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Modal Thêm Trường Học Mới Với Google Maps Integration (Chỉ Admin) */}
      {isAdmin && isModalOpen && (
        <Portal>
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs overflow-y-auto">
            <div className="bg-white rounded-lg max-w-xl w-full p-6 shadow-2xl border border-slate-200 my-8 max-h-[90vh] overflow-y-auto animate-slide-up">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
                <div>
                  <h3 className="text-lg font-bold text-slate-900">
                    {editingSchool ? 'Chỉnh Sửa Trường Học & Tọa Độ' : 'Thêm Trường Học & Địa Điểm Mới'}
                  </h3>
                  <p className="hidden sm:block text-xs text-slate-500 mt-0.5">
                    {editingSchool
                      ? 'Cập nhật thông tin và tọa độ GPS trường học.'
                      : 'Nhập thông tin trường và lấy tọa độ từ Google Maps.'}
                  </p>
                </div>
                <button
                  onClick={() => setIsModalOpen(false)}
                  className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg transition hover:bg-slate-100 cursor-pointer text-lg leading-none"
                >
                  ✕
                </button>
              </div>

            <form onSubmit={handleSaveSchool} className="space-y-4">
              {/* KHỐI 1: TỌA ĐỘ MAP */}
              <div className="p-4 bg-gradient-to-br from-blue-50/80 to-indigo-50/50 border border-blue-200 rounded-[5px] space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-[#0f3b7d] uppercase tracking-wider flex items-center gap-1.5">
                    <Navigation className="w-4 h-4 text-blue-600" />
                    <span>Tọa độ Map</span>
                  </label>
                  <a
                    href="https://www.google.com/maps"
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-blue-600 hover:text-blue-800 hover:underline flex items-center gap-1 font-semibold"
                  >
                    <span>Mở Google Maps</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>

                <p className="text-[11px] text-slate-600">
                  Dán link Google Maps hoặc tọa độ (<code className="text-blue-700 bg-white px-1 rounded border border-blue-100 font-mono">10.9574, 106.8427</code>):
                </p>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={mapsLink}
                    onChange={(e) => setMapsLink(e.target.value)}
                    placeholder="Dán link Google Maps hoặc tọa độ..."
                    className="w-full min-w-0 sm:flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-[5px] focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f3b7d] outline-none font-mono"
                  />
                  <button
                    type="button"
                    onClick={handleExtractFromGoogleMaps}
                    disabled={isParsingLink || !mapsLink.trim()}
                    className="w-full sm:w-auto px-4 py-2 bg-[#0f3b7d] hover:bg-[#0c2f64] text-white text-xs font-semibold rounded-[5px] transition disabled:opacity-50 flex items-center justify-center gap-1.5 shrink-0 shadow-xs"
                  >
                    {isParsingLink ? (
                      <>
                        <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        <span>Đang lấy...</span>
                      </>
                    ) : (
                      <>
                        <Navigation className="w-3.5 h-3.5" />
                        <span>Lấy tọa độ</span>
                      </>
                    )}
                  </button>
                </div>

                {parseError && (
                  <div className="p-2.5 bg-red-50 border border-red-200/80 rounded-[5px] text-red-700 text-xs flex items-start gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{parseError}</span>
                  </div>
                )}

                {parseSuccess && (
                  <div className="p-2.5 bg-emerald-50 border border-emerald-200/80 rounded-[5px] text-emerald-800 text-xs flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                    <span>{parseSuccess}</span>
                  </div>
                )}

                {/* 2 trường hiển thị tọa độ đã trích xuất */}
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 uppercase mb-1">
                      Vĩ độ (Latitude) *
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={formData.lat}
                      onChange={(e) => setFormData({ ...formData, lat: e.target.value })}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:border-[#0f3b7d] outline-none font-mono font-bold text-slate-800"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 uppercase mb-1">
                      Kinh độ (Longitude) *
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={formData.lng}
                      onChange={(e) => setFormData({ ...formData, lng: e.target.value })}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:border-[#0f3b7d] outline-none font-mono font-bold text-slate-800"
                      required
                    />
                  </div>
                </div>
              </div>

              {/* KHỐI 2: THÔNG TIN TRƯỜNG HỌC / ĐỊA ĐIỂM */}
              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    Thông tin hồ sơ trường / địa điểm
                  </h4>
                  <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-[5px] border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, location_type: 'school' })}
                      className={`px-2.5 py-1 rounded-[4px] text-[11px] font-bold transition cursor-pointer ${
                        formData.location_type === 'school'
                          ? 'bg-[#0f3b7d] text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Trường học
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, location_type: 'other' })}
                      className={`px-2.5 py-1 rounded-[4px] text-[11px] font-bold transition cursor-pointer ${
                        formData.location_type === 'other'
                          ? 'bg-[#0f3b7d] text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Địa điểm khác
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Tên trường / địa điểm *
                    </label>
                    <input
                      type="text"
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-300 rounded-[5px] focus:bg-white focus:border-[#0f3b7d] outline-none"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Mã
                    </label>
                    <input
                      type="text"
                      value={formData.code}
                      onChange={(e) => setFormData({ ...formData, code: e.target.value })}
                      className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-300 rounded-[5px] focus:bg-white outline-none font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Địa chỉ chi tiết
                  </label>
                  <input
                    type="text"
                    value={formData.address}
                    onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                    className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-300 rounded-[5px] focus:bg-white outline-none"
                  />
                </div>

                {formData.location_type === 'school' && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Hiệu trưởng
                        </label>
                        <input
                          type="text"
                          value={formData.principal_name}
                          onChange={(e) => setFormData({ ...formData, principal_name: e.target.value })}
                          className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-300 rounded-[5px] focus:bg-white outline-none"
                          placeholder="Họ tên Hiệu trưởng"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Phó hiệu trưởng
                        </label>
                        <input
                          type="text"
                          value={formData.vice_principal_name}
                          onChange={(e) => setFormData({ ...formData, vice_principal_name: e.target.value })}
                          className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-300 rounded-[5px] focus:bg-white outline-none"
                          placeholder="Họ tên Phó hiệu trưởng"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Số điện thoại liên hệ
                        </label>
                        <input
                          type="text"
                          value={formData.contact_phone}
                          onChange={(e) => setFormData({ ...formData, contact_phone: e.target.value })}
                          className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-300 rounded-[5px] focus:bg-white outline-none"
                          placeholder="Nhập số điện thoại..."
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                          <Mail className="w-3.5 h-3.5 text-slate-400" />
                          <span>Email liên hệ</span>
                        </label>
                        <input
                          type="email"
                          value={formData.contact_email}
                          onChange={(e) => setFormData({ ...formData, contact_email: e.target.value })}
                          className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-300 rounded-[5px] focus:bg-white outline-none font-mono"
                          placeholder="c3.truong@dongnai.edu.vn"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Website trường
                        </label>
                        <input
                          type="text"
                          value={formData.website}
                          onChange={(e) => setFormData({ ...formData, website: e.target.value })}
                          className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-300 rounded-[5px] focus:bg-white outline-none"
                          placeholder="https://..."
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Facebook trường
                        </label>
                        <input
                          type="text"
                          value={formData.facebook}
                          onChange={(e) => setFormData({ ...formData, facebook: e.target.value })}
                          className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-300 rounded-[5px] focus:bg-white outline-none"
                          placeholder="https://facebook.com/..."
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="flex-1 py-2.5 px-4 rounded-[5px] border border-slate-300 text-slate-600 font-semibold text-xs hover:bg-slate-50"
                >
                  Hủy bỏ
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 px-4 rounded-[5px] bg-[#0f3b7d] text-white font-semibold text-xs hover:bg-[#0c2f64] flex items-center justify-center gap-1.5 shadow-sm"
                >
                  <Building2 className="w-4 h-4" />
                  <span>{editingSchool ? 'Lưu thay đổi' : 'Lưu trường học'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
        </Portal>
      )}
      {/* Modal Chi tiết & Lịch sử trường học (WaypointInfoModal) */}
      {selectedSchoolForDetail && (
        <WaypointInfoModal
          contextMode="school"
          readOnly={!isAdmin}
          waypoint={{
            id: selectedSchoolForDetail.id || selectedSchoolForDetail._id,
            school_id: selectedSchoolForDetail.id || selectedSchoolForDetail._id,
            name: selectedSchoolForDetail.name,
            address: selectedSchoolForDetail.address || null,
            lat: selectedSchoolForDetail.lat,
            lng: selectedSchoolForDetail.lng,
            type: 'SCHOOL',
            location_type: getLocationType(selectedSchoolForDetail),
            google_map_url: selectedSchoolForDetail.google_map_url || null,
            code: selectedSchoolForDetail.code || null,
            notes: selectedSchoolForDetail.notes || null,
            contact_name: null,
            contact_phone: selectedSchoolForDetail.contact_phone || null,
            contact_email: selectedSchoolForDetail.contact_email || null,
            google_place_id: null,
            is_visited: false,
            visit_order: 1,
            visited_at: null,
            created_at: selectedSchoolForDetail.created_at || new Date().toISOString(),
          }}
          isOpen={!!selectedSchoolForDetail}
          onClose={() => setSelectedSchoolForDetail(null)}
          onEditSchool={
            isAdmin
              ? (schoolId) => {
                  const found = schools.find((item) => (item.id || item._id) === schoolId) || selectedSchoolForDetail;
                  setSelectedSchoolForDetail(null);
                  if (found) {
                    handleOpenEditModal(found);
                  }
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
