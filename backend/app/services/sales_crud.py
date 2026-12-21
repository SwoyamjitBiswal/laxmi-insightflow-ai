"""Direct Sales & Inventory CRUD operations for Retail Shops, Distributors & SMEs."""

from __future__ import annotations

from datetime import datetime, timezone
import re
from typing import Any
import uuid

import numpy as np
import pandas as pd

from ..db import db_session


def _normalize_sku(sku: str | None, product_name: str) -> str:
    cleaned = (sku or "").strip().upper()
    if cleaned:
        return cleaned
    slug = re.sub(r"[^A-Z0-9]+", "-", product_name.strip().upper()).strip("-")
    return (slug[:14] or "ITEM") if slug else "ITEM-01"


def refresh_dataset_aggregates(
    dataset_id: str,
    lead_time_days: int = 7,
    db_path: str | None = None,
) -> None:
    """Recompute dim_products (ABC-XYZ, reorder points) and datasets metadata after any CRUD change."""
    with db_session(db_path) as conn:
        rows = conn.execute(
            """
            SELECT sale_date, sku, product_name, category, unit_price, unit_cost,
                   units_sold, revenue, stock_on_hand
            FROM fact_sales
            WHERE dataset_id = ?
            ORDER BY sale_date ASC, id ASC
            """,
            (dataset_id,),
        ).fetchall()

        conn.execute("DELETE FROM dim_products WHERE dataset_id = ?", (dataset_id,))

        if not rows:
            conn.execute(
                """
                UPDATE datasets
                SET row_count = 0, sku_count = 0, date_start = NULL, date_end = NULL
                WHERE id = ?
                """,
                (dataset_id,),
            )
            return

        df = pd.DataFrame([dict(r) for r in rows])
        daily_sku = df.groupby(["sku", "sale_date"], as_index=False)["units_sold"].sum()
        sku_stats = (
            daily_sku.groupby("sku")["units_sold"]
            .agg(avg_daily_demand="mean", std_daily_demand="std")
            .fillna(0.0)
            .reset_index()
        )

        prod_agg = (
            df.groupby("sku", as_index=False)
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

        total_rev = max(float(prod_agg["total_revenue"].sum()), 1e-6)
        prod_agg["cum_share"] = prod_agg["total_revenue"].cumsum() / total_rev

        def _abc(s: float) -> str:
            return "A" if s <= 0.80 else "B" if s <= 0.95 else "C"

        def _xyz(avg_d: float, std_d: float) -> str:
            cv = std_d / max(avg_d, 1e-6)
            return "X" if cv <= 0.25 else "Y" if cv <= 0.55 else "Z"

        prod_agg["abc_class"] = prod_agg["cum_share"].apply(_abc)
        prod_agg["xyz_class"] = [
            _xyz(a, s) for a, s in zip(prod_agg["avg_daily_demand"], prod_agg["std_daily_demand"])
        ]
        prod_agg["days_of_inventory"] = np.where(
            prod_agg["avg_daily_demand"] > 0,
            (prod_agg["current_stock"] / prod_agg["avg_daily_demand"]).round(1),
            999.0,
        )
        prod_agg["safety_stock"] = np.ceil(
            1.65 * prod_agg["std_daily_demand"].clip(lower=1.0) * np.sqrt(lead_time_days)
        ).astype(int)
        prod_agg["reorder_point"] = np.ceil(
            prod_agg["avg_daily_demand"] * lead_time_days + prod_agg["safety_stock"]
        ).astype(int)
        target_cover = np.ceil(prod_agg["avg_daily_demand"] * 21 + prod_agg["safety_stock"])
        prod_agg["recommended_order_qty"] = np.where(
            prod_agg["current_stock"] <= prod_agg["reorder_point"],
            np.maximum(0, target_cover - prod_agg["current_stock"]),
            0,
        ).astype(int)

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
                    dataset_id,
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

        conn.execute(
            """
            UPDATE datasets
            SET row_count = ?, sku_count = ?, date_start = ?, date_end = ?
            WHERE id = ?
            """,
            (
                int(len(df)),
                int(len(prod_agg)),
                str(df["sale_date"].min()),
                str(df["sale_date"].max()),
                dataset_id,
            ),
        )


def list_sales_entries(
    dataset_id: str,
    search: str = "",
    limit: int = 120,
    db_path: str | None = None,
) -> dict[str, Any]:
    """List recent sales records for a dataset with optional search filter."""
    with db_session(db_path) as conn:
        if search.strip():
            like = f"%{search.strip()}%"
            rows = conn.execute(
                """
                SELECT * FROM fact_sales
                WHERE dataset_id = ?
                  AND (sku LIKE ? OR product_name LIKE ? OR category LIKE ? OR sale_date LIKE ?)
                ORDER BY sale_date DESC, id DESC
                LIMIT ?
                """,
                (dataset_id, like, like, like, like, int(limit)),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT * FROM fact_sales
                WHERE dataset_id = ?
                ORDER BY sale_date DESC, id DESC
                LIMIT ?
                """,
                (dataset_id, int(limit)),
            ).fetchall()

        total_count = conn.execute(
            "SELECT COUNT(*) AS c FROM fact_sales WHERE dataset_id = ?",
            (dataset_id,),
        ).fetchone()["c"]

    return {"dataset_id": dataset_id, "total_count": int(total_count), "rows": [dict(r) for r in rows]}


def create_sales_entry(
    user_id: str,
    payload: dict[str, Any],
    lead_time_days: int = 7,
    db_path: str | None = None,
) -> dict[str, Any]:
    """Create a manual sales entry (creating a clean Business Ledger dataset if needed)."""
    ds_id = (payload.get("dataset_id") or "").strip()
    now_iso = datetime.now(timezone.utc).isoformat()

    if not ds_id:
        with db_session(db_path) as conn:
            existing = conn.execute(
                "SELECT id FROM datasets WHERE owner_user_id = ? ORDER BY created_at DESC LIMIT 1",
                (user_id,),
            ).fetchone()
            if existing:
                ds_id = existing["id"]
            else:
                ds_id = f"ds-{uuid.uuid4().hex[:10]}"
                conn.execute(
                    """
                    INSERT INTO datasets (
                        id, owner_user_id, name, source_type, row_count, sku_count,
                        date_start, date_end, completeness_score, created_at
                    ) VALUES (?, ?, ?, 'manual_ledger', 0, 0, NULL, NULL, 100.0, ?)
                    """,
                    (ds_id, user_id, "My Business Sales Ledger", now_iso),
                )

    product_name = str(payload["product_name"]).strip()
    sku = _normalize_sku(payload.get("sku"), product_name)
    category = str(payload.get("category") or "General").strip()
    region = str(payload.get("region") or "Main Shop").strip()
    channel = str(payload.get("channel") or "Counter / Direct").strip()
    units = max(0.0, float(payload["units_sold"]))
    unit_price = max(0.0, float(payload["unit_price"]))
    raw_cost = payload.get("unit_cost")
    unit_cost = max(0.0, float(raw_cost)) if raw_cost is not None else round(unit_price * 0.65, 2)
    stock = max(0, int(payload.get("stock_on_hand") or 0))
    sale_date = str(payload["sale_date"]).strip()[:10]

    revenue = round(units * unit_price, 2)
    cogs = round(units * unit_cost, 2)
    gross_profit = round(revenue - cogs, 2)
    margin_pct = round((gross_profit / revenue * 100.0) if revenue > 0 else 0.0, 2)

    with db_session(db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO fact_sales (
                dataset_id, sale_date, sku, product_name, category, region, channel,
                units_sold, unit_price, unit_cost, revenue, cogs, gross_profit,
                gross_margin_pct, stock_on_hand
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                ds_id,
                sale_date,
                sku,
                product_name,
                category,
                region,
                channel,
                round(units, 2),
                round(unit_price, 2),
                round(unit_cost, 2),
                revenue,
                cogs,
                gross_profit,
                margin_pct,
                stock,
            ),
        )
        new_id = cur.lastrowid
        row = dict(conn.execute("SELECT * FROM fact_sales WHERE id = ?", (new_id,)).fetchone())

    refresh_dataset_aggregates(ds_id, lead_time_days=lead_time_days, db_path=db_path)
    return {"dataset_id": ds_id, "row": row}


def update_sales_entry(
    dataset_id: str,
    sale_id: int,
    payload: dict[str, Any],
    lead_time_days: int = 7,
    db_path: str | None = None,
) -> dict[str, Any]:
    """Update an existing sales transaction row and refresh warehouse aggregates."""
    with db_session(db_path) as conn:
        existing = conn.execute(
            "SELECT * FROM fact_sales WHERE id = ? AND dataset_id = ?",
            (sale_id, dataset_id),
        ).fetchone()
        if not existing:
            raise ValueError("Sales record not found.")

        product_name = str(payload.get("product_name") or existing["product_name"]).strip()
        sku = _normalize_sku(payload.get("sku") or existing["sku"], product_name)
        category = str(payload.get("category") or existing["category"]).strip()
        region = str(payload.get("region") or existing["region"]).strip()
        channel = str(payload.get("channel") or existing["channel"]).strip()
        sale_date = str(payload.get("sale_date") or existing["sale_date"]).strip()[:10]
        units = max(0.0, float(payload.get("units_sold", existing["units_sold"])))
        unit_price = max(0.0, float(payload.get("unit_price", existing["unit_price"])))
        unit_cost = max(0.0, float(payload.get("unit_cost", existing["unit_cost"])))
        stock = max(0, int(payload.get("stock_on_hand", existing["stock_on_hand"])))

        revenue = round(units * unit_price, 2)
        cogs = round(units * unit_cost, 2)
        gross_profit = round(revenue - cogs, 2)
        margin_pct = round((gross_profit / revenue * 100.0) if revenue > 0 else 0.0, 2)

        conn.execute(
            """
            UPDATE fact_sales
            SET sale_date = ?, sku = ?, product_name = ?, category = ?, region = ?, channel = ?,
                units_sold = ?, unit_price = ?, unit_cost = ?, revenue = ?, cogs = ?,
                gross_profit = ?, gross_margin_pct = ?, stock_on_hand = ?
            WHERE id = ? AND dataset_id = ?
            """,
            (
                sale_date,
                sku,
                product_name,
                category,
                region,
                channel,
                round(units, 2),
                round(unit_price, 2),
                round(unit_cost, 2),
                revenue,
                cogs,
                gross_profit,
                margin_pct,
                stock,
                sale_id,
                dataset_id,
            ),
        )
        updated = dict(conn.execute("SELECT * FROM fact_sales WHERE id = ?", (sale_id,)).fetchone())

    refresh_dataset_aggregates(dataset_id, lead_time_days=lead_time_days, db_path=db_path)
    return {"dataset_id": dataset_id, "row": updated}


def delete_sales_entry(
    dataset_id: str,
    sale_id: int,
    lead_time_days: int = 7,
    db_path: str | None = None,
) -> dict[str, Any]:
    """Delete a single sales row and refresh warehouse aggregates."""
    with db_session(db_path) as conn:
        cur = conn.execute(
            "DELETE FROM fact_sales WHERE id = ? AND dataset_id = ?",
            (sale_id, dataset_id),
        )
        if cur.rowcount == 0:
            raise ValueError("Sales record not found.")

    refresh_dataset_aggregates(dataset_id, lead_time_days=lead_time_days, db_path=db_path)
    return {"status": "deleted", "dataset_id": dataset_id, "sale_id": sale_id}
