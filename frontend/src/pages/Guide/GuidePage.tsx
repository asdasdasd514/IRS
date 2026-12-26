import { useState } from 'react';
import {
  Compass,
  Map,
  Route,
  FileSpreadsheet,
  Users,
  HelpCircle,
  ShieldCheck,
  Navigation,
  MessageCircle,
  Building2,
  Wrench,
  RefreshCw,
  X,
  ZoomIn,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

interface GuideItem {
  label: string;
  desc: string;
}

interface GuideSectionData {
  title: string;
  subtitle: string;
  icon: any;
  accent: string;
  image?: string;
  imageCaption?: string;
  items: GuideItem[];
}

const ADMIN_SECTIONS: GuideSectionData[] = [
  {
    title: 'Tổng quan & Địa điểm',
    subtitle: 'Theo dõi chỉ số nhanh và quản lý danh bạ trường THPT',
    icon: Map,
    accent: 'bg-blue-50 text-[#0f3b7d] border-blue-100',
    items: [
      { label: 'Bảng điều khiển', desc: 'Xem nhanh chiến dịch đang chạy, top ngành quan tâm và lịch sử ghé thăm gần đây.' },
      { label: 'Bản đồ & Địa điểm', desc: 'Thêm, sửa thông tin trường THPT, tọa độ GPS và quan sát vị trí trên bản đồ chuẩn hoặc vệ tinh.' },
      { label: 'Trợ giúp (?)', desc: 'Bấm nút tròn (?) ở góc trên bên phải để mở lại hướng dẫn này bất cứ lúc nào.' },
    ],
  },
  {
    title: 'Lộ trình & Chiến dịch',
    subtitle: 'Tạo tuyến mẫu và lên lịch triển khai theo ngày',
    icon: Compass,
    accent: 'bg-sky-50 text-sky-700 border-sky-100',
    image: '/guide/admin_campaign_desktop.png',
    imageCaption: 'Giao diện quản lý Chiến dịch trên máy tính',
    items: [
      { label: 'Tab Lộ trình', desc: 'Chọn điểm xuất phát và các trường THPT để hệ thống tự tính đường đi tối ưu.' },
      { label: 'Tab Chiến dịch', desc: 'Chọn Lộ trình có sẵn rồi chọn ngày triển khai (phân bổ thành viên là tùy chọn, không bắt buộc).' },
      { label: 'Khảo sát', desc: 'Gắn Google Form hoặc tạo mã QR khảo sát trực tiếp trên từng chiến dịch.' },
    ],
  },
  {
    title: 'Cấp tài khoản nhân sự',
    subtitle: 'Tạo tài khoản 1 bước và gửi link tự đặt mật khẩu qua Email',
    icon: Users,
    accent: 'bg-emerald-50 text-emerald-700 border-emerald-100',
    items: [
      { label: 'Thông tin tối giản', desc: 'Chỉ cần nhập Họ tên, Tên đăng nhập, Email và Vai trò (Admin hoặc CTV).' },
      { label: 'Gửi Email tự động', desc: 'Hệ thống gửi link tự đặt mật khẩu (hiệu lực 48h) kèm file hướng dẫn CTV, có sẵn nút Copy link dự phòng.' },
    ],
  },
  {
    title: 'Zalo Bot & Hộp thư',
    subtitle: 'Tư vấn tự động, lọc tin theo khảo sát & cập nhật real-time',
    icon: MessageCircle,
    accent: 'bg-amber-50 text-amber-700 border-amber-100',
    image: '/guide/admin_zalo_desktop.png',
    imageCaption: 'Giao diện Quản lý Zalo Bot trên máy tính',
    items: [
      { label: 'Lọc theo khảo sát', desc: 'Chỉ nhận tin nhắn từ người có trong danh sách khảo sát để tránh lẫn tin riêng tư.' },
      { label: 'Tin mới tức thì', desc: 'Badge đỏ báo số tin chưa đọc cập nhật ngay trên Sidebar (máy tính) và nút Thêm (điện thoại).' },
      { label: 'Đổi tên đồng bộ', desc: 'Bấm biểu tượng bút cạnh tên học sinh để sửa tên và đồng bộ biệt danh sang app Zalo.' },
    ],
  },
  {
    title: 'Báo cáo & Xuất dữ liệu',
    subtitle: 'Tổng hợp kết quả tuyển sinh theo đợt hoặc toàn chiến dịch',
    icon: FileSpreadsheet,
    accent: 'bg-teal-50 text-teal-700 border-teal-100',
    items: [
      { label: 'Chế độ xem linh hoạt', desc: 'Chuyển đổi nhanh giữa Báo cáo Tổng hợp toàn chiến dịch và chi tiết từng Đợt.' },
      { label: 'Xuất Google Sheets / Excel', desc: 'Bấm "Mở Google Sheets" để đẩy lên Drive hoặc "Xuất Excel" để tải file (.xlsx).' },
    ],
  },
];

const STAFF_SECTIONS: GuideSectionData[] = [
  {
    title: 'Làm quen & Xem tổng quan',
    subtitle: 'Nắm thông tin nhanh trước khi xuất phát',
    icon: Building2,
    accent: 'bg-blue-50 text-[#0f3b7d] border-blue-100',
    items: [
      { label: 'Tổng quan & Bản đồ', desc: 'Xem nhanh chiến dịch đang chạy, tiến độ thu phiếu và tra cứu vị trí các trường THPT.' },
      { label: 'Trợ giúp (?)', desc: 'Bấm nút tròn (?) góc trên bên phải để mở lại hướng dẫn này bất cứ lúc nào.' },
    ],
  },
  {
    title: 'Chọn Chiến dịch & Vào công tác',
    subtitle: 'Mở bản đồ dẫn đường theo ngày',
    icon: Route,
    accent: 'bg-indigo-50 text-indigo-700 border-indigo-100',
    image: '/guide/ctv_deploy.png',
    imageCaption: 'Màn hình Triển khai trên điện thoại',
    items: [
      { label: 'Tab Triển khai', desc: 'Hiển thị toàn bộ chiến dịch đang mở theo ngày để CTV chủ động vào làm việc.' },
      { label: 'Vào công tác', desc: 'Chọn đúng chuyến đi của ngày hôm nay và bấm "Vào công tác" để mở bản đồ thực địa.' },
      { label: 'Xem trước', desc: 'Bấm "Bản đồ" trên thẻ nếu muốn xem trước danh sách điểm dừng.' },
    ],
  },
  {
    title: 'Dẫn đường, Auto Check-in & Công cụ nhanh',
    subtitle: 'Di chuyển thực địa và thao tác gọn tại trường',
    icon: Navigation,
    accent: 'bg-emerald-50 text-emerald-700 border-emerald-100',
    items: [
      { label: 'Chọn tuyến (1, 2, 3) & Chỉ đường', desc: 'Bấm nút tròn 1 (tối ưu), 2, 3 phía trên khung lộ trình rồi bấm "Chỉ đường" để mở Google Maps.' },
      { label: 'Auto Check-in (200m)', desc: 'Vào bán kính 200m quanh trường hệ thống tự động Check-in (hoặc bấm nút Check-in thủ công).' },
      { label: 'Công cụ bên phải bản đồ', desc: 'Mở nhanh Mã QR khảo sát, viết Ghi chú nhanh hoặc Tìm quán ăn sát tuyến đường (≤ 250m).' },
    ],
  },
  {
    title: 'Đổi tuyến & Tạo đợt mới',
    subtitle: 'Xử lý phát sinh khi đang triển khai ngoài thực địa',
    icon: RefreshCw,
    accent: 'bg-sky-50 text-sky-700 border-sky-100',
    image: '/guide/ctv_menu_trip.png',
    imageCaption: 'Menu (☰) trong bản đồ triển khai: Sửa chuyến đi & Chuyến đi mới',
    items: [
      { label: 'Tính lại lộ trình', desc: 'Bấm nút xoay tròn bên phải bản đồ để tính lại đường đi tối ưu từ vị trí hiện tại.' },
      { label: 'Đổi tuyến / Sửa chuyến đi', desc: 'Mở menu (☰) góc trên phải -> chọn "Sửa chuyến đi" để thêm, xóa hoặc sắp xếp lại điểm trường.' },
      { label: 'Tạo chuyến đi đợt mới', desc: 'Sau khi hoàn thành chuyến đi, mở menu (☰) -> chọn "Chuyến đi mới" để tạo đợt kế tiếp theo lộ trình này mà vẫn giữ nguyên 100% dữ liệu đợt cũ.' },
    ],
  },
  {
    title: 'Khảo sát & Báo cáo Excel',
    subtitle: 'Theo dõi kết quả và tổng kết chuyến đi',
    icon: Wrench,
    accent: 'bg-teal-50 text-teal-700 border-teal-100',
    image: '/guide/ctv_reports.png',
    imageCaption: 'Màn hình Báo cáo & Xuất Excel trên điện thoại',
    items: [
      { label: 'Theo dõi thực địa', desc: 'Vào menu Thêm để xem Phiếu khảo sát, Ghi chú thực địa và Lịch sử tham quan.' },
      { label: 'Hoàn thành & Xuất báo cáo', desc: 'Check-in xong các trường thì bấm "Hoàn thành" hoặc mở mục Báo cáo để bấm "Xuất Excel".' },
    ],
  },
];

export function GuidePage() {
  const user = useAppStore((state) => state.user);
  const isAdmin = user?.role === 'admin' || user?.is_admin;
  const sections = isAdmin ? ADMIN_SECTIONS : STAFF_SECTIONS;
  const [zoomImg, setZoomImg] = useState<{ src: string; caption: string } | null>(null);

  return (
    <div className="p-2.5 sm:p-6 lg:p-8 max-w-4xl mx-auto pb-12">
      {/* Khung 1 trang thống nhất, gọn gàng trên cả PC và điện thoại */}
      <div className="bg-white rounded-[10px] border border-slate-200/90 shadow-xs overflow-hidden">
        {/* Header */}
        <div className="px-4 py-4 sm:px-6 sm:py-5 bg-slate-50/70 border-b border-slate-200/80 flex items-center gap-3.5">
          <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-[#0f3b7d] text-white flex items-center justify-center shrink-0">
            <HelpCircle className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-sm sm:text-lg font-bold text-slate-900">
                {isAdmin ? 'Hướng dẫn sử dụng — Quản trị viên' : 'Hướng dẫn sử dụng — CTV'}
              </h1>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-[#0f3b7d] border border-blue-200 text-[10px] sm:text-[11px] font-bold">
                <ShieldCheck className="w-3 h-3" />
                {isAdmin ? 'Admin' : 'CTV'}
              </span>
            </div>
            <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">
              {isAdmin
                ? 'Tài liệu tóm tắt quy trình quản lý trên máy tính. Bấm vào ảnh để phóng to.'
                : 'Tài liệu tóm tắt quy trình đi thực địa trên điện thoại. Bấm vào ảnh để phóng to.'}
            </p>
          </div>
        </div>

        {/* Danh sách các mục trong cùng 1 trang */}
        <div className="divide-y divide-slate-100">
          {sections.map((sec, idx) => {
            const Icon = sec.icon;
            return (
              <div
                key={sec.title}
                className={`p-4 sm:p-6 ${
                  sec.image ? 'grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-5 items-center' : 'space-y-3'
                }`}
              >
                <div className={sec.image ? 'md:col-span-7 space-y-2.5' : 'space-y-2.5'}>
                  <div className="flex items-start gap-2.5">
                    <div className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${sec.accent}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm sm:text-[15px] font-bold text-slate-900 leading-snug">
                        {idx + 1}. {sec.title}
                      </h2>
                      <p className="text-[11px] text-slate-500 mt-0.5">{sec.subtitle}</p>
                    </div>
                  </div>

                  <ul className="space-y-2 text-xs sm:text-[13px] text-slate-600 leading-relaxed pl-1">
                    {sec.items.map((item) => (
                      <li key={item.label} className="flex items-start gap-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#0f3b7d] mt-2 shrink-0" />
                        <div>
                          <span className="font-bold text-slate-800">{item.label}: </span>
                          <span>{item.desc}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                {sec.image && (
                  <div
                    onClick={() => setZoomImg({ src: sec.image!, caption: sec.imageCaption || sec.title })}
                    className="md:col-span-5 bg-slate-50 border border-slate-200/90 rounded-lg p-2.5 flex flex-col items-center gap-1.5 cursor-pointer group hover:border-blue-300 transition"
                  >
                    <div className="relative flex justify-center w-full">
                      <img
                        src={sec.image}
                        alt={sec.imageCaption || sec.title}
                        className="max-h-64 w-auto rounded-md border border-slate-200 shadow-xs object-contain bg-white"
                      />
                      <span className="absolute bottom-1.5 right-1.5 bg-slate-900/75 text-white text-[10px] font-semibold px-2 py-0.5 rounded flex items-center gap-1 opacity-90 group-hover:opacity-100">
                        <ZoomIn className="w-3 h-3" />
                        Phóng to
                      </span>
                    </div>
                    {sec.imageCaption && (
                      <span className="text-[11px] text-slate-500 font-medium text-center">{sec.imageCaption}</span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Lightbox Modal */}
      {zoomImg && (
        <div
          className="fixed inset-0 z-[9999] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setZoomImg(null)}
        >
          <div className="relative max-w-4xl w-full flex flex-col items-center gap-2" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setZoomImg(null)}
              className="self-end p-2 rounded-full bg-white/15 hover:bg-white/25 text-white cursor-pointer"
              title="Đóng"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={zoomImg.src}
              alt={zoomImg.caption}
              className="max-h-[82dvh] w-auto rounded-lg shadow-2xl border border-white/20 bg-white"
            />
            <p className="text-xs text-white/90 font-medium">{zoomImg.caption}</p>
          </div>
        </div>
      )}
    </div>
  );
}

export default GuidePage;
