"""PostgreSQL persistence and query helpers for ``pdb_structures``."""

import json
from pathlib import Path
from threading import Lock
from typing import Any

from psycopg import sql
from psycopg.types.json import Jsonb

from backend.cache import response_cache
from backend.routes.setFilesToDB.db_utils import get_db_connection

from .pdb_parser import (
    ALLOWED_CSV_EXTENSIONS,
    ALLOWED_PDB_EXTENSIONS,
    PdbMetadata,
    parse_pdb_content,
    validate_and_measure_score_matrix_csv,
)

PDB_TABLE_NAME = "pdb_structures"

# Ordered public data columns of pdb_structures mapped to PostgreSQL short types
# used by populate_column_metadata() as fallback when a column is missing in CSV.
PDB_COLUMN_SQL_TYPES: dict[str, str] = {
    "filename": "varchar",
    "structure_name": "varchar",
    "title": "varchar",
    "header": "varchar",
    "sequence": "varchar",
    "chains": "varchar",
    "residue_count": "int4",
    "atom_count": "int4",
    "file_size": "int4",
    "pdb_content": "varchar",
    "score_matrix": "bytea",
    "score_matrix_min": "float8",
    "score_matrix_max": "float8",
    "uploaded_at": "date",
}

_UPSERT_PDB_SQL = """
    INSERT INTO pdb_structures (
        filename,
        structure_name,
        title,
        header,
        sequence,
        chains,
        residue_count,
        atom_count,
        file_size,
        pdb_content,
        uploaded_at
    )
    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, NOW())
    ON CONFLICT (filename) DO UPDATE SET
        structure_name = EXCLUDED.structure_name,
        title = EXCLUDED.title,
        header = EXCLUDED.header,
        sequence = EXCLUDED.sequence,
        chains = EXCLUDED.chains,
        residue_count = EXCLUDED.residue_count,
        atom_count = EXCLUDED.atom_count,
        file_size = EXCLUDED.file_size,
        pdb_content = EXCLUDED.pdb_content,
        uploaded_at = NOW()
"""

_pdb_table_ensured = False
_pdb_table_lock = Lock()


def ensure_pdb_table_exists(force: bool = False) -> None:
    """Create the ``pdb_structures`` PostgreSQL table if it does not yet exist.

    PostgreSQL automatically applies TOAST compression and out-of-line storage
    to ``pdb_content TEXT`` when entries exceed the page threshold, while
    keeping metadata queries on the main heap fast. Failures are logged so
    application startup continues when the database is temporarily offline.
    Once verified in this worker process, subsequent calls return immediately
    unless ``force=True``.

    Args:
        force: Re-run ``CREATE TABLE IF NOT EXISTS`` even if already verified.
    """
    global _pdb_table_ensured
    if _pdb_table_ensured and not force:
        return
    with _pdb_table_lock:
        if _pdb_table_ensured and not force:
            return
        try:
            with get_db_connection() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        CREATE TABLE IF NOT EXISTS pdb_structures (
                            id SERIAL PRIMARY KEY,
                            filename VARCHAR(255) NOT NULL UNIQUE,
                            structure_name VARCHAR(255) NOT NULL,
                            title TEXT NOT NULL DEFAULT '',
                            header VARCHAR(255) NOT NULL DEFAULT '',
                            sequence TEXT NOT NULL DEFAULT '',
                            chains JSONB NOT NULL DEFAULT '[]'::jsonb,
                            residue_count INTEGER NOT NULL DEFAULT 0,
                            atom_count INTEGER NOT NULL DEFAULT 0,
                            file_size INTEGER NOT NULL DEFAULT 0,
                            pdb_content TEXT NOT NULL,
                            score_matrix BYTEA,
                            score_matrix_min DOUBLE PRECISION,
                            score_matrix_max DOUBLE PRECISION,
                            uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                        );
                        ALTER TABLE pdb_structures ADD COLUMN IF NOT EXISTS score_matrix BYTEA;
                        ALTER TABLE pdb_structures ADD COLUMN IF NOT EXISTS score_matrix_min DOUBLE PRECISION;
                        ALTER TABLE pdb_structures ADD COLUMN IF NOT EXISTS score_matrix_max DOUBLE PRECISION;
                        """
                    )
                conn.commit()
            _pdb_table_ensured = True
            populate_pdb_column_metadata(replace_existing=False, only_if_missing=True)
        except Exception as exc:
            print(f"WARNING: Could not ensure pdb_structures table: {exc}")


def _pdb_metadata_exists_in_db() -> bool:
    """Return True when both localized metadata tables already have entries for ``pdb_structures``."""
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            for table in ("column_metadata_en", "column_metadata_de"):
                cur.execute(
                    f"""
                    SELECT EXISTS (
                        SELECT 1
                        FROM information_schema.tables
                        WHERE table_schema = 'public' AND table_name = %s
                    )
                    """,
                    (table,),
                )
                exists_row = cur.fetchone()
                if not exists_row or not exists_row[0]:
                    return False
                cur.execute(
                    f"SELECT 1 FROM {table} WHERE relation_name = %s LIMIT 1",
                    (PDB_TABLE_NAME,),
                )
                if cur.fetchone() is None:
                    return False
    return True


def populate_pdb_column_metadata(
    replace_existing: bool = True,
    *,
    only_if_missing: bool = False,
) -> None:
    """Populate ``column_metadata_en`` and ``column_metadata_de`` for ``pdb_structures``.

    Args:
        replace_existing: Overwrite existing metadata rows for ``pdb_structures`` when ``True``.
        only_if_missing: Skip database lookup and population when both localized metadata tables already have entries.
    """
    try:
        if only_if_missing and _pdb_metadata_exists_in_db():
            return

        from backend.routes.columnMetadata.route_columnMetadata import (
            populate_column_metadata,
        )

        populate_column_metadata(
            PDB_TABLE_NAME,
            list(PDB_COLUMN_SQL_TYPES),
            resolved_sql_types=PDB_COLUMN_SQL_TYPES,
            replace_existing=replace_existing,
        )
        response_cache.invalidate(PDB_TABLE_NAME)
    except Exception as exc:
        print(f"WARNING: PDB column metadata population failed: {exc}")


def find_existing_pdb_filenames(filenames: list[str]) -> list[str]:
    """Return the subset of ``filenames`` that already exists in ``pdb_structures``.

    Args:
        filenames: List of PDB filenames (for example ``["1crn.pdb", "2ptc.pdb"]``)
            to check against PostgreSQL.

    Returns:
        Deduplicated filenames in input order that already have a row in
        ``pdb_structures``.
    """
    if not filenames:
        return []
    ensure_pdb_table_exists()
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT filename FROM pdb_structures WHERE filename = ANY(%s)",
                (filenames,),
            )
            existing = {row[0] for row in cur.fetchall() if row and row[0]}
    return list(dict.fromkeys(name for name in filenames if name in existing))


def any_pdb_entry_exists(filenames: list[str]) -> bool:
    """Return ``True`` if any filename in ``filenames`` already has an entry in ``pdb_structures``.

    Args:
        filenames: List of uploaded basenames to check against PostgreSQL.

    Returns:
        ``True`` when at least one matching row exists.
    """
    return bool(find_existing_pdb_filenames(filenames))


def inspect_score_matrix_targets(
    filenames: list[str],
) -> tuple[list[str], list[str], list[str]]:
    """Classify CSV filenames by their matching stored PDB structure names.

    Args:
        filenames: Uploaded CSV names or paths; basenames are deduplicated in input order.

    Returns:
        Three filename lists: matching structures, matching structures that
        already have a score matrix, and names with no matching structure.
    """
    unique_names = list(dict.fromkeys(Path(name).name for name in filenames if name))
    if not unique_names:
        return [], [], []

    stems = list(dict.fromkeys(Path(name).stem for name in unique_names))
    ensure_pdb_table_exists()
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT structure_name, (score_matrix IS NOT NULL) FROM pdb_structures WHERE structure_name = ANY(%s)",
                (stems,),
            )
            by_stem: dict[str, bool] = {}
            for structure_name, has_matrix in cur.fetchall():
                if structure_name:
                    by_stem[structure_name] = by_stem.get(structure_name, False) or bool(has_matrix)

    matched = [n for n in unique_names if Path(n).stem in by_stem]
    existing_matrix = [n for n in matched if by_stem[Path(n).stem]]
    unmatched = [n for n in unique_names if Path(n).stem not in by_stem]
    return matched, existing_matrix, unmatched


def update_pdb_score_matrix(filename: str, raw_bytes: bytes, conn: Any) -> None:
    """Validate and store CSV bytes on PDB rows with the matching filename stem.

    Args:
        filename: CSV filename or path whose stem identifies the stored structure.
        raw_bytes: Uploaded UTF-8 CSV payload to validate and store without rewriting.
        conn: Open PostgreSQL connection; the caller commits the transaction.

    Raises:
        ValueError: If the extension is unsupported or the CSV payload is invalid.
    """
    safe_name = Path(filename).name
    if Path(safe_name).suffix.lower() not in ALLOWED_CSV_EXTENSIONS:
        raise ValueError(f"Unsupported file '{safe_name}'. Only .csv files are allowed.")
    validated, min_val, max_val = validate_and_measure_score_matrix_csv(
        safe_name, raw_bytes
    )
    with conn.cursor() as cur:
        cur.execute(
            """
            UPDATE pdb_structures
            SET score_matrix = %s, score_matrix_min = %s, score_matrix_max = %s
            WHERE structure_name = %s
            """,
            (validated, min_val, max_val, Path(safe_name).stem),
        )


def upsert_pdb_content(
    filename: str,
    content: str,
    conn: Any | None = None,
    *,
    commit: bool = True,
    file_size: int | None = None,
) -> PdbMetadata:
    """Validate and upsert one raw PDB text payload into ``pdb_structures``.

    Args:
        filename: Original PDB filename (for example ``peptide_01.pdb``).
        content: Raw UTF-8 coordinate text of the PDB file.
        conn: Optional open PostgreSQL connection to reuse across batch items.
        commit: Whether to commit immediately when ``conn`` is supplied.
        file_size: Optional precomputed UTF-8 byte length of ``content``.

    Returns:
        Parsed ``PdbMetadata`` stored in PostgreSQL.

    Raises:
        ValueError: If the file extension is unsupported or the PDB has no coordinate records.
    """
    safe_name = Path(filename).name
    ext = Path(safe_name).suffix.lower()
    if ext not in ALLOWED_PDB_EXTENSIONS:
        raise ValueError(
            f"Unsupported file extension '{ext}' for '{safe_name}'. Only .pdb and .ent files are allowed."
        )

    meta = parse_pdb_content(safe_name, content, file_size=file_size)
    params = (
        meta.filename,
        meta.structure_name,
        meta.title,
        meta.header,
        meta.sequence,
        Jsonb([c.model_dump() for c in meta.chains]),
        meta.residue_count,
        meta.atom_count,
        meta.file_size,
        content,
    )

    if conn is not None:
        with conn.cursor() as cur:
            cur.execute(_UPSERT_PDB_SQL, params)
        if commit:
            conn.commit()
    else:
        ensure_pdb_table_exists()
        with get_db_connection() as own_conn:
            with own_conn.cursor() as cur:
                cur.execute(_UPSERT_PDB_SQL, params)
            own_conn.commit()
    return meta


def list_pdb_metadata() -> list[dict[str, Any]]:
    """Query metadata for all stored PDB structures without the coordinate text.

    Returns:
        List of metadata dictionaries ordered by ``residue_count DESC``.
    """
    ensure_pdb_table_exists()
    structures: list[dict[str, Any]] = []
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    id,
                    filename,
                    structure_name,
                    title,
                    header,
                    sequence,
                    chains,
                    residue_count,
                    atom_count,
                    file_size,
                    (score_matrix IS NOT NULL) AS has_score_matrix,
                    score_matrix_min,
                    score_matrix_max,
                    uploaded_at
                FROM pdb_structures
                ORDER BY residue_count DESC  
                """
            )
            for (
                row_id,
                filename,
                structure_name,
                title,
                header,
                sequence,
                chains,
                residue_count,
                atom_count,
                file_size,
                has_score_matrix,
                score_matrix_min,
                score_matrix_max,
                uploaded_at,
            ) in cur.fetchall():
                parsed_chains = (
                    json.loads(chains) if isinstance(chains, str) else (chains or [])
                )
                structures.append(
                    {
                        "id": row_id,
                        "filename": filename,
                        "structure_name": structure_name,
                        "title": title or "",
                        "header": header or "",
                        "sequence": sequence or "",
                        "chains": parsed_chains,
                        "residue_count": residue_count or 0,
                        "atom_count": atom_count or 0,
                        "file_size": file_size or 0,
                        "has_score_matrix": bool(has_score_matrix),
                        "score_matrix_min": float(score_matrix_min) if score_matrix_min is not None else None,
                        "score_matrix_max": float(score_matrix_max) if score_matrix_max is not None else None,
                        "uploaded_at": uploaded_at.isoformat() if uploaded_at else None,
                    }
                )
    return structures


def fetch_pdb_column(identifier: str, column: str) -> tuple[str, Any] | None:
    """Fetch a stored column, preferring an exact filename over a matching stem.

    Args:
        identifier: PDB filename or structure-name stem used to select a row.
        column: Database column to return, such as ``pdb_content`` or ``score_matrix``.

    Returns:
        The matched filename and column value, or ``None`` when no row matches.
        The highest row ID wins among equally preferred matches.
    """
    ensure_pdb_table_exists()
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                sql.SQL(
                    "SELECT filename, {col} FROM pdb_structures "
                    "WHERE filename = %s OR structure_name = %s "
                    "ORDER BY (filename = %s) DESC, id DESC LIMIT 1"
                ).format(col=sql.Identifier(column)),
                (identifier, Path(identifier).stem, identifier),
            )
            row = cur.fetchone()
    return (row[0], row[1]) if row else None
