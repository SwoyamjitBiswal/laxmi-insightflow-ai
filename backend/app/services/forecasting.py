"""ML Demand Forecasting Engine for InsightFlow AI."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any
import uuid

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.linear_model import Ridge

from ..db import db_session

FEATURE_COLUMNS = [
    "trend_idx",
    "dow_sin",
    "dow_cos",
    "is_weekend",
    "dom_sin",
    "dom_cos",
    "lag_1",
    "lag_7",
    "rolling_mean_7",
    "rolling_mean_14",
    "rolling_std_7",
]


def _build_feature_row(
    dt: pd.Timestamp,
    trend_idx: int,
    history: list[float],
) -> dict[str, float]:
    dow = dt.weekday()
    dom = dt.day
    lag_1 = history[-1] if len(history) >= 1 else 0.0
    lag_7 = history[-7] if len(history) >= 7 else float(np.mean(history))
    recent_7 = history[-7:] if len(history) >= 1 else [0.0]
    recent_14 = history[-14:] if len(history) >= 1 else [0.0]
    return {
        "trend_idx": float(trend_idx),
        "dow_sin": float(np.sin(2.0 * np.pi * dow / 7.0)),
        "dow_cos": float(np.cos(2.0 * np.pi * dow / 7.0)),
        "is_weekend": 1.0 if dow >= 5 else 0.0,
        "dom_sin": float(np.sin(2.0 * np.pi * dom / 31.0)),
        "dom_cos": float(np.cos(2.0 * np.pi * dom / 31.0)),
        "lag_1": float(lag_1),
        "lag_7": float(lag_7),
        "rolling_mean_7": float(np.mean(recent_7)),
        "rolling_mean_14": float(np.mean(recent_14)),
        "rolling_std_7": float(np.std(recent_7)),
    }


def _build_training_matrix(dates: pd.DatetimeIndex, y: np.ndarray) -> pd.DataFrame:
    rows = []
    hist: list[float] = []
    for idx, (dt, val) in enumerate(zip(dates, y)):
        if idx >= 14:
            rows.append(_build_feature_row(dt, idx, hist))
        hist.append(float(val))
    return pd.DataFrame(rows, columns=FEATURE_COLUMNS)


def _forecast_single_series(
    dates: pd.DatetimeIndex,
    values: np.ndarray,
    horizon_days: int,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Train ensemble ML model on a single daily SKU demand series and forecast forward."""
    n = len(values)
    last_date = dates[-1]

    # Short-history fallback (< 28 days) with simple holdout backtest if >= 10 days
    if n < 28:
        dow_means: dict[int, list[float]] = {}
        for dt, v in zip(dates, values):
            dow_means.setdefault(dt.weekday(), []).append(float(v))
        overall_mean = float(np.mean(values))
        std_val = float(np.std(values)) if n > 1 else max(1.0, overall_mean * 0.2)

        if n >= 10:
            split = max(3, n // 4)
            train_d, train_v = dates[:-split], values[:-split]
            val_d, val_v = dates[-split:], values[-split:]
            bt_means: dict[int, list[float]] = {}
            for dt, v in zip(train_d, train_v):
                bt_means.setdefault(dt.weekday(), []).append(float(v))
            bt_fallback = float(np.mean(train_v))
            bt_preds = np.array(
                [float(np.mean(bt_means.get(dt.weekday(), [bt_fallback]))) for dt in val_d]
            )
            res = val_v - bt_preds
            mae_short = float(np.mean(np.abs(res)))
            rmse_short = float(np.sqrt(np.mean(res**2)))
            nz = val_v > 0
            mape_short = float(np.mean(np.abs(res[nz]) / val_v[nz]) * 100.0) if np.any(nz) else 0.0
            wmape_short = float(np.sum(np.abs(res)) / max(float(np.sum(val_v)), 1e-6) * 100.0)
        else:
            mae_short = std_val * 0.8
            rmse_short = std_val
            mape_short = min(45.0, (std_val / max(overall_mean, 1.0)) * 100.0)
            wmape_short = mape_short

        preds = []
        for step in range(1, horizon_days + 1):
            f_dt = last_date + timedelta(days=step)
            base = float(np.mean(dow_means.get(f_dt.weekday(), [overall_mean])))
            pred = max(0.0, base)
            band = 1.96 * std_val * np.sqrt(1.0 + 0.025 * step)
            preds.append(
                {
                    "forecast_date": f_dt.strftime("%Y-%m-%d"),
                    "predicted_units": round(pred, 2),
                    "lower_bound": round(max(0.0, pred - band), 2),
                    "upper_bound": round(pred + band, 2),
                }
            )
        metrics = {
            "model_name": "Seasonal-Baseline",
            "mape": round(min(99.9, mape_short), 2),
            "wmape": round(min(99.9, wmape_short), 2),
            "rmse": round(rmse_short, 2),
            "mae": round(mae_short, 2),
        }
        return preds, metrics

    X_all = _build_training_matrix(dates, values)
    y_all = values[14:]

    val_size = max(7, min(21, len(y_all) // 5))
    split_idx = len(y_all) - val_size

    X_train, y_train = X_all.iloc[:split_idx], y_all[:split_idx]
    X_val, y_val = X_all.iloc[split_idx:], y_all[split_idx:]

    gb_model = HistGradientBoostingRegressor(
        max_iter=120,
        max_depth=4,
        learning_rate=0.06,
        min_samples_leaf=5,
        random_state=42,
    )
    ridge_model = Ridge(alpha=5.0)

    gb_model.fit(X_train, y_train)
    ridge_model.fit(X_train, y_train)

    val_pred = 0.65 * gb_model.predict(X_val) + 0.35 * ridge_model.predict(X_val)
    val_pred = np.clip(val_pred, 0.0, None)

    residuals = y_val - val_pred
    mae = float(np.mean(np.abs(residuals)))
    rmse = float(np.sqrt(np.mean(residuals**2)))
    non_zero = y_val > 0
    if np.any(non_zero):
        mape = float(np.mean(np.abs(residuals[non_zero]) / y_val[non_zero]) * 100.0)
    else:
        mape = 0.0
    wmape = float(np.sum(np.abs(residuals)) / max(float(np.sum(np.abs(y_val))), 1e-6) * 100.0)

    residual_std = float(np.std(residuals)) if len(residuals) > 2 else max(1.0, rmse)
    residual_std = max(residual_std, float(np.mean(values)) * 0.08, 0.5)

    # Retrain on 100% of available history for forward predictions
    gb_model.fit(X_all, y_all)
    ridge_model.fit(X_all, y_all)

    history = [float(v) for v in values]
    preds = []
    for step in range(1, horizon_days + 1):
        f_dt = last_date + timedelta(days=step)
        feat = _build_feature_row(f_dt, n + step - 1, history)
        X_step = pd.DataFrame([feat], columns=FEATURE_COLUMNS)
        pred_val = 0.65 * float(gb_model.predict(X_step)[0]) + 0.35 * float(ridge_model.predict(X_step)[0])
        pred_val = max(0.0, pred_val)
        history.append(pred_val)

        band = 1.96 * residual_std * np.sqrt(1.0 + 0.02 * step)
        preds.append(
            {
                "forecast_date": f_dt.strftime("%Y-%m-%d"),
                "predicted_units": round(pred_val, 2),
                "lower_bound": round(max(0.0, pred_val - band), 2),
                "upper_bound": round(pred_val + band, 2),
            }
        )

    metrics = {
        "model_name": "HGBR+Ridge Ensemble",
        "mape": round(min(99.9, mape), 2),
        "wmape": round(min(99.9, wmape), 2),
        "rmse": round(rmse, 2),
        "mae": round(mae, 2),
    }
    return preds, metrics


def run_demand_forecasting(
    dataset_id: str,
    horizon_days: int = 30,
    lead_time_days: int = 7,
    db_path: str | None = None,
) -> dict[str, Any]:
    """Generate ML forecasts for every SKU in a dataset and store them in fact_forecasts."""
    horizon_days = max(7, min(90, int(horizon_days)))

    with db_session(db_path) as conn:
        sales_rows = conn.execute(
            """
            SELECT sale_date, sku, product_name, category, units_sold, unit_price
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

    if not sales_rows:
        raise ValueError(f"No sales records found for dataset {dataset_id}.")

    sales_df = pd.DataFrame([dict(r) for r in sales_rows])
    sales_df["sale_date"] = pd.to_datetime(sales_df["sale_date"])
    prod_map = {r["sku"]: dict(r) for r in prod_rows}

    full_dates = pd.date_range(sales_df["sale_date"].min(), sales_df["sale_date"].max(), freq="D")
    now_iso = datetime.now(timezone.utc).isoformat()

    forecast_records: list[tuple] = []
    sku_summaries: list[dict[str, Any]] = []
    product_updates: list[tuple] = []

    for sku, grp in sales_df.groupby("sku"):
        daily = grp.groupby("sale_date")["units_sold"].sum().reindex(full_dates, fill_value=0.0)
        preds, metrics = _forecast_single_series(full_dates, daily.values.astype(float), horizon_days)

        prod = prod_map.get(sku, {})
        unit_price = float(prod.get("unit_price") or grp["unit_price"].mean())
        product_name = str(prod.get("product_name") or grp["product_name"].iloc[-1])
        category = str(prod.get("category") or grp["category"].iloc[-1])
        current_stock = int(prod.get("current_stock") or 0)
        safety_stock = int(prod.get("safety_stock") or 0)

        for p in preds:
            pred_rev = round(p["predicted_units"] * unit_price, 2)
            forecast_records.append(
                (
                    dataset_id,
                    sku,
                    product_name,
                    category,
                    p["forecast_date"],
                    p["predicted_units"],
                    p["lower_bound"],
                    p["upper_bound"],
                    pred_rev,
                    metrics["model_name"],
                    metrics["mape"],
                    metrics["wmape"],
                    metrics["rmse"],
                    metrics["mae"],
                    now_iso,
                )
            )

        next_30_units = sum(p["predicted_units"] for p in preds[: min(30, len(preds))])
        forecast_daily_avg = next_30_units / min(30, len(preds))
        doi = round(current_stock / max(forecast_daily_avg, 0.01), 1)
        std_daily = float(daily.std()) if len(daily) > 1 else max(1.0, forecast_daily_avg * 0.2)
        safety_stock = int(np.ceil(1.65 * max(std_daily, 1.0) * np.sqrt(lead_time_days)))
        reorder_point = int(np.ceil(forecast_daily_avg * lead_time_days + safety_stock))
        target_cover = int(np.ceil(forecast_daily_avg * 21 + safety_stock))
        rec_order = max(0, target_cover - current_stock) if current_stock <= reorder_point else 0

        product_updates.append(
            (
                round(forecast_daily_avg, 2),
                doi,
                safety_stock,
                reorder_point,
                rec_order,
                dataset_id,
                sku,
            )
        )

        sku_summaries.append(
            {
                "sku": sku,
                "product_name": product_name,
                "category": category,
                "forecast_horizon_units": round(sum(p["predicted_units"] for p in preds), 1),
                "forecast_horizon_revenue": round(sum(p["predicted_units"] * unit_price for p in preds), 2),
                "avg_daily_forecast": round(forecast_daily_avg, 2),
                "current_stock": current_stock,
                "days_of_inventory": doi,
                "safety_stock": safety_stock,
                "reorder_point": reorder_point,
                "recommended_order_qty": rec_order,
                **metrics,
            }
        )

    with db_session(db_path) as conn:
        conn.execute("DELETE FROM fact_forecasts WHERE dataset_id = ?", (dataset_id,))
        conn.executemany(
            """
            INSERT INTO fact_forecasts (
                dataset_id, sku, product_name, category, forecast_date,
                predicted_units, lower_bound, upper_bound, predicted_revenue,
                model_name, mape, wmape, rmse, mae, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            forecast_records,
        )
        conn.executemany(
            """
            UPDATE dim_products
            SET avg_daily_demand = ?,
                days_of_inventory = ?,
                safety_stock = ?,
                reorder_point = ?,
                recommended_order_qty = ?
            WHERE dataset_id = ? AND sku = ?
            """,
            product_updates,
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
                "ml_demand_forecasting",
                "success",
                len(sales_df),
                len(forecast_records),
                0,
                0,
                0,
                f"Forecasted {len(sku_summaries)} SKUs for {horizon_days} days",
                now_iso,
            ),
        )

    avg_mape = round(float(np.mean([s["mape"] for s in sku_summaries])), 2) if sku_summaries else 0.0
    avg_wmape = round(float(np.mean([s["wmape"] for s in sku_summaries])), 2) if sku_summaries else 0.0
    avg_mae = round(float(np.mean([s["mae"] for s in sku_summaries])), 2) if sku_summaries else 0.0
    total_pred_rev = round(sum(s["forecast_horizon_revenue"] for s in sku_summaries), 2)

    return {
        "dataset_id": dataset_id,
        "horizon_days": horizon_days,
        "skus_forecasted": len(sku_summaries),
        "avg_mape": avg_mape,
        "avg_wmape": avg_wmape,
        "avg_mae": avg_mae,
        "total_forecast_revenue": total_pred_rev,
        "sku_summaries": sorted(sku_summaries, key=lambda x: x["forecast_horizon_revenue"], reverse=True),
    }
