"""Data Engineering & ETL Pipeline for InsightFlow AI."""

from __future__ import annotations

from datetime import datetime, timezone
import io
import json
import re
import time
from typing import Any
import uuid

import numpy as np
import pandas as pd

from ..db import db_session

COLUMN_SYNONYMS: dict[str, list[str]] = {
    "date": ["date", "sale_date", "order_date", "transaction_date", "invoice_date", "day", "period"],
    "sku": ["sku", "item_code", "product_id", "item_id", "code", "product_code"],
    "product_name": ["product_name", "product", "item_name", "description", "title", "item"],
    "category": ["category", "department", "product_category", "segment", "group"],
    "units_sold": ["units_sold", "quantity", "qty", "units", "volume", "sold_qty", "demand"],
    "unit_price": ["unit_price", "price", "selling_price", "rate", "mrp"],
    "revenue": ["revenue", "sales", "total_sales", "amount", "net_sales", "gross_sales"],
    "unit_cost": ["unit_cost", "cost", "cost_price", "cogs_per_unit", "purchase_price"],
    "stock_on_hand": ["stock_on_hand", "stock", "inventory", "qty_on_hand", "closing_stock", "available_stock"],
    "region": ["region", "store", "branch", "location", "warehouse", "territory"],
    "channel": ["channel", "sales_channel", "platform", "source"],
}


def parse_uploaded_file(filename: str, content: bytes) -> pd.DataFrame:
    """Parse CSV or Excel bytes into a raw pandas DataFrame."""
    lower = filename.lower()
    if lower.endswith(".csv"):
        for encoding in ("utf-8-sig", "utf-8", "latin-1"):
            try:
                return pd.read_csv(io.BytesIO(content), encoding=encoding)
            except UnicodeDecodeError:
                continue
        raise ValueError("Unable to decode CSV file. Please save as UTF-8.")
    if lower.endswith((".xlsx", ".xls")):
        return pd.read_excel(io.BytesIO(content))
    raise ValueError("Unsupported file format. Upload a .csv, .xlsx, or .xls file.")


def suggest_column_mapping(columns: list[str]) -> dict[str, str | None]:
    """Auto-detect standard InsightFlow schema fields from arbitrary user column names."""
    normalized = {col.strip().lower().replace(" ", "_").replace("-", "_"): col for col in columns}
    mapping: dict[str, str | None] = {}

    for target, candidates in COLUMN_SYNONYMS.items():
        matched: str | None = None
        for cand in candidates:
            if cand in normalized:
                matched = normalized[cand]
                break
        if matched is None:
            for norm_col, orig_col in normalized.items():
                if any(cand in norm_col for cand in candidates):
                    matched = orig_col
                    break
        mapping[target] = matched

    return mapping


FOOTER_MARKER_RE = re.compile(
    r"^\s*(grand\s*total|sub\s*-?\s*total|total|summary|sum|average|avg|---+|===+)\s*:?\s*$",
    re.IGNORECASE,
)


def _drop_blank_and_summary_rows(raw_df: pd.DataFrame) -> tuple[pd.DataFrame, int]:
    """Remove completely blank rows and trailing/inline summary total rows."""
    non_blank = raw_df.dropna(how="all").copy()
    if non_blank.empty:
        return non_blank, len(raw_df)

    # Check text-like columns (first 3 columns) for summary/total markers
    check_cols = list(non_blank.columns[:3])
    is_footer = pd.Series(False, index=non_blank.index)
    for col in check_cols:
        col_str = non_blank[col].fillna("").astype(str).str.strip()
        is_footer = is_footer | col_str.str.match(FOOTER_MARKER_RE)

    cleaned = non_blank.loc[~is_footer].reset_index(drop=True)
    skipped = len(raw_df) - len(cleaned)
    return cleaned, skipped


def _parse_mixed_dates(series: pd.Series) -> pd.Series:
    """Parse mixed YYYY-MM-DD, DD/MM/YYYY, MM/DD/YYYY, and Excel serial dates."""
    if pd.api.types.is_datetime64_any_dtype(series):
        return pd.to_datetime(series, errors="coerce")

    orig_index = series.index
    s = series.reset_index(drop=True)
    result = pd.Series(pd.NaT, index=s.index, dtype="datetime64[ns]")

    # 1. Excel serial numeric dates (e.g., 45658 or 45658.0)
    num_vals = pd.to_numeric(s, errors="coerce")
    excel_mask = num_vals.notna() & (num_vals >= 25000) & (num_vals <= 70000)
    if excel_mask.any():
        result.loc[excel_mask] = pd.to_datetime(
            num_vals.loc[excel_mask], unit="D", origin="1899-12-30", errors="coerce"
        ).to_numpy()

    # 2. Remaining string values: ISO YYYY-MM-DD first, then day-first DD/MM/YYYY, then mixed fallback
    rem_mask = result.isna()
    if rem_mask.any():
        str_vals = s.loc[rem_mask].astype(str).str.strip()
        iso_mask = str_vals.str.match(r"^\d{4}[-/]\d{1,2}[-/]\d{1,2}")
        if iso_mask.any():
            parsed_iso = pd.to_datetime(str_vals.loc[iso_mask], format="mixed", dayfirst=False, errors="coerce")
            result.loc[parsed_iso.index] = parsed_iso.to_numpy()

        still_mask = result.isna()
        if still_mask.any():
            rem_str = s.loc[still_mask].astype(str).str.strip()
            parsed_df = pd.to_datetime(rem_str, format="mixed", dayfirst=True, errors="coerce")
            result.loc[parsed_df.index] = parsed_df.to_numpy()

    result.index = orig_index
    return result


def _clean_numeric(series: pd.Series, default: float = 0.0) -> tuple[pd.Series, int, int]:
    """Coerce currency/comma-formatted numbers to float, tracking nulls and negative values."""
    cleaned = (
        series.astype(str)
        .str.replace(r"[,$€£₹\s]", "", regex=True)
        .replace({"": np.nan, "nan": np.nan, "None": np.nan, "null": np.nan, "N/A": np.nan, "-": np.nan})
    )
    numeric = pd.to_numeric(cleaned, errors="coerce")
    null_count = int(numeric.isna().sum())
    neg_count = int((numeric.dropna() < 0).sum())
    return numeric.fillna(default), null_count, neg_count


def inspect_data_quality(raw_df: pd.DataFrame, mapping: dict[str, str | None]) -> dict[str, Any]:
    """Assess pre-commit data quality and generate plain-English warnings for UploadTab."""
    total_rows = len(raw_df)
    cleaned_df, footer_skipped = _drop_blank_and_summary_rows(raw_df)
    warnings: list[str] = []

    if footer_skipped > 0:
        warnings.append(f"Detected and will skip {footer_skipped} blank or summary footer row(s) (e.g., Total).")

    invalid_dates = 0
    if mapping.get("date") and mapping["date"] in cleaned_df.columns:
        parsed = _parse_mixed_dates(cleaned_df[mapping["date"]])
        invalid_dates = int(parsed.isna().sum())
        if invalid_dates > 0:
            warnings.append(f"{invalid_dates} row(s) have invalid or unparseable dates and will be dropped.")
    else:
        warnings.append("No Date column auto-detected — please map the Sale/Order Date column below.")

    returns_rows = 0
    if mapping.get("units_sold") and mapping["units_sold"] in cleaned_df.columns:
        _, _, neg_u = _clean_numeric(cleaned_df[mapping["units_sold"]], default=1.0)
        returns_rows += neg_u
    if mapping.get("revenue") and mapping["revenue"] in cleaned_df.columns:
        _, _, neg_r = _clean_numeric(cleaned_df[mapping["revenue"]], default=0.0)
        returns_rows = max(returns_rows, neg_r)

    if returns_rows > 0:
        warnings.append(
            f"Detected {returns_rows} negative return/refund row(s); units will be clamped >= 0 for demand forecasting."
        )

    dup_rows = int(cleaned_df.duplicated().sum())
    if dup_rows > 0:
        warnings.append(f"Found {dup_rows} duplicate row(s) that will be deduplicated automatically.")

    usable = max(0, len(cleaned_df) - invalid_dates)
    completeness = round(max(0.0, min(100.0, 100.0 * usable / max(total_rows, 1))), 1)
    grade = "Excellent" if completeness >= 95 else "Good" if completeness >= 85 else "Needs Review"

    return {
        "raw_rows": int(total_rows),
        "usable_rows": int(usable),
        "footer_rows_skipped": int(footer_skipped),
        "invalid_dates": int(invalid_dates),
        "returns_rows_detected": int(returns_rows),
        "duplicate_rows_detected": int(dup_rows),
        "completeness_score": completeness,
        "quality_grade": grade,
        "warnings": warnings,
    }


def run_etl_pipeline(
    raw_df: pd.DataFrame,
    dataset_name: str,
    source_type: str = "csv_upload",
    column_mapping: dict[str, str | None] | None = None,
    dataset_id: str | None = None,
    owner_user_id: str = "usr-demo",
    lead_time_days: int = 7,
    db_path: str | None = None,
) -> dict[str, Any]:
    """Clean, enrich, classify, and persist an uploaded dataset into the SQLite star schema."""
    started = time.perf_counter()
    if raw_df.empty:
        raise ValueError("Uploaded dataset contains 0 rows.")

    raw_rows = len(raw_df)
    cleaned_raw, footer_rows_skipped = _drop_blank_and_summary_rows(raw_df)
    if cleaned_raw.empty:
        raise ValueError("Uploaded dataset contains no usable transaction rows after removing blank/summary lines.")

    auto_map = suggest_column_mapping(list(cleaned_raw.columns))
    if column_mapping:
        for k, v in column_mapping.items():
            if v:
                auto_map[k] = v

    if not auto_map.get("date"):
        raise ValueError("Could not detect a Date column. Please map the 'date' column.")
    if not auto_map.get("units_sold") and not auto_map.get("revenue"):
        raise ValueError("Dataset must include either a Units Sold / Quantity column or a Revenue column.")

    df = pd.DataFrame(index=cleaned_raw.index)
    nulls_imputed = 0
    returns_rows_detected = 0

    parsed_dates = _parse_mixed_dates(cleaned_raw[auto_map["date"]])
    invalid_dates = int(parsed_dates.isna().sum())
    df["sale_date"] = parsed_dates

    # Product & SKU resolution
    if auto_map.get("sku") and auto_map["sku"] in cleaned_raw.columns:
        df["sku"] = cleaned_raw[auto_map["sku"]].fillna("SKU-DEFAULT").astype(str).str.strip()
    elif auto_map.get("product_name") and auto_map["product_name"] in cleaned_raw.columns:
        df["sku"] = (
            cleaned_raw[auto_map["product_name"]]
            .astype(str)
            .str.strip()
            .str.upper()
            .str.replace(r"[^A-Z0-9]+", "-", regex=True)
            .str.strip("-")
            .str[:16]
        )
    else:
        df["sku"] = "SKU-DEFAULT"

    if auto_map.get("product_name") and auto_map["product_name"] in cleaned_raw.columns:
        df["product_name"] = cleaned_raw[auto_map["product_name"]].fillna("Unnamed Product").astype(str).str.strip()
    else:
        df["product_name"] = df["sku"]

    if auto_map.get("category") and auto_map["category"] in cleaned_raw.columns:
        cat_series = cleaned_raw[auto_map["category"]].fillna("General")
        nulls_imputed += int(cleaned_raw[auto_map["category"]].isna().sum())
        df["category"] = cat_series.astype(str).str.strip()
    else:
        df["category"] = "General"

    if auto_map.get("region") and auto_map["region"] in cleaned_raw.columns:
        df["region"] = cleaned_raw[auto_map["region"]].fillna("Main Store").astype(str).str.strip()
    else:
        df["region"] = "Main Store"

    if auto_map.get("channel") and auto_map["channel"] in cleaned_raw.columns:
        df["channel"] = cleaned_raw[auto_map["channel"]].fillna("Direct").astype(str).str.strip()
    else:
        df["channel"] = "Direct"

    # Drop rows with unparseable dates before numeric derivations
    df = df.dropna(subset=["sale_date"]).copy()
    valid_idx = df.index
    df["sale_date"] = df["sale_date"].dt.strftime("%Y-%m-%d")

    if auto_map.get("units_sold") and auto_map["units_sold"] in cleaned_raw.columns:
        units, n_u, neg_u = _clean_numeric(cleaned_raw.loc[valid_idx, auto_map["units_sold"]], default=1.0)
        nulls_imputed += n_u
        returns_rows_detected += neg_u
    else:
        units = pd.Series(1.0, index=valid_idx)

    units = units.clip(lower=0.0)
    df["units_sold"] = units

    if auto_map.get("unit_price") and auto_map["unit_price"] in cleaned_raw.columns:
        price, n_p, _ = _clean_numeric(cleaned_raw.loc[valid_idx, auto_map["unit_price"]], default=0.0)
        nulls_imputed += n_p
    else:
        price = pd.Series(0.0, index=valid_idx)

    if auto_map.get("revenue") and auto_map["revenue"] in cleaned_raw.columns:
        rev, n_r, neg_r = _clean_numeric(cleaned_raw.loc[valid_idx, auto_map["revenue"]], default=0.0)
        nulls_imputed += n_r
        returns_rows_detected = max(returns_rows_detected, neg_r)
        rev = rev.clip(lower=0.0)
        zero_price_mask = (price <= 0) & (df["units_sold"] > 0) & (rev > 0)
        price = price.where(~zero_price_mask, rev / df["units_sold"])
        revenue = rev.where(rev > 0, df["units_sold"] * price)
    else:
        revenue = df["units_sold"] * price

    df["unit_price"] = price.clip(lower=0.0).round(4)
    df["revenue"] = revenue.clip(lower=0.0).round(2)

    if auto_map.get("unit_cost") and auto_map["unit_cost"] in cleaned_raw.columns:
        cost, n_c, _ = _clean_numeric(cleaned_raw.loc[valid_idx, auto_map["unit_cost"]], default=0.0)
        nulls_imputed += n_c
        missing_cost = (cost <= 0) & (df["unit_price"] > 0)
        cost = cost.where(~missing_cost, df["unit_price"] * 0.62)
    else:
        cost = df["unit_price"] * 0.62
        nulls_imputed += len(df)

    df["unit_cost"] = cost.clip(lower=0.0).round(4)
    df["cogs"] = (df["units_sold"] * df["unit_cost"]).round(2)
    df["gross_profit"] = (df["revenue"] - df["cogs"]).round(2)
    df["gross_margin_pct"] = np.where(
        df["revenue"] > 0, ((df["gross_profit"] / df["revenue"]) * 100.0).round(2), 0.0
    )

    if auto_map.get("stock_on_hand") and auto_map["stock_on_hand"] in cleaned_raw.columns:
        stock, n_s, _ = _clean_numeric(cleaned_raw.loc[valid_idx, auto_map["stock_on_hand"]], default=100.0)
        nulls_imputed += n_s
        df["stock_on_hand"] = stock.clip(lower=0).round(0).astype(int)
    else:
        # Estimate realistic stock if dataset omits inventory column
        sku_avg = df.groupby("sku")["units_sold"].transform("mean").clip(lower=1.0)
        df["stock_on_hand"] = (sku_avg * 14).round(0).astype(int)
        nulls_imputed += len(df)

    # Deduplicate exact row duplicates
    before_dedup = len(df)
    df = df.drop_duplicates(subset=["sale_date", "sku", "region", "channel", "units_sold", "revenue"]).copy()
    duplicates_removed = before_dedup - len(df)

    if df.empty:
        raise ValueError("No valid rows remained after cleaning date and numeric fields.")

    # Build dim_products with ABC-XYZ & Inventory Replenishment intelligence
    df_sorted = df.sort_values("sale_date")
    daily_sku = df_sorted.groupby(["sku", "sale_date"], as_index=False)["units_sold"].sum()
    sku_stats = (
        daily_sku.groupby("sku")["units_sold"]
        .agg(avg_daily_demand="mean", std_daily_demand="std")
        .fillna(0.0)
        .reset_index()
    )

    prod_agg = (
        df_sorted.groupby("sku", as_index=False)
        .agg(
            product_name=("product_name", "last"),
            category=("category", "last"),
            unit_price=("unit_price", "mean"),
            unit_cost=("unit_cost", "mean"),
            current_stock=("stock_on_hand", "last"),
            total_revenue=("revenue", "sum"),
        )
        .merge(sku_stats, on="sku", how="left")
        .sort_values("total_revenue", ascending=False)
        .reset_index(drop=True)
    )

    total_rev_all = max(prod_agg["total_revenue"].sum(), 1e-6)
    prod_agg["cum_rev_share"] = prod_agg["total_revenue"].cumsum() / total_rev_all

    def _abc(share: float) -> str:
        if share <= 0.80:
            return "A"
        if share <= 0.95:
            return "B"
        return "C"

    def _xyz(avg_d: float, std_d: float) -> str:
        cv = std_d / max(avg_d, 1e-6)
        if cv <= 0.25:
            return "X"
        if cv <= 0.55:
            return "Y"
        return "Z"

    prod_agg["abc_class"] = prod_agg["cum_rev_share"].apply(_abc)
    prod_agg["xyz_class"] = [
        _xyz(a, s) for a, s in zip(prod_agg["avg_daily_demand"], prod_agg["std_daily_demand"])
    ]
    prod_agg["days_of_inventory"] = np.where(
        prod_agg["avg_daily_demand"] > 0,
        (prod_agg["current_stock"] / prod_agg["avg_daily_demand"]).round(1),
        999.0,
    )
    # 95% service level safety stock = 1.65 * std_dev * sqrt(lead_time)
    prod_agg["safety_stock"] = np.ceil(
        1.65 * prod_agg["std_daily_demand"].clip(lower=1.0) * np.sqrt(lead_time_days)
    ).astype(int)
    prod_agg["reorder_point"] = np.ceil(
        prod_agg["avg_daily_demand"] * lead_time_days + prod_agg["safety_stock"]
    ).astype(int)
    # Target 21 days of cover + safety stock when below reorder point or tight
    target_cover = np.ceil(prod_agg["avg_daily_demand"] * 21 + prod_agg["safety_stock"])
    prod_agg["recommended_order_qty"] = np.where(
        prod_agg["current_stock"] <= prod_agg["reorder_point"],
        np.maximum(0, target_cover - prod_agg["current_stock"]),
        0,
    ).astype(int)

    ds_id = dataset_id or f"ds-{uuid.uuid4().hex[:10]}"
    now_iso = datetime.now(timezone.utc).isoformat()
    completeness = round(max(0.0, min(100.0, 100.0 * (1.0 - (invalid_dates / max(raw_rows, 1))))), 2)

    with db_session(db_path) as conn:
        conn.execute("DELETE FROM datasets WHERE id = ?", (ds_id,))
        conn.execute(
            """
            INSERT INTO datasets (
                id, owner_user_id, name, source_type, row_count, sku_count, date_start, date_end, completeness_score, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                ds_id,
                owner_user_id,
                dataset_name,
                source_type,
                int(len(df)),
                int(len(prod_agg)),
                str(df["sale_date"].min()),
                str(df["sale_date"].max()),
                completeness,
                now_iso,
            ),
        )

        conn.executemany(
            """
            INSERT INTO dim_products (
                dataset_id, sku, product_name, category, unit_price, unit_cost,
                current_stock, abc_class, xyz_class, avg_daily_demand,
                days_of_inventory, reorder_point, safety_stock, recommended_order_qty
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    ds_id,
                    r["sku"],
                    r["product_name"],
                    r["category"],
                    round(float(r["unit_price"]), 2),
                    round(float(r["unit_cost"]), 2),
                    int(r["current_stock"]),
                    r["abc_class"],
                    r["xyz_class"],
                    round(float(r["avg_daily_demand"]), 2),
                    round(float(r["days_of_inventory"]), 1),
                    int(r["reorder_point"]),
                    int(r["safety_stock"]),
                    int(r["recommended_order_qty"]),
                )
                for _, r in prod_agg.iterrows()
            ],
        )

        conn.executemany(
            """
            INSERT INTO fact_sales (
                dataset_id, sale_date, sku, product_name, category, region, channel,
                units_sold, unit_price, unit_cost, revenue, cogs, gross_profit,
                gross_margin_pct, stock_on_hand
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    ds_id,
                    r["sale_date"],
                    r["sku"],
                    r["product_name"],
                    r["category"],
                    r["region"],
                    r["channel"],
                    round(float(r["units_sold"]), 2),
                    round(float(r["unit_price"]), 2),
                    round(float(r["unit_cost"]), 2),
                    round(float(r["revenue"]), 2),
                    round(float(r["cogs"]), 2),
                    round(float(r["gross_profit"]), 2),
                    round(float(r["gross_margin_pct"]), 2),
                    int(r["stock_on_hand"]),
                )
                for _, r in df.iterrows()
            ],
        )

        duration_ms = int((time.perf_counter() - started) * 1000)
        run_id = f"run-{uuid.uuid4().hex[:8]}"
        conn.execute(
            """
            INSERT INTO pipeline_runs (
                id, dataset_id, stage, status, rows_processed, rows_cleaned,
                nulls_imputed, duplicates_removed, duration_ms, details, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                run_id,
                ds_id,
                "ingest_clean_star_schema",
                "success",
                int(raw_rows),
                int(len(df)),
                int(nulls_imputed),
                int(duplicates_removed),
                duration_ms,
                json.dumps(
                    {
                        "mapping_used": auto_map,
                        "invalid_dates_dropped": invalid_dates,
                        "skus_classified": int(len(prod_agg)),
                    }
                ),
                now_iso,
            ),
        )

    warnings_list: list[str] = []
    if footer_rows_skipped > 0:
        warnings_list.append(f"Skipped {footer_rows_skipped} blank/summary footer row(s).")
    if invalid_dates > 0:
        warnings_list.append(f"Dropped {invalid_dates} row(s) with unparseable dates.")
    if returns_rows_detected > 0:
        warnings_list.append(f"Normalized {returns_rows_detected} negative return/refund row(s) to 0 demand.")
    if duplicates_removed > 0:
        warnings_list.append(f"Removed {duplicates_removed} duplicate transaction row(s).")

    return {
        "dataset_id": ds_id,
        "name": dataset_name,
        "rows_processed": int(raw_rows),
        "rows_cleaned": int(len(df)),
        "sku_count": int(len(prod_agg)),
        "date_start": str(df["sale_date"].min()),
        "date_end": str(df["sale_date"].max()),
        "completeness_score": completeness,
        "nulls_imputed": int(nulls_imputed),
        "duplicates_removed": int(duplicates_removed),
        "mapping_used": auto_map,
        "data_quality": {
            "completeness_score": completeness,
            "quality_grade": "Excellent" if completeness >= 95 else "Good" if completeness >= 85 else "Needs Review",
            "footer_rows_skipped": int(footer_rows_skipped),
            "invalid_dates_dropped": int(invalid_dates),
            "returns_rows_detected": int(returns_rows_detected),
            "duplicates_removed": int(duplicates_removed),
            "nulls_imputed": int(nulls_imputed),
            "warnings": warnings_list,
        },
    }
