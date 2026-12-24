/**
 * Cấu hình lớp bản đồ đường phố mới nhất tại Việt Nam (Google Maps localized hl=vi&gl=VN)
 * và giới hạn vùng đất liền Việt Nam.
 * Hiển thị tên đường tiếng Việt mới nhất, không có đường biên giới biển tím hay đường lưỡi bò.
 */
export const STREET_TILE_URL =
  'https://mt1.google.com/vt/lyrs=m&hl=vi&gl=VN&scale=2&x={x}&y={y}&z={z}';

export const STREET_TILE_ATTRIBUTION = '&copy; Google Maps';

export const VIETNAM_MAINLAND_BOUNDS: [[number, number], [number, number]] = [
  [8.4, 102.0],
  [23.4, 109.8],
];

export const VIETNAM_MIN_ZOOM = 7;
