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
from typing import Any, Dict, List, Optional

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


def _build_extraction_prompt(majors_list: List[str]) -> str:
    majors_hint = ", ".join(majors_list) if majors_list else "Công nghệ thông tin, Quản trị kinh doanh, Kế toán - Tài chính, Ngôn ngữ Anh"
    return (
        "Bạn là trợ lý trích xuất dữ liệu phiếu khảo sát tuyển sinh đại học tại Việt Nam.\n"
        "Hãy đọc kỹ ảnh phiếu khảo sát giấy (hoặc đoạn văn bản) và trích xuất DANH SÁCH TẤT CẢ học sinh có trong đó.\n"
        "Lưu ý:\n"
        "- Có thể có 1 học sinh (phiếu cá nhân) hoặc nhiều học sinh (bảng danh sách nhiều dòng).\n"
        "- Đọc chính xác chữ viết tay tiếng Việt, tên riêng, số điện thoại (đủ 10 số bắt đầu bằng 0 nếu có), khối lớp (Khối 10 / Khối 11 / Khối 12) và ngành học quan tâm.\n"
        f"- Danh sách ngành tham khảo của trường: [{majors_hint}]. Nếu học sinh viết tắt hoặc đánh dấu gần giống (vd: CNTT -> Công nghệ thông tin, QTKD -> Quản trị kinh doanh), hãy quy đổi về tên ngành chuẩn trong danh sách nếu khớp; nếu là ngành khác thì giữ nguyên tên ngành học sinh ghi.\n"
        "- Bỏ qua dòng tiêu đề bảng hoặc dòng trống không có tên/SĐT.\n"
        "Trả về ĐÚNG JSON theo cấu trúc:\n"
        '{"items": [{"student_name": "string", "phone": "string", "grade": "string", "interested_majors": ["string"], "notes": "string"}]}'
    )


async def extract_survey_entries(
    *,
    image_bytes: Optional[bytes] = None,
    mime_type: str = "image/jpeg",
    raw_text: Optional[str] = None,
    majors_list: Optional[List[str]] = None,
) -> List[Dict[str, Any]]:
    api_key = (settings.GEMINI_API_KEY or "").strip()
    if not api_key:
        raise ValueError("Chưa cấu hình GEMINI_API_KEY trên máy chủ.")

    if not image_bytes and not (raw_text and raw_text.strip()):
        raise ValueError("Vui lòng cung cấp ảnh chụp phiếu hoặc nội dung văn bản.")

    parts: List[Dict[str, Any]] = [{"text": _build_extraction_prompt(majors_list or [])}]

    if raw_text and raw_text.strip():
        parts.append({"text": f"Nội dung văn bản cần trích xuất:\n{raw_text.strip()}"})

    if image_bytes:
        b64 = base64.b64encode(image_bytes).decode("ascii")
        parts.append({
            "inline_data": {
                "mime_type": mime_type or "image/jpeg",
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
        grade = _normalize_grade(item.get("grade") or "")
        majors_raw = item.get("interested_majors") or item.get("majors") or []
        if isinstance(majors_raw, str):
            majors = [m.strip() for m in re.split(r"[,;/]+", majors_raw) if m.strip()]
        elif isinstance(majors_raw, list):
            majors = [str(m).strip() for m in majors_raw if str(m).strip()]
        else:
            majors = []
        notes = str(item.get("notes") or "").strip()

        if not name and not phone:
            continue

        cleaned.append({
            "student_name": name,
            "phone": phone,
            "grade": grade,
            "interested_majors": majors,
            "notes": notes,
        })

    return cleaned
