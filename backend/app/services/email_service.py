"""
Email Service - Gửi email cấp tài khoản & đặt lại mật khẩu kèm link hướng dẫn Google Docs
"""

from email.message import EmailMessage
from email.policy import default as default_email_policy
from email.utils import make_msgid
from pathlib import Path
import smtplib
from typing import Optional, Tuple

from app.core.config import settings

ADMIN_GUIDE_URL = "https://docs.google.com/document/d/1PmgDaYZJpovmqNnN0ELKS76u6GMmNPi6jTIwBIv_Jfc/edit?usp=sharing"
CTV_GUIDE_URL = "https://docs.google.com/document/d/1RNkBKaFgL6BDkNoRwTYHXHBoZazVKixyo6-PgHnWysc/edit?usp=sharing"


def get_logo_path() -> Optional[Path]:
    """Tìm file logo hệ thống (frontend/public/irs-logo.png)."""
    root_dir = Path(__file__).resolve().parent.parent.parent.parent
    candidate = root_dir / "frontend" / "public" / "irs-logo.png"
    if candidate.exists():
        return candidate
    fallback = Path(__file__).resolve().parent.parent.parent / "frontend" / "public" / "irs-logo.png"
    if fallback.exists():
        return fallback
    return None


def _prepare_inline_logo() -> Tuple[str, Optional[bytes]]:
    """Đọc file logo và tạo Content-ID để nhúng inline vào email."""
    logo_path = get_logo_path()
    if not logo_path:
        return "", None
    try:
        cid = make_msgid(domain="irs.local")
        return cid, logo_path.read_bytes()
    except Exception:
        return "", None


def _build_email_html(
    *,
    logo_cid: str,
    badge_text: str,
    badge_bg: str,
    badge_color: str,
    top_bar_gradient: str,
    greeting_name: str,
    intro_html: str,
    username: str,
    to_email: str,
    role_label: str,
    action_prompt: str,
    action_url: str,
    action_label: str,
    action_bg: str,
    guide_url: str,
    guide_title: str,
) -> str:
    logo_html = (
        f'<img src="cid:{logo_cid}" alt="IRS Logo" width="44" height="44" '
        f'style="display:block;border-radius:10px;border:1px solid #e2e8f0;background:#ffffff;padding:2px;" />'
        if logo_cid
        else '<div style="width:44px;height:44px;border-radius:10px;background:#0f3b7d;color:#ffffff;font-weight:bold;font-size:16px;line-height:44px;text-align:center;">IRS</div>'
    )

    return f"""
    <div style="background:#f1f5f9;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#1e293b;">
      <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;box-shadow:0 4px 14px rgba(15,23,42,0.06);">
        <!-- Dải màu nhấn trên cùng -->
        <div style="height:5px;background:{top_bar_gradient};"></div>

        <!-- Header sáng có Logo & Badge -->
        <div style="padding:20px 24px;border-bottom:1px solid #e2e8f0;background:#ffffff;">
          <table width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr>
              <td width="54" valign="middle">{logo_html}</td>
              <td valign="middle">
                <div style="font-size:16px;font-weight:bold;color:#0f172a;line-height:1.3;">IRS Admissions</div>
                <div style="font-size:12px;color:#64748b;margin-top:2px;">Hệ thống Quản lý &amp; Định tuyến Tuyển sinh</div>
              </td>
              <td align="right" valign="middle">
                <span style="display:inline-block;padding:5px 10px;border-radius:999px;background:{badge_bg};color:{badge_color};font-size:11px;font-weight:bold;">
                  {badge_text}
                </span>
              </td>
            </tr>
          </table>
        </div>

        <!-- Nội dung chính -->
        <div style="padding:24px;font-size:14px;line-height:1.6;color:#334155;">
          <p style="margin:0 0 12px;">Xin chào <strong style="color:#0f172a;">{greeting_name}</strong>,</p>
          <p style="margin:0 0 16px;">{intro_html}</p>

          <!-- Bảng thông tin tài khoản -->
          <div style="background:#f8fafc;border:1px solid #e2e8f0;border-left:4px solid #0284c7;border-radius:8px;padding:14px 16px;margin:0 0 20px;">
            <table width="100%" cellpadding="4" cellspacing="0" border="0" style="font-size:13px;">
              <tr>
                <td width="125" style="color:#64748b;">Tên đăng nhập:</td>
                <td style="font-weight:bold;color:#0f3b7d;">{username}</td>
              </tr>
              <tr>
                <td style="color:#64748b;">Email:</td>
                <td style="color:#0f172a;">{to_email}</td>
              </tr>
              <tr>
                <td style="color:#64748b;">Vai trò:</td>
                <td>
                  <span style="display:inline-block;padding:2px 8px;border-radius:4px;background:#e0f2fe;color:#0369a1;font-size:12px;font-weight:bold;">
                    {role_label}
                  </span>
                </td>
              </tr>
            </table>
          </div>

          <p style="margin:0 0 16px;">{action_prompt}</p>

          <!-- Nút hành động chính -->
          <div style="text-align:center;margin:22px 0 16px;">
            <a href="{action_url}" style="display:inline-block;background:{action_bg};color:#ffffff;text-decoration:none;font-weight:bold;font-size:14px;padding:12px 26px;border-radius:8px;">
              {action_label}
            </a>
          </div>

          <p style="font-size:12px;color:#64748b;margin:0 0 20px;word-break:break-all;">
            Nếu nút trên không hoạt động, bạn có thể mở liên kết sau (hiệu lực 48 giờ):<br />
            <a href="{action_url}" style="color:#0284c7;">{action_url}</a>
          </p>

          <!-- Khối Tài liệu Hướng dẫn (Google Docs) -->
          <div style="background:#eef2ff;border:1px solid #c7d2fe;border-radius:8px;padding:14px 16px;">
            <div style="font-size:13px;font-weight:bold;color:#312e81;margin-bottom:6px;">
              📖 {guide_title}
            </div>
            <div style="font-size:12px;color:#4338ca;margin-bottom:10px;">
              Xem chi tiết các bước thao tác dành riêng cho vai trò của bạn trên Google Docs:
            </div>
            <a href="{guide_url}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:bold;font-size:12px;padding:8px 16px;border-radius:6px;">
              Mở tài liệu hướng dẫn
            </a>
          </div>
        </div>

        <!-- Footer -->
        <div style="padding:14px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;text-align:center;">
          Email tự động từ Hệ thống IRS Admissions • Liên kết đặt mật khẩu có hiệu lực trong 48 giờ.
        </div>
      </div>
    </div>
    """


def _send_smtp_message(msg: EmailMessage) -> None:
    if settings.SMTP_USE_TLS:
        with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=15) as server:
            server.starttls()
            server.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
            server.send_message(msg)
    else:
        with smtplib.SMTP_SSL(settings.SMTP_HOST, settings.SMTP_PORT, timeout=15) as server:
            server.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
            server.send_message(msg)


def send_account_setup_email(
    to_email: str,
    username: str,
    full_name: Optional[str],
    role_label: str,
    setup_link: str,
    is_admin: bool = False,
) -> Tuple[bool, str]:
    """
    Gửi email thông tin tài khoản, link tự đặt mật khẩu và link tài liệu hướng dẫn Google Docs.
    """
    if not settings.SMTP_HOST or not settings.SMTP_USER or not settings.SMTP_PASSWORD:
        return (
            False,
            "Chưa cấu hình SMTP (SMTP_HOST/SMTP_USER/SMTP_PASSWORD) trong .env — vui lòng copy link đặt mật khẩu gửi trực tiếp.",
        )

    guide_url = ADMIN_GUIDE_URL if is_admin else CTV_GUIDE_URL
    guide_title = "Tài liệu hướng dẫn sử dụng (Admin)" if is_admin else "Tài liệu hướng dẫn sử dụng (CTV)"
    display_name = full_name or username

    msg = EmailMessage(policy=default_email_policy.clone(max_line_length=998))
    from_name = settings.SMTP_FROM_NAME or "IRS Admissions System"
    msg["Subject"] = "[IRS Admissions] Cấp tài khoản & Hướng dẫn sử dụng"
    msg["From"] = f"{from_name} <{settings.SMTP_USER}>"
    msg["To"] = to_email

    msg.set_content(
        f"Xin chào {display_name},\n\n"
        f"Tài khoản của bạn đã được khởi tạo:\n"
        f"- Tên đăng nhập: {username}\n"
        f"- Email: {to_email}\n"
        f"- Vai trò: {role_label}\n\n"
        f"Vui lòng truy cập link sau để đặt mật khẩu (hiệu lực 48 giờ):\n{setup_link}\n\n"
        f"{guide_title}:\n{guide_url}"
    )

    logo_cid_raw, logo_bytes = _prepare_inline_logo()
    logo_cid = logo_cid_raw.strip("<>") if logo_cid_raw else ""
    html_content = _build_email_html(
        logo_cid=logo_cid,
        badge_text="Cấp tài khoản mới",
        badge_bg="#dbeafe",
        badge_color="#1d4ed8",
        top_bar_gradient="linear-gradient(90deg, #0284c7, #10b981)",
        greeting_name=display_name,
        intro_html="Tài khoản của bạn trên hệ thống <strong>IRS Admissions</strong> đã được khởi tạo thành công với thông tin dưới đây:",
        username=username,
        to_email=to_email,
        role_label=role_label,
        action_prompt="Vui lòng bấm vào nút bên dưới để tự thiết lập mật khẩu đăng nhập:",
        action_url=setup_link,
        action_label="Đặt mật khẩu tài khoản",
        action_bg="#059669",
        guide_url=guide_url,
        guide_title=guide_title,
    )
    msg.add_alternative(html_content, subtype="html")
    if logo_cid_raw and logo_bytes:
        msg.get_payload()[1].add_related(
            logo_bytes,
            maintype="image",
            subtype="png",
            cid=logo_cid_raw,
            filename="irs-logo.png",
        )

    try:
        _send_smtp_message(msg)
        return True, "Đã gửi email thông tin tài khoản, link đặt mật khẩu và link hướng dẫn."
    except Exception as exc:
        return False, f"Tạo tài khoản thành công nhưng gửi email thất bại: {exc}"


def send_password_reset_email(
    to_email: str,
    username: str,
    full_name: Optional[str],
    reset_link: str,
    is_admin: bool = False,
    role_label: Optional[str] = None,
) -> Tuple[bool, str]:
    """Gửi email kèm link đặt lại mật khẩu mới (hiệu lực 48 giờ) và link hướng dẫn."""
    if not settings.SMTP_HOST or not settings.SMTP_USER or not settings.SMTP_PASSWORD:
        return (
            False,
            "Chưa cấu hình SMTP trong .env — vui lòng copy link đặt lại mật khẩu gửi trực tiếp.",
        )

    guide_url = ADMIN_GUIDE_URL if is_admin else CTV_GUIDE_URL
    guide_title = "Tài liệu hướng dẫn sử dụng (Admin)" if is_admin else "Tài liệu hướng dẫn sử dụng (CTV)"
    resolved_role = role_label or ("Quản trị viên" if is_admin else "Cộng tác viên tuyển sinh (CTV)")
    display_name = full_name or username

    msg = EmailMessage(policy=default_email_policy.clone(max_line_length=998))
    from_name = settings.SMTP_FROM_NAME or "IRS Admissions System"
    msg["Subject"] = "[IRS Admissions] Đặt lại mật khẩu tài khoản"
    msg["From"] = f"{from_name} <{settings.SMTP_USER}>"
    msg["To"] = to_email

    msg.set_content(
        f"Xin chào {display_name},\n\n"
        f"Quản trị viên đã gửi yêu cầu đặt lại mật khẩu cho tài khoản '{username}'.\n"
        f"Vui lòng truy cập đường dẫn sau để đặt mật khẩu mới (hiệu lực 48 giờ):\n{reset_link}\n\n"
        f"{guide_title}:\n{guide_url}"
    )

    logo_cid_raw, logo_bytes = _prepare_inline_logo()
    logo_cid = logo_cid_raw.strip("<>") if logo_cid_raw else ""
    html_content = _build_email_html(
        logo_cid=logo_cid,
        badge_text="Đặt lại mật khẩu",
        badge_bg="#fef3c7",
        badge_color="#b45309",
        top_bar_gradient="linear-gradient(90deg, #f59e0b, #0284c7)",
        greeting_name=display_name,
        intro_html="Quản trị viên vừa gửi liên kết để bạn thiết lập lại mật khẩu cho tài khoản trên hệ thống <strong>IRS Admissions</strong>:",
        username=username,
        to_email=to_email,
        role_label=resolved_role,
        action_prompt="Bấm vào nút bên dưới để nhập mật khẩu mới cho tài khoản của bạn:",
        action_url=reset_link,
        action_label="Đặt lại mật khẩu",
        action_bg="#d97706",
        guide_url=guide_url,
        guide_title=guide_title,
    )
    msg.add_alternative(html_content, subtype="html")
    if logo_cid_raw and logo_bytes:
        msg.get_payload()[1].add_related(
            logo_bytes,
            maintype="image",
            subtype="png",
            cid=logo_cid_raw,
            filename="irs-logo.png",
        )

    try:
        _send_smtp_message(msg)
        return True, f"Đã gửi email đặt lại mật khẩu tới {to_email}."
    except Exception as exc:
        return False, f"Đã tạo link đặt lại mật khẩu nhưng gửi email thất bại: {exc}"
