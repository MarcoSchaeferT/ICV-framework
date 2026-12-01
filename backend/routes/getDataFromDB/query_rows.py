"""Single-feature and selected-row database query modes."""

import datetime
import time
from typing import List, Optional

from psycopg import sql

from backend.routes.setFilesToDB.db_utils import query_raw
from .query_errors import (
    QueryFailure, QueryFailureKind, QueryResult,
    database_failure, schema_failure,
)
from .query_shared import (
    get_relation_schema, get_feature_column_type, _append_equality_filters,
    conditionBuilderFeatureNotEmpty, conditionBuilderRange,
)

async def getDBdata_singleCol(
    relationName: str,
    feature: str,
    filterBy: Optional[List[str]],
    filterValue: Optional[List[str]],
    startDate: Optional[str],
    endDate: Optional[str],
    aggregation_level: Optional[str] = None,
    targetDate: Optional[str] = None,
    aggregate_by_location: bool = False,
    include_geometry: bool = True,
    order_by_id: bool = True,
) -> QueryResult:
  """Query one feature with optional geography, date, and aggregation filters.

  Returns a list of row-oriented map records and an optional typed failure.
  The legacy empty-result path supplies one zero-valued placeholder polygon.

  Args:
      relationName: PostgreSQL relation name selected for this operation.
      feature: Existing relation column selected for the query.
      filterBy: Column names parsed from the legacy equality-filter query argument.
      filterValue: Equality-filter values paired positionally with ``filterBy``.
      startDate: Inclusive range start in ``YYYY-MM-DD`` format, for example ``2020-01-01``.
      endDate: Inclusive range end in ``YYYY-MM-DD`` format, for example ``2020-12-31``.
      aggregation_level: Optional aggregation-level equality filter for supported queries.
      targetDate: Requested report or snapshot date in ``YYYY-MM-DD`` format, for example ``2022-06-01``.
      aggregate_by_location: When ``True`` and ``latitude``/``longitude`` exist, aggregate
          rows per ``(latitude, longitude)`` using ``MAX`` for cumulative features or ``SUM``
          for incremental features instead of returning every daily row.
      include_geometry: When ``False`` and ``latitude``/``longitude`` exist, omit the
          ``geometry`` column from ``SELECT``.
      order_by_id: When ``False``, skip ``ORDER BY id`` on unordered point queries.
  """
  start_time = time.time()

  # 1. Get column names to set up filters from schema cache
  schema = await get_relation_schema(relationName)
  if schema.get("error"):
    return QueryResult(failure=schema_failure(schema))
  column_names = list(schema["columns"].keys())

  has_lat_lng = "latitude" in column_names and "longitude" in column_names
  should_aggregate = aggregate_by_location and has_lat_lng
  date_col = "date" if "date" in column_names else ("datenstand" if "datenstand" in column_names else None)

  # 2. Build safe selection list
  select_items = []
  if should_aggregate:
    agg_fn = sql.SQL("MAX") if feature.startswith(("cumulative_", "accu")) else sql.SQL("SUM")
    if "id" in column_names:
      select_items.append(sql.SQL("MAX({}) AS id").format(sql.Identifier("id")))
    select_items.append(sql.Identifier("latitude"))
    select_items.append(sql.Identifier("longitude"))
    select_items.append(sql.SQL("{}({}) AS {}").format(agg_fn, sql.Identifier(feature), sql.Identifier(feature)))
    for col in ("bundesland", "subregion1_name", "country_name"):
      if col in column_names:
        select_items.append(sql.SQL("MAX({}) AS {}").format(sql.Identifier(col), sql.Identifier(col)))
    if date_col:
      select_items.append(sql.SQL("MAX({}) AS {}").format(sql.Identifier(date_col), sql.Identifier(date_col)))
  else:
    if "id" in column_names: select_items.append(sql.Identifier("id"))
    if "geometry" in column_names and (include_geometry or not has_lat_lng):
      select_items.append(sql.Identifier("geometry"))
    select_items.append(sql.Identifier(feature))

    if "bundesland" in column_names: select_items.append(sql.Identifier("bundesland"))
    if "latitude" in column_names: select_items.append(sql.Identifier("latitude"))
    if "longitude" in column_names: select_items.append(sql.Identifier("longitude"))
    if "subregion1_name" in column_names: select_items.append(sql.Identifier("subregion1_name"))
    if "country_name" in column_names: select_items.append(sql.Identifier("country_name"))
    if "date" in column_names: select_items.append(sql.Identifier("date"))
    if "datenstand" in column_names: select_items.append(sql.Identifier("datenstand"))

  feature_type = await get_feature_column_type(relationName, feature)

  # 3. Build WHERE clause
  conditions = []
  params = []

  _append_equality_filters(conditions, params, filterBy, filterValue)

  if feature:
      conditions.append(conditionBuilderFeatureNotEmpty(feature, feature_type, params))

  if startDate and endDate and "date" in column_names:
      conditions.append(conditionBuilderRange(startDate, endDate, 'date', params))

  if aggregation_level and "aggregation_level" in column_names:
      conditions.append(sql.SQL("aggregation_level = %s"))
      params.append(aggregation_level)

  if "datenstand" in column_names:
      filter_date = targetDate or endDate or startDate
      if filter_date:
          conditions.append(sql.SQL("datenstand = (SELECT MAX(datenstand) FROM {} WHERE datenstand <= %s)").format(sql.Identifier(relationName)))
          params.append(filter_date)
      else:
          conditions.append(sql.SQL("datenstand = (SELECT MAX(datenstand) FROM {})").format(sql.Identifier(relationName)))

  # 4. Construct final query
  query = sql.SQL("SELECT {} FROM {}").format(
      sql.SQL(", ").join(select_items),
      sql.Identifier(relationName)
  )

  if conditions:
      query += sql.SQL(" WHERE ") + sql.SQL(" AND ").join(conditions)

  if should_aggregate:
      query += sql.SQL(" GROUP BY {}, {}").format(sql.Identifier("latitude"), sql.Identifier("longitude"))
  elif order_by_id and "id" in column_names:
      query += sql.SQL(" ORDER BY id")

  print("**query", query)
  try:
    records_raw = await query_raw(query, params)
  except Exception as e:
    print("ERROR DB QUERY", e)
    return QueryResult(failure=database_failure(e))

  end_time = time.time()
  print(f"Query execution time: {end_time - start_time} seconds")

  start_processing_time = time.time()
  records_json = []
  if len(records_raw) == 0:
     records_json = [{
            "geometry": "POLYGON ((-2.370000000000005 47.53, -2.060000000000002 47.53, -2.060000000000002 47.22, -2.370000000000005 47.22, -2.370000000000005 47.53))",
            "feature": 0,
            "latitude": 0,
            "longitude": 0
        }]
  else:
    try:
        records_json = []
        for record in records_raw:
            raw_date = record.get("date") or record.get("datenstand")
            records_json.append(
                {
                    "id": record.get("id"),
                    "geometry": record.get("geometry"),
                    "feature": record[feature],
                    "bundesland": record.get("bundesland", ""),
                    "latitude": record.get("latitude"),
                    "longitude": record.get("longitude"),
                    "subregion_name": record.get("subregion1_name", ""),
                    "country_name": record.get("country_name", ""),
                    "date": str(raw_date) if raw_date else None,
                }
            )
    except Exception as e:
      print("ERROR DB QUERY-PROCESSING", e)
      return QueryResult(failure=QueryFailure(f"Database query processing error: {e}", QueryFailureKind.INTERNAL))

  end_processing_time = time.time()
  print(f"Processing time: {end_processing_time - start_processing_time} seconds")
  return QueryResult(records_json)


async def getDBdata_allCols(
    relationName: str,
    targetDate: Optional[str] = None,
    startDate: Optional[str] = None,
    endDate: Optional[str] = None,
    selected_columns: Optional[list[str]] = None,
    row_limit: Optional[int] = None,
) -> QueryResult:
  """Return all or selected relation columns, selecting report dates when present.

  With no date filter, only the latest ``datenstand`` or ``date`` snapshot
  is selected. Date objects are serialized to ``YYYY-MM-DD`` strings. When
  ``row_limit`` is supplied, one extra row is requested so callers receive an
  accurate ``is_truncated`` flag without an extra ``COUNT(*)`` query.

  Args:
      relationName: PostgreSQL relation name selected for this operation.
      targetDate: Requested report or snapshot date in ``YYYY-MM-DD`` format, for example ``2022-06-01``.
      startDate: Inclusive range start in ``YYYY-MM-DD`` format, for example ``2020-01-01``.
      endDate: Inclusive range end in ``YYYY-MM-DD`` format, for example ``2020-12-31``.
      selected_columns: Optional list of column names to project instead of ``SELECT *``.
      row_limit: Optional maximum number of rows to return; ``None`` returns all rows.
  """
  start_time = time.time()
  schema = await get_relation_schema(relationName)
  if schema.get("error"):
      return QueryResult(failure=schema_failure(schema))
  column_names = list(schema["columns"].keys())

  select_clause = (
      sql.SQL(", ").join(sql.Identifier(col) for col in selected_columns)
      if selected_columns
      else sql.SQL("*")
  )
  date_col = "datenstand" if "datenstand" in column_names else ("date" if "date" in column_names else None)

  if date_col:
      if startDate and endDate:
          if startDate == endDate:
              query = sql.SQL("SELECT {} FROM {} WHERE {} = %s ORDER BY id").format(
                  select_clause, sql.Identifier(relationName), sql.Identifier(date_col)
              )
              query_params: list = [endDate]
          else:
              query = sql.SQL("""
                  SELECT {} FROM {}
                  WHERE {} = %s OR {} = (SELECT MAX({}) FROM {} WHERE {} <= %s)
                  ORDER BY {}, id
              """).format(
                  select_clause,
                  sql.Identifier(relationName),
                  sql.Identifier(date_col),
                  sql.Identifier(date_col),
                  sql.Identifier(date_col),
                  sql.Identifier(relationName),
                  sql.Identifier(date_col),
                  sql.Identifier(date_col)
              )
              query_params = [endDate, startDate]
      elif targetDate:
          query = sql.SQL("SELECT {} FROM {} WHERE {} = %s ORDER BY id").format(
              select_clause, sql.Identifier(relationName), sql.Identifier(date_col)
          )
          query_params = [targetDate]
      else:
          query = sql.SQL("SELECT {} FROM {} WHERE {} = (SELECT MAX({}) FROM {}) ORDER BY id").format(
              select_clause, sql.Identifier(relationName), sql.Identifier(date_col), sql.Identifier(date_col), sql.Identifier(relationName)
          )
          query_params = []
  else:
      query = sql.SQL("SELECT {} FROM {}").format(select_clause, sql.Identifier(relationName))
      if row_limit is not None and "id" in column_names:
          query += sql.SQL(" ORDER BY id")
      query_params = []

  if row_limit is not None:
      query += sql.SQL(" LIMIT %s")
      query_params.append(row_limit + 1)

  try:
      records_raw = await query_raw(query, tuple(query_params)) if query_params else await query_raw(query)
  except Exception as e:
      print("ERROR DB QUERY-", e)
      return QueryResult(failure=database_failure(e))

  is_truncated = row_limit is not None and len(records_raw) > row_limit
  if row_limit is not None:
      records_raw = records_raw[:row_limit]
  print("records_raw", len(records_raw))


  end_time = time.time()

########################################################
  print(f"Query execution time: {end_time - start_time} seconds")
  start_processing_time = time.time()

  schema_columns = schema["columns"]
  target_cols = selected_columns if selected_columns else column_names
  date_cols = [
      col for col in target_cols
      if "date" in schema_columns.get(col, "").lower()
      or "time" in schema_columns.get(col, "").lower()
  ]
  if date_cols:
      for record in records_raw:
          for col in date_cols:
              val = record.get(col)
              if isinstance(val, (datetime.date, datetime.datetime)):
                  record[col] = val.strftime("%Y-%m-%d")

  end_processing_time = time.time()
  print(f"Processing time: {end_processing_time - start_processing_time} seconds")
  return QueryResult(records_raw, None, is_truncated)


async def getDBdata_selectedCols(
    relationName: str,
    features: list[str],
    row_limit: int | None,
    filterBy: list[str] | None = None,
    filterValue: list[str] | None = None,
) -> QueryResult:
  """Return only the requested columns for generic charts.

  For bounded requests, one extra row is requested so callers can warn about
  truncation without an additional ``COUNT(*)`` query. A ``None`` limit is the
  explicitly requested unbounded debug mode. Tables with an ``id`` column
  retain their stable database order; other tables use the returned row order.

  Args:
      relationName: PostgreSQL relation name selected for this operation.
      features: Comma-separated names of columns requested in the response.
      row_limit: Maximum number of selected-column rows to return.
      filterBy: Parsed equality-filter column names.
      filterValue: Values paired positionally with the filter columns.
  """
  schema = await get_relation_schema(relationName)
  if schema.get("error"):
    return QueryResult(failure=schema_failure(schema))
  column_names = list(schema["columns"].keys())
  select_items = [sql.Identifier(feature) for feature in features]

  query = sql.SQL("SELECT {} FROM {}").format(
      sql.SQL(", ").join(select_items),
      sql.Identifier(relationName),
  )
  conditions: list[sql.Composed] = []
  query_params: list = []
  _append_equality_filters(conditions, query_params, filterBy, filterValue)
  if conditions:
      query += sql.SQL(" WHERE ") + sql.SQL(" AND ").join(conditions)
  if "id" in column_names:
      query += sql.SQL(" ORDER BY id")
  if row_limit is not None:
      query += sql.SQL(" LIMIT %s")
      query_params.append(row_limit + 1)

  try:
      records_raw = await query_raw(query, tuple(query_params))
  except Exception as e:
      print("ERROR DB MULTI-COLUMN QUERY", e)
      return QueryResult(failure=database_failure(e))

  is_truncated = row_limit is not None and len(records_raw) > row_limit
  if row_limit is not None:
      records_raw = records_raw[:row_limit]

  schema_columns = schema["columns"]
  date_cols = [
      col for col in features
      if "date" in schema_columns.get(col, "").lower()
      or "time" in schema_columns.get(col, "").lower()
  ]
  if date_cols:
      for record in records_raw:
          for col in date_cols:
              val = record.get(col)
              if isinstance(val, (datetime.date, datetime.datetime)):
                  record[col] = val.isoformat()

  return QueryResult(records_raw, None, is_truncated)
