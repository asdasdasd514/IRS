// Trip Types
export interface Trip {
  id: string;
  name: string;
  status: 'active' | 'paused' | 'completed';
  current_lat: number | null;
  current_lng: number | null;
  created_at: string;
  updated_at: string;
  waypoints: Waypoint[];
  total_waypoints: number;
  visited_count: number;
}

export interface TripListItem {
  id: string;
  name: string;
  status: 'active' | 'paused' | 'completed' | string;
  campaign_id?: string;
  trip_code?: string;
  start_date?: string;
  end_date?: string;
  team?: any;
  destinations?: any[];
  start_point?: any;
  route_geometry?: any[];
  polyline?: string;
  estimated_distance_km?: number;
  estimated_duration_minutes?: number;
  total_waypoints: number;
  visited_count: number;
  school_count: number;  // Tổng số trường (chỉ SCHOOL)
  school_visited_count: number;  // Số trường đã đi
  total_tickets: number;  // Tổng số phiếu thật thu được
  created_at: string;
}

export interface CreateTripInput {
  name: string;
  current_lat?: number;
  current_lng?: number;
  waypoints: CreateWaypointInput[];
}

// Waypoint Types
export interface Waypoint {
  id: string;
  code?: string | null;
  trip_id?: string | null;
  google_place_id: string | null;
  school_id?: string | null;
  name: string;
  address: string | null;
  lat: number;
  lng: number;
  type: 'SCHOOL' | 'HQ' | 'REST_STOP';
  location_type?: 'school' | 'other' | string;
  visit_order: number | null;
  is_visited: boolean;
  visited_at: string | null;
  description?: string | null;
  image_url?: string | null;
  images?: string[];
  website?: string | null;
  facebook?: string | null;
  representative_name?: string | null;
  representative_phone?: string | null;
  principal_name?: string | null;
  principal_phone?: string | null;
  vice_principal_name?: string | null;
  vice_principal_phone?: string | null;
  admissions_info?: string | null;
  notes?: string | null;
  google_map_url?: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email?: string | null;
  created_at: string;
  updated_at?: string | null;
}

export interface SchoolBlock {
  id: string;
  type: 'hero' | 'rich_text' | 'admissions' | 'leadership' | 'gallery' | 'map' | 'stats' | 'heading' | 'spacer';
  title?: string;
  subtitle?: string;
  content?: string;
  bgColor?: string; // white, blue, gray, dark, gradient
  data?: Record<string, any>;
}

export interface School {
  id: string;
  _id?: string;
  code?: string;
  name: string;
  address?: string;
  lat: number;
  lng: number;
  description?: string;
  website?: string;
  facebook?: string;
  image_url?: string;
  banner_url?: string;
  images?: string[];
  theme?: {
    primaryColor?: string;
    bgPattern?: string;
    heroStyle?: 'classic' | 'modern' | 'minimal';
  };
  blocks?: SchoolBlock[];
  representative_name?: string;
  representative_phone?: string;
  contact_phone?: string | null;
  contact_email?: string | null;
  principal_name?: string;
  principal_phone?: string;
  vice_principal_name?: string;
  vice_principal_phone?: string;
  school_board?: {
    principal_name?: string;
    principal_phone?: string;
    vice_principal_name?: string;
    vice_principal_phone?: string;
  };
  preferred_visit_hours?: string;
  notes?: string;
  google_map_url?: string | null;
  field_notes?: FieldNote[];
  total_visits?: number;
  total_tickets?: number;
  last_visited_at?: string;
  created_at?: string;
  updated_at?: string;
}

export interface CreateWaypointInput {
  name: string;
  lat: number;
  lng: number;
  trip_id?: string;
  school_id?: string;
  google_place_id?: string;
  address?: string;
  type?: 'SCHOOL' | 'HQ' | 'REST_STOP';
  description?: string;
  image_url?: string;
  website?: string;
  facebook?: string;
  representative_name?: string;
  representative_phone?: string;
  principal_name?: string;
  principal_phone?: string;
  vice_principal_name?: string;
  vice_principal_phone?: string;
  admissions_info?: string;
  notes?: string;
  contact_name?: string;
  contact_phone?: string;
  contact_email?: string;
}

// Waypoint History Types - DEPRECATED - Thay bằng 3 phần mới
// export interface WaypointHistory { ... }

// ==================== 3 PHẦN THÔNG TIN WAYPOINT MỚI ====================

// PHẦN 1: Thông tin chi tiết trường
export interface WaypointDetail {
  id: string;
  waypoint_id: string;
  description?: string;
  image_url?: string;
  website?: string;
  facebook?: string;
  google_map_url?: string | null;
  representative_name?: string;
  representative_phone?: string;
  contact_phone?: string | null;
  contact_email?: string | null;
  principal_name?: string;
  principal_phone?: string;
  vice_principal_name?: string;
  vice_principal_phone?: string;
  admissions_info?: string;
  our_contact_person?: string;
  our_contact_role?: string;
  contact_process?: string;
  total_contact_attempts: number;
  total_visits?: number;
  total_tickets?: number;
  last_visited_at?: string;
  location_type?: 'school' | 'other' | string;
  notes?: string;
  field_notes?: FieldNote[];
  created_at: string;
  updated_at: string;
}

export interface WaypointDetailFormData {
  description?: string;
  image_url?: string;
  website?: string;
  facebook?: string;
  google_map_url?: string;
  contact_phone?: string;
  contact_email?: string;
  representative_name?: string;
  representative_phone?: string;
  principal_name?: string;
  principal_phone?: string;
  vice_principal_name?: string;
  vice_principal_phone?: string;
  admissions_info?: string;
  our_contact_person?: string;
  our_contact_role?: string;
  contact_process?: string;
  total_contact_attempts?: number;
  notes?: string;
}


// Image Type
export interface WaypointImage {
  id: string;
  filename?: string;
  content_type?: string;
  created_at: string;
}

// PHẦN 2: Lịch sử
export interface VisitLog {
  id: string;
  waypoint_id: string;
  visit_content: string;
  image_urls?: string;  // DEPRECATED - for backward compatibility
  images: WaypointImage[];  // New: images from database
  visit_date: string;
  created_at: string;
  trip_id?: string;
  trip_code?: string;
  trip_name?: string;
  leader_name?: string;
  members_names?: string;
}

export interface VisitLogFormData {
  visit_content: string;
  visit_date?: string;
  image_urls?: string;  // DEPRECATED
}

// PHẦN 3: Phiếu thu
export interface Ticket {
  id: string;
  waypoint_id: string;
  school_id?: string;
  trip_id?: string;
  trip_name?: string;
  campaign_id?: string;
  campaign_name?: string;
  is_current_waypoint?: boolean;
  is_current_campaign?: boolean;
  visit_number: number;
  tickets_collected: number;
  collection_date: string;
  student_name?: string;
  phone?: string;
  birth_date?: string;
  email?: string;
  grade?: string;
  interested_majors?: string[];
  source?: string;
  answers?: Record<string, any>;
  notes?: string;
  collected_by_staff_id?: string;
  collected_by_staff_name?: string;
  collected_by_username?: string;
  created_at: string;
}

export interface TicketFormData {
  visit_number?: number;
  tickets_collected: number;
  student_name?: string;
  phone?: string;
  grade?: string;
  interested_majors?: string[];
  source?: string;
  answers?: Record<string, any>;
  notes?: string;
}

// Next Hop Types
export interface NextHopRequest {
  current_lat: number;
  current_lng: number;
}

export interface NextHopCandidate {
  waypoint: Waypoint;
  duration_seconds: number;
  duration_text: string;
  distance_meters: number;
  distance_text: string;
  is_recommended: boolean;
}

export interface NextHopResponse {
  recommended: NextHopCandidate | null;
  alternatives: NextHopCandidate[];
  total_unvisited: number;
  message: string;
}

// Check-in Types
export interface CheckInRequest {
  waypoint_id: string;
  lat?: number;
  lng?: number;
  remote?: boolean;  // Allow check-in from far away
  visited_at?: string;  // ISO timestamp from device
}

export interface CheckInResponse {
  success: boolean;
  waypoint: Waypoint;
  message: string;
}

// Location Type
export interface Location {
  lat: number;
  lng: number;
  accuracy?: number;
}

// Report Types
export interface Report {
  id: string;
  trip_id: string;
  trip_code?: string;
  trip_name?: string;
  leader_name?: string;
  campaign_id?: string;
  status?: string;
  trip_status?: string;
  trip_created_at?: string;
  start_point?: any;
  assigned_staff?: any[];
  report_content: string;  // Markdown content
  total_schools: number;
  schools_visited: number;
  total_tickets: number;
  schools_data?: any[];
  rest_stops_data?: any[];
  field_notes?: any[];
  staff_ticket_stats?: Array<{
    staff_id: string;
    staff_name: string;
    username?: string;
    total_tickets: number;
    schools?: Array<{ school_name: string; tickets: number }>;
  }>;
  created_at: string;
}

export interface ReportListItem {
  id: string;
  trip_id: string;
  trip_code?: string;
  trip_name: string;
  leader_name?: string;
  campaign_id?: string;
  total_schools: number;
  schools_visited: number;
  total_tickets: number;
  created_at: string;
}

// User & Auth Types
export type UserRole = 'admin' | 'staff';

export interface User {
  id: string;
  username: string;
  email?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  phone?: string | null;
  position?: string | null;
  role: UserRole;
  is_admin: boolean;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface RegisterInput {
  username: string;
  password: string;
  email?: string;
  full_name?: string;
  role?: UserRole;
}

export interface LoginResponse {
  access_token: string;
  token_type: string;
  user?: User;
}

// System Activity Log Types (Mô hình Cha - Con)
export interface LogSubActivity {
  id: string;
  action: string;
  label: string;
  description: string;
  timestamp: string;
  details?: Record<string, any>;
}

export interface SystemLogActor {
  user_id?: string;
  username?: string;
  full_name?: string;
  role?: string;
}

export interface SystemLog {
  id: string;
  category?: 'TRIP' | 'SYSTEM' | string;
  action_type: string;
  title: string;
  trip_id?: string;
  trip_code?: string;
  trip_name?: string;
  actor: SystemLogActor;
  total_actions: number;
  activities: LogSubActivity[];
  created_at: string;
  updated_at: string;
}

export interface SystemLogListResponse {
  total: number;
  items: SystemLog[];
}

// Field Note Types (Quản lý ghi chú thực địa)
export interface FieldNote {
  id: string;
  trip_id?: string;
  trip_name?: string;
  campaign_id?: string;
  campaign_name?: string;
  school_id?: string;
  school_name?: string;
  waypoint_id?: string;
  category?: string;
  content: string;
  author_id?: string;
  author_name?: string;
  created_at: string;
  updated_at: string;
}

export interface NotesListResponse {
  items: FieldNote[];
  total: number;
  page: number;
  limit: number;
  stats: {
    total_notes: number;
    total_schools: number;
    total_trips: number;
  };
}

// Visit History Types (Quản lý lịch sử tham quan / ghé thăm)
export interface VisitItem {
  id: string;
  waypoint_id?: string;
  school_id?: string;
  school_name: string;
  school_address?: string;
  trip_id?: string;
  trip_code?: string;
  trip_name?: string;
  campaign_id?: string;
  campaign_name?: string;
  leader_name?: string;
  members_names?: string;
  visit_date: string;
  visit_content: string;
  is_checkin: boolean;
  images: Array<{
    id: string;
    file_path?: string;
    filename?: string;
    cloudinary_url?: string;
    content_type?: string;
  }>;
  created_at: string;
}

export interface VisitsListResponse {
  items: VisitItem[];
  total: number;
  page: number;
  limit: number;
  stats: {
    total_visits: number;
    total_schools: number;
    total_trips: number;
    total_images: number;
  };
}

// Survey & Lead Collection Form Types (Google Form style)
export type SurveyQuestionType = 'text' | 'textarea' | 'radio' | 'checkbox' | 'dropdown';

export interface SurveyQuestion {
  id: string;
  type: SurveyQuestionType;
  title: string;
  description?: string;
  required: boolean;
  options?: string[];
  placeholder?: string;
  is_core?: boolean;
}

export interface SurveyConfig {
  title: string;
  description: string;
  mode?: 'internal' | 'google_form';
  external_google_form_url?: string | null;
  prefill_entry_id?: string | null;
  webhook_secret?: string | null;
  google_form_id?: string | null;
  google_form_name?: string | null;
  google_owner_user_id?: string | null;
  google_sync_since?: string | null;
  include_historical_responses?: boolean;
  last_google_sync_at?: string | null;
  redirect_url?: string | null;
  questions: SurveyQuestion[];
  majors?: string[];
  fields_enabled?: Record<string, boolean>;
  is_custom?: boolean;
  school_id?: string | null;
  school_name?: string | null;
}

export interface RouteAlternativeOption {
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
}
