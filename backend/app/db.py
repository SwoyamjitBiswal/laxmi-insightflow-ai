"""SQLite analytical warehouse, auth tables, and safe SQL query runner for InsightFlow AI."""

from contextlib import contextmanager
import re
import sqlite3
import time
from typing import Any, Iterator

from . import config

DB_PATH = config.DB_PATH

SCHEMA_SQL = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    company_name TEXT NOT NULL,
    business_type TEXT NOT NULL DEFAULT 'Retail Shop',
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_settings (
    user_id TEXT PRIMARY KEY,
    currency_symbol TEXT NOT NULL DEFAULT '$',
    default_lead_time_days INTEGER NOT NULL DEFAULT 7,
    default_horizon_days INTEGER NOT NULL DEFAULT 30,
    preferred_llm_provider TEXT NOT NULL DEFAULT 'auto',
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS datasets (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL DEFAULT 'usr-demo',
    name TEXT NOT NULL,
    source_type TEXT NOT NULL,
    row_count INTEGER NOT NULL DEFAULT 0,
    sku_count INTEGER NOT NULL DEFAULT 0,
    date_start TEXT,
    date_end TEXT,
    completeness_score REAL DEFAULT 100.0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dim_products (
    dataset_id TEXT NOT NULL,
    sku TEXT NOT NULL,
    product_name TEXT NOT NULL,
    category TEXT NOT NULL,
    unit_price REAL NOT NULL,
    unit_cost REAL NOT NULL,
    current_stock INTEGER NOT NULL DEFAULT 0,
    abc_class TEXT NOT NULL DEFAULT 'B',
    xyz_class TEXT NOT NULL DEFAULT 'Y',
    avg_daily_demand REAL NOT NULL DEFAULT 0.0,
    days_of_inventory REAL NOT NULL DEFAULT 0.0,
    reorder_point INTEGER NOT NULL DEFAULT 0,
    safety_stock INTEGER NOT NULL DEFAULT 0,
    recommended_order_qty INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (dataset_id, sku),
    FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS fact_sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dataset_id TEXT NOT NULL,
    sale_date TEXT NOT NULL,
    sku TEXT NOT NULL,
    product_name TEXT NOT NULL,
    category TEXT NOT NULL,
    region TEXT NOT NULL DEFAULT 'Main Store',
    channel TEXT NOT NULL DEFAULT 'Direct',
    units_sold REAL NOT NULL,
    unit_price REAL NOT NULL,
    unit_cost REAL NOT NULL,
    revenue REAL NOT NULL,
    cogs REAL NOT NULL,
    gross_profit REAL NOT NULL,
    gross_margin_pct REAL NOT NULL,
    stock_on_hand INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_fact_sales_ds_date ON fact_sales(dataset_id, sale_date);
CREATE INDEX IF NOT EXISTS idx_fact_sales_ds_sku ON fact_sales(dataset_id, sku);

CREATE TABLE IF NOT EXISTS fact_forecasts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dataset_id TEXT NOT NULL,
    sku TEXT NOT NULL,
    product_name TEXT NOT NULL,
    category TEXT NOT NULL,
    forecast_date TEXT NOT NULL,
    predicted_units REAL NOT NULL,
    lower_bound REAL NOT NULL,
    upper_bound REAL NOT NULL,
    predicted_revenue REAL NOT NULL,
    model_name TEXT NOT NULL,
    mape REAL NOT NULL DEFAULT 0.0,
    wmape REAL NOT NULL DEFAULT 0.0,
    rmse REAL NOT NULL DEFAULT 0.0,
    mae REAL NOT NULL DEFAULT 0.0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_fact_forecasts_ds_sku ON fact_forecasts(dataset_id, sku, forecast_date);

CREATE TABLE IF NOT EXISTS fact_anomalies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dataset_id TEXT NOT NULL,
    detected_at TEXT NOT NULL,
    event_date TEXT NOT NULL,
    sku TEXT NOT NULL,
    product_name TEXT NOT NULL,
    category TEXT NOT NULL,
    anomaly_type TEXT NOT NULL,
    severity TEXT NOT NULL,
    metric_name TEXT NOT NULL,
    observed_value REAL NOT NULL,
    expected_value REAL NOT NULL,
    deviation_pct REAL NOT NULL,
    z_score REAL NOT NULL,
    impact_usd REAL NOT NULL,
    summary TEXT NOT NULL,
    recommended_action TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    resolution_note TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_fact_anomalies_ds ON fact_anomalies(dataset_id, severity, event_date);

CREATE TABLE IF NOT EXISTS management_reports (
    id TEXT PRIMARY KEY,
    dataset_id TEXT NOT NULL,
    title TEXT NOT NULL,
    period_label TEXT NOT NULL,
    provider_used TEXT NOT NULL,
    markdown_content TEXT NOT NULL,
    highlights_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pipeline_runs (
    id TEXT PRIMARY KEY,
    dataset_id TEXT NOT NULL,
    stage TEXT NOT NULL,
    status TEXT NOT NULL,
    rows_processed INTEGER NOT NULL,
    rows_cleaned INTEGER NOT NULL,
    nulls_imputed INTEGER NOT NULL,
    duplicates_removed INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL,
    details TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS employees (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL,
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'Staff',
    address TEXT NOT NULL DEFAULT '',
    joining_date TEXT NOT NULL,
    monthly_salary REAL NOT NULL DEFAULT 0.0,
    emergency_contact TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Active',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_employees_owner ON employees(owner_user_id);

CREATE TABLE IF NOT EXISTS employee_attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_user_id TEXT NOT NULL,
    employee_id TEXT NOT NULL,
    att_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'present',
    note TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    UNIQUE (employee_id, att_date),
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_emp_att_owner_date ON employee_attendance(owner_user_id, att_date);

CREATE TABLE IF NOT EXISTS employee_advances (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_user_id TEXT NOT NULL,
    employee_id TEXT NOT NULL,
    advance_date TEXT NOT NULL,
    amount REAL NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_emp_adv_owner ON employee_advances(owner_user_id, advance_date);

CREATE TABLE IF NOT EXISTS employee_salary_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_user_id TEXT NOT NULL,
    employee_id TEXT NOT NULL,
    pay_month TEXT NOT NULL,
    pay_date TEXT NOT NULL,
    amount REAL NOT NULL,
    payment_mode TEXT NOT NULL DEFAULT 'Cash',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_emp_pay_owner_month ON employee_salary_payments(owner_user_id, pay_month);
"""

FORBIDDEN_SQL_PATTERN = re.compile(
    r"\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|ATTACH|DETACH|PRAGMA|VACUUM|REINDEX|LOAD_EXTENSION)\b",
    re.IGNORECASE,
)

SQL_COMMENT_PATTERN = re.compile(r"(--|/\*|\*/)")

BLOCKED_AUTH_TABLES = re.compile(
    r"\b(users|sessions|user_settings|sqlite_master|sqlite_schema|sqlite_temp_master|sqlite_temp_schema|sqlite_\w+|temp\.)\b",
    re.IGNORECASE,
)

ALLOWED_ANALYTICAL_TABLES = ("dim_products", "fact_sales", "fact_forecasts", "fact_anomalies", "pipeline_runs")


def get_connection(db_path: str | None = None) -> sqlite3.Connection:
    """Create a SQLite connection configured with Row factory."""
    resolved = config.DB_PATH if DB_PATH == config.DB_PATH else DB_PATH
    target = db_path or str(resolved)
    conn = sqlite3.connect(target, check_same_thread=False, timeout=5.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


@contextmanager
def db_session(db_path: str | None = None, sync_remote: bool = True) -> Iterator[sqlite3.Connection]:
    """Context manager yielding a committed/rolled-back SQLite connection."""
    conn = get_connection(db_path)
    before_changes = conn.total_changes
    try:
        yield conn
        conn.commit()
        if sync_remote and config.STORAGE_BACKEND == "firebase" and conn.total_changes > before_changes:
            from .services.firebase_store import sync_from_sqlite

            sync_from_sqlite(conn)
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _ensure_column(conn: sqlite3.Connection, table: str, column: str, definition: str) -> None:
    cols = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if column not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


def init_db(db_path: str | None = None) -> None:
    """Initialize all analytical & auth tables, migrate columns, and hydrate Firebase if enabled."""
    with db_session(db_path, sync_remote=False) as conn:
        conn.executescript(SCHEMA_SQL)
        _ensure_column(conn, "datasets", "owner_user_id", "TEXT NOT NULL DEFAULT 'usr-demo'")
        _ensure_column(conn, "fact_forecasts", "wmape", "REAL NOT NULL DEFAULT 0.0")
        _ensure_column(conn, "fact_anomalies", "status", "TEXT NOT NULL DEFAULT 'open'")
        _ensure_column(conn, "fact_anomalies", "resolution_note", "TEXT NOT NULL DEFAULT ''")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_datasets_owner ON datasets(owner_user_id)")
        if config.STORAGE_BACKEND == "firebase":
            from .services.firebase_store import restore_to_sqlite

            restore_to_sqlite(conn)


def execute_readonly_sql(
    query: str,
    dataset_id: str | None = None,
    owner_user_id: str | None = None,
    limit: int = 250,
    db_path: str | None = None,
) -> dict[str, Any]:
    """Execute a validated read-only SELECT/WITH SQL query isolated to the user's datasets."""
    raw = query.strip()
    if not raw:
        raise ValueError("SQL query cannot be empty.")

    if SQL_COMMENT_PATTERN.search(raw):
        raise ValueError("SQL comments (-- or /* */) are not permitted in the SQL Explorer.")

    cleaned = raw.rstrip(";").strip()
    if ";" in cleaned:
        raise ValueError("Only a single SQL statement is permitted.")

    if not re.match(r"^(SELECT|WITH)\b", cleaned, re.IGNORECASE):
        raise ValueError("Only SELECT or WITH queries are allowed in the SQL Explorer.")

    if FORBIDDEN_SQL_PATTERN.search(cleaned):
        raise ValueError("Write or DDL/PRAGMA SQL keywords are not permitted in the SQL Explorer.")

    if BLOCKED_AUTH_TABLES.search(cleaned) or "main." in cleaned.lower():
        raise ValueError("System tables or explicit schema prefixes cannot be queried from the SQL Explorer.")

    safe_limit = max(1, min(int(limit), config.SQL_MAX_ROWS))
    wrapped = f"SELECT * FROM ({cleaned}) AS _q LIMIT {safe_limit}"
    params: dict[str, Any] = {}
    if ":dataset_id" in cleaned and dataset_id:
        params["dataset_id"] = dataset_id

    with db_session(db_path) as conn:
        if owner_user_id:
            owned_rows = conn.execute(
                "SELECT id FROM main.datasets WHERE owner_user_id = ?",
                (owner_user_id,),
            ).fetchall()
            conn.execute("CREATE TEMP TABLE IF NOT EXISTS _owned_ds (id TEXT PRIMARY KEY)")
            conn.execute("DELETE FROM temp._owned_ds")
            conn.executemany(
                "INSERT INTO temp._owned_ds (id) VALUES (?)",
                [(r["id"],) for r in owned_rows],
            )
            for tbl in ALLOWED_ANALYTICAL_TABLES:
                conn.execute(
                    f"""
                    CREATE TEMP VIEW {tbl} AS
                    SELECT * FROM main.{tbl}
                    WHERE dataset_id IN (SELECT id FROM temp._owned_ds)
                    """
                )
            conn.execute(
                """
                CREATE TEMP VIEW datasets AS
                SELECT * FROM main.datasets
                WHERE id IN (SELECT id FROM temp._owned_ds)
                """
            )

        deadline = time.monotonic() + config.SQL_TIMEOUT_SECONDS
        conn.set_progress_handler(lambda: 1 if time.monotonic() > deadline else 0, 5000)
        try:
            cursor = conn.execute(wrapped, params)
            columns = [desc[0] for desc in cursor.description] if cursor.description else []
            rows = [dict(row) for row in cursor.fetchall()]
        except sqlite3.OperationalError as exc:
            if "interrupted" in str(exc).lower():
                raise ValueError(
                    f"SQL query exceeded the {config.SQL_TIMEOUT_SECONDS}s execution timeout."
                ) from exc
            raise
        finally:
            conn.set_progress_handler(None, 0)

    return {
        "columns": columns,
        "rows": rows,
        "row_count": len(rows),
        "truncated": len(rows) >= safe_limit,
    }
