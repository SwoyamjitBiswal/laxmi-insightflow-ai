"""Authentication, session tokens, and workspace isolation (SQLite or local MySQL)."""

from __future__ import annotations

from collections import defaultdict, deque
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import secrets
import threading
import time
from typing import Any, Iterator
import uuid

from fastapi import Depends, Header, HTTPException, Query, Request

from . import config
from .db import db_session

DEMO_USER_ID = "usr-demo"
DEMO_EMAIL = "demo@insightflow.ai"
DEMO_PASSWORD = "InsightFlow2026!"
SESSION_TTL_DAYS = 14


class AuthRateLimiter:
    """Thread-safe sliding-window rate limiter for auth endpoints."""

    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, key: str) -> None:
        now = time.monotonic()
        window = config.RATE_LIMIT_WINDOW_SECONDS
        limit = config.RATE_LIMIT_MAX_ATTEMPTS
        with self._lock:
            q = self._hits[key]
            while q and now - q[0] > window:
                q.popleft()
            if len(q) >= limit:
                raise HTTPException(
                    status_code=429,
                    detail="Too many authentication attempts. Please wait a minute and try again.",
                )
            q.append(now)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


auth_rate_limiter = AuthRateLimiter()


def _use_mysql(db_path: str | None = None) -> bool:
    return db_path is None and config.AUTH_BACKEND == "mysql"


@contextmanager
def _mysql_session() -> Iterator[Any]:
    import pymysql
    import pymysql.cursors

    conn = pymysql.connect(
        host=config.MYSQL_HOST,
        port=config.MYSQL_PORT,
        user=config.MYSQL_USER,
        password=config.MYSQL_PASSWORD,
        cursorclass=pymysql.cursors.DictCursor,
        autocommit=False,
    )
    try:
        with conn.cursor() as cur:
            cur.execute(f"CREATE DATABASE IF NOT EXISTS `{config.MYSQL_DB}` CHARACTER SET utf8mb4")
            cur.execute(f"USE `{config.MYSQL_DB}`")
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id VARCHAR(64) PRIMARY KEY,
                    full_name VARCHAR(120) NOT NULL,
                    email VARCHAR(180) NOT NULL UNIQUE,
                    company_name VARCHAR(150) NOT NULL,
                    business_type VARCHAR(80) NOT NULL DEFAULT 'Retail Shop',
                    password_hash VARCHAR(255) NOT NULL,
                    created_at VARCHAR(64) NOT NULL
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS sessions (
                    token VARCHAR(128) PRIMARY KEY,
                    user_id VARCHAR(64) NOT NULL,
                    expires_at VARCHAR(64) NOT NULL,
                    created_at VARCHAR(64) NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS user_settings (
                    user_id VARCHAR(64) PRIMARY KEY,
                    currency_symbol VARCHAR(8) NOT NULL DEFAULT '₹',
                    default_lead_time_days INT NOT NULL DEFAULT 7,
                    default_horizon_days INT NOT NULL DEFAULT 30,
                    preferred_llm_provider VARCHAR(32) NOT NULL DEFAULT 'auto',
                    updated_at VARCHAR(64) NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                )
                """
            )
        conn.commit()
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _sql_execute(conn: Any, sql: str, params: tuple = (), *, is_mysql: bool = False) -> Any:
    if is_mysql:
        cur = conn.cursor()
        cur.execute(sql.replace("?", "%s"), params)
        return cur
    return conn.execute(sql, params)


def hash_password(password: str, salt: str | None = None) -> str:
    """Hash password with PBKDF2-HMAC-SHA256 and a random 16-byte hex salt."""
    use_salt = salt or secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), use_salt.encode("utf-8"), 120_000)
    return f"{use_salt}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify a plaintext password against a stored salt$digest string."""
    try:
        salt, digest_hex = stored_hash.split("$", 1)
    except ValueError:
        return False
    candidate = hash_password(password, salt=salt)
    return hmac.compare_digest(candidate, f"{salt}${digest_hex}")


def _public_user_dict(row: Any, settings_row: Any = None) -> dict[str, Any]:
    return {
        "id": row["id"],
        "full_name": row["full_name"],
        "email": row["email"],
        "company_name": row["company_name"],
        "business_type": row["business_type"],
        "created_at": row["created_at"],
        "settings": {
            "currency_symbol": settings_row["currency_symbol"] if settings_row else "₹",
            "default_lead_time_days": int(settings_row["default_lead_time_days"]) if settings_row else 7,
            "default_horizon_days": int(settings_row["default_horizon_days"]) if settings_row else 30,
            "preferred_llm_provider": settings_row["preferred_llm_provider"] if settings_row else "auto",
        },
    }


@contextmanager
def _auth_conn(db_path: str | None = None) -> Iterator[tuple[Any, bool]]:
    if _use_mysql(db_path):
        with _mysql_session() as conn:
            yield conn, True
    else:
        with db_session(db_path) as conn:
            yield conn, False


def ensure_demo_user(db_path: str | None = None) -> None:
    """Create the optional demo account if it does not exist."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with _auth_conn(db_path) as (conn, is_mysql):
        existing = _sql_execute(conn, "SELECT id FROM users WHERE id = ?", (DEMO_USER_ID,), is_mysql=is_mysql).fetchone()
        if not existing:
            _sql_execute(
                conn,
                """
                INSERT INTO users (id, full_name, email, company_name, business_type, password_hash, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    DEMO_USER_ID,
                    "Alex Rivera",
                    DEMO_EMAIL,
                    "MetroMart Retail & Distribution",
                    "Retail Shop",
                    hash_password(DEMO_PASSWORD),
                    now_iso,
                ),
                is_mysql=is_mysql,
            )
            _sql_execute(
                conn,
                """
                INSERT INTO user_settings (
                    user_id, currency_symbol, default_lead_time_days, default_horizon_days,
                    preferred_llm_provider, updated_at
                ) VALUES (?, '₹', 7, 30, 'auto', ?)
                """,
                (DEMO_USER_ID, now_iso),
                is_mysql=is_mysql,
            )


def create_user(
    full_name: str,
    email: str,
    company_name: str,
    business_type: str,
    password: str,
    currency_symbol: str = "₹",
    db_path: str | None = None,
) -> dict[str, Any]:
    """Register a new SME workspace user and initialize default settings."""
    clean_email = email.strip().lower()
    if "@" not in clean_email or "." not in clean_email.split("@")[-1]:
        raise ValueError("Please enter a valid email address.")
    if len(password) < 6:
        raise ValueError("Password must be at least 6 characters long.")

    user_id = f"usr-{uuid.uuid4().hex[:10]}"
    now_iso = datetime.now(timezone.utc).isoformat()
    pw_hash = hash_password(password)

    with _auth_conn(db_path) as (conn, is_mysql):
        taken = _sql_execute(conn, "SELECT id FROM users WHERE email = ?", (clean_email,), is_mysql=is_mysql).fetchone()
        if taken:
            raise ValueError("An account with this email already exists. Please sign in instead.")

        _sql_execute(
            conn,
            """
            INSERT INTO users (id, full_name, email, company_name, business_type, password_hash, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                full_name.strip(),
                clean_email,
                company_name.strip(),
                business_type.strip() or "Retail Shop",
                pw_hash,
                now_iso,
            ),
            is_mysql=is_mysql,
        )
        _sql_execute(
            conn,
            """
            INSERT INTO user_settings (
                user_id, currency_symbol, default_lead_time_days, default_horizon_days,
                preferred_llm_provider, updated_at
            ) VALUES (?, ?, 7, 30, 'auto', ?)
            """,
            (user_id, currency_symbol or "₹", now_iso),
            is_mysql=is_mysql,
        )
        user_row = _sql_execute(conn, "SELECT * FROM users WHERE id = ?", (user_id,), is_mysql=is_mysql).fetchone()
        settings_row = _sql_execute(
            conn, "SELECT * FROM user_settings WHERE user_id = ?", (user_id,), is_mysql=is_mysql
        ).fetchone()

    return _public_user_dict(user_row, settings_row)


def authenticate_user(email: str, password: str, db_path: str | None = None) -> dict[str, Any]:
    """Authenticate an existing user by email and password."""
    clean_email = email.strip().lower()
    with _auth_conn(db_path) as (conn, is_mysql):
        user_row = _sql_execute(conn, "SELECT * FROM users WHERE email = ?", (clean_email,), is_mysql=is_mysql).fetchone()
        if not user_row or not verify_password(password, user_row["password_hash"]):
            raise ValueError("Invalid email or password.")
        settings_row = _sql_execute(
            conn, "SELECT * FROM user_settings WHERE user_id = ?", (user_row["id"],), is_mysql=is_mysql
        ).fetchone()
    return _public_user_dict(user_row, settings_row)


def update_user_settings_record(
    user_id: str,
    currency_symbol: str,
    default_lead_time_days: int,
    default_horizon_days: int,
    preferred_llm_provider: str,
    db_path: str | None = None,
) -> dict[str, Any]:
    """Persist user preferences in whichever auth backend (SQLite or MySQL) is active."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with _auth_conn(db_path) as (conn, is_mysql):
        if is_mysql:
            _sql_execute(
                conn,
                """
                INSERT INTO user_settings (
                    user_id, currency_symbol, default_lead_time_days,
                    default_horizon_days, preferred_llm_provider, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?)
                ON DUPLICATE KEY UPDATE
                    currency_symbol = VALUES(currency_symbol),
                    default_lead_time_days = VALUES(default_lead_time_days),
                    default_horizon_days = VALUES(default_horizon_days),
                    preferred_llm_provider = VALUES(preferred_llm_provider),
                    updated_at = VALUES(updated_at)
                """,
                (
                    user_id,
                    currency_symbol,
                    default_lead_time_days,
                    default_horizon_days,
                    preferred_llm_provider,
                    now_iso,
                ),
                is_mysql=True,
            )
        else:
            _sql_execute(
                conn,
                """
                INSERT INTO user_settings (
                    user_id, currency_symbol, default_lead_time_days,
                    default_horizon_days, preferred_llm_provider, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    currency_symbol = excluded.currency_symbol,
                    default_lead_time_days = excluded.default_lead_time_days,
                    default_horizon_days = excluded.default_horizon_days,
                    preferred_llm_provider = excluded.preferred_llm_provider,
                    updated_at = excluded.updated_at
                """,
                (
                    user_id,
                    currency_symbol,
                    default_lead_time_days,
                    default_horizon_days,
                    preferred_llm_provider,
                    now_iso,
                ),
                is_mysql=False,
            )
    return {
        "currency_symbol": currency_symbol,
        "default_lead_time_days": default_lead_time_days,
        "default_horizon_days": default_horizon_days,
        "preferred_llm_provider": preferred_llm_provider,
    }


def create_session(user_id: str, db_path: str | None = None) -> str:
    """Issue and store a new Bearer session token."""
    token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    expires = now + timedelta(days=SESSION_TTL_DAYS)
    with _auth_conn(db_path) as (conn, is_mysql):
        _sql_execute(
            conn,
            "INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
            (token, user_id, expires.isoformat(), now.isoformat()),
            is_mysql=is_mysql,
        )
    return token


def revoke_session(token: str, db_path: str | None = None) -> None:
    """Delete an active session token."""
    with _auth_conn(db_path) as (conn, is_mysql):
        _sql_execute(conn, "DELETE FROM sessions WHERE token = ?", (token,), is_mysql=is_mysql)


def get_user_by_token(token: str, db_path: str | None = None) -> dict[str, Any] | None:
    """Resolve a Bearer token to its user profile if valid and unexpired."""
    if not token:
        return None
    with _auth_conn(db_path) as (conn, is_mysql):
        sess = _sql_execute(conn, "SELECT * FROM sessions WHERE token = ?", (token,), is_mysql=is_mysql).fetchone()
        if not sess:
            return None
        if datetime.fromisoformat(sess["expires_at"]) < datetime.now(timezone.utc):
            _sql_execute(conn, "DELETE FROM sessions WHERE token = ?", (token,), is_mysql=is_mysql)
            return None
        user_row = _sql_execute(conn, "SELECT * FROM users WHERE id = ?", (sess["user_id"],), is_mysql=is_mysql).fetchone()
        if not user_row:
            return None
        settings_row = _sql_execute(
            conn, "SELECT * FROM user_settings WHERE user_id = ?", (user_row["id"],), is_mysql=is_mysql
        ).fetchone()
    return _public_user_dict(user_row, settings_row)


def extract_raw_token(
    request: Request | None = None,
    authorization: str | None = None,
    token: str | None = None,
) -> str:
    """Extract session token from Bearer header, HttpOnly cookie, or query parameter."""
    if authorization and authorization.lower().startswith("bearer "):
        return authorization.split(" ", 1)[1].strip()
    if request is not None:
        cookie_tok = request.cookies.get(config.COOKIE_NAME)
        if cookie_tok:
            return cookie_tok.strip()
    if token:
        return token.strip()
    return ""


def get_current_user(
    request: Request,
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
) -> dict[str, Any]:
    """FastAPI dependency extracting the authenticated user from Bearer header, cookie, or ?token=."""
    raw_token = extract_raw_token(request=request, authorization=authorization, token=token)
    user = get_user_by_token(raw_token)
    if not user:
        raise HTTPException(status_code=401, detail="Authentication required. Please sign in.")
    return user


def assert_dataset_access(dataset_id: str, user_id: str, db_path: str | None = None) -> None:
    """Verify the dataset exists and belongs to the authenticated user."""
    with db_session(db_path) as conn:
        row = conn.execute("SELECT owner_user_id FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Dataset not found.")
    if row["owner_user_id"] != user_id:
        raise HTTPException(status_code=403, detail="You do not have access to this dataset.")
