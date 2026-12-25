"""
Google OAuth 2.0 & Google Forms Integration API Router
"""

import html
import json
import logging
from typing import Any, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import HTMLResponse
from pydantic import BaseModel

from app.api.auth import get_current_user
from app.core.database import get_database
from app.services.google_forms_service import (
    build_oauth_authorize_url,
    disconnect_user_google,
    exchange_code_for_tokens,
    export_data_to_google_sheet,
    fetch_google_user_email,
    get_form_structure,
    get_user_google_status,
    get_valid_access_token,
    list_user_google_forms,
    save_user_export_folder,
    save_user_google_tokens,
    sync_campaign_google_forms,
    verify_oauth_state,
)

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Google Forms OAuth"])


def _popup_result_html(success: bool, message: str, email: str = "") -> str:
    payload = json.dumps({
        "type": "IRS_GOOGLE_OAUTH_RESULT",
        "success": success,
        "message": message,
        "google_email": email,
    })
    safe_msg = html.escape(message)
    color = "#059669" if success else "#dc2626"
    from app.core.config import settings
    target_origin = (settings.FRONTEND_URL or "").strip().rstrip("/") or "*"
    safe_origin_js = json.dumps(target_origin)
    return f"""<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <title>Kết nối Google - IRS</title>
  <style>
    body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #f8fafc; color: #1e293b; }}
    .card {{ background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 24px 28px; max-width: 380px; text-align: center; box-shadow: 0 4px 12px rgba(15, 23, 42, 0.08); }}
    h2 {{ margin: 0 0 8px; font-size: 16px; color: {color}; }}
    p {{ margin: 0; font-size: 13px; color: #475569; line-height: 1.5; }}
  </style>
</head>
<body>
  <div class="card">
    <h2>{'Kết nối Google thành công!' if success else 'Kết nối Google thất bại'}</h2>
    <p>{safe_msg}</p>
  </div>
  <script>
    (function() {{
      try {{
        if (window.opener) {{
          var targetOrigin = {safe_origin_js};
          try {{
            window.opener.postMessage({payload}, targetOrigin);
          }} catch (err) {{
            window.opener.postMessage({payload}, window.location.origin);
          }}
        }}
      }} catch (e) {{}}
      setTimeout(function() {{ window.close(); }}, 1000);
    }})();
  </script>
</body>
</html>"""


@router.get("/google/oauth/status")
async def google_oauth_status(current_user: dict = Depends(get_current_user)):
    db = get_database()
    status_info = await get_user_google_status(db, current_user["id"])
    return {"success": True, **status_info}


@router.get("/google/oauth/authorize")
async def google_oauth_authorize(current_user: dict = Depends(get_current_user)):
    try:
        auth_url = build_oauth_authorize_url(current_user["id"])
        return {"success": True, "auth_url": auth_url}
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.get("/google/oauth/callback", response_class=HTMLResponse)
async def google_oauth_callback(
    code: Optional[str] = Query(None),
    state: Optional[str] = Query(None),
    error: Optional[str] = Query(None),
):
    if error:
        return HTMLResponse(
            content=_popup_result_html(False, f"Bạn đã hủy hoặc Google từ chối cấp quyền ({error})."),
            status_code=200,
        )
    if not code or not state:
        return HTMLResponse(
            content=_popup_result_html(False, "Thiếu mã xác thực từ Google."),
            status_code=400,
        )

    try:
        user_id = verify_oauth_state(state)
        token_data = await exchange_code_for_tokens(code)
        access_token = token_data.get("access_token")
        refresh_token = token_data.get("refresh_token")
        expires_in = int(token_data.get("expires_in", 3600))
        if not access_token:
            raise ValueError("Google không trả về access_token.")

        email = await fetch_google_user_email(access_token)
        db = get_database()
        await save_user_google_tokens(
            db=db,
            user_id=user_id,
            google_email=email,
            access_token=access_token,
            refresh_token=refresh_token,
            expires_in=expires_in,
        )
        return HTMLResponse(
            content=_popup_result_html(
                True,
                f"Đã kết nối tài khoản {email or 'Google'}. Cửa sổ này sẽ tự đóng...",
                email=email,
            ),
            status_code=200,
        )
    except Exception as e:
        logger.error(f"Google OAuth callback error: {e}")
        return HTMLResponse(
            content=_popup_result_html(False, str(e) or "Không thể hoàn tất kết nối Google."),
            status_code=200,
        )


@router.delete("/google/oauth/disconnect")
async def google_oauth_disconnect(current_user: dict = Depends(get_current_user)):
    db = get_database()
    await disconnect_user_google(db, current_user["id"])
    return {"success": True, "message": "Đã ngắt kết nối tài khoản Google."}


class ExportFolderPayload(BaseModel):
    folder_id: str = ""
    folder_name: str = ""


@router.put("/google/oauth/export-folder")
async def update_google_export_folder(
    payload: ExportFolderPayload,
    current_user: dict = Depends(get_current_user),
):
    db = get_database()
    try:
        res = await save_user_export_folder(
            db,
            current_user["id"],
            payload.folder_id,
            payload.folder_name,
        )
        return {"success": True, **res}
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


class GoogleSheetExportPayload(BaseModel):
    file_name: str
    sheet_title: str = ""
    headers: List[str] = []
    rows: List[List[Any]] = []
    campaign_name: str = ""
    date_label: str = ""
    sheets: Optional[List[dict]] = None


@router.post("/google/sheets/export")
async def export_to_google_sheet_endpoint(
    payload: GoogleSheetExportPayload,
    current_user: dict = Depends(get_current_user),
):
    db = get_database()
    try:
        return await export_data_to_google_sheet(
            db=db,
            user_id=current_user["id"],
            file_name=payload.file_name,
            headers=payload.headers,
            rows=payload.rows,
            sheet_title=payload.sheet_title,
            campaign_name=payload.campaign_name,
            date_label=payload.date_label,
            sheets=payload.sheets,
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.get("/google/forms")
async def get_google_drive_forms(
    search: str = Query("", description="Từ khóa tìm kiếm theo tên thư mục hoặc Google Form"),
    folder_id: str = Query("root", description="ID thư mục Google Drive cần duyệt (mặc định 'root')"),
    refresh: bool = Query(False, description="Bỏ qua cache để tải mới từ Google Drive"),
    current_user: dict = Depends(get_current_user),
):
    db = get_database()
    access_token = await get_valid_access_token(db, current_user["id"])
    if not access_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Tài khoản chưa kết nối Google hoặc phiên Google đã hết hạn. Vui lòng kết nối lại.",
        )
    try:
        forms = await list_user_google_forms(
            access_token,
            search=search,
            folder_id=folder_id,
            cache_owner=current_user["id"],
            force_refresh=refresh,
        )
        return {"success": True, "folder_id": folder_id, "forms": forms}
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.get("/google/forms/{form_id}/details")
async def get_google_form_details(
    form_id: str,
    current_user: dict = Depends(get_current_user),
):
    db = get_database()
    access_token = await get_valid_access_token(db, current_user["id"])
    if not access_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Tài khoản chưa kết nối Google. Vui lòng kết nối trước.",
        )
    try:
        structure = await get_form_structure(access_token, form_id)
        return {"success": True, "form": structure}
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.post("/campaigns/{campaign_id}/surveys/sync-google")
async def sync_campaign_google_form_endpoint(
    campaign_id: str,
    current_user: dict = Depends(get_current_user),
):
    db = get_database()
    result = await sync_campaign_google_forms(
        db=db,
        campaign_id=campaign_id,
        fallback_user_id=current_user["id"],
        force=True,
        cooldown_seconds=0,
    )
    if not result.get("success"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=result.get("message") or "Không thể đồng bộ Google Form.",
        )
    return result
