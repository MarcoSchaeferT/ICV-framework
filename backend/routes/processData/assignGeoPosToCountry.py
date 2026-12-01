"""Assign country ISO codes to uploaded geometries in bounded SQL batches.

The worker caches a world-map spatial index per process, streams source rows
from PostgreSQL, and applies country matches through a temporary update table.
"""

import json
import os
import sys
import tarfile
from functools import lru_cache
from pathlib import Path
from typing import Callable, Optional

import numpy as np
import shapely
from dotenv import load_dotenv
from psycopg import sql
from shapely import wkt
from shapely.geometry import shape
from shapely.strtree import STRtree


# Load environment variables for standalone/script usage.
root_dir = Path(__file__).parent.parent.parent.parent
if str(root_dir) not in sys.path:
    sys.path.insert(0, str(root_dir))
dotenv_path = root_dir / ".env"
load_dotenv(dotenv_path=dotenv_path)

from backend.routes.setFilesToDB.db_utils import get_db_connection

_BATCH_SIZE = 10_000
_TEMP_UPDATE_TABLE = "country_assignment_updates"

# Polygons with more than this many vertices are skipped during country
# assignment — they are typically county/municipality boundaries that
# blow up memory when parsed into Shapely C-level geometry objects.
_MAX_VERTEX_COUNT = 10
# Fast pre-filter: a polygon with 10 vertices is at most ~300 chars of
# WKT.  Strings longer than this threshold are guaranteed to exceed the
# vertex limit and are skipped without parsing.
_MAX_GEOM_STR_LEN = 1_000


def load_world_map(path: Path):
    """Read the first GeoJSON member from a compressed world-map archive.

    Raises ``ValueError`` when no readable GeoJSON member is present.

    Args:
        path: Path to the compressed GeoJSON archive to load.
    """
    with tarfile.open(path, "r:gz") as tar:
        members = [
            member
            for member in tar.getmembers()
            if not member.name.split("/")[-1].startswith("._")
            and member.name.endswith(".json")
        ]
        if not members:
            raise ValueError(f"No GeoJSON file found in {path}")
        file = tar.extractfile(members[0])
        if file is None:
            raise ValueError(f"Could not extract GeoJSON from {path}")
        return json.loads(file.read().decode("utf-8"))


@lru_cache(maxsize=1)
def _load_country_index():
    """Index the world map used by the map endpoint once per worker."""
    backend_dir = Path(__file__).parent.parent.parent
    world_map_path = backend_dir / "assets" / "worldmap_midRes.geo.json.tgz"
    world_data = load_world_map(world_map_path)

    polygons = []
    iso_codes = []
    admin_names = []
    for feature in world_data["features"]:
        polygons.append(shape(feature["geometry"]))
        properties = feature["properties"]
        iso_codes.append(
            properties.get("iso_a3")
            or properties.get("ISO_A3")
            or properties.get("ISO3166-1-Alpha-3")
        )
        admin_names.append(
            properties.get("admin")
            or properties.get("ADMIN")
            or properties.get("name")
            or properties.get("NAME")
        )

    tree = STRtree(polygons)
    geometry_indices = {id(geometry): index for index, geometry in enumerate(polygons)}
    return tree, polygons, iso_codes, admin_names, geometry_indices


def parse_geometry(geo_str):
    """Parse one geometry for the compatibility fallback path.

    Args:
        geo_str: WKT geometry text read from the relation.
    """
    if not geo_str:
        return None
    geo_str = str(geo_str).strip()
    try:
        if geo_str.startswith("{"):
            return shape(json.loads(geo_str))
        return wkt.loads(geo_str)
    except Exception:
        return None


def _vectorized_updates(rows, tree, iso_codes, admin_names):
    """Assign a database batch using Shapely 2 vector operations.

    Args:
        rows: Batch of database rows to inspect or update.
        tree: Shapely spatial index of country polygons.
        iso_codes: ISO alpha-3 country codes aligned with indexed polygons.
        admin_names: Country names aligned with indexed polygons.
    """
    geometries = np.empty(len(rows), dtype=object)
    geometries[:] = None
    wkt_positions: list[int] = []
    wkt_values: list[str] = []
    geojson_positions: list[int] = []
    geojson_values: list[str] = []

    for position, (_, geometry_value) in enumerate(rows):
        if not geometry_value:
            continue
        geometry_text = str(geometry_value).strip()
        if not geometry_text:
            continue
        if len(geometry_text) > _MAX_GEOM_STR_LEN:
            continue
        if geometry_text.startswith("{"):
            geojson_positions.append(position)
            geojson_values.append(geometry_text)
        else:
            wkt_positions.append(position)
            wkt_values.append(geometry_text)

    if wkt_values:
        geometries[np.asarray(wkt_positions)] = shapely.from_wkt(
            wkt_values, on_invalid="ignore"
        )
    if geojson_values:
        geometries[np.asarray(geojson_positions)] = shapely.from_geojson(
            geojson_values, on_invalid="ignore"
        )

    valid_mask = ~shapely.is_missing(geometries) & ~shapely.is_empty(geometries)
    valid_mask &= shapely.get_num_coordinates(geometries) <= _MAX_VERTEX_COUNT
    valid_positions = np.flatnonzero(valid_mask)
    if valid_positions.size == 0:
        return []

    representative_points = shapely.point_on_surface(geometries[valid_positions])
    matches = tree.query(representative_points, predicate="within")

    updates = []
    assigned_positions = set()
    for point_position, country_position in matches.T:
        row_position = int(valid_positions[int(point_position)])
        if row_position in assigned_positions:
            continue
        assigned_positions.add(row_position)
        row_id = rows[row_position][0]
        country_index = int(country_position)
        updates.append(
            (row_id, iso_codes[country_index], admin_names[country_index])
        )
    return updates


def _scalar_updates(
    rows, tree, polygons, iso_codes, admin_names, geometry_indices
):
    """Compatibility path for Shapely versions without vectorized parsers.

    Args:
        rows: Batch of database rows to inspect or update.
        tree: Shapely spatial index of country polygons.
        polygons: Country polygons queried for geographic containment.
        iso_codes: ISO alpha-3 country codes aligned with indexed polygons.
        admin_names: Country names aligned with indexed polygons.
        geometry_indices: Indices relating spatial-index matches to country metadata.
    """
    updates = []
    for row_id, geometry_value in rows:
        row_geometry = parse_geometry(geometry_value)
        if row_geometry is None:
            continue
        if shapely.get_num_coordinates(row_geometry) > _MAX_VERTEX_COUNT:
            continue
        point = (
            row_geometry.representative_point()
            if row_geometry.geom_type != "Point"
            else row_geometry
        )
        for match in tree.query(point):
            if isinstance(match, (int, np.integer)):
                country_index = int(match)
            else:
                country_index = geometry_indices.get(id(match))
                if country_index is None:
                    continue
            if polygons[country_index].contains(point):
                updates.append(
                    (row_id, iso_codes[country_index], admin_names[country_index])
                )
                break
    return updates


def _country_updates(rows, country_index):
    """Match one database batch to countries with a scalar compatibility path.

    Vectorized Shapely matching is attempted first. A failure is logged and
    retried with per-geometry matching rather than aborting the upload.

    Args:
        rows: Batch of database rows to inspect or update.
        country_index: Prepared country geometry and metadata index.
    """
    tree, polygons, iso_codes, admin_names, geometry_indices = country_index
    if hasattr(shapely, "from_wkt") and hasattr(tree, "query"):
        try:
            return _vectorized_updates(rows, tree, iso_codes, admin_names)
        except Exception as vector_error:
            print(
                "WARNING: Vectorized country assignment failed for one batch; "
                f"using the compatibility path: {vector_error}"
            )
    return _scalar_updates(
        rows, tree, polygons, iso_codes, admin_names, geometry_indices
    )


def _apply_updates(writer_conn, table_name: str, updates) -> int:
    """COPY one result batch and apply it with a single set-based UPDATE.

    Args:
        writer_conn: Psycopg connection used for the batch update transaction.
        table_name: PostgreSQL relation name used by this operation.
        updates: Country assignment records to apply to matching row IDs.
    """
    if not updates:
        return 0

    with writer_conn.cursor() as cur:
        cur.execute(sql.SQL("TRUNCATE TABLE {}").format(sql.Identifier(_TEMP_UPDATE_TABLE)))
        copy_query = sql.SQL("COPY {} (id, iso_a3, admin) FROM STDIN").format(
            sql.Identifier(_TEMP_UPDATE_TABLE)
        )
        with cur.copy(copy_query) as copy:
            for update in updates:
                copy.write_row(update)
        cur.execute(
            sql.SQL(
                """
                UPDATE {target} AS target
                SET iso_a3 = updates.iso_a3,
                    admin = updates.admin
                FROM {updates} AS updates
                WHERE target.id = updates.id
                """
            ).format(
                target=sql.Identifier(table_name),
                updates=sql.Identifier(_TEMP_UPDATE_TABLE),
            )
        )
        updated_count = cur.rowcount
    writer_conn.commit()
    return updated_count


def assign_geo_pos_to_country(
    table_name: str,
    skip_existing: bool = True,
    progress_callback: Optional[Callable[[int, int], None]] = None,
    total_rows: Optional[int] = None,
    update_metadata: bool = True,
):
    """Write ``iso_a3`` and ``admin`` for geometries in a PostgreSQL table.

    Args:
        table_name: Relation containing ``id`` and ``geometry`` columns.
        skip_existing: Update only rows with no country code when true.
        progress_callback: Optional callback receiving processed and total rows.
        total_rows: Known row count; otherwise queried from PostgreSQL.
        update_metadata: Populate country columns in metadata unless this is
            an unpublished upload staging relation.

    Returns:
        Number of rows matched and updated with a country.

    The function adds missing country columns, streams rows in batches, and
    commits each update batch. Very complex polygons are skipped to bound
    memory use; metadata update failures are logged but do not stop matching.
    """
    print("Loading cached world map index...")
    country_index = _load_country_index()
    condition = "WHERE iso_a3 IS NULL OR iso_a3 = ''" if skip_existing else ""
    condition_sql = sql.SQL(condition)
    total_updated = 0
    processed_rows = 0

    with get_db_connection() as writer_conn:
        try:
            with writer_conn.cursor() as cur:
                cur.execute(
                    sql.SQL(
                        "ALTER TABLE {table} ADD COLUMN IF NOT EXISTS iso_a3 VARCHAR(3)"
                    ).format(table=sql.Identifier(table_name))
                )
                cur.execute(
                    sql.SQL(
                        "ALTER TABLE {table} ADD COLUMN IF NOT EXISTS admin VARCHAR(255)"
                    ).format(table=sql.Identifier(table_name))
                )
                cur.execute(
                    sql.SQL("DROP TABLE IF EXISTS {updates}").format(
                        updates=sql.Identifier(_TEMP_UPDATE_TABLE)
                    )
                )
                cur.execute(
                    sql.SQL(
                        """
                        CREATE TEMP TABLE {updates}
                        ON COMMIT PRESERVE ROWS
                        AS SELECT id, iso_a3, admin
                        FROM {target}
                        WITH NO DATA
                        """
                    ).format(
                        updates=sql.Identifier(_TEMP_UPDATE_TABLE),
                        target=sql.Identifier(table_name),
                    )
                )
                writer_conn.commit()

                if total_rows is None:
                    cur.execute(
                        sql.SQL("SELECT COUNT(*) FROM {table} {condition}").format(
                            table=sql.Identifier(table_name),
                            condition=condition_sql,
                        )
                    )
                    count_row = cur.fetchone()
                    total_rows = int(count_row[0]) if count_row else 0
                else:
                    total_rows = max(0, int(total_rows))
                writer_conn.commit()

            if update_metadata:
                try:
                    from backend.routes.columnMetadata.route_columnMetadata import (
                        populate_column_metadata,
                    )

                    populate_column_metadata(table_name, ["iso_a3", "admin"])
                except Exception as metadata_error:
                    print(
                        f"WARNING: Could not update column metadata for {table_name} "
                        f"(iso_a3, admin): {metadata_error}"
                    )

            # Stream bounded keyset pages on the single writer connection so each
            # upload uses at most one pooled connection and cannot deadlock
            # under concurrent uploads.
            last_id = None
            while True:
                where_parts: list[sql.Composed] = []
                query_params: list = []
                if last_id is not None:
                    where_parts.append(sql.SQL("id > %s"))
                    query_params.append(last_id)
                if skip_existing:
                    where_parts.append(sql.SQL("(iso_a3 IS NULL OR iso_a3 = '')"))

                where_clause = (
                    sql.SQL(" WHERE ") + sql.SQL(" AND ").join(where_parts)
                    if where_parts
                    else sql.SQL("")
                )
                batch_query = sql.SQL(
                    "SELECT id, geometry FROM {table}{where} ORDER BY id LIMIT %s"
                ).format(
                    table=sql.Identifier(table_name),
                    where=where_clause,
                )
                query_params.append(_BATCH_SIZE)

                with writer_conn.cursor() as read_cur:
                    read_cur.execute(batch_query, query_params)
                    rows = read_cur.fetchall()

                if not rows:
                    break
                last_id = rows[-1][0]
                updates = _country_updates(rows, country_index)
                total_updated += _apply_updates(writer_conn, table_name, updates)
                processed_rows += len(rows)
                if progress_callback:
                    progress_callback(processed_rows, total_rows)
            with writer_conn.cursor() as cur:
                cur.execute(
                    sql.SQL("CREATE INDEX IF NOT EXISTS {} ON {} (iso_a3)").format(
                        sql.Identifier(f"{table_name}_iso_a3_idx"),
                        sql.Identifier(table_name),
                    )
                )
            writer_conn.commit()
        finally:
            try:
                writer_conn.rollback()
                with writer_conn.cursor() as cur:
                    cur.execute(
                        sql.SQL("DROP TABLE IF EXISTS {updates}").format(
                            updates=sql.Identifier(_TEMP_UPDATE_TABLE)
                        )
                    )
                writer_conn.commit()
            except Exception:
                pass

    return total_updated


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python assignGeoPosToCountry.py <table_name>")
        sys.exit(1)
    assign_geo_pos_to_country(sys.argv[1], skip_existing="--all" not in sys.argv)
