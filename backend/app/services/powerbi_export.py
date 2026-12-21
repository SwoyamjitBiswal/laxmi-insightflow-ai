"""Power BI Star-Schema Export, Power Query M Connector & DAX Measures Pack."""

from __future__ import annotations

import io
from typing import Any
import zipfile

import pandas as pd

from ..db import db_session
from ..security import safe_dataframe_to_csv

DAX_MEASURES = """// ============================================================
// InsightFlow AI — Power BI DAX Measures Pack
// Paste these into a dedicated [_Measures] table in Power BI
// ============================================================

Total Revenue = SUM(fact_sales[revenue])

Total Gross Profit = SUM(fact_sales[gross_profit])

Gross Margin % =
DIVIDE([Total Gross Profit], [Total Revenue], 0)

Total Units Sold = SUM(fact_sales[units_sold])

Forecasted Revenue (Next Horizon) = SUM(fact_forecasts[predicted_revenue])

Forecasted Units (Next Horizon) = SUM(fact_forecasts[predicted_units])

Forecast Model Accuracy % =
1 - DIVIDE(AVERAGE(fact_forecasts[mape]), 100, 0)

Active Anomalies Count = COUNTROWS(fact_anomalies)

Critical Anomalies Count =
CALCULATE(
    COUNTROWS(fact_anomalies),
    fact_anomalies[severity] = "critical"
)

Anomaly Financial Exposure ($) = SUM(fact_anomalies[impact_usd])

SKUs Requiring Reorder =
CALCULATE(
    COUNTROWS(dim_products),
    dim_products[recommended_order_qty] > 0
)

Recommended PO Investment ($) =
SUMX(
    dim_products,
    dim_products[recommended_order_qty] * dim_products[unit_cost]
)
"""


def generate_power_query_m(base_url: str, dataset_id: str, token: str = "") -> str:
    """Generate Power Query M script for direct Power BI Desktop live API ingestion."""
    clean_base = base_url.rstrip("/")
    token_suffix = f' & "&token={token}"' if token else ""
    return f"""// ============================================================
// InsightFlow AI — Live Power BI Power Query (M) Connector
// In Power BI Desktop: Home -> Get Data -> Blank Query -> Advanced Editor
// Replace TableName with: fact_sales | dim_products | fact_forecasts | fact_anomalies
// ============================================================
let
    BaseUrl = "{clean_base}/api/powerbi/feed",
    DatasetId = "{dataset_id}",
    FetchTable = (TableName as text) as table =>
        let
            Source = Json.Document(Web.Contents(BaseUrl & "/" & TableName & "?dataset_id=" & DatasetId{token_suffix})),
            Records = Source[rows],
            ToTable = Table.FromList(Records, Splitter.SplitByNothing(), null, null, ExtraValues.Error),
            Expanded = if Table.IsEmpty(ToTable) then ToTable else Table.ExpandRecordColumn(
                ToTable,
                "Column1",
                Record.FieldNames(ToTable{{0}}[Column1])
            )
        in
            Expanded,
    fact_sales = FetchTable("fact_sales")
in
    fact_sales
"""


def get_powerbi_feed_rows(dataset_id: str, table_name: str, db_path: str | None = None) -> dict[str, Any]:
    """Return structured JSON rows for Power BI Web.Contents live connector."""
    allowed = {
        "fact_sales": """
            SELECT sale_date, sku, product_name, category, region, channel,
                   units_sold, unit_price, unit_cost, revenue, cogs, gross_profit,
                   gross_margin_pct, stock_on_hand
            FROM fact_sales WHERE dataset_id = ? ORDER BY sale_date ASC
        """,
        "dim_products": """
            SELECT sku, product_name, category, unit_price, unit_cost, current_stock,
                   abc_class, xyz_class, avg_daily_demand, days_of_inventory,
                   reorder_point, safety_stock, recommended_order_qty
            FROM dim_products WHERE dataset_id = ? ORDER BY sku ASC
        """,
        "fact_forecasts": """
            SELECT sku, product_name, category, forecast_date, predicted_units,
                   lower_bound, upper_bound, predicted_revenue, model_name, mape, rmse, mae
            FROM fact_forecasts WHERE dataset_id = ? ORDER BY forecast_date ASC, sku ASC
        """,
        "fact_anomalies": """
            SELECT event_date, sku, product_name, category, anomaly_type, severity,
                   metric_name, observed_value, expected_value, deviation_pct,
                   z_score, impact_usd, summary, recommended_action
            FROM fact_anomalies WHERE dataset_id = ? ORDER BY event_date DESC
        """,
    }
    if table_name not in allowed:
        raise ValueError(f"Unsupported Power BI feed table '{table_name}'. Choose from: {list(allowed.keys())}")

    with db_session(db_path) as conn:
        rows = [dict(r) for r in conn.execute(allowed[table_name], (dataset_id,)).fetchall()]

    return {"dataset_id": dataset_id, "table": table_name, "row_count": len(rows), "rows": rows}


def build_powerbi_zip_bundle(dataset_id: str, base_url: str, db_path: str | None = None) -> bytes:
    """Package star-schema CSVs, DAX measures, Power Query M connector, and setup guide into a ZIP."""
    tables = ("fact_sales", "dim_products", "fact_forecasts", "fact_anomalies")
    buf = io.BytesIO()

    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for tbl in tables:
            data = get_powerbi_feed_rows(dataset_id, tbl, db_path=db_path)
            df = pd.DataFrame(data["rows"])
            zf.writestr(f"star_schema/{tbl}.csv", safe_dataframe_to_csv(df))

        zf.writestr("insightflow_dax_measures.dax", DAX_MEASURES)
        zf.writestr("insightflow_powerbi_connector.m", generate_power_query_m(base_url, dataset_id))
        zf.writestr(
            "POWER_BI_SETUP_GUIDE.md",
            (
                "# InsightFlow AI — Power BI Desktop Integration Guide\n\n"
                "## Option A: Star-Schema CSV Import (Instant Offline)\n"
                "1. Open Power BI Desktop -> **Get Data -> Text/CSV**.\n"
                "2. Import the 4 files inside `star_schema/`: `dim_products.csv`, `fact_sales.csv`, `fact_forecasts.csv`, and `fact_anomalies.csv`.\n"
                "3. In **Model View**, link `dim_products[sku]` (1) -> `fact_sales[sku]`, `fact_forecasts[sku]`, and `fact_anomalies[sku]` (*).\n"
                "4. Copy measures from `insightflow_dax_measures.dax` into a new Measures table.\n\n"
                "## Option B: Live API Connector (Scheduled Refresh)\n"
                "1. Open **Get Data -> Blank Query -> Advanced Editor**.\n"
                "2. Paste `insightflow_powerbi_connector.m` and duplicate the query for each table.\n"
            ),
        )

    buf.seek(0)
    return buf.read()
