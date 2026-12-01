"""Infer upload column types and prepare PostgreSQL staging tables.

The upload path treats each CSV as a complete snapshot, including rolling
ENSO forecast columns that may change between uploads.
"""

import csv
import re
from functools import lru_cache
csv.field_size_limit(100000000)
from typing import Optional
# custom modules
from backend.metadata_utils import loadMetadataCSV
from backend.routes.setFilesToDB.parseCSVdata import ParsedData, stream_csv_records
from backend.routes.setFilesToDB.db_utils import get_db_connection, SQL_DATATYPES
from backend.routes.processData.enso_schema import is_enso_numeric_column
from backend.upload_staging import require_upload_staging_relation


# ---------------------------------------------------------------------------
# Data-type inference for columns missing from metadata
# ---------------------------------------------------------------------------

# Date patterns (ISO 8601 and common variants)
_DATE_PATTERNS: list[re.Pattern] = [
    re.compile(r"^\d{4}-\d{2}-\d{2}$"),                    # 2024-01-15
    re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}"),         # 2024-01-15T10:30...
    re.compile(r"^\d{2}/\d{2}/\d{4}$"),                     # 01/15/2024 or 15/01/2024
    re.compile(r"^\d{2}\.\d{2}\.\d{4}$"),                   # 15.01.2024
    re.compile(r"^\d{4}/\d{2}/\d{2}$"),                     # 2024/01/15
]


def _looks_like_date(value: str) -> bool:
    """Return True if *value* matches a common date format.

    Args:
        value: Non-empty CSV text tested against supported date formats.
    """
    return any(p.match(value) for p in _DATE_PATTERNS)


def _classify_value(value: str) -> str:
    """Classify a single non-empty string value as int, float, date, or string.

    Args:
        value: Non-empty CSV field text to classify as int, float, date, or string.
    """
    stripped = value.strip()
    if not stripped:
        return "empty"

    # --- Integer ---
    try:
        int(stripped)
        return "int"
    except ValueError:
        pass

    # --- Float ---
    try:
        float(stripped)
        return "float"
    except ValueError:
        pass

    # --- Date ---
    if _looks_like_date(stripped):
        return "date"

    return "string"


def _resolve_type(counts: dict[str, int]) -> str:
    """Given per-type vote counts for a column, decide on the dominant type.

    Rules (applied in order):
    1. If *every* non-empty value is an integer → ``int``
    2. If *every* non-empty value is numeric (int or float) → ``float``
       (ints are promotable to floats)
    3. If ≥ 80 % of non-empty values look like dates → ``date``
    4. Otherwise → ``string``

    Args:
        counts: Counts of sampled CSV values by inferred datatype.
    """
    total = sum(v for k, v in counts.items() if k != "empty")
    if total == 0:
        return "string"

    n_int = counts.get("int", 0)
    n_float = counts.get("float", 0)
    n_date = counts.get("date", 0)

    if n_int == total:
        return "int"
    if (n_int + n_float) == total:
        return "float"
    if n_date / total >= 0.8:
        return "date"
    return "string"


# How many rows to sample for inference (first N rows of the file).
_INFERENCE_SAMPLE_SIZE = 1000


def infer_column_types(data: ParsedData) -> dict[str, str]:
    """Sample the first ``_INFERENCE_SAMPLE_SIZE`` rows of the CSV file and infer SQL column types.

    Only columns not already covered by the static metadata mapping are sampled.

    Args:
        data: Parsed CSV header and file path metadata.

    Returns:
        Mapping of lowercased original column names to PostgreSQL SQL type
        strings (``'float4'``, ``'int4'``, ``'date'``, or ``'varchar'``).
    """
    metadata = loadMetadata()

    # Determine which columns need inference
    columns_to_infer: list[str] = []
    for col in data.column_names:
        if col.lower() not in (metadata or {}):
            columns_to_infer.append(col)

    if not columns_to_infer or data.file_path is None:
        return {}

    # Accumulate per-column type votes
    votes: dict[str, dict[str, int]] = {col: {} for col in columns_to_infer}

    rows_sampled = 0
    for row_values, _ in stream_csv_records(data.file_path, columns_to_infer):
        for col, value in zip(columns_to_infer, row_values):
            classification = _classify_value(value)
            votes[col][classification] = votes[col].get(classification, 0) + 1
        rows_sampled += 1
        if rows_sampled >= _INFERENCE_SAMPLE_SIZE:
            break

    # Resolve each column's type and map to SQL
    inferred: dict[str, str] = {}
    for col in columns_to_infer:
        raw_type = _resolve_type(votes[col])
        sql_type = SQL_DATATYPES.get(raw_type, "varchar")
        inferred[col.lower()] = sql_type
        # Keep console output ASCII-safe: local Windows development commonly
        # uses a charmap/code-page stdout that cannot encode the Unicode arrow.
        print(f"  [infer] '{col}' -> {raw_type} -> SQL {sql_type}  (votes: {votes[col]})")

    return inferred


def prepare_column_types(data: ParsedData) -> tuple[dict[str, str], list[str]]:
    """Infer and resolve SQL types once for the complete upload pipeline.

    Args:
        data: ParsedData containing CSV headings and the source file path for type inference.
    """
    if data.inferred_types is None:
        data.inferred_types = infer_column_types(data)
    if not data.column_sql_types:
        data.column_sql_types = [
            getColumnSQLdataType(column.lower(), data.inferred_types)
            for column in data.column_names
        ]
    return data.inferred_types, data.column_sql_types


# ---------------------------------------------------------------------------
# Staged table creation and publication
# ---------------------------------------------------------------------------

async def createTable(data: ParsedData, staging_table: str) -> Optional[dict]:
    """Create an unpublished table with the uploaded file's inferred schema.

    The public relation is left untouched. Failed creation rolls back; later
    ingestion and country assignment happen before atomic publication.
    Column types come from static metadata, a sample of up to 1,000 rows,
    exact ENSO column rules, or ``varchar`` as a fallback. Returns ``None``
    on success or a ``{"error": ...}`` dictionary on failure.

    Args:
        data: ParsedData describing the uploaded CSV and destination relation.
        staging_table: Unique temporary relation created for this file.
    """
    require_upload_staging_relation(staging_table)

    sanitized_column_names = data.sanitized_column_names

    # Infer types for columns not present in the metadata CSV.
    # This samples the first N rows of actual data so the SQL schema is more
    # accurate than a blanket VARCHAR default.
    _, column_sql_types = prepare_column_types(data)

    try:
        from psycopg import sql

        columns_sql = []
        for index, col in enumerate(sanitized_column_names):
            column_type = column_sql_types[index] or "VARCHAR"
            columns_sql.append(
                sql.SQL("{} {}").format(
                    sql.Identifier(col),
                    sql.SQL(column_type),
                )
            )

        create_query = sql.SQL(
            "CREATE TABLE {} (id SERIAL PRIMARY KEY, {})"
        ).format(
            sql.Identifier(staging_table),
            sql.SQL(", ").join(columns_sql),
        )

        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(create_query)
            conn.commit()

    except Exception as e:
        print(f"ERROR creating upload staging table '{staging_table}': {e}")
        return {"error": "ERROR creating upload staging table: " + str(e)}

    return None


def publish_staging_table(staging_table: str, relation_name: str) -> None:
    """Atomically replace one public relation with its completed upload.

    A relation-scoped PostgreSQL advisory transaction lock serializes
    publication across workers even if the optional Redis processing lock
    expires or is unavailable. PostgreSQL restores the old relation if either
    the DROP or rename fails. Concurrent full uploads publish in completion
    order; the last successful publication becomes visible.

    Args:
        staging_table: Completed unpublished relation to publish.
        relation_name: Public dataset relation to replace.
    """
    from psycopg import sql

    require_upload_staging_relation(staging_table)
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT pg_advisory_xact_lock(hashtext('davis_upload'), hashtext(%s))",
                (relation_name,),
            )
            cur.execute(
                sql.SQL("DROP TABLE IF EXISTS {}").format(sql.Identifier(relation_name))
            )
            cur.execute(
                sql.SQL("ALTER TABLE {} RENAME TO {}").format(
                    sql.Identifier(staging_table), sql.Identifier(relation_name)
                )
            )
        conn.commit()


def discard_staging_table(staging_table: str) -> None:
    """Remove an unpublished table after failure or an already-published one.

    Args:
        staging_table: Upload relation to discard, never a public relation.
    """
    from psycopg import sql

    require_upload_staging_relation(staging_table)
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                sql.SQL("DROP TABLE IF EXISTS {}").format(sql.Identifier(staging_table))
            )
        conn.commit()



@lru_cache(maxsize=1)
def loadMetadata() -> dict[str, str]:
    """Load English column datatypes from the shared metadata CSV reader.

    Cache the mapping for subsequent uploads in the same process.
    """
    return {
        name.lower(): row["datatype"]
        for name, row in loadMetadataCSV("en").items()
    }


def getColumnSQLdataType(orignalCol: str, inferred_types: Optional[dict[str, str]] = None) -> str:
    """Return the SQL column type for *orignalCol*.

    Lookup order:
    1. Static metadata (CSV / in-memory cache).
    2. ``inferred_types`` dict (populated by ``infer_column_types``).
    3. Fallback: ``varchar``.

    Args:
        orignalCol: Original CSV column heading before name sanitization.
        inferred_types: SQL type decisions inferred from sampled CSV values.
    """
    metadata = loadMetadata()

    orignalCol = orignalCol.lower()

    # 1. Metadata lookup
    if orignalCol in metadata:
        raw_column_type = metadata[orignalCol]
        return SQL_DATATYPES.get(raw_column_type, "varchar")

    # Exact ENSO suitability and climate columns remain numeric even when a
    # sparse upload sample cannot infer their type.
    if is_enso_numeric_column(orignalCol):
        return SQL_DATATYPES.get("float", "float4")

    # 2. Inferred type lookup
    if inferred_types and orignalCol in inferred_types:
        return inferred_types[orignalCol]

    # 3. Fallback
    return "varchar"
