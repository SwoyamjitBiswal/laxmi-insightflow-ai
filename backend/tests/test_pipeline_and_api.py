"""End-to-end tests for InsightFlow AI security, ETL resilience, ML backtesting, AI grounding, and Power BI."""

from __future__ import annotations

import asyncio
from datetime import date, datetime, timedelta, timezone
import io
import zipfile

import httpx
import pytest

from app import auth, config, db
from app.main import app, seed_default_dataset_if_empty


class AsgiClient:
    """Thin synchronous wrapper around httpx.AsyncClient + ASGITransport."""

    def __init__(self):
        self._transport = httpx.ASGITransport(app=app)

    def request(self, method: str, url: str, **kwargs) -> httpx.Response:
        async def _call():
            async with httpx.AsyncClient(transport=self._transport, base_url="http://test") as client:
                return await client.request(method, url, **kwargs)

        return asyncio.run(_call())

    def get(self, url: str, **kwargs) -> httpx.Response:
        return self.request("GET", url, **kwargs)

    def post(self, url: str, **kwargs) -> httpx.Response:
        return self.request("POST", url, **kwargs)

    def put(self, url: str, **kwargs) -> httpx.Response:
        return self.request("PUT", url, **kwargs)

    def patch(self, url: str, **kwargs) -> httpx.Response:
        return self.request("PATCH", url, **kwargs)

    def delete(self, url: str, **kwargs) -> httpx.Response:
        return self.request("DELETE", url, **kwargs)


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    tmp_dir = tmp_path_factory.mktemp("insightflow_test_prod")
    test_db = tmp_dir / "test_insightflow_prod.db"
    test_uploads = tmp_dir / "uploads"
    orig_cfg_db = config.DB_PATH
    orig_db = db.DB_PATH
    orig_uploads = config.UPLOAD_DIR
    orig_auth_backend = config.AUTH_BACKEND

    config.DB_PATH = test_db
    db.DB_PATH = test_db
    config.UPLOAD_DIR = test_uploads
    config.AUTH_BACKEND = "sqlite"
    auth.auth_rate_limiter.reset()
    db.init_db(str(test_db))
    seed_default_dataset_if_empty(str(test_db))

    try:
        yield AsgiClient()
    finally:
        config.DB_PATH = orig_cfg_db
        db.DB_PATH = orig_db
        config.UPLOAD_DIR = orig_uploads
        config.AUTH_BACKEND = orig_auth_backend
        auth.auth_rate_limiter.reset()


def test_health_security_headers_and_auth_lifecycle(client: AsgiClient):
    for ep in ("/health", "/api/health"):
        res = client.get(ep)
        assert res.status_code == 200
        body = res.json()
        assert body["status"] == "ok"
        assert body["checks"] == {"database": "ok", "schema": "ok", "upload_dir": "ok"}
        assert res.headers.get("X-Request-ID")
        assert res.headers.get("X-Content-Type-Options") == "nosniff"
        assert res.headers.get("X-Frame-Options") == "DENY"
        assert res.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"

    unauth = client.get("/api/datasets")
    assert unauth.status_code == 401

    login = client.post(
        "/api/auth/login",
        json={"email": auth.DEMO_EMAIL, "password": auth.DEMO_PASSWORD},
    )
    assert login.status_code == 200
    assert config.COOKIE_NAME in login.cookies
    token = login.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Cookie auth works independently of Authorization header
    me_cookie = client.get("/api/auth/me", cookies={config.COOKIE_NAME: token})
    assert me_cookie.status_code == 200
    assert me_cookie.json()["user"]["email"] == auth.DEMO_EMAIL

    # Expired session token is rejected and purged
    expired_tok = auth.create_session(auth.DEMO_USER_ID, db_path=str(config.DB_PATH))
    past = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
    with db.db_session(str(config.DB_PATH)) as conn:
        conn.execute("UPDATE sessions SET expires_at = ? WHERE token = ?", (past, expired_tok))
    expired_res = client.get("/api/auth/me", headers={"Authorization": f"Bearer {expired_tok}"})
    assert expired_res.status_code == 401

    # Logout revokes token
    tmp_tok = auth.create_session(auth.DEMO_USER_ID, db_path=str(config.DB_PATH))
    lo = client.post("/api/auth/logout", headers={"Authorization": f"Bearer {tmp_tok}"})
    assert lo.status_code == 200
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {tmp_tok}"}).status_code == 401

    assert headers["Authorization"]


def test_rate_limiter_and_invalid_uploads(client: AsgiClient):
    auth.auth_rate_limiter.reset()
    orig_max = config.RATE_LIMIT_MAX_ATTEMPTS
    config.RATE_LIMIT_MAX_ATTEMPTS = 3
    try:
        for _ in range(3):
            r = client.post("/api/auth/login", json={"email": "nobody@example.com", "password": "wrongpassword"})
            assert r.status_code == 401
        blocked = client.post("/api/auth/login", json={"email": "nobody@example.com", "password": "wrongpassword"})
        assert blocked.status_code == 429
    finally:
        config.RATE_LIMIT_MAX_ATTEMPTS = orig_max
        auth.auth_rate_limiter.reset()

    login = client.post("/api/auth/login", json={"email": auth.DEMO_EMAIL, "password": auth.DEMO_PASSWORD})
    headers = {"Authorization": f"Bearer {login.json()['token']}"}

    # Reject disallowed extension
    bad_ext = client.post(
        "/api/datasets/inspect",
        headers=headers,
        files={"file": ("malware.exe", b"MZ...", "application/octet-stream")},
    )
    assert bad_ext.status_code == 400

    # Reject corrupted .xlsx
    bad_xlsx = client.post(
        "/api/datasets/upload",
        headers=headers,
        data={"dataset_name": "BadXlsx"},
        files={
            "file": (
                "broken.xlsx",
                b"not a zip archive",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert bad_xlsx.status_code == 400


def test_messy_etl_ml_wmape_and_anomaly_explainability(client: AsgiClient):
    login = client.post("/api/auth/login", json={"email": auth.DEMO_EMAIL, "password": auth.DEMO_PASSWORD})
    headers = {"Authorization": f"Bearer {login.json()['token']}"}

    # Mix YYYY-MM-DD, DD/MM/YYYY, Excel serial date, currency symbols, duplicates, negative return, and Grand Total footer
    csv_lines = ["Order Date,SKU,Product Name,Category,Qty,Unit Price,Unit Cost,Stock"]
    start = date(2026, 1, 1)
    for d in range(34):
        dt = start + timedelta(days=d)
        if d % 3 == 0:
            dt_str = dt.strftime("%Y-%m-%d")
        elif d % 3 == 1:
            dt_str = dt.strftime("%d/%m/%Y")
        else:
            # Excel serial date (days since 1899-12-30)
            dt_str = str((dt - date(1899, 12, 30)).days)

        qty = 24 + (d % 6) * 3
        if d == 30:
            qty = 155  # sharp spike
        price_str = f"₹{1200 + (d % 3) * 50:,}.00"
        row_line = f'{dt_str},=CMD|calc,Messy Widget {d % 2},Electronics,{qty},"{price_str}",$650,{max(5, 110 - d * 3)}'
        csv_lines.append(row_line)
        if d == 5:
            csv_lines.append(row_line)  # exact duplicate

    # Add negative return row, blank row, and Grand Total summary footer
    csv_lines.append("2026-02-05,RET-1,Messy Widget 0,Electronics,-4,1200,650,50")
    csv_lines.append(",,,,,,,")
    csv_lines.append("Grand Total,,,,9999,$999999,,")

    csv_bytes = "\n".join(csv_lines).encode("utf-8")

    inspect_res = client.post(
        "/api/datasets/inspect",
        headers=headers,
        files={"file": ("messy_sales.csv", csv_bytes, "text/csv")},
    )
    assert inspect_res.status_code == 200
    dq = inspect_res.json()["data_quality"]
    assert dq["footer_rows_skipped"] >= 2
    assert dq["returns_rows_detected"] >= 1
    assert dq["duplicate_rows_detected"] >= 1
    assert len(dq["warnings"]) >= 2

    upload_res = client.post(
        "/api/datasets/upload",
        headers=headers,
        data={"dataset_name": "Messy SME Export", "horizon_days": "14"},
        files={"file": ("messy_sales.csv", csv_bytes, "text/csv")},
    )
    assert upload_res.status_code == 200
    payload = upload_res.json()
    ds_id = payload["etl"]["dataset_id"]
    assert payload["etl"]["duplicates_removed"] >= 1
    assert payload["etl"]["data_quality"]["footer_rows_skipped"] >= 2

    # Verify WMAPE, MAE, confidence bounds & reliability
    fc = client.get(f"/api/forecasts/{ds_id}", headers=headers)
    assert fc.status_code == 200
    fc_json = fc.json()
    assert "avg_wmape" in fc_json
    assert "avg_mae" in fc_json
    assert all("wmape" in row and "reliability" in row for row in fc_json["sku_table"])
    future_pts = [pt for pt in fc_json["series"] if pt.get("predicted_units") is not None]
    assert all(pt["lower_bound"] <= pt["predicted_units"] <= pt["upper_bound"] for pt in future_pts)

    # Verify CSV formula-injection neutralization on PO CSV export
    po_csv = client.get(f"/api/forecasts/{ds_id}/purchase-order-csv", headers=headers)
    assert po_csv.status_code == 200
    assert "'=CMD|calc" in po_csv.text or "=CMD|calc" not in po_csv.text

    # Verify anomaly reason_summary explainability
    anoms = client.get(f"/api/anomalies/{ds_id}", headers=headers).json()["anomalies"]
    assert len(anoms) >= 1
    assert all("reason_summary" in a and "Baseline:" in a["reason_summary"] for a in anoms)


def test_tenant_isolation_sql_hardening_copilot_and_powerbi(client: AsgiClient):
    auth.auth_rate_limiter.reset()
    # User A (demo) vs User B (isolated)
    demo_login = client.post("/api/auth/login", json={"email": auth.DEMO_EMAIL, "password": auth.DEMO_PASSWORD})
    demo_token = demo_login.json()["token"]
    demo_hdr = {"Authorization": f"Bearer {demo_token}"}

    signup = client.post(
        "/api/auth/signup",
        json={
            "full_name": "Priya Sharma",
            "email": "priya@sharmaretail.in",
            "company_name": "Sharma Supermart",
            "business_type": "Retail Shop",
            "password": "StrongPass123",
            "currency_symbol": "₹",
            "seed_sample": True,
        },
    )
    assert signup.status_code == 200
    b_hdr = {"Authorization": f"Bearer {signup.json()['token']}"}

    # IDOR checks across API endpoints
    assert client.get("/api/dashboard/ds-metromart", headers=b_hdr).status_code == 403
    assert client.get("/api/forecasts/ds-metromart", headers=b_hdr).status_code == 403
    assert client.get("/api/anomalies/ds-metromart", headers=b_hdr).status_code == 403
    assert client.get("/api/reports/ds-metromart", headers=b_hdr).status_code == 403
    assert client.get("/api/powerbi/export/ds-metromart", headers=b_hdr).status_code == 403

    # SQL Explorer security & tenant isolation checks
    for dangerous_sql in (
        "SELECT email, password_hash FROM users",
        "SELECT * FROM sqlite_master",
        "SELECT * FROM dim_products; DROP TABLE fact_sales",
        "SELECT * FROM dim_products -- comment",
        "SELECT /* block */ * FROM dim_products",
        "PRAGMA table_info(users)",
        "SELECT * FROM main.datasets",
    ):
        bad = client.post("/api/sql/query", headers=demo_hdr, json={"query": dangerous_sql})
        assert bad.status_code == 400, f"Expected 400 for {dangerous_sql}, got {bad.status_code}"

    # User B's SQL query only sees User B's datasets, never ds-metromart
    b_sql = client.post(
        "/api/sql/query",
        headers=b_hdr,
        json={"query": "SELECT DISTINCT dataset_id FROM dim_products"},
    )
    assert b_sql.status_code == 200
    returned_ds_ids = {r["dataset_id"] for r in b_sql.json()["rows"]}
    assert "ds-metromart" not in returned_ds_ids

    # Copilot & Report structured citations
    b_ds_id = client.get("/api/datasets", headers=b_hdr).json()["datasets"][0]["id"]
    rep = client.post(
        f"/api/reports/{b_ds_id}/generate",
        headers=b_hdr,
        json={"focus": "executive", "provider": "local"},
    )
    assert rep.status_code == 200
    assert "₹" in rep.json()["markdown_content"]
    assert len(rep.json()["citations"]) >= 3

    cop = client.post(
        "/api/copilot/ask",
        headers=b_hdr,
        json={"dataset_id": b_ds_id, "question": "What are the stockout risks?", "provider": "local"},
    )
    assert cop.status_code == 200
    assert len(cop.json()["citations"]) >= 3

    # Power BI tokenized feeds & ZIP bundle
    assets = client.get("/api/powerbi/assets?dataset_id=ds-metromart", headers=demo_hdr).json()
    feed_url = assets["feed_urls"]["dim_products"].replace("http://test", "")
    assert "token=" in feed_url
    assert client.get(feed_url).json()["row_count"] == 8

    pbi_zip = client.get(f"/api/powerbi/export/ds-metromart?token={demo_token}")
    assert pbi_zip.status_code == 200
    zf = zipfile.ZipFile(io.BytesIO(pbi_zip.content))
    assert "star_schema/fact_sales.csv" in zf.namelist()


def test_fresh_account_and_manual_sales_crud(client: AsgiClient):
    auth.auth_rate_limiter.reset()
    signup = client.post(
        "/api/auth/signup",
        json={
            "full_name": "Kiran Mehta",
            "email": "kiran@kiranalaxmi.in",
            "company_name": "Laxmi Kirana Store",
            "business_type": "Retail Shop",
            "password": "StrongPass123",
        },
    )
    assert signup.status_code == 200
    hdr = {"Authorization": f"Bearer {signup.json()['token']}"}

    # New user starts 100% blank (0 datasets, ₹ currency)
    assert signup.json()["user"]["settings"]["currency_symbol"] == "₹"
    assert client.get("/api/datasets", headers=hdr).json()["datasets"] == []

    # Create manual sales rows (CRUD Create)
    r1 = client.post(
        "/api/sales/entry",
        headers=hdr,
        json={
            "sale_date": "2026-02-01",
            "product_name": "Basmati Rice 5kg",
            "category": "Groceries",
            "units_sold": 12,
            "unit_price": 450,
            "unit_cost": 360,
            "stock_on_hand": 40,
        },
    )
    assert r1.status_code == 200
    ds_id = r1.json()["dataset_id"]
    sale_id = r1.json()["row"]["id"]
    assert r1.json()["row"]["revenue"] == 5400.0

    # Read sales ledger (CRUD Read)
    listed = client.get(f"/api/sales/{ds_id}?search=Basmati", headers=hdr)
    assert listed.status_code == 200
    assert listed.json()["total_count"] == 1

    # Update row (CRUD Update)
    upd = client.put(
        f"/api/sales/{ds_id}/{sale_id}",
        headers=hdr,
        json={"units_sold": 15, "unit_price": 460},
    )
    assert upd.status_code == 200
    assert upd.json()["row"]["revenue"] == 6900.0

    # Run demand prediction & anomaly scan on manual entries
    ana = client.post(f"/api/datasets/{ds_id}/analyze", headers=hdr)
    assert ana.status_code == 200
    assert ana.json()["forecast_summary"]["skus_forecasted"] == 1

    # Add a second item sold at a loss to verify Profit & Loss breakdown
    r2 = client.post(
        "/api/sales/entry",
        headers=hdr,
        json={
            "dataset_id": ds_id,
            "sale_date": "2026-02-02",
            "product_name": "Clearance Sugar 1kg",
            "category": "Groceries",
            "units_sold": 10,
            "unit_price": 35,
            "unit_cost": 45,
            "stock_on_hand": 20,
        },
    )
    assert r2.status_code == 200
    assert r2.json()["row"]["gross_profit"] == -100.0

    dash = client.get(f"/api/dashboard/{ds_id}", headers=hdr)
    assert dash.status_code == 200
    pnl = dash.json()["profit_loss"]
    assert pnl["profit_items_count"] == 1
    assert pnl["loss_items_count"] == 1
    assert pnl["profitable_items"][0]["product_name"] == "Basmati Rice 5kg"
    assert pnl["loss_items"][0]["product_name"] == "Clearance Sugar 1kg"
    assert pnl["loss_items"][0]["profit_loss"] == -100.0

    # Delete row (CRUD Delete)
    deleted = client.delete(f"/api/sales/{ds_id}/{sale_id}", headers=hdr)
    assert deleted.status_code == 200
    assert client.get(f"/api/sales/{ds_id}", headers=hdr).json()["total_count"] == 1


def test_anomalies_small_dataset_loss_currency_and_status_preservation(client: AsgiClient):
    auth.auth_rate_limiter.reset()
    signup = client.post(
        "/api/auth/signup",
        json={
            "full_name": "Alert Store Owner",
            "company_name": "Shree Laxmi Traders",
            "email": "alertowner@example.com",
            "password": "Password123!",
        },
    )
    assert signup.status_code == 200
    hdr = {"Authorization": f"Bearer {signup.json()['token']}"}

    # Add a loss-making sale and low-stock item (only 1-2 rows, well under 10 days)
    r1 = client.post(
        "/api/sales/entry",
        headers=hdr,
        json={
            "sale_date": "2026-03-01",
            "product_name": "Discount Oil Tin 15L",
            "category": "Edible Oil",
            "units_sold": 10,
            "unit_price": 1800,
            "unit_cost": 2100,
            "stock_on_hand": 4,
        },
    )
    assert r1.status_code == 200
    ds_id = r1.json()["dataset_id"]

    run1 = client.post(f"/api/anomalies/{ds_id}/run", headers=hdr, json={"z_threshold": 2.2})
    assert run1.status_code == 200
    assert run1.json()["total"] >= 2

    anomalies = client.get(f"/api/anomalies/{ds_id}", headers=hdr).json()["anomalies"]
    types = {a["anomaly_type"] for a in anomalies}
    assert "margin_anomaly" in types
    assert "stockout_risk" in types

    margin_alert = next(a for a in anomalies if a["anomaly_type"] == "margin_anomaly")
    assert "₹" in margin_alert["summary"]
    assert "$" not in margin_alert["summary"]

    # Acknowledge with a note, then re-scan and verify workflow status/note survive
    patch_res = client.patch(
        f"/api/anomalies/{ds_id}/{margin_alert['id']}",
        headers=hdr,
        json={"status": "acknowledged", "resolution_note": "Supplier rebate coming"},
    )
    assert patch_res.status_code == 200

    run2 = client.post(f"/api/anomalies/{ds_id}/run", headers=hdr, json={"z_threshold": 2.2})
    assert run2.status_code == 200
    after = client.get(f"/api/anomalies/{ds_id}", headers=hdr).json()["anomalies"]
    preserved = next(a for a in after if a["anomaly_type"] == "margin_anomaly")
    assert preserved["status"] == "acknowledged"
    assert preserved["resolution_note"] == "Supplier rebate coming"


def test_forecast_lead_time_recalculates_safety_stock(client: AsgiClient):
    auth.auth_rate_limiter.reset()
    signup = client.post(
        "/api/auth/signup",
        json={
            "full_name": "Forecast Shop",
            "company_name": "Om Distributors",
            "email": "forecastshop@example.com",
            "password": "Password123!",
        },
    )
    assert signup.status_code == 200
    hdr = {"Authorization": f"Bearer {signup.json()['token']}"}

    ds_id = None
    for idx, units in enumerate([10, 18, 12, 22, 15, 25], start=1):
        res = client.post(
            "/api/sales/entry",
            headers=hdr,
            json={
                "dataset_id": ds_id,
                "sale_date": f"2026-03-0{idx}",
                "product_name": "Premium Tea 1kg",
                "category": "Beverages",
                "units_sold": units,
                "unit_price": 420,
                "unit_cost": 310,
                "stock_on_hand": 50,
            },
        )
        assert res.status_code == 200
        ds_id = res.json()["dataset_id"]

    f_short = client.post(
        f"/api/forecasts/{ds_id}/run",
        headers=hdr,
        json={"horizon_days": 30, "lead_time_days": 3},
    )
    assert f_short.status_code == 200
    sku_short = client.get(f"/api/forecasts/{ds_id}", headers=hdr).json()["sku_table"][0]

    f_long = client.post(
        f"/api/forecasts/{ds_id}/run",
        headers=hdr,
        json={"horizon_days": 30, "lead_time_days": 21},
    )
    assert f_long.status_code == 200
    sku_long = client.get(f"/api/forecasts/{ds_id}", headers=hdr).json()["sku_table"][0]

    assert sku_long["safety_stock"] > sku_short["safety_stock"]
    assert sku_long["reorder_point"] > sku_short["reorder_point"]


def test_employee_crud_attendance_advances_salary_and_isolation(client: AsgiClient):
    auth.auth_rate_limiter.reset()
    u1 = client.post(
        "/api/auth/signup",
        json={
            "full_name": "Owner A",
            "company_name": "Gupta Mart",
            "email": "ownera_emp@example.com",
            "password": "Password123!",
        },
    )
    assert u1.status_code == 200
    hdr1 = {"Authorization": f"Bearer {u1.json()['token']}"}

    u2 = client.post(
        "/api/auth/signup",
        json={
            "full_name": "Owner B",
            "company_name": "Verma Mart",
            "email": "ownerb_emp@example.com",
            "password": "Password123!",
        },
    )
    assert u2.status_code == 200
    hdr2 = {"Authorization": f"Bearer {u2.json()['token']}"}

    # Create employee with ₹30,000/month salary (April has 30 days => ₹1,000/day)
    created = client.post(
        "/api/employees",
        headers=hdr1,
        json={
            "full_name": "Ramesh Kumar",
            "phone": "9876543210",
            "role": "Salesperson",
            "address": "12 Market Road, Jaipur",
            "joining_date": "2026-01-15",
            "monthly_salary": 30000,
            "emergency_contact": "9876500000",
            "notes": "Morning shift",
            "status": "Active",
        },
    )
    assert created.status_code == 200
    emp_id = created.json()["employee"]["id"]

    # Update employee details
    upd = client.put(
        f"/api/employees/{emp_id}",
        headers=hdr1,
        json={"role": "Senior Salesperson"},
    )
    assert upd.status_code == 200
    assert upd.json()["employee"]["role"] == "Senior Salesperson"

    # Mark 1 absent & 1 half_day in 2026-04 => deduction = 1.5 * 1000 = 1500
    assert client.post(
        f"/api/employees/{emp_id}/attendance",
        headers=hdr1,
        json={"att_date": "2026-04-02", "status": "absent", "note": "Sick"},
    ).status_code == 200
    assert client.post(
        f"/api/employees/{emp_id}/attendance",
        headers=hdr1,
        json={"att_date": "2026-04-03", "status": "half_day", "note": "Left at 2pm"},
    ).status_code == 200
    assert client.post(
        "/api/employees/attendance/mark-all-present",
        headers=hdr1,
        json={"att_date": "2026-04-04"},
    ).status_code == 200

    # Record advance ₹2,000 and salary payment ₹10,000 in 2026-04
    adv = client.post(
        f"/api/employees/{emp_id}/advances",
        headers=hdr1,
        json={"advance_date": "2026-04-10", "amount": 2000, "reason": "Medical"},
    )
    assert adv.status_code == 200

    pay = client.post(
        f"/api/employees/{emp_id}/payments",
        headers=hdr1,
        json={
            "pay_month": "2026-04",
            "pay_date": "2026-04-28",
            "amount": 10000,
            "payment_mode": "UPI",
            "note": "Part payment",
        },
    )
    assert pay.status_code == 200

    # Verify payroll calculation: 30000 - 1500 = 28500 earned; 28500 - 2000 - 10000 = 16500 pending
    ledger = client.get("/api/employees?pay_month=2026-04&att_date=2026-04-04", headers=hdr1)
    assert ledger.status_code == 200
    body = ledger.json()
    emp_row = body["employees"][0]
    assert emp_row["today_attendance"] == "present"
    assert emp_row["deduction"] == 1500.0
    assert emp_row["earned_salary"] == 28500.0
    assert emp_row["advance_taken"] == 2000.0
    assert emp_row["salary_paid"] == 10000.0
    assert emp_row["pending_salary"] == 16500.0
    assert body["summary"]["total_pending"] == 16500.0

    # Verify Payroll CSV export
    csv_res = client.get("/api/employees/payroll-csv?pay_month=2026-04", headers=hdr1)
    assert csv_res.status_code == 200
    assert "Ramesh Kumar" in csv_res.text
    assert "16500.0" in csv_res.text

    # Verify tenant isolation for Owner B
    assert client.get("/api/employees", headers=hdr2).json()["employees"] == []
    assert (
        client.put(f"/api/employees/{emp_id}", headers=hdr2, json={"monthly_salary": 1}).status_code
        == 404
    )
    assert client.delete(f"/api/employees/{emp_id}", headers=hdr2).status_code == 404


def test_firebase_firestore_sync_and_cold_start_restore(tmp_path):
    from app.services import employees as emp_svc
    from app.services import firebase_store, sales_crud

    class _FakeDocSnap:
        def __init__(self, doc_id: str, data: dict):
            self.id = doc_id
            self._data = data

        def to_dict(self):
            return dict(self._data)

    class _FakeDocRef:
        def __init__(self, store: dict, doc_id: str):
            self._store = store
            self.id = doc_id

    class _FakeCollection:
        def __init__(self, store: dict):
            self._store = store

        def document(self, doc_id: str):
            return _FakeDocRef(self._store, doc_id)

        def stream(self):
            return [_FakeDocSnap(k, v) for k, v in self._store.items()]

    class _FakeBatch:
        def __init__(self):
            self._ops = []

        def set(self, ref: _FakeDocRef, payload: dict):
            self._ops.append(("set", ref, dict(payload)))

        def delete(self, ref: _FakeDocRef):
            self._ops.append(("delete", ref, None))

        def commit(self):
            for kind, ref, payload in self._ops:
                if kind == "set":
                    ref._store[ref.id] = payload
                else:
                    ref._store.pop(ref.id, None)

    class _FakeFirestoreClient:
        def __init__(self):
            self.collections: dict[str, dict[str, dict]] = {}

        def collection(self, name: str):
            bucket = self.collections.setdefault(name, {})
            return _FakeCollection(bucket)

        def batch(self):
            return _FakeBatch()

    fake_fs = _FakeFirestoreClient()
    orig_storage = config.STORAGE_BACKEND
    orig_auth = config.AUTH_BACKEND
    orig_cfg_db = config.DB_PATH
    orig_db = db.DB_PATH

    db1 = tmp_path / "container_one.db"
    db2 = tmp_path / "container_two_restarted.db"

    try:
        config.STORAGE_BACKEND = "firebase"
        config.AUTH_BACKEND = "sqlite"
        firebase_store.set_firestore_client_for_tests(fake_fs)

        config.DB_PATH = db1
        db.DB_PATH = db1
        db.init_db()

        user = auth.create_user(
            full_name="Firebase Shop",
            email="fbshop@example.com",
            company_name="Laxmi Cloud Store",
            business_type="Retail Shop",
            password="Password123!",
            currency_symbol="₹",
        )
        tok = auth.create_session(user["id"])

        created_sale = sales_crud.create_sales_entry(
            user_id=user["id"],
            payload={
                "sale_date": "2026-05-01",
                "product_name": "Ghee 1L Jar",
                "category": "Dairy",
                "units_sold": 8,
                "unit_price": 650,
                "unit_cost": 520,
                "stock_on_hand": 25,
            },
        )
        emp1 = emp_svc.create_employee(
            user["id"],
            {"full_name": "Suresh", "phone": "9998887776", "monthly_salary": 18000},
        )["employee"]
        emp2 = emp_svc.create_employee(
            user["id"],
            {"full_name": "Temp Helper", "phone": "9998880000", "monthly_salary": 10000},
        )["employee"]
        emp_svc.set_attendance(user["id"], emp1["id"], "2026-05-01", "present")
        emp_svc.record_advance(user["id"], emp1["id"], "2026-05-02", 1500, "Travel")
        emp_svc.delete_employee(user["id"], emp2["id"])

        # Confirm Firestore reflects exact live state (including deletion of emp2)
        assert len(fake_fs.collections["laxmi_users"]) == 1
        assert len(fake_fs.collections["laxmi_fact_sales"]) == 1
        assert list(fake_fs.collections["laxmi_employees"].keys()) == [emp1["id"]]

        # Simulate cold container restart onto brand-new empty SQLite db2
        firebase_store.reset_sync_cache()
        config.DB_PATH = db2
        db.DB_PATH = db2
        db.init_db()

        restored_user = auth.get_user_by_token(tok)
        assert restored_user is not None
        assert restored_user["email"] == "fbshop@example.com"

        listed_sales = sales_crud.list_sales_entries(created_sale["dataset_id"])
        assert listed_sales["total_count"] == 1
        assert listed_sales["rows"][0]["product_name"] == "Ghee 1L Jar"

        payroll = emp_svc.list_employees_and_payroll(user["id"], pay_month="2026-05", att_date="2026-05-01")
        assert len(payroll["employees"]) == 1
        assert payroll["employees"][0]["full_name"] == "Suresh"
        assert payroll["employees"][0]["advance_taken"] == 1500.0
        assert payroll["employees"][0]["today_attendance"] == "present"

        # Subsequent AUTOINCREMENT insert on restored DB succeeds without PK collision
        second_sale = sales_crud.create_sales_entry(
            user_id=user["id"],
            payload={
                "dataset_id": created_sale["dataset_id"],
                "sale_date": "2026-05-02",
                "product_name": "Milk 1L",
                "category": "Dairy",
                "units_sold": 20,
                "unit_price": 60,
                "unit_cost": 48,
                "stock_on_hand": 50,
            },
        )
        assert second_sale["row"]["id"] > created_sale["row"]["id"]
    finally:
        firebase_store.set_firestore_client_for_tests(None)
        config.STORAGE_BACKEND = orig_storage
        config.AUTH_BACKEND = orig_auth
        config.DB_PATH = orig_cfg_db
        db.DB_PATH = orig_db
