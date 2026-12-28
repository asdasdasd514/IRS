import axios from 'axios';
import type {
  Trip,
  TripListItem,
  CreateTripInput,
  Waypoint,
  CreateWaypointInput,
  NextHopRequest,
  NextHopResponse,
  CheckInRequest,
  CheckInResponse,
  Report,
  ReportListItem,
  User,
  LoginResponse,
  RegisterInput,
  SystemLog,
  SystemLogListResponse,
  FieldNote,
  NotesListResponse,
  VisitsListResponse,
} from '../types';

// Auto-detect API URL based on browser location
const getApiBaseUrl = () => {
  const envUrl = import.meta.env.VITE_API_URL;
  if (envUrl && envUrl !== '') {
    return envUrl;
  }

  // Auto-detect from window location
  const { protocol, hostname, origin } = window.location;
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return `${protocol}//${hostname}:8000/api`;
  }
  return `${origin}/api`;
};

const API_BASE_URL = getApiBaseUrl();

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Add token to requests
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Handle 401 Unauthorized (expired/invalid JWT) safely without redirect loops
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status;
    const reqUrl = String(error?.config?.url || '');
    if (
      status === 401 &&
      !reqUrl.includes('/auth/login') &&
      !reqUrl.includes('/surveys/public') &&
      localStorage.getItem('token')
    ) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      if (window.location.pathname !== '/login' && !window.location.pathname.startsWith('/survey/')) {
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

// Auth API
export const authApi = {
  login: async (usernameOrEmail: string, password: string): Promise<LoginResponse> => {
    const { data } = await axios.post(`${API_BASE_URL}/auth/login`, {
      username: usernameOrEmail,
      password: password,
    });
    return data;
  },

  register: async (input: RegisterInput): Promise<LoginResponse> => {
    const { data } = await axios.post(`${API_BASE_URL}/auth/register`, input);
    return data;
  },

  getMe: async (): Promise<User> => {
    const token = localStorage.getItem('token');
    const { data } = await axios.get(`${API_BASE_URL}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return data;
  },

  createUser: async (userData: {
    username: string;
    password?: string;
    email?: string;
    full_name?: string;
    phone?: string;
    position?: string;
    role?: 'admin' | 'staff';
  }): Promise<User & { setup_link?: string; email_sent?: boolean; email_message?: string }> => {
    const token = localStorage.getItem('token');
    const { data } = await axios.post(
      `${API_BASE_URL}/users`,
      userData,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    return data;
  },

  verifySetupToken: async (token: string): Promise<{ valid: boolean; username?: string; email?: string; full_name?: string }> => {
    const { data } = await axios.get(`${API_BASE_URL}/auth/verify-setup-token`, {
      params: { token },
    });
    return data;
  },

  setPasswordByToken: async (token: string, new_password: string): Promise<{ message: string }> => {
    const { data } = await axios.post(`${API_BASE_URL}/auth/set-password`, {
      token,
      new_password,
    });
    return data;
  },

  listUsers: async (params?: { role?: string; search?: string; limit?: number; skip?: number }): Promise<User[]> => {
    const token = localStorage.getItem('token');
    const { data } = await axios.get(`${API_BASE_URL}/users`, {
      headers: { Authorization: `Bearer ${token}` },
      params,
    });
    return data;
  },

  updateUser: async (userId: string, updateData: Partial<User> & { password?: string }): Promise<User> => {
    const token = localStorage.getItem('token');
    const { data } = await axios.patch(`${API_BASE_URL}/users/${userId}`, updateData, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return data;
  },

  deleteUser: async (userId: string): Promise<any> => {
    const token = localStorage.getItem('token');
    const { data } = await axios.delete(`${API_BASE_URL}/users/${userId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return data;
  },
  sendResetPasswordLink: async (
    userId: string
  ): Promise<{ success: boolean; email: string; setup_link: string; email_sent: boolean; email_message: string }> => {
    const token = localStorage.getItem('token');
    const { data } = await axios.post(
      `${API_BASE_URL}/users/${userId}/reset-password-link`,
      {},
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    return data;
  },
  changePassword: async (current_password: string, new_password: string): Promise<{ success: boolean; message: string }> => {
    const token = localStorage.getItem('token');
    const { data } = await axios.post(
      `${API_BASE_URL}/auth/change-password`,
      { current_password, new_password },
      { headers: { Authorization: `Bearer ${token}` } }
    );
    return data;
  },

  updateProfile: async (profileData: {
    full_name?: string;
    email?: string;
    phone?: string;
    avatar_url?: string;
  }): Promise<User> => {
    const token = localStorage.getItem('token');
    const { data } = await axios.put(
      `${API_BASE_URL}/auth/profile`,
      profileData,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    return data;
  },
};

// System & Cache API
export const systemApi = {
  getHealth: async (): Promise<{ status: string; database: string }> => {
    const rootUrl = API_BASE_URL.replace(/\/api$/, '');
    const { data } = await axios.get(`${rootUrl}/health`);
    return data;
  },
  getCacheStats: async (): Promise<any> => {
    const { data } = await axios.get(`${API_BASE_URL}/cache/stats`);
    return data;
  },
  clearCache: async (): Promise<{ status: string; message: string }> => {
    const { data } = await axios.post(`${API_BASE_URL}/cache/clear`);
    return data;
  },
};


// Upload API
export const uploadApi = {
  // Upload images to database for a visit log
  uploadImages: async (visitLogId: string, files: File[]): Promise<string[]> => {
    const formData = new FormData();
    files.forEach(file => formData.append('files', file));

    const { data } = await api.post(
      `/upload/images/${visitLogId}`,
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
      }
    );

    return data.image_ids;
  },

  // Get image URL by ID
  getImageUrl: (imageId: string): string => {
    return `${API_BASE_URL}/upload/images/${imageId}`;
  },

  // Delete image
  deleteImage: async (imageId: string): Promise<void> => {
    await api.delete(`/upload/images/${imageId}`);
  },
};

// Trip APIs
export const tripApi = {
  // Get all trips
  getTrips: async (status?: string): Promise<TripListItem[]> => {
    const params = status ? { status } : {};
    const { data } = await api.get('/trips', { params });
    return data;
  },

  // Get single trip
  getTrip: async (tripId: string): Promise<Trip> => {
    const { data } = await api.get(`/trips/${tripId}`);
    return data;
  },

  // Create trip
  createTrip: async (input: CreateTripInput): Promise<Trip> => {
    const { data } = await api.post('/trips', input);
    return data;
  },

  // Update trip
  updateTrip: async (tripId: string, input: Partial<CreateTripInput>): Promise<Trip> => {
    const { data } = await api.patch(`/trips/${tripId}`, input);
    return data;
  },

  // Delete trip
  deleteTrip: async (tripId: string): Promise<void> => {
    await api.delete(`/trips/${tripId}`);
  },

  // Add waypoint
  addWaypoint: async (tripId: string, input: CreateWaypointInput): Promise<Waypoint> => {
    const { data } = await api.post(`/trips/${tripId}/waypoints`, input);
    return data;
  },

  // Update waypoint
  updateWaypoint: async (
    tripId: string,
    waypointId: string,
    input: Partial<CreateWaypointInput & { is_visited?: boolean }>
  ): Promise<Waypoint> => {
    const { data } = await api.patch(`/trips/${tripId}/waypoints/${waypointId}`, input);
    return data;
  },

  // Delete waypoint
  deleteWaypoint: async (tripId: string, waypointId: string): Promise<void> => {
    await api.delete(`/trips/${tripId}/waypoints/${waypointId}`);
  },

  // Get next hop recommendation
  getNextHop: async (tripId: string, request: NextHopRequest): Promise<NextHopResponse> => {
    const { data } = await api.post(`/trips/${tripId}/next-hop`, request);
    return data;
  },

  // Check-in at waypoint
  checkIn: async (tripId: string, request: CheckInRequest): Promise<CheckInResponse> => {
    const { data } = await api.post(`/trips/${tripId}/check-in`, request);
    return data;
  },

  // Undo check-in at waypoint
  undoCheckIn: async (tripId: string, waypointId: string): Promise<CheckInResponse> => {
    const { data } = await api.post(`/trips/${tripId}/undo-check-in`, null, {
      params: { waypoint_id: waypointId }
    });
    return data;
  },

  // Reset day (start from current location)
  resetDay: async (tripId: string, currentLat?: number, currentLng?: number): Promise<Trip> => {
    const params: Record<string, number> = {};
    if (currentLat) params.current_lat = currentLat;
    if (currentLng) params.current_lng = currentLng;
    const { data } = await api.post(`/trips/${tripId}/reset-day`, null, { params });
    return data;
  },

  // Get directions (for drawing route)
  getDirections: async (
    tripId: string,
    originLat: number,
    originLng: number,
    destLat: number,
    destLng: number
  ): Promise<{
    polyline?: string;
    route_geometry?: number[][];
    duration_text?: string;
    distance_text?: string;
    summary?: string;
    routes?: Array<{
      index: number;
      label: string;
      summary?: string;
      distance_meters: number;
      distance_text: string;
      duration_seconds: number;
      duration_text: string;
      route_geometry: number[][];
      polyline?: string;
      is_recommended?: boolean;
    }>;
  } | null> => {
    try {
      const { data } = await api.get(`/trips/${tripId}/directions`, {
        params: {
          origin_lat: originLat,
          origin_lng: originLng,
          dest_lat: destLat,
          dest_lng: destLng,
        },
      });
      return data;
    } catch {
      return null;
    }
  },

  // Search nearby places (restaurants, hotels, etc.)
  searchNearbyPlaces: async (
    lat: number,
    lng: number,
    query: string = 'quán ăn nhà hàng khách sạn',
    radius: number = 5000
  ): Promise<{
    success: boolean;
    total: number;
    places: Array<{
      place_id: string;
      name: string;
      address: string;
      lat: number;
      lng: number;
      rating?: number;
      reviews?: number;
      type?: string;
      price?: string;
      thumbnail?: string;
    }>;
  }> => {
    const { data } = await api.get('/trips/search-nearby-places', {
      params: { lat, lng, query, radius },
    });
    return data;
  },

  // Search places along route corridor (quán bán đồ ăn, quán cơm sát lộ trình di chuyển)
  searchPlacesAlongRoute: async (
    routeGeometry: Array<{ lat: number; lng: number }>,
    query: string = 'đồ ăn',
    maxDistanceMeters: number = 250,
    tripId?: string
  ): Promise<{
    success: boolean;
    total: number;
    places: Array<{
      place_id: string;
      name: string;
      address: string;
      lat: number;
      lng: number;
      rating?: number;
      reviews?: number;
      type?: string;
      price?: string;
      thumbnail?: string;
      dist_to_route_m?: number;
      dist_to_route_text?: string;
    }>;
  }> => {
    const coords = routeGeometry.map((p) => [p.lat, p.lng]);
    const { data } = await api.post('/trips/search-places-along-route', {
      route_geometry: coords,
      query,
      max_distance_meters: maxDistanceMeters,
      trip_id: tripId,
    });
    return data;
  },

  completeTrip: async (tripId: string): Promise<{ success: boolean; trip_id: string; campaign_id?: string; report_id: string }> => {
    const { data } = await api.post(`/trips/${tripId}/complete`);
    return data;
  },

  createNextTrip: async (tripId: string): Promise<{ success: boolean; message: string; trip: Trip; trip_id: string; trip_code: string }> => {
    const { data } = await api.post(`/trips/${tripId}/create-next-trip`);
    return data;
  },
};

// ==================== 3 PHẦN THÔNG TIN WAYPOINT MỚI ====================
import type { WaypointDetail, WaypointDetailFormData, VisitLog, VisitLogFormData, Ticket, TicketFormData } from '../types';

// PHẦN 1: Thông tin chi tiết
export const waypointDetailApi = {
  get: async (waypointId: string): Promise<WaypointDetail> => {
    const { data } = await api.get(`/waypoints/${waypointId}/detail`);
    return data;
  },

  create: async (waypointId: string, formData: WaypointDetailFormData): Promise<WaypointDetail> => {
    const { data } = await api.patch(`/waypoints/${waypointId}/detail`, formData);
    return data;
  },

  update: async (waypointId: string, formData: Partial<WaypointDetailFormData>): Promise<WaypointDetail> => {
    const { data } = await api.patch(`/waypoints/${waypointId}/detail`, formData);
    return data;
  },
};

// PHẦN 2: Lịch sử
export const visitLogApi = {
  getAll: async (waypointId: string): Promise<VisitLog[]> => {
    const { data } = await api.get(`/waypoints/${waypointId}/visit-logs`);
    return data;
  },

  create: async (waypointId: string, formData: VisitLogFormData): Promise<VisitLog> => {
    const { data } = await api.post(`/waypoints/${waypointId}/visit-logs`, formData);
    return data;
  },

  delete: async (logId: string): Promise<void> => {
    await api.delete(`/waypoints/visit-logs/${logId}`);
  },
};

// PHẦN 3: Phiếu thu
export const ticketApi = {
  getAll: async (waypointId: string): Promise<Ticket[]> => {
    const { data } = await api.get(`/waypoints/${waypointId}/tickets`);
    return data;
  },

  create: async (waypointId: string, formData: TicketFormData): Promise<Ticket> => {
    const { data } = await api.post(`/waypoints/${waypointId}/tickets`, formData);
    return data;
  },

  updateManualCount: async (waypointId: string, ticketsCollected: number): Promise<any> => {
    const { data } = await api.put(`/waypoints/${waypointId}/manual-tickets`, {
      tickets_collected: ticketsCollected,
    });
    return data;
  },

  delete: async (ticketId: string): Promise<void> => {
    await api.delete(`/waypoints/tickets/${ticketId}`);
  },
};

// ==================== QUẢN LÝ ĐIỂM DỪNG (WAYPOINT CRUD API) ====================
export const waypointApi = {
  getAll: async (params?: { trip_id?: string; school_id?: string; type?: string; search?: string }): Promise<Waypoint[]> => {
    const { data } = await api.get('/waypoints', { params });
    return data;
  },

  getById: async (id: string): Promise<Waypoint> => {
    const { data } = await api.get(`/waypoints/${id}`);
    return data;
  },

  create: async (waypointData: CreateWaypointInput): Promise<Waypoint> => {
    const { data } = await api.post('/waypoints', waypointData);
    return data;
  },

  update: async (id: string, waypointData: Partial<CreateWaypointInput>): Promise<Waypoint> => {
    const { data } = await api.patch(`/waypoints/${id}`, waypointData);
    return data;
  },

  delete: async (id: string): Promise<void> => {
    await api.delete(`/waypoints/${id}`);
  },
};


// Maps Parser API
export const mapsApi = {
  parseLink: async (link: string): Promise<{ latitude: number; longitude: number }> => {
    const { data } = await api.post('/trips/utils/parse-maps-link', { link });
    return data;
  },
};

// Report API
export const reportApi = {
  // Generate new report for a trip
  generateReport: async (tripId: string, createdAt?: string): Promise<{ job_id: string }> => {
    const { data } = await api.post(`/trips/${tripId}/reports`, { created_at: createdAt });
    return data;
  },


  // Get job status for polling
  getJobStatus: async (jobId: string) => {
    const { data } = await api.get(`/trips/reports/jobs/${jobId}`);
    return data as {
      id: string;
      trip_id: string;
      status: 'pending' | 'processing' | 'completed' | 'failed';
      progress: number;
      result_report_id: string | null;
      error_message: string | null;
    };
  },
  // Get all reports for a trip
  getTripReports: async (tripId: string): Promise<Report[]> => {
    const { data } = await api.get(`/trips/${tripId}/reports`);
    return data;
  },

  // Get all reports across all trips
  getAllReports: async (): Promise<ReportListItem[]> => {
    const { data } = await api.get('/trips/reports/all');
    return data;
  },

  // Get single report by ID
  getReport: async (reportId: string): Promise<Report> => {
    const { data } = await api.get(`/trips/reports/${reportId}`);
    return data;
  },

  // Delete report
  deleteReport: async (reportId: string): Promise<void> => {
    await api.delete(`/trips/reports/${reportId}`);
  },

  // Export Excel
  getExportExcelUrl: (reportId: string): string => {
    return `${API_BASE_URL}/trips/reports/${reportId}/export-excel`;
  },

  downloadExcel: async (reportId: string, customFilename?: string): Promise<void> => {
    const response = await api.get(`/trips/reports/${reportId}/export-excel`, {
      responseType: 'blob',
    });
    const blob = new Blob([response.data], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = customFilename || `Bao_cao_tuyen_sinh_${reportId.slice(0, 8)}.xlsx`;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    a.remove();
  },
};

// School API
export const schoolApi = {
  getAll: async (params?: { search?: string }): Promise<any[]> => {
    try {
      const { data } = await api.get('/schools', { params });
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  },
  getById: async (id: string): Promise<any> => {
    const { data } = await api.get(`/schools/${id}`);
    return data;
  },
  create: async (schoolData: any): Promise<any> => {
    const { data } = await api.post('/schools', schoolData);
    return data;
  },
  update: async (id: string, schoolData: any): Promise<any> => {
    const { data } = await api.patch(`/schools/${id}`, schoolData);
    return data;
  },
  delete: async (id: string): Promise<void> => {
    await api.delete(`/schools/${id}`);
  },
  uploadImage: async (schoolId: string, file: File): Promise<{ success: boolean; url: string; public_id?: string; filename: string }> => {
    const formData = new FormData();
    formData.append('file', file);
    const { data } = await api.post(`/schools/${schoolId}/upload-image`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return data;
  },
  getMediaLibrary: async (schoolId: string): Promise<Array<{ id: string; url: string; filename?: string; created_at?: string }>> => {
    try {
      const { data } = await api.get(`/schools/${schoolId}/media-library`);
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  },
  deleteMediaImage: async (schoolId: string, imageId: string): Promise<void> => {
    await api.delete(`/schools/${schoolId}/media-library/${encodeURIComponent(imageId)}`);
  },
};

// Campaign API
export const campaignApi = {
  getAll: async (params?: { status?: string }): Promise<any[]> => {
    try {
      const { data } = await api.get('/campaigns', { params });
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  },
  getById: async (id: string): Promise<any> => {
    const { data } = await api.get(`/campaigns/${id}`);
    return data;
  },
  create: async (campaignData: any): Promise<any> => {
    const { data } = await api.post('/campaigns', campaignData);
    return data;
  },
  update: async (id: string, campaignData: any): Promise<any> => {
    const { data } = await api.patch(`/campaigns/${id}`, campaignData);
    return data;
  },
  previewRoute: async (payload: {
    destinations: Array<{
      school_id?: string;
      name: string;
      address?: string;
      lat: number;
      lng: number;
      priority?: number;
      preferred_visit_time?: string;
      visit_duration_minutes?: number;
    }>;
    start_point: {
      lat: number;
      lng: number;
      name: string;
      departure_time?: string;
      lunch_break_enabled?: boolean;
      lunch_break_start?: string;
      lunch_break_end?: string;
    };
  }): Promise<any> => {
    const { data } = await api.post('/campaigns/preview-route', payload);
    return data;
  },
  optimizeRoute: async (campaignId: string, startPoint?: { lat: number; lng: number; name?: string; address?: string }): Promise<any> => {
    const params: any = {};
    if (startPoint) {
      params.start_lat = startPoint.lat;
      params.start_lng = startPoint.lng;
      if (startPoint.name) params.start_name = startPoint.name;
      if (startPoint.address) params.start_address = startPoint.address;
    }
    const { data } = await api.post(`/campaigns/${campaignId}/optimize-route`, null, { params });
    return data;
  },
  deploy: async (campaignId: string, startPoint?: { lat: number; lng: number }): Promise<any> => {
    const params = startPoint ? { start_lat: startPoint.lat, start_lng: startPoint.lng } : {};
    const { data } = await api.post(`/campaigns/${campaignId}/deploy`, null, { params });
    return data;
  },
  allocate: async (campaignId: string, payload: { team: any; start_date?: string; end_date?: string; destinations?: any[]; start_point?: any; trip_id?: string; trip_name?: string }): Promise<any> => {
    const { data } = await api.post(`/campaigns/${campaignId}/allocate`, payload);
    return data;
  },
  unallocate: async (campaignId: string): Promise<any> => {
    const { data } = await api.delete(`/campaigns/${campaignId}/allocate`);
    return data;
  },
  delete: async (id: string): Promise<void> => {
    await api.delete(`/campaigns/${id}`);
  },
  complete: async (campaignId: string): Promise<any> => {
    const { data } = await api.post(`/campaigns/${campaignId}/complete`);
    return data;
  },
  getReports: async (campaignId: string): Promise<Report[]> => {
    const { data } = await api.get(`/campaigns/${campaignId}/reports`);
    return data;
  },
  getSummaryReport: async (campaignId: string): Promise<any> => {
    const { data } = await api.get(`/campaigns/${campaignId}/summary-report`);
    return data;
  },
  generateReport: async (campaignId: string): Promise<Report> => {
    const { data } = await api.post(`/campaigns/${campaignId}/reports`);
    return data;
  },
};

// System Activity Log API
export const logApi = {
  getLogs: async (params?: {
    trip_id?: string;
    action_type?: string;
    category?: string;
    user_id?: string;
    search?: string;
    page?: number;
    page_size?: number;
  }): Promise<SystemLogListResponse> => {
    const { data } = await api.get('/logs', { params });
    return data;
  },
  getTripLogs: async (tripId: string): Promise<SystemLog[]> => {
    const { data } = await api.get(`/logs/trips/${tripId}`);
    return data;
  },
};

// Survey & Lead Collection API
export const surveyApi = {
  // Scan phiếu khảo sát giấy / trích xuất văn bản bằng AI
  getScanTargets: async (): Promise<{
    success: boolean;
    targets: Array<{
      campaign_id: string;
      campaign_name: string;
      trip_id: string;
      schools: Array<{ waypoint_id: string; school_id: string; name: string; trip_id: string }>;
    }>;
    scan_image_url?: string | null;
    available_majors: string[];
  }> => {
    const { data } = await api.get('/surveys/scan-targets');
    return data;
  },
  scanPaperSurvey: async (payload: { file?: File; files?: File[]; rawText?: string }): Promise<{
    success: boolean;
    items: Array<{
      student_name: string;
      phone: string;
      birth_date?: string;
      email?: string;
      grade: string;
      interested_majors: string[];
      notes?: string;
      scan_image_url?: string | null;
      scan_back_image_url?: string | null;
    }>;
    scan_image_url?: string | null;
    scan_back_image_url?: string | null;
    available_majors: string[];
  }> => {
    const formData = new FormData();
    if (payload.files && payload.files.length > 0) {
      payload.files.forEach((f) => formData.append('files', f));
    } else if (payload.file) {
      formData.append('file', payload.file);
    }
    if (payload.rawText && payload.rawText.trim()) {
      formData.append('raw_text', payload.rawText.trim());
    }
    const { data } = await api.post('/surveys/scan-paper', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 45000,
    });
    return data;
  },
  saveScannedSurveys: async (payload: {
    trip_id?: string;
    campaign_id?: string;
    waypoint_id: string;
    items: Array<{
      student_name: string;
      phone: string;
      birth_date?: string;
      email?: string;
      grade?: string;
      interested_majors?: string[];
      notes?: string;
      scan_image_url?: string | null;
      scan_back_image_url?: string | null;
    }>;
  }): Promise<{ success: boolean; saved_count: number; message?: string }> => {
    const { data } = await api.post('/surveys/scan-paper/save', payload);
    return data;
  },

  // Public APIs for student survey form
  getPublicSurveyInfo: async (tripId: string, waypointId: string): Promise<any> => {
    const { data } = await api.get(`/surveys/public/${tripId}/${waypointId}`);
    return data;
  },
  submitPublicSurvey: async (payload: {
    trip_id: string;
    waypoint_id: string;
    student_name: string;
    phone: string;
    grade?: string;
    interested_majors?: string[];
    answers?: any;
    notes?: string;
    staff_id?: string;
  }): Promise<any> => {
    const { data } = await api.post('/surveys/public/submit', payload);
    return data;
  },

  // Campaign-level survey config & responses
  getCampaignSurveyConfig: async (campaignId: string, schoolId?: string): Promise<any> => {
    const params = schoolId && schoolId !== 'default' ? { school_id: schoolId } : undefined;
    const { data } = await api.get(`/campaigns/${campaignId}/survey-config`, { params });
    return data;
  },
  updateCampaignSurveyConfig: async (campaignId: string, config: any, schoolId?: string): Promise<any> => {
    const params = schoolId && schoolId !== 'default' ? { school_id: schoolId } : undefined;
    const { data } = await api.put(`/campaigns/${campaignId}/survey-config`, config, { params });
    return data;
  },
  revertSchoolSurveyConfig: async (campaignId: string, schoolId: string): Promise<any> => {
    const { data } = await api.delete(`/campaigns/${campaignId}/survey-config/school/${schoolId}`);
    return data;
  },
  getCampaignSurveyResponses: async (campaignId: string, tripId?: string): Promise<any> => {
    const params = tripId ? { trip_id: tripId } : undefined;
    const { data } = await api.get(`/campaigns/${campaignId}/survey-responses`, { params });
    return data;
  },
  importCampaignSurveys: async (
    campaignId: string,
    waypointId: string,
    file: File
  ): Promise<{
    success: boolean;
    message: string;
    imported: number;
    skipped_duplicates: number;
    skipped_invalid: number;
    total_rows: number;
  }> => {
    const formData = new FormData();
    formData.append('waypoint_id', waypointId);
    formData.append('file', file);
    const { data } = await api.post(`/campaigns/${campaignId}/surveys/import`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return data;
  },

  // Central survey management (for /admin/surveys)
  getAllSurveyResponses: async (params?: {
    campaign_id?: string;
    school_id?: string;
    major?: string;
    search?: string;
  }): Promise<any> => {
    const { data } = await api.get('/surveys/all', { params });
    return data;
  },
};

export const googleFormsApi = {
  getStatus: async (): Promise<{
    success: boolean;
    configured: boolean;
    connected: boolean;
    google_email?: string | null;
    connected_at?: string | null;
    export_folder_id?: string;
    export_folder_name?: string;
  }> => {
    const { data } = await api.get('/google/oauth/status');
    return data;
  },
  setExportFolder: async (
    folderId: string,
    folderName: string = ''
  ): Promise<{
    success: boolean;
    export_folder_id: string;
    export_folder_name: string;
  }> => {
    const { data } = await api.put('/google/oauth/export-folder', {
      folder_id: folderId,
      folder_name: folderName,
    });
    return data;
  },
  getAuthorizeUrl: async (): Promise<{ success: boolean; auth_url: string }> => {
    const { data } = await api.get('/google/oauth/authorize');
    return data;
  },
  disconnect: async (): Promise<{ success: boolean; message: string }> => {
    const { data } = await api.delete('/google/oauth/disconnect');
    return data;
  },
  listForms: async (
    search: string = '',
    folderId: string = 'root',
    refresh: boolean = false
  ): Promise<{
    success: boolean;
    folder_id?: string;
    forms: Array<{
      id?: string;
      form_id: string;
      name: string;
      mime_type?: string;
      is_folder?: boolean;
      web_view_link: string;
      modified_time: string;
    }>;
  }> => {
    const params: Record<string, string> = { folder_id: folderId || 'root' };
    if (search.trim()) params.search = search.trim();
    if (refresh) params.refresh = 'true';
    const { data } = await api.get('/google/forms', { params });
    return data;
  },
  getFormDetails: async (formId: string): Promise<{
    success: boolean;
    form: {
      form_id: string;
      title: string;
      responder_uri: string;
      question_map: Record<string, string>;
    };
  }> => {
    const { data } = await api.get(`/google/forms/${formId}/details`);
    return data;
  },
  syncCampaign: async (campaignId: string): Promise<{
    success: boolean;
    imported: number;
    skipped_existing?: number;
    skipped_out_of_window?: number;
    skipped_other_campaign?: number;
    last_google_sync_at?: string;
    message?: string;
  }> => {
    const { data } = await api.post(`/campaigns/${campaignId}/surveys/sync-google`);
    return data;
  },
  exportToGoogleSheet: async (payload: {
    file_name: string;
    sheet_title?: string;
    headers?: string[];
    rows?: any[][];
    campaign_name?: string;
    date_label?: string;
    sheets?: Array<{
      title: string;
      banner_title?: string;
      rows: any[][];
      header_row_indices?: number[];
      section_row_indices?: number[];
      total_row_indices?: number[];
      freeze_rows?: number;
      chart?: {
        title?: string;
        chart_type?: 'COLUMN' | 'BAR';
        domain_col: number;
        series_col: number;
        start_row: number;
        end_row: number;
        x_title?: string;
        y_title?: string;
      } | null;
    }>;
  }): Promise<{
    success: boolean;
    spreadsheet_id: string;
    spreadsheet_url: string;
    folder_name: string;
    updated_existing?: boolean;
  }> => {
    const { data } = await api.post('/google/sheets/export', payload);
    return data;
  },
};

export const zaloApi = {
  getOverview: async (): Promise<{
    service_online: boolean;
    service_error?: string;
    enabled: boolean;
    templates: string[];
    delay_min: number;
    delay_max: number;
    daily_limit_per_account: number;
    pending_queue: number;
    sent_today_total: number;
    accounts: Array<{
      account_id: string;
      status: string;
      display_name: string;
      avatar?: string;
      uid?: string;
      phone?: string;
      error?: string;
      qr_image?: string;
      enabled: boolean;
      sent_today: number;
      daily_limit: number;
      sent_this_hour?: number;
      hourly_limit?: number;
      consecutive_errors?: number;
      cooldown_until?: string | null;
      warning_level?: 'none' | 'warning' | 'danger';
      warning_message?: string;
      is_ready?: boolean;
    }>;
    hourly_limit_per_account?: number;
    ready_accounts_count?: number;
    inbox_unread_total?: number;
    faqs?: Array<{
      id: string;
      shortcut: string;
      title: string;
      keywords: string;
      answer: string;
      image_url?: string;
      image_public_id?: string;
      image_data?: string;
      image_name?: string;
      auto_reply: boolean;
    }>;
  }> => {
    const { data } = await api.get('/zalo/overview');
    return data;
  },
  loginQr: async (accountId?: string): Promise<{ success: boolean; account: any }> => {
    const { data } = await api.post('/zalo/accounts/login-qr', { account_id: accountId || null });
    return data;
  },
  toggleAccount: async (accountId: string, enabled: boolean): Promise<{ success: boolean; enabled: boolean }> => {
    const { data } = await api.post(`/zalo/accounts/${accountId}/toggle`, { enabled });
    return data;
  },
  clearAccountCooldown: async (accountId: string): Promise<{ success: boolean; account_id: string }> => {
    const { data } = await api.post(`/zalo/accounts/${accountId}/clear-cooldown`);
    return data;
  },
  logoutAccount: async (accountId: string): Promise<{ success: boolean }> => {
    const { data } = await api.post(`/zalo/accounts/${accountId}/logout`);
    return data;
  },
  checkAccountStatus: async (
    accountId: string
  ): Promise<{ success: boolean; alive: boolean; account: any; detail: string }> => {
    const { data } = await api.post(`/zalo/accounts/${accountId}/check-status`);
    return data;
  },
  findZaloUser: async (
    phone: string,
    accountId?: string
  ): Promise<{
    success: boolean;
    found: boolean;
    account_id?: string;
    account_name?: string;
    phone?: string;
    existing_thread?: boolean;
    user?: { uid: string; display_name: string; avatar: string; phone: string };
  }> => {
    const { data } = await api.post('/zalo/inbox/find-user', {
      phone,
      account_id: accountId || null,
    });
    return data;
  },
  openInboxThread: async (payload: {
    account_id: string;
    thread_id: string;
    student_name: string;
    phone: string;
    avatar?: string;
  }): Promise<{ success: boolean; thread: any }> => {
    const { data } = await api.post('/zalo/inbox/threads/open', payload);
    return data;
  },
  updateConfig: async (payload: {
    enabled?: boolean;
    templates?: string[];
    delay_min?: number;
    delay_max?: number;
    hourly_limit_per_account?: number;
    daily_limit_per_account?: number;
    faqs?: Array<{
      id: string;
      shortcut: string;
      title: string;
      keywords: string;
      answer: string;
      image_url?: string;
      image_public_id?: string;
      image_data?: string;
      image_name?: string;
      auto_reply: boolean;
    }>;
  }) => {
    const { data } = await api.put('/zalo/config', payload);
    return data;
  },
  uploadQuickReplyImage: async (
    file: File
  ): Promise<{ success: boolean; image_url: string; image_public_id: string; image_name: string }> => {
    const formData = new FormData();
    formData.append('file', file);
    const { data } = await api.post('/zalo/quick-reply-image', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return data;
  },
  deleteQuickReplyImage: async (publicId: string): Promise<{ success: boolean; deleted: boolean }> => {
    const { data } = await api.delete('/zalo/quick-reply-image', {
      params: { public_id: publicId },
    });
    return data;
  },
  resetDefaultKnowledge: async () => {
    const { data } = await api.post('/zalo/knowledge/reset-default');
    return data;
  },
  testSend: async (payload: { phone: string; student_name?: string; message?: string; account_id?: string }) => {
    const { data } = await api.post('/zalo/test-send', payload);
    return data;
  },
  getLogs: async (limit: number = 50) => {
    const { data } = await api.get('/zalo/logs', { params: { limit } });
    return data;
  },
  retryLog: async (logId: string) => {
    const { data } = await api.post(`/zalo/logs/${logId}/retry`);
    return data;
  },
  getInboxStreamUrl: () => {
    const token = localStorage.getItem('token') || '';
    return `${API_BASE_URL}/zalo/inbox/stream?token=${encodeURIComponent(token)}`;
  },
  getInboxThreads: async (limit: number = 100) => {
    const { data } = await api.get('/zalo/inbox/threads', { params: { limit } });
    return data;
  },
  getInboxUnreadCount: async (): Promise<{ success: boolean; unread_total: number }> => {
    const { data } = await api.get('/zalo/inbox/unread-count');
    return data;
  },
  renameInboxThread: async (accountId: string, threadId: string, studentName: string) => {
    const { data } = await api.patch(`/zalo/inbox/threads/${accountId}/${threadId}/rename`, {
      student_name: studentName,
    });
    return data;
  },
  getThreadMessages: async (accountId: string, threadId: string, limit: number = 200, markRead: boolean = true) => {
    const { data } = await api.get(`/zalo/inbox/threads/${accountId}/${threadId}/messages`, {
      params: { limit, mark_read: markRead },
    });
    return data;
  },
  getStickers: async (accountId: string = '', keyword: string = 'chào') => {
    const { data } = await api.get('/zalo/stickers', { params: { account_id: accountId, keyword } });
    return data;
  },
  replyThread: async (
    accountId: string,
    threadId: string,
    message: string,
    sticker?: { id: number; cateId: number; type: number; url?: string },
    quoteMessageId?: string
  ) => {
    const { data } = await api.post(`/zalo/inbox/threads/${accountId}/${threadId}/reply`, {
      message,
      sticker,
      quote_message_id: quoteMessageId || null,
    });
    return data;
  },
  replyThreadMedia: async (
    accountId: string,
    threadId: string,
    file: File,
    message: string = '',
    quoteMessageId?: string
  ) => {
    const form = new FormData();
    form.append('file', file);
    form.append('message', message);
    if (quoteMessageId) {
      form.append('quote_message_id', quoteMessageId);
    }
    const { data } = await api.post(`/zalo/inbox/threads/${accountId}/${threadId}/reply-media`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return data;
  },
  recallMessage: async (accountId: string, threadId: string, messageId: string) => {
    const { data } = await api.post(`/zalo/inbox/threads/${accountId}/${threadId}/messages/${messageId}/recall`);
    return data;
  },
};

// Field Notes Management API
export const noteApi = {
  getNotes: async (params?: {
    trip_id?: string;
    campaign_id?: string;
    school_id?: string;
    category?: string;
    search?: string;
    limit?: number;
    page?: number;
  }): Promise<NotesListResponse> => {
    const { data } = await api.get('/notes', { params });
    return data;
  },

  createNote: async (payload: {
    trip_id?: string;
    trip_name?: string;
    campaign_id?: string;
    campaign_name?: string;
    school_id?: string;
    school_name?: string;
    waypoint_id?: string;
    category?: string;
    content: string;
    author_name?: string;
  }): Promise<FieldNote> => {
    const { data } = await api.post('/notes', payload);
    return data;
  },

  updateNote: async (
    noteId: string,
    payload: {
      content?: string;
      category?: string;
      school_name?: string;
    }
  ): Promise<FieldNote> => {
    const { data } = await api.put(`/notes/${noteId}`, payload);
    return data;
  },

  deleteNote: async (noteId: string): Promise<{ message: string; id: string }> => {
    const { data } = await api.delete(`/notes/${noteId}`);
    return data;
  },

  getExportExcelUrl: (params?: {
    trip_id?: string;
    campaign_id?: string;
    school_id?: string;
    category?: string;
    search?: string;
  }): string => {
    const query = new URLSearchParams();
    if (params?.trip_id) query.append('trip_id', params.trip_id);
    if (params?.campaign_id) query.append('campaign_id', params.campaign_id);
    if (params?.school_id) query.append('school_id', params.school_id);
    if (params?.category) query.append('category', params.category);
    if (params?.search) query.append('search', params.search);
    const token = localStorage.getItem('token');
    if (token) query.append('token', token);
    const qs = query.toString();
    return `${api.defaults.baseURL}/notes/export/excel${qs ? `?${qs}` : ''}`;
  },
};

// Visit History API (Lịch sử tham quan / ghé thăm)
export const visitApi = {
  getVisits: async (params?: {
    school_id?: string;
    trip_id?: string;
    campaign_id?: string;
    is_checkin?: boolean;
    date?: string;
    search?: string;
    limit?: number;
    page?: number;
  }): Promise<VisitsListResponse> => {
    const { data } = await api.get('/visits', { params });
    return data;
  },

  createVisit: async (payload: {
    waypoint_id?: string;
    school_id?: string;
    school_name?: string;
    trip_id?: string;
    visit_content: string;
    visit_date?: string;
  }): Promise<{ success: boolean; id: string; message: string }> => {
    const { data } = await api.post('/visits', payload);
    return data;
  },

  deleteVisit: async (visitId: string): Promise<{ success: boolean; message: string }> => {
    const { data } = await api.delete(`/visits/${visitId}`);
    return data;
  },

  getExportExcelUrl: (params?: {
    school_id?: string;
    trip_id?: string;
    campaign_id?: string;
    is_checkin?: boolean;
    date?: string;
    search?: string;
  }): string => {
    const query = new URLSearchParams();
    if (params?.trip_id) query.append('trip_id', params.trip_id);
    if (params?.campaign_id) query.append('campaign_id', params.campaign_id);
    if (params?.school_id) query.append('school_id', params.school_id);
    if (params?.is_checkin !== undefined) query.append('is_checkin', String(params.is_checkin));
    if (params?.date) query.append('date', params.date);
    if (params?.search) query.append('search', params.search);
    const token = localStorage.getItem('token');
    if (token) query.append('token', token);
    const qs = query.toString();
    return `${api.defaults.baseURL}/visits/export/excel${qs ? `?${qs}` : ''}`;
  },
};

export interface DashboardStatsResponse {
  status: string;
  kpi_metrics: {
    visitedSchools: number;
    totalSchools: number;
    totalSurveys: number;
    surveyGrowthRate: string;
    totalCampaigns?: number;
    activeCampaigns: number;
    totalUsers?: number;
    activeBusCrews: number;
    totalDistanceKm: number;
    distanceTargetKm: number;
    activeStaff?: number;
    totalReports?: number;
    targetProvinces?: number;
  };
  top_majors: Array<{
    major: string;
    count: number;
    percentage: number;
    color: string;
    textColor: string;
  }>;
  exam_subject_combinations: Array<{
    group: string;
    percentage: number;
    count: number;
    color: string;
  }>;
  weekly_trend: Array<{
    week: string;
    surveys: number;
    schools: number;
    cumulativeSurveys: number;
  }>;
  regional_coverage: Array<{
    province: string;
    visited: number;
    total: number;
    percentage: number;
    avgDistanceKm: number;
    statusLabel: string;
    badgeClass: string;
    barColor: string;
  }>;
  active_campaigns?: Array<{
    id: string;
    name: string;
    status: string;
    deployed_trip_id?: string | null;
    trip_code?: string | null;
    destinations_count: number;
    estimated_distance_km: number;
    estimated_duration_text?: string;
    start_date?: string | null;
    end_date?: string | null;
    leader_name?: string | null;
    notes?: string;
    created_at?: string;
  }>;
  recent_campaigns?: Array<{
    id: string;
    name: string;
    status: string;
    deployed_trip_id?: string | null;
    trip_code?: string | null;
    destinations_count: number;
    estimated_distance_km: number;
    estimated_duration_text?: string;
    start_date?: string | null;
    end_date?: string | null;
    leader_name?: string | null;
    notes?: string;
    created_at?: string;
  }>;
  meta?: {
    timestamp: string;
    campaign_id: string;
  };
}

export const dashboardApi = {
  getStats: async (
    campaignId?: string,
    trendPeriod?: 'day' | 'month' | 'year'
  ): Promise<DashboardStatsResponse> => {
    const params: Record<string, string> = {};
    if (campaignId && campaignId !== 'all') params.campaign_id = campaignId;
    if (trendPeriod) params.trend_period = trendPeriod;
    const { data } = await api.get('/dashboard/stats', {
      params: Object.keys(params).length > 0 ? params : undefined,
    });
    return data;
  },
};

export default api;

