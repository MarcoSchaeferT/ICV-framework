"""Compact map-grid queries and WKT grid geometry conversion."""

from dataclasses import dataclass
import json as JSON
import re
import struct
import time
from math import ceil, isfinite
from typing import List, Literal, Optional, Sequence
import uuid
import zlib

import numpy as np
from psycopg import sql

try:
  import orjson
except ImportError:  # Local development can still run before dependencies are refreshed.
  orjson = None

from backend.cache import make_cache_key, response_cache
from backend.routes.setFilesToDB.db_utils import get_db_connection
from .query_errors import QueryFailure, QueryFailureKind, QueryResult, database_failure, schema_failure
from .query_shared import (
    get_relation_schema, _append_equality_filters,
    conditionBuilderRange,
)

GRID_COORDINATE_RE = re.compile(
  r"([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)\s+"
  r"([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)"
)

def _extract_grid_corners_into(
  geometry: str,
  row_idx: int,
  lats: np.ndarray,
  lngs: np.ndarray,
) -> None:
  """Parse four WKT polygon corners directly into preallocated coordinate arrays.

  Args:
      geometry: WKT polygon string for one spatial grid cell.
      row_idx: Target row index in ``lats`` and ``lngs``.
      lats: Preallocated ``(N, 4)`` float64 latitude corner array.
      lngs: Preallocated ``(N, 4)`` float64 longitude corner array.
  """
  try:
    start = geometry.index("((") + 2
    end = geometry.rindex("))")
    tokens = geometry[start:end].split(",", 4)[:4]
    if len(tokens) == 4:
      for corner_idx, token in enumerate(tokens):
        longitude, latitude = token.strip().split()[:2]
        lats[row_idx, corner_idx] = float(latitude)
        lngs[row_idx, corner_idx] = float(longitude)
      return
  except (AttributeError, ValueError, IndexError):
    pass

  pairs = GRID_COORDINATE_RE.findall(geometry or "")
  if len(pairs) < 4:
    raise ValueError("The first grid geometry is not a valid polygon.")
  for corner_idx in range(4):
    lng_str, lat_str = pairs[corner_idx]
    lats[row_idx, corner_idx] = float(lat_str)
    lngs[row_idx, corner_idx] = float(lng_str)


def _grid_geometry_points(geometry: str) -> tuple[tuple[float, float], ...]:
  """Return the first four unique WKT polygon corners as ``(lat, lng)``.

  Args:
      geometry: WKT polygon with longitude-latitude coordinate pairs.
  """
  # Uploaded grids use simple POLYGON WKT. Splitting that common form is about
  # twice as fast as a full regex scan over hundreds of thousands of cells.
  try:
    start = geometry.index("((") + 2
    end = geometry.rindex("))")
    tokens = geometry[start:end].split(",", 4)[:4]
    points = []
    for token in tokens:
      longitude, latitude = token.strip().split()[:2]
      points.append((float(latitude), float(longitude)))
    if len(points) == 4:
      return tuple(points)
  except (AttributeError, ValueError, IndexError):
    pass

  pairs = GRID_COORDINATE_RE.findall(geometry or "")
  if len(pairs) < 4:
    raise ValueError("The first grid geometry is not a valid polygon.")
  return tuple((float(lat), float(lng)) for lng, lat in pairs[:4])


GRID_STRUCTURAL_COLUMNS = {
  "id", "geometry", "latitude", "longitude", "lat", "lon", "lng", "x", "y",
  "north", "south", "east", "west", "lat0", "lng0", "lat1", "lng1",
  "lat2", "lng2", "lat3", "lng3",
}
GRID_NUMERIC_TYPES = {
  "smallint", "integer", "bigint", "decimal", "numeric", "real",
  "double precision", "smallserial", "serial", "bigserial",
}


def _default_grid_feature(column_names: list[str], column_types: dict[str, str]) -> str:
  """Choose a stable numeric value column for a compact-grid bootstrap.

  Args:
      column_names: Column names in source order.
      column_types: PostgreSQL type names corresponding to the selected columns.
  """
  candidates = [
    name for name in column_names
    if name.lower() not in GRID_STRUCTURAL_COLUMNS
    and column_types.get(name, "").lower() in GRID_NUMERIC_TYPES
  ]
  if not candidates:
    return ""
  return candidates[ceil(len(candidates) / 2) - 1]


def _build_base_grid_conditions(
  relationName: str,
  column_names: list[str],
  filterBy: Optional[List[str]],
  filterValue: Optional[List[str]],
  startDate: Optional[str],
  endDate: Optional[str],
  aggregation_level: Optional[str] = None,
  targetDate: Optional[str] = None,
) -> tuple[list[sql.Composed], list]:
  """Build shared spatial/temporal WHERE predicates without feature null-filtering.

  Args:
      relationName: PostgreSQL relation name selected for this operation.
      column_names: Column names present in ``relationName``.
      filterBy: Equality-filter column names.
      filterValue: Equality-filter values paired with ``filterBy``.
      startDate: Inclusive date range start in ``YYYY-MM-DD`` format.
      endDate: Inclusive date range end in ``YYYY-MM-DD`` format.
      aggregation_level: Optional aggregation-level equality filter.
      targetDate: Snapshot date in ``YYYY-MM-DD`` format.
  """
  conditions: list[sql.Composed] = []
  params: list = []
  _append_equality_filters(conditions, params, filterBy, filterValue)

  if startDate and endDate and "date" in column_names:
    conditions.append(conditionBuilderRange(startDate, endDate, "date", params))
  if aggregation_level and "aggregation_level" in column_names:
    conditions.append(sql.SQL("aggregation_level = %s"))
    params.append(aggregation_level)
  if "datenstand" in column_names:
    filter_date = targetDate or endDate or startDate
    if filter_date:
      conditions.append(
        sql.SQL("datenstand = (SELECT MAX(datenstand) FROM {} WHERE datenstand <= %s)").format(
          sql.Identifier(relationName)
        )
      )
      params.append(filter_date)
    else:
      conditions.append(
        sql.SQL("datenstand = (SELECT MAX(datenstand) FROM {})").format(sql.Identifier(relationName))
      )
  return conditions, params


# ---------------------------------------------------------------------------
# Binary map-grid-v2: shared per-relation geometry cache + TypedArray payload
# ---------------------------------------------------------------------------

BINARY_GRID_MAGIC = b"ICVGRID2"
GridGeometryMode = Literal["uniform-nw", "bounds", "corners"]
GridBinaryPart = Literal["geometry", "values", "full"]


@dataclass(frozen=True, slots=True)
class CachedGridGeometry:
  """Compact NumPy-backed grid cell geometry cached once per relation/filter scope.

  Attributes:
      ids_bytes: Little-endian serialized row identifier bytes.
      id_type: Element type used for ``ids_bytes`` (``int32`` or ``float64``).
      id_digest: CRC32 digest of ``ids_bytes`` for verifying value-slice alignment.
      coords_bytes: Little-endian float32 coordinate buffer matching ``geometry_mode``.
      geometry_mode: Selected lossless packing layout (``uniform-nw``, ``bounds``, or ``corners``).
      cell_size: Reference cell angular height and width ``[lat, lng]`` in degrees.
      row_count: Number of grid cells in the cached geometry.
      header: Column names exposed by the source PostgreSQL relation.
  """

  ids_bytes: bytes
  id_type: Literal["int32", "float64"]
  id_digest: int
  coords_bytes: bytes
  geometry_mode: GridGeometryMode
  cell_size: list[float]
  row_count: int
  header: list[str]


async def _fetch_grid_tuples(
  query: sql.Composed,
  params: Sequence[object],
  fetch_size: int = 20_000,
) -> list[tuple]:
  """Stream SQL tuples via a server-side cursor without constructing row dicts.

  Args:
      query: Parameterized SQL SELECT statement.
      params: Bound SQL values in placeholder order.
      fetch_size: Number of rows fetched per server-side cursor batch.
  """
  rows: list[tuple] = []
  with get_db_connection() as conn:
    cursor_name = f"icv_grid_{uuid.uuid4().hex}"
    with conn.cursor(name=cursor_name) as cur:
      cur.execute(query, params)
      if not cur.description:
        return rows
      while True:
        batch = cur.fetchmany(fetch_size)
        if not batch:
          break
        rows.extend(batch)
  return rows


def _encode_ids_buffer(ids: Sequence[int] | np.ndarray) -> tuple[bytes, Literal["int32", "float64"], int]:
  """Serialize row IDs to little-endian int32 (or float64 when outside int32 bounds).

  Args:
      ids: Integer database row identifiers in query order.
  """
  if len(ids) == 0:
    return b"", "int32", 0
  arr = ids if isinstance(ids, np.ndarray) and ids.dtype == np.int64 else np.asarray(ids, dtype=np.int64)
  if int(arr.min()) >= -2_147_483_648 and int(arr.max()) <= 2_147_483_647:
    raw = arr.astype("<i4", copy=False).tobytes()
    return raw, "int32", zlib.crc32(raw) & 0xFFFFFFFF
  raw = arr.astype("<f8", copy=False).tobytes()
  return raw, "float64", zlib.crc32(raw) & 0xFFFFFFFF


def _pack_geometry_arrays(
  raw_rows: Sequence[tuple],
  has_id: bool,
  header: list[str],
  *,
  geometry_col_idx: int | None = None,
) -> CachedGridGeometry:
  """Convert raw ``(id?, geometry)`` SQL tuples into lossless binary grid geometry.

  Automatically selects the smallest exact representation:
  - ``uniform-nw`` (``float32[N, 2]``): axis-aligned uniform cells at any resolution
  - ``bounds`` (``float32[N, 4]``): axis-aligned variable-resolution cells
  - ``corners`` (``float32[N, 8]``): rotated or non-axis-aligned quad cells

  Args:
      raw_rows: Raw SQL tuples containing ``(id, geometry)`` or ``(geometry,)``.
      has_id: Whether each tuple starts with a database primary-key ``id``.
      header: Column names present in the queried relation.
      geometry_col_idx: Optional explicit tuple index for the geometry column.
  """
  row_count = len(raw_rows)
  if row_count == 0:
    return CachedGridGeometry(
      ids_bytes=b"",
      id_type="int32",
      id_digest=0,
      coords_bytes=b"",
      geometry_mode="uniform-nw",
      cell_size=[0.0, 0.0],
      row_count=0,
      header=header,
    )

  geom_idx = geometry_col_idx if geometry_col_idx is not None else (1 if has_id else 0)
  ids = np.empty(row_count, dtype=np.int64)
  lats = np.empty((row_count, 4), dtype=np.float64)
  lngs = np.empty((row_count, 4), dtype=np.float64)

  for index, row in enumerate(raw_rows):
    ids[index] = int(row[0]) if has_id else index + 1
    _extract_grid_corners_into(row[geom_idx], index, lats, lngs)

  ids_bytes, id_type, id_digest = _encode_ids_buffer(ids)
  north = lats.max(axis=1)
  south = lats.min(axis=1)
  west = lngs.min(axis=1)
  east = lngs.max(axis=1)

  d_lat = north - south
  d_lng = east - west
  d_lat0 = float(d_lat[0])
  d_lng0 = float(d_lng[0])
  min_d_lat = float(d_lat.min())
  min_d_lng = float(d_lng.min())

  tol_lat = max(1e-6, 1e-4 * max(1e-6, min_d_lat))
  tol_lng = max(1e-6, 1e-4 * max(1e-6, min_d_lng))

  is_axis_aligned = bool(
    min_d_lat > 0.0
    and min_d_lng > 0.0
    and np.all((np.abs(lats - north[:, None]) <= tol_lat) | (np.abs(lats - south[:, None]) <= tol_lat))
    and np.all((np.abs(lngs - west[:, None]) <= tol_lng) | (np.abs(lngs - east[:, None]) <= tol_lng))
  )

  is_uniform = bool(
    is_axis_aligned
    and d_lat0 > 0.0
    and d_lng0 > 0.0
    and np.all(np.abs(d_lat - d_lat0) <= tol_lat)
    and np.all(np.abs(d_lng - d_lng0) <= tol_lng)
  )

  if is_uniform:
    geometry_mode: GridGeometryMode = "uniform-nw"
    coords_bytes = np.column_stack((north, west)).astype("<f4", copy=False).tobytes()
  elif is_axis_aligned:
    geometry_mode = "bounds"
    coords_bytes = np.column_stack((north, south, west, east)).astype("<f4", copy=False).tobytes()
  else:
    geometry_mode = "corners"
    interleaved = np.empty((row_count, 8), dtype=np.float32)
    interleaved[:, 0::2] = lats.astype(np.float32, copy=False)
    interleaved[:, 1::2] = lngs.astype(np.float32, copy=False)
    coords_bytes = interleaved.astype("<f4", copy=False).tobytes()

  return CachedGridGeometry(
    ids_bytes=ids_bytes,
    id_type=id_type,
    id_digest=id_digest,
    coords_bytes=coords_bytes,
    geometry_mode=geometry_mode,
    cell_size=[d_lat0, d_lng0],
    row_count=row_count,
    header=header,
  )


def _coerce_float32(value: object) -> float:
  """Convert a database scalar into float or NaN so missing values stay distinct from zero.

  Args:
      value: Raw database cell scalar value.
  """
  if value is None or isinstance(value, bool):
    return float("nan")
  if isinstance(value, (int, float)):
    numeric = float(value)
    return numeric if isfinite(numeric) else float("nan")
  text = str(value).strip()
  if not text or text.lower() in ("null", "nan"):
    return float("nan")
  try:
    numeric = float(text)
    return numeric if isfinite(numeric) else float("nan")
  except ValueError:
    return float("nan")


def _pack_values_array(
  raw_rows: Sequence[tuple],
  has_id: bool,
  *,
  compute_digest: bool = True,
  value_col_idx: int | None = None,
) -> tuple[bytes, list[float], int, int]:
  """Serialize feature scalars into little-endian float32 bytes and compute finite bounds.

  Args:
      raw_rows: Raw SQL tuples containing ``(id, feature)`` or ``(feature,)``.
      has_id: Whether each tuple starts with a database primary-key ``id``.
      compute_digest: Whether to hash row IDs into a CRC32 alignment digest.
      value_col_idx: Optional explicit tuple index for the feature column.
  """
  row_count = len(raw_rows)
  if row_count == 0:
    return b"", [0.0, 0.0], 0, 0

  val_idx = value_col_idx if value_col_idx is not None else (1 if has_id else 0)
  values_arr = np.empty(row_count, dtype="<f4")
  ids_arr = np.empty(row_count, dtype=np.int64) if compute_digest else None
  nan_val = float("nan")

  for index, row in enumerate(raw_rows):
    if ids_arr is not None:
      ids_arr[index] = int(row[0]) if has_id else index + 1
    raw_val = row[val_idx]
    val_type = type(raw_val)
    if val_type is float or val_type is int:
      numeric = float(raw_val)
      values_arr[index] = numeric if isfinite(numeric) else nan_val
    else:
      values_arr[index] = _coerce_float32(raw_val)

  id_digest = _encode_ids_buffer(ids_arr)[2] if ids_arr is not None else 0
  finite_mask = np.isfinite(values_arr)
  if np.any(finite_mask):
    finite_vals = values_arr[finite_mask]
    feature_range = [float(finite_vals.min()), float(finite_vals.max())]
  else:
    feature_range = [0.0, 0.0]

  return values_arr.tobytes(), feature_range, row_count, id_digest


def encode_binary_grid_frame(
  *,
  relation_name: str,
  header: list[str],
  part: GridBinaryPart,
  row_count: int,
  geometry_mode: GridGeometryMode,
  cell_size: list[float],
  id_type: Literal["int32", "float64"],
  id_digest: int,
  ids_bytes: bytes = b"",
  coords_bytes: bytes = b"",
  values_bytes: bytes = b"",
  feature_name: str = "",
  feature_range: Sequence[float] = (0.0, 0.0),
) -> bytes:
  """Assemble one ``ICVGRID2`` binary frame with 8-byte aligned payload offsets.

  Args:
      relation_name: PostgreSQL relation name queried for this frame.
      header: Column names exposed by the queried relation.
      part: Payload slice encoded in this frame (``geometry``, ``values``, or ``full``).
      row_count: Number of grid cells represented by the frame.
      geometry_mode: Coordinate packing layout (``uniform-nw``, ``bounds``, or ``corners``).
      cell_size: Reference cell angular dimensions ``[lat, lng]`` in degrees.
      id_type: Element type used for ``ids_bytes`` (``int32`` or ``float64``).
      id_digest: CRC32 digest of the row ID array for alignment checks.
      ids_bytes: Optional little-endian row identifier bytes.
      coords_bytes: Optional little-endian float32 coordinate bytes.
      values_bytes: Optional little-endian float32 feature value bytes.
      feature_name: Queried numeric feature column name.
      feature_range: Finite ``[min, max]`` bounds for the feature values.
  """
  metadata = {
    "format": "map-grid-v2",
    "relationName": relation_name,
    "header": header,
    "part": part,
    "rowCount": row_count,
    "geometryMode": geometry_mode,
    "cellSize": list(cell_size),
    "idType": id_type,
    "idDigest": id_digest,
    "hasIds": len(ids_bytes) > 0,
    "hasCoords": len(coords_bytes) > 0,
    "hasValues": len(values_bytes) > 0,
    "featureName": feature_name,
    "featureRange": [float(feature_range[0]), float(feature_range[1])],
  }
  if orjson is not None:
    meta_bytes = orjson.dumps(metadata)
  else:
    meta_bytes = JSON.dumps(metadata, ensure_ascii=False, separators=(",", ":")).encode("utf-8")

  # Pad JSON header so (12 + header_len) is 8-byte aligned for TypedArray views.
  padding_len = (8 - ((12 + len(meta_bytes)) % 8)) % 8
  padded_header = meta_bytes + (b" " * padding_len)
  prefix = BINARY_GRID_MAGIC + struct.pack("<I", len(padded_header))
  return b"".join((prefix, padded_header, ids_bytes, coords_bytes, values_bytes))


def _grid_geometry_cache_key(
  relationName: str,
  filterBy: Optional[List[str]],
  filterValue: Optional[List[str]],
  startDate: Optional[str],
  endDate: Optional[str],
  aggregation_level: Optional[str] = None,
  targetDate: Optional[str] = None,
) -> str:
  """Build the shared cache key for compact grid geometry.

  Args:
      relationName: PostgreSQL relation name selected for this operation.
      filterBy: Equality-filter column names.
      filterValue: Equality-filter values paired with ``filterBy``.
      startDate: Inclusive date range start in ``YYYY-MM-DD`` format.
      endDate: Inclusive date range end in ``YYYY-MM-DD`` format.
      aggregation_level: Optional aggregation-level equality filter.
      targetDate: Requested report or snapshot date in ``YYYY-MM-DD`` format.
  """
  return make_cache_key(
    "gridGeom:v1",
    relationName,
    tuple(filterBy or ()),
    tuple(filterValue or ()),
    startDate,
    endDate,
    aggregation_level,
    targetDate,
  )


async def get_or_build_grid_geometry(
  relationName: str,
  column_names: list[str],
  filterBy: Optional[List[str]],
  filterValue: Optional[List[str]],
  startDate: Optional[str],
  endDate: Optional[str],
  aggregation_level: Optional[str] = None,
  targetDate: Optional[str] = None,
) -> CachedGridGeometry:
  """Return cached binary grid geometry for a relation and base filter scope.

  Args:
      relationName: PostgreSQL relation name selected for this operation.
      column_names: Column names present in ``relationName``.
      filterBy: Equality-filter column names.
      filterValue: Equality-filter values paired with ``filterBy``.
      startDate: Inclusive date range start in ``YYYY-MM-DD`` format.
      endDate: Inclusive date range end in ``YYYY-MM-DD`` format.
      aggregation_level: Optional aggregation-level equality filter.
      targetDate: Requested report or snapshot date in ``YYYY-MM-DD`` format.
  """
  geom_key = _grid_geometry_cache_key(
    relationName, filterBy, filterValue,
    startDate, endDate, aggregation_level, targetDate,
  )
  cached = response_cache.get(geom_key)
  if isinstance(cached, CachedGridGeometry):
    return cached

  conditions, params = _build_base_grid_conditions(
    relationName, column_names, filterBy, filterValue,
    startDate, endDate, aggregation_level, targetDate,
  )
  where_clause = sql.SQL(" WHERE ") + sql.SQL(" AND ").join(conditions) if conditions else sql.SQL("")
  has_id = "id" in column_names
  select_items = [sql.Identifier("id"), sql.Identifier("geometry")] if has_id else [sql.Identifier("geometry")]
  query = sql.SQL("SELECT {} FROM {}{}").format(
    sql.SQL(", ").join(select_items),
    sql.Identifier(relationName),
    where_clause,
  )
  if has_id:
    query += sql.SQL(" ORDER BY id")

  raw_rows = await _fetch_grid_tuples(query, params)
  geometry = _pack_geometry_arrays(raw_rows, has_id=has_id, header=column_names)
  response_cache.set(
    geom_key,
    geometry,
    scopes=(relationName,),
    size_bytes=len(geometry.ids_bytes) + len(geometry.coords_bytes),
  )
  return geometry


async def _query_full_grid_and_cache_geometry(
  *,
  relationName: str,
  column_names: list[str],
  feature: str,
  geom_key: str,
  has_id: bool,
  where_clause: sql.Composed,
  params: list,
) -> tuple[CachedGridGeometry, bytes, list[float]]:
  """Fetch ``(id?, geometry, feature)`` in one scan and populate the geometry cache.

  Args:
      relationName: PostgreSQL relation name selected for this operation.
      column_names: Column names present in ``relationName``.
      feature: Numeric feature column queried alongside geometry.
      geom_key: Deterministic geometry cache key.
      has_id: Whether the relation includes a primary-key ``id`` column.
      where_clause: Parameterized SQL WHERE clause.
      params: Bound SQL values in placeholder order.
  """
  select_items = (
    [sql.Identifier("id"), sql.Identifier("geometry"), sql.Identifier(feature)]
    if has_id
    else [sql.Identifier("geometry"), sql.Identifier(feature)]
  )
  full_query = sql.SQL("SELECT {} FROM {}{}").format(
    sql.SQL(", ").join(select_items),
    sql.Identifier(relationName),
    where_clause,
  )
  if has_id:
    full_query += sql.SQL(" ORDER BY id")

  combined_rows = await _fetch_grid_tuples(full_query, params)
  geom = _pack_geometry_arrays(
    combined_rows,
    has_id=has_id,
    header=column_names,
    geometry_col_idx=1 if has_id else 0,
  )
  values_bytes, feature_range, _, _ = _pack_values_array(
    combined_rows,
    has_id=has_id,
    compute_digest=False,
    value_col_idx=2 if has_id else 1,
  )
  response_cache.set(
    geom_key,
    geom,
    scopes=(relationName,),
    size_bytes=len(geom.ids_bytes) + len(geom.coords_bytes),
  )
  return geom, values_bytes, feature_range


async def getDBdata_mapGridV2(
  relationName: str,
  feature: str,
  part: GridBinaryPart,
  filterBy: Optional[List[str]],
  filterValue: Optional[List[str]],
  startDate: Optional[str],
  endDate: Optional[str],
  aggregation_level: Optional[str] = None,
  targetDate: Optional[str] = None,
) -> QueryResult:
  """Return an ``ICVGRID2`` binary frame for ``part`` (``geometry``, ``values``, or ``full``).

  Args:
      relationName: PostgreSQL relation name selected for this operation.
      feature: Numeric feature column (ignored when ``part == "geometry"``).
      part: Payload slice to emit: ``geometry``, ``values``, or ``full``.
      filterBy: Column names parsed from the legacy equality-filter query argument.
      filterValue: Equality-filter values paired positionally with ``filterBy``.
      startDate: Inclusive range start in ``YYYY-MM-DD`` format.
      endDate: Inclusive range end in ``YYYY-MM-DD`` format.
      aggregation_level: Optional aggregation-level equality filter.
      targetDate: Requested report or snapshot date in ``YYYY-MM-DD`` format.
  """
  start_time = time.time()
  schema = await get_relation_schema(relationName)
  if schema.get("error"):
    return QueryResult(failure=schema_failure(schema))
  column_names = list(schema["columns"].keys())
  if "geometry" not in column_names:
    return QueryResult(failure=QueryFailure("Compact map grids require a geometry column.", QueryFailureKind.EMPTY))
  if part != "geometry" and (not feature or feature not in column_names):
    return QueryResult(failure=QueryFailure("Compact map grids require a valid feature column.", QueryFailureKind.EMPTY))

  try:
    if part == "geometry":
      geom = await get_or_build_grid_geometry(
        relationName, column_names, filterBy, filterValue,
        startDate, endDate, aggregation_level, targetDate,
      )
      frame = encode_binary_grid_frame(
        relation_name=relationName,
        header=column_names,
        part="geometry",
        row_count=geom.row_count,
        geometry_mode=geom.geometry_mode,
        cell_size=geom.cell_size,
        id_type=geom.id_type,
        id_digest=geom.id_digest,
        ids_bytes=geom.ids_bytes,
        coords_bytes=geom.coords_bytes,
      )
      print(f"Binary grid geometry ({geom.geometry_mode}, {geom.row_count} cells) in {time.time() - start_time:.3f}s")
      return QueryResult(frame)

    conditions, params = _build_base_grid_conditions(
      relationName, column_names, filterBy, filterValue,
      startDate, endDate, aggregation_level, targetDate,
    )
    where_clause = sql.SQL(" WHERE ") + sql.SQL(" AND ").join(conditions) if conditions else sql.SQL("")
    has_id = "id" in column_names

    if part == "full":
      geom_key = _grid_geometry_cache_key(
        relationName, filterBy, filterValue,
        startDate, endDate, aggregation_level, targetDate,
      )
      cached_geom = response_cache.get(geom_key)
      if not isinstance(cached_geom, CachedGridGeometry):
        geom, values_bytes, feature_range = await _query_full_grid_and_cache_geometry(
          relationName=relationName,
          column_names=column_names,
          feature=feature,
          geom_key=geom_key,
          has_id=has_id,
          where_clause=where_clause,
          params=params,
        )
      else:
        select_items = (
          [sql.Identifier("id"), sql.Identifier(feature)]
          if has_id
          else [sql.Identifier(feature)]
        )
        val_query = sql.SQL("SELECT {} FROM {}{}").format(
          sql.SQL(", ").join(select_items),
          sql.Identifier(relationName),
          where_clause,
        )
        if has_id:
          val_query += sql.SQL(" ORDER BY id")
        val_rows = await _fetch_grid_tuples(val_query, params)
        values_bytes, feature_range, val_count, val_digest = _pack_values_array(
          val_rows, has_id=has_id, compute_digest=True,
        )
        if (
          cached_geom.row_count != val_count
          or (cached_geom.row_count > 0 and cached_geom.id_digest != val_digest)
        ):
          # Self-heal when cached geometry is out of sync with newly queried values.
          geom, values_bytes, feature_range = await _query_full_grid_and_cache_geometry(
            relationName=relationName,
            column_names=column_names,
            feature=feature,
            geom_key=geom_key,
            has_id=has_id,
            where_clause=where_clause,
            params=params,
          )
        else:
          geom = cached_geom

      frame = encode_binary_grid_frame(
        relation_name=relationName,
        header=column_names,
        part="full",
        row_count=geom.row_count,
        geometry_mode=geom.geometry_mode,
        cell_size=geom.cell_size,
        id_type=geom.id_type,
        id_digest=geom.id_digest,
        ids_bytes=geom.ids_bytes,
        coords_bytes=geom.coords_bytes,
        values_bytes=values_bytes,
        feature_name=feature,
        feature_range=feature_range,
      )
      print(f"Binary grid full ({feature}, {geom.geometry_mode}, {geom.row_count} cells) in {time.time() - start_time:.3f}s")
      return QueryResult(frame)

    select_items = (
      [sql.Identifier("id"), sql.Identifier(feature)]
      if has_id
      else [sql.Identifier(feature)]
    )
    val_query = sql.SQL("SELECT {} FROM {}{}").format(
      sql.SQL(", ").join(select_items),
      sql.Identifier(relationName),
      where_clause,
    )
    if has_id:
      val_query += sql.SQL(" ORDER BY id")

    val_rows = await _fetch_grid_tuples(val_query, params)
    values_bytes, feature_range, val_count, val_digest = _pack_values_array(val_rows, has_id=has_id)

    frame = encode_binary_grid_frame(
      relation_name=relationName,
      header=column_names,
      part="values",
      row_count=val_count,
      geometry_mode="uniform-nw",
      cell_size=[0.0, 0.0],
      id_type="int32",
      id_digest=val_digest,
      values_bytes=values_bytes,
      feature_name=feature,
      feature_range=feature_range,
    )
    print(f"Binary grid values ({feature}, {val_count} cells) in {time.time() - start_time:.3f}s")
    return QueryResult(frame)
  except Exception as e:
    print("ERROR BINARY GRID QUERY", e)
    return QueryResult(failure=database_failure(e))
