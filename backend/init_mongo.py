"""
Kịch bản khởi tạo và Migration cơ sở dữ liệu MongoDB (Database Name: IRS)
Thiết kế chuẩn hóa cho đề tài: "Phát triển Nền tảng Hỗ trợ Ra quyết định Lộ trình và Quản lý Chiến dịch Tuyển sinh Lưu động"

Chức năng:
- Khởi tạo 8 Collections nghiệp vụ tách bạch:
  1. users: Tài khoản người dùng và phân quyền
  2. campaigns: Thông tin chiến dịch tuyển sinh
  3. admission_trips: Chuyến đi thực tế thuộc chiến dịch
  4. schools: Danh mục hồ sơ trường học (thông tin liên hệ, ban giám hiệu, tuyển sinh)
  5. waypoints: Điểm dừng / địa điểm cố định trên bản đồ
  6. campaign_waypoints: Danh sách các trường/điểm sẽ đi trong chiến dịch, gắn với campaign_id & trip_id
  7. route_plans: Kết quả của thuật toán định tuyến Dynamic Next-Hop Routing
  8. trip_reports: Báo cáo tổng kết chuyến đi
- Thiết lập đầy đủ Indexes tối ưu truy vấn.
- Không chèn dữ liệu mẫu.
- Khởi tạo tài khoản Quản trị viên (Root Admin) mặc định.
"""

import os
import sys
import asyncio
from datetime import datetime, timezone
import uuid
import bcrypt
from motor.motor_asyncio import AsyncIOMotorClient
from dotenv import load_dotenv

# Tối ưu encoding trên Windows console
if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass

# Tải cấu hình từ .env
load_dotenv()
MONGODB_URL = os.getenv("MONGODB_URL", "mongodb://localhost:27017")
DATABASE_NAME = os.getenv("DATABASE_NAME", "IRS")


def get_password_hash(password: str) -> str:
    """Băm mật khẩu sử dụng bcrypt"""
    return bcrypt.hashpw(password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8')


async def init_mongo_database():
    print("=" * 70)
    print(f"🚀 [MongoDB Migration]: Đang kết nối tới MongoDB: {MONGODB_URL}")
    print(f"📁 [MongoDB Migration]: Database mục tiêu: '{DATABASE_NAME}'")
    print("=" * 70)

    client = AsyncIOMotorClient(MONGODB_URL)
    db = client[DATABASE_NAME]

    # Danh sách 8 Collections nghiệp vụ tách bạch rõ ràng
    collections = [
        "users",               # 1. Tài khoản người dùng (admin, staff) và phân quyền
        "campaigns",           # 2. Thông tin chiến dịch tuyển sinh (name, description, status)
        "admission_trips",     # 3. Chuyến đi thực tế thuộc chiến dịch
        "schools",             # 4. Hồ sơ trường học (mô tả, ban giám hiệu, tuyển sinh, website, ảnh)
        "waypoints",           # 5. Điểm dừng / địa điểm trên bản đồ (tọa độ GPS, loại điểm)
        "campaign_waypoints",  # 6. Các trường/điểm đi trong chiến dịch (campaign_id, trip_id, visit_order, check-in)
        "route_plans",         # 7. Kết quả thuật toán định tuyến Dynamic Next-Hop Routing
        "trip_reports"         # 8. Báo cáo tổng kết chuyến đi
    ]

    print("\n[Bước 1/3]: Kiểm tra và khởi tạo các Collections (chỉ xóa dữ liệu cũ nếu truyền cờ --force)...")
    existing_cols = await db.list_collection_names()
    if "--force" in sys.argv:
        for col in existing_cols:
            await db[col].drop()
            print(f"  - Đã dọn dẹp collection cũ: '{col}'")
        existing_cols = []

    for col in collections:
        if col not in existing_cols:
            await db.create_collection(col)
            print(f"  + Khởi tạo collection cốt lõi: '{col}'")

    print("\n[Bước 2/3]: Đang thiết lập các Indexes & Ràng buộc toàn vẹn...")
    # 1. users
    await db.users.create_index("id", unique=True)
    await db.users.create_index("username", unique=True)
    await db.users.create_index("email", sparse=True)
    await db.users.create_index("role")
    await db.users.create_index("is_deleted")

    # 2. campaigns
    await db.campaigns.create_index("id", unique=True)
    await db.campaigns.create_index("name")
    await db.campaigns.create_index("status")
    await db.campaigns.create_index("is_deleted")
    await db.campaigns.create_index("created_at")

    # 3. admission_trips
    await db.admission_trips.create_index("id", unique=True)
    await db.admission_trips.create_index("campaign_id")
    await db.admission_trips.create_index("status")
    await db.admission_trips.create_index("is_deleted")
    await db.admission_trips.create_index("created_at")

    # 4. schools (Hồ sơ trường học - bỏ province và preferred_visit_hours)
    await db.schools.create_index("id", unique=True)
    await db.schools.create_index("code", unique=True, sparse=True)
    await db.schools.create_index("name")
    await db.schools.create_index("is_deleted")

    # 5. waypoints (Điểm dừng địa điểm cố định trên bản đồ - bỏ trip_id)
    await db.waypoints.create_index("id", unique=True)
    await db.waypoints.create_index("school_id")
    await db.waypoints.create_index("is_deleted")

    # 6. campaign_waypoints (Danh sách các điểm đi trong chiến dịch / chuyến đi)
    await db.campaign_waypoints.create_index("id", unique=True)
    await db.campaign_waypoints.create_index("campaign_id")
    await db.campaign_waypoints.create_index("trip_id")
    await db.campaign_waypoints.create_index("school_id")
    await db.campaign_waypoints.create_index("visit_order")
    await db.campaign_waypoints.create_index("is_visited")
    await db.campaign_waypoints.create_index("is_deleted")
    await db.campaign_waypoints.create_index("visit_logs.id")
    await db.campaign_waypoints.create_index("tickets.id")

    # 7. route_plans (Kết quả thuật toán định tuyến Dynamic Next-Hop Routing)
    await db.route_plans.create_index("id", unique=True)
    await db.route_plans.create_index("campaign_id")
    await db.route_plans.create_index("trip_id")
    await db.route_plans.create_index("status")
    await db.route_plans.create_index("is_deleted")
    await db.route_plans.create_index("created_at")

    # 8. trip_reports
    await db.trip_reports.create_index("id", unique=True)
    await db.trip_reports.create_index("trip_id")
    await db.trip_reports.create_index("campaign_id")
    await db.trip_reports.create_index("is_deleted")
    await db.trip_reports.create_index("created_at")

    print(f"  + Đã tạo đầy đủ Unique Constraints và Query Indexes cho {len(collections)} collections tối ưu.")

    print("\n[Bước 3/3]: Khởi tạo tài khoản Quản trị viên (Root Admin)...")
    now = datetime.now(timezone.utc)
    admin_id = str(uuid.uuid4())
    admin_user = {
        "id": admin_id,
        "username": "admin",
        "full_name": "Quản Trị Viên Hệ Thống",
        "email": "admin@admissions.edu.vn",
        "role": "admin",
        "avatar_url": None,
        "hashed_password": get_password_hash("admin123"),
        "is_admin": True,
        "is_active": True,
        "is_deleted": False,
        "created_at": now,
        "updated_at": now
    }
    await db.users.insert_one(admin_user)
    print("  + Đã tạo tài khoản quản trị mặc định: username='admin' / password='admin123'")

    print("\n" + "=" * 70)
    print("✅ [HOÀN TẤT MIGRATION MONGODB]:")
    print(f"   - Database: {DATABASE_NAME}")
    print(f"   - Số lượng Collections: {len(collections)} (users, campaigns, admission_trips, schools, waypoints, campaign_waypoints, route_plans, trip_reports)")
    print(f"   - Dữ liệu mẫu: Không chèn bất kỳ chiến dịch, trường học hay điểm dừng mẫu nào.")
    print(f"   - Tài khoản đăng nhập ban đầu: admin / admin123")
    print("=" * 70)


if __name__ == "__main__":
    asyncio.run(init_mongo_database())
