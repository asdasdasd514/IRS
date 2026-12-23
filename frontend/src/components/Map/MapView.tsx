import { useEffect, useRef, Fragment } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, Circle, Tooltip, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Location, Waypoint, NextHopCandidate } from '../../types';
import {
  STREET_TILE_ATTRIBUTION,
  STREET_TILE_URL,
  VIETNAM_MAINLAND_BOUNDS,
  VIETNAM_MIN_ZOOM,
} from '../../utils/mapTiles';
import { calculateDistance } from '../../utils';

// Fix Leaflet default icon issue with Vite
import icon from 'leaflet/dist/images/marker-icon.png';
import iconShadow from 'leaflet/dist/images/marker-shadow.png';

const DefaultIcon = L.icon({
  iconUrl: icon,
  shadowUrl: iconShadow,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
});

L.Marker.prototype.options.icon = DefaultIcon;

// Custom marker icons
const createCustomIcon = (color: string, emoji: string) =>
  L.divIcon({
    html: `
      <div style="
        background: ${color};
        width: 36px;
        height: 36px;
        border-radius: 50% 50% 50% 0;
        transform: rotate(-45deg);
        border: 3px solid white;
        box-shadow: 0 2px 8px rgba(0,0,0,0.3);
        display: flex;
        align-items: center;
        justify-content: center;
      ">
        <span style="transform: rotate(45deg); font-size: 18px;">${emoji}</span>
      </div>
    `,
    className: 'custom-marker',
    iconSize: [36, 36],
    iconAnchor: [18, 36],
    popupAnchor: [0, -36],
  });

const icons = {
  current: createCustomIcon('#3B82F6', '📍'),
  school: createCustomIcon('#10B981', '🏫'),
  hq: createCustomIcon('#6B7280', '🏢'),
  restStop: createCustomIcon('#F59E0B', '☕'),
  recommended: createCustomIcon('#EF4444', '⭐'),
  visited: createCustomIcon('#9CA3AF', '✓'),
  tempPlace: createCustomIcon('#FF6B35', '🍽️'), // Temp marker for nearby places
};

interface MapViewProps {
  currentLocation: Location | null;
  waypoints: Waypoint[];
  recommended: NextHopCandidate | null;
  route?: { lat: number; lng: number }[];
  alternativeRoutes?: Array<{
    index: number;
    label: string;
    summary?: string;
    distance_text: string;
    duration_text: string;
    points: { lat: number; lng: number }[];
  }>;
  selectedRouteIndex?: number;
  onSelectRoute?: (index: number) => void;
  tripRoute?: { lat: number; lng: number }[];
  onWaypointClick?: (waypoint: Waypoint) => void;
  onNavigate?: (waypoint: Waypoint) => void;
  onCompleteRestStop?: (waypoint: Waypoint) => void;
  onRemoveRestStop?: (waypointId: string) => void;
  nearbyPlaces?: Array<{
    place_id: string;
    name: string;
    address: string;
    lat: number;
    lng: number;
    rating?: number;
    type?: string;
    dist_to_route_m?: number;
    dist_to_route_text?: string;
  }>;
  onAddPlaceToRoute?: (place: {
    place_id: string;
    name: string;
    address?: string;
    lat: number;
    lng: number;
    type?: string;
  }) => void;
}

// Component to auto-fit map bounds ONCE on load to avoid jitter
function AutoFitBounds({ locations }: { locations: Location[] }) {
  const map = useMap();
  const hasFittedRef = useRef(false);
  const prevCountRef = useRef(0);

  useEffect(() => {
    // Chỉ tự động zoom vừa khung nhìn một lần đầu tiên hoặc khi số lượng điểm thay đổi đáng kể
    if (locations.length > 0 && (!hasFittedRef.current || Math.abs(locations.length - prevCountRef.current) > 1)) {
      const timeoutId = setTimeout(() => {
        try {
          const bounds = L.latLngBounds(locations.map((loc) => [loc.lat, loc.lng]));
          if (map.getContainer()) {
            map.fitBounds(bounds, { 
              padding: [60, 60], 
              maxZoom: 13,
              animate: false
            });
            hasFittedRef.current = true;
            prevCountRef.current = locations.length;
          }
        } catch (error) {
          console.warn('Failed to fit bounds:', error);
        }
      }, 150);

      return () => clearTimeout(timeoutId);
    }
  }, [locations.length, map]);

  return null;
}

// Điều hướng êm dịu khi người dùng chủ động bấm "Về vị trí của tôi" hoặc bật "Bám theo GPS"
function PanToLocation({
  location,
  trigger,
  followGps = false,
  onUserDrag,
}: {
  location: Location | null;
  trigger?: number;
  followGps?: boolean;
  onUserDrag?: () => void;
}) {
  const map = useMap();

  useEffect(() => {
    if (!trigger || !location || !map.getContainer()) return;
    map.flyTo([location.lat, location.lng], Math.max(map.getZoom(), 15), { animate: true, duration: 0.7 });
  }, [trigger, map]);

  useEffect(() => {
    if (!followGps || !location || !map.getContainer()) return;
    map.panTo([location.lat, location.lng], { animate: true, duration: 0.5 });
  }, [followGps, location?.lat, location?.lng, map]);

  useEffect(() => {
    if (!followGps || !onUserDrag) return;
    const handleDragStart = () => onUserDrag();
    map.on('dragstart', handleDragStart);
    return () => {
      map.off('dragstart', handleDragStart);
    };
  }, [followGps, onUserDrag, map]);

  return null;
}

export function MapView({
  currentLocation,
  waypoints,
  recommended,
  route,
  alternativeRoutes = [],
  selectedRouteIndex = 0,
  onSelectRoute,
  tripRoute,
  onWaypointClick,
  onNavigate,
  onCompleteRestStop,
  onRemoveRestStop,
  centerTrigger,
  followGps = false,
  onUserDrag,
  nearbyPlaces = [],
  onAddPlaceToRoute,
}: MapViewProps & { centerTrigger?: number; followGps?: boolean; onUserDrag?: () => void }) {
  const center: [number, number] = currentLocation
    ? [currentLocation.lat, currentLocation.lng]
    : [10.8231, 106.6297]; // Default: Ho Chi Minh City

  // Collect all locations for auto-fit
  const allLocations: Location[] = [];
  if (currentLocation) allLocations.push(currentLocation);
  waypoints.forEach((wp) => allLocations.push({ lat: wp.lat, lng: wp.lng }));

  return (
    <MapContainer
      center={center}
      zoom={13}
      minZoom={VIETNAM_MIN_ZOOM}
      maxBounds={VIETNAM_MAINLAND_BOUNDS}
      maxBoundsViscosity={0.5}
      preferCanvas={true}
      zoomAnimation={true}
      fadeAnimation={false}
      style={{ width: '100%', height: '100%' }}
      className="rounded-lg shadow-lg"
    >
      {/* Street Map (CartoDB Voyager - sạch đường biên giới biển) */}
      <TileLayer
        attribution={STREET_TILE_ATTRIBUTION}
        url={STREET_TILE_URL}
        updateWhenIdle={true}
        updateWhenZooming={false}
        keepBuffer={2}
      />

      <AutoFitBounds locations={allLocations} />
      <PanToLocation
        location={currentLocation}
        trigger={centerTrigger}
        followGps={followGps}
        onUserDrag={onUserDrag}
      />

      {/* Current location */}
      {currentLocation && (
        <Marker position={[currentLocation.lat, currentLocation.lng]} icon={icons.current}>
          <Popup>
            <div className="text-center">
              <strong>📍 Vị trí của bạn</strong>
            </div>
          </Popup>
        </Marker>
      )}

      {/* Schools/Waypoints & Bán kính Check-in 30m */}
      {waypoints.map((waypoint) => {
        const isRecommended = recommended?.waypoint.id === waypoint.id;
        const isRestStop = waypoint.type === 'REST_STOP';
        
        // Chọn icon dựa trên type
        let baseIcon = icons.school;
        if (waypoint.type === 'HQ') baseIcon = icons.hq;
        else if (isRestStop) baseIcon = icons.restStop;
        
        const markerIcon = waypoint.is_visited
          ? icons.visited
          : isRecommended
          ? icons.recommended
          : baseIcon;

        const distanceToMe = currentLocation
          ? calculateDistance(currentLocation.lat, currentLocation.lng, waypoint.lat, waypoint.lng)
          : null;
        const isInsideCheckInRange = distanceToMe !== null && distanceToMe <= 200;

        return (
          <Fragment key={waypoint.id}>
            {/* Vòng tròn bán kính check-in 200m - Chỉ hiển thị cho trường học, KHÔNG hiển thị cho quán ăn */}
            {!waypoint.is_visited && !isRestStop && (
              <Circle
                center={[waypoint.lat, waypoint.lng]}
                radius={200}
                pathOptions={{
                  color: isInsideCheckInRange ? '#10B981' : '#3B82F6',
                  fillColor: isInsideCheckInRange ? '#10B981' : '#3B82F6',
                  fillOpacity: isInsideCheckInRange ? 0.35 : 0.12,
                  dashArray: isInsideCheckInRange ? undefined : '4, 4',
                  weight: isInsideCheckInRange ? 3 : 1.5,
                }}
              />
            )}

            <Marker
              position={[waypoint.lat, waypoint.lng]}
              icon={markerIcon}
              eventHandlers={{
                click: () => {
                  // Quán ăn không mở modal thông tin trường học
                  if (!isRestStop) {
                    onWaypointClick?.(waypoint);
                  }
                },
              }}
            >
              <Popup>
                <div className="min-w-[210px]">
                  <h3 className="font-bold text-base mb-1 text-slate-800">
                    {isRestStop && '🍽️ '}
                    {waypoint.name}
                  </h3>
                  {waypoint.address && (
                    <p className="text-xs text-slate-600 mb-2 leading-relaxed">{waypoint.address}</p>
                  )}

                  {isRestStop ? (
                    /* Thông tin và nút thao tác riêng biệt cho quán ăn (không có thông tin trường hay check-in) */
                    <div>
                      {waypoint.is_visited ? (
                        <div className="bg-emerald-50 text-emerald-700 px-2 py-1 rounded text-xs font-bold mb-2 flex items-center gap-1 border border-emerald-200">
                          ✓ Đã ghé quán xong
                        </div>
                      ) : (
                        <div className="bg-orange-50 text-orange-700 px-2 py-1 rounded text-xs font-bold mb-2 flex items-center gap-1 border border-orange-200">
                          {isRecommended ? '⭐ Quán ăn cần ghé tới ngay' : '🍽️ Điểm dừng ăn uống'}
                        </div>
                      )}

                      {!waypoint.is_visited && (
                        <div className="flex flex-col gap-1.5 mt-2 pt-2 border-t border-slate-100">
                          {onNavigate && (
                            <button
                              type="button"
                              onClick={() => onNavigate(waypoint)}
                              className="w-full py-1.5 px-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg flex items-center justify-center gap-1 transition shadow-xs"
                            >
                              🚀 Chỉ đường tới quán
                            </button>
                          )}
                          {onCompleteRestStop && (
                            <button
                              type="button"
                              onClick={() => onCompleteRestStop(waypoint)}
                              className="w-full py-1.5 px-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg flex items-center justify-center gap-1 transition shadow-xs"
                            >
                              ✓ Đã ghé quán xong
                            </button>
                          )}
                          {onRemoveRestStop && (
                            <button
                              type="button"
                              onClick={() => onRemoveRestStop(waypoint.id)}
                              className="w-full py-1 px-2 bg-slate-100 hover:bg-red-50 text-slate-600 hover:text-red-600 text-[11px] font-semibold rounded-lg flex items-center justify-center gap-1 transition"
                            >
                              ✕ Xóa khỏi tuyến đường
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    /* Thông tin trường học */
                    <div>
                      {isRecommended && (
                        <div className="bg-red-50 text-red-700 px-2 py-1 rounded text-xs font-bold mb-1.5 flex items-center gap-1 border border-red-200">
                          ⭐ Điểm đến ưu tiên tiếp theo
                        </div>
                      )}
                      {waypoint.is_visited ? (
                        <div className="bg-emerald-50 text-emerald-700 px-2 py-1 rounded text-xs font-bold mb-1.5 flex items-center gap-1 border border-emerald-200">
                          ✓ Đã check-in hoàn tất
                        </div>
                      ) : (
                        <div className={`px-2 py-1 rounded text-xs font-semibold mb-1.5 border ${
                          isInsideCheckInRange
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-300 animate-pulse'
                            : 'bg-blue-50 text-blue-700 border-blue-200'
                        }`}>
                          📍 Bán kính check-in: 200m {distanceToMe !== null ? `(Hiện tại: ~${Math.round(distanceToMe)}m)` : ''}
                        </div>
                      )}
                      {waypoint.contact_name && (
                        <p className="text-xs mt-1 text-slate-700">
                          <strong>Liên hệ:</strong> {waypoint.contact_name}
                        </p>
                      )}
                      {waypoint.contact_phone && (
                        <p className="text-xs text-slate-700">
                          <strong>SĐT:</strong> {waypoint.contact_phone}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </Popup>
            </Marker>
          </Fragment>
        );
      })}

      {/* Tuyến đường tổng thể của chuyến đi (Làm nền định hướng) */}
      {tripRoute && tripRoute.length > 1 && (
        <Polyline
          positions={tripRoute.map((p: any) => [p.lat, p.lng])}
          color="#64748B"
          weight={4}
          opacity={0.4}
          dashArray="6, 8"
        />
      )}

      {/* Các tuyến đường thay thế cho chặng đang đi (Click trực tiếp trên bản đồ để đổi tuyến né kẹt xe) */}
      {alternativeRoutes
        .filter((alt) => alt.index !== selectedRouteIndex && alt.points && alt.points.length > 1)
        .map((alt) => (
          <Polyline
            key={`alt-route-${alt.index}`}
            positions={alt.points.map((point) => [point.lat, point.lng])}
            color="#64748B"
            weight={6}
            opacity={0.55}
            eventHandlers={{
              click: () => onSelectRoute?.(alt.index),
            }}
          >
            <Tooltip sticky direction="top" opacity={0.95}>
              <div className="text-xs font-semibold text-slate-800">
                {alt.label}
                {alt.summary ? ` · ${alt.summary}` : ''}
                <span className="ml-1.5 text-slate-500">
                  ({alt.distance_text} · {alt.duration_text})
                </span>
              </div>
            </Tooltip>
          </Polyline>
        ))}

      {/* Tuyến đường dẫn đến điểm tiếp theo (Active Navigation Leg - Đường dẫn trực quan 2 lớp) */}
      {route && route.length > 1 && (
        <>
          {/* Lớp viền phát sáng */}
          <Polyline
            positions={route.map((point) => [point.lat, point.lng])}
            color="#60A5FA"
            weight={9}
            opacity={0.5}
          />
          {/* Lớp dẫn đường chính */}
          <Polyline
            positions={route.map((point) => [point.lat, point.lng])}
            color="#1D4ED8"
            weight={5}
            opacity={1}
          />
        </>
      )}

      {/* Nearby places (temp markers) */}
      {nearbyPlaces.map((place) => (
        <Marker
          key={place.place_id}
          position={[place.lat, place.lng]}
          icon={icons.tempPlace}
        >
          <Popup>
            <div className="min-w-[200px]">
              <h3 className="font-bold text-lg mb-1">{place.name}</h3>
              {place.address && (
                <p className="text-sm text-gray-600 mb-2">{place.address}</p>
              )}
              {place.rating && (
                <p className="text-sm mb-1">
                  ⭐ {place.rating}/5
                </p>
              )}
              {place.type && (
                <p className="text-xs text-gray-500 mb-2">
                  {place.type}
                </p>
              )}
              {place.dist_to_route_text ? (
                <div className="bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-1 rounded text-xs font-semibold mb-2 flex items-center gap-1">
                  🚗 {place.dist_to_route_text}
                </div>
              ) : (
                <div className="bg-orange-100 text-orange-700 px-2 py-1 rounded text-xs font-medium mb-2">
                  🍽️ Điểm bán đồ ăn gần đây
                </div>
              )}
              <div className="flex flex-col gap-1.5 mt-2">
                {onAddPlaceToRoute && (
                  <button
                    onClick={() => onAddPlaceToRoute(place)}
                    className="w-full bg-emerald-600 text-white px-3 py-1.5 rounded text-xs font-semibold hover:bg-emerald-700 flex items-center justify-center gap-1 transition shadow-sm"
                  >
                    ➕ Thêm vào tuyến đường
                  </button>
                )}
                <button
                  onClick={() => {
                    const url = `https://www.google.com/maps/dir/?api=1&destination=${place.lat},${place.lng}&travelmode=driving`;
                    window.open(url, '_blank');
                  }}
                  className="w-full bg-blue-600 text-white px-3 py-1.5 rounded text-xs font-semibold hover:bg-blue-700 flex items-center justify-center gap-1 transition"
                >
                  Chỉ đường tới quán
                </button>
              </div>
            </div>
          </Popup>
        </Marker>
      ))}
    </MapContainer>
  );
}
