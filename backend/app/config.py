"""Application configuration for InsightFlow AI."""

import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR.parent / ".env")
load_dotenv(BASE_DIR / ".env")

DATA_DIR = Path(os.getenv("INSIGHTFLOW_DATA_DIR", str(BASE_DIR / "data")))
DATA_DIR.mkdir(parents=True, exist_ok=True)

DB_PATH = Path(os.getenv("INSIGHTFLOW_DB_PATH", str(DATA_DIR / "insightflow.db")))
UPLOAD_DIR = Path(os.getenv("INSIGHTFLOW_UPLOAD_DIR", str(DATA_DIR / "uploads")))
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

FRONTEND_DIST_DIR = BASE_DIR.parent / "frontend" / "dist"

OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "")
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
DEFAULT_LLM_PROVIDER = os.getenv("INSIGHTFLOW_LLM_PROVIDER", "auto")

# Security & Operational Controls
_DEFAULT_ORIGINS = (
    "http://127.0.0.1:8000,http://localhost:8000,"
    "http://127.0.0.1:5173,http://localhost:5173"
)
CORS_ORIGINS: list[str] = [
    o.strip()
    for o in os.getenv("INSIGHTFLOW_CORS_ORIGINS", _DEFAULT_ORIGINS).split(",")
    if o.strip()
]

COOKIE_NAME = os.getenv("INSIGHTFLOW_COOKIE_NAME", "insightflow_session")
COOKIE_SECURE = os.getenv("INSIGHTFLOW_COOKIE_SECURE", "false").lower() == "true"

MAX_UPLOAD_BYTES = int(os.getenv("INSIGHTFLOW_MAX_UPLOAD_BYTES", str(15 * 1024 * 1024)))
MAX_XLSX_UNCOMPRESSED_BYTES = int(
    os.getenv("INSIGHTFLOW_MAX_XLSX_UNCOMPRESSED_BYTES", str(75 * 1024 * 1024))
)

SQL_MAX_ROWS = int(os.getenv("INSIGHTFLOW_SQL_MAX_ROWS", "500"))
SQL_TIMEOUT_SECONDS = float(os.getenv("INSIGHTFLOW_SQL_TIMEOUT_SECONDS", "2.5"))

RATE_LIMIT_WINDOW_SECONDS = int(os.getenv("INSIGHTFLOW_RATE_LIMIT_WINDOW", "60"))
RATE_LIMIT_MAX_ATTEMPTS = int(os.getenv("INSIGHTFLOW_RATE_LIMIT_MAX_ATTEMPTS", "20"))

# Storage & Auth Backends
# INSIGHTFLOW_STORAGE_BACKEND: 'sqlite' (local disk) or 'firebase' (Cloud Firestore persistence, no Cloud SQL)
STORAGE_BACKEND = os.getenv("INSIGHTFLOW_STORAGE_BACKEND", "sqlite").strip().lower()
FIREBASE_PROJECT_ID = os.getenv("FIREBASE_PROJECT_ID", "").strip()
FIREBASE_CREDENTIALS_JSON = os.getenv("FIREBASE_CREDENTIALS_JSON", "").strip()
FIREBASE_COLLECTION_PREFIX = os.getenv("FIREBASE_COLLECTION_PREFIX", "laxmi_").strip()

# Auth Credential Storage Backend ('sqlite' default, or 'mysql' for local MySQL)
AUTH_BACKEND = os.getenv("INSIGHTFLOW_AUTH_BACKEND", "sqlite").strip().lower()
MYSQL_HOST = os.getenv("INSIGHTFLOW_MYSQL_HOST", "127.0.0.1")
MYSQL_PORT = int(os.getenv("INSIGHTFLOW_MYSQL_PORT", "3306"))
MYSQL_USER = os.getenv("INSIGHTFLOW_MYSQL_USER", "root")
MYSQL_PASSWORD = os.getenv("INSIGHTFLOW_MYSQL_PASSWORD", "")
MYSQL_DB = os.getenv("INSIGHTFLOW_MYSQL_DB", "laxmi_insightflow")
