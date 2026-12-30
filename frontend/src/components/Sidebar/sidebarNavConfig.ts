import {
  LayoutDashboard,
  Map,
  Compass,
  Building2,
  Users,
  ClipboardList,
  ClipboardCheck,
  Settings,
  Route,
  FileSpreadsheet,
  StickyNote,
  History,
  MessageCircle,
  LucideIcon
} from 'lucide-react';
import { UserRole } from '../../types';

export interface NavItemConfig {
  id: string;
  label: string;
  path: string;
  icon: LucideIcon;
  badge?: string | number;
  roles: UserRole[]; // Phân quyền: vai trò nào được thấy mục này
}

export interface NavGroupConfig {
  id: string;
  title: string;
  items: NavItemConfig[];
}

export const NAV_GROUPS: NavGroupConfig[] = [
  {
    id: 'overview',
    title: 'Tổng quan',
    items: [
      {
        id: 'dashboard',
        label: 'Bảng điều khiển',
        path: '/admin/dashboard',
        icon: LayoutDashboard,
        roles: ['admin', 'staff'],
      },
      {
        id: 'map',
        label: 'Bản đồ',
        path: '/admin/map',
        icon: Map,
        roles: ['admin', 'staff'],
      },
      {
        id: 'staff-campaigns',
        label: 'Triển khai chiến dịch',
        path: '/staff/campaigns',
        icon: Route,
        roles: ['admin', 'staff'],
      },
      {
        id: 'reports',
        label: 'Báo cáo',
        path: '/reports',
        icon: FileSpreadsheet,
        roles: ['admin', 'staff'],
      },
    ],
  },
  {
    id: 'management',
    title: 'Quản lý',
    items: [
      {
        id: 'campaigns',
        label: 'Chiến dịch',
        path: '/admin/campaigns',
        icon: Compass,
        roles: ['admin'],
      },
      {
        id: 'locations',
        label: 'Địa điểm',
        path: '/admin/locations',
        icon: Building2,
        roles: ['admin', 'staff'],
      },
      {
        id: 'accounts',
        label: 'Tài khoản',
        path: '/admin/members',
        icon: Users,
        roles: ['admin'],
      },
    ],
  },
  {
    id: 'field',
    title: 'Thực địa',
    items: [
      {
        id: 'surveys',
        label: 'Phiếu khảo sát',
        path: '/admin/surveys',
        icon: ClipboardCheck,
        roles: ['admin', 'staff'],
      },
      {
        id: 'notes',
        label: 'Ghi chú thực địa',
        path: '/admin/notes',
        icon: StickyNote,
        roles: ['admin', 'staff'],
      },
      {
        id: 'visits',
        label: 'Lịch sử tham quan',
        path: '/admin/visits',
        icon: History,
        roles: ['admin', 'staff'],
      },
    ],
  },
  {
    id: 'system',
    title: 'Hệ thống',
    items: [
      {
        id: 'logs',
        label: 'Nhật ký hệ thống',
        path: '/admin/logs',
        icon: ClipboardList,
        roles: ['admin'],
      },
      {
        id: 'zalo-bot',
        label: 'Zalo Bot',
        path: '/admin/zalo',
        icon: MessageCircle,
        roles: ['admin'],
      },
    ],
  },
];

export const MAIN_NAV_ITEMS: NavItemConfig[] = NAV_GROUPS.flatMap((group) => group.items);

export const BOTTOM_NAV_ITEMS: NavItemConfig[] = [
  {
    id: 'settings',
    label: 'Cài đặt',
    path: '/admin/settings',
    icon: Settings,
    roles: ['admin', 'staff'],
  },
];
