"""Schemas cho 3 phần thông tin waypoint"""
from pydantic import BaseModel, Field
from typing import Optional, List, Any
from datetime import datetime


# ==================== IMAGE SCHEMA ====================
class ImageResponse(BaseModel):
    id: str
    filename: Optional[str] = None
    content_type: Optional[str] = None
    cloudinary_url: Optional[str] = None
    created_at: Optional[datetime] = None
    
    class Config:
        from_attributes = True


# ==================== PHẦN 1: Thông tin chi tiết ====================
class WaypointDetailBase(BaseModel):
    description: Optional[str] = None # Giới thiệu về trường
    image_url: Optional[str] = None # Ảnh trường
    website: Optional[str] = None # Website trường
    facebook: Optional[str] = None # Facebook trường
    representative_name: Optional[str] = None # Người đại diện
    representative_phone: Optional[str] = None # SĐT người đại diện
    contact_phone: Optional[str] = None # SĐT liên hệ trường
    contact_email: Optional[str] = None # Email liên hệ trường (Contract_Email)
    principal_name: Optional[str] = None # Hiệu trưởng
    principal_phone: Optional[str] = None
    vice_principal_name: Optional[str] = None # Phó hiệu trưởng
    vice_principal_phone: Optional[str] = None
    admissions_info: Optional[str] = None # Thông tin tuyển sinh
    our_contact_person: Optional[str] = None
    our_contact_role: Optional[str] = None
    contact_process: Optional[str] = None
    total_contact_attempts: int = 0
    total_visits: int = 0
    total_tickets: int = 0
    last_visited_at: Optional[datetime] = None
    notes: Optional[str] = None
    google_map_url: Optional[str] = None


class WaypointDetailCreate(WaypointDetailBase):
    pass


class WaypointDetailUpdate(BaseModel):
    description: Optional[str] = None
    image_url: Optional[str] = None
    website: Optional[str] = None
    facebook: Optional[str] = None
    google_map_url: Optional[str] = None
    contact_phone: Optional[str] = None
    contact_email: Optional[str] = None
    representative_name: Optional[str] = None
    representative_phone: Optional[str] = None
    principal_name: Optional[str] = None
    principal_phone: Optional[str] = None
    vice_principal_name: Optional[str] = None
    vice_principal_phone: Optional[str] = None
    admissions_info: Optional[str] = None
    our_contact_person: Optional[str] = None
    our_contact_role: Optional[str] = None
    contact_process: Optional[str] = None
    total_contact_attempts: Optional[int] = None
    total_visits: Optional[int] = None
    total_tickets: Optional[int] = None
    last_visited_at: Optional[datetime] = None
    notes: Optional[str] = None



class WaypointDetailResponse(WaypointDetailBase):
    id: str
    waypoint_id: str
    location_type: Optional[str] = None
    field_notes: List[Any] = []
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None
    
    class Config:
        from_attributes = True


# ==================== PHẦN 2: Lịch sử ghé thăm ====================
class VisitLogBase(BaseModel):
    visit_content: str
    visit_date: Optional[datetime] = None
    image_urls: Optional[str] = None


class VisitLogCreate(VisitLogBase):
    pass


class VisitLogUpdate(BaseModel):
    visit_content: Optional[str] = None
    image_urls: Optional[str] = None


class VisitLogResponse(VisitLogBase):
    id: str
    waypoint_id: str
    visit_date: Optional[datetime] = None
    created_at: Optional[datetime] = None
    images: List[Any] = []
    trip_id: Optional[str] = None
    trip_code: Optional[str] = None
    trip_name: Optional[str] = None
    leader_name: Optional[str] = None
    members_names: Optional[str] = None
    
    class Config:
        from_attributes = True


# ==================== PHẦN 3: Phiếu thu ====================
class TicketBase(BaseModel):
    visit_number: Optional[int] = 1
    tickets_collected: int = 1
    student_name: Optional[str] = None
    phone: Optional[str] = None
    grade: Optional[str] = None
    interested_majors: List[str] = []
    notes: Optional[str] = None
    source: Optional[str] = None
    answers: Optional[dict] = None


class TicketCreate(TicketBase):
    pass


class ManualTicketUpdate(BaseModel):
    tickets_collected: int = Field(..., ge=0, description="Số lượng phiếu khảo sát nhập tay (>= 0)")


class TicketUpdate(BaseModel):
    visit_number: Optional[int] = None
    tickets_collected: Optional[int] = None
    student_name: Optional[str] = None
    phone: Optional[str] = None
    grade: Optional[str] = None
    interested_majors: Optional[List[str]] = None
    notes: Optional[str] = None
    source: Optional[str] = None
    answers: Optional[dict] = None


class TicketResponse(TicketBase):
    id: str
    waypoint_id: Optional[str] = None
    collection_date: Optional[datetime] = None
    created_at: Optional[datetime] = None
    
    class Config:
        from_attributes = True
        extra = "allow"
