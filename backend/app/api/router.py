from fastapi import APIRouter
from app.api import auth, trips, upload, waypoint_info, campaigns, schools, users, route_plans, system_logs, surveys, notes, visits, dashboard, google_forms, zalo

api_router = APIRouter(prefix="/api")

api_router.include_router(dashboard.router)
api_router.include_router(auth.router)
api_router.include_router(users.router)
api_router.include_router(trips.router)
api_router.include_router(upload.router)
api_router.include_router(waypoint_info.router)
api_router.include_router(campaigns.router)
api_router.include_router(schools.router)
api_router.include_router(route_plans.router)
api_router.include_router(system_logs.router)
api_router.include_router(surveys.router)
api_router.include_router(google_forms.router)
api_router.include_router(zalo.router)
api_router.include_router(notes.router)
api_router.include_router(visits.router)
