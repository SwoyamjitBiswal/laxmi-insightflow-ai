"""Multi-signal Anomaly Detection Engine for Laxmi InsightFlow AI."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
import uuid

import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest

from ..db import db_session


def _severity_from_z(abs_z: float, impact_val: float) -> str:
    if abs_z >= 3.4 or impact_val >= 600:
        return "critical"
    if abs_z >= 2.6 or impact_val >= 250:
        return "high"
    return "medium"


def run_anomaly_detection(
    dataset_id: str,
    z_threshold: float = 2.2,
    currency_symbol: str = "₹",
    db_path: str | None = None,
) -> dict[str, Any]:
    """Detect demand, loss/margin, stockout, and overstock anomalies across SKUs."""
    with db_session(db_path) as conn:
        sales_rows = conn.execute(
            """
            SELECT sale_date, sku, product_name, category, units_sold,
                   unit_price, unit_cost, revenue, gross_profit,
                   gross_margin_pct, stock_on_hand
            FROM fact_sales
            WHERE dataset_id = ?
            ORDER BY sale_date ASC
            """,
            (dataset_id,),
        ).fetchall()
        prod_rows = conn.execute(
            "SELECT * FROM dim_products WHERE dataset_id = ?",
            (dataset_id,),
        ).fetchall()
        prev_anoms = conn.execute(
            "SELECT event_date, sku, anomaly_type, status, resolution_note FROM fact_anomalies WHERE dataset_id = ?",
            (dataset_id,),
        ).fetchall()

    if not sales_rows:
        raise ValueError(f"No sales records found for dataset {dataset_id}.")

    prev_status_map = {
        (r["event_date"], r["sku"], r["anomaly_type"]): (r["status"], r["resolution_note"])
        for r in prev_anoms
    }

    df = pd.DataFrame([dict(r) for r in sales_rows])
    products = [dict(r) for r in prod_rows]
    now_iso = datetime.now(timezone.utc).isoformat()
    latest_date = str(df["sale_date"].max())
    cur = currency_symbol or "₹"

    anomalies: list[dict[str, Any]] = []
    seen_keys: set[tuple[str, str, str]] = set()

    # 1. Per-SKU checks: Loss sales (works on any history length) + Time-series Spike/Drop (>= 10 days)
    for sku, grp in df.groupby("sku"):
        daily = (
            grp.groupby("sale_date", as_index=False)
            .agg(
                product_name=("product_name", "last"),
                category=("category", "last"),
                units_sold=("units_sold", "sum"),
                revenue=("revenue", "sum"),
                gross_profit=("gross_profit", "sum"),
                unit_price=("unit_price", "mean"),
                unit_cost=("unit_cost", "mean"),
                gross_margin_pct=("gross_margin_pct", "mean"),
            )
            .sort_values("sale_date")
            .reset_index(drop=True)
        )

        # Always catch direct selling-at-a-loss rows even for 1-9 days of data
        loss_days = daily[daily["gross_profit"] < 0]
        if not loss_days.empty:
            worst = loss_days.sort_values("gross_profit").iloc[0]
            loss_amt = abs(float(worst["gross_profit"]))
            key = (str(worst["sale_date"]), str(sku), "margin_anomaly")
            seen_keys.add(key)
            anomalies.append(
                {
                    "event_date": str(worst["sale_date"]),
                    "sku": str(sku),
                    "product_name": str(worst["product_name"]),
                    "category": str(worst["category"]),
                    "anomaly_type": "margin_anomaly",
                    "severity": "critical" if loss_amt >= 500 else "high",
                    "metric_name": "gross_margin_pct",
                    "observed_value": round(float(worst["gross_margin_pct"]), 1),
                    "expected_value": 20.0,
                    "deviation_pct": round(float(worst["gross_margin_pct"]) - 20.0, 1),
                    "z_score": -3.0,
                    "impact_usd": round(loss_amt, 2),
                    "summary": (
                        f"{worst['product_name']} was sold at a loss ({cur}{worst['unit_price']:,.2f} selling price vs "
                        f"{cur}{worst['unit_cost']:,.2f} cost), losing {cur}{loss_amt:,.0f}."
                    ),
                    "recommended_action": (
                        "Increase selling price above your cost price or check if excessive discount was given."
                    ),
                }
            )

        if len(daily) < 10:
            continue

        # Rolling baseline shifted by 1 day so the anomaly itself doesn't inflate its own baseline
        rolling_mean = daily["units_sold"].shift(1).rolling(14, min_periods=5).mean()
        rolling_std = daily["units_sold"].shift(1).rolling(14, min_periods=5).std()
        fallback_std = max(float(daily["units_sold"].std()), float(daily["units_sold"].mean()) * 0.12, 1.0)
        rolling_std = rolling_std.fillna(fallback_std).clip(lower=max(1.0, fallback_std * 0.4))
        rolling_mean = rolling_mean.fillna(daily["units_sold"].median())

        daily["expected_units"] = rolling_mean
        daily["z_score"] = (daily["units_sold"] - rolling_mean) / rolling_std

        iso_flags = np.ones(len(daily), dtype=int)
        if len(daily) >= 20:
            iso_features = daily[["units_sold", "revenue", "gross_margin_pct", "unit_price"]].fillna(0.0)
            iso = IsolationForest(contamination=0.04, random_state=42)
            iso_flags = iso.fit_predict(iso_features)

        median_margin = float(daily["gross_margin_pct"].median())
        median_price = float(daily["unit_price"].median())

        for idx, row in daily.iterrows():
            z = float(row["z_score"])
            expected_u = max(0.1, float(row["expected_units"]))
            obs_u = float(row["units_sold"])
            dev_pct = ((obs_u - expected_u) / expected_u) * 100.0
            impact = abs(obs_u - expected_u) * median_price

            margin_drop = median_margin - float(row["gross_margin_pct"])
            if margin_drop >= 10.0 and row["revenue"] > 0:
                key = (str(row["sale_date"]), str(sku), "margin_anomaly")
                if key not in seen_keys:
                    seen_keys.add(key)
                    margin_impact = abs(margin_drop / 100.0) * float(row["revenue"])
                    anomalies.append(
                        {
                            "event_date": str(row["sale_date"]),
                            "sku": str(sku),
                            "product_name": str(row["product_name"]),
                            "category": str(row["category"]),
                            "anomaly_type": "margin_anomaly",
                            "severity": "critical" if margin_drop >= 18.0 else "high",
                            "metric_name": "gross_margin_pct",
                            "observed_value": round(float(row["gross_margin_pct"]), 2),
                            "expected_value": round(median_margin, 2),
                            "deviation_pct": round(-margin_drop, 1),
                            "z_score": round(z, 2),
                            "impact_usd": round(margin_impact, 2),
                            "summary": (
                                f"Profit margin on {row['product_name']} fell to {row['gross_margin_pct']:.1f}% "
                                f"(normal is {median_margin:.1f}%; sold at {cur}{row['unit_price']:.2f} vs {cur}{median_price:.2f})."
                            ),
                            "recommended_action": (
                                "Check billing discounts or supplier cost increase to stop profit loss."
                            ),
                        }
                    )

            is_stat_outlier = abs(z) >= z_threshold
            is_iso_extreme = iso_flags[idx] == -1 and abs(z) >= 1.85
            if is_stat_outlier or is_iso_extreme:
                a_type = "demand_spike" if z > 0 else "demand_drop"
                key = (str(row["sale_date"]), str(sku), a_type)
                if key in seen_keys:
                    continue
                seen_keys.add(key)

                if a_type == "demand_spike":
                    summary = (
                        f"Sudden sales jump on {row['product_name']}: {obs_u:.0f} units sold vs "
                        f"usual ~{expected_u:.1f} units (+{dev_pct:.0f}%)."
                    )
                    action = (
                        "Check if this is festival/bulk demand and arrange extra stock early so you do not run out."
                    )
                else:
                    summary = (
                        f"Sudden sales drop on {row['product_name']}: only {obs_u:.0f} units sold vs "
                        f"usual ~{expected_u:.1f} units ({dev_pct:.0f}%)."
                    )
                    action = (
                        "Check if stock was unavailable on the shelf, damaged, or if customers shifted to another item."
                    )

                anomalies.append(
                    {
                        "event_date": str(row["sale_date"]),
                        "sku": str(sku),
                        "product_name": str(row["product_name"]),
                        "category": str(row["category"]),
                        "anomaly_type": a_type,
                        "severity": _severity_from_z(abs(z), impact),
                        "metric_name": "units_sold",
                        "observed_value": round(obs_u, 2),
                        "expected_value": round(expected_u, 2),
                        "deviation_pct": round(dev_pct, 1),
                        "z_score": round(z, 2),
                        "impact_usd": round(impact, 2),
                        "summary": summary,
                        "recommended_action": action,
                    }
                )

    # 2. Inventory health anomalies (Stockout risk & Overstock stagnation)
    for prod in products:
        doi = float(prod["days_of_inventory"])
        stock = int(prod["current_stock"])
        rop = int(prod["reorder_point"])
        avg_d = float(prod["avg_daily_demand"])
        unit_price = float(prod["unit_price"])
        unit_cost = float(prod["unit_cost"])

        if (doi <= 7.0 or stock <= rop) and avg_d > 0:
            impact_at_risk = max(0.0, (14.0 - doi) * avg_d * unit_price)
            severity = "critical" if doi <= 4.0 else "high"
            order_qty = max(1, int(prod["recommended_order_qty"]))
            anomalies.append(
                {
                    "event_date": latest_date,
                    "sku": prod["sku"],
                    "product_name": prod["product_name"],
                    "category": prod["category"],
                    "anomaly_type": "stockout_risk",
                    "severity": severity,
                    "metric_name": "days_of_inventory",
                    "observed_value": round(doi, 1),
                    "expected_value": 14.0,
                    "deviation_pct": round(((doi - 14.0) / 14.0) * 100.0, 1),
                    "z_score": -3.1 if doi <= 4.0 else -2.4,
                    "impact_usd": round(impact_at_risk, 2),
                    "summary": (
                        f"Low stock warning for {prod['product_name']}: only {stock} units left "
                        f"(enough for {doi:.1f} days; minimum safe level is {rop} units)."
                    ),
                    "recommended_action": (
                        f"Order {order_qty} units from your supplier right away to avoid lost sales."
                    ),
                }
            )
        elif doi >= 45.0 and stock > 50:
            excess_units = max(0, int(stock - avg_d * 21))
            tied_capital = excess_units * unit_cost
            anomalies.append(
                {
                    "event_date": latest_date,
                    "sku": prod["sku"],
                    "product_name": prod["product_name"],
                    "category": prod["category"],
                    "anomaly_type": "overstock_stagnation",
                    "severity": "high" if tied_capital >= 5000 else "medium",
                    "metric_name": "days_of_inventory",
                    "observed_value": round(doi, 1),
                    "expected_value": 21.0,
                    "deviation_pct": round(((doi - 21.0) / 21.0) * 100.0, 1),
                    "z_score": 2.8,
                    "impact_usd": round(tied_capital, 2),
                    "summary": (
                        f"Too much slow stock on {prod['product_name']}: {stock} units sitting ({doi:.1f} days of stock), "
                        f"locking up {cur}{tied_capital:,.0f} in cash."
                    ),
                    "recommended_action": (
                        "Stop ordering more for now; offer a combo or small discount to turn extra stock back into cash."
                    ),
                }
            )

    severity_rank = {"critical": 0, "high": 1, "medium": 2}
    for a in anomalies:
        key = (a["event_date"], a["sku"], a["anomaly_type"])
        prev_st, prev_note = prev_status_map.get(key, ("open", ""))
        a["status"] = prev_st
        a["resolution_note"] = prev_note
        a["reason_summary"] = (
            f"{a['summary']} (Baseline: {a['expected_value']} vs Actual: {a['observed_value']}, "
            f"Est. value: {cur}{a['impact_usd']:,.0f})"
        )

    anomalies.sort(key=lambda a: (severity_rank.get(a["severity"], 3), -a["impact_usd"], a["event_date"]))

    with db_session(db_path) as conn:
        conn.execute("DELETE FROM fact_anomalies WHERE dataset_id = ?", (dataset_id,))
        conn.executemany(
            """
            INSERT INTO fact_anomalies (
                dataset_id, detected_at, event_date, sku, product_name, category,
                anomaly_type, severity, metric_name, observed_value, expected_value,
                deviation_pct, z_score, impact_usd, summary, recommended_action,
                status, resolution_note
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    dataset_id,
                    now_iso,
                    a["event_date"],
                    a["sku"],
                    a["product_name"],
                    a["category"],
                    a["anomaly_type"],
                    a["severity"],
                    a["metric_name"],
                    a["observed_value"],
                    a["expected_value"],
                    a["deviation_pct"],
                    a["z_score"],
                    a["impact_usd"],
                    a["summary"],
                    a["recommended_action"],
                    a["status"],
                    a["resolution_note"],
                )
                for a in anomalies
            ],
        )
        conn.execute(
            """
            INSERT INTO pipeline_runs (
                id, dataset_id, stage, status, rows_processed, rows_cleaned,
                nulls_imputed, duplicates_removed, duration_ms, details, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                f"run-{uuid.uuid4().hex[:8]}",
                dataset_id,
                "anomaly_detection",
                "success",
                len(df),
                len(anomalies),
                0,
                0,
                0,
                f"Detected {len(anomalies)} alerts across {df['sku'].nunique()} items",
                now_iso,
            ),
        )

    counts = {
        "total": len(anomalies),
        "critical": sum(1 for a in anomalies if a["severity"] == "critical"),
        "high": sum(1 for a in anomalies if a["severity"] == "high"),
        "medium": sum(1 for a in anomalies if a["severity"] == "medium"),
        "total_impact_usd": round(sum(a["impact_usd"] for a in anomalies), 2),
    }
    return {"dataset_id": dataset_id, **counts, "anomalies": anomalies}
