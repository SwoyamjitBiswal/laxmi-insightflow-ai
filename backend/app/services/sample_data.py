"""Realistic SME retail & distributor sample dataset generators."""

from datetime import date, timedelta
import numpy as np
import pandas as pd


SAMPLE_CATALOGS = {
    "metromart_retail": {
        "name": "MetroMart Retail & Distribution (180 Days)",
        "days": 180,
        "seed": 42,
        "regions": ["North Flagship", "Central Market", "West Suburb"],
        "channels": ["In-Store POS", "Online Store", "Local Delivery"],
        "skus": [
            {
                "sku": "SKU-101",
                "product_name": "Artisan Roast Coffee Beans 1kg",
                "category": "Beverages",
                "unit_price": 24.50,
                "unit_cost": 14.20,
                "base_demand": 42,
                "trend": 0.14,
                "weekend_boost": 1.38,
                "initial_stock": 420,
                "lead_restock": 280,
                "low_end_stock": 85,  # forces realistic stockout alert on top seller
            },
            {
                "sku": "SKU-102",
                "product_name": "Organic Cold-Pressed Olive Oil 750ml",
                "category": "Pantry",
                "unit_price": 18.90,
                "unit_cost": 11.40,
                "base_demand": 34,
                "trend": 0.08,
                "weekend_boost": 1.25,
                "initial_stock": 380,
                "lead_restock": 220,
                "low_end_stock": 140,
            },
            {
                "sku": "SKU-103",
                "product_name": "Smart LED Desk Lamp Pro",
                "category": "Electronics",
                "unit_price": 54.00,
                "unit_cost": 31.00,
                "base_demand": 15,
                "trend": 0.06,
                "weekend_boost": 1.45,
                "initial_stock": 210,
                "lead_restock": 100,
                "low_end_stock": 52,
            },
            {
                "sku": "SKU-104",
                "product_name": "Sparkling Mineral Water 12-Pack",
                "category": "Beverages",
                "unit_price": 13.50,
                "unit_cost": 7.40,
                "base_demand": 58,
                "trend": 0.11,
                "weekend_boost": 1.32,
                "initial_stock": 600,
                "lead_restock": 400,
                "low_end_stock": 95,
            },
            {
                "sku": "SKU-105",
                "product_name": "Botanical Hand Wash Refill 2L",
                "category": "Personal Care",
                "unit_price": 16.00,
                "unit_cost": 8.90,
                "base_demand": 26,
                "trend": 0.04,
                "weekend_boost": 1.18,
                "initial_stock": 340,
                "lead_restock": 180,
                "low_end_stock": 210,
            },
            {
                "sku": "SKU-106",
                "product_name": "Wireless Barcode & Receipt Kit",
                "category": "Electronics",
                "unit_price": 129.00,
                "unit_cost": 78.00,
                "base_demand": 6,
                "trend": 0.02,
                "weekend_boost": 0.90,
                "initial_stock": 320,
                "lead_restock": 30,
                "low_end_stock": 640,  # forces overstock stagnation signal
            },
            {
                "sku": "SKU-107",
                "product_name": "Eco Dishwashing Pods 60ct",
                "category": "Home & Cleaning",
                "unit_price": 21.00,
                "unit_cost": 12.10,
                "base_demand": 31,
                "trend": 0.05,
                "weekend_boost": 1.28,
                "initial_stock": 400,
                "lead_restock": 220,
                "low_end_stock": 185,
            },
            {
                "sku": "SKU-108",
                "product_name": "Protein Granola Crunch 500g",
                "category": "Pantry",
                "unit_price": 9.80,
                "unit_cost": 5.30,
                "base_demand": 46,
                "trend": 0.09,
                "weekend_boost": 1.22,
                "initial_stock": 520,
                "lead_restock": 310,
                "low_end_stock": 170,
            },
        ],
    },
    "apex_wholesale": {
        "name": "Apex Wholesale Distributors (150 Days)",
        "days": 150,
        "seed": 99,
        "regions": ["Metro Hub", "Industrial East", "South Logistics"],
        "channels": ["B2B Portal", "Key Account Rep", "Cash & Carry"],
        "skus": [
            {
                "sku": "WH-201",
                "product_name": "Commercial Flour Sack 25kg",
                "category": "Bulk Staples",
                "unit_price": 32.00,
                "unit_cost": 22.50,
                "base_demand": 65,
                "trend": 0.16,
                "weekend_boost": 0.72,
                "initial_stock": 750,
                "lead_restock": 450,
                "low_end_stock": 110,
            },
            {
                "sku": "WH-202",
                "product_name": "Corrugated Shipping Boxes (50/Bundle)",
                "category": "Packaging",
                "unit_price": 48.00,
                "unit_cost": 29.00,
                "base_demand": 38,
                "trend": 0.12,
                "weekend_boost": 0.68,
                "initial_stock": 500,
                "lead_restock": 300,
                "low_end_stock": 140,
            },
            {
                "sku": "WH-203",
                "product_name": "Industrial Surface Sanitizer 20L",
                "category": "Hygiene & Safety",
                "unit_price": 44.50,
                "unit_cost": 25.00,
                "base_demand": 22,
                "trend": -0.02,
                "weekend_boost": 0.75,
                "initial_stock": 420,
                "lead_restock": 120,
                "low_end_stock": 590,
            },
            {
                "sku": "WH-204",
                "product_name": "Nitrile Grip Work Gloves (100-Pack)",
                "category": "Hygiene & Safety",
                "unit_price": 27.00,
                "unit_cost": 16.20,
                "base_demand": 41,
                "trend": 0.09,
                "weekend_boost": 0.78,
                "initial_stock": 480,
                "lead_restock": 260,
                "low_end_stock": 90,
            },
            {
                "sku": "WH-205",
                "product_name": "Food-Grade Stretch Film Roll",
                "category": "Packaging",
                "unit_price": 19.50,
                "unit_cost": 11.10,
                "base_demand": 54,
                "trend": 0.11,
                "weekend_boost": 0.80,
                "initial_stock": 620,
                "lead_restock": 360,
                "low_end_stock": 220,
            },
            {
                "sku": "WH-206",
                "product_name": "Refined Cooking Oil Drum 20L",
                "category": "Bulk Staples",
                "unit_price": 39.00,
                "unit_cost": 27.80,
                "base_demand": 49,
                "trend": 0.07,
                "weekend_boost": 0.85,
                "initial_stock": 550,
                "lead_restock": 320,
                "low_end_stock": 165,
            },
        ],
    },
}


def generate_sample_dataframe(preset_key: str = "metromart_retail") -> tuple[str, pd.DataFrame]:
    """Generate a realistic multi-month retail or wholesale dataset with embedded anomalies."""
    if preset_key not in SAMPLE_CATALOGS:
        raise ValueError(f"Unknown sample preset: {preset_key}")

    cfg = SAMPLE_CATALOGS[preset_key]
    rng = np.random.default_rng(cfg["seed"])
    num_days = cfg["days"]
    end_dt = date.today() - timedelta(days=1)
    start_dt = end_dt - timedelta(days=num_days - 1)

    rows: list[dict] = []
    for day_idx in range(num_days):
        current_dt = start_dt + timedelta(days=day_idx)
        is_weekend = current_dt.weekday() >= 5
        seasonal_wave = 1.0 + 0.12 * np.sin(2.0 * np.pi * day_idx / 30.0)

        for sku_idx, item in enumerate(cfg["skus"]):
            expected = (item["base_demand"] + item["trend"] * day_idx) * seasonal_wave
            if is_weekend:
                expected *= item["weekend_boost"]

            noise = rng.normal(1.0, 0.11)
            units = max(1, int(round(expected * noise)))
            price = item["unit_price"]
            cost = item["unit_cost"]

            # Inject realistic anomalies so Anomaly Radar highlights meaningful events
            # 1) Promotional / viral demand spike near day 75% and 92% on top SKU
            if sku_idx == 0 and day_idx in {int(num_days * 0.72), int(num_days * 0.91)}:
                units = int(round(units * 2.85))

            # 2) Supply dip / sudden demand drop on SKU 2 around 82% of timeline
            if sku_idx == 2 and day_idx in {int(num_days * 0.82), int(num_days * 0.83)}:
                units = max(1, int(round(units * 0.18)))

            # 3) Margin / heavy unauthorized discount anomaly on SKU 3 near 88%
            if sku_idx == 3 and day_idx == int(num_days * 0.88):
                price = round(item["unit_price"] * 0.58, 2)
                units = int(round(units * 1.95))

            # Simulate realistic inventory trajectory ending at low_end_stock
            progress = day_idx / max(1, num_days - 1)
            cycle_stock = item["initial_stock"] - (day_idx % 21) * max(1, int(item["base_demand"] * 0.45))
            if progress > 0.85:
                # Blend toward target ending stock for clear replenishment signals
                blend = (progress - 0.85) / 0.15
                stock_on_hand = int(round((1 - blend) * max(35, cycle_stock) + blend * item["low_end_stock"]))
            else:
                stock_on_hand = max(25, cycle_stock + int(rng.integers(-15, 25)))

            region = cfg["regions"][(day_idx + sku_idx) % len(cfg["regions"])]
            channel = cfg["channels"][(day_idx * 2 + sku_idx) % len(cfg["channels"])]

            rows.append(
                {
                    "date": current_dt.isoformat(),
                    "sku": item["sku"],
                    "product_name": item["product_name"],
                    "category": item["category"],
                    "region": region,
                    "channel": channel,
                    "units_sold": units,
                    "unit_price": price,
                    "unit_cost": cost,
                    "stock_on_hand": stock_on_hand,
                }
            )

    df = pd.DataFrame(rows)
    return cfg["name"], df
