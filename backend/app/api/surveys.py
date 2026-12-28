import asyncio
import uuid
import re
import csv
import io
import secrets
import logging
from urllib.parse import urlparse, parse_qsl, urlencode, urlunparse
from datetime import datetime, timezone, timedelta
from typing import Optional, List, Dict, Any, Tuple

from pydantic import BaseModel
from fastapi import APIRouter, HTTPException, status, Depends, Query, Header, UploadFile, File, Form
from app.core.database import get_database
from app.schemas.schemas import (
    SurveyConfigSchema,
    PublicSurveySubmitRequest,
    GoogleFormWebhookRequest,
    SurveyResponseItem,
    DEFAULT_MAJORS_LIST
)
from app.services.school_counter_service import increment_school_tickets, decrement_school_tickets
from app.services.survey_ocr_service import extract_survey_entries
from app.api.auth import get_current_user
from app.services.auth_service import get_current_admin_user

logger = logging.getLogger(__name__)

router = APIRouter(tags=["Surveys"])


def to_vietnam_time_str(dt) -> str:
    if not dt:
        return ""
    if isinstance(dt, str):
        try:
            dt = datetime.fromisoformat(dt)
        except Exception:
            return dt
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    vn_dt = dt + timedelta(hours=7)
    return vn_dt.strftime("%d/%m/%Y %H:%M")


def clean_phone_number(raw_phone: str) -> str:
    if not raw_phone:
        return ""
    cleaned = re.sub(r"[\s\.\-\(\)]", "", str(raw_phone))
    if cleaned.startswith("+84"):
        cleaned = "0" + cleaned[3:]
    elif cleaned.startswith("84") and len(cleaned) == 11:
        cleaned = "0" + cleaned[2:]
    return cleaned


def normalize_prefill_entry_id(raw_entry: Optional[str]) -> str:
    """Chuẩn hóa mã entry của Google Form (VD: '123456' hoặc 'entry.123456' -> 'entry.123456')."""
    if not raw_entry:
        return ""
    cleaned = raw_entry.strip()
    if not cleaned:
        return ""
    # Nếu người dùng dán cả URL pre-fill thì trích xuất entry.xxx đầu tiên
    match = re.search(r"(entry\.\d+)", cleaned)
    if match:
        return match.group(1)
    if cleaned.isdigit():
        return f"entry.{cleaned}"
    return cleaned


def build_google_form_redirect_url(
    base_url: Optional[str],
    prefill_entry_id: Optional[str],
    trip_id: str,
    waypoint_id: str
) -> Optional[str]:
    """Tạo URL Google Form (có gắn sẵn Pre-filled parameter nếu được cấu hình)."""
    if not base_url or not isinstance(base_url, str):
        return None
    url_str = base_url.strip()
    if not (url_str.startswith("http://") or url_str.startswith("https://")):
        return None

    entry_id = normalize_prefill_entry_id(prefill_entry_id)
    if not entry_id:
        return url_str

    parsed = urlparse(url_str)
    query_pairs = dict(parse_qsl(parsed.query, keep_blank_values=True))
    query_pairs["usp"] = query_pairs.get("usp", "pp_url")
    query_pairs[entry_id] = f"{trip_id}|{waypoint_id}"
    new_query = urlencode(query_pairs)
    return urlunparse((
        parsed.scheme,
        parsed.netloc,
        parsed.path,
        parsed.params,
        new_query,
        parsed.fragment
    ))


async def _resolve_survey_target(
    db,
    trip_id: Optional[str],
    waypoint_id: Optional[str],
    campaign_id_hint: Optional[str] = None,
    school_name_hint: Optional[str] = None
) -> Tuple[Optional[dict], str]:
    """Tìm đúng điểm trường mục tiêu (campaign_waypoints / waypoints / campaigns) để lưu phiếu."""
    wp = None
    col_name = "campaign_waypoints"

    # Nếu trip_id truyền vào là trip_code (VD: TRIP-NHC-01), chuẩn hóa về UUID trip.id
    resolved_trip_id = trip_id
    if trip_id:
        trip_doc = await db.admission_trips.find_one(
            {"$or": [{"id": trip_id}, {"trip_code": trip_id}], "is_deleted": {"$ne": True}},
            {"id": 1, "campaign_id": 1}
        )
        if trip_doc:
            resolved_trip_id = trip_doc.get("id") or trip_id
            if not campaign_id_hint and trip_doc.get("campaign_id"):
                campaign_id_hint = trip_doc.get("campaign_id")

    if waypoint_id:
        # 1. Tìm chính xác theo waypoint_id trong campaign_waypoints / waypoints
        wp = await db.campaign_waypoints.find_one({"id": waypoint_id, "is_deleted": {"$ne": True}})
        if not wp:
            wp = await db.waypoints.find_one({"id": waypoint_id, "is_deleted": {"$ne": True}})
            if wp:
                col_name = "waypoints"

        # 2. Nếu waypoint_id thực chất là school_id: BẮT BUỘC lọc kèm trip_id hoặc campaign_id
        #    để tránh lưu nhầm vào campaign_waypoints của chiến dịch cũ!
        if not wp and (resolved_trip_id or campaign_id_hint):
            scope_or = []
            if resolved_trip_id:
                scope_or.extend([{"trip_id": resolved_trip_id}, {"campaign_id": resolved_trip_id}])
            if campaign_id_hint:
                scope_or.append({"campaign_id": campaign_id_hint})
            wp = await db.campaign_waypoints.find_one({
                "$and": [
                    {"$or": [{"school_id": waypoint_id}, {"id": waypoint_id}]},
                    {"$or": scope_or},
                ],
                "is_deleted": {"$ne": True}
            })
            if wp:
                col_name = "campaign_waypoints"

    if not wp:
        or_clauses = []
        if trip_id:
            or_clauses.extend([{"id": trip_id}, {"_id": trip_id}, {"deployed_trip_id": trip_id}, {"trip_id": trip_id}])
        if campaign_id_hint:
            or_clauses.extend([{"id": campaign_id_hint}, {"_id": campaign_id_hint}])
        if waypoint_id:
            or_clauses.extend([{"destinations.id": waypoint_id}, {"destinations.school_id": waypoint_id}])

        camp = None
        if or_clauses:
            camp = await db.campaigns.find_one({"$or": or_clauses, "is_deleted": {"$ne": True}})

        if camp:
            camp_id = camp.get("id") or str(camp.get("_id"))
            # Ưu tiên tìm campaign_waypoints thuộc chiến dịch này nếu có school_name_hint
            if school_name_hint and not waypoint_id:
                wp = await db.campaign_waypoints.find_one({
                    "campaign_id": camp_id,
                    "name": {"$regex": re.escape(school_name_hint.strip()), "$options": "i"},
                    "is_deleted": {"$ne": True}
                })
                if wp:
                    return wp, "campaign_waypoints"

            dest = None
            for d in camp.get("destinations") or []:
                if waypoint_id and (d.get("id") == waypoint_id or d.get("school_id") == waypoint_id):
                    dest = d
                    break
                if school_name_hint and school_name_hint.strip().lower() in (d.get("name") or "").lower():
                    dest = d
                    break
            if not dest and camp.get("destinations"):
                dest = camp["destinations"][0]
            if dest:
                wp = {
                    "id": dest.get("id") or dest.get("school_id") or waypoint_id or str(uuid.uuid4()),
                    "school_id": dest.get("school_id") or dest.get("id"),
                    "name": dest.get("name") or school_name_hint or "Điểm trường",
                    "campaign_id": camp_id
                }
                col_name = "campaigns"

    if not wp and waypoint_id:
        school = await db.schools.find_one({
            "$or": [{"id": waypoint_id}, {"code": waypoint_id}],
            "is_deleted": {"$ne": True}
        })
        if school:
            wp = {
                "id": school.get("id") or waypoint_id,
                "school_id": school.get("id") or waypoint_id,
                "name": school.get("name") or "Điểm trường",
                "campaign_id": campaign_id_hint or trip_id
            }
            col_name = "campaigns"

    return wp, col_name


async def _persist_survey_ticket(
    db,
    wp: dict,
    col_name: str,
    trip_id: str,
    waypoint_id: str,
    student_name: str,
    phone: str,
    birth_date: Optional[str] = "",
    email: Optional[str] = "",
    grade: Optional[str] = "",
    interested_majors: Optional[List[str]] = None,
    answers: Optional[Dict[str, Any]] = None,
    notes: Optional[str] = "",
    source: str = "QR_ONLINE",
    collected_by_staff_id: Optional[str] = None,
    collected_by_staff_name: Optional[str] = None,
    collected_by_username: Optional[str] = None,
    scan_image_url: Optional[str] = None,
    scan_back_image_url: Optional[str] = None,
) -> str:
    """Lưu phiếu khảo sát vào collection tương ứng và đồng bộ bộ đếm trường học."""
    now = datetime.now(timezone.utc)
    ticket_id = str(uuid.uuid4())
    effective_wp_id = wp.get("id") or waypoint_id

    ticket_doc = {
        "id": ticket_id,
        "waypoint_id": effective_wp_id,
        "school_id": wp.get("school_id"),
        "school_name": wp.get("name"),
        "student_name": student_name.strip(),
        "phone": phone,
        "birth_date": (birth_date or "").strip(),
        "email": (email or "").strip(),
        "grade": (grade or "").strip(),
        "interested_majors": interested_majors or [],
        "answers": answers or {},
        "notes": (notes or "").strip(),
        "source": source,
        "collected_by_staff_id": collected_by_staff_id,
        "collected_by_staff_name": collected_by_staff_name,
        "collected_by_username": collected_by_username,
        "scan_image_url": scan_image_url,
        "scan_back_image_url": scan_back_image_url,
        "tickets_collected": 1,
        "collection_date": now,
        "created_at": now,
        "is_deleted": False
    }

    if col_name == "campaign_waypoints":
        await db.campaign_waypoints.update_one(
            {"id": effective_wp_id},
            {"$push": {"tickets": ticket_doc}, "$set": {"updated_at": now}}
        )
    elif col_name == "waypoints":
        await db.waypoints.update_one(
            {"id": effective_wp_id},
            {"$push": {"tickets": ticket_doc}, "$set": {"updated_at": now}}
        )
    else:
        target_camp_id = wp.get("campaign_id") or trip_id
        res = await db.campaigns.update_one(
            {"$or": [{"id": target_camp_id}, {"_id": target_camp_id}]},
            {"$push": {"tickets": ticket_doc}, "$set": {"updated_at": now}}
        )
        if res.matched_count == 0 and trip_id:
            await db.admission_trips.update_one(
                {"id": trip_id},
                {"$push": {"tickets": ticket_doc}, "$set": {"updated_at": now}}
            )

    school_id = wp.get("school_id")
    if school_id:
        try:
            await increment_school_tickets(db, school_id, 1)
        except Exception as e:
            logger.warning(f"Could not increment school tickets for {school_id}: {e}")

    try:
        from app.services.zalo_service import enqueue_survey_zalo_message
        await enqueue_survey_zalo_message(
            db=db,
            student_name=student_name,
            phone=phone,
            campaign_id=str(wp.get("campaign_id") or trip_id or ""),
            source=source or "qr_survey",
            interested_majors=interested_majors or [],
        )
    except Exception as ze:
        logger.warning(f"Zalo enqueue skipped: {ze}")

    return ticket_id


def build_default_questions(majors=None, fields_enabled=None):
    majors_list = majors if (majors and len(majors) > 0) else list(DEFAULT_MAJORS_LIST)
    fields = fields_enabled or {
        "student_name": True,
        "phone": True,
        "grade": True,
        "email": False,
        "notes": True
    }
    questions = [
        {
            "id": "student_name",
            "type": "text",
            "title": "Họ và tên học sinh",
            "placeholder": "Nhập họ và tên đầy đủ của bạn",
            "required": True,
            "is_core": True,
            "options": []
        },
        {
            "id": "phone",
            "type": "text",
            "title": "Số điện thoại liên hệ",
            "placeholder": "Nhập số điện thoại",
            "required": True,
            "is_core": True,
            "options": []
        }
    ]
    if fields.get("grade", True):
        questions.append({
            "id": "grade",
            "type": "radio",
            "title": "Khối lớp hiện tại",
            "required": False,
            "is_core": False,
            "options": ["Khối 12", "Khối 11", "Khối 10"]
        })
    if len(majors_list) > 0:
        questions.append({
            "id": "majors",
            "type": "checkbox",
            "title": "Ngành học bạn quan tâm",
            "required": False,
            "is_core": False,
            "options": list(majors_list)
        })
    if fields.get("notes", True):
        questions.append({
            "id": "notes",
            "type": "textarea",
            "title": "Ghi chú & Nguyện vọng khác",
            "placeholder": "Để lại câu hỏi hoặc thắc mắc cần tư vấn thêm...",
            "required": False,
            "is_core": False,
            "options": []
        })
    return questions


# =========================================================================
# 1. PUBLIC APIS DÀNH CHO HỌC SINH (KHÔNG CẦN ĐĂNG NHẬP)
# =========================================================================

@router.get("/surveys/public/{trip_id}/{waypoint_id}")
async def get_public_survey_info(trip_id: str, waypoint_id: str):
    """
    API Công khai để học sinh quét QR tải thông tin trường và câu hỏi khảo sát.
    Hỗ trợ cả chuyến đi đã deploy (campaign_waypoints) và chiến dịch đang lập kế hoạch (campaign.destinations).
    """
    db = get_database()
    
    # 1. Tìm waypoint trong campaign_waypoints hoặc waypoints
    wp = await db.campaign_waypoints.find_one({"id": waypoint_id, "is_deleted": {"$ne": True}})
    if not wp:
        wp = await db.waypoints.find_one({"id": waypoint_id, "is_deleted": {"$ne": True}})

    # 2. Lấy thông tin chuyến đi hoặc chiến dịch (hỗ trợ cả trip.id và trip_code)
    trip = await db.admission_trips.find_one({
        "$or": [{"id": trip_id}, {"trip_code": trip_id}],
        "is_deleted": {"$ne": True}
    })
    resolved_trip_id = trip.get("id") if trip else trip_id
    trip_name = trip.get("name") if trip else "Chuyến đi tuyển sinh"
    campaign_id = trip.get("campaign_id") if trip else (wp.get("campaign_id") if wp else trip_id)

    # Nếu chưa thấy wp theo id chính xác và waypoint_id là school_id: lọc theo trip_id / campaign_id
    if not wp and (resolved_trip_id or campaign_id):
        scope_or = [{"trip_id": resolved_trip_id}]
        if campaign_id:
            scope_or.append({"campaign_id": campaign_id})
        wp = await db.campaign_waypoints.find_one({
            "$and": [
                {"$or": [{"school_id": waypoint_id}, {"id": waypoint_id}]},
                {"$or": scope_or},
            ],
            "is_deleted": {"$ne": True}
        })

    camp = None
    if campaign_id:
        camp = await db.campaigns.find_one({"$or": [{"id": campaign_id}, {"_id": campaign_id}], "is_deleted": {"$ne": True}})

    # Nếu chưa tìm thấy wp trong waypoints (trường hợp quét QR khi chiến dịch đang planning hoặc test mẫu)
    if not wp:
        if not camp:
            # Tìm xem waypoint_id có thuộc về chiến dịch nào không
            camp = await db.campaigns.find_one({
                "$or": [
                    {"id": trip_id},
                    {"destinations.id": waypoint_id},
                    {"destinations.school_id": waypoint_id}
                ],
                "is_deleted": {"$ne": True}
            })

        if camp:
            campaign_id = camp.get("id") or str(camp.get("_id"))
            campaign_name = camp.get("name") or "Chiến dịch tuyển sinh"
            trip_name = campaign_name
            # Tìm destination phù hợp
            dest = None
            for d in camp.get("destinations") or []:
                if d.get("id") == waypoint_id or d.get("school_id") == waypoint_id:
                    dest = d
                    break
            if not dest and camp.get("destinations"):
                dest = camp["destinations"][0]

            if dest:
                wp = {
                    "id": dest.get("id") or dest.get("school_id") or waypoint_id,
                    "school_id": dest.get("school_id") or dest.get("id"),
                    "name": dest.get("name") or "Điểm trường",
                    "address": dest.get("address") or "",
                    "campaign_id": campaign_id,
                    "custom_survey_config": dest.get("custom_survey_config")
                }

    # Nếu vẫn chưa thấy wp, thử tìm trực tiếp trong danh bạ trường học (schools)
    if not wp:
        school = await db.schools.find_one({
            "$or": [{"id": waypoint_id}, {"code": waypoint_id}],
            "is_deleted": {"$ne": True}
        })
        if school:
            wp = {
                "id": school.get("id") or waypoint_id,
                "school_id": school.get("id") or waypoint_id,
                "name": school.get("name") or "Điểm trường",
                "address": school.get("address") or "",
                "campaign_id": campaign_id
            }

    if not wp:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy điểm trường khảo sát hoặc lộ trình đã thay đổi."
        )

    # 3. Lấy cấu hình khảo sát: Ưu tiên form riêng của điểm trường (custom_survey_config), nếu không có thì lấy form chung của Campaign
    survey_config = None
    campaign_name = (camp.get("name") if camp else None) or trip_name or "Chiến dịch tuyển sinh"
    if wp.get("custom_survey_config"):
        survey_config = dict(wp["custom_survey_config"])
    elif camp and camp.get("survey_config"):
        survey_config = dict(camp["survey_config"])

    if not survey_config:
        survey_config = {
            "title": "Khảo Sát Nguyện Vọng Tuyển Sinh 2026",
            "description": "Chỉ 30 giây điền thông tin để nhận ngay bí kíp săn học bổng, điểm chuẩn mới nhất và tư vấn chọn đúng ngành yêu thích cùng Đại học Lạc Hồng nhé!",
            "mode": "internal",
            "external_google_form_url": None,
            "prefill_entry_id": None,
            "questions": build_default_questions(list(DEFAULT_MAJORS_LIST)),
            "majors": list(DEFAULT_MAJORS_LIST),
            "fields_enabled": {
                "student_name": True,
                "phone": True,
                "grade": True,
                "email": False,
                "notes": True
            }
        }
    else:
        # Đảm bảo luôn có mảng questions chuẩn
        if not survey_config.get("questions") or len(survey_config["questions"]) == 0:
            survey_config["questions"] = build_default_questions(
                survey_config.get("majors"),
                survey_config.get("fields_enabled")
            )
        survey_config["mode"] = survey_config.get("mode") or "internal"

    # Tuyệt đối không lộ webhook_secret ra API công khai
    survey_config.pop("webhook_secret", None)

    # Nếu đang dùng Google Form ngoài, tự động tạo link điền sẵn (Pre-filled link) theo điểm trường
    redirect_url = None
    if survey_config.get("mode") == "google_form" and survey_config.get("external_google_form_url"):
        redirect_url = build_google_form_redirect_url(
            survey_config.get("external_google_form_url"),
            survey_config.get("prefill_entry_id"),
            trip_id,
            wp.get("id") or waypoint_id
        )
    survey_config["redirect_url"] = redirect_url

    return {
        "success": True,
        "school": {
            "school_id": wp.get("school_id") or wp.get("id"),
            "waypoint_id": wp.get("id"),
            "name": wp.get("name") or "Điểm trường",
            "address": wp.get("address") or ""
        },
        "trip": {
            "trip_id": trip_id,
            "trip_name": trip_name,
            "campaign_id": campaign_id,
            "campaign_name": campaign_name
        },
        "survey_config": survey_config
    }


@router.post("/surveys/public/submit")
async def submit_public_survey(data: PublicSurveySubmitRequest):
    """
    Học sinh nộp phiếu khảo sát online:
    - Kiểm tra số điện thoại hợp lệ (10 số)
    - Tự động nhúng phiếu vào `campaign_waypoints` hoặc `campaigns.tickets`
    - Tự động gọi `increment_school_tickets` để cập nhật bảng `schools`
    """
    db = get_database()
    name = data.student_name.strip()
    if not name:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Vui lòng nhập họ và tên của bạn."
        )

    phone = clean_phone_number(data.phone)
    if not re.match(r"^0\d{9}$", phone):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Số điện thoại không hợp lệ. Vui lòng nhập số điện thoại gồm 10 chữ số."
        )

    wp, col_name = await _resolve_survey_target(db, data.trip_id, data.waypoint_id)
    if not wp:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy điểm trường của chuyến đi."
        )

    collected_by_staff_id = (data.staff_id or "").strip() or None
    collected_by_staff_name = None
    collected_by_username = None
    if collected_by_staff_id:
        staff_doc = await db.users.find_one(
            {
                "$or": [{"id": collected_by_staff_id}, {"username": collected_by_staff_id}],
                "is_deleted": {"$ne": True},
            }
        )
        if staff_doc:
            collected_by_staff_id = str(staff_doc.get("id") or collected_by_staff_id)
            collected_by_staff_name = (
                staff_doc.get("full_name") or staff_doc.get("name") or staff_doc.get("username")
            )
            collected_by_username = staff_doc.get("username")

    # Nếu SĐT này đã điền phiếu tại cùng điểm trường -> cập nhật đè thông tin mới nhất vào chính phiếu cũ (không tạo trùng, không cộng thêm +1 tổng phiếu)
    now_dt = datetime.now(timezone.utc)
    existing_idx = None
    existing_ticket = None
    target_collection = None
    target_filter = None
    current_tickets_list: List[Dict[str, Any]] = []

    if col_name in ("campaign_waypoints", "waypoints"):
        target_collection = db.campaign_waypoints if col_name == "campaign_waypoints" else db.waypoints
        effective_wp_id = wp.get("id") or data.waypoint_id
        target_filter = {"id": effective_wp_id}
        fresh_wp = await target_collection.find_one(target_filter)
        current_tickets_list = list((fresh_wp or wp).get("tickets") or [])
        for idx in range(len(current_tickets_list) - 1, -1, -1):
            t = current_tickets_list[idx]
            if (
                not t.get("is_deleted")
                and t.get("source") != "MANUAL_COUNT"
                and clean_phone_number(t.get("phone") or "") == phone
            ):
                existing_idx = idx
                existing_ticket = t
                break
    else:
        target_camp_id = wp.get("campaign_id") or data.trip_id
        camp_doc = await db.campaigns.find_one({"$or": [{"id": target_camp_id}, {"_id": target_camp_id}]})
        if camp_doc:
            target_collection = db.campaigns
            target_filter = {"_id": camp_doc["_id"]}
            current_tickets_list = list(camp_doc.get("tickets") or [])
            match_wp_ids = {x for x in (data.waypoint_id, wp.get("id"), wp.get("school_id")) if x}
            for idx in range(len(current_tickets_list) - 1, -1, -1):
                t = current_tickets_list[idx]
                t_match = (t.get("waypoint_id") in match_wp_ids) or (t.get("school_id") in match_wp_ids)
                if (
                    t_match
                    and not t.get("is_deleted")
                    and t.get("source") != "MANUAL_COUNT"
                    and clean_phone_number(t.get("phone") or "") == phone
                ):
                    existing_idx = idx
                    existing_ticket = t
                    break

    if existing_ticket is not None and existing_idx is not None and target_collection is not None and target_filter is not None:
        updated_tk = dict(existing_ticket)
        updated_tk["student_name"] = name
        updated_tk["phone"] = phone
        if data.grade is not None and str(data.grade).strip():
            updated_tk["grade"] = str(data.grade).strip()
        if data.interested_majors is not None and len(data.interested_majors) > 0:
            updated_tk["interested_majors"] = list(data.interested_majors)
        if data.answers is not None and len(data.answers) > 0:
            merged_answers = dict(updated_tk.get("answers") or {})
            merged_answers.update(data.answers)
            updated_tk["answers"] = merged_answers
        if data.notes is not None and str(data.notes).strip():
            updated_tk["notes"] = str(data.notes).strip()
        if collected_by_staff_id and not updated_tk.get("collected_by_staff_id"):
            updated_tk["collected_by_staff_id"] = collected_by_staff_id
            updated_tk["collected_by_staff_name"] = collected_by_staff_name
            updated_tk["collected_by_username"] = collected_by_username
        updated_tk["updated_at"] = now_dt

        current_tickets_list[existing_idx] = updated_tk
        await target_collection.update_one(
            target_filter,
            {"$set": {"tickets": current_tickets_list, "updated_at": now_dt}},
        )

        # Đồng bộ tên & ngành quan tâm mới nhất sang hộp thư Zalo (không gửi lại tin chào nếu đã từng gửi)
        try:
            from app.services.zalo_service import enqueue_survey_zalo_message
            await enqueue_survey_zalo_message(
                db=db,
                student_name=name,
                phone=phone,
                campaign_id=str(wp.get("campaign_id") or data.trip_id or ""),
                source="QR_ONLINE",
                interested_majors=updated_tk.get("interested_majors") or [],
            )
        except Exception as ze:
            logger.warning(f"Zalo sync on duplicate update skipped: {ze}")

        return {
            "success": True,
            "updated": True,
            "message": f"Cảm ơn bạn {name}! Thông tin khảo sát của bạn đã được cập nhật thành công.",
            "ticket_id": updated_tk.get("id"),
        }

    ticket_id = await _persist_survey_ticket(
        db=db,
        wp=wp,
        col_name=col_name,
        trip_id=data.trip_id,
        waypoint_id=data.waypoint_id,
        student_name=name,
        phone=phone,
        grade=data.grade,
        interested_majors=data.interested_majors,
        answers=data.answers,
        notes=data.notes,
        source="QR_ONLINE",
        collected_by_staff_id=collected_by_staff_id,
        collected_by_staff_name=collected_by_staff_name,
        collected_by_username=collected_by_username,
    )

    return {
        "success": True,
        "updated": False,
        "message": f"Cảm ơn bạn {name}! Thông tin khảo sát nguyện vọng tuyển sinh đã được gửi thành công.",
        "ticket_id": ticket_id
    }


@router.post("/surveys/webhook/google-form")
async def receive_google_form_webhook(
    data: GoogleFormWebhookRequest,
    x_webhook_secret: Optional[str] = Header(None, alias="X-Webhook-Secret")
):
    """
    Webhook nhận dữ liệu realtime từ Google Apps Script (onFormSubmit) khi dùng Google Form có sẵn.
    - Xác thực qua X-Webhook-Secret hoặc data.webhook_secret.
    - Tự động tách `trip_id|waypoint_id` từ trường Pre-filled (`context_code`).
    - Lưu đồng bộ vào MongoDB và tự tăng `total_tickets` cho trường như form nội bộ.
    """
    db = get_database()
    provided_secret = (x_webhook_secret or data.webhook_secret or "").strip()

    # Tách trip_id & waypoint_id từ context_code (Pre-filled field)
    trip_id = (data.trip_id or "").strip()
    waypoint_id = (data.waypoint_id or "").strip()
    if data.context_code and "|" in data.context_code:
        parts = [p.strip() for p in data.context_code.split("|", 1)]
        if len(parts) == 2:
            trip_id = trip_id or parts[0]
            waypoint_id = waypoint_id or parts[1]

    wp, col_name = await _resolve_survey_target(
        db=db,
        trip_id=trip_id or None,
        waypoint_id=waypoint_id or None,
        campaign_id_hint=data.campaign_id,
        school_name_hint=data.school_name
    )
    if not wp:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không xác định được điểm trường/chuyến đi từ dữ liệu Google Form."
        )

    # Xác thực webhook_secret từ cấu hình riêng của trường hoặc cấu hình chung của chiến dịch
    expected_secrets = set()
    if wp.get("custom_survey_config") and wp["custom_survey_config"].get("webhook_secret"):
        expected_secrets.add(str(wp["custom_survey_config"]["webhook_secret"]).strip())

    camp_id = wp.get("campaign_id") or data.campaign_id or trip_id
    if camp_id:
        camp = await db.campaigns.find_one({"$or": [{"id": camp_id}, {"_id": camp_id}], "is_deleted": {"$ne": True}})
        if camp:
            if camp.get("survey_config") and camp["survey_config"].get("webhook_secret"):
                expected_secrets.add(str(camp["survey_config"]["webhook_secret"]).strip())
            for d in camp.get("destinations") or []:
                if (d.get("id") == wp.get("id") or d.get("school_id") == wp.get("school_id")) and d.get("custom_survey_config"):
                    sec = d["custom_survey_config"].get("webhook_secret")
                    if sec:
                        expected_secrets.add(str(sec).strip())

    if not expected_secrets or provided_secret not in expected_secrets:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Webhook secret không hợp lệ hoặc chiến dịch chưa bật Google Form Webhook."
        )

    name = (data.student_name or "").strip() or "Học sinh"
    phone = clean_phone_number(data.phone)
    if not re.match(r"^0\d{9}$", phone):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Số điện thoại không hợp lệ (cần 10 chữ số bắt đầu bằng 0)."
        )

    # Chống trùng lặp trong vòng 60 giây cho cùng SĐT tại cùng điểm trường
    existing_tickets = wp.get("tickets") or []
    now = datetime.now(timezone.utc)
    for t in existing_tickets[-20:]:
        if t.get("phone") == phone and not t.get("is_deleted"):
            created = t.get("created_at")
            if isinstance(created, datetime):
                if created.tzinfo is None:
                    created = created.replace(tzinfo=timezone.utc)
                if abs((now - created).total_seconds()) < 60:
                    return {
                        "success": True,
                        "duplicate_skipped": True,
                        "message": "Phiếu đã được đồng bộ trước đó.",
                        "ticket_id": t.get("id")
                    }

    ticket_id = await _persist_survey_ticket(
        db=db,
        wp=wp,
        col_name=col_name,
        trip_id=trip_id or camp_id or "",
        waypoint_id=waypoint_id or wp.get("id") or "",
        student_name=name,
        phone=phone,
        grade=data.grade,
        interested_majors=data.interested_majors,
        answers=data.answers,
        notes=data.notes,
        source="GOOGLE_FORM_WEBHOOK"
    )

    return {
        "success": True,
        "message": "Đã đồng bộ phiếu khảo sát từ Google Form vào IRS thành công.",
        "ticket_id": ticket_id,
        "school_name": wp.get("name")
    }


# =========================================================================
# 2. CẤP ĐỘ CHIẾN DỊCH: QUẢN LÝ CẤU HÌNH & XEM PHIẾU THEO CHIẾN DỊCH
# =========================================================================

@router.get("/campaigns/{campaign_id}/survey-config")
async def get_campaign_survey_config(
    campaign_id: str,
    school_id: Optional[str] = Query(None, description="ID của điểm trường nếu muốn lấy cấu hình riêng"),
    current_user: dict = Depends(get_current_user)
):
    """
    Lấy cấu hình form khảo sát.
    - Nếu truyền school_id: kiểm tra xem trường đó có cấu hình riêng (custom_survey_config) hay không.
    - Nếu không: trả về cấu hình form chung của chiến dịch.
    """
    db = get_database()
    camp = await db.campaigns.find_one({"$or": [{"id": campaign_id}, {"_id": campaign_id}], "is_deleted": {"$ne": True}})
    if not camp:
        raise HTTPException(status_code=404, detail="Không tìm thấy chiến dịch")

    # Mặc định lấy cấu hình chung của campaign
    camp_cfg = camp.get("survey_config") or {}
    title = camp_cfg.get("title") or "Khảo Sát Nguyện Vọng Tuyển Sinh 2026"
    description = camp_cfg.get(
        "description",
        "Chỉ 30 giây điền thông tin để nhận ngay bí kíp săn học bổng, điểm chuẩn mới nhất và tư vấn chọn đúng ngành yêu thích cùng Đại học Lạc Hồng nhé!",
    )
    majors = camp_cfg.get("majors") or list(DEFAULT_MAJORS_LIST)
    fields_enabled = camp_cfg.get("fields_enabled") or {
        "student_name": True,
        "phone": True,
        "grade": True,
        "email": False,
        "notes": True
    }
    questions = camp_cfg.get("questions")
    if not questions or len(questions) == 0:
        questions = build_default_questions(majors, fields_enabled)

    config = {
        "title": title,
        "description": description,
        "mode": camp_cfg.get("mode") or "internal",
        "external_google_form_url": camp_cfg.get("external_google_form_url") or "",
        "prefill_entry_id": camp_cfg.get("prefill_entry_id") or "",
        "webhook_secret": camp_cfg.get("webhook_secret") or "",
        "google_form_id": camp_cfg.get("google_form_id") or "",
        "google_form_name": camp_cfg.get("google_form_name") or "",
        "google_owner_user_id": camp_cfg.get("google_owner_user_id") or "",
        "google_sync_since": camp_cfg.get("google_sync_since") or "",
        "include_historical_responses": bool(camp_cfg.get("include_historical_responses", False)),
        "last_google_sync_at": camp_cfg.get("last_google_sync_at") or "",
        "questions": questions,
        "majors": majors,
        "fields_enabled": fields_enabled,
        "is_custom": False,
        "school_id": None,
        "school_name": None
    }

    if school_id and school_id != "default":
        # Tìm trường trong campaign_waypoints hoặc destinations
        wp = await db.campaign_waypoints.find_one({
            "campaign_id": campaign_id,
            "$or": [{"school_id": school_id}, {"id": school_id}],
            "is_deleted": {"$ne": True}
        })
        school_name = (wp.get("name") if wp else "") or "Điểm trường"
        if not wp:
            # Thử tìm trong destinations của campaign
            for d in camp.get("destinations") or []:
                if d.get("school_id") == school_id or d.get("id") == school_id:
                    school_name = d.get("name") or school_name
                    if d.get("custom_survey_config"):
                        wp = {"custom_survey_config": d["custom_survey_config"], "name": school_name}
                    break

        if wp and wp.get("custom_survey_config"):
            custom_cfg = wp["custom_survey_config"]
            c_questions = custom_cfg.get("questions")
            if not c_questions or len(c_questions) == 0:
                c_questions = build_default_questions(custom_cfg.get("majors"), custom_cfg.get("fields_enabled"))
            config = {
                "title": custom_cfg.get("title") or title,
                "description": custom_cfg.get("description") if custom_cfg.get("description") is not None else description,
                "mode": custom_cfg.get("mode") or "internal",
                "external_google_form_url": custom_cfg.get("external_google_form_url") or "",
                "prefill_entry_id": custom_cfg.get("prefill_entry_id") or "",
                "webhook_secret": custom_cfg.get("webhook_secret") or camp_cfg.get("webhook_secret") or "",
                "google_form_id": custom_cfg.get("google_form_id") or "",
                "google_form_name": custom_cfg.get("google_form_name") or "",
                "google_owner_user_id": custom_cfg.get("google_owner_user_id") or "",
                "google_sync_since": custom_cfg.get("google_sync_since") or "",
                "include_historical_responses": bool(custom_cfg.get("include_historical_responses", False)),
                "last_google_sync_at": custom_cfg.get("last_google_sync_at") or "",
                "questions": c_questions,
                "majors": custom_cfg.get("majors") or majors,
                "fields_enabled": custom_cfg.get("fields_enabled") or fields_enabled,
                "is_custom": True,
                "school_id": school_id,
                "school_name": school_name
            }
        else:
            config["school_id"] = school_id
            config["school_name"] = school_name
            config["is_custom"] = False

    return {
        "success": True,
        "campaign_id": campaign_id,
        "campaign_name": camp.get("name"),
        "survey_config": config
    }


@router.put("/campaigns/{campaign_id}/survey-config")
async def update_campaign_survey_config(
    campaign_id: str,
    config: SurveyConfigSchema,
    school_id: Optional[str] = Query(None, description="ID của điểm trường nếu muốn cập nhật cấu hình riêng"),
    current_user: dict = Depends(get_current_admin_user)
):
    """
    Cập nhật cấu hình form khảo sát (hỗ trợ cả Form nội bộ và Google Form ngoài).
    - Nếu có school_id: lưu vào cấu hình riêng của trường (custom_survey_config).
    - Nếu không: lưu vào cấu hình chung của toàn bộ chiến dịch.
    """
    db = get_database()
    camp = await db.campaigns.find_one({"$or": [{"id": campaign_id}, {"_id": campaign_id}], "is_deleted": {"$ne": True}})
    if not camp:
        raise HTTPException(status_code=404, detail="Không tìm thấy chiến dịch")

    now = datetime.now(timezone.utc)
    config_dict = config.model_dump()

    # Chuẩn hóa mode và URL Google Form
    mode = (config_dict.get("mode") or "internal").strip()
    if mode not in ("internal", "google_form"):
        mode = "internal"
    config_dict["mode"] = mode

    if mode == "google_form":
        ext_url = (config_dict.get("external_google_form_url") or "").strip()
        if not (ext_url.startswith("http://") or ext_url.startswith("https://")):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Vui lòng nhập đường dẫn Google Form hợp lệ (bắt đầu bằng https://)."
            )
        config_dict["external_google_form_url"] = ext_url
        config_dict["prefill_entry_id"] = normalize_prefill_entry_id(config_dict.get("prefill_entry_id"))

        # Tự sinh hoặc giữ nguyên webhook_secret để dùng với Google Apps Script
        existing_secret = (config_dict.get("webhook_secret") or "").strip()
        if not existing_secret:
            existing_secret = ((camp.get("survey_config") or {}).get("webhook_secret") or "").strip()
        if not existing_secret:
            existing_secret = secrets.token_hex(16)
        config_dict["webhook_secret"] = existing_secret

        # Nếu chọn Google Form qua tài khoản Google: lưu google_owner_user_id và mốc google_sync_since (Lớp 2)
        g_form_id = (config_dict.get("google_form_id") or "").strip()
        if g_form_id:
            prev_cfg = camp.get("survey_config") or {}
            scope_sid = school_id or config.school_id
            if scope_sid and scope_sid != "default":
                for d in camp.get("destinations") or []:
                    if (d.get("school_id") == scope_sid or d.get("id") == scope_sid) and d.get("custom_survey_config"):
                        prev_cfg = d["custom_survey_config"]
                        break
            prev_form_id = (prev_cfg.get("google_form_id") or "").strip()
            config_dict["google_form_id"] = g_form_id
            config_dict["google_owner_user_id"] = (config_dict.get("google_owner_user_id") or "").strip() or current_user["id"]
            # Chỉ giữ nguyên google_sync_since nếu vẫn là cùng form đó; nếu gắn mới/đổi form thì đặt mốc từ hiện tại
            if prev_form_id == g_form_id and prev_cfg.get("google_sync_since"):
                config_dict["google_sync_since"] = prev_cfg["google_sync_since"]
            elif not config_dict.get("google_sync_since"):
                config_dict["google_sync_since"] = now.isoformat()
            config_dict["include_historical_responses"] = bool(config_dict.get("include_historical_responses", False))

    target_school_id = school_id or config.school_id
    if target_school_id and target_school_id != "default":
        # Lưu vào cấu hình riêng cho trường
        config_dict["is_custom"] = True
        config_dict["school_id"] = target_school_id
        await db.campaign_waypoints.update_many(
            {"campaign_id": campaign_id, "$or": [{"school_id": target_school_id}, {"id": target_school_id}]},
            {"$set": {"custom_survey_config": config_dict, "updated_at": now}}
        )
        # Cập nhật trong destinations của campaign
        destinations = camp.get("destinations") or []
        for d in destinations:
            if d.get("school_id") == target_school_id or d.get("id") == target_school_id:
                d["custom_survey_config"] = config_dict
        await db.campaigns.update_one(
            {"$or": [{"id": campaign_id}, {"_id": campaign_id}]},
            {"$set": {"destinations": destinations, "updated_at": now}}
        )
        return {
            "success": True,
            "message": "Đã lưu cấu hình form riêng cho điểm trường thành công!",
            "survey_config": config_dict
        }
    else:
        # Lưu vào cấu hình chung của chiến dịch
        config_dict["is_custom"] = False
        config_dict["school_id"] = None
        await db.campaigns.update_one(
            {"$or": [{"id": campaign_id}, {"_id": campaign_id}]},
            {"$set": {"survey_config": config_dict, "updated_at": now}}
        )
        return {
            "success": True,
            "message": "Đã lưu cấu hình form chung của chiến dịch thành công!",
            "survey_config": config_dict
        }


@router.post("/campaigns/{campaign_id}/surveys/import")
async def import_campaign_surveys_csv(
    campaign_id: str,
    waypoint_id: str = Form(..., description="ID của điểm trường nhận phiếu"),
    file: UploadFile = File(...),
    current_user: dict = Depends(get_current_admin_user)
):
    """
    Import kết quả khảo sát từ file CSV hoặc Excel (.xlsx) tải từ Google Sheets/Google Form.
    Tự động nhận diện cột Họ tên, SĐT, Khối lớp, Ngành quan tâm, Ghi chú và chống trùng SĐT.
    """
    db = get_database()
    camp = await db.campaigns.find_one({"$or": [{"id": campaign_id}, {"_id": campaign_id}], "is_deleted": {"$ne": True}})
    if not camp:
        raise HTTPException(status_code=404, detail="Không tìm thấy chiến dịch.")

    trip_id = camp.get("deployed_trip_id") or camp.get("trip_id") or campaign_id
    wp, col_name = await _resolve_survey_target(db, trip_id, waypoint_id, campaign_id_hint=campaign_id)
    if not wp:
        raise HTTPException(status_code=404, detail="Không tìm thấy điểm trường mục tiêu trong chiến dịch.")

    raw_bytes = await file.read()
    filename = (file.filename or "").lower()
    rows: List[Dict[str, str]] = []

    if filename.endswith(".xlsx") or filename.endswith(".xls"):
        try:
            import openpyxl
            wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), data_only=True)
            ws = wb.active
            all_vals = list(ws.iter_rows(values_only=True))
            if len(all_vals) >= 2:
                headers = [str(h).strip() if h is not None else f"col_{i}" for i, h in enumerate(all_vals[0])]
                for r in all_vals[1:]:
                    if not any(v is not None and str(v).strip() != "" for v in r):
                        continue
                    rows.append({headers[i]: (str(r[i]).strip() if i < len(r) and r[i] is not None else "") for i in range(len(headers))})
        except Exception as e:
            raise HTTPException(status_code=400, detail=f"Không thể đọc file Excel: {e}")
    else:
        try:
            text = raw_bytes.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = raw_bytes.decode("latin-1", errors="ignore")
        reader = csv.DictReader(io.StringIO(text))
        for r in reader:
            rows.append({(k or "").strip(): (v or "").strip() for k, v in r.items() if k is not None})

    if not rows:
        raise HTTPException(status_code=400, detail="File không có dữ liệu khảo sát để import.")

    # Lấy tập SĐT đã có tại điểm trường để tránh import trùng
    existing_phones = {
        clean_phone_number(t.get("phone", ""))
        for t in (wp.get("tickets") or [])
        if not t.get("is_deleted") and t.get("phone")
    }

    def pick_field(row: Dict[str, str], keywords: List[str]) -> str:
        for k, v in row.items():
            kl = k.lower()
            if any(kw in kl for kw in keywords) and v:
                return v
        return ""

    imported = 0
    skipped_duplicates = 0
    skipped_invalid = 0

    for row in rows:
        raw_phone = pick_field(row, ["điện thoại", "sdt", "sđt", "phone", "zalo", "liên hệ"])
        phone = clean_phone_number(raw_phone)
        if not re.match(r"^0\d{9}$", phone):
            skipped_invalid += 1
            continue

        if phone in existing_phones:
            skipped_duplicates += 1
            continue

        student_name = pick_field(row, ["họ và tên", "họ tên", "tên học sinh", "name", "tên"]) or "Học sinh"
        grade = pick_field(row, ["khối", "lớp", "grade", "class"])
        majors_raw = pick_field(row, ["ngành", "major", "nguyện vọng"])
        majors = [m.strip() for m in re.split(r"[,;]", majors_raw) if m.strip()] if majors_raw else []
        notes = pick_field(row, ["ghi chú", "câu hỏi", "note", "thắc mắc"])

        await _persist_survey_ticket(
            db=db,
            wp=wp,
            col_name=col_name,
            trip_id=trip_id,
            waypoint_id=wp.get("id") or waypoint_id,
            student_name=student_name,
            phone=phone,
            grade=grade,
            interested_majors=majors,
            answers=row,
            notes=notes,
            source="GOOGLE_SHEET_IMPORT"
        )
        existing_phones.add(phone)
        imported += 1

    return {
        "success": True,
        "message": f"Đã import {imported} phiếu khảo sát vào {wp.get('name', 'điểm trường')} (bỏ qua {skipped_duplicates} trùng SĐT, {skipped_invalid} dòng thiếu/sai SĐT).",
        "imported": imported,
        "skipped_duplicates": skipped_duplicates,
        "skipped_invalid": skipped_invalid,
        "total_rows": len(rows)
    }


@router.delete("/campaigns/{campaign_id}/survey-config/school/{school_id}")
async def revert_school_survey_config(
    campaign_id: str,
    school_id: str,
    current_user: dict = Depends(get_current_admin_user)
):
    """Khôi phục điểm trường về sử dụng form chung của chiến dịch."""
    db = get_database()
    now = datetime.now(timezone.utc)
    await db.campaign_waypoints.update_many(
        {"campaign_id": campaign_id, "$or": [{"school_id": school_id}, {"id": school_id}]},
        {"$unset": {"custom_survey_config": ""}, "$set": {"updated_at": now}}
    )
    camp = await db.campaigns.find_one({"$or": [{"id": campaign_id}, {"_id": campaign_id}]})
    if camp:
        destinations = camp.get("destinations") or []
        for d in destinations:
            if d.get("school_id") == school_id or d.get("id") == school_id:
                d.pop("custom_survey_config", None)
        await db.campaigns.update_one(
            {"$or": [{"id": campaign_id}, {"_id": campaign_id}]},
            {"$set": {"destinations": destinations, "updated_at": now}}
        )
    return {
        "success": True,
        "message": "Đã khôi phục điểm trường về sử dụng mẫu form chung thành công!"
    }


@router.get("/campaigns/{campaign_id}/survey-responses")
async def get_campaign_survey_responses(
    campaign_id: str,
    trip_id: Optional[str] = Query(None, description="Lọc phiếu theo một chuyến đi cụ thể"),
    current_user: dict = Depends(get_current_user)
):
    """
    Lấy danh sách học sinh đã điền phiếu của chiến dịch (hoặc lọc riêng theo trip_id của chuyến đi).
    Được dùng cho Tab 'Phiếu đã nộp' trong popup Khảo sát của trang Phân công.
    """
    db = get_database()
    # Tự động đồng bộ ngầm từ Google Form nếu chiến dịch đang gắn Google Form (cooldown 30s)
    try:
        from app.services.google_forms_service import sync_campaign_google_forms
        await sync_campaign_google_forms(
            db=db,
            campaign_id=campaign_id,
            fallback_user_id=current_user.get("id"),
            force=False,
            cooldown_seconds=30,
        )
    except Exception as e:
        logger.debug(f"Silent Google Form sync skipped for campaign {campaign_id}: {e}")

    camp = await db.campaigns.find_one({"$or": [{"id": campaign_id}, {"_id": campaign_id}], "is_deleted": {"$ne": True}})
    camp_name = camp.get("name") if camp else "Chiến dịch tuyển sinh"

    # Chuẩn hóa trip_id nếu truyền trip_code
    target_trip_id = None
    if trip_id and trip_id.strip():
        t_doc = await db.admission_trips.find_one(
            {"$or": [{"id": trip_id.strip()}, {"trip_code": trip_id.strip()}], "is_deleted": {"$ne": True}},
            {"id": 1}
        )
        target_trip_id = t_doc.get("id") if t_doc else trip_id.strip()

    # Lấy toàn bộ waypoints thuộc chiến dịch (lọc theo trip_id nếu được truyền)
    deployed_trip_id = target_trip_id or (camp.get("deployed_trip_id") or camp.get("trip_id") if camp else None)
    cw_query: Dict[str, Any] = {"campaign_id": campaign_id, "is_deleted": {"$ne": True}}
    if target_trip_id:
        cw_query["trip_id"] = target_trip_id
    cw_list = await db.campaign_waypoints.find(cw_query).sort("created_at", 1).to_list(length=500)

    if target_trip_id:
        legacy_wp_or: List[Dict[str, Any]] = [{"trip_id": target_trip_id}]
    else:
        legacy_wp_or = [{"campaign_id": campaign_id}]
        if deployed_trip_id:
            legacy_wp_or.append({"trip_id": deployed_trip_id})
    legacy_wps = await db.waypoints.find({
        "$or": legacy_wp_or,
        "is_deleted": {"$ne": True}
    }).to_list(length=500)
    waypoints = cw_list + legacy_wps

    # Lấy thêm chuyến đi để map trip_name
    trip_ids = list(set([w.get("trip_id") for w in waypoints if w.get("trip_id")]))
    trips_map = {}
    if trip_ids:
        trips = await db.admission_trips.find({"id": {"$in": trip_ids}}).to_list(length=100)
        for t in trips:
            trips_map[t["id"]] = t.get("name") or "Đợt công tác"

    VALID_SURVEY_SOURCES = ("QR_ONLINE", "GOOGLE_FORM_API", "GOOGLE_FORM_WEBHOOK", "GOOGLE_SHEET_IMPORT")
    items: List[dict] = []
    seen_ticket_ids = set()
    for wp in waypoints:
        wp_name = wp.get("name") or "Điểm trường"
        s_id = wp.get("school_id") or wp.get("id")
        t_id = wp.get("trip_id")
        t_name = trips_map.get(t_id, "Đợt thực địa")

        tickets = wp.get("tickets") or []
        for t in tickets:
            if t.get("is_deleted"):
                continue
            tid = t.get("id")
            if tid and tid in seen_ticket_ids:
                continue
            if t.get("source") == "MANUAL_COUNT":
                continue
            if t.get("student_name") or t.get("source") in VALID_SURVEY_SOURCES:
                if tid:
                    seen_ticket_ids.add(tid)
                raw_dt = t.get("created_at") or t.get("collection_date")
                items.append({
                    "id": tid,
                    "trip_id": t_id,
                    "trip_name": t_name,
                    "waypoint_id": wp.get("id"),
                    "school_id": s_id,
                    "school_name": wp_name,
                    "campaign_id": campaign_id,
                    "campaign_name": camp_name,
                    "student_name": t.get("student_name") or "Học sinh",
                    "phone": t.get("phone") or "",
                    "birth_date": t.get("birth_date") or "",
                    "email": t.get("email") or "",
                    "grade": t.get("grade") or "",
                    "interested_majors": t.get("interested_majors") or [],
                    "answers": t.get("answers") or {},
                    "notes": t.get("notes") or "",
                    "source": t.get("source") or "QR_ONLINE",
                    "collected_by_staff_id": t.get("collected_by_staff_id"),
                    "collected_by_staff_name": t.get("collected_by_staff_name"),
                    "collected_by_username": t.get("collected_by_username"),
                    "scan_image_url": t.get("scan_image_url"),
                    "scan_back_image_url": t.get("scan_back_image_url"),
                    "created_at": to_vietnam_time_str(raw_dt),
                    "_raw_dt": raw_dt.isoformat() if isinstance(raw_dt, datetime) else str(raw_dt or "")
                })

    # Bao gồm cả phiếu lưu trực tiếp ở cấp chiến dịch (planning / fallback Chung chiến dịch)
    for t in (camp.get("tickets") or []) if camp else []:
        if t.get("is_deleted") or t.get("source") == "MANUAL_COUNT":
            continue
        tid = t.get("id")
        if tid and tid in seen_ticket_ids:
            continue
        if t.get("student_name") or t.get("source") in VALID_SURVEY_SOURCES:
            if tid:
                seen_ticket_ids.add(tid)
            raw_dt = t.get("created_at") or t.get("collection_date")
            items.append({
                "id": tid,
                "trip_id": camp.get("deployed_trip_id") or campaign_id,
                "trip_name": camp_name,
                "waypoint_id": t.get("waypoint_id") or "",
                "school_id": t.get("school_id") or "",
                "school_name": t.get("school_name") or "Chung chiến dịch",
                "campaign_id": campaign_id,
                "campaign_name": camp_name,
                "student_name": t.get("student_name") or "Học sinh",
                "phone": t.get("phone") or "",
                "birth_date": t.get("birth_date") or "",
                "email": t.get("email") or "",
                "grade": t.get("grade") or "",
                "interested_majors": t.get("interested_majors") or [],
                "answers": t.get("answers") or {},
                "notes": t.get("notes") or "",
                "source": t.get("source") or "QR_ONLINE",
                "collected_by_staff_id": t.get("collected_by_staff_id"),
                "collected_by_staff_name": t.get("collected_by_staff_name"),
                "collected_by_username": t.get("collected_by_username"),
                "scan_image_url": t.get("scan_image_url"),
                "scan_back_image_url": t.get("scan_back_image_url"),
                "created_at": to_vietnam_time_str(raw_dt),
                "_raw_dt": raw_dt.isoformat() if isinstance(raw_dt, datetime) else str(raw_dt or "")
            })

    # Sắp xếp mới nhất lên đầu theo timestamp gốc (không sort theo chuỗi dd/mm/yyyy)
    items.sort(key=lambda x: x.pop("_raw_dt", ""), reverse=True)

    return {
        "success": True,
        "campaign_id": campaign_id,
        "campaign_name": camp_name,
        "total": len(items),
        "responses": items
    }


# =========================================================================
# 3. CẤP ĐỘ HỆ THỐNG: TRANG QUẢN LÝ PHIẾU KHẢO SÁT TẬP TRUNG TRÊN SIDEBAR
# =========================================================================

@router.get("/surveys/all")
async def get_all_survey_responses(
    campaign_id: Optional[str] = Query(None),
    school_id: Optional[str] = Query(None),
    major: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    current_user: dict = Depends(get_current_user)
):
    """
    API Dành cho trang Quản lý Phiếu Khảo Sát trên Sidebar (/admin/surveys):
    - Đọc toàn bộ danh bạ học sinh từ tất cả các chiến dịch (0 bảng mới)
    - Bộ lọc đa chiều: Chiến dịch, Điểm trường, Ngành quan tâm
    - Tìm kiếm nhanh theo Tên, Số điện thoại
    - Trả về thống kê tổng quan (KPIs, Top ngành hot)
    """
    db = get_database()

    # Tự động đồng bộ ngầm không chặn phản hồi HTTP cho các chiến dịch đang hoạt động có gắn Google Form
    try:
        import asyncio
        from app.services.google_forms_service import sync_all_active_google_campaigns
        asyncio.create_task(
            sync_all_active_google_campaigns(
                db=db,
                fallback_user_id=current_user.get("id"),
                cooldown_seconds=15,
            )
        )
    except Exception as e:
        logger.debug(f"Silent global Google Form sync skipped: {e}")

    # 1. Truy vấn song song 5 nguồn dữ liệu với projection gọn (không tải mảng route_geometry/ảnh không cần thiết)
    import asyncio as _asyncio
    camps, schools, trips, all_cw, all_legacy_wps = await _asyncio.gather(
        db.campaigns.find(
            {"is_deleted": {"$ne": True}},
            {"id": 1, "_id": 1, "name": 1, "tickets": 1, "deployed_trip_id": 1, "trip_id": 1}
        ).to_list(length=500),
        db.schools.find({"is_deleted": {"$ne": True}}, {"id": 1, "_id": 1, "name": 1}).to_list(length=1000),
        db.admission_trips.find({"is_deleted": {"$ne": True}}, {"id": 1, "name": 1, "campaign_id": 1}).to_list(length=1000),
        db.campaign_waypoints.find(
            {"is_deleted": {"$ne": True}},
            {"id": 1, "_id": 1, "trip_id": 1, "campaign_id": 1, "school_id": 1, "name": 1, "tickets": 1}
        ).to_list(length=5000),
        db.waypoints.find(
            {"is_deleted": {"$ne": True}},
            {"id": 1, "_id": 1, "trip_id": 1, "campaign_id": 1, "school_id": 1, "name": 1, "tickets": 1}
        ).to_list(length=2000),
    )
    camps_map = {c.get("id") or str(c.get("_id")): c.get("name") for c in camps}
    schools_map = {s.get("id") or str(s.get("_id")): s.get("name") for s in schools}
    trips_map = {t.get("id"): t.get("name") for t in trips}
    trip_to_camp_map = {t.get("id"): t.get("campaign_id") for t in trips if t.get("id") and t.get("campaign_id")}

    VALID_SURVEY_SOURCES = ("QR_ONLINE", "GOOGLE_FORM_API", "GOOGLE_FORM_WEBHOOK", "GOOGLE_SHEET_IMPORT")

    all_records: List[Dict[str, Any]] = []
    seen_ticket_ids = set()

    def _append_ticket_record(
        t: dict,
        c_id: Optional[str],
        t_id: Optional[str],
        wp_id: Optional[str],
        s_id: Optional[str],
        fallback_school_name: str,
    ):
        if t.get("is_deleted") or t.get("source") == "MANUAL_COUNT":
            return
        st_name = t.get("student_name") or ""
        if not st_name and t.get("source") not in VALID_SURVEY_SOURCES:
            return
        # Bỏ qua phiếu của chiến dịch đã bị xóa mềm
        if c_id and c_id not in camps_map:
            return
        tid = t.get("id") or str(uuid.uuid4())
        if tid in seen_ticket_ids:
            return
        seen_ticket_ids.add(tid)

        wp_school_name = (schools_map.get(s_id) if s_id else None) or fallback_school_name
        wp_camp_name = camps_map.get(c_id) or "Chiến dịch tuyển sinh"
        wp_trip_name = trips_map.get(t_id) or (wp_camp_name if c_id else "Đợt thực địa")
        raw_date = t.get("created_at") or t.get("collection_date")
        if isinstance(raw_date, datetime):
            dt_norm = raw_date if raw_date.tzinfo else raw_date.replace(tzinfo=timezone.utc)
            raw_sort = dt_norm.isoformat()
        else:
            raw_sort = str(raw_date or "")

        all_records.append({
            "id": tid,
            "student_name": st_name or "Học sinh",
            "phone": t.get("phone") or "",
            "birth_date": t.get("birth_date") or "",
            "email": t.get("email") or "",
            "grade": t.get("grade") or "",
            "interested_majors": t.get("interested_majors") or [],
            "answers": t.get("answers") or {},
            "notes": t.get("notes") or "",
            "waypoint_id": wp_id or "",
            "school_id": s_id or "",
            "school_name": wp_school_name,
            "campaign_id": c_id or "",
            "campaign_name": wp_camp_name,
            "trip_id": t_id or "",
            "trip_name": wp_trip_name,
            "source": t.get("source") or "QR_ONLINE",
            "collected_by_staff_id": t.get("collected_by_staff_id"),
            "collected_by_staff_name": t.get("collected_by_staff_name"),
            "collected_by_username": t.get("collected_by_username"),
            "scan_image_url": t.get("scan_image_url"),
            "scan_back_image_url": t.get("scan_back_image_url"),
            "created_at": to_vietnam_time_str(raw_date),
            "raw_date": raw_sort,
        })

    for wp in all_cw + all_legacy_wps:
        wp_id = wp.get("id")
        wp_name = wp.get("name") or "Điểm trường"
        s_id = wp.get("school_id") or wp_id
        t_id = wp.get("trip_id")
        c_id = wp.get("campaign_id") or (trip_to_camp_map.get(t_id) if t_id else None)
        for t in (wp.get("tickets") or []):
            _append_ticket_record(t, c_id, t_id, wp_id, s_id, wp_name)

    for camp in camps:
        c_id = camp.get("id") or str(camp.get("_id"))
        t_id = camp.get("deployed_trip_id") or camp.get("trip_id") or c_id
        for t in (camp.get("tickets") or []):
            _append_ticket_record(
                t,
                c_id,
                t_id,
                t.get("waypoint_id"),
                t.get("school_id"),
                t.get("school_name") or "Chung chiến dịch",
            )

    # 2. Tính thống kê TỔNG TOÀN HỆ THỐNG CỐ ĐỊNH + tập ngành học thực tế
    global_total_tickets = len(all_records)
    global_schools_with_responses = set()
    global_majors_counter: Dict[str, int] = {}
    all_majors_set = set(DEFAULT_MAJORS_LIST)

    for rec in all_records:
        if rec["school_name"]:
            global_schools_with_responses.add(rec["school_name"])
        for m in rec["interested_majors"]:
            m_clean = str(m).strip()
            if m_clean:
                global_majors_counter[m_clean] = global_majors_counter.get(m_clean, 0) + 1
                all_majors_set.add(m_clean)

    global_top_majors = sorted(
        [{"major": m, "count": cnt} for m, cnt in global_majors_counter.items()],
        key=lambda x: x["count"],
        reverse=True
    )

    # 3. Lọc theo Chiến dịch, Điểm trường, Ngành, Từ khóa
    search_q = search.strip().lower() if search else None
    major_filter = major.strip() if major and major != "all" else None
    camp_filter = campaign_id if campaign_id and campaign_id != "all" else None
    school_filter = school_id if school_id and school_id != "all" else None

    responses = []
    filtered_majors_counter: Dict[str, int] = {}
    filtered_schools_with_responses = set()

    for rec in all_records:
        if camp_filter and rec["campaign_id"] != camp_filter:
            continue
        if school_filter and rec["school_id"] != school_filter and rec["waypoint_id"] != school_filter:
            continue
        if search_q:
            staff_name_l = (rec.get("collected_by_staff_name") or "").lower()
            staff_user_l = (rec.get("collected_by_username") or "").lower()
            email_l = (rec.get("email") or "").lower()
            if (
                search_q not in rec["student_name"].lower()
                and search_q not in rec["phone"].lower()
                and search_q not in email_l
                and search_q not in staff_name_l
                and search_q not in staff_user_l
            ):
                continue
        if major_filter and major_filter not in rec["interested_majors"]:
            continue

        filtered_schools_with_responses.add(rec["school_name"])
        for m in rec["interested_majors"]:
            filtered_majors_counter[m] = filtered_majors_counter.get(m, 0) + 1
        responses.append(rec)

    # Sắp xếp mới nhất lên đầu
    responses.sort(key=lambda x: x.get("raw_date") or "", reverse=True)

    # Thống kê top ngành quan tâm theo bộ lọc
    filtered_top_majors = sorted(
        [{"major": m, "count": cnt} for m, cnt in filtered_majors_counter.items()],
        key=lambda x: x["count"],
        reverse=True
    )

    return {
        "success": True,
        # summary: LUÔN TRẢ VỀ TỔNG TOÀN HỆ THỐNG cho 3 khung thống kê KPI trên đầu trang
        "summary": {
            "total_tickets": global_total_tickets,
            "total_schools": len(global_schools_with_responses),
            "top_majors": global_top_majors[:5]
        },
        # filtered_summary: Thống kê riêng cho kết quả sau khi lọc/tìm kiếm
        "filtered_summary": {
            "total_tickets": len(responses),
            "total_schools": len(filtered_schools_with_responses),
            "top_majors": filtered_top_majors[:5]
        },
        "filters_meta": {
            "campaigns": [{"id": c_id, "name": name} for c_id, name in camps_map.items()],
            "schools": [{"id": s_id, "name": name} for s_id, name in schools_map.items()],
            "majors": sorted(all_majors_set)
        },
        "responses": responses
    }


# =========================================================================
# 5. SCAN PHIẾU KHẢO SÁT GIẤY / TRÍCH XUẤT VĂN BẢN BẰNG AI
# =========================================================================

class PaperSurveyItemIn(BaseModel):
    student_name: str = ""
    phone: str = ""
    birth_date: str = ""
    email: str = ""
    grade: str = ""
    interested_majors: List[str] = []
    notes: str = ""
    scan_image_url: Optional[str] = None
    scan_back_image_url: Optional[str] = None


class SaveScannedSurveysRequest(BaseModel):
    trip_id: Optional[str] = None
    campaign_id: Optional[str] = None
    waypoint_id: str
    items: List[PaperSurveyItemIn]


@router.get("/surveys/scan-targets")
async def get_survey_scan_targets(
    current_user: dict = Depends(get_current_user)
):
    """
    Trả về danh sách Chiến dịch và các Điểm trường tương ứng (trip_id + waypoint_id)
    để chọn nơi lưu khi Scan phiếu khảo sát từ trang Khảo sát.
    """
    db = get_database()
    camps = await db.campaigns.find(
        {"is_deleted": {"$ne": True}}
    ).sort("created_at", -1).to_list(length=200)

    trips = await db.admission_trips.find(
        {"is_deleted": {"$ne": True}}
    ).sort("created_at", -1).to_list(length=300)

    wps = await db.campaign_waypoints.find(
        {"is_deleted": {"$ne": True}, "type": {"$ne": "REST_STOP"}}
    ).to_list(length=1000)

    trips_by_camp: Dict[str, dict] = {}
    for t in trips:
        cid = t.get("campaign_id")
        if cid and cid not in trips_by_camp:
            trips_by_camp[cid] = t

    wps_by_camp: Dict[str, List[dict]] = {}
    for w in wps:
        cid = w.get("campaign_id")
        if cid:
            wps_by_camp.setdefault(cid, []).append(w)

    targets = []
    for c in camps:
        cid = c.get("id") or str(c.get("_id"))
        trip = trips_by_camp.get(cid)
        trip_id = (trip or {}).get("id") or c.get("deployed_trip_id") or cid

        # Ưu tiên lấy từ campaign_waypoints, fallback sang destinations của trip/campaign
        school_options = []
        seen_wp = set()
        wps_list = wps_by_camp.get(cid, [])
        # Kiểm tra trường nào xuất hiện ở nhiều đợt (trip_id khác nhau) để gắn nhãn mã chuyến phân biệt
        name_counts: Dict[str, int] = {}
        for w in wps_list:
            nm = (w.get("name") or "Điểm trường").strip()
            name_counts[nm] = name_counts.get(nm, 0) + 1
        trip_code_by_id = {
            t.get("id"): (t.get("trip_code") or t.get("name") or "")
            for t in trips if t.get("id")
        }
        for w in wps_list:
            wid = w.get("id") or w.get("school_id")
            if not wid or wid in seen_wp:
                continue
            seen_wp.add(wid)
            base_name = (w.get("name") or "Điểm trường").strip()
            w_tid = w.get("trip_id") or trip_id
            display_name = base_name
            if name_counts.get(base_name, 0) > 1 and w_tid and trip_code_by_id.get(w_tid):
                display_name = f"{base_name} ({trip_code_by_id[w_tid]})"
            school_options.append({
                "waypoint_id": wid,
                "school_id": w.get("school_id") or wid,
                "name": display_name,
                "trip_id": w_tid,
            })

        if not school_options:
            for d in ((trip or {}).get("destinations") or c.get("destinations") or []):
                if d.get("type") == "REST_STOP":
                    continue
                wid = d.get("id") or d.get("school_id")
                if not wid or wid in seen_wp:
                    continue
                seen_wp.add(wid)
                school_options.append({
                    "waypoint_id": wid,
                    "school_id": d.get("school_id") or wid,
                    "name": d.get("name") or "Điểm trường",
                    "trip_id": trip_id,
                })

        if school_options:
            targets.append({
                "campaign_id": cid,
                "campaign_name": c.get("name") or "Chiến dịch",
                "trip_id": trip_id,
                "schools": school_options,
            })

    return {
        "success": True,
        "targets": targets,
        "available_majors": list(DEFAULT_MAJORS_LIST),
    }


@router.post("/surveys/scan-paper")
async def scan_paper_survey(
    file: Optional[UploadFile] = File(None),
    files: Optional[List[UploadFile]] = File(None),
    raw_text: Optional[str] = Form(None),
    current_user: dict = Depends(get_current_user)
):
    """
    Nhận 1 hoặc nhiều ảnh chụp phiếu khảo sát giấy (tự động nhận diện 2 mặt hoặc nhiều phiếu)
    hoặc đoạn văn bản copy/dán, dùng Gemini Flash trích xuất và lưu ảnh lên Cloudinary.
    """
    upload_list: List[UploadFile] = []
    if files:
        upload_list.extend([f for f in files if f is not None])
    if file is not None:
        upload_list.append(file)

    image_entries: List[Tuple[bytes, str, str]] = []
    for f in upload_list:
        raw_b = await f.read()
        if not raw_b:
            continue
        if len(raw_b) > 10 * 1024 * 1024:
            raise HTTPException(status_code=400, detail="Ảnh quá lớn (tối đa 10MB mỗi ảnh).")
        image_entries.append((raw_b, f.content_type or "image/jpeg", f.filename or "survey_scan.jpg"))

    if not image_entries and not (raw_text and raw_text.strip()):
        raise HTTPException(status_code=400, detail="Vui lòng chọn ảnh hoặc dán thông tin cần trích xuất.")

    try:
        from app.services.cloudinary_service import CloudinaryService

        async def _upload_one(img_b: bytes, fname: str) -> Optional[str]:
            if not img_b or not CloudinaryService.is_available():
                return None
            try:
                up_res = await CloudinaryService.upload_image(
                    img_b,
                    filename=fname,
                    folder="irs/survey_scans",
                )
                return up_res.get("url") if isinstance(up_res, dict) else None
            except Exception as up_err:
                logger.warning(f"Cloudinary upload failed for scanned survey: {up_err}")
                return None

        async def _upload_all() -> List[Optional[str]]:
            if not image_entries:
                return []
            return list(await asyncio.gather(*[_upload_one(b, fn) for b, _, fn in image_entries]))

        items, uploaded_urls = await asyncio.gather(
            extract_survey_entries(
                images=[(b, m) for b, m, _ in image_entries] if image_entries else None,
                raw_text=raw_text,
                majors_list=list(DEFAULT_MAJORS_LIST),
            ),
            _upload_all(),
        )
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except RuntimeError as re_err:
        raise HTTPException(status_code=502, detail=str(re_err))
    except Exception as e:
        logger.error(f"Unexpected error scanning paper survey: {e}")
        raise HTTPException(status_code=500, detail="Không thể phân tích phiếu khảo sát.")

    for it in items:
        idxs = [i for i in (it.pop("image_indices", None) or []) if 0 <= i < len(uploaded_urls)]
        if not idxs and uploaded_urls:
            idxs = [0]
        it["scan_image_url"] = uploaded_urls[idxs[0]] if len(idxs) >= 1 else None
        it["scan_back_image_url"] = uploaded_urls[idxs[1]] if len(idxs) >= 2 else None

    return {
        "success": True,
        "items": items,
        "scan_image_url": uploaded_urls[0] if len(uploaded_urls) >= 1 else None,
        "scan_back_image_url": uploaded_urls[1] if len(uploaded_urls) >= 2 else None,
        "scan_image_urls": uploaded_urls,
        "available_majors": list(DEFAULT_MAJORS_LIST),
    }


@router.post("/surveys/scan-paper/save")
async def save_scanned_surveys(
    payload: SaveScannedSurveysRequest,
    current_user: dict = Depends(get_current_user)
):
    """
    Lưu danh sách học sinh đã trích xuất & kiểm tra vào phiếu khảo sát của chuyến đi/chiến dịch.
    """
    db = get_database()
    if not payload.items:
        raise HTTPException(status_code=400, detail="Chưa có dữ liệu học sinh để lưu.")

    wp, col_name = await _resolve_survey_target(
        db,
        trip_id=payload.trip_id,
        waypoint_id=payload.waypoint_id,
        campaign_id_hint=payload.campaign_id,
    )
    if not wp:
        raise HTTPException(status_code=404, detail="Không tìm thấy điểm trường mục tiêu để lưu phiếu.")

    staff_id = str(current_user.get("id") or current_user.get("_id") or "")
    staff_name = current_user.get("full_name") or current_user.get("username") or "Cán bộ"
    username = current_user.get("username") or ""
    effective_trip_id = payload.trip_id or wp.get("trip_id") or payload.campaign_id or ""

    saved_ids: List[str] = []
    skipped_duplicates = 0
    existing_phones = {
        clean_phone_number(t.get("phone") or "")
        for t in (wp.get("tickets") or [])
        if not t.get("is_deleted") and t.get("phone")
    }
    seen_batch_phones: set = set()
    for item in payload.items:
        clean_name = (item.student_name or "").strip()
        clean_phone = clean_phone_number(item.phone or "")
        if not clean_name and not clean_phone:
            continue
        if clean_phone and not re.match(r"^0\d{9}$", clean_phone):
            raise HTTPException(
                status_code=400,
                detail=f"Số điện thoại '{item.phone}' của '{clean_name or 'học sinh'}' chưa đúng 10 chữ số (bắt đầu bằng 0). Vui lòng chỉnh lại trước khi lưu."
            )
        if clean_phone and (clean_phone in existing_phones or clean_phone in seen_batch_phones):
            skipped_duplicates += 1
            continue
        if clean_phone:
            seen_batch_phones.add(clean_phone)
        if not clean_name:
            clean_name = f"Học sinh ({clean_phone})"

        tid = await _persist_survey_ticket(
            db=db,
            wp=wp,
            col_name=col_name,
            trip_id=effective_trip_id,
            waypoint_id=payload.waypoint_id,
            student_name=clean_name,
            phone=clean_phone,
            birth_date=item.birth_date or "",
            email=item.email or "",
            grade=item.grade or "",
            interested_majors=[m.strip() for m in (item.interested_majors or []) if m.strip()],
            notes=item.notes or "",
            source="PAPER_SCAN",
            collected_by_staff_id=staff_id or None,
            collected_by_staff_name=staff_name,
            collected_by_username=username,
            scan_image_url=item.scan_image_url,
            scan_back_image_url=item.scan_back_image_url,
        )
        saved_ids.append(tid)

    if not saved_ids and skipped_duplicates == 0:
        raise HTTPException(status_code=400, detail="Vui lòng nhập ít nhất Tên hoặc Số điện thoại.")

    # Cách 1: Khi scan phiếu giấy (PAPER_SCAN) vào điểm trường đang có số phiếu nhập tay (MANUAL_COUNT),
    # tự động khấu trừ tương ứng ở MANUAL_COUNT (tối thiểu về 0) để Tổng số phiếu không bị cộng trùng.
    deducted_manual = 0
    if len(saved_ids) > 0 and col_name in ("campaign_waypoints", "waypoints"):
        target_col = db.campaign_waypoints if col_name == "campaign_waypoints" else db.waypoints
        wp_fresh = await target_col.find_one({"id": payload.waypoint_id})
        if wp_fresh:
            remaining_to_deduct = len(saved_ids)
            updated_tickets = []
            now_deduct = datetime.now(timezone.utc)
            for t in (wp_fresh.get("tickets") or []):
                if remaining_to_deduct > 0 and not t.get("is_deleted") and t.get("source") == "MANUAL_COUNT":
                    cur_val = int(t.get("tickets_collected") or 0)
                    if cur_val > 0:
                        take = min(cur_val, remaining_to_deduct)
                        new_val = cur_val - take
                        t_copy = dict(t)
                        t_copy["tickets_collected"] = new_val
                        t_copy["updated_at"] = now_deduct
                        if new_val <= 0:
                            t_copy["is_deleted"] = True
                        updated_tickets.append(t_copy)
                        remaining_to_deduct -= take
                        deducted_manual += take
                        continue
                updated_tickets.append(t)
            if deducted_manual > 0:
                await target_col.update_one(
                    {"id": payload.waypoint_id},
                    {"$set": {"tickets": updated_tickets, "updated_at": now_deduct}}
                )
                school_id_deduct = wp_fresh.get("school_id") or wp.get("school_id")
                if school_id_deduct:
                    try:
                        await decrement_school_tickets(db, school_id_deduct, deducted_manual)
                    except Exception as e:
                        logger.warning(f"Could not deduct manual school tickets for {school_id_deduct}: {e}")

    msg = f"Đã lưu {len(saved_ids)} phiếu khảo sát thành công."
    if skipped_duplicates > 0:
        msg += f" (Bỏ qua {skipped_duplicates} phiếu trùng SĐT đã tồn tại ở điểm trường này.)"

    return {
        "success": True,
        "saved_count": len(saved_ids),
        "skipped_duplicates": skipped_duplicates,
        "deducted_manual": deducted_manual,
        "ticket_ids": saved_ids,
        "message": msg,
    }
