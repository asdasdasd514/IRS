"""
Service trích xuất thông tin phiếu khảo sát tuyển sinh bằng Gemini Vision / Text.
Hỗ trợ:
1. Ảnh chụp / tải lên phiếu khảo sát giấy (1 học sinh hoặc bảng danh sách nhiều học sinh).
2. Đoạn văn bản copy/dán từ Zalo, SMS, ghi chú.
"""

import base64
import json
import logging
import re
from typing import Any, Dict, List, Optional, Tuple

import httpx

from app.core.config import settings

logger = logging.getLogger(__name__)

GEMINI_MODELS = ["gemini-2.5-flash", "gemini-flash-latest"]


def _normalize_phone(raw: Any) -> str:
    if raw is None:
        return ""
    s = re.sub(r"[\s.\-()]+", "", str(raw).strip())
    if s.startswith("+84"):
        s = "0" + s[3:]
    elif s.startswith("84") and len(s) >= 10:
        s = "0" + s[2:]
    return re.sub(r"[^\d]", "", s)


def _normalize_grade(raw: Any) -> str:
    if not raw:
        return ""
    s = str(raw).strip()
    m = re.search(r"(10|11|12)", s)
    if m:
        return f"Khối {m.group(1)}"
    return s


def _build_extraction_prompt(majors_list: List[str], image_count: int = 1) -> str:
    majors_hint = ", ".join(majors_list) if majors_list else "Công nghệ thông tin, Quản trị kinh doanh, Kế toán, Tài chính - Ngân hàng, Dược học, Ngôn ngữ Anh, Công nghệ kỹ thuật ô tô"
    multi_img_rule = ""
    if image_count > 1:
        multi_img_rule = (
            f"- Bạn đang nhận {image_count} ảnh (đánh số thứ tự từ 0 đến {image_count - 1}).\n"
            "- TỰ ĐỘNG NHẬN DIỆN 2 MẶT: Nếu 2 ảnh là mặt trước và mặt sau của CÙNG 1 phiếu khảo sát (ví dụ 1 ảnh chứa Họ tên/SĐT/Lớp và ảnh còn lại chứa Ngành quan tâm/câu hỏi tick chọn/ghi chú, hoặc cùng 1 học sinh), hãy GHÉP chúng thành 1 mục duy nhất trong `items` và ghi `\"image_indices\": [0, 1]`.\n"
            "- Nếu các ảnh là các phiếu khác nhau (mỗi ảnh có Họ tên/SĐT học sinh khác nhau), hãy tách thành các mục riêng và ghi đúng `\"image_indices\"` của ảnh tương ứng (ví dụ `[0]`, `[1]`).\n"
        )
    return (
        "Bạn là trợ lý trích xuất dữ liệu phiếu khảo sát tuyển sinh đại học tại Việt Nam.\n"
        "Hãy đọc kỹ ảnh phiếu khảo sát giấy (hoặc đoạn văn bản) và trích xuất DANH SÁCH TẤT CẢ học sinh có trong đó.\n"
        "Lưu ý:\n"
        "- Có thể có 1 học sinh (phiếu cá nhân) hoặc nhiều học sinh (bảng danh sách nhiều dòng).\n"
        f"{multi_img_rule}"
        "- Nếu ảnh chỉ là mặt sau của phiếu (chỉ có ngành quan tâm hoặc ghi chú, không có tên/SĐT), vẫn trích xuất `interested_majors` và `notes` với `student_name` và `phone` rỗng.\n"
        "- Đọc chính xác chữ viết tay tiếng Việt, tên riêng, số điện thoại (đủ 10 số bắt đầu bằng 0 nếu có), ngày sinh (định dạng DD/MM/YYYY nếu có), email, khối lớp (Khối 10 / Khối 11 / Khối 12) và ngành học quan tâm.\n"
        f"- Danh sách ngành tham khảo của trường: [{majors_hint}]. Nếu học sinh viết tắt hoặc đánh dấu gần giống (vd: CNTT -> Công nghệ thông tin, QTKD -> Quản trị kinh doanh), hãy quy đổi về tên ngành chuẩn trong danh sách nếu khớp; nếu là ngành khác thì giữ nguyên tên ngành học sinh ghi.\n"
        "- Bỏ qua dòng tiêu đề bảng hoặc dòng hoàn toàn trống.\n"
        "Trả về ĐÚNG JSON theo cấu trúc:\n"
        '{"items": [{"student_name": "string", "phone": "string", "birth_date": "string", "email": "string", "grade": "string", "interested_majors": ["string"], "notes": "string", "image_indices": [0]}]}'
    )


async def extract_survey_entries(
    *,
    image_bytes: Optional[bytes] = None,
    mime_type: str = "image/jpeg",
    images: Optional[List[Tuple[bytes, str]]] = None,
    raw_text: Optional[str] = None,
    majors_list: Optional[List[str]] = None,
) -> List[Dict[str, Any]]:
    api_key = (settings.GEMINI_API_KEY or "").strip()
    if not api_key:
        raise ValueError("Chưa cấu hình GEMINI_API_KEY trên máy chủ.")

    image_entries: List[Tuple[bytes, str]] = []
    if images:
        image_entries = [(b, m or "image/jpeg") for b, m in images if b]
    elif image_bytes:
        image_entries = [(image_bytes, mime_type or "image/jpeg")]

    if not image_entries and not (raw_text and raw_text.strip()):
        raise ValueError("Vui lòng cung cấp ảnh chụp phiếu hoặc nội dung văn bản.")

    parts: List[Dict[str, Any]] = [{"text": _build_extraction_prompt(majors_list or [], image_count=len(image_entries))}]

    if raw_text and raw_text.strip():
        parts.append({"text": f"Nội dung văn bản cần trích xuất:\n{raw_text.strip()}"})

    for idx, (img_b, img_mime) in enumerate(image_entries):
        if len(image_entries) > 1:
            parts.append({"text": f"[Ảnh #{idx}]"})
        b64 = base64.b64encode(img_b).decode("ascii")
        parts.append({
            "inline_data": {
                "mime_type": img_mime,
                "data": b64,
            }
        })

    payload = {
        "contents": [{"parts": parts}],
        "generationConfig": {
            "temperature": 0.1,
            "responseMimeType": "application/json",
        },
    }

    last_error = "Không thể kết nối dịch vụ AI."
    data: Optional[Dict[str, Any]] = None

    async with httpx.AsyncClient(timeout=45.0) as client:
        for model in GEMINI_MODELS:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
            try:
                resp = await client.post(url, json=payload)
                if resp.status_code == 200:
                    data = resp.json()
                    break
                err_msg = resp.text[:300]
                logger.warning(f"Gemini model {model} returned {resp.status_code}: {err_msg}")
                if resp.status_code == 429:
                    last_error = "Hệ thống AI đang bận (vượt giới hạn tạm thời), vui lòng thử lại sau vài giây."
                elif resp.status_code in (400, 401, 403):
                    last_error = "API Key Gemini không hợp lệ hoặc ảnh không đọc được."
                else:
                    last_error = f"Lỗi AI ({resp.status_code})."
            except Exception as e:
                logger.warning(f"Gemini request failed on {model}: {e}")
                last_error = "Lỗi kết nối tới dịch vụ AI."

    if not data:
        raise RuntimeError(last_error)

    candidates = data.get("candidates") or []
    if not candidates:
        return []

    text_out = ""
    for p in (candidates[0].get("content") or {}).get("parts") or []:
        if p.get("text"):
            text_out += p["text"]

    text_out = text_out.strip()
    if text_out.startswith("```"):
        text_out = re.sub(r"^```(?:json)?\s*|\s*```$", "", text_out, flags=re.IGNORECASE | re.DOTALL).strip()

    try:
        parsed = json.loads(text_out)
    except Exception:
        logger.warning(f"Could not parse Gemini JSON output: {text_out[:300]}")
        return []

    raw_items = parsed.get("items") if isinstance(parsed, dict) else (parsed if isinstance(parsed, list) else [])
    cleaned: List[Dict[str, Any]] = []
    for item in raw_items or []:
        if not isinstance(item, dict):
            continue
        name = str(item.get("student_name") or item.get("name") or "").strip()
        phone = _normalize_phone(item.get("phone") or "")
        birth_date = str(item.get("birth_date") or item.get("dob") or "").strip()
        email = str(item.get("email") or "").strip().lower()
        grade = _normalize_grade(item.get("grade") or "")
        majors_raw = item.get("interested_majors") or item.get("majors") or []
        if isinstance(majors_raw, str):
            majors = [m.strip() for m in re.split(r"[,;/]+", majors_raw) if m.strip()]
        elif isinstance(majors_raw, list):
            majors = [str(m).strip() for m in majors_raw if str(m).strip()]
        else:
            majors = []
        notes = str(item.get("notes") or "").strip()

        if not name and not phone and not majors and not notes:
            continue

        raw_indices = item.get("image_indices")
        image_indices: List[int] = []
        if isinstance(raw_indices, list):
            for ri in raw_indices:
                try:
                    idx_val = int(ri)
                    if 0 <= idx_val < len(image_entries) and idx_val not in image_indices:
                        image_indices.append(idx_val)
                except (TypeError, ValueError):
                    pass
        if not image_indices and image_entries:
            image_indices = list(range(len(image_entries))) if len(image_entries) <= 2 else [0]

        cleaned.append({
            "student_name": name,
            "phone": phone,
            "birth_date": birth_date,
            "email": email,
            "grade": grade,
            "interested_majors": majors,
            "notes": notes,
            "image_indices": image_indices,
        })

    return cleaned
