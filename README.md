# Laxmi InsightFlow AI – Predictive Business Intelligence Engine

🌐 **Live App:** [https://laxmi-insightflow-ai.web.app](https://laxmi-insightflow-ai.web.app) *(Backend API hosted on Render + Cloud Firestore)*

**Laxmi InsightFlow AI** is a multi-tenant Predictive Business Intelligence platform built for **retail shops, wholesale distributors, and SMEs**. It transforms raw POS/ERP sales spreadsheets and manual daily entries into cleaned SQL star-schema warehouses, Profit & Loss breakdowns, ML demand forecasts with backtest reliability metrics, plain-English sales & stock alerts, staff attendance & salary payroll tracking, grounded AI executive reports, and Power BI-ready integrations.

## Architecture

```mermaid
flowchart LR
    U[Browser / Power BI Desktop] -->|HTTPS / Bearer or HttpOnly Cookie| API[FastAPI + Security Middleware]
    API -->|Auth & Rate Limit| AUTH[PBKDF2 Auth + Session Store]
    API -->|CSV / XLSX Validation| ETL[ETL Pipeline + ABC-XYZ]
    ETL --> DB[(SQLite Star Schema)]
    DB --> ML[HGBR + Ridge Forecasting & WMAPE]
    DB --> ANOM[IsolationForest + Z-Score Radar]
    DB --> SQL[Tenant-Isolated SQL Explorer]
    DB --> PBI[Power BI ZIP + DAX + M Feeds]
    ML --> AI[Grounded AI Copilot & Reports]
    ANOM --> AI
    AI -->|Retry/Backoff| EXT[OpenAI / Gemini API]
    AI -->|Automatic Fallback| LOCAL[Deterministic Local Engine]
```

## Core Capabilities

1. **Security & Multi-Tenant Isolation**
   - PBKDF2-HMAC-SHA256 password hashing, expiring sessions, `HttpOnly; SameSite=Lax` cookie + Bearer token support, login/signup rate limiting, security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`), and strict dataset ownership checks.
   - Read-only SQL Explorer executes inside per-user `TEMP VIEW` sandboxes, blocks comments (`--`, `/* */`), stacked statements (`;`), DDL/DML/PRAGMA, and `sqlite_master`/`users` tables, and enforces row caps (`<= 500`) and query timeouts.
   - Upload validation checks extensions, MIME types, byte size limits, `.xlsx` zip-bomb expansion limits, and neutralizes CSV formula injection (`=`, `+`, `-`, `@`) on exports.

2. **Resilient Data Engineering & ML Forecasting**
   - Handles mixed date formats (`YYYY-MM-DD`, `DD/MM/YYYY`, Excel serial dates), currency symbols (`₹`, `$`, `€`, `£`), duplicate rows, negative return rows, and blank/summary footer rows (`Total`, `Grand Total`), surfacing a pre-commit Data Quality score and warning list.
   - Trains a `HistGradientBoostingRegressor` + `Ridge` ensemble per SKU with automated holdout backtesting (**WMAPE**, **MAE**, **RMSE**, **MAPE**), 95% prediction intervals, Safety Stock, Reorder Points, and 1-click Supplier Purchase Order `.CSV` export.

3. **Anomaly Radar, Grounded AI Copilot & Power BI**
   - Combines `IsolationForest` + rolling Z-score residuals + inventory/margin rules with plain-English `reason_summary` explanations and an `Open` → `Acknowledged` → `Resolved` workflow.
   - Grounded AI Copilot & Executive Management Reports include live warehouse citations, exponential-backoff retries with automatic local-engine fallback, Markdown export, and Print/PDF `@media print` styling.
   - Power BI Hub provides live tokenized JSON feeds (`/api/powerbi/feed/{table}`), Power Query M connectors, DAX measures, and a Star-Schema `.ZIP` bundle.

## Environment Variables

See [`.env.example`](.env.example) for a ready-to-copy template:

| Variable | Default | Description |
|---|---|---|
| `INSIGHTFLOW_DATA_DIR` | `./backend/data` | Persistent storage root |
| `INSIGHTFLOW_DB_PATH` | `./backend/data/insightflow.db` | SQLite warehouse database file |
| `INSIGHTFLOW_UPLOAD_DIR` | `./backend/data/uploads` | Upload staging directory |
| `INSIGHTFLOW_CORS_ORIGINS` | `http://127.0.0.1:8000,...` | Comma-separated allowed CORS origins |
| `INSIGHTFLOW_COOKIE_NAME` | `insightflow_session` | Session cookie name |
| `INSIGHTFLOW_COOKIE_SECURE` | `false` | Set `true` behind HTTPS in production |
| `INSIGHTFLOW_MAX_UPLOAD_BYTES` | `15728640` | Max upload size (15 MB) |
| `INSIGHTFLOW_MAX_XLSX_UNCOMPRESSED_BYTES` | `78643200` | Max uncompressed `.xlsx` size (75 MB) |
| `INSIGHTFLOW_SQL_MAX_ROWS` | `500` | Max rows returned by SQL Explorer |
| `INSIGHTFLOW_SQL_TIMEOUT_SECONDS` | `2.5` | SQLite progress-handler query timeout |
| `INSIGHTFLOW_RATE_LIMIT_WINDOW` | `60` | Auth rate-limit window (seconds) |
| `INSIGHTFLOW_RATE_LIMIT_MAX_ATTEMPTS` | `20` | Max auth attempts per window |
| `INSIGHTFLOW_LLM_PROVIDER` | `auto` | `auto`, `local`, `openai`, or `gemini` |
| `INSIGHTFLOW_STORAGE_BACKEND` | `sqlite` | `sqlite` (local) or `firebase` (Cloud Firestore, no Cloud SQL) |
| `FIREBASE_PROJECT_ID` | *(empty)* | Firebase project ID when using Firestore persistence |
| `INSIGHTFLOW_AUTH_BACKEND` | `sqlite` | `sqlite` or `mysql` (for local MySQL auth storage) |
| `OPENAI_API_KEY` | *(empty)* | Optional OpenAI API key |
| `GEMINI_API_KEY` | *(empty)* | Optional Google Gemini API key |

## Running Locally

### Production Single-Server Mode (Backend serves built Frontend)
```powershell
cd frontend
npm install
npm run build

cd ..\backend
.\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000
```
Open `http://127.0.0.1:8000` in Chrome or Edge. Health readiness is available at `GET /health` and `GET /api/health`.

### Running Tests
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```

## Docker Deployment

```bash
cp .env.example .env
docker compose up --build -d
```
The multi-stage `Dockerfile` builds `frontend/dist` in Node 22 Alpine, runs FastAPI + Uvicorn as a non-root user on port `8000`, persists SQLite data in `./backend/data`, and monitors `GET /health`.

## Firebase Hosting + Cloud Firestore (Zero Cloud SQL)

1. Copy `.firebaserc.example` to `.firebaserc` and set your Firebase project ID.
2. Build the frontend (`cd frontend && npm run build`).
3. Deploy the backend container to Cloud Run (`serviceId: laxmi-insightflow-ai`, `region: asia-south1`) with:
   - `INSIGHTFLOW_STORAGE_BACKEND=firebase`
   - `INSIGHTFLOW_AUTH_BACKEND=sqlite` *(persisted automatically in Firebase Firestore)*
   - `INSIGHTFLOW_COOKIE_SECURE=true`
4. Deploy Firebase Hosting (`firebase deploy --only hosting`) using [`firebase.json`](firebase.json), which serves `frontend/dist` and routes `/api/**` + `/health` to Cloud Run.

## Power BI Desktop Setup

1. Open the **SQL & Power BI Hub** tab inside your InsightFlow AI workspace.
2. **Option A (Offline Star-Schema):** Click **Download Power BI Bundle (.ZIP)**, import the 4 CSVs (`dim_products.csv`, `fact_sales.csv`, `fact_forecasts.csv`, `fact_anomalies.csv`) in Power BI Desktop, link relationships on `sku`, and paste `insightflow_dax_measures.dax`.
3. **Option B (Live Web Feed):** Copy the tokenized **Power Query (M) Connector** into **Get Data → Blank Query → Advanced Editor** in Power BI Desktop to pull live rows directly from `/api/powerbi/feed/{table}`.
