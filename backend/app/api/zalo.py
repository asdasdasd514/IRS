"""
Zalo Bot Management API Router (Admin only)
"""

import asyncio
import base64
import json
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import StreamingResponse
import jwt
from pydantic import BaseModel

from app.core.config import settings
from app.services.auth_service import ALGORITHM, get_current_admin_user
from app.services.cloudinary_service import CloudinaryService
from app.core.database import get_database
from app.services.zalo_service import (
    check_bot_account_status,
    clear_account_cooldown,
    find_zalo_user_by_phone,
    get_inbox_unread_total,
    get_thread_messages,
    get_zalo_overview,
    get_zalo_stickers,
    handle_incoming_zalo_webhook,
    is_shutting_down,
    list_inbox_threads,
    logout_bot_account,
    open_or_create_inbox_thread,
    publish_inbox_event,
    recall_inbox_message,
    rename_inbox_thread,
    reply_inbox_thread,
    request_login_qr,
    reset_default_knowledge,
    send_via_bot,
    subscribe_inbox_events,
    toggle_bot_account,
    unsubscribe_inbox_events,
    update_zalo_config,
)

router = APIRouter(prefix="/zalo", tags=["Zalo Bot"])


class LoginQrPayload(BaseModel):
    account_id: Optional[str] = None


class ToggleAccountPayload(BaseModel):
    enabled: bool


class ZaloConfigPayload(BaseModel):
    enabled: Optional[bool] = None
    templates: Optional[List[str]] = None
    delay_min: Optional[int] = None
    delay_max: Optional[int] = None
    hourly_limit_per_account: Optional[int] = None
    daily_limit_per_account: Optional[int] = None
    faqs: Optional[List[Dict[str, Any]]] = None


class TestSendPayload(BaseModel):
    phone: str
    student_name: str = "Nguyễn Văn A"
    message: Optional[str] = None
    account_id: Optional[str] = None


class IncomingWebhookPayload(BaseModel):
    account_id: str
    account_uid: Optional[str] = ""
    account_name: Optional[str] = ""
    thread_id: str
    is_self: bool = False
    msg_id: Optional[str] = ""
    msg_type: Optional[str] = "webchat"
    sender_name: Optional[str] = ""
    text: Optional[str] = ""
    media_url: Optional[str] = ""
    thumb_url: Optional[str] = ""
    timestamp_ms: Optional[int] = None
    seen_meta: Optional[Dict[str, Any]] = None
    zalo_meta: Optional[Dict[str, Any]] = None
    quote: Optional[Dict[str, Any]] = None


class ReplyThreadPayload(BaseModel):
    message: str = ""
    sticker: Optional[Dict[str, Any]] = None
    quote_message_id: Optional[str] = None


class FindUserPayload(BaseModel):
    phone: str
    account_id: Optional[str] = None


class OpenThreadPayload(BaseModel):
    account_id: str
    thread_id: str
    student_name: str = ""
    phone: str = ""
    avatar: str = ""


@router.get("/overview")
async def get_overview(current_user: dict = Depends(get_current_admin_user)):
    db = get_database()
    return await get_zalo_overview(db)


@router.post("/accounts/login-qr")
async def login_qr_endpoint(
    payload: LoginQrPayload,
    current_user: dict = Depends(get_current_admin_user),
):
    db = get_database()
    try:
        return await request_login_qr(db, payload.account_id)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.post("/accounts/{account_id}/toggle")
async def toggle_account_endpoint(
    account_id: str,
    payload: ToggleAccountPayload,
    current_user: dict = Depends(get_current_admin_user),
):
    db = get_database()
    return await toggle_bot_account(db, account_id, payload.enabled)


@router.post("/accounts/{account_id}/clear-cooldown")
async def clear_account_cooldown_endpoint(
    account_id: str,
    current_user: dict = Depends(get_current_admin_user),
):
    db = get_database()
    return await clear_account_cooldown(db, account_id)


@router.post("/accounts/{account_id}/logout")
async def logout_account_endpoint(
    account_id: str,
    current_user: dict = Depends(get_current_admin_user),
):
    db = get_database()
    return await logout_bot_account(db, account_id)


@router.post("/accounts/{account_id}/check-status")
async def check_account_status_endpoint(
    account_id: str,
    current_user: dict = Depends(get_current_admin_user),
):
    try:
        return await check_bot_account_status(account_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.put("/config")
async def update_config_endpoint(
    payload: ZaloConfigPayload,
    current_user: dict = Depends(get_current_admin_user),
):
    db = get_database()
    cfg = await update_zalo_config(db, payload.model_dump(exclude_unset=True))
    return {
        "success": True,
        "enabled": cfg.get("enabled", False),
        "templates": cfg.get("templates", []),
        "delay_min": cfg.get("delay_min", 25),
        "delay_max": cfg.get("delay_max", 55),
        "hourly_limit_per_account": cfg.get("hourly_limit_per_account", 12),
        "daily_limit_per_account": cfg.get("daily_limit_per_account", 40),
        "faqs": cfg.get("faqs", []),
    }


@router.post("/quick-reply-image")
async def upload_quick_reply_image_endpoint(
    file: UploadFile = File(...),
    current_user: dict = Depends(get_current_admin_user),
):
    content_type = (file.content_type or "").lower()
    if not content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Chỉ hỗ trợ tệp hình ảnh.")
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Tệp hình ảnh trống.")
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Ảnh đính kèm tối đa 5MB.")

    res = await CloudinaryService.upload_image(
        content,
        file.filename or "quick_reply.jpg",
        folder="zalo_quick_replies",
    )
    if not res or not res.get("url"):
        raise HTTPException(
            status_code=502,
            detail="Không thể tải ảnh lên Cloudinary. Vui lòng kiểm tra cấu hình Cloudinary hoặc thử lại."
        )
    return {
        "success": True,
        "image_url": res.get("url") or "",
        "image_public_id": res.get("public_id") or "",
        "image_name": file.filename or "quick_reply.jpg",
    }


@router.delete("/quick-reply-image")
async def delete_quick_reply_image_endpoint(
    public_id: str = Query(..., min_length=1),
    current_user: dict = Depends(get_current_admin_user),
):
    deleted = await CloudinaryService.delete_image(public_id)
    return {"success": True, "deleted": deleted}


@router.post("/knowledge/reset-default")
async def reset_knowledge_endpoint(current_user: dict = Depends(get_current_admin_user)):
    db = get_database()
    return await reset_default_knowledge(db)


@router.post("/test-send")
async def test_send_endpoint(
    payload: TestSendPayload,
    current_user: dict = Depends(get_current_admin_user),
):
    db = get_database()
    try:
        res = await send_via_bot(
            db=db,
            phone=payload.phone,
            student_name=payload.student_name,
            message_override=payload.message,
            preferred_account_id=payload.account_id,
            source="test",
        )
        if not res.get("success"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=res.get("error") or "Không thể gửi tin nhắn Zalo.",
            )
        return res
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.get("/logs")
async def get_zalo_logs(
    limit: int = Query(50, ge=1, le=200),
    current_user: dict = Depends(get_current_admin_user),
):
    db = get_database()
    docs = await db.zalo_logs.find({}, {"_id": 0}).sort("created_at", -1).to_list(length=limit)
    for d in docs:
        if d.get("created_at"):
            d["created_at"] = d["created_at"].isoformat()
    return {"success": True, "logs": docs}


@router.post("/logs/{log_id}/retry")
async def retry_zalo_log(
    log_id: str,
    current_user: dict = Depends(get_current_admin_user),
):
    db = get_database()
    log_item = await db.zalo_logs.find_one({"id": log_id})
    if not log_item:
        raise HTTPException(status_code=404, detail="Không tìm thấy bản ghi log.")
    try:
        res = await send_via_bot(
            db=db,
            phone=log_item["phone"],
            student_name=log_item.get("student_name", ""),
            campaign_id=log_item.get("campaign_id", ""),
            source="retry",
            interested_majors=log_item.get("interested_majors"),
        )
        if not res.get("success"):
            raise HTTPException(status_code=400, detail=res.get("error") or "Gửi lại thất bại.")
        return res
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/webhook/incoming")
async def incoming_webhook_endpoint(request: Request, payload: IncomingWebhookPayload):
    # Chỉ chấp nhận gọi nội bộ từ máy chủ/mạng Docker (zalo-bot) hoặc có đúng ZALO_WEBHOOK_SECRET
    import ipaddress
    import os
    expected_secret = (os.getenv("ZALO_WEBHOOK_SECRET") or "").strip()
    client_host = request.client.host if request.client else ""
    if expected_secret:
        provided = (request.headers.get("x-zalo-webhook-secret") or "").strip()
        if provided != expected_secret:
            raise HTTPException(status_code=403, detail="Invalid Zalo webhook secret")
    else:
        is_internal = client_host in ("127.0.0.1", "::1", "localhost")
        if not is_internal and client_host:
            try:
                ip_obj = ipaddress.ip_address(client_host)
                is_internal = ip_obj.is_private or ip_obj.is_loopback
            except ValueError:
                is_internal = False
        if not is_internal:
            raise HTTPException(status_code=403, detail="Webhook chỉ chấp nhận kết nối nội bộ từ zalo-bot")
    db = get_database()
    return await handle_incoming_zalo_webhook(db, payload.model_dump())


@router.get("/inbox/stream")
async def inbox_stream_endpoint(request: Request, token: str = Query(...)):
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[ALGORITHM])
        username = payload.get("sub")
        if not username:
            raise HTTPException(status_code=401, detail="Invalid token")
        db = get_database()
        user = await db.users.find_one({"username": username, "is_deleted": {"$ne": True}})
        if not user or user.get("is_active") is False:
            raise HTTPException(status_code=403, detail="Tài khoản đã bị vô hiệu hóa")
        if not (user.get("is_admin", False) or user.get("role") == "admin"):
            raise HTTPException(status_code=403, detail="Admin required")
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=401, detail="Unauthorized")

    q = subscribe_inbox_events()

    async def event_generator():
        try:
            yield "event: connected\ndata: {}\n\n"
            while not is_shutting_down():
                if await request.is_disconnected():
                    break
                try:
                    ev = await asyncio.wait_for(q.get(), timeout=15.0)
                    if ev is None:
                        break
                    yield f"data: {json.dumps(ev, default=str)}\n\n"
                except asyncio.TimeoutError:
                    if is_shutting_down():
                        break
                    yield ": keepalive\n\n"
        finally:
            unsubscribe_inbox_events(q)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/inbox/threads")
async def list_inbox_threads_endpoint(
    limit: int = Query(100, ge=1, le=300),
    current_user: dict = Depends(get_current_admin_user),
):
    db = get_database()
    return await list_inbox_threads(db, limit)


@router.post("/inbox/find-user")
async def find_zalo_user_endpoint(
    payload: FindUserPayload,
    current_user: dict = Depends(get_current_admin_user),
):
    db = get_database()
    try:
        return await find_zalo_user_by_phone(db, payload.phone, payload.account_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/inbox/threads/open")
async def open_inbox_thread_endpoint(
    payload: OpenThreadPayload,
    current_user: dict = Depends(get_current_admin_user),
):
    db = get_database()
    return await open_or_create_inbox_thread(
        db,
        account_id=payload.account_id,
        thread_id=payload.thread_id,
        student_name=payload.student_name,
        phone=payload.phone,
        avatar=payload.avatar,
    )


@router.get("/inbox/threads/{account_id}/{thread_id}/messages")
async def get_thread_messages_endpoint(
    account_id: str,
    thread_id: str,
    limit: int = Query(200, ge=1, le=500),
    mark_read: bool = Query(True),
    current_user: dict = Depends(get_current_admin_user),
):
    db = get_database()
    return await get_thread_messages(db, account_id, thread_id, limit, mark_read)


@router.get("/stickers")
async def get_zalo_stickers_endpoint(
    account_id: str = Query(""),
    keyword: str = Query("chào"),
    current_user: dict = Depends(get_current_admin_user),
):
    return await get_zalo_stickers(account_id, keyword)


@router.post("/inbox/threads/{account_id}/{thread_id}/reply")
async def reply_inbox_thread_endpoint(
    account_id: str,
    thread_id: str,
    payload: ReplyThreadPayload,
    current_user: dict = Depends(get_current_admin_user),
):
    db = get_database()
    try:
        return await reply_inbox_thread(
            db,
            account_id,
            thread_id,
            message=payload.message,
            sticker=payload.sticker,
            quote_message_id=payload.quote_message_id,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/inbox/threads/{account_id}/{thread_id}/reply-media")
async def reply_inbox_thread_media_endpoint(
    account_id: str,
    thread_id: str,
    file: UploadFile = File(...),
    message: str = Form(""),
    quote_message_id: Optional[str] = Form(None),
    current_user: dict = Depends(get_current_admin_user),
):
    db = get_database()
    try:
        raw_bytes = await file.read()
        if len(raw_bytes) > 20 * 1024 * 1024:
            raise ValueError("Tệp đính kèm không được vượt quá 20MB.")
        b64 = base64.b64encode(raw_bytes).decode("ascii")
        return await reply_inbox_thread(
            db=db,
            account_id=account_id,
            thread_id=thread_id,
            message=message,
            file_base64=b64,
            file_name=file.filename or "attachment",
            file_mime=file.content_type or "",
            quote_message_id=quote_message_id,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


class RenameThreadPayload(BaseModel):
    student_name: str


@router.get("/inbox/unread-count")
async def get_inbox_unread_count_endpoint(
    current_user: dict = Depends(get_current_admin_user),
):
    db = get_database()
    return await get_inbox_unread_total(db)


@router.patch("/inbox/threads/{account_id}/{thread_id}/rename")
async def rename_inbox_thread_endpoint(
    account_id: str,
    thread_id: str,
    payload: RenameThreadPayload,
    current_user: dict = Depends(get_current_admin_user),
):
    db = get_database()
    try:
        return await rename_inbox_thread(db, account_id, thread_id, payload.student_name)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/inbox/threads/{account_id}/{thread_id}/messages/{message_id}/recall")
async def recall_inbox_message_endpoint(
    account_id: str,
    thread_id: str,
    message_id: str,
    current_user: dict = Depends(get_current_admin_user),
):
    db = get_database()
    try:
        return await recall_inbox_message(db, account_id, thread_id, message_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
