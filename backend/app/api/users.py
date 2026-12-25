"""
User Management API - Quản lý tài khoản người dùng (Admin & Staff)
"""

from typing import List, Optional
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse
import re
import secrets
import uuid
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from app.core.config import settings
from app.core.database import get_database
from app.services.email_service import send_account_setup_email, send_password_reset_email
from app.schemas.auth_schemas import (
    UserRole,
    UserCreate,
    UserUpdate,
    UserResponse
)
from app.services.auth_service import (
    get_password_hash,
    get_current_admin_user,
    get_current_user,
    invalidate_user_cache
)

router = APIRouter(prefix="/users", tags=["Users"])


def _resolve_frontend_base_url(request: Request) -> str:
    """Ưu tiên FRONTEND_URL nếu đã cấu hình domain thật; fallback theo Origin/Referer của request."""
    configured = (settings.FRONTEND_URL or "").strip().rstrip("/")
    if configured and "localhost" not in configured and "127.0.0.1" not in configured:
        return configured

    origin = (request.headers.get("origin") or "").strip().rstrip("/")
    if origin.startswith("http://") or origin.startswith("https://"):
        return origin

    referer = (request.headers.get("referer") or "").strip()
    if referer:
        parsed = urlparse(referer)
        if parsed.scheme and parsed.netloc:
            return f"{parsed.scheme}://{parsed.netloc}"

    return configured or "http://localhost:5173"


@router.get("", response_model=List[UserResponse])
async def list_users(
    role: Optional[UserRole] = Query(None, description="Lọc theo vai trò (admin, staff)"),
    is_active: Optional[bool] = Query(None, description="Lọc theo trạng thái hoạt động"),
    search: Optional[str] = Query(None, description="Tìm kiếm theo username, họ tên, email, sđt"),
    skip: int = Query(0, ge=0),
    limit: int = Query(200, ge=1, le=500),
    current_admin: dict = Depends(get_current_admin_user)
):
    """
    Lấy danh sách người dùng trong hệ thống (Chỉ Admin).
    Tự động loại trừ các tài khoản đã bị xóa mềm.
    """
    db = get_database()
    query = {"is_deleted": {"$ne": True}}

    if role:
        query["role"] = role.value
    if is_active is not None:
        query["is_active"] = is_active
    if search:
        search_regex = {"$regex": re.escape(search.strip()), "$options": "i"}
        query["$or"] = [
            {"username": search_regex},
            {"full_name": search_regex},
            {"email": search_regex},
            {"phone": search_regex}
        ]

    cursor = db.users.find(query).sort("created_at", -1).skip(skip).limit(limit)
    users = await cursor.to_list(length=limit)
    
    # Chuẩn hóa role và is_admin cho các bản ghi cũ
    for u in users:
        if "role" not in u:
            u["role"] = UserRole.ADMIN if u.get("is_admin") else UserRole.STAFF
        if "is_admin" not in u:
            u["is_admin"] = (u.get("role") == UserRole.ADMIN)

    return users


@router.post("", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
async def create_user(
    user_data: UserCreate,
    request: Request,
    current_admin: dict = Depends(get_current_admin_user)
):
    """
    Tạo tài khoản người dùng mới (Chỉ Admin).
    Hỗ trợ gán vai trò admin hoặc staff.
    """
    db = get_database()
    now = datetime.now(timezone.utc)

    # 1. Kiểm tra trùng lặp username
    existing_user = await db.users.find_one({
        "username": user_data.username,
        "is_deleted": {"$ne": True}
    })
    if existing_user:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Tên đăng nhập '{user_data.username}' đã tồn tại trong hệ thống"
        )

    # 2. Kiểm tra email (bắt buộc nếu không đặt mật khẩu trực tiếp)
    clean_email = (user_data.email or "").strip() or None
    if not clean_email and not user_data.password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Vui lòng nhập email để gửi link đặt mật khẩu và hướng dẫn sử dụng"
        )

    if clean_email:
        existing_email = await db.users.find_one({
            "email": clean_email,
            "is_deleted": {"$ne": True}
        })
        if existing_email:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Email '{clean_email}' đã được sử dụng bởi tài khoản khác"
            )

    user_id = str(uuid.uuid4())
    is_admin = (user_data.role == UserRole.ADMIN)
    setup_token = secrets.token_urlsafe(32)
    expires_at = now + timedelta(hours=48)
    raw_password = user_data.password if user_data.password else secrets.token_hex(24)

    user_doc = {
        "id": user_id,
        "username": user_data.username,
        "email": clean_email,
        "full_name": user_data.full_name,
        "avatar_url": user_data.avatar_url,
        "phone": (user_data.phone or "").strip() or None,
        "position": (user_data.position or "").strip() or None,
        "role": user_data.role.value,
        "hashed_password": get_password_hash(raw_password),
        "is_admin": is_admin,
        "is_active": True,
        "is_deleted": False,
        "pending_password_setup": not bool(user_data.password),
        "set_password_token": setup_token,
        "set_password_expires_at": expires_at,
        "created_at": now,
        "updated_at": now
    }

    await db.users.insert_one(user_doc)

    role_label = "Quản trị viên" if is_admin else "Cộng tác viên tuyển sinh (CTV)"
    frontend_base = _resolve_frontend_base_url(request)
    setup_link = f"{frontend_base}/set-password?token={setup_token}"
    if clean_email:
        email_sent, email_message = send_account_setup_email(
            to_email=clean_email,
            username=user_data.username,
            full_name=user_data.full_name,
            role_label=role_label,
            setup_link=setup_link,
            is_admin=is_admin,
        )
    else:
        email_sent, email_message = False, "Tạo tài khoản thành công (chưa gắn email)."

    try:
        from app.services.log_service import log_system_activity
        await log_system_activity(
            action_type="USER_SESSION",
            session_title="Quản lý tài khoản người dùng",
            sub_action="CREATE_USER",
            sub_label="Tạo tài khoản",
            description=f"Đã tạo tài khoản mới '{user_data.username}' ({user_data.full_name or 'Chưa đặt họ tên'}) vai trò {role_label}",
            actor_user=current_admin,
            details={"user_id": user_id, "username": user_data.username, "role": user_data.role.value, "email_sent": email_sent}
        )
    except Exception:
        pass

    return {
        **user_doc,
        "setup_link": setup_link,
        "email_sent": email_sent,
        "email_message": email_message,
    }


@router.get("/{user_id}", response_model=UserResponse)
async def get_user_detail(
    user_id: str,
    current_admin: dict = Depends(get_current_admin_user)
):
    """
    Xem chi tiết thông tin một người dùng (Chỉ Admin).
    """
    db = get_database()
    user = await db.users.find_one({
        "$or": [{"id": user_id}, {"username": user_id}],
        "is_deleted": {"$ne": True}
    })
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy người dùng"
        )
    
    if "role" not in user:
        user["role"] = UserRole.ADMIN if user.get("is_admin") else UserRole.STAFF
    if "is_admin" not in user:
        user["is_admin"] = (user.get("role") == UserRole.ADMIN)

    return user


@router.patch("/{user_id}", response_model=UserResponse)
async def update_user(
    user_id: str,
    user_update: UserUpdate,
    current_admin: dict = Depends(get_current_admin_user)
):
    """
    Cập nhật thông tin người dùng (Chỉ Admin).
    Cho phép đổi thông tin cá nhân, vai trò, kích hoạt/khóa tài khoản, đặt lại mật khẩu.
    """
    db = get_database()
    now = datetime.now(timezone.utc)

    user = await db.users.find_one({
        "$or": [{"id": user_id}, {"username": user_id}],
        "is_deleted": {"$ne": True}
    })
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy người dùng"
        )

    target_id = user.get("id")
    current_admin_id = current_admin.get("id")

    # Bảo vệ tài khoản: Không cho phép admin tự khóa hoặc tự hạ quyền chính mình
    if current_admin_id and target_id == current_admin_id:
        if user_update.is_active is False:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Bạn không thể tự vô hiệu hóa tài khoản quản trị của chính mình"
            )
        if user_update.role and user_update.role != UserRole.ADMIN:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Bạn không thể tự hạ quyền quản trị viên của chính mình"
            )

    update_dict = {}
    if user_update.full_name is not None:
        update_dict["full_name"] = user_update.full_name
    if user_update.avatar_url is not None:
        update_dict["avatar_url"] = user_update.avatar_url
    if user_update.phone is not None:
        update_dict["phone"] = user_update.phone.strip() or None
    if user_update.position is not None:
        update_dict["position"] = user_update.position.strip() or None
    if user_update.is_active is not None:
        update_dict["is_active"] = user_update.is_active

    if user_update.email is not None:
        new_email = user_update.email.strip() or None
        # Kiểm tra trùng email nếu đổi
        if new_email and new_email != user.get("email"):
            existing_email = await db.users.find_one({
                "email": new_email,
                "is_deleted": {"$ne": True},
                "id": {"$ne": target_id}
            })
            if existing_email:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Email '{new_email}' đã được sử dụng bởi tài khoản khác"
                )
        update_dict["email"] = new_email

    if user_update.role is not None:
        update_dict["role"] = user_update.role.value
        update_dict["is_admin"] = (user_update.role == UserRole.ADMIN)

    unset_dict = {}
    if user_update.password:
        update_dict["hashed_password"] = get_password_hash(user_update.password)
        update_dict["pending_password_setup"] = False
        unset_dict["set_password_token"] = ""
        unset_dict["set_password_expires_at"] = ""

    if update_dict:
        update_dict["updated_at"] = now
        update_ops: dict = {"$set": update_dict}
        if unset_dict:
            update_ops["$unset"] = unset_dict
        await db.users.update_one({"id": target_id}, update_ops)
        invalidate_user_cache(user.get("username"))

        try:
            from app.services.log_service import log_system_activity
            changes = []
            if user_update.full_name is not None:
                changes.append(f"họ tên: '{user_update.full_name}'")
            if user_update.role is not None:
                r_lbl = "Quản trị viên" if user_update.role == UserRole.ADMIN else "Cán bộ thực địa"
                changes.append(f"vai trò: {r_lbl}")
            if user_update.is_active is not None:
                changes.append("kích hoạt" if user_update.is_active else "vô hiệu hóa")
            if user_update.password:
                changes.append("đổi mật khẩu")
            if user_update.email is not None:
                changes.append(f"email: {user_update.email}")

            desc = f"Đã cập nhật tài khoản '{user.get('username')}'"
            if changes:
                desc += f" ({', '.join(changes)})"

            await log_system_activity(
                action_type="USER_SESSION",
                session_title="Quản lý tài khoản người dùng",
                sub_action="UPDATE_USER",
                sub_label="Cập nhật tài khoản",
                description=desc,
                actor_user=current_admin,
                details={"user_id": target_id, "username": user.get("username"), "changes": list(update_dict.keys())}
            )
        except Exception as log_err:
            pass

    updated_user = await db.users.find_one({"id": target_id})
    if "role" not in updated_user:
        updated_user["role"] = UserRole.ADMIN if updated_user.get("is_admin") else UserRole.STAFF
    if "is_admin" not in updated_user:
        updated_user["is_admin"] = (updated_user.get("role") == UserRole.ADMIN)

    return updated_user


@router.delete("/{user_id}", status_code=status.HTTP_200_OK)
async def delete_user(
    user_id: str,
    current_admin: dict = Depends(get_current_admin_user)
):
    """
    Xóa mềm người dùng (Chỉ Admin).
    Chuyển cờ is_deleted = True, lưu deleted_at và vô hiệu hóa tài khoản (is_active = False).
    """
    db = get_database()
    now = datetime.now(timezone.utc)

    user = await db.users.find_one({
        "$or": [{"id": user_id}, {"username": user_id}],
        "is_deleted": {"$ne": True}
    })
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy người dùng"
        )

    target_id = user.get("id")
    current_admin_id = current_admin.get("id")

    # Bảo vệ an toàn: Admin không được tự xóa chính mình
    if current_admin_id and target_id == current_admin_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Bạn không thể tự xóa tài khoản quản trị của chính mình"
        )

    # Thực hiện xóa mềm
    await db.users.update_one(
        {"id": target_id},
        {"$set": {
            "is_deleted": True,
            "deleted_at": now,
            "is_active": False,
            "updated_at": now
        }}
    )
    invalidate_user_cache(user.get("username"))

    try:
        from app.services.log_service import log_system_activity
        await log_system_activity(
            action_type="USER_SESSION",
            session_title="Quản lý tài khoản người dùng",
            sub_action="DELETE_USER",
            sub_label="Xóa tài khoản",
            description=f"Đã xóa tài khoản '{user.get('username')}' ({user.get('full_name') or 'Chưa đặt họ tên'})",
            actor_user=current_admin,
            details={"user_id": target_id, "username": user.get("username")}
        )
    except Exception as log_err:
        pass

    return {
        "success": True,
        "message": f"Tài khoản '{user.get('username')}' đã được xóa mềm thành công",
        "deleted_user_id": target_id
    }


@router.post("/{user_id}/reset-password-link")
async def send_user_reset_password_link(
    user_id: str,
    request: Request,
    current_admin: dict = Depends(get_current_admin_user),
):
    """Tạo link đặt lại mật khẩu mới (48h) và gửi qua Email cho nhân sự/CTV (Chỉ Admin)."""
    db = get_database()
    now = datetime.now(timezone.utc)

    user = await db.users.find_one({
        "$or": [{"id": user_id}, {"username": user_id}],
        "is_deleted": {"$ne": True},
    })
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy người dùng")

    clean_email = (user.get("email") or "").strip()
    if not clean_email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tài khoản chưa có Email. Vui lòng bấm Sửa để thêm Email trước khi gửi link đặt lại mật khẩu.",
        )

    setup_token = secrets.token_urlsafe(32)
    expires_at = now + timedelta(hours=48)
    await db.users.update_one(
        {"id": user["id"]},
        {
            "$set": {
                "set_password_token": setup_token,
                "set_password_expires_at": expires_at,
                "updated_at": now,
            }
        },
    )

    frontend_base = _resolve_frontend_base_url(request)
    reset_link = f"{frontend_base}/set-password?token={setup_token}"
    target_is_admin = bool(user.get("is_admin") or user.get("role") == "admin")
    email_sent, email_message = send_password_reset_email(
        to_email=clean_email,
        username=user.get("username", ""),
        full_name=user.get("full_name"),
        reset_link=reset_link,
        is_admin=target_is_admin,
    )

    try:
        from app.services.log_service import log_system_activity
        await log_system_activity(
            action_type="USER_SESSION",
            session_title="Quản lý tài khoản người dùng",
            sub_action="RESET_PASSWORD_LINK",
            sub_label="Đặt lại mật khẩu",
            description=f"Đã gửi link đặt lại mật khẩu cho '{user.get('username')}' ({clean_email})",
            actor_user=current_admin,
            details={"user_id": user["id"], "username": user.get("username"), "email_sent": email_sent},
        )
    except Exception:
        pass

    return {
        "success": True,
        "email": clean_email,
        "setup_link": reset_link,
        "email_sent": email_sent,
        "email_message": email_message,
    }
