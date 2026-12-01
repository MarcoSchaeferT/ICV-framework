"""Serve cached PostgreSQL queries and binary grids for Vis. Interface views.

The ``/api/getDataFromDB`` blueprint returns a common JSON response envelope for
single fields, counts, and multi-column charts, plus binary ``map-grid-v2``
(``ICVGRID2``) frames for spatial grid maps. Successful responses may be gzip
encoded and cached by relation scope.
"""

from flask import request, jsonify, Blueprint, make_response, Response
from backend.routes.setFilesToDB.db_utils import (
    format_db_error,
    is_connection_error,
)
from backend.cache import response_cache, make_cache_key
from backend.upload_staging import is_upload_staging_relation
from dataclasses import dataclass
import gzip
from math import ceil
from pydantic import BaseModel, ValidationError
from backend.schemas import BaseSchema, RelationName
from typing import Optional
from flasgger import swag_from
import json as JSON

try:
  import orjson
except ImportError:  # Local development can still run before dependencies are refreshed.
  orjson = None

from .query_shared import (
    get_relation_schema, get_feature_column_type, consumeARGSvalues,
    _parse_request_filters, _append_equality_filters, conditionBuilderEquals,
    _append_filter_condition, conditionBuilderFeatureNotEmpty,
    get_not_in_values, conditionBuilderRange,
)
from .query_grid import getDBdata_mapGridV2, _default_grid_feature
from .query_rows import getDBdata_singleCol, getDBdata_allCols, getDBdata_selectedCols
from .query_aggregates import (
    getDBdata_singleColCount, getDBdata_groupedCount, getDBdata_singleColUnique,
    getDBdata_singleColMinMax,
)
from .query_series import getDBdata_multiCol
from .query_errors import QueryFailureKind, QueryResult

# Blueprint configuration
route_getDataFromDB = Blueprint('getDataFromDB', __name__)

#***************#
# *** Route *** #
#***************#
class RequestParams(BaseSchema):
  """Validated query parameters accepted by the database endpoint.

  The ``features`` path returns selected row objects, applies paired equality
  filters and its own limit. A single ``feature`` request and ``map-grid-v2``
  take different query paths.

  Attributes:
    relationName: Non-empty PostgreSQL relation name to query.
    feature: Single column name, ``ALL``, or a numbered-series prefix ending
      in ``*``; an empty value selects a default column.
    features: Comma-separated column names for the bounded row response.
    limit: Maximum rows for ``features``; omitted means 100, ``-1`` means no
      limit, and values over 10000 are capped.
    filterBy: Legacy quoted list of equality-filter column names; supply with
      ``filterValue`` and use equal entry counts.
    filterValue: Values paired with ``filterBy``; ``ALL`` skips a filter.
    startDate: Inclusive range start as ``YYYY-MM-DD``, for example ``2020-01-01``.
    endDate: Inclusive range end as ``YYYY-MM-DD``, for example ``2020-12-31``.
    targetDate: Snapshot date as ``YYYY-MM-DD`` for date-aware relations.
    task: Optional operation such as ``getCount`` or ``getGroupedCount``.
    aggregation_level: Optional aggregation-level equality filter.
    responseFormat: ``map-grid-v2`` returns a binary ``ICVGRID2`` TypedArray payload.
    part: Optional binary grid slice for ``map-grid-v2``: ``geometry``,
      ``values``, or ``full`` (default).
    groupBy: Existing category column required by ``getGroupedCount``.
    aggregateByLocation: When ``True`` and ``latitude``/``longitude`` exist,
      aggregate single-feature rows by ``(latitude, longitude)`` in SQL.
    includeGeometry: When ``False`` and ``latitude``/``longitude`` exist,
      omit ``geometry`` from single-feature ``SELECT`` projections.
    orderById: When ``False``, skip ``ORDER BY id`` on single-feature queries.

  Example:
    RequestParams(
      relationName="seas5_forecast_albopictus_habitat_probability",
      feature="forecast_aug_2026",
      responseFormat="map-grid-v2",
    )
  """
  relationName: RelationName
  feature: str = ""
  features: Optional[str] = None
  limit: Optional[int] = None
  filterBy: Optional[str] = None
  filterValue: Optional[str] = None
  startDate: Optional[str] = None
  endDate: Optional[str] = None
  targetDate: Optional[str] = None
  task: Optional[str] = None
  aggregation_level: Optional[str] = None
  responseFormat: Optional[str] = None
  part: Optional[str] = None
  groupBy: Optional[str] = None
  aggregateByLocation: bool = False
  includeGeometry: bool = True
  orderById: bool = True

class ResponseJson(BaseModel):
  """Common JSON envelope for database rows, aggregates, and grid payloads.

  ``response`` varies with the requested task. Errors use the same envelope
  with a non-2xx HTTP status and ``response=None``. ``rowLimit`` and
  ``isTruncated`` describe the bounded ``features`` variant.

  Attributes:
    relationName: Name of the queried relation; empty before validation.
    header: Column names exposed for the selected relation.
    response: Rows, aggregate result, compact grid, or ``None`` on error.
    error: Error text or ``None`` for a successful response.
    isTruncated: Whether a bounded ``features`` response omitted later rows.
    rowLimit: Applied ``features`` row limit, or ``None`` otherwise.

  Example:
    ```python
    payload = ResponseJson(
      relationName="world_mosquitos_2014_2025_gdf_mosquito_amount",
      header=["id", "geometry", "mosquito_amount"],
      response=[{"id": 1, "geometry": "POINT (13.405 52.52)", "feature": 42}],
      error=None,
    )
    ```
  """
  relationName: str
  header: list[str]
  response: object
  error: str | None = None
  isTruncated: bool = False
  rowLimit: int | None = None


@dataclass(frozen=True, slots=True)
class CachedJSONResponse:
  """Serialized response bytes plus encoding and uncompressed byte length.

  Attributes:
    body: UTF-8 JSON bytes, optionally gzip-compressed.
    encoding: ``identity`` or ``gzip`` content encoding.
    uncompressed_length: JSON byte count before optional compression.
  """
  body: bytes
  encoding: str
  uncompressed_length: int


def _response_payload(response_json: ResponseJson) -> dict:
  """Build the response envelope without recursively copying large payloads.

  Args:
      response_json: Validated response envelope to convert into a dictionary.
  """
  return {
    "relationName": response_json.relationName,
    "header": response_json.header,
    "response": response_json.response,
    "error": response_json.error,
    "isTruncated": response_json.isTruncated,
    "rowLimit": response_json.rowLimit,
  }


def _error_response(response_json: ResponseJson, status: int) -> tuple[Response, int]:
  """Return a non-cacheable error using the normal query response envelope.

  Args:
      response_json: Query envelope containing the error text.
      status: HTTP status describing the failure category.
  """
  response_json.response = None
  response_json.isTruncated = False
  response_json.rowLimit = None
  return jsonify(_response_payload(response_json)), status


_QUERY_FAILURE_STATUS = {
  QueryFailureKind.EMPTY: 422,
  QueryFailureKind.UNAVAILABLE: 503,
  QueryFailureKind.INTERNAL: 500,
}


async def _query_single_feature_mode(
  params: RequestParams,
  feature: str,
  is_feature_scan: bool,
  filter_by: list[str],
  filter_value: list[str],
) -> QueryResult:
  """Dispatch one validated single-feature request to its query mode.

  Args:
      params: Validated HTTP query fields, including dates and task selection.
      feature: Resolved existing feature column or ``ALL`` selector.
      is_feature_scan: Whether a trailing ``*`` requested numbered columns.
      filter_by: Parsed equality-filter column names.
      filter_value: Values paired with those filter columns.
  """
  if params.responseFormat == "map-grid-v2":
    part = (params.part or "full")
    return await getDBdata_mapGridV2(
      params.relationName, feature, part, filter_by, filter_value,  # type: ignore[arg-type]
      params.startDate, params.endDate, params.aggregation_level, params.targetDate,
    )
  if is_feature_scan:
    row_limit = _resolve_optional_row_limit(params.limit)
    return await getDBdata_multiCol(
      params.relationName, feature, filter_by, filter_value,
      params.startDate, params.endDate, params.aggregation_level,
      row_limit=row_limit,
    )
  if feature == "ALL":
    row_limit = _resolve_optional_row_limit(params.limit)
    return await getDBdata_allCols(
      params.relationName, params.targetDate, params.startDate, params.endDate,
      row_limit=row_limit,
    )
  if params.task == "getUniqueEntries":
    return await getDBdata_singleColUnique(params.relationName, feature)
  if params.task == "getMinMax":
    return await getDBdata_singleColMinMax(params.relationName, feature)
  if params.task == "getCount":
    return await getDBdata_singleColCount(
      params.relationName, feature, filter_by, filter_value,
    )
  if params.task == "getGroupedCount":
    return await getDBdata_groupedCount(
      params.relationName, feature, params.groupBy or "", filter_by, filter_value,
    )
  return await getDBdata_singleCol(
    params.relationName, feature, filter_by, filter_value,
    params.startDate, params.endDate, params.aggregation_level, params.targetDate,
    aggregate_by_location=params.aggregateByLocation,
    include_geometry=params.includeGeometry,
    order_by_id=params.orderById,
  )


def _resolve_optional_row_limit(limit: Optional[int]) -> Optional[int]:
  """Normalize an optional row limit for ``feature=ALL`` queries.

  ``None`` and ``-1`` leave the query unbounded; positive values are capped at
  ``10000`` matching the ``features`` path.

  Args:
      limit: Requested row limit query value, ``-1`` for unbounded, or ``None``.
  """
  if limit is None or limit == -1:
    return None
  return max(1, min(limit, 10000))


def _requested_encoding() -> str:
  """Choose gzip when accepted by the client, otherwise identity encoding."""
  return "gzip" if request.accept_encodings["gzip"] > 0 else "identity"


def _encode_json_response(payload: object, encoding: str) -> CachedJSONResponse:
  """Serialize JSON once and optionally gzip it before caching.

  PostgreSQL scalar values fall back to ``str`` during serialization.
  ``orjson`` is preferred when installed; the standard JSON encoder is the
  local-development fallback.

  Args:
      payload: JSON-serializable response value to encode or cache.
      encoding: HTTP response encoding, ``gzip`` or ``identity``.
  """
  if orjson is not None:
    # Match Flask's compatibility behavior for PostgreSQL-specific scalar
    # types such as Decimal while retaining orjson's fast native path.
    raw = orjson.dumps(payload, default=str)
  else:
    raw = JSON.dumps(
      payload,
      ensure_ascii=False,
      separators=(",", ":"),
      default=str,
    ).encode("utf-8")
  body = gzip.compress(raw, compresslevel=5) if encoding == "gzip" else raw
  return CachedJSONResponse(body, encoding, len(raw))


def _make_cached_response(
  cached: CachedJSONResponse,
  cache_status: str,
  content_type: str = "application/json; charset=utf-8",
) -> Response:
  """Build an HTTP response with encoding, size, and cache-status headers.

  Args:
      cached: Serialized response stored in the local response cache.
      cache_status: Value of the response's X-Cache header, such as ``HIT``.
      content_type: MIME type for the HTTP response body.
  """
  response = Response(cached.body, status=200, content_type=content_type)
  if cached.encoding == "gzip":
    response.headers["Content-Encoding"] = "gzip"
  response.headers["Vary"] = "Accept-Encoding"
  response.headers["X-Uncompressed-Length"] = str(cached.uncompressed_length)
  response.headers["X-Cache"] = cache_status
  return response


def _cache_binary_response(cache_key: str, raw: bytes, relation_name: str) -> Response:
  """Compress (if accepted), cache, and return a binary ``map-grid-v2`` payload.

  Args:
      cache_key: Deterministic cache key for one query and requested encoding.
      raw: Uncompressed ``ICVGRID2`` binary payload bytes.
      relation_name: PostgreSQL relation name used for scope invalidation.
  """
  encoding = _requested_encoding()
  body = gzip.compress(raw, compresslevel=3) if encoding == "gzip" else raw
  encoded = CachedJSONResponse(body, encoding, len(raw))
  response_cache.set(
    cache_key,
    encoded,
    scopes=(relation_name,),
    size_bytes=len(encoded.body),
  )
  return _make_cached_response(encoded, "MISS", content_type="application/octet-stream")


def _cache_json_response(cache_key: str, payload: object, relation_name: str) -> Response:
  """Cache a successful JSON payload under its relation and return a miss.

  Args:
      cache_key: Deterministic key for one query and requested encoding.
      payload: JSON-serializable response value to encode or cache.
      relation_name: PostgreSQL relation name associated with this record or cache entry.
  """
  encoded = _encode_json_response(payload, _requested_encoding())
  response_cache.set(
    cache_key,
    encoded,
    scopes=(relation_name,),
    size_bytes=len(encoded.body),
  )
  return _make_cached_response(encoded, "MISS")


def _query_result_response(
  response_json: ResponseJson,
  result: QueryResult,
  cache_key: str,
) -> Response | tuple[Response, int]:
  """Send a typed query result and cache only successful payloads.

  Args:
      response_json: Envelope populated with validated relation and headers.
      result: Mode-specific payload or categorized failure.
      cache_key: Key for a successful response in the worker cache.
  """
  if result.failure is not None:
    response_json.error = result.failure.message
    return _error_response(response_json, _QUERY_FAILURE_STATUS[result.failure.kind])
  if isinstance(result.payload, (bytes, bytearray)):
    return _cache_binary_response(cache_key, bytes(result.payload), response_json.relationName)
  response_json.response = result.payload
  response_json.isTruncated = result.is_truncated
  return _cache_json_response(cache_key, _response_payload(response_json), response_json.relationName)

@swag_from('../../API_docs/get_data_from_db.yml')
@route_getDataFromDB.route("", methods=["GET"])
async def getDataFromDB():
  """Handle GET queries for one relation through the shared response envelope.

  Request parsing uses ``RequestParams``. A ``features`` request is bounded
  unless ``limit=-1`` is explicitly supplied; ``responseFormat=map-grid-v2``
  emits binary ``ICVGRID2`` frames for map cells. Successful results are cached
  by relation and requested encoding. Reads never run aggregation; clients
  must submit a separate processing request before querying derived data.
  Invalid requests return 400, missing or unpublished staging relations 404,
  empty relations 422,
  connection failures 503, and other query failures 500. Only successful
  results are stored in the response cache. The ``features`` path applies
  the same paired equality filters as the single-feature paths.

  See ``API_docs/get_data_from_db.yml`` for query fields and HTTP examples.
  """
  response_json = ResponseJson(relationName="", header=[], response=None)
  
  if "relationName" not in request.args:
    response_json.error = "Missing required relationName query parameter."
    return _error_response(response_json, 400)

  try:
    params = RequestParams.model_validate(request.args.to_dict(flat=True))
  except ValidationError as e:
    response_json.error =  "ERROR: Invalid request parameters, details:" + str(e.errors())
    return _error_response(response_json, 400)

  response_json.relationName = params.relationName
  if is_upload_staging_relation(params.relationName):
    response_json.error = f"Table '{params.relationName}' does not exist in the database."
    return _error_response(response_json, 404)
  try:
    filterBy, filterValue = _parse_request_filters(params.filterBy, params.filterValue)
  except ValueError as e:
    response_json.error = str(e)
    return _error_response(response_json, 400)
  if params.responseFormat not in (None, "", "map-grid-v2"):
    response_json.error = f"Unsupported responseFormat '{params.responseFormat}'."
    return _error_response(response_json, 400)
  if params.part not in (None, "", "geometry", "values", "full"):
    response_json.error = f"Unsupported grid part '{params.part}'."
    return _error_response(response_json, 400)
  if params.part and params.responseFormat != "map-grid-v2":
    response_json.error = "The part parameter is only supported with responseFormat=map-grid-v2."
    return _error_response(response_json, 400)

  # --- Cache lookup ---
  response_encoding = _requested_encoding()
  # Version the key because selected-column queries now apply equality filters.
  cache_key = make_cache_key(
      "getDataFromDB:v2", params.relationName, params.feature,
      params.features, params.limit,
      params.filterBy, params.filterValue,
      params.startDate, params.endDate, params.targetDate,
      params.task, params.aggregation_level,
      params.responseFormat, params.part, params.groupBy,
      params.aggregateByLocation, params.includeGeometry, params.orderById,
      response_encoding,
  )
  cached = response_cache.get(cache_key)
  if cached is not None:
      print(f"[CACHE HIT] {cache_key}")
      if isinstance(cached, CachedJSONResponse):
        content_type = (
          "application/octet-stream"
          if params.responseFormat == "map-grid-v2"
          else "application/json; charset=utf-8"
        )
        return _make_cached_response(cached, "HIT", content_type=content_type)
      # Backwards-compatible path for small schema/legacy entries created
      # by older workers during a graceful deployment.
      resp = make_response(jsonify(cached))
      resp.headers["X-Cache"] = "HIT"
      return resp

  relationName: str = params.relationName
  feature: str = params.feature
  requested_features = [
      value.strip()
      for value in (params.features or "").split(",")
      if value.strip()
  ]
  if feature.upper() == "ALL":
    feature = "ALL"

  isFeatureScan = False
  if feature.endswith("*"):
    feature = feature[:-1]
    isFeatureScan = True

  # Check table existence and retrieve columns using schema cache
  try:
    schema = await get_relation_schema(relationName)
  except Exception as e:
    response_json.error = format_db_error(e)
    return _error_response(response_json, 503 if is_connection_error(e) else 500)
      
  if schema.get("error"):
    response_json.error = schema["error"]
    return _error_response(response_json, 503 if schema.get("is_connection_error") else 500)

  if not schema["exists"]:
    response_json.error = f"Table '{relationName}' does not exist in the database. Please check the table name or upload the dataset first."
    return _error_response(response_json, 404)

  if not schema["has_data"]:
    response_json.error = f"Table '{relationName}' exists but contains no data."
    return _error_response(response_json, 422)

  response_json.header = list(schema["columns"].keys())

  for column, value in zip(filterBy, filterValue):
    if value not in ("", "ALL") and column not in response_json.header:
      response_json.error = f"Filter column '{column}' does not exist in table '{relationName}'."
      return _error_response(response_json, 400)

  # Multi-column chart queries are opt-in and do not alter the existing
  # single-feature response contract. Duplicate column names are removed
  # while preserving the caller's requested order.
  requested_features = list(dict.fromkeys(requested_features))
  if requested_features:
    missing_features = [name for name in requested_features if name not in response_json.header]
    if missing_features:
      response_json.error = (
          f"Columns {missing_features} do not exist in table '{relationName}'."
      )
      return _error_response(response_json, 400)

    if feature == "ALL":
      row_limit = _resolve_optional_row_limit(params.limit)
      response_json.rowLimit = row_limit
      try:
        query_result = await getDBdata_allCols(
          params.relationName,
          params.targetDate,
          params.startDate,
          params.endDate,
          selected_columns=requested_features,
          row_limit=row_limit,
        )
      except Exception as e:
        response_json.error = format_db_error(e)
        return _error_response(response_json, 503 if is_connection_error(e) else 500)

      return _query_result_response(response_json, query_result, cache_key)

    requested_limit = params.limit if params.limit is not None else 100
    # A limit of -1 is an explicit opt-in to the potentially expensive
    # unbounded debug mode exposed by the layout-template sidebar.
    row_limit = None if requested_limit == -1 else max(1, min(requested_limit, 10000))
    response_json.rowLimit = row_limit
    try:
      query_result = await getDBdata_selectedCols(
        relationName, requested_features, row_limit, filterBy, filterValue,
      )
    except Exception as e:
      response_json.error = format_db_error(e)
      return _error_response(response_json, 503 if is_connection_error(e) else 500)

    return _query_result_response(response_json, query_result, cache_key)

  # Dynamic map views such as TrainingDataView know the relation before they
  # have loaded its columns. Select a meaningful numeric value column for
  # that initial compact request and report it in the response so the UI
  # can adopt the exact same feature without a failed bootstrap request.
  needs_default_grid_feature = (
    not feature
    and params.responseFormat == "map-grid-v2"
    and params.part != "geometry"
  )
  if needs_default_grid_feature:
    feature = _default_grid_feature(response_json.header, schema["columns"])
    if not feature:
      response_json.error = "Compact map grids require a numeric feature column."
      return _error_response(response_json, 422)

  # if feature is not provided, get the middle feature
  if not feature and params.part != "geometry":
    feature = response_json.header[ceil(len(response_json.header)/2)-1]

  # Safeguards: Validate that requested columns exist in the table
  if not isFeatureScan and feature.upper() != "ALL" and params.part != "geometry":
    if feature not in response_json.header:
      response_json.error = f"Column '{feature}' does not exist in table '{relationName}'."
      return _error_response(response_json, 400)

  if params.groupBy and params.groupBy not in response_json.header:
    response_json.error = f"Group-by column '{params.groupBy}' does not exist in table '{relationName}'."
    return _error_response(response_json, 400)
  if params.task == "getGroupedCount" and not params.groupBy:
    response_json.error = "The getGroupedCount task requires groupBy."
    return _error_response(response_json, 400)


  if feature == "ALL":
    response_json.rowLimit = _resolve_optional_row_limit(params.limit)

  try:
    query_result = await _query_single_feature_mode(
      params, feature, isFeatureScan, filterBy, filterValue,
    )
  except Exception as e:
    response_json.error = format_db_error(e)
    return _error_response(response_json, 503 if is_connection_error(e) else 500)

  return _query_result_response(response_json, query_result, cache_key)
