"""Legacy numbered-column and monthly relation query modes."""

import re
import time
from typing import List, Optional

from psycopg import sql

from backend.routes.setFilesToDB.db_utils import query_raw
from .query_errors import QueryFailure, QueryFailureKind, QueryResult, database_failure, schema_failure
from .query_shared import (
    get_relation_schema, get_feature_column_type, _append_equality_filters,
    conditionBuilderFeatureNotEmpty, conditionBuilderRange,
)

_MONTHLY_RELATION_RE = re.compile(r"t_(\d+)_monthly_mean_\d+_(.*)")


async def getDBdata_multiCol(
    relationName: str,
    feature: str,
    filterBy: Optional[List[str]],
    filterValue: Optional[List[str]],
    startDate: Optional[str],
    endDate: Optional[str],
    aggregation_level: Optional[str] = None,
    row_limit: Optional[int] = None,
) -> QueryResult:
  """Query a numbered feature series for legacy multi-month chart views.

  The result contains one geometry array and parallel feature arrays.
  Monthly suitability relations are queried separately; an empty result
  retains the legacy placeholder geometry with no feature values.

  Args:
      relationName: PostgreSQL relation name selected for this operation.
      feature: Existing relation column selected for the query.
      filterBy: Column names parsed from the legacy equality-filter query argument.
      filterValue: Equality-filter values paired positionally with ``filterBy``.
      startDate: Inclusive range start in ``YYYY-MM-DD`` format, for example ``2020-01-01``.
      endDate: Inclusive range end in ``YYYY-MM-DD`` format, for example ``2020-12-31``.
      aggregation_level: Optional aggregation-level equality filter for supported queries.
      row_limit: Optional maximum number of rows returned per query; ``1`` uses
          a primary-key lookup across subsequent monthly suitability tables.
  """

  start_time = time.time()

  # Check if it's a monthly split suitability table
  monthly_match = _MONTHLY_RELATION_RE.match(relationName)

  if monthly_match and feature == "prob_":
      year = monthly_match.group(1)
      suffix = monthly_match.group(2)

      records_rawStore = []
      selected_row_id: object | None = None

      for m in range(1, 13):
          target_relation = f"t_{year}_monthly_mean_{m}_{suffix}"
          tmpFeature = "prob_1"  # query prob_1 from each table

          try:
              target_schema = await get_relation_schema(target_relation)
              if target_schema.get("error"):
                  return QueryResult(failure=schema_failure(target_schema))
              column_names = list(target_schema["columns"].keys())
          except Exception as e:
              print(f"ERROR getting columns for {target_relation}", e)
              return QueryResult(failure=QueryFailure(f"ERROR getting columns for {target_relation}: {e}", QueryFailureKind.INTERNAL))

          # Selection list
          select_items = []
          if "id" in column_names:
              select_items.append(sql.Identifier("id"))
          select_items.extend([sql.Identifier("geometry"), sql.Identifier(tmpFeature)])
          if "bundesland" in column_names: select_items.append(sql.Identifier("bundesland"))
          if "latitude" in column_names: select_items.append(sql.Identifier("latitude"))
          if "longitude" in column_names: select_items.append(sql.Identifier("longitude"))
          if "subregion1_name" in column_names: select_items.append(sql.Identifier("subregion1_name"))
          if "iso_a3" in column_names: select_items.append(sql.Identifier("iso_a3"))
          if "admin" in column_names: select_items.append(sql.Identifier("admin"))

          # Build conditions
          conditions = []
          params = []

          if row_limit == 1 and m > 1 and selected_row_id is not None and "id" in column_names:
              conditions.append(sql.SQL("id = %s"))
              params.append(selected_row_id)
          else:
              _append_equality_filters(
                  conditions, params, filterBy, filterValue,
                  available_columns=column_names,
              )

              feature_type = await get_feature_column_type(target_relation, tmpFeature)
              conditions.append(conditionBuilderFeatureNotEmpty(tmpFeature, feature_type, params))

              if startDate and endDate and "date" in column_names:
                  conditions.append(conditionBuilderRange(startDate, endDate, 'date', params))

              if aggregation_level and "aggregation_level" in column_names:
                  conditions.append(sql.SQL("aggregation_level = %s"))
                  params.append(aggregation_level)

          # Build and run query
          query = sql.SQL("SELECT {} FROM {}").format(
              sql.SQL(", ").join(select_items),
              sql.Identifier(target_relation)
          )
          if conditions:
              query += sql.SQL(" WHERE ") + sql.SQL(" AND ").join(conditions)
          if "id" in column_names:
              query += sql.SQL(" ORDER BY id")
          if row_limit is not None:
              query += sql.SQL(" LIMIT %s")
              params.append(row_limit)

          print(f"**monthly query for month {m}", query)
          try:
              records_raw = await query_raw(query, params)
              if row_limit == 1 and m == 1 and records_raw and "id" in records_raw[0]:
                  selected_row_id = records_raw[0]["id"]
              records_rawStore.append(records_raw)
          except Exception as e:
              print(f"ERROR DB QUERY month {m}", e)
              return QueryResult(failure=database_failure(e, f"Database query error month {m}"))

      end_time = time.time()
      print(f"Query execution time (monthly): {end_time - start_time} seconds")

      start_processing_time = time.time()
      records_json = {}
      if len(records_rawStore) == 0 or len(records_rawStore[0]) == 0:
          records_json["geometry"] = ['POLYGON ((-2.370000000000005 47.53, -2.060000000000002 47.53, -2.060000000000002 47.22, -2.370000000000005 47.22, -2.370000000000005 47.53))']
          records_json["features"] = []
          return QueryResult(records_json)

      records_json["geometry"] = [record["geometry"] for record in records_rawStore[0]]
      records_json["features"] = []

      for i, records_raw in enumerate(records_rawStore):
          try:
              feature_values = [record["prob_1"] for record in records_raw]
              records_json["features"].append(feature_values)
          except Exception as e:
              print("ERROR DB QUERY JSON CREATION (monthly)", e)
              return QueryResult(failure=QueryFailure(f"ERROR DB QUERY JSON CREATION (monthly) {e}", QueryFailureKind.INTERNAL))

      end_processing_time = time.time()
      print(f"Processing time (monthly): {end_processing_time - start_processing_time} seconds")
      return QueryResult(records_json)

  schema = await get_relation_schema(relationName)
  if schema.get("error"):
    return QueryResult(failure=schema_failure(schema))
  column_names = list(schema["columns"].keys())

  features_to_select = []
  i = 0
  while True:
    i += 1
    tmpFeature = feature + str(i)
    if tmpFeature not in column_names:
      break
    features_to_select.append(tmpFeature)

  if len(features_to_select) == 0:
    records_json = {}
    records_json["geometry"] = ['POLYGON ((-2.370000000000005 47.53, -2.060000000000002 47.53, -2.060000000000002 47.22, -2.370000000000005 47.22, -2.370000000000005 47.53))']
    records_json["features"] = []
    return QueryResult(records_json)

  # Selection list
  select_items = [sql.Identifier("geometry")]
  for tf in features_to_select:
    select_items.append(sql.Identifier(tf))

  if "bundesland" in column_names: select_items.append(sql.Identifier("bundesland"))
  if "latitude" in column_names: select_items.append(sql.Identifier("latitude"))
  if "longitude" in column_names: select_items.append(sql.Identifier("longitude"))
  if "subregion1_name" in column_names: select_items.append(sql.Identifier("subregion1_name"))

  # Build conditions
  conditions = []
  params = []

  _append_equality_filters(conditions, params, filterBy, filterValue)

  # Ensure the first feature is not empty
  first_feature = features_to_select[0]
  first_feature_type = schema["columns"].get(first_feature, "")
  conditions.append(conditionBuilderFeatureNotEmpty(first_feature, first_feature_type, params))

  if startDate and endDate and "date" in column_names:
    conditions.append(conditionBuilderRange(startDate, endDate, 'date', params))

  if aggregation_level and "aggregation_level" in column_names:
    conditions.append(sql.SQL("aggregation_level = %s"))
    params.append(aggregation_level)

  # Build and run query
  query = sql.SQL("SELECT {} FROM {}").format(
      sql.SQL(", ").join(select_items),
      sql.Identifier(relationName)
  )
  if conditions:
      query += sql.SQL(" WHERE ") + sql.SQL(" AND ").join(conditions)
  if "id" in column_names:
      query += sql.SQL(" ORDER BY id")
  if row_limit is not None:
      query += sql.SQL(" LIMIT %s")
      params.append(row_limit)

  print("**single multi-column query", query)
  try:
    records_raw = await query_raw(query, params)
  except Exception as e:
    print("ERROR DB QUERY-", e)
    return QueryResult(failure=database_failure(e))

  end_time = time.time()
  print(f"Query execution time (single multi-column): {end_time - start_time} seconds")

  start_processing_time = time.time()
  records_json = {}
  if len(records_raw) == 0:
    records_json["geometry"] = ['POLYGON ((-2.370000000000005 47.53, -2.060000000000002 47.53, -2.060000000000002 47.22, -2.370000000000005 47.22, -2.370000000000005 47.53))']
    records_json["features"] = []
    return QueryResult(records_json)

  records_json["geometry"] = [record["geometry"] for record in records_raw]
  records_json["features"] = []

  for tf in features_to_select:
    try:
        feature_values = [record[tf] for record in records_raw]
        records_json["features"].append(feature_values)
    except Exception as e:
        print("ERROR DB QUERY JSON CREATION", e)
        return QueryResult(failure=QueryFailure(f"ERROR DB QUERY JSON CREATION {e}", QueryFailureKind.INTERNAL))

  end_processing_time = time.time()
  print(f"Processing time: {end_processing_time - start_processing_time} seconds")
  return QueryResult(records_json)
