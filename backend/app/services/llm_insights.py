"""LLM & Executive Management Report / Business Copilot Engine for InsightFlow AI."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import json
import logging
from typing import Any
import uuid

import httpx

from ..config import GEMINI_API_KEY, OPENAI_API_KEY
from ..db import db_session

logger = logging.getLogger("insightflow.llm")


def build_warehouse_context(
    dataset_id: str,
    currency_symbol: str = "$",
    db_path: str | None = None,
) -> dict[str, Any]:
    """Assemble an authoritative quantitative snapshot from the SQLite star schema."""
    with db_session(db_path) as conn:
        ds = conn.execute("SELECT * FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
        if not ds:
            raise ValueError(f"Dataset {dataset_id} not found.")

        kpis = conn.execute(
            """
            SELECT
                COUNT(*) AS tx_count,
                COALESCE(SUM(units_sold), 0) AS total_units,
                COALESCE(SUM(revenue), 0) AS total_revenue,
                COALESCE(SUM(gross_profit), 0) AS total_profit,
                COALESCE(AVG(gross_margin_pct), 0) AS avg_margin_pct,
                MIN(sale_date) AS min_date,
                MAX(sale_date) AS max_date
            FROM fact_sales
            WHERE dataset_id = ?
            """,
            (dataset_id,),
        ).fetchone()

        # Recent 30 days vs previous 30 days growth
        daily_rev = conn.execute(
            """
            SELECT sale_date, SUM(revenue) AS rev, SUM(units_sold) AS units
            FROM fact_sales
            WHERE dataset_id = ?
            GROUP BY sale_date
            ORDER BY sale_date DESC
            LIMIT 60
            """,
            (dataset_id,),
        ).fetchall()

        recent_30 = sum(r["rev"] for r in daily_rev[:30])
        prev_30 = sum(r["rev"] for r in daily_rev[30:60])
        mom_growth_pct = ((recent_30 - prev_30) / prev_30 * 100.0) if prev_30 > 0 else 0.0

        categories = conn.execute(
            """
            SELECT
                category,
                ROUND(SUM(revenue), 2) AS revenue,
                ROUND(SUM(gross_profit), 2) AS gross_profit,
                ROUND(CASE WHEN SUM(revenue) > 0 THEN SUM(gross_profit) * 100.0 / SUM(revenue) ELSE 0 END, 2) AS margin_pct,
                ROUND(SUM(units_sold), 1) AS units_sold
            FROM fact_sales
            WHERE dataset_id = ?
            GROUP BY category
            ORDER BY revenue DESC
            """,
            (dataset_id,),
        ).fetchall()

        top_skus = conn.execute(
            """
            SELECT
                p.sku, p.product_name, p.category, p.abc_class, p.xyz_class,
                p.current_stock, p.days_of_inventory, p.reorder_point, p.recommended_order_qty,
                ROUND(COALESCE(SUM(s.revenue), 0), 2) AS total_revenue,
                ROUND(COALESCE(SUM(s.gross_profit), 0), 2) AS gross_profit
            FROM dim_products p
            LEFT JOIN fact_sales s ON p.dataset_id = s.dataset_id AND p.sku = s.sku
            WHERE p.dataset_id = ?
            GROUP BY p.sku
            ORDER BY total_revenue DESC
            """,
            (dataset_id,),
        ).fetchall()

        forecast_summary = conn.execute(
            """
            SELECT
                COUNT(DISTINCT sku) AS sku_count,
                COUNT(DISTINCT forecast_date) AS horizon_days,
                ROUND(COALESCE(SUM(predicted_units), 0), 1) AS predicted_units,
                ROUND(COALESCE(SUM(predicted_revenue), 0), 2) AS predicted_revenue,
                ROUND(COALESCE(AVG(mape), 0), 2) AS avg_mape
            FROM fact_forecasts
            WHERE dataset_id = ?
            """,
            (dataset_id,),
        ).fetchone()

        anomalies = conn.execute(
            """
            SELECT event_date, sku, product_name, anomaly_type, severity, status,
                   observed_value, expected_value, deviation_pct, impact_usd,
                   summary, recommended_action
            FROM fact_anomalies
            WHERE dataset_id = ?
            ORDER BY
                CASE status WHEN 'open' THEN 0 WHEN 'acknowledged' THEN 1 ELSE 2 END,
                CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,
                impact_usd DESC
            LIMIT 12
            """,
            (dataset_id,),
        ).fetchall()

    return {
        "currency_symbol": currency_symbol,
        "dataset": dict(ds),
        "kpis": {
            "total_revenue": round(float(kpis["total_revenue"]), 2),
            "total_profit": round(float(kpis["total_profit"]), 2),
            "total_units": round(float(kpis["total_units"]), 1),
            "overall_margin_pct": round(
                (float(kpis["total_profit"]) / float(kpis["total_revenue"]) * 100.0)
                if kpis["total_revenue"] > 0
                else 0.0,
                2,
            ),
            "recent_30d_revenue": round(float(recent_30), 2),
            "prev_30d_revenue": round(float(prev_30), 2),
            "revenue_momentum_pct": round(float(mom_growth_pct), 2),
            "date_start": kpis["min_date"],
            "date_end": kpis["max_date"],
        },
        "categories": [dict(r) for r in categories],
        "products": [dict(r) for r in top_skus],
        "forecast": dict(forecast_summary),
        "anomalies": [dict(r) for r in anomalies],
    }


def _build_citations(ctx: dict[str, Any]) -> list[str]:
    """Produce structured analytical citation badges grounded in live warehouse stats."""
    ds = ctx["dataset"]
    k = ctx["kpis"]
    fc = ctx["forecast"]
    open_anoms = sum(1 for a in ctx["anomalies"] if a.get("status", "open") != "resolved")
    return [
        f"Window: {k['date_start']} → {k['date_end']}",
        f"{ds['sku_count']} SKUs • {ds['row_count']} rows",
        f"{fc['horizon_days']}d Forecast ({fc['avg_mape']:.1f}% MAPE)",
        f"{open_anoms} open anomalies",
    ]


async def _post_with_retry(
    client: httpx.AsyncClient,
    url: str,
    *,
    headers: dict[str, str] | None = None,
    json_body: dict[str, Any],
    max_attempts: int = 3,
) -> httpx.Response | None:
    """Execute HTTP POST with exponential backoff on timeouts, 429s, and 5xx errors."""
    for attempt in range(max_attempts):
        try:
            resp = await client.post(url, headers=headers, json=json_body)
            if resp.status_code == 200:
                return resp
            if resp.status_code not in (429, 500, 502, 503, 504):
                logger.warning("LLM provider returned non-retryable status %s", resp.status_code)
                return None
            logger.warning("LLM provider rate-limited/unavailable (%s), retrying", resp.status_code)
        except (httpx.TimeoutException, httpx.RequestError) as exc:
            logger.warning("LLM request attempt %d failed: %s", attempt + 1, type(exc).__name__)
        if attempt < max_attempts - 1:
            await asyncio.sleep(0.5 * (2**attempt))
    return None


async def _call_external_llm(
    system_prompt: str,
    user_prompt: str,
    provider: str = "auto",
    api_key: str | None = None,
) -> tuple[str | None, str, bool]:
    """Attempt OpenAI or Gemini API call with retry/backoff; return (text, provider_label, fallback_used)."""
    use_openai_key = api_key if (provider == "openai" and api_key) else OPENAI_API_KEY
    use_gemini_key = api_key if (provider == "gemini" and api_key) else GEMINI_API_KEY

    if provider == "local":
        return None, "insightflow-local-engine", False

    attempted_external = False

    if (provider in ("auto", "openai")) and use_openai_key:
        attempted_external = True
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await _post_with_retry(
                client,
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {use_openai_key}"},
                json_body={
                    "model": "gpt-4o-mini",
                    "temperature": 0.2,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                },
            )
            if resp is not None:
                data = resp.json()
                return data["choices"][0]["message"]["content"], "openai-gpt-4o-mini", False

    if (provider in ("auto", "gemini")) and use_gemini_key:
        attempted_external = True
        async with httpx.AsyncClient(timeout=20.0) as client:
            url = (
                "https://generativelanguage.googleapis.com/v1beta/models/"
                f"gemini-2.0-flash:generateContent?key={use_gemini_key}"
            )
            resp = await _post_with_retry(
                client,
                url,
                json_body={"contents": [{"parts": [{"text": f"{system_prompt}\n\n{user_prompt}"}]}]},
            )
            if resp is not None:
                data = resp.json()
                text = data["candidates"][0]["content"]["parts"][0]["text"]
                return text, "google-gemini-2.0-flash", False

    return None, "insightflow-local-engine", attempted_external


def _render_deterministic_report(ctx: dict[str, Any], focus: str) -> str:
    """Produce a rich, board-ready Markdown Management Report grounded in SQL + ML outputs."""
    cur = ctx.get("currency_symbol", "$")
    ds = ctx["dataset"]
    k = ctx["kpis"]
    fc = ctx["forecast"]
    cats = ctx["categories"]
    prods = ctx["products"]
    anoms = ctx["anomalies"]

    top_cat = cats[0] if cats else {"category": "N/A", "revenue": 0, "margin_pct": 0}
    top_sku = prods[0] if prods else {"product_name": "N/A", "total_revenue": 0, "sku": "N/A"}
    reorder_items = [p for p in prods if p["recommended_order_qty"] > 0]
    overstock_items = [p for p in prods if p["days_of_inventory"] >= 45]
    critical_anoms = [a for a in anoms if a["severity"] in ("critical", "high")]
    momentum_word = "growth" if k["revenue_momentum_pct"] >= 0 else "contraction"

    lines = [
        f"# Executive Management Report — {ds['name']}",
        f"**Reporting Period:** {k['date_start']} to {k['date_end']}  |  "
        f"**Focus:** {focus.title()}  |  "
        f"**Data Quality Score:** {ds['completeness_score']}%",
        "",
        "## 1. Executive Summary",
        (
            f"During the analyzed window, total revenue reached **{cur}{k['total_revenue']:,.2f}** across "
            f"**{k['total_units']:,.0f} units** sold, generating **{cur}{k['total_profit']:,.2f}** in gross profit "
            f"(**{k['overall_margin_pct']:.1f}%** blended gross margin). Recent 30-day revenue stands at "
            f"**{cur}{k['recent_30d_revenue']:,.2f}**, representing **{k['revenue_momentum_pct']:+.1f}%** "
            f"{momentum_word} versus the preceding 30-day period."
        ),
        "",
        (
            f"Our ML demand engine projects **{cur}{fc['predicted_revenue']:,.2f}** in revenue "
            f"(**{fc['predicted_units']:,.0f} units**) over the next **{fc['horizon_days']} days** "
            f"with an average backtest MAPE of **{fc['avg_mape']:.1f}%**. "
            f"Anomaly Radar flagged **{len(critical_anoms)} high/critical alerts** requiring operational review."
        ),
        "",
        "## 2. Category & SKU Performance",
        f"- **Leading Category:** **{top_cat['category']}** generated **{cur}{top_cat['revenue']:,.2f}** ({top_cat['margin_pct']:.1f}% margin).",
        f"- **Top Revenue SKU:** **{top_sku['product_name']}** (`{top_sku['sku']}`) contributed **{cur}{top_sku['total_revenue']:,.2f}**.",
        "",
        "| Category | Revenue | Gross Profit | Margin % | Units Sold |",
        "|---|---:|---:|---:|---:|",
    ]
    for c in cats[:6]:
        lines.append(
            f"| {c['category']} | {cur}{c['revenue']:,.2f} | {cur}{c['gross_profit']:,.2f} | {c['margin_pct']:.1f}% | {c['units_sold']:,.0f} |"
        )

    lines.extend(
        [
            "",
            "## 3. ML Demand Forecast & Inventory Replenishment",
            f"- **Forecast Horizon:** {fc['horizon_days']} days across {fc['sku_count']} active SKUs.",
            f"- **Projected Demand:** {fc['predicted_units']:,.0f} units / {cur}{fc['predicted_revenue']:,.2f} expected revenue.",
            f"- **Immediate Reorder Queue:** {len(reorder_items)} SKU(s) are at or below their calculated Reorder Point.",
            "",
        ]
    )

    if reorder_items:
        lines.extend(
            [
                "| SKU | Product | On Hand | Days Cover | Reorder Point | Suggested PO Qty |",
                "|---|---|---:|---:|---:|---:|",
            ]
        )
        for p in reorder_items[:8]:
            lines.append(
                f"| `{p['sku']}` | {p['product_name']} | {p['current_stock']} | {p['days_of_inventory']:.1f}d | {p['reorder_point']} | **{p['recommended_order_qty']}** |"
            )
    else:
        lines.append("- All SKUs currently maintain healthy stock coverage above their reorder points.")

    lines.extend(["", "## 4. Anomaly Radar & Risk Register"])
    if anoms:
        for a in anoms[:6]:
            lines.append(
                f"- **[{a['severity'].upper()}] {a['anomaly_type'].replace('_', ' ').title()} — `{a['sku']}` ({a['event_date']})**: "
                f"{a['summary']} *Action:* {a['recommended_action']}"
            )
    else:
        lines.append("- No significant statistical or inventory anomalies detected.")

    lines.extend(["", "## 5. Strategic Action Plan (Next 14 Days)"])
    if reorder_items:
        urgent = ", ".join(f"{p['sku']} ({p['recommended_order_qty']} units)" for p in reorder_items[:3])
        lines.append(f"1. **Prevent Lost Sales:** Release purchase orders immediately for {urgent}.")
    else:
        lines.append("1. **Maintain Replenishment Cadence:** Keep weekly automated PO checks aligned with 30-day ML forecasts.")

    if overstock_items:
        slow = ", ".join(f"{p['sku']} ({p['days_of_inventory']:.0f}d cover)" for p in overstock_items[:3])
        lines.append(f"2. **Unlock Working Capital:** Run targeted bundle promotions or B2B liquidation on slow movers: {slow}.")
    else:
        lines.append("2. **Optimize Margin Mix:** Prioritize promotional visibility for Class-A high-margin SKUs.")

    lines.append(
        "3. **Audit Pricing & Margin Controls:** Review any flagged margin erosion events in POS/discount logs and refresh Power BI executive dashboards."
    )

    return "\n".join(lines)


async def generate_management_report(
    dataset_id: str,
    focus: str = "executive",
    provider: str = "auto",
    api_key: str | None = None,
    currency_symbol: str = "$",
    db_path: str | None = None,
) -> dict[str, Any]:
    """Generate and persist an Executive Management Report."""
    ctx = build_warehouse_context(dataset_id, currency_symbol=currency_symbol, db_path=db_path)
    citations = _build_citations(ctx)

    system_prompt = (
        "You are Laxmi InsightFlow AI, a senior Retail & Distribution Business Intelligence advisor. "
        "STRICT GROUNDING RULE: Write a crisp, board-ready Markdown Management Report using ONLY the exact "
        "numbers, SKU codes, dates, and category figures present in the JSON warehouse context. "
        "Never fabricate or extrapolate unprinted numbers. "
        "Include: Executive Summary, Revenue & Margin Breakdown, ML Demand Forecast & Reorder Plan, "
        "Anomaly & Risk Register, and Prioritized 14-Day Actions."
    )
    user_prompt = (
        f"Generate a '{focus}' management report for the following warehouse snapshot:\n"
        f"{json.dumps(ctx, indent=2)}"
    )

    llm_md, used_provider, fallback_used = await _call_external_llm(
        system_prompt, user_prompt, provider=provider, api_key=api_key
    )
    markdown_content = llm_md if llm_md else _render_deterministic_report(ctx, focus=focus)

    report_id = f"rep-{uuid.uuid4().hex[:8]}"
    now_iso = datetime.now(timezone.utc).isoformat()
    k = ctx["kpis"]
    fc = ctx["forecast"]
    highlights = {
        "total_revenue": k["total_revenue"],
        "overall_margin_pct": k["overall_margin_pct"],
        "revenue_momentum_pct": k["revenue_momentum_pct"],
        "forecast_revenue": fc["predicted_revenue"],
        "critical_anomalies": sum(1 for a in ctx["anomalies"] if a["severity"] == "critical"),
        "citations": citations,
    }

    title = f"{ctx['dataset']['name']} — {focus.title()} Report"
    period_label = f"{k['date_start']} → {k['date_end']}"

    with db_session(db_path) as conn:
        conn.execute(
            """
            INSERT INTO management_reports (
                id, dataset_id, title, period_label, provider_used,
                markdown_content, highlights_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                report_id,
                dataset_id,
                title,
                period_label,
                used_provider,
                markdown_content,
                json.dumps(highlights),
                now_iso,
            ),
        )

    return {
        "id": report_id,
        "dataset_id": dataset_id,
        "title": title,
        "period_label": period_label,
        "provider_used": used_provider,
        "fallback_used": fallback_used,
        "citations": citations,
        "markdown_content": markdown_content,
        "highlights": highlights,
        "created_at": now_iso,
    }


def _answer_locally(question: str, ctx: dict[str, Any]) -> str:
    """Data-grounded local intelligence answering engine using SQL & ML metrics."""
    q = question.lower()
    k = ctx["kpis"]
    fc = ctx["forecast"]
    cur = ctx.get("currency_symbol", "$")
    cats = ctx["categories"]
    prods = ctx["products"]
    anoms = ctx["anomalies"]

    if any(w in q for w in ("stockout", "reorder", "restock", "order", "low stock", "inventory")):
        reorders = [p for p in prods if p["recommended_order_qty"] > 0]
        overstock = [p for p in prods if p["days_of_inventory"] >= 45]
        parts = []
        if reorders:
            bullets = "\n".join(
                f"- **{p['product_name']} (`{p['sku']}`)**: {p['current_stock']} units on hand "
                f"({p['days_of_inventory']:.1f} days cover, ROP {p['reorder_point']}) → **Order {p['recommended_order_qty']} units**."
                for p in reorders[:5]
            )
            parts.append(f"**Immediate Replenishment Needed ({len(reorders)} SKUs):**\n{bullets}")
        else:
            parts.append("All SKUs are currently above their calculated reorder points.")

        if overstock:
            slow_list = ", ".join(f"`{p['sku']}` ({p['days_of_inventory']:.0f}d cover)" for p in overstock[:3])
            parts.append(f"\n**Overstock Watch:** {slow_list} have >45 days of inventory and can be discounted/bundled.")
        return "\n".join(parts)

    if any(w in q for w in ("anomal", "spike", "drop", "unusual", "alert", "risk", "shrink", "margin drop")):
        if not anoms:
            return "No anomalies are currently flagged for this dataset."
        bullets = "\n".join(
            f"- **[{a['severity'].upper()}] {a['product_name']} (`{a['sku']}` on {a['event_date']})**: "
            f"{a['summary']} *(Est. impact: {cur}{a['impact_usd']:,.0f})*"
            for a in anoms[:5]
        )
        return f"**Top Detected Anomalies ({len(anoms)} shown):**\n{bullets}"

    if any(w in q for w in ("forecast", "predict", "demand", "next 30", "future", "outlook")):
        top_fc = sorted(prods, key=lambda x: x["total_revenue"], reverse=True)[:4]
        top_names = ", ".join(f"{p['product_name']} ({p['days_of_inventory']:.1f}d stock)" for p in top_fc)
        return (
            f"**ML Demand Forecast Summary ({fc['horizon_days']}-Day Horizon):**\n"
            f"- Projected Units: **{fc['predicted_units']:,.0f} units**\n"
            f"- Projected Revenue: **{cur}{fc['predicted_revenue']:,.2f}**\n"
            f"- Model Backtest Accuracy (Avg MAPE): **{fc['avg_mape']:.1f}%**\n"
            f"- Highest-impact SKUs to keep in stock: {top_names}."
        )

    if any(w in q for w in ("category", "margin", "profit", "best", "top", "revenue", "sales")):
        cat_lines = "\n".join(
            f"- **{c['category']}**: {cur}{c['revenue']:,.2f} revenue | {cur}{c['gross_profit']:,.2f} profit ({c['margin_pct']:.1f}% margin)"
            for c in cats[:5]
        )
        sku_lines = "\n".join(
            f"- **{p['product_name']} (`{p['sku']}`, Class {p['abc_class']}{p['xyz_class']})**: {cur}{p['total_revenue']:,.2f}"
            for p in prods[:4]
        )
        return (
            f"**Revenue & Profitability Snapshot:**\n"
            f"Total Revenue is **{cur}{k['total_revenue']:,.2f}** with **{cur}{k['total_profit']:,.2f}** gross profit "
            f"(**{k['overall_margin_pct']:.1f}%** margin) and **{k['revenue_momentum_pct']:+.1f}%** 30-day momentum.\n\n"
            f"**By Category:**\n{cat_lines}\n\n**Top SKUs:**\n{sku_lines}"
        )

    # Comprehensive executive overview fallback
    reorders = [p for p in prods if p["recommended_order_qty"] > 0]
    return (
        f"Here is a live summary for **{ctx['dataset']['name']}** ({k['date_start']} to {k['date_end']}):\n"
        f"- **Revenue & Margin:** {cur}{k['total_revenue']:,.2f} revenue | {k['overall_margin_pct']:.1f}% margin | {k['revenue_momentum_pct']:+.1f}% 30-day momentum.\n"
        f"- **ML Forecast ({fc['horizon_days']}d):** {cur}{fc['predicted_revenue']:,.2f} projected revenue ({fc['predicted_units']:,.0f} units, {fc['avg_mape']:.1f}% MAPE).\n"
        f"- **Inventory Actions:** {len(reorders)} SKU(s) require immediate reordering; {len(anoms)} top anomalies flagged.\n\n"
        "Ask me specifically about *stockout risks*, *30-day forecasts*, *category margins*, or *detected anomalies*."
    )


async def ask_copilot(
    dataset_id: str,
    question: str,
    provider: str = "auto",
    api_key: str | None = None,
    currency_symbol: str = "$",
    db_path: str | None = None,
) -> dict[str, Any]:
    """Answer natural-language BI questions grounded in the active SQL warehouse."""
    ctx = build_warehouse_context(dataset_id, currency_symbol=currency_symbol, db_path=db_path)
    citations = _build_citations(ctx)

    system_prompt = (
        "You are Laxmi InsightFlow AI Copilot, an analytical BI assistant for retail and distribution SMEs. "
        "STRICT GROUNDING RULE: Answer concisely using ONLY the exact numbers, SKU codes, and facts present "
        "in the provided JSON warehouse context. Never invent or guess figures not in the JSON. "
        "Provide concrete SKU codes, currency amounts, and actionable next steps."
    )
    user_prompt = f"Warehouse Data:\n{json.dumps(ctx, indent=2)}\n\nQuestion: {question}"

    llm_answer, used_provider, fallback_used = await _call_external_llm(
        system_prompt, user_prompt, provider=provider, api_key=api_key
    )
    answer = llm_answer if llm_answer else _answer_locally(question, ctx)

    return {
        "dataset_id": dataset_id,
        "question": question,
        "answer": answer,
        "provider_used": used_provider,
        "fallback_used": fallback_used,
        "citations": citations,
    }
