from datetime import datetime, timedelta
from typing import Dict, Optional, Tuple
import time
import jwt
import bcrypt
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
import uuid

from app.core.config import settings
from app.core.database import get_database
from app.schemas.auth_schemas import TokenData, UserResponse

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")

ALGORITHM = settings.ALGORITHM or "HS256"
_USER_CACHE: Dict[str, Tuple[float, dict]] = {}
_USER_CACHE_TTL_SEC = 45.0


def invalidate_user_cache(username: Optional[str] = None) -> None:
    if username:
        _USER_CACHE.pop(username, None)
    else:
        _USER_CACHE.clear()
ACCESS_TOKEN_EXPIRE_MINUTES = settings.ACCESS_TOKEN_EXPIRE_MINUTES or (60 * 24 * 7)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Kiểm tra mật khẩu"""
    return bcrypt.checkpw(plain_password.encode('utf-8'), hashed_password.encode('utf-8'))


def get_password_hash(password: str) -> str:
    """Hash mật khẩu"""
    return bcrypt.hashpw(password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8')


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None):
    """Tạo JWT token"""
    to_encode = data.copy()
    if expires_delta:
        expire = datetime.utcnow() + expires_delta
    else:
        expire = datetime.utcnow() + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    to_encode.update({"exp": expire})
    encoded_jwt = jwt.encode(to_encode, settings.SECRET_KEY, algorithm=ALGORITHM)
    return encoded_jwt


async def authenticate_user(username_or_email: str, password: str) -> Optional[dict]:
    """Xác thực người dùng với MongoDB Database IRS bằng username hoặc email"""
    db = get_database()
    if db is None:
        return None
    user = await db.users.find_one({
        "$or": [
            {"username": username_or_email},
            {"email": username_or_email}
        ],
        "is_deleted": {"$ne": True}
    })
    if not user:
        return None
    if not verify_password(password, user.get("hashed_password", "")):
        return None
    return user


async def get_current_user(token: str = Depends(oauth2_scheme)) -> dict:
    """Lấy user hiện tại từ token"""
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[ALGORITHM])
        username: str = payload.get("sub")
        if username is None:
            raise credentials_exception
        token_data = TokenData(username=username)
    except Exception:
        raise credentials_exception
    
    now = time.monotonic()
    cached = _USER_CACHE.get(token_data.username)
    if cached and (now - cached[0]) < _USER_CACHE_TTL_SEC:
        user = cached[1]
    else:
        db = get_database()
        if db is None:
            raise credentials_exception
        user = await db.users.find_one({"username": token_data.username, "is_deleted": {"$ne": True}})
        if user is None:
            deleted_user = await db.users.find_one({"username": token_data.username, "is_deleted": True})
            if deleted_user is not None:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Tài khoản đã bị xóa khỏi hệ thống"
                )
        else:
            _USER_CACHE[token_data.username] = (now, user)
    if user is None:
        raise credentials_exception
    if user.get("is_deleted", False):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Tài khoản đã bị xóa khỏi hệ thống"
        )
    if not user.get("is_active", True):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản đã bị vô hiệu hóa"
        )
    return user


async def get_current_admin_user(current_user: dict = Depends(get_current_user)) -> dict:
    """Kiểm tra user là admin"""
    is_admin = current_user.get("is_admin", False) or current_user.get("role") == "admin"
    if not is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ quản trị viên (Admin) mới có quyền truy cập chức năng này"
        )
    return current_user


async def get_current_user_optional(token: Optional[str] = Depends(OAuth2PasswordBearer(tokenUrl="/api/auth/login", auto_error=False))) -> Optional[dict]:
    """Lấy user nếu có token hợp lệ, nếu không có trả về None (không raise error)"""
    if not token:
        return None
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[ALGORITHM])
        username: str = payload.get("sub")
        if username is None:
            return None
        db = get_database()
        if db is None:
            return None
        user = await db.users.find_one({"username": username, "is_deleted": {"$ne": True}})
        return user
    except Exception:
        return None


async def get_current_user_from_header_or_query(
    token: Optional[str] = None,
    bearer_token: Optional[str] = Depends(OAuth2PasswordBearer(tokenUrl="/api/auth/login", auto_error=False)),
) -> dict:
    """Chấp nhận JWT từ header Authorization hoặc query ?token=... (dùng cho link tải Excel)."""
    raw_token = bearer_token or token
    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Không thể xác thực thông tin đăng nhập",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return await get_current_user(raw_token)

