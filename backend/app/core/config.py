import secrets
from pathlib import Path
from pydantic import Field
from pydantic_settings import BaseSettings
from functools import lru_cache
from typing import Optional


class Settings(BaseSettings):
    # App
    APP_NAME: str = "IRS Mobile Admissions System"
    DEBUG: bool = True
    ENABLE_API_DOCS: bool = False
    PORT: int = 8000
    SECRET_KEY: str = Field(default_factory=lambda: secrets.token_hex(32))
    JWT_SECRET_KEY: str = Field(default_factory=lambda: secrets.token_hex(32))
    ALGORITHM: str = "HS256"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 43200
    
    # Database MongoDB
    MONGODB_URL: str = "mongodb://localhost:27017"
    DATABASE_NAME: str = "IRS"
    
    # SerpAPI (for Google Maps)
    SERPAPI_KEY: str = ""

    # Gemini AI (for Paper Survey OCR & Text Extraction)
    GEMINI_API_KEY: str = ""

    # MCP Server Auth Key (Optional; if set, requires Bearer token on /mcp)
    MCP_API_KEY: str = ""
    
    # CORS
    FRONTEND_URL: str = "http://localhost:5173"
    ALLOWED_ORIGINS: str = "http://localhost:5173,http://localhost:4173,http://localhost:3000"
    
    # Upload
    UPLOAD_DIR: str = "uploads"
    
    # Cloudinary
    CLOUDINARY_CLOUD_NAME: str = ""
    CLOUDINARY_API_KEY: str = ""
    CLOUDINARY_API_SECRET: str = ""
    CLOUDINARY_URL: str = ""

    # Google OAuth 2.0 (Google Drive & Forms API)
    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GOOGLE_REDIRECT_URI: str = "http://localhost:8000/api/google/oauth/callback"

    # SMTP Email Settings
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM_NAME: str = "IRS Admissions System"
    SMTP_USE_TLS: bool = True
    
    class Config:
        env_file = [
            ".env",
            "backend/.env",
            Path(__file__).resolve().parent.parent.parent / ".env",
            Path(__file__).resolve().parent.parent / ".env"
        ]
        extra = "ignore"


@lru_cache()
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
