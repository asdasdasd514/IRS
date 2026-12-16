"""
Zalo Bot Knowledge Base, Quick Replies & Auto-FAQ + Optional Gemini Flash AI
"""

import io
import re
import unicodedata
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import httpx

VN_TZ = timezone(timedelta(hours=7))

DEFAULT_LHU_FAQS: List[Dict[str, Any]] = [
    {
        "id": "faq-phuong-thuc",
        "shortcut": "/phuongthuc",
        "title": "Phương thức xét tuyển 2026",
        "keywords": "phương thức, xét tuyển, cách xét, tuyển sinh thế nào, xét gì",
        "answer": (
            "Năm 2026, Đại học Lạc Hồng (LHU) xét tuyển theo 05 phương thức chính thức + Xét tuyển thẳng:\n"
            "1. Điểm thi tốt nghiệp THPT 2026 (≥ 15,0 điểm)\n"
            "2. Học bạ THPT (trung bình 3 môn lớp 10, 11, 12 ≥ 18,0 điểm; Dược ≥ 24,0)\n"
            "3. Điểm ĐGNL ĐHQG-HCM (≥ 600/1200)\n"
            "4. Điểm ĐGNL ĐH Lạc Hồng (≥ 500/1000)\n"
            "5. Điểm kỳ thi V-SAT (≥ 250 điểm)\n"
            "Đăng ký tại: https://xettuyen.lhu.edu.vn"
        ),
        "auto_reply": True,
    },
    {
        "id": "faq-hoc-ba",
        "shortcut": "/hocba",
        "title": "Cách tính điểm Học bạ 2026",
        "keywords": "học bạ, tính điểm học bạ, bao nhiêu điểm đậu, điểm sàn học bạ",
        "answer": (
            "Xét Học bạ LHU 2026 tính theo trung bình cộng điểm cả năm lớp 10, 11, 12 của 3 môn trong tổ hợp:\n"
            "- Các ngành thông thường: ≥ 18,0 điểm\n"
            "- Ngành Luật, Luật kinh tế: ≥ 18,0 điểm + học lực lớp 12 loại Tốt (Giỏi) + tổng 3 môn thi THPT ≥ 18 (hoặc điểm XT tốt nghiệp ≥ 8,5)\n"
            "- Ngành Dược học: ≥ 24,0 điểm + học lực lớp 12 loại Tốt (Giỏi) + tổng 3 môn thi THPT ≥ 20 (hoặc điểm XT tốt nghiệp ≥ 8,5)."
        ),
        "auto_reply": True,
    },
    {
        "id": "faq-hoc-phi",
        "shortcut": "/hocphi",
        "title": "Học phí & Chính sách đóng học phí",
        "keywords": "học phí, bao nhiêu tiền, đóng tiền, tiền học, mắc không",
        "answer": (
            "Học phí hệ Đại trà tại LHU thu theo từng học kỳ (từ 18.000.000đ – 19.500.000đ/HK; riêng Dược học 25.500.000đ/HK).\n"
            "- Hệ Việt-Hoa / Việt-Nhật: 21.000.000đ – 22.000.000đ/HK.\n"
            "- Hệ Song ngữ: dự kiến 60 triệu/năm | Liên kết Đài Loan 2+2: 54 triệu/năm.\n"
            "LHU cam kết KHÔNG tăng học phí suốt khóa học và cho phép chia nhỏ đóng nhiều lần trong học kỳ."
        ),
        "auto_reply": True,
    },
    {
        "id": "faq-hoc-bong",
        "shortcut": "/hocbong",
        "title": "Chính sách Học bổng 2026 (22 tỷ đồng)",
        "keywords": "học bổng, miễn giảm, giảm học phí, ưu đãi học phí, nữ sinh",
        "answer": (
            "Năm học 2026–2027, LHU dành 1.800 suất học bổng (tổng 22 tỷ đồng) cho Tân sinh viên:\n"
            "- Thủ khoa: giảm 100% học phí HK1 | Tài năng: giảm 30%–100%\n"
            "- Kết nghĩa THPT / Thủ lĩnh thanh niên: giảm 7,5 triệu (Dược) / 5,5 triệu (ngành khác)\n"
            "- Nữ sinh 7 ngành Kỹ thuật (CNTT, ATTT, Ô tô, Cơ khí, Cơ điện tử, Điện-điện tử, TĐH): giảm 5.500.000đ\n"
            "- Học bổng Doanh nghiệp (8 ngành): giảm 5.000.000đ | Học bổng Khu vực & Tiếp sức: 3,5–7,5 triệu\n"
            "- Ngày vàng nhập học: giảm thêm 2–3 triệu HK1."
        ),
        "auto_reply": True,
    },
    {
        "id": "faq-ky-tuc-xa",
        "shortcut": "/ktx",
        "title": "Ký túc xá & Ưu đãi nhập học sớm",
        "keywords": "ký túc xá, ktx, chỗ ở, nội trú, vé xe, xe tết",
        "answer": (
            "Tân sinh viên nhập học sớm tại LHU được hưởng nhiều ưu đãi:\n"
            "- Miễn phí 03 tháng Ký túc xá (250 suất KTX 2* trị giá 900.000đ và 100 suất KTX 3* trị giá 1.530.000đ)\n"
            "- Tặng khóa luyện nói tiếng Anh EnglishCentral 1 năm (1.500.000đ)\n"
            "- Hỗ trợ vé xe nhập học (250 suất, tối đa 1.000.000đ)\n"
            "- Vé xe về quê đón Tết 0 đồng suốt khóa học (tổ chức xe đưa về tận 7 tỉnh Tây Nguyên/Nam Trung Bộ & hỗ trợ tỉnh khác)."
        ),
        "auto_reply": True,
    },
    {
        "id": "faq-ielts",
        "shortcut": "/ielts",
        "title": "Quy đổi chứng chỉ IELTS & Ngoại ngữ",
        "keywords": "ielts, chứng chỉ tiếng anh, toeic, hsk, jlpt, topik, quy đổi",
        "answer": (
            "LHU quy đổi chứng chỉ ngoại ngữ thay thế môn Ngoại ngữ trong xét THPT & Học bạ:\n"
            "- IELTS 5.5 → 8,0 điểm | IELTS 6.0 (hoặc HSK3/JLPT N4/TOPIK 3) → 8,5 điểm\n"
            "- IELTS 6.5 (HSK4/N3/TOPIK 4) → 9,0 điểm | IELTS 7.0 → 9,5 điểm | IELTS 7.5–9.0 → 10,0 điểm.\n"
            "Thí sinh nộp bản photo công chứng khi nhập học."
        ),
        "auto_reply": True,
    },
    {
        "id": "faq-nganh-cntt",
        "shortcut": "/cntt",
        "title": "Nhóm ngành CNTT, AI, An toàn thông tin",
        "keywords": "công nghệ thông tin, cntt, trí tuệ nhân tạo, ai, an toàn thông tin, phần mềm",
        "answer": (
            "Khối Công nghệ thông tin tại LHU (4,0 năm) gồm:\n"
            "- Công nghệ thông tin (19.500.000đ/HK)\n"
            "- Trí tuệ nhân tạo - AI (19.000.000đ/HK) — có học bổng Doanh nghiệp 5 triệu\n"
            "- An toàn thông tin (19.500.000đ/HK)\n"
            "Sinh viên thực hành tại LAB Cisco, Oracle, đạt chuẩn kiểm định ABET & AUN-QA; nữ sinh học CNTT/ATTT được giảm 5,5 triệu học bổng Nữ sinh Kỹ thuật."
        ),
        "auto_reply": True,
    },
    {
        "id": "faq-dia-chi",
        "shortcut": "/lienhe",
        "title": "Địa chỉ, Hotline & Link đăng ký",
        "keywords": "địa chỉ, ở đâu, biên hòa, đồng nai, hotline, số điện thoại, liên hệ, link đăng ký, website",
        "answer": (
            "Thông tin liên hệ Trường Đại học Lạc Hồng (LHU):\n"
            "- Địa chỉ: Số 10 Huỳnh Văn Nghệ, P. Trấn Biên (Bửu Long), TP. Biên Hòa, Đồng Nai\n"
            "- Hotline tư vấn: (0251) 73000 73 | 02513 952 188 | 0981 50 33 99\n"
            "- Email: tuyensinh@lhu.edu.vn\n"
            "- Đăng ký xét tuyển trực tuyến: https://xettuyen.lhu.edu.vn"
        ),
        "auto_reply": True,
    },
    {
        "id": "faq-thoi-gian",
        "shortcut": "/thoigian",
        "title": "Thời gian đào tạo & Lịch tuyển sinh 2026",
        "keywords": "bao nhiêu năm, mấy năm, thời gian học, lịch tuyển sinh, khi nào xét tuyển",
        "answer": (
            "Thời gian đào tạo tại LHU:\n"
            "- Khối Kinh tế, Luật, Du lịch, Tâm lý, Quản lý công nghiệp: 3,5 năm\n"
            "- Khối Kỹ thuật, Công nghệ, Ngôn ngữ, Truyền thông: 4,0 năm\n"
            "- Ngành Dược học: 5,0 năm\n"
            "Mốc 2026 dự kiến: Đóng ĐKXT chính thức 17h ngày 10/07/2026, công bố trúng tuyển 13/08/2026."
        ),
        "auto_reply": True,
    },
]

DEFAULT_LHU_KNOWLEDGE_CHUNKS: List[Dict[str, str]] = [
    {
        "title": "37 Ngành Đại học chính quy & Học phí / Chỉ tiêu 2026",
        "content": (
            "Đại học Lạc Hồng đào tạo 37 ngành/chuyên ngành ĐHCQ (tổng chỉ tiêu 2026-2027 ghi nhận 924 chỉ tiêu): "
            "1. Quản trị dịch vụ du lịch & lữ hành (18.5tr/HK, 3.5 năm); 2. Luật kinh tế (19tr/HK, 3.5 năm, 15 CT); "
            "3. Quản trị kinh doanh (19.5tr/HK, 3.5 năm, 20 CT); 4. Marketing (19tr/HK, 3.5 năm, 20 CT); "
            "5. Luật (19tr/HK, 3.5 năm, 20 CT); 6. Kinh doanh quốc tế (19tr/HK, 3.5 năm); "
            "7. Kế toán (19tr/HK, 3.5 năm, 50 CT); 8. Tài chính - Ngân hàng (18.5tr/HK, 3.5 năm, 30 CT); "
            "9. Logistics & quản lý chuỗi cung ứng (19.5tr/HK, 3.5 năm, 30 CT); 10. Ngôn ngữ Anh (19.5tr/HK, 4 năm, 45 CT); "
            "11. Ngôn ngữ Trung Quốc (19tr/HK, 4 năm, 30 CT); 12. Đông phương học - Nhật Bản học (19tr/HK, 4 năm, 20 CT); "
            "13. Đông phương học - Hàn Quốc học (19tr/HK, 4 năm, 15 CT); 14. Dược học (25.5tr/HK, 5 năm, 242 CT); "
            "15. Tâm lý học (18tr/HK, 3.5 năm); 16. Công nghệ thông tin (19.5tr/HK, 4 năm); "
            "17. Trí tuệ nhân tạo AI (19tr/HK, 4 năm); 18. An toàn thông tin (19.5tr/HK, 4 năm); "
            "19. Thương mại điện tử (19tr/HK, 4 năm); 20. Truyền thông Đa phương tiện (19tr/HK, 4 năm); "
            "21. Quan hệ công chúng (19tr/HK, 4 năm); 22-23. Xây dựng dân dụng & công nghiệp / Xây dựng cầu đường (18.5tr/HK, 4 năm, 75 CT nhóm Xây dựng); "
            "24-25. CNKT Ô tô / Ô tô điện (19.5tr/HK, 4 năm); 26. CNKT Cơ khí (19tr/HK, 4 năm, 55 CT); "
            "27. CNKT Điều khiển & tự động hóa (19tr/HK, 4 năm); 28-29. CNKT Điện, điện tử / Vi mạch (19.5tr/HK, 4 năm, 95 CT); "
            "30. CNKT Cơ điện tử (19tr/HK, 4 năm, 70 CT); 31-33. Công nghệ thực phẩm / QLCL & ATTP / Khoa học thực phẩm & Dinh dưỡng (18.5tr/HK, 4 năm); "
            "34-36. Công nghệ môi trường / An toàn sức khỏe & Môi trường / Năng lượng xanh & Sinh thái môi trường (18.5tr/HK, 4 năm, 100 CT nhóm); "
            "37. Quản lý công nghiệp (19tr/HK, 3.5 năm)."
        ),
    },
    {
        "title": "Chương trình Việt-Hoa, Việt-Nhật, Song ngữ, Liên kết Đài Loan & Liên thông",
        "content": (
            "Chương trình Việt - Hoa (16 ngành): 21-22 triệu/HK. Chương trình Việt - Nhật (6 ngành): 21-22 triệu/HK. "
            "Chương trình Song ngữ (tiếng Anh bán phần, trao đổi nước ngoài năm 3/4): CNKT điện-điện tử, Quản trị kinh doanh, Thương mại điện tử (~60 triệu/năm). "
            "Chương trình Liên kết Đài Loan 2+2 (2 năm tại LHU học tiếng Hoa TOCFL A2/B1 + 2 năm tại Đài Loan nhận bằng đối tác): CNKT vi mạch, CNKT điện-điện tử, CNKT điều khiển & tự động hóa (54 triệu/năm tại LHU). "
            "Hệ Liên thông & Văn bằng 2 dành cho thí sinh tốt nghiệp Trung cấp, Cao đẳng hoặc Đại học."
        ),
    },
    {
        "title": "Phương thức xét tuyển, Ngưỡng đầu vào & Quy chế 06/2026",
        "content": (
            "5 phương thức xét tuyển LHU 2026: (1) Điểm thi THPT 2026 >= 15,0; (2) Học bạ trung bình 3 môn lớp 10,11,12 >= 18,0 (Dược >= 24,0 + lớp 12 Tốt + thi THPT >= 20 hoặc ĐXTN >= 8,5; Luật/Luật KT >= 18,0 + lớp 12 Tốt + thi THPT >= 18 hoặc ĐXTN >= 8,5); "
            "(3) ĐGNL ĐHQG-HCM >= 600/1200; (4) ĐGNL ĐH Lạc Hồng >= 500/1000; (5) V-SAT >= 250. "
            "Quy đổi ngoại ngữ: IELTS 5.5->8.0; 6.0->8.5; 6.5->9.0; 7.0->9.5; 7.5-9.0->10.0. "
            "Quy chế 06/2026: Tối đa 15 nguyện vọng; điểm cộng tối đa 3,00 điểm (10%); ưu tiên KV1 0,75, KV2-NT 0,50, KV2 0,25, UT1 2,00, UT2 1,00 giảm dần từ 22,50 điểm. "
            "Mốc lịch 2026 dự kiến: 10-13/06 thử ĐKNV; 30/06 kết quả tuyển thẳng; 08/07 ngưỡng ĐBCL Sức khỏe/Luật; 10/07 17h đóng ĐKXT; 13/08 công bố trúng tuyển; 14-21/08 xác nhận nhập học."
        ),
    },
    {
        "title": "Học bổng Tân sinh viên 2026 (22 tỷ), Ký túc xá & Ưu đãi",
        "content": (
            "Cam kết không tăng học phí suốt khóa học, được chia nhỏ đóng nhiều lần trong học kỳ. Đóng trọn khóa giảm 10%. "
            "1.800 suất học bổng (22 tỷ đồng): Thủ khoa 100% HK1; Tài năng 30%-100%; Giáo dục 50% (con BGH THPT/TTGDTX/Sở GD); Đồng hành 50% (có người thân đang học LHU); "
            "Kết nghĩa THPT & Thủ lĩnh thanh niên 7,5tr (Dược) / 5,5tr (ngành khác); Nữ sinh 7 ngành Kỹ thuật 5,5tr; Doanh nghiệp 5tr (8 ngành); Khu vực & Tiếp sức 3,5-7,5tr; Ngày vàng nhập học 2-3tr. Hạn nộp HS học bổng: 30/09/2026. "
            "Ưu đãi nhập học sớm: 3 tháng KTX miễn phí (250 suất 2*, 100 suất 3*), EnglishCentral 1 năm (1,5tr), vé xe nhập học tối đa 1tr (250 suất), vé xe Tết 0 đồng suốt khóa học."
        ),
    },
    {
        "title": "Cơ sở vật chất, Kiểm định quốc tế & Kênh liên hệ LHU",
        "content": (
            "LHU có các cơ sở 1, 2, 3 (KTX), 6 tại P. Trấn Biên (Bửu Long), TP. Biên Hòa, Đồng Nai. Trang bị LAB Cisco, Oracle, Build-it, lập trình xe không người lái; vô địch Robocon VN 10 lần, Châu Á-TBD 3 lần. "
            "Đạt chuẩn AUN-QA cấp cơ sở giáo dục phiên bản 3.0, 2 ngành chuẩn ABET (CNKT Điện-Điện tử, CNKT Thông tin), 18 chương trình AUN-QA, vào THE Impact Rankings. "
            "Địa chỉ: Số 10 Huỳnh Văn Nghệ, P. Trấn Biên (Bửu Long), TP. Biên Hòa, Đồng Nai. Hotline: (0251) 73000 73 | 02513 952 188 | 0981 50 33 99. Email: tuyensinh@lhu.edu.vn. "
            "Web: https://lhu.edu.vn, https://tuyensinh.lhu.edu.vn, ĐKXT: https://xettuyen.lhu.edu.vn, Nhập học: https://nhaphoc-online.lhu.edu.vn."
        ),
    },
]


def is_after_hours_vn() -> bool:
    now_vn = datetime.now(VN_TZ)
    # Cuối tuần hoặc ngoài khung 07:30 - 17:00
    if now_vn.weekday() >= 5:
        return True
    minutes = now_vn.hour * 60 + now_vn.minute
    return minutes < (7 * 60 + 30) or minutes >= (17 * 60)


def _fold_vn(text: str) -> str:
    s = (text or "").replace("đ", "d").replace("Đ", "D")
    s = unicodedata.normalize("NFKD", s)
    return "".join(ch for ch in s if not unicodedata.combining(ch)).lower().strip()


def match_faq_reply(text: str, faqs: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    q_raw = (text or "").strip().lower()
    q_fold = _fold_vn(text)
    if not q_raw or len(q_raw) < 2:
        return None
    best_item = None
    best_score = 0
    for item in faqs or []:
        if not item.get("auto_reply", True):
            continue
        raw_kw = str(item.get("keywords") or "")
        kws = [k.strip().lower() for k in raw_kw.split(",") if k.strip()]
        shortcut = str(item.get("shortcut") or "").strip().lower()
        if shortcut and q_raw == shortcut:
            return item
        score = 0
        for kw in kws:
            kw_fold = _fold_vn(kw)
            if kw in q_raw or (kw_fold and kw_fold in q_fold):
                score += len(kw)
        if score > best_score:
            best_score = score
            best_item = item
    return best_item if best_score > 0 else None


_ABBREV_MAP = {
    "cntt": "cong nghe thong tin",
    "attt": "an toan thong tin",
    "qtkd": "quan tri kinh doanh",
    "tmdt": "thuong mai dien tu",
    "ktx": "ky tuc xa",
    "dgnl": "danh gia nang luc",
    "tt": "truyen thong",
    "ot": "o to",
}
_STOP_WORDS = {
    "bao", "nhieu", "vay", "nha", "nhe", "the", "cua", "cho", "hoi", "minh",
    "ban", "anh", "chi", "em", "la", "co", "duoc", "khong", "sao", "gi", "mot",
    "nay", "kia", "do", "khi", "nao", "luc", "tu", "va", "hay", "hoac", "voi",
}


def search_knowledge_chunks(query: str, chunks: List[Dict[str, Any]], top_k: int = 8) -> List[Dict[str, Any]]:
    folded_q = _fold_vn(query)
    for abbr, full in _ABBREV_MAP.items():
        if re.search(rf"\b{abbr}\b", folded_q):
            folded_q += f" {full}"
    words = [
        w for w in re.split(r"\s+", re.sub(r"[^\w\s]", " ", folded_q))
        if len(w) >= 2 and w not in _STOP_WORDS
    ]
    if not words:
        return (chunks or [])[:top_k]
    scored = []
    for ch in chunks or []:
        hay = _fold_vn(f"{ch.get('title', '')} {ch.get('content', '')}")
        score = sum(2 if len(w) >= 4 else 1 for w in words if w in hay)
        scored.append((score, ch))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [c for _, c in scored[:top_k]]


async def generate_gemini_reply(
    api_key: str,
    student_name: str,
    question: str,
    chunks: List[Dict[str, Any]],
    history_messages: Optional[List[Dict[str, Any]]] = None,
) -> Optional[str]:
    key = (api_key or "").strip()
    if not key or not question.strip():
        return None
    hist_lines = []
    search_seed = question
    for m in (history_messages or [])[-6:]:
        role = "Tư vấn viên" if m.get("direction") == "out" else (student_name or "Học sinh")
        txt = str(m.get("text") or "").strip()
        if txt and not txt.startswith("["):
            hist_lines.append(f"{role}: {txt}")
            search_seed += f" {txt}"
    top_chunks = search_knowledge_chunks(search_seed, chunks, top_k=8)
    context_text = "\n\n".join(f"[{c.get('title', 'Tài liệu')}]\n{c.get('content', '')}" for c in top_chunks)
    history_block = "\n".join(hist_lines) if hist_lines else "(Chưa có lịch sử trước đó)"
    prompt = (
        "Bạn là tư vấn viên tuyển sinh Đại học Lạc Hồng đang nhắn tin Zalo trực tiếp với học sinh.\n"
        "PHONG CÁCH NHẮN TIN (RẤT QUAN TRỌNG):\n"
        "- Xưng hô nhất quán: luôn xưng 'mình' và gọi học sinh là 'bạn' (hoặc theo tên bạn ấy).\n"
        "- Nhắn tự nhiên, thân thiện như người thật đang chat Zalo; KHÔNG lặp lại lời chào ('Chào bạn...') khi đang nói chuyện tiếp.\n"
        "- KHÔNG chèn câu sáo rỗng ('Thầy/cô tư vấn...', 'liên hệ hotline...') nếu đã trả lời được câu hỏi.\n"
        "- Về địa chỉ: khi nhắc nơi nộp hồ sơ hay đến trường nói chung, chỉ ghi gọn là 'Cơ sở 1 Trường Đại học Lạc Hồng'. Chỉ ghi địa chỉ chi tiết (Số 10 Huỳnh Văn Nghệ, P. Trấn Biên / Bửu Long, TP. Biên Hòa, Đồng Nai) khi học sinh hỏi rõ địa chỉ hoặc đường đi.\n"
        "- Nếu học sinh chỉ nhắn xã giao ngắn ('ok', 'dạ', 'cảm ơn', 'alo'...), chỉ đáp lại 1 câu thật ngắn gọn tự nhiên, KHÔNG nhắc lại thông tin cũ.\n"
        "- Trả lời thẳng vào vấn đề, ngắn gọn 1-3 câu, giữ đúng số liệu từ TÀI LIỆU TUYỂN SINH bên dưới.\n"
        "- QUY TẮC QUAN TRỌNG NHẤT: Nếu tài liệu KHÔNG có thông tin để trả lời chắc chắn câu hỏi của học sinh (ví dụ quy trình nội bộ chi tiết không nêu trong tài liệu), KHÔNG tự đoán và KHÔNG hẹn kiểm tra lại — chỉ trả về đúng chuỗi duy nhất: [[NO_INFO]] để nhường lại cho tư vấn viên thật tự trả lời.\n\n"
        f"TÀI LIỆU TUYỂN SINH LHU:\n{context_text}\n\n"
        f"HỘI THOẠI GẦN ĐÂY:\n{history_block}\n\n"
        f"Học sinh ({student_name or 'bạn'}) vừa nhắn: {question}\n"
        "Tin nhắn trả lời tự nhiên:"
    )
    for model_name in ("gemini-2.5-flash", "gemini-2.5-flash-lite"):
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={key}"
        try:
            async with httpx.AsyncClient(timeout=20.0) as client:
                resp = await client.post(
                    url,
                    json={
                        "contents": [{"parts": [{"text": prompt}]}],
                        "generationConfig": {"temperature": 0.45, "maxOutputTokens": 450},
                    },
                )
            if resp.status_code != 200:
                continue
            data = resp.json()
            candidates = data.get("candidates") or []
            if not candidates:
                continue
            parts = (candidates[0].get("content") or {}).get("parts") or []
            reply = "".join(str(p.get("text") or "") for p in parts).strip()
            if "[[NO_INFO]]" in reply:
                return None
            if reply:
                return reply
        except Exception:
            continue
    return None


def extract_text_from_upload(filename: str, raw_bytes: bytes) -> str:
    lower = (filename or "").lower()
    if lower.endswith(".docx"):
        import docx
        doc = docx.Document(io.BytesIO(raw_bytes))
        lines = [p.text.strip() for p in doc.paragraphs if p.text and p.text.strip()]
        for tbl in doc.tables:
            for row in tbl.rows:
                cells = [c.text.strip().replace("\n", " ") for c in row.cells if c.text.strip()]
                if cells:
                    lines.append(" | ".join(cells))
        return "\n".join(lines)
    if lower.endswith(".pdf"):
        try:
            import pypdf
            reader = pypdf.PdfReader(io.BytesIO(raw_bytes))
            return "\n".join(page.extract_text() or "" for page in reader.pages).strip()
        except ImportError:
            raise ValueError("Server chưa cài thư viện đọc PDF (`pypdf`). Vui lòng chuyển sang file `.docx` hoặc `.txt`.")
    return raw_bytes.decode("utf-8", errors="ignore").strip()


def chunk_text(title: str, text: str, max_chars: int = 1200) -> List[Dict[str, str]]:
    clean = re.sub(r"\n{3,}", "\n\n", (text or "").strip())
    if not clean:
        return []
    paragraphs = clean.split("\n")
    chunks: List[Dict[str, str]] = []
    buf = ""
    part = 1
    for p in paragraphs:
        p = p.strip()
        if not p:
            continue
        if len(buf) + len(p) + 1 > max_chars and buf:
            chunks.append({
                "id": str(uuid.uuid4()),
                "title": f"{title} (Phần {part})",
                "content": buf.strip(),
            })
            buf = p
            part += 1
        else:
            buf = f"{buf}\n{p}".strip() if buf else p
    if buf:
        chunks.append({
            "id": str(uuid.uuid4()),
            "title": title if part == 1 else f"{title} (Phần {part})",
            "content": buf.strip(),
        })
    return chunks
