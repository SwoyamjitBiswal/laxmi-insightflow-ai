"""FastAPI entrypoint for InsightFlow AI – Predictive Business Intelligence Engine."""

from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import datetime, timezone
import io
import json
import logging
import time
from typing import Any
import uuid

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
import pandas as pd
from pydantic import BaseModel, Field

from . import config
from .auth import (
    DEMO_USER_ID,
    assert_dataset_access,
    auth_rate_limiter,
    authenticate_user,
    create_session,
    create_user,
    ensure_demo_user,
    extract_raw_token,
    get_current_user,
    revoke_session,
    update_user_settings_record,
)
from .db import db_session, execute_readonly_sql, init_db
from .security import safe_dataframe_to_csv, validate_upload_bytes
from .services.anomaly_detection import run_anomaly_detection
from .services.employees import (
    create_employee,
    delete_employee,
    list_employees_and_payroll,
    mark_all_present,
    record_advance,
    record_salary_payment,
    remove_advance,
    remove_salary_payment,
    set_attendance,
    update_employee,
)
from .services.etl_pipeline import (
    inspect_data_quality,
    parse_uploaded_file,
    run_etl_pipeline,
    suggest_column_mapping,
)
from .services.forecasting import run_demand_forecasting
from .services.llm_insights import ask_copilot, build_warehouse_context, generate_management_report
from .services.powerbi_export import (
    DAX_MEASURES,
    build_powerbi_zip_bundle,
    generate_power_query_m,
    get_powerbi_feed_rows,
)
from .services.sales_crud import (
    create_sales_entry,
    delete_sales_entry,
    list_sales_entries,
    update_sales_entry,
)
from .services.sample_data import SAMPLE_CATALOGS, generate_sample_dataframe


def seed_starter_dataset_for_user(
    user_id: str,
    preset: str = "metromart_retail",
    dataset_id: str | None = None,
    db_path: str | None = None,
) -> str:
    """Seed a realistic starter dataset + forecasts + anomalies for a workspace user."""
    name, df = generate_sample_dataframe(preset)
    ds_id = dataset_id or f"ds-{uuid.uuid4().hex[:8]}"
    res = run_etl_pipeline(
        df,
        dataset_name=name,
        source_type=f"sample_{preset}",
        dataset_id=ds_id,
        owner_user_id=user_id,
        db_path=db_path,
    )
    run_demand_forecasting(res["dataset_id"], horizon_days=30, db_path=db_path)
    run_anomaly_detection(res["dataset_id"], db_path=db_path)
    return res["dataset_id"]


def seed_default_dataset_if_empty(db_path: str | None = None) -> None:
    """Ensure demo user exists and has a starter dataset on first boot."""
    ensure_demo_user(db_path=db_path)
    with db_session(db_path) as conn:
        count = conn.execute(
            "SELECT COUNT(*) AS c FROM datasets WHERE owner_user_id = ?",
            (DEMO_USER_ID,),
        ).fetchone()["c"]
    if count == 0:
        seed_starter_dataset_for_user(
            DEMO_USER_ID,
            preset="metromart_retail",
            dataset_id="ds-metromart",
            db_path=db_path,
        )


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db(str(config.DB_PATH))
    seed_default_dataset_if_empty(str(config.DB_PATH))
    yield


app = FastAPI(
    title="Laxmi InsightFlow AI – Predictive Business Intelligence Engine",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


request_logger = logging.getLogger("insightflow.http")
if not request_logger.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("%(message)s"))
    request_logger.addHandler(_handler)
    request_logger.setLevel(logging.INFO)


@app.middleware("http")
async def security_and_logging_middleware(request: Request, call_next):
    req_id = request.headers.get("X-Request-ID") or uuid.uuid4().hex[:12]
    started = time.perf_counter()
    response = await call_next(request)
    duration_ms = round((time.perf_counter() - started) * 1000.0, 2)

    response.headers.setdefault("X-Request-ID", req_id)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")

    request_logger.info(
        json.dumps(
            {
                "ts": datetime.now(timezone.utc).isoformat(),
                "request_id": req_id,
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "duration_ms": duration_ms,
            }
        )
    )
    return response


# -------------------- Request Schemas --------------------
class SignupRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=100)
    email: str = Field(min_length=5, max_length=150)
    company_name: str = Field(min_length=2, max_length=120)
    business_type: str = Field(default="Retail Shop")
    password: str = Field(min_length=6, max_length=128)
    currency_symbol: str = Field(default="₹", max_length=4)
    seed_sample: bool = Field(default=False)


class SalesEntryCreateRequest(BaseModel):
    dataset_id: str | None = None
    sale_date: str
    sku: str | None = None
    product_name: str = Field(min_length=1, max_length=160)
    category: str = Field(default="General", max_length=80)
    region: str = Field(default="Main Shop", max_length=80)
    channel: str = Field(default="Counter / Direct", max_length=80)
    units_sold: float = Field(ge=0)
    unit_price: float = Field(ge=0)
    unit_cost: float | None = Field(default=None, ge=0)
    stock_on_hand: int = Field(default=0, ge=0)


class SalesEntryUpdateRequest(BaseModel):
    sale_date: str | None = None
    sku: str | None = None
    product_name: str | None = None
    category: str | None = None
    region: str | None = None
    channel: str | None = None
    units_sold: float | None = Field(default=None, ge=0)
    unit_price: float | None = Field(default=None, ge=0)
    unit_cost: float | None = Field(default=None, ge=0)
    stock_on_hand: int | None = Field(default=None, ge=0)


class LoginRequest(BaseModel):
    email: str
    password: str


class SettingsUpdateRequest(BaseModel):
    currency_symbol: str = Field(default="$", max_length=4)
    default_lead_time_days: int = Field(default=7, ge=1, le=60)
    default_horizon_days: int = Field(default=30, ge=7, le=90)
    preferred_llm_provider: str = Field(default="auto")


class SampleLoadRequest(BaseModel):
    preset: str = Field(default="metromart_retail")
    horizon_days: int = Field(default=30, ge=7, le=90)


class ForecastRunRequest(BaseModel):
    horizon_days: int = Field(default=30, ge=7, le=90)
    lead_time_days: int = Field(default=7, ge=1, le=60)


class AnomalyRunRequest(BaseModel):
    z_threshold: float = Field(default=2.2, ge=1.5, le=4.5)


class AnomalyStatusUpdateRequest(BaseModel):
    status: str = Field(pattern="^(open|acknowledged|resolved)$")
    resolution_note: str = Field(default="", max_length=500)


class EmployeeCreateRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    phone: str = Field(min_length=5, max_length=32)
    role: str = Field(default="Staff", max_length=60)
    address: str = Field(default="", max_length=300)
    joining_date: str | None = None
    monthly_salary: float = Field(ge=0)
    emergency_contact: str = Field(default="", max_length=120)
    notes: str = Field(default="", max_length=300)
    status: str = Field(default="Active", pattern="^(Active|Inactive)$")


class EmployeeUpdateRequest(BaseModel):
    full_name: str | None = None
    phone: str | None = None
    role: str | None = None
    address: str | None = None
    joining_date: str | None = None
    monthly_salary: float | None = Field(default=None, ge=0)
    emergency_contact: str | None = None
    notes: str | None = None
    status: str | None = Field(default=None, pattern="^(Active|Inactive)$")


class AttendanceMarkRequest(BaseModel):
    att_date: str
    status: str = Field(pattern="^(present|half_day|absent|paid_leave)$")
    note: str = Field(default="", max_length=200)


class BulkAttendanceRequest(BaseModel):
    att_date: str


class AdvanceCreateRequest(BaseModel):
    advance_date: str
    amount: float = Field(gt=0)
    reason: str = Field(default="", max_length=250)


class SalaryPaymentCreateRequest(BaseModel):
    pay_month: str
    pay_date: str
    amount: float = Field(gt=0)
    payment_mode: str = Field(default="Cash", max_length=40)
    note: str = Field(default="", max_length=250)


class ReportGenerateRequest(BaseModel):
    focus: str = Field(default="executive")
    provider: str = Field(default="auto")
    api_key: str | None = None


class CopilotAskRequest(BaseModel):
    dataset_id: str
    question: str = Field(min_length=2)
    provider: str = Field(default="auto")
    api_key: str | None = None


class SqlQueryRequest(BaseModel):
    query: str
    dataset_id: str | None = None
    limit: int = Field(default=250, ge=1, le=1000)


# -------------------- Health & Auth --------------------
def _build_health_payload() -> tuple[int, dict[str, Any]]:
    checks = {"database": "error", "schema": "error", "upload_dir": "error"}
    ds_count = 0
    user_count = 0
    try:
        with db_session() as conn:
            conn.execute("SELECT 1").fetchone()
            checks["database"] = "ok"
            tables = {
                r["name"]
                for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
            }
            required = {"users", "sessions", "datasets", "dim_products", "fact_sales", "fact_forecasts", "fact_anomalies"}
            if required.issubset(tables):
                checks["schema"] = "ok"
            ds_count = conn.execute("SELECT COUNT(*) AS c FROM datasets").fetchone()["c"]
            user_count = conn.execute("SELECT COUNT(*) AS c FROM users").fetchone()["c"]
    except Exception:
        pass

    try:
        config.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
        probe = config.UPLOAD_DIR / f".health_{uuid.uuid4().hex[:6]}"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink(missing_ok=True)
        checks["upload_dir"] = "ok"
    except Exception:
        pass

    healthy = all(v == "ok" for v in checks.values())
    status_code = 200 if healthy else 503
    return status_code, {
        "status": "ok" if healthy else "degraded",
        "service": "Laxmi InsightFlow AI",
        "version": "2.0.0",
        "storage_backend": config.STORAGE_BACKEND,
        "auth_backend": config.AUTH_BACKEND,
        "checks": checks,
        "datasets": ds_count,
        "users": user_count,
    }


@app.get("/health")
def root_health_check() -> Response:
    code, payload = _build_health_payload()
    return Response(content=json.dumps(payload), media_type="application/json", status_code=code)


@app.get("/api/health")
def health_check() -> Response:
    code, payload = _build_health_payload()
    return Response(content=json.dumps(payload), media_type="application/json", status_code=code)


def _set_auth_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key=config.COOKIE_NAME,
        value=token,
        httponly=True,
        samesite="lax",
        secure=config.COOKIE_SECURE,
        max_age=14 * 24 * 3600,
        path="/",
    )


@app.post("/api/auth/signup")
def signup(req: SignupRequest, request: Request, response: Response) -> dict[str, Any]:
    client_ip = request.client.host if request.client else "unknown"
    auth_rate_limiter.check(f"signup:{client_ip}")
    try:
        user = create_user(
            full_name=req.full_name,
            email=req.email,
            company_name=req.company_name,
            business_type=req.business_type,
            password=req.password,
            currency_symbol=req.currency_symbol,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if req.seed_sample:
        preset = "apex_wholesale" if "distributor" in req.business_type.lower() or "wholesale" in req.business_type.lower() else "metromart_retail"
        seed_starter_dataset_for_user(user["id"], preset=preset)

    token = create_session(user["id"])
    _set_auth_cookie(response, token)
    return {"token": token, "user": user}


@app.post("/api/auth/login")
def login(req: LoginRequest, request: Request, response: Response) -> dict[str, Any]:
    client_ip = request.client.host if request.client else "unknown"
    auth_rate_limiter.check(f"login:{client_ip}")
    try:
        user = authenticate_user(req.email, req.password)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    token = create_session(user["id"])
    _set_auth_cookie(response, token)
    return {"token": token, "user": user}


@app.post("/api/auth/logout")
def logout(
    request: Request,
    response: Response,
    authorization: str | None = Header(default=None),
) -> dict[str, str]:
    token = extract_raw_token(request=request, authorization=authorization)
    if token:
        revoke_session(token)
    response.delete_cookie(key=config.COOKIE_NAME, path="/")
    return {"status": "logged_out"}


@app.get("/api/auth/me")
def get_me(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {"user": user}


@app.get("/api/settings")
def get_settings(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {"settings": user["settings"]}


@app.put("/api/settings")
def update_settings(req: SettingsUpdateRequest, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    saved = update_user_settings_record(
        user_id=user["id"],
        currency_symbol=req.currency_symbol,
        default_lead_time_days=req.default_lead_time_days,
        default_horizon_days=req.default_horizon_days,
        preferred_llm_provider=req.preferred_llm_provider,
    )
    return {"settings": saved}


# -------------------- Direct Sales CRUD & Analysis --------------------
@app.get("/api/sales/{dataset_id}")
def get_sales_entries(
    dataset_id: str,
    search: str = Query(default=""),
    limit: int = Query(default=120, ge=1, le=500),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    assert_dataset_access(dataset_id, user["id"])
    return list_sales_entries(dataset_id, search=search, limit=limit)


@app.post("/api/sales/entry")
def add_manual_sale(
    req: SalesEntryCreateRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    if req.dataset_id:
        assert_dataset_access(req.dataset_id, user["id"])
    return create_sales_entry(
        user["id"],
        req.model_dump(),
        lead_time_days=user["settings"]["default_lead_time_days"],
    )


@app.put("/api/sales/{dataset_id}/{sale_id}")
def edit_manual_sale(
    dataset_id: str,
    sale_id: int,
    req: SalesEntryUpdateRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    assert_dataset_access(dataset_id, user["id"])
    try:
        return update_sales_entry(
            dataset_id,
            sale_id,
            req.model_dump(exclude_none=True),
            lead_time_days=user["settings"]["default_lead_time_days"],
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.delete("/api/sales/{dataset_id}/{sale_id}")
def remove_manual_sale(
    dataset_id: str,
    sale_id: int,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    assert_dataset_access(dataset_id, user["id"])
    try:
        return delete_sales_entry(
            dataset_id,
            sale_id,
            lead_time_days=user["settings"]["default_lead_time_days"],
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/datasets/{dataset_id}/analyze")
def analyze_dataset_now(
    dataset_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    assert_dataset_access(dataset_id, user["id"])
    horizon = user["settings"]["default_horizon_days"]
    lead = user["settings"]["default_lead_time_days"]
    fc_res = run_demand_forecasting(dataset_id, horizon_days=horizon, lead_time_days=lead)
    anom_res = run_anomaly_detection(
        dataset_id,
        currency_symbol=user["settings"]["currency_symbol"],
    )
    return {
        "dataset_id": dataset_id,
        "forecast_summary": {
            "skus_forecasted": fc_res["skus_forecasted"],
            "avg_wmape": fc_res["avg_wmape"],
            "total_forecast_revenue": fc_res["total_forecast_revenue"],
        },
        "anomaly_summary": {
            "total": anom_res["total"],
            "critical": anom_res["critical"],
            "high": anom_res["high"],
        },
    }


# -------------------- Datasets & ETL --------------------
@app.get("/api/datasets/template-csv")
def download_csv_template() -> Response:
    sample_df = pd.DataFrame(
        [
            {
                "date": "2026-01-01",
                "sku": "SKU-101",
                "product_name": "Artisan Coffee Beans 1kg",
                "category": "Beverages",
                "region": "Main Store",
                "channel": "In-Store POS",
                "units_sold": 35,
                "unit_price": 24.50,
                "unit_cost": 14.20,
                "stock_on_hand": 180,
            },
            {
                "date": "2026-01-02",
                "sku": "SKU-101",
                "product_name": "Artisan Coffee Beans 1kg",
                "category": "Beverages",
                "region": "Online Store",
                "channel": "E-Commerce",
                "units_sold": 42,
                "unit_price": 24.50,
                "unit_cost": 14.20,
                "stock_on_hand": 138,
            },
        ]
    )
    return Response(
        content=sample_df.to_csv(index=False),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="insightflow_sales_template.csv"'},
    )


@app.get("/api/datasets")
def list_datasets(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    with db_session() as conn:
        rows = conn.execute(
            "SELECT * FROM datasets WHERE owner_user_id = ? ORDER BY created_at DESC",
            (user["id"],),
        ).fetchall()
    return {
        "datasets": [dict(r) for r in rows],
        "sample_presets": [
            {"key": k, "name": v["name"], "days": v["days"], "skus": len(v["skus"])}
            for k, v in SAMPLE_CATALOGS.items()
        ],
    }


@app.post("/api/datasets/load-sample")
def load_sample_dataset(
    req: SampleLoadRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    try:
        name, df = generate_sample_dataframe(req.preset)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    ds_id = f"ds-{req.preset.replace('_', '-')}-{user['id'][-6:]}"
    etl_res = run_etl_pipeline(
        df,
        dataset_name=name,
        source_type=f"sample_{req.preset}",
        dataset_id=ds_id,
        owner_user_id=user["id"],
        lead_time_days=user["settings"]["default_lead_time_days"],
    )
    fc_res = run_demand_forecasting(
        ds_id,
        horizon_days=req.horizon_days,
        lead_time_days=user["settings"]["default_lead_time_days"],
    )
    anom_res = run_anomaly_detection(ds_id, currency_symbol=user["settings"]["currency_symbol"])
    return {
        "etl": etl_res,
        "forecast_summary": {
            "skus_forecasted": fc_res["skus_forecasted"],
            "avg_mape": fc_res["avg_mape"],
            "total_forecast_revenue": fc_res["total_forecast_revenue"],
        },
        "anomaly_summary": {
            "total": anom_res["total"],
            "critical": anom_res["critical"],
            "high": anom_res["high"],
        },
    }


@app.post("/api/datasets/inspect")
async def inspect_uploaded_dataset(
    file: UploadFile = File(...),
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    content = await file.read()
    try:
        safe_name = validate_upload_bytes(file.filename, file.content_type, content)
        df = parse_uploaded_file(safe_name, content)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    columns = [str(c) for c in df.columns]
    suggested = suggest_column_mapping(columns)
    data_quality = inspect_data_quality(df, suggested)
    preview = df.head(5).fillna("").astype(str).to_dict(orient="records")
    return {
        "filename": safe_name,
        "row_count": len(df),
        "columns": columns,
        "suggested_mapping": suggested,
        "data_quality": data_quality,
        "preview": preview,
    }


@app.post("/api/datasets/upload")
async def upload_and_process_dataset(
    file: UploadFile = File(...),
    dataset_name: str = Form(default=""),
    column_mapping_json: str = Form(default=""),
    horizon_days: int = Form(default=30),
    lead_time_days: int = Form(default=7),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    content = await file.read()
    try:
        safe_name = validate_upload_bytes(file.filename, file.content_type, content)
        df = parse_uploaded_file(safe_name, content)
        mapping = json.loads(column_mapping_json) if column_mapping_json.strip() else None
        final_name = dataset_name.strip() or safe_name
        etl_res = run_etl_pipeline(
            df,
            dataset_name=final_name,
            source_type="file_upload",
            column_mapping=mapping,
            owner_user_id=user["id"],
            lead_time_days=lead_time_days,
        )
        fc_res = run_demand_forecasting(
            etl_res["dataset_id"],
            horizon_days=horizon_days,
            lead_time_days=lead_time_days,
        )
        anom_res = run_anomaly_detection(
            etl_res["dataset_id"],
            currency_symbol=user["settings"]["currency_symbol"],
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return {
        "etl": etl_res,
        "forecast_summary": {
            "skus_forecasted": fc_res["skus_forecasted"],
            "avg_mape": fc_res["avg_mape"],
            "total_forecast_revenue": fc_res["total_forecast_revenue"],
        },
        "anomaly_summary": {
            "total": anom_res["total"],
            "critical": anom_res["critical"],
            "high": anom_res["high"],
        },
    }


@app.delete("/api/datasets/{dataset_id}")
def delete_dataset(
    dataset_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, str]:
    assert_dataset_access(dataset_id, user["id"])
    with db_session() as conn:
        conn.execute("DELETE FROM datasets WHERE id = ? AND owner_user_id = ?", (dataset_id, user["id"]))
    return {"status": "deleted", "dataset_id": dataset_id}


# -------------------- Dashboard & Forecasts --------------------
@app.get("/api/dashboard/{dataset_id}")
def get_dashboard(
    dataset_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    assert_dataset_access(dataset_id, user["id"])
    ctx = build_warehouse_context(dataset_id, currency_symbol=user["settings"]["currency_symbol"])

    with db_session() as conn:
        hist_daily = conn.execute(
            """
            SELECT sale_date AS date,
                   ROUND(SUM(revenue), 2) AS actual_revenue,
                   ROUND(SUM(units_sold), 1) AS actual_units,
                   ROUND(SUM(gross_profit), 2) AS gross_profit
            FROM fact_sales
            WHERE dataset_id = ?
            GROUP BY sale_date
            ORDER BY sale_date ASC
            """,
            (dataset_id,),
        ).fetchall()

        fc_daily = conn.execute(
            """
            SELECT forecast_date AS date,
                   ROUND(SUM(predicted_revenue), 2) AS forecast_revenue,
                   ROUND(SUM(predicted_units), 1) AS forecast_units,
                   ROUND(SUM(lower_bound), 1) AS lower_units,
                   ROUND(SUM(upper_bound), 1) AS upper_units
            FROM fact_forecasts
            WHERE dataset_id = ?
            GROUP BY forecast_date
            ORDER BY forecast_date ASC
            """,
            (dataset_id,),
        ).fetchall()

        regions = conn.execute(
            """
            SELECT region,
                   ROUND(SUM(revenue), 2) AS revenue,
                   ROUND(SUM(units_sold), 1) AS units
            FROM fact_sales
            WHERE dataset_id = ?
            GROUP BY region
            ORDER BY revenue DESC
            """,
            (dataset_id,),
        ).fetchall()

        abc_mix = conn.execute(
            """
            SELECT abc_class, COUNT(*) AS sku_count,
                   ROUND(SUM(current_stock * unit_cost), 2) AS inventory_value
            FROM dim_products
            WHERE dataset_id = ?
            GROUP BY abc_class
            ORDER BY abc_class ASC
            """,
            (dataset_id,),
        ).fetchall()

        runs = conn.execute(
            """
            SELECT * FROM pipeline_runs
            WHERE dataset_id = ?
            ORDER BY created_at DESC
            LIMIT 10
            """,
            (dataset_id,),
        ).fetchall()

        sku_pnl_rows = conn.execute(
            """
            SELECT
                sku,
                MAX(product_name) AS product_name,
                MAX(category) AS category,
                ROUND(SUM(units_sold), 1) AS units_sold,
                ROUND(SUM(revenue), 2) AS revenue,
                ROUND(SUM(cogs), 2) AS cogs,
                ROUND(SUM(gross_profit), 2) AS profit_loss,
                ROUND(CASE WHEN SUM(revenue) > 0 THEN SUM(gross_profit) * 100.0 / SUM(revenue) ELSE 0 END, 2) AS margin_pct
            FROM fact_sales
            WHERE dataset_id = ?
            GROUP BY sku
            ORDER BY profit_loss DESC
            """,
            (dataset_id,),
        ).fetchall()

    timeline = [dict(r) for r in hist_daily[-60:]] + [dict(r) for r in fc_daily]
    all_pnl = []
    for r in sku_pnl_rows:
        item = dict(r)
        val = float(item["profit_loss"])
        item["status"] = "profit" if val > 0 else "loss" if val < 0 else "breakeven"
        all_pnl.append(item)

    profitable_items = [i for i in all_pnl if i["profit_loss"] > 0]
    loss_items = sorted([i for i in all_pnl if i["profit_loss"] < 0], key=lambda x: x["profit_loss"])

    total_rev_pnl = round(sum(float(i["revenue"]) for i in all_pnl), 2)
    total_cogs_pnl = round(sum(float(i["cogs"]) for i in all_pnl), 2)
    net_pnl = round(sum(float(i["profit_loss"]) for i in all_pnl), 2)

    return {
        **ctx,
        "timeline": timeline,
        "regions": [dict(r) for r in regions],
        "abc_mix": [dict(r) for r in abc_mix],
        "pipeline_runs": [dict(r) for r in runs],
        "profit_loss": {
            "total_revenue": total_rev_pnl,
            "total_cogs": total_cogs_pnl,
            "net_profit_loss": net_pnl,
            "profit_items_count": len(profitable_items),
            "loss_items_count": len(loss_items),
            "profitable_items": profitable_items,
            "loss_items": loss_items,
            "all_items": all_pnl,
        },
    }


@app.get("/api/forecasts/{dataset_id}")
def get_forecasts(
    dataset_id: str,
    sku: str | None = Query(default=None),
    category: str | None = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    assert_dataset_access(dataset_id, user["id"])
    with db_session() as conn:
        where_clauses = ["dataset_id = ?"]
        params: list[Any] = [dataset_id]
        if sku and sku != "ALL":
            where_clauses.append("sku = ?")
            params.append(sku)
        elif category and category != "ALL":
            where_clauses.append("category = ?")
            params.append(category)

        where_sql = " AND ".join(where_clauses)

        hist = conn.execute(
            f"""
            SELECT sale_date AS date,
                   ROUND(SUM(units_sold), 1) AS actual_units,
                   ROUND(SUM(revenue), 2) AS actual_revenue
            FROM fact_sales
            WHERE {where_sql}
            GROUP BY sale_date
            ORDER BY sale_date ASC
            """,
            params,
        ).fetchall()

        fc = conn.execute(
            f"""
            SELECT forecast_date AS date,
                   ROUND(SUM(predicted_units), 1) AS predicted_units,
                   ROUND(SUM(lower_bound), 1) AS lower_bound,
                   ROUND(SUM(upper_bound), 1) AS upper_bound,
                   ROUND(SUM(predicted_revenue), 2) AS predicted_revenue
            FROM fact_forecasts
            WHERE {where_sql}
            GROUP BY forecast_date
            ORDER BY forecast_date ASC
            """,
            params,
        ).fetchall()

        sku_table = conn.execute(
            """
            SELECT
                p.sku, p.product_name, p.category, p.abc_class, p.xyz_class,
                p.unit_price, p.unit_cost, p.current_stock, p.days_of_inventory,
                p.reorder_point, p.safety_stock, p.recommended_order_qty,
                p.avg_daily_demand,
                ROUND(COALESCE(SUM(f.predicted_units), 0), 1) AS forecast_units,
                ROUND(COALESCE(SUM(f.predicted_revenue), 0), 2) AS forecast_revenue,
                MAX(f.model_name) AS model_name,
                ROUND(COALESCE(AVG(f.mape), 0), 2) AS mape,
                ROUND(COALESCE(AVG(f.wmape), 0), 2) AS wmape,
                ROUND(COALESCE(AVG(f.rmse), 0), 2) AS rmse,
                ROUND(COALESCE(AVG(f.mae), 0), 2) AS mae
            FROM dim_products p
            LEFT JOIN fact_forecasts f ON p.dataset_id = f.dataset_id AND p.sku = f.sku
            WHERE p.dataset_id = ?
            GROUP BY p.sku
            ORDER BY forecast_revenue DESC
            """,
            (dataset_id,),
        ).fetchall()

    series = [dict(r) for r in hist[-60:]] + [dict(r) for r in fc]
    sku_list = []
    for r in sku_table:
        item = dict(r)
        w = float(item.get("wmape") or 0.0)
        item["reliability"] = "High" if w <= 15.0 else "Moderate" if w <= 30.0 else "Low"
        sku_list.append(item)

    avg_wmape = round(sum(s["wmape"] for s in sku_list) / len(sku_list), 2) if sku_list else 0.0
    avg_mae = round(sum(s["mae"] for s in sku_list) / len(sku_list), 2) if sku_list else 0.0

    return {
        "dataset_id": dataset_id,
        "filter_sku": sku or "ALL",
        "filter_category": category or "ALL",
        "avg_wmape": avg_wmape,
        "avg_mae": avg_mae,
        "series": series,
        "sku_table": sku_list,
    }


@app.post("/api/forecasts/{dataset_id}/run")
def rerun_forecasts(
    dataset_id: str,
    req: ForecastRunRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    assert_dataset_access(dataset_id, user["id"])
    return run_demand_forecasting(
        dataset_id,
        horizon_days=req.horizon_days,
        lead_time_days=req.lead_time_days,
    )


@app.get("/api/forecasts/{dataset_id}/purchase-order-csv")
def export_purchase_order_csv(
    dataset_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> Response:
    assert_dataset_access(dataset_id, user["id"])
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT sku, product_name, category, current_stock, days_of_inventory,
                   reorder_point, safety_stock, recommended_order_qty, unit_cost,
                   ROUND(recommended_order_qty * unit_cost, 2) AS estimated_po_cost
            FROM dim_products
            WHERE dataset_id = ? AND recommended_order_qty > 0
            ORDER BY days_of_inventory ASC
            """,
            (dataset_id,),
        ).fetchall()
    df = pd.DataFrame([dict(r) for r in rows])
    if df.empty:
        df = pd.DataFrame(
            columns=[
                "sku",
                "product_name",
                "category",
                "current_stock",
                "days_of_inventory",
                "reorder_point",
                "safety_stock",
                "recommended_order_qty",
                "unit_cost",
                "estimated_po_cost",
            ]
        )
    return Response(
        content=safe_dataframe_to_csv(df),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="purchase_order_{dataset_id}.csv"'},
    )


# -------------------- Anomalies & Workflow --------------------
@app.get("/api/anomalies/{dataset_id}")
def get_anomalies(
    dataset_id: str,
    severity: str | None = Query(default=None),
    anomaly_type: str | None = Query(default=None),
    status: str | None = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    assert_dataset_access(dataset_id, user["id"])
    with db_session() as conn:
        clauses = ["dataset_id = ?"]
        params: list[Any] = [dataset_id]
        if severity and severity != "ALL":
            clauses.append("severity = ?")
            params.append(severity)
        if anomaly_type and anomaly_type != "ALL":
            clauses.append("anomaly_type = ?")
            params.append(anomaly_type)
        if status and status != "ALL":
            clauses.append("status = ?")
            params.append(status)

        rows = conn.execute(
            f"""
            SELECT * FROM fact_anomalies
            WHERE {' AND '.join(clauses)}
            ORDER BY
                CASE status WHEN 'open' THEN 0 WHEN 'acknowledged' THEN 1 ELSE 2 END,
                CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,
                impact_usd DESC,
                event_date DESC
            """,
            params,
        ).fetchall()

        all_rows = conn.execute(
            "SELECT severity, anomaly_type, impact_usd, status FROM fact_anomalies WHERE dataset_id = ?",
            (dataset_id,),
        ).fetchall()

    cur = user["settings"]["currency_symbol"]
    enriched = []
    for r in rows:
        item = dict(r)
        item["reason_summary"] = (
            f"{item['summary']} (Baseline: {item['expected_value']} vs Actual: {item['observed_value']}, "
            f"Est. value: {cur}{item['impact_usd']:,.0f})"
        )
        enriched.append(item)

    return {
        "dataset_id": dataset_id,
        "summary": {
            "total": len(all_rows),
            "open_count": sum(1 for r in all_rows if r["status"] != "resolved"),
            "resolved_count": sum(1 for r in all_rows if r["status"] == "resolved"),
            "critical": sum(1 for r in all_rows if r["severity"] == "critical" and r["status"] != "resolved"),
            "high": sum(1 for r in all_rows if r["severity"] == "high" and r["status"] != "resolved"),
            "medium": sum(1 for r in all_rows if r["severity"] == "medium" and r["status"] != "resolved"),
            "total_impact_usd": round(sum(float(r["impact_usd"]) for r in all_rows if r["status"] != "resolved"), 2),
        },
        "anomalies": enriched,
    }


@app.post("/api/anomalies/{dataset_id}/run")
def rerun_anomalies(
    dataset_id: str,
    req: AnomalyRunRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    assert_dataset_access(dataset_id, user["id"])
    return run_anomaly_detection(
        dataset_id,
        z_threshold=req.z_threshold,
        currency_symbol=user["settings"]["currency_symbol"],
    )


@app.patch("/api/anomalies/{dataset_id}/{anomaly_id}")
def update_anomaly_status(
    dataset_id: str,
    anomaly_id: int,
    req: AnomalyStatusUpdateRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    assert_dataset_access(dataset_id, user["id"])
    with db_session() as conn:
        cur = conn.execute(
            """
            UPDATE fact_anomalies
            SET status = ?, resolution_note = ?
            WHERE id = ? AND dataset_id = ?
            """,
            (req.status, req.resolution_note.strip(), anomaly_id, dataset_id),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Anomaly not found.")
        row = conn.execute("SELECT * FROM fact_anomalies WHERE id = ?", (anomaly_id,)).fetchone()
    return {"anomaly": dict(row)}


# -------------------- Management Reports & AI Copilot --------------------
@app.get("/api/reports/{dataset_id}")
def list_reports(
    dataset_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    assert_dataset_access(dataset_id, user["id"])
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT id, dataset_id, title, period_label, provider_used,
                   markdown_content, highlights_json, created_at
            FROM management_reports
            WHERE dataset_id = ?
            ORDER BY created_at DESC
            """,
            (dataset_id,),
        ).fetchall()
    reports = []
    for r in rows:
        item = dict(r)
        item["highlights"] = json.loads(item.pop("highlights_json"))
        reports.append(item)
    return {"reports": reports}


@app.post("/api/reports/{dataset_id}/generate")
async def create_management_report(
    dataset_id: str,
    req: ReportGenerateRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    assert_dataset_access(dataset_id, user["id"])
    return await generate_management_report(
        dataset_id=dataset_id,
        focus=req.focus,
        provider=req.provider,
        api_key=req.api_key,
        currency_symbol=user["settings"]["currency_symbol"],
    )


@app.post("/api/copilot/ask")
async def copilot_ask(
    req: CopilotAskRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    assert_dataset_access(req.dataset_id, user["id"])
    return await ask_copilot(
        dataset_id=req.dataset_id,
        question=req.question,
        provider=req.provider,
        api_key=req.api_key,
        currency_symbol=user["settings"]["currency_symbol"],
    )


# -------------------- SQL Explorer & Power BI --------------------
@app.get("/api/sql/presets")
def get_sql_presets(
    dataset_id: str = Query(...),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    assert_dataset_access(dataset_id, user["id"])
    presets = [
        {
            "id": "top_skus",
            "title": "Top Revenue & Margin SKUs (ABC-XYZ)",
            "sql": (
                "SELECT p.sku, p.product_name, p.category, p.abc_class || p.xyz_class AS abc_xyz,\n"
                "       ROUND(SUM(s.revenue), 2) AS revenue,\n"
                "       ROUND(SUM(s.gross_profit), 2) AS gross_profit,\n"
                "       ROUND(SUM(s.gross_profit) * 100.0 / NULLIF(SUM(s.revenue), 0), 1) AS margin_pct\n"
                "FROM dim_products p\n"
                "JOIN fact_sales s ON p.dataset_id = s.dataset_id AND p.sku = s.sku\n"
                f"WHERE p.dataset_id = '{dataset_id}'\n"
                "GROUP BY p.sku\n"
                "ORDER BY revenue DESC"
            ),
        },
        {
            "id": "reorder_queue",
            "title": "Urgent Inventory Reorder Queue",
            "sql": (
                "SELECT sku, product_name, category, current_stock, days_of_inventory,\n"
                "       reorder_point, safety_stock, recommended_order_qty,\n"
                "       ROUND(recommended_order_qty * unit_cost, 2) AS est_po_cost\n"
                "FROM dim_products\n"
                f"WHERE dataset_id = '{dataset_id}' AND recommended_order_qty > 0\n"
                "ORDER BY days_of_inventory ASC"
            ),
        },
        {
            "id": "channel_region_mix",
            "title": "Revenue by Region & Sales Channel",
            "sql": (
                "SELECT region, channel,\n"
                "       ROUND(SUM(units_sold), 0) AS total_units,\n"
                "       ROUND(SUM(revenue), 2) AS total_revenue,\n"
                "       ROUND(AVG(gross_margin_pct), 2) AS avg_margin_pct\n"
                "FROM fact_sales\n"
                f"WHERE dataset_id = '{dataset_id}'\n"
                "GROUP BY region, channel\n"
                "ORDER BY total_revenue DESC"
            ),
        },
        {
            "id": "forecast_vs_stock",
            "title": "ML Forecast vs Current Stock",
            "sql": (
                "SELECT f.sku, f.product_name, f.model_name, f.mape,\n"
                "       ROUND(SUM(f.predicted_units), 1) AS forecast_units,\n"
                "       ROUND(SUM(f.predicted_revenue), 2) AS forecast_revenue,\n"
                "       p.current_stock, p.recommended_order_qty\n"
                "FROM fact_forecasts f\n"
                "JOIN dim_products p ON f.dataset_id = p.dataset_id AND f.sku = p.sku\n"
                f"WHERE f.dataset_id = '{dataset_id}'\n"
                "GROUP BY f.sku\n"
                "ORDER BY forecast_revenue DESC"
            ),
        },
    ]
    return {"presets": presets}


@app.post("/api/sql/query")
def run_sql_query(
    req: SqlQueryRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    if req.dataset_id:
        assert_dataset_access(req.dataset_id, user["id"])
    try:
        return execute_readonly_sql(
            req.query,
            dataset_id=req.dataset_id,
            owner_user_id=user["id"],
            limit=req.limit,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/powerbi/assets")
def get_powerbi_assets(
    request: Request,
    dataset_id: str = Query(...),
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    assert_dataset_access(dataset_id, user["id"])
    raw_token = ""
    if authorization and authorization.lower().startswith("bearer "):
        raw_token = authorization.split(" ", 1)[1].strip()
    elif token:
        raw_token = token.strip()
    token_q = f"&token={raw_token}" if raw_token else ""
    base_url = str(request.base_url).rstrip("/")
    return {
        "dataset_id": dataset_id,
        "dax_measures": DAX_MEASURES,
        "power_query_m": generate_power_query_m(base_url, dataset_id, token=raw_token),
        "feed_urls": {
            tbl: f"{base_url}/api/powerbi/feed/{tbl}?dataset_id={dataset_id}{token_q}"
            for tbl in ("fact_sales", "dim_products", "fact_forecasts", "fact_anomalies")
        },
    }


@app.get("/api/powerbi/feed/{table_name}")
def powerbi_live_feed(
    table_name: str,
    dataset_id: str = Query(...),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    assert_dataset_access(dataset_id, user["id"])
    try:
        return get_powerbi_feed_rows(dataset_id, table_name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/powerbi/export/{dataset_id}")
def download_powerbi_bundle(
    request: Request,
    dataset_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> Response:
    assert_dataset_access(dataset_id, user["id"])
    base_url = str(request.base_url).rstrip("/")
    zip_bytes = build_powerbi_zip_bundle(dataset_id, base_url)
    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="insightflow_powerbi_{dataset_id}.zip"'},
    )


# -------------------- Staff, Attendance & Salary --------------------
@app.get("/api/employees")
def get_employees_dashboard(
    pay_month: str | None = Query(default=None),
    att_date: str | None = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    return list_employees_and_payroll(user["id"], pay_month=pay_month, att_date=att_date)


@app.post("/api/employees")
def add_employee(
    req: EmployeeCreateRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    return create_employee(user["id"], req.model_dump())


@app.put("/api/employees/{employee_id}")
def edit_employee(
    employee_id: str,
    req: EmployeeUpdateRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    try:
        return update_employee(user["id"], employee_id, req.model_dump(exclude_none=True))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.delete("/api/employees/{employee_id}")
def remove_employee(
    employee_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, str]:
    try:
        return delete_employee(user["id"], employee_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/employees/{employee_id}/attendance")
def mark_employee_attendance(
    employee_id: str,
    req: AttendanceMarkRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    try:
        return set_attendance(user["id"], employee_id, req.att_date, req.status, req.note)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/employees/attendance/mark-all-present")
def mark_all_employees_present(
    req: BulkAttendanceRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    return mark_all_present(user["id"], req.att_date)


@app.post("/api/employees/{employee_id}/advances")
def add_employee_advance(
    employee_id: str,
    req: AdvanceCreateRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    try:
        return record_advance(user["id"], employee_id, req.advance_date, req.amount, req.reason)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.delete("/api/employees/advances/{advance_id}")
def delete_employee_advance(
    advance_id: int,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, str]:
    try:
        return remove_advance(user["id"], advance_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/employees/{employee_id}/payments")
def add_employee_salary_payment(
    employee_id: str,
    req: SalaryPaymentCreateRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    try:
        return record_salary_payment(
            user["id"],
            employee_id,
            req.pay_month,
            req.pay_date,
            req.amount,
            req.payment_mode,
            req.note,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.delete("/api/employees/payments/{payment_id}")
def delete_employee_salary_payment(
    payment_id: int,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, str]:
    try:
        return remove_salary_payment(user["id"], payment_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/employees/payroll-csv")
def export_payroll_csv(
    pay_month: str | None = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
) -> Response:
    data = list_employees_and_payroll(user["id"], pay_month=pay_month)
    rows = [
        {
            "employee_name": e["full_name"],
            "phone": e["phone"],
            "role": e["role"],
            "status": e["status"],
            "monthly_salary": e["monthly_salary"],
            "present_days": e["attendance_summary"]["present"],
            "half_days": e["attendance_summary"]["half_day"],
            "absent_days": e["attendance_summary"]["absent"],
            "earned_salary": e["earned_salary"],
            "advance_taken": e["advance_taken"],
            "salary_paid": e["salary_paid"],
            "pending_salary": e["pending_salary"],
        }
        for e in data["employees"]
    ]
    df = pd.DataFrame(rows) if rows else pd.DataFrame(
        columns=[
            "employee_name",
            "phone",
            "role",
            "status",
            "monthly_salary",
            "present_days",
            "half_days",
            "absent_days",
            "earned_salary",
            "advance_taken",
            "salary_paid",
            "pending_salary",
        ]
    )
    return Response(
        content=safe_dataframe_to_csv(df),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="payroll_{data["pay_month"]}.csv"'},
    )


if config.FRONTEND_DIST_DIR.exists():
    assets_dir = config.FRONTEND_DIST_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API route not found.")
        candidate = config.FRONTEND_DIST_DIR / full_path
        if full_path and candidate.exists() and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(
            str(config.FRONTEND_DIST_DIR / "index.html"),
            headers={"Cache-Control": "no-store"},
        )
