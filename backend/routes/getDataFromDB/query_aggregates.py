"""Count, grouped count, distinct value, and range query modes."""

import time
from typing import List, Optional

from psycopg import sql

from backend.routes.setFilesToDB.db_utils import query_raw
from .query_errors import QueryFailure, QueryFailureKind, QueryResult, database_failure
from .query_shared import conditionBuilderEquals

async def getDBdata_singleColCount( relationName, feature, filterBy, filterValue) -> QueryResult:
  """Count rows per feature value after applying optional equality filters.

  Args:
      relationName: PostgreSQL relation name selected for this operation.
      feature: Existing relation column selected for the query.
      filterBy: Column names parsed from the legacy equality-filter query argument.
      filterValue: Equality-filter values paired positionally with ``filterBy``.
  """
  start_time = time.time()

  where_clause, params = conditionBuilderEquals(filterBy, filterValue)
  query = sql.SQL("SELECT {}, COUNT(*) AS count FROM {} {} GROUP BY {}").format(
      sql.Identifier(feature),
      sql.Identifier(relationName),
      where_clause if where_clause else sql.SQL(""),
      sql.Identifier(feature)
  )
  print("query", query)

  try:
    records_raw = await query_raw(query, params)
  except Exception as e:
    print("ERROR DB QUERY", e)
    return QueryResult(failure=database_failure(e))

  end_time = time.time()

  print(f"Query execution time: {end_time - start_time} seconds")
  start_processing_time = time.time()

  records_json = []
  try:
    records_json = [
        {
            "feature": record[feature],
            "count": record["count"]
        }
        for record in records_raw
    ]
  except Exception as e:
    print("ERROR DB QUERY", e)
    return QueryResult(failure=QueryFailure(f"Database query processing error: {e}", QueryFailureKind.INTERNAL))

  end_processing_time = time.time()
  print(f"Processing time: {end_processing_time - start_processing_time} seconds")
  return QueryResult(records_json)


async def getDBdata_groupedCount(
  relationName: str,
  feature: str,
  groupBy: str,
  filterBy: Optional[List[str]],
  filterValue: Optional[List[str]],
) -> QueryResult:
  """Return counts grouped by a geographic feature and one category.

  Args:
      relationName: PostgreSQL relation name selected for this operation.
      feature: Existing relation column selected for the query.
      groupBy: Secondary category column used for grouped counts.
      filterBy: Column names parsed from the legacy equality-filter query argument.
      filterValue: Equality-filter values paired positionally with ``filterBy``.
  """
  where_clause, params = conditionBuilderEquals(filterBy, filterValue)
  query = sql.SQL(
    "SELECT {}, {} AS category, COUNT(*) AS count FROM {} {} "
    "GROUP BY {}, {} ORDER BY {}, {}"
  ).format(
    sql.Identifier(feature),
    sql.Identifier(groupBy),
    sql.Identifier(relationName),
    where_clause if where_clause else sql.SQL(""),
    sql.Identifier(feature),
    sql.Identifier(groupBy),
    sql.Identifier(feature),
    sql.Identifier(groupBy),
  )
  try:
    records_raw = await query_raw(query, params)
    return QueryResult([
      {
        "feature": record[feature],
        "category": record["category"],
        "count": record["count"],
      }
      for record in records_raw
    ])
  except Exception as e:
    print("ERROR GROUPED COUNT QUERY", e)
    return QueryResult(failure=database_failure(e))




async def getDBdata_singleColUnique( relationName, feature) -> QueryResult:
  """Return distinct feature values; ``date`` yields calendar years instead.

  Args:
      relationName: PostgreSQL relation name selected for this operation.
      feature: Existing relation column selected for the query.
  """

  result_key = feature
  if feature == "date":
    # Extract year from date if feature is 'date'
    query = sql.SQL("SELECT DISTINCT EXTRACT(YEAR FROM {}) AS year FROM {} ORDER BY year").format(
        sql.Identifier(feature),
        sql.Identifier(relationName)
    )
    result_key = "year"
  else:
    query = sql.SQL("SELECT DISTINCT {} FROM {} ORDER BY {}").format(
        sql.Identifier(feature),
        sql.Identifier(relationName),
        sql.Identifier(feature)
    )

  try:
    records_raw = await query_raw(query)
  except Exception as e:
    print("ERROR DB QUERY", e)
    return QueryResult(failure=database_failure(e))

  records_json = []
  try:
      records_json = [
          {
            "feature": record[result_key]
          }
          for record in records_raw
      ]
  except Exception as e:
    print("ERROR DB QUERY", e)
    return QueryResult(failure=QueryFailure(f"Database query processing error: {e}", QueryFailureKind.INTERNAL))

  return QueryResult(records_json)


async def getDBdata_singleColMinMax(relationName, feature) -> QueryResult:
  """Return ``min_val`` and ``max_val`` or a categorized query failure.

  Args:
      relationName: PostgreSQL relation name selected for this operation.
      feature: Existing relation column selected for the query.
  """
  query = sql.SQL("SELECT MIN({}) AS min_val, MAX({}) AS max_val FROM {}").format(
      sql.Identifier(feature),
      sql.Identifier(feature),
      sql.Identifier(relationName)
  )
  try:
    records_raw = await query_raw(query)
    if records_raw and len(records_raw) > 0:
        return QueryResult(records_raw[0])
    return QueryResult(failure=QueryFailure("No data found", QueryFailureKind.EMPTY))
  except Exception as e:
    print("ERROR DB QUERY", e)
    return QueryResult(failure=database_failure(e))
