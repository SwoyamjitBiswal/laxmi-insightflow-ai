"""Upload validation, filename sanitization, and CSV formula-injection guards."""

from __future__ import annotations

import io
from pathlib import Path
import re
from typing import Any
import zipfile

import pandas as pd

from . import config

ALLOWED_UPLOAD_EXTENSIONS = {".csv", ".xlsx", ".xls"}
ALLOWED_UPLOAD_MIMES = {
    "",
    "text/csv",
    "application/csv",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/octet-stream",
    "text/plain",
}
FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")
NUMERIC_LIKE_RE = re.compile(r"^[-+]?\d+(\.\d+)?$")


def sanitize_filename(filename: str | None) -> str:
    """Strip path traversal components and non-safe characters from an uploaded filename."""
    base = Path(filename or "upload.csv").name
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", base).strip("._")
    return cleaned or "upload.csv"


def validate_upload_bytes(
    filename: str | None,
    content_type: str | None,
    content: bytes,
) -> str:
    """Validate extension, MIME type, byte size, and guard .xlsx uploads against zip bombs."""
    safe_name = sanitize_filename(filename)
    ext = Path(safe_name).suffix.lower()
    if ext not in ALLOWED_UPLOAD_EXTENSIONS:
        raise ValueError("Unsupported file extension. Only .csv, .xlsx, and .xls files are permitted.")

    mime = (content_type or "").split(";")[0].strip().lower()
    if mime not in ALLOWED_UPLOAD_MIMES:
        raise ValueError(f"Unsupported upload MIME type: {mime}")

    if not content:
        raise ValueError("Uploaded file is empty.")

    if len(content) > config.MAX_UPLOAD_BYTES:
        max_mb = config.MAX_UPLOAD_BYTES // (1024 * 1024)
        raise ValueError(f"File exceeds maximum allowed size of {max_mb} MB.")

    if ext == ".xlsx":
        try:
            with zipfile.ZipFile(io.BytesIO(content)) as zf:
                total_uncompressed = sum(info.file_size for info in zf.infolist())
                if total_uncompressed > config.MAX_XLSX_UNCOMPRESSED_BYTES:
                    raise ValueError("Excel archive exceeds maximum safe uncompressed size limit.")
                if len(zf.infolist()) > 2000:
                    raise ValueError("Excel archive contains too many internal entries.")
        except zipfile.BadZipFile as exc:
            raise ValueError("Corrupted or invalid .xlsx file.") from exc

    return safe_name


def sanitize_csv_cell(value: Any) -> Any:
    """Neutralize spreadsheet formula injection (=, +, -, @) while preserving numeric strings."""
    if not isinstance(value, str) or not value:
        return value
    stripped = value.lstrip()
    if not stripped:
        return value
    if stripped.startswith(FORMULA_PREFIXES) and not NUMERIC_LIKE_RE.match(stripped):
        return f"'{value}"
    return value


def safe_dataframe_to_csv(df: pd.DataFrame) -> str:
    """Serialize DataFrame to CSV with formula-injection protection on string columns."""
    if df.empty:
        return df.to_csv(index=False)
    safe_df = df.copy()
    for col in safe_df.columns:
        if safe_df[col].dtype == object or pd.api.types.is_string_dtype(safe_df[col]):
            safe_df[col] = safe_df[col].map(sanitize_csv_cell)
    return safe_df.to_csv(index=False)
