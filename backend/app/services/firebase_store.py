"""Firebase Cloud Firestore persistence layer (zero Cloud SQL required).

Keeps an in-container SQLite analytical warehouse for fast pandas/scikit-learn ML,
Power BI ZIP generation, and tenant-isolated SQL Explorer queries while persisting
all records durably in Firebase Cloud Firestore collections across restarts.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import sqlite3
import threading
from typing import Any

from .. import config

logger = logging.getLogger("insightflow.firebase")

# Ordered parent-before-child so foreign-key integrity holds cleanly on restore.
TABLE_KEY_SPECS: list[tuple[str, tuple[str, ...]]] = [
    ("users", ("id",)),
    ("sessions", ("token",)),
    ("user_settings", ("user_id",)),
    ("datasets", ("id",)),
    ("dim_products", ("dataset_id", "sku")),
    ("fact_sales", ("id",)),
    ("fact_forecasts", ("id",)),
    ("fact_anomalies", ("id",)),
    ("management_reports", ("id",)),
    ("pipeline_runs", ("id",)),
    ("employees", ("id",)),
    ("employee_attendance", ("id",)),
    ("employee_advances", ("id",)),
    ("employee_salary_payments", ("id",)),
]

_lock = threading.Lock()
_client_override: Any = None
_firestore_client: Any = None
_table_hashes: dict[str, str] = {}


def set_firestore_client_for_tests(client: Any | None) -> None:
    """Inject an in-memory Firestore double during automated tests."""
    global _client_override, _firestore_client
    with _lock:
        _client_override = client
        _firestore_client = None
        _table_hashes.clear()


def reset_sync_cache() -> None:
    """Clear cached table digests (e.g. after switching DB paths in tests)."""
    with _lock:
        _table_hashes.clear()


def _get_firestore_client() -> Any:
    global _firestore_client
    with _lock:
        if _client_override is not None:
            return _client_override
        if _firestore_client is not None:
            return _firestore_client

        import firebase_admin
        from firebase_admin import credentials, firestore

        if not firebase_admin._apps:
            options = {"projectId": config.FIREBASE_PROJECT_ID} if config.FIREBASE_PROJECT_ID else None
            if config.FIREBASE_CREDENTIALS_JSON:
                cred_info = json.loads(config.FIREBASE_CREDENTIALS_JSON)
                cred = credentials.Certificate(cred_info)
                firebase_admin.initialize_app(cred, options=options)
            elif os.getenv("GOOGLE_APPLICATION_CREDENTIALS"):
                cred = credentials.Certificate(os.environ["GOOGLE_APPLICATION_CREDENTIALS"])
                firebase_admin.initialize_app(cred, options=options)
            else:
                firebase_admin.initialize_app(options=options)

        _firestore_client = firestore.client()
        return _firestore_client


def _doc_id_for_row(row: dict[str, Any], key_cols: tuple[str, ...]) -> str:
    raw = "::".join(str(row.get(k, "")) for k in key_cols)
    safe = raw.replace("/", "_").replace("..", "_")
    if not safe or len(safe) > 300:
        return hashlib.sha1(raw.encode("utf-8")).hexdigest()
    return safe


def _digest_rows(rows: list[dict[str, Any]]) -> str:
    encoded = json.dumps(rows, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _collection_name(table: str) -> str:
    return f"{config.FIREBASE_COLLECTION_PREFIX}{table}"


def _commit_in_batches(client: Any, ops: list[tuple[str, Any, dict[str, Any] | None]]) -> None:
    """Execute ('set'|'delete', doc_ref, payload) operations in chunks of 400."""
    chunk_size = 400
    for idx in range(0, len(ops), chunk_size):
        batch = client.batch()
        for kind, ref, payload in ops[idx : idx + chunk_size]:
            if kind == "set":
                batch.set(ref, payload)
            else:
                batch.delete(ref)
        batch.commit()


def sync_from_sqlite(conn: sqlite3.Connection) -> dict[str, int]:
    """Push any modified SQLite tables durably into Firebase Cloud Firestore."""
    client = _get_firestore_client()
    synced_counts: dict[str, int] = {}

    for table, key_cols in TABLE_KEY_SPECS:
        order_clause = ", ".join(key_cols)
        rows = [
            dict(r)
            for r in conn.execute(f"SELECT * FROM {table} ORDER BY {order_clause}").fetchall()
        ]
        digest = _digest_rows(rows)
        with _lock:
            if _table_hashes.get(table) == digest:
                continue

        col_ref = client.collection(_collection_name(table))
        existing_docs = list(col_ref.stream())
        existing_ids = {doc.id for doc in existing_docs}

        desired: dict[str, dict[str, Any]] = {}
        for row in rows:
            doc_id = _doc_id_for_row(row, key_cols)
            desired[doc_id] = row

        ops: list[tuple[str, Any, dict[str, Any] | None]] = []
        for stale_id in existing_ids - set(desired.keys()):
            ops.append(("delete", col_ref.document(stale_id), None))
        for doc_id, payload in desired.items():
            ops.append(("set", col_ref.document(doc_id), payload))

        if ops:
            _commit_in_batches(client, ops)

        with _lock:
            _table_hashes[table] = digest
        synced_counts[table] = len(rows)

    if synced_counts:
        logger.info("Synced tables to Firebase Firestore: %s", synced_counts)
    return synced_counts


def restore_to_sqlite(conn: sqlite3.Connection) -> bool:
    """Hydrate SQLite tables from Firebase Cloud Firestore on cold start."""
    client = _get_firestore_client()
    table_rows: dict[str, list[dict[str, Any]]] = {}
    total_docs = 0

    for table, _ in TABLE_KEY_SPECS:
        col_ref = client.collection(_collection_name(table))
        docs = [doc.to_dict() for doc in col_ref.stream() if doc.to_dict() is not None]
        table_rows[table] = docs
        total_docs += len(docs)

    if total_docs == 0:
        return False

    conn.execute("PRAGMA foreign_keys = OFF;")
    try:
        for table, _ in reversed(TABLE_KEY_SPECS):
            conn.execute(f"DELETE FROM {table}")

        for table, key_cols in TABLE_KEY_SPECS:
            docs = table_rows.get(table, [])
            if not docs:
                with _lock:
                    _table_hashes[table] = _digest_rows([])
                continue

            table_cols = [r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()]
            col_list = ", ".join(table_cols)
            placeholders = ", ".join(["?"] * len(table_cols))
            sql = f"INSERT INTO {table} ({col_list}) VALUES ({placeholders})"

            values = [tuple(doc.get(col) for col in table_cols) for doc in docs]
            conn.executemany(sql, values)

            order_clause = ", ".join(key_cols)
            restored = [
                dict(r)
                for r in conn.execute(f"SELECT * FROM {table} ORDER BY {order_clause}").fetchall()
            ]
            with _lock:
                _table_hashes[table] = _digest_rows(restored)
    finally:
        conn.execute("PRAGMA foreign_keys = ON;")

    logger.info("Restored %d records from Firebase Cloud Firestore into runtime store.", total_docs)
    return True
