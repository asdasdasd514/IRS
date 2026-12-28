"""
IRS Mobile Admissions System - FastAPI Backend (MongoDB Atlas Cloud IRS)
Hệ thống Hỗ trợ Ra quyết định Lộ trình và Quản lý Chiến dịch Tuyển sinh Lưu động
"""

from pathlib import Path
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, Depends
from fastapi.responses import RedirectResponse, JSONResponse
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware
import uvicorn

from app.core.config import settings
from app.core.database import connect_to_mongo, close_mongo_connection
from app.api.router import api_router
from app.services.auth_service import get_current_admin_user
from app.mcp_server import irs_mcp, build_mcp_asgi_app

mcp_asgi_app = build_mcp_asgi_app()


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan handler"""
    await connect_to_mongo()
    try:
        from app.services.school_counter_service import sync_all_school_counters
        await sync_all_school_counters()
    except Exception as e:
        import logging
        logging.warning(f"Could not sync school counters on startup: {e}")
    from app.services.zalo_service import start_zalo_worker, stop_zalo_worker
    start_zalo_worker()
    async with irs_mcp.session_manager.run():
        yield
    stop_zalo_worker()
    await close_mongo_connection()


app = FastAPI(
    title="Hệ thống Hỗ trợ Ra quyết định Lộ trình và Quản lý Chiến dịch Tuyển sinh Lưu động",
    description="Backend API nền tảng tuyển sinh lưu động với thuật toán Dynamic Next-Hop Routing (MongoDB IRS)",
    version="2.0.0",
    docs_url="/docs" if settings.ENABLE_API_DOCS else None,
    redoc_url="/redoc" if settings.ENABLE_API_DOCS else None,
    openapi_url="/openapi.json" if settings.ENABLE_API_DOCS else None,
    lifespan=lifespan
)

class SafeGZipMiddleware:
    """Nén GZip cho phản hồi JSON/API (>= 500 bytes), tự động bỏ qua SSE và /mcp để không đệm luồng realtime."""
    def __init__(self, app, minimum_size: int = 500):
        self.app = app
        self.gzip = GZipMiddleware(app, minimum_size=minimum_size)

    async def __call__(self, scope, receive, send):
        if scope.get("type") == "http":
            path = scope.get("path", "")
            if path.startswith("/mcp") or path.endswith("/stream") or "/inbox/stream" in path:
                await self.app(scope, receive, send)
                return
        await self.gzip(scope, receive, send)


app.add_middleware(SafeGZipMiddleware, minimum_size=500)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def mcp_auth_middleware(request: Request, call_next):
    """Bảo vệ cổng /mcp bằng MCP_API_KEY nếu được cấu hình trong biến môi trường."""
    if settings.MCP_API_KEY and request.url.path.startswith("/mcp"):
        auth_header = request.headers.get("authorization", "")
        api_key_header = request.headers.get("x-api-key", "")
        token = ""
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()
        elif api_key_header:
            token = api_key_header.strip()
        if token != settings.MCP_API_KEY:
            return JSONResponse(status_code=401, content={"detail": "Invalid or missing MCP API key"})
    return await call_next(request)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """Chuyển đổi lỗi Pydantic 422 thành thông báo tiếng Việt dễ hiểu cho giao diện"""
    errors = exc.errors()
    messages = []
    for err in errors:
        loc = err.get("loc", [])
        field = loc[-1] if loc else "dữ liệu"
        err_type = err.get("type", "")
        msg = err.get("msg", "")

        if field == "password" and "string_too_short" in err_type:
            messages.append("Mật khẩu phải có tối thiểu 6 ký tự.")
        elif field == "username" and "string_too_short" in err_type:
            messages.append("Tên đăng nhập phải có tối thiểu 3 ký tự.")
        elif field == "password" and "missing" in err_type:
            messages.append("Vui lòng nhập mật khẩu.")
        elif field == "username" and "missing" in err_type:
            messages.append("Vui lòng nhập tên đăng nhập.")
        elif "enum" in err_type:
            messages.append(f"Vai trò không hợp lệ (chỉ chấp nhận admin hoặc staff).")
        else:
            messages.append(f"Trường '{field}': {msg}")

    friendly_msg = " ".join(messages) if messages else "Dữ liệu gửi lên không đúng định dạng."
    return JSONResponse(
        status_code=422,
        content={"detail": friendly_msg, "errors": errors}
    )


# Chỉ đăng ký qua api_router (prefix /api chuẩn RESTful)
app.include_router(api_router)

UPLOAD_DIR = Path(settings.UPLOAD_DIR)
UPLOAD_DIR.mkdir(exist_ok=True)
app.mount("/uploads", StaticFiles(directory=str(UPLOAD_DIR)), name="uploads")
app.mount("/mcp", mcp_asgi_app)


@app.get("/")
async def root():
    return {
        "status": "ok",
        "app": "Nền tảng Hỗ trợ Ra quyết định Lộ trình & Quản lý Chiến dịch Tuyển sinh Lưu động",
        "database": settings.DATABASE_NAME,
        "version": "2.0.0"
    }


@app.get("/health")
async def health():
    return {"status": "healthy", "database": "IRS"}


@app.get("/api/cache/stats", tags=["Cache"])
async def get_cache_stats(current_admin: dict = Depends(get_current_admin_user)):
    """Xem thống kê tỷ lệ trúng cache (hit ratio), số lượng key và dung lượng bộ nhớ đệm"""
    from app.core.cache import (
        distance_matrix_cache,
        directions_cache,
        places_cache,
        maps_link_cache,
        api_response_cache
    )
    return {
        "status": "ok",
        "default_ttl_seconds": 300,
        "caches": {
            "distance_matrix": distance_matrix_cache.stats(),
            "directions": directions_cache.stats(),
            "places": places_cache.stats(),
            "maps_link": maps_link_cache.stats(),
            "api_response": api_response_cache.stats(),
        }
    }


@app.post("/api/cache/clear", tags=["Cache"])
async def clear_all_caches(current_admin: dict = Depends(get_current_admin_user)):
    """Làm sạch toàn bộ cache hệ thống"""
    from app.core.cache import (
        distance_matrix_cache,
        directions_cache,
        places_cache,
        maps_link_cache,
        api_response_cache
    )
    distance_matrix_cache.clear()
    directions_cache.clear()
    places_cache.clear()
    maps_link_cache.clear()
    api_response_cache.clear()
    return {"status": "ok", "message": "Đã làm sạch toàn bộ cache hệ thống"}


@app.get("/swagger", include_in_schema=False)
@app.get("/api/docs", include_in_schema=False)
async def swagger_redirect():
    return RedirectResponse(url="/docs")


if __name__ == "__main__":
    uvicorn.run("main:app", host="0.0.0.0", port=settings.PORT, reload=True, timeout_graceful_shutdown=2)
