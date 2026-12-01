"""Shared SQL predicates and cached relation schema for database queries."""

import re
from typing import List, Optional

from psycopg import sql

from backend.cache import response_cache
from backend.routes.setFilesToDB.db_utils import query_raw, format_db_error, is_connection_error

_QUOTED_SPLIT_RE = re.compile(r"',\s*'")
_YEAR_4_RE = re.compile(r"\d{4}")


def consumeARGSvalues(argsValues) -> list[str]:
  """Decode the legacy quoted query-list format into string values.

  Missing input yields ``[""]`` so callers can treat absent filters uniformly.

  Args:
      argsValues: Legacy quoted query-list text to split into individual values.
  """
  if argsValues is None:
    return [""]
  consumedValues: list[str] = []
  tmpSplit = _QUOTED_SPLIT_RE.split(argsValues)

  if len(tmpSplit) == 0 or argsValues == "":
     consumedValues.append("")
     return consumedValues
  for value in tmpSplit:
    consumedValues.append(value.replace("'", ""))
  return consumedValues


def _parse_request_filters(filter_by: str | None, filter_value: str | None) -> tuple[list[str], list[str]]:
  """Validate and decode paired legacy equality-filter query arguments.

  Args:
      filter_by: Legacy quoted list of relation column names.
      filter_value: Legacy quoted list of values paired with those names.
  """
  if not filter_by and not filter_value:
    return [], []
  if not filter_by or not filter_value:
    raise ValueError("filterBy and filterValue must be supplied together.")

  columns = consumeARGSvalues(filter_by)
  values = consumeARGSvalues(filter_value)
  if len(columns) != len(values):
    raise ValueError("filterBy and filterValue must contain the same number of entries.")
  if any(not column for column in columns):
    raise ValueError("filterBy cannot contain an empty column name.")
  return columns, values


def _append_equality_filters(
  conditions: list[sql.Composed],
  params: list,
  filter_by: list[str] | None,
  filter_value: list[str] | None,
  *,
  available_columns: list[str] | None = None,
) -> None:
  """Append active equality conditions, optionally skipping absent monthly columns.

  Args:
      conditions: SQL WHERE fragments accumulated for the query.
      params: Bound SQL values in placeholder order.
      filter_by: Parsed relation column names.
      filter_value: Values paired positionally with the column names.
      available_columns: Monthly relation columns when unavailable filters are skipped.
  """
  for column, value in zip(filter_by or [], filter_value or []):
    if not column or value in ("", "ALL"):
      continue
    if available_columns is not None and column not in available_columns:
      continue
    _append_filter_condition(conditions, params, column, value)


def conditionBuilderEquals(filterBy: List[str], filterValue: List[str]) -> tuple[Optional[sql.Composed], Optional[list]]:
   """Build an AND-combined equality filter and its bound parameters.

   Returns ``(None, None)`` for mismatched, empty, or inactive filters.
   A four-digit value for ``date`` becomes a calendar-year range.

   Args:
       filterBy: Column names parsed from the legacy equality-filter query argument.
       filterValue: Equality-filter values paired positionally with ``filterBy``.
   """
   if not isinstance(filterBy, list) or not isinstance(filterValue, list):
     return None, None
   if not filterBy or not filterValue or len(filterBy) != len(filterValue):
     return None, None
   if filterBy[0] == "" or filterValue[0] == "":
     return None, None

   conditions = []
   params = []
   _append_equality_filters(conditions, params, filterBy, filterValue)
   if not conditions:
     return None, None

   return sql.SQL(" WHERE ") + sql.SQL(" AND ").join(conditions), params


def _append_filter_condition(
  conditions: list[sql.Composed],
  params: list,
  column_name: str,
  value: str,
) -> None:
  """Append an index-friendly equality or calendar-year condition.

  Args:
      conditions: SQL WHERE fragments accumulated for the query.
      params: Bound SQL values in placeholder order.
      column_name: Column name in the selected relation or recognized ENSO schema.
      value: Value to normalize or serialize for this operation.
  """
  if column_name == "date" and _YEAR_4_RE.fullmatch(str(value)):
    year = int(value)
    if 1 <= year < 9999:
      identifier = sql.Identifier(column_name)
      conditions.append(sql.SQL("{} >= %s AND {} < %s").format(identifier, identifier))
      params.extend((f"{year:04d}-01-01", f"{year + 1:04d}-01-01"))
      return

  conditions.append(sql.SQL("{} = %s").format(sql.Identifier(column_name)))
  params.append(value)

def conditionBuilderFeatureNotEmpty(feature: str, feature_type: str, params: list) -> sql.Composed:
  """Exclude NULL and type-specific sentinel values from a feature query.

  Appends sentinel values to ``params`` for the composed SQL placeholders.

  Args:
      feature: Existing relation column selected for the query.
      feature_type: PostgreSQL datatype of the selected feature column.
      params: Bound SQL values in placeholder order.
  """
  not_in_values = get_not_in_values(feature_type)
  placeholders = sql.SQL(", ").join(sql.Placeholder() * len(not_in_values))
  params.extend(not_in_values)

  return sql.SQL(" {} IS NOT NULL AND {} NOT IN ({})").format(
      sql.Identifier(feature),
      sql.Identifier(feature),
      placeholders
  )


def get_not_in_values(feature_type: str) -> list:
    """Return missing-value sentinels appropriate for a PostgreSQL type.

    Args:
        feature_type: PostgreSQL datatype of the selected feature column.
    """
    feature_type = feature_type.lower() if feature_type else ""

    if feature_type in {"integer", "bigint", "smallint"}:
        return [-9223372036854775808]
    elif feature_type in {"decimal", "numeric", "real", "double precision"}:
        return ["nan", "NaN"]
    elif feature_type in {"varchar", "char", "text", "string"}:
        return ["NULL", "nan", "NaN"]
    elif feature_type in {"date", "timestamp", "datetime"}:
        return ["NULL"]
    elif feature_type in {"boolean", "bool"}:
        return ["false", "NULL"]
    else:
        return ["NULL"]

def conditionBuilderRange(start: str, end: str, attribute: str, params: list) -> sql.Composed:
  """Build an inclusive SQL range and append both bound endpoints.

  Args:
      start: Inclusive lower bound of the selected date range.
      end: Inclusive upper bound of the selected date range.
      attribute: Date column identifier used by the range condition.
      params: Bound SQL values in placeholder order.
  """
  params.extend([start, end])
  return sql.SQL(" {} >= %s AND {} <= %s ").format(
      sql.Identifier(attribute),
      sql.Identifier(attribute)
  )


async def get_relation_schema(relationName: str) -> dict:
  """Cache a relation's columns, types, existence, and nonempty status.

  Returns ``{"exists": bool, "has_data": bool, "columns": dict}``.
  Schema and row-probe errors are reported with an ``error`` key and
  ``is_connection_error`` flag. Errors are never cached.

  Args:
      relationName: PostgreSQL relation name selected for this operation.
  """
  cache_key = f"schema|{relationName}"
  cached = response_cache.get(cache_key)
  if cached is not None:
      return cached

  sanitized_table = relationName.strip('"')
  query = sql.SQL("SELECT column_name, data_type FROM information_schema.columns WHERE table_name = %s ORDER BY ordinal_position")
  try:
      records = await query_raw(query, (sanitized_table,))
  except Exception as e:
      print(f"Error querying schema for {relationName}: {e}")
      return {
          "exists": False,
          "has_data": False,
          "columns": {},
          "error": format_db_error(e, f"Error inspecting schema for '{relationName}'"),
          "is_connection_error": is_connection_error(e),
      }

  if not records:
      schema = {"exists": False, "has_data": False, "columns": {}}
      response_cache.set(cache_key, schema, scopes=(sanitized_table,))
      return schema

  # Check if table has data
  has_data = False
  try:
      data_check = await query_raw(sql.SQL("SELECT 1 FROM {} LIMIT 1").format(sql.Identifier(relationName)))
      has_data = len(data_check) > 0
  except Exception as e:
      print(f"Error checking if {relationName} has data: {e}")
      return {
          "exists": True,
          "has_data": False,
          "columns": {r["column_name"]: r["data_type"] for r in records},
          "error": format_db_error(e, f"Error checking rows in '{relationName}'"),
          "is_connection_error": is_connection_error(e),
      }

  columns = {r["column_name"]: r["data_type"] for r in records}
  schema = {
      "exists": True,
      "has_data": has_data,
      "columns": columns
  }
  response_cache.set(cache_key, schema, scopes=(sanitized_table,))
  return schema


async def get_feature_column_type(relationName: str, feature: str) -> str:
  """Read a feature's PostgreSQL type from the cached relation schema.

  Args:
      relationName: PostgreSQL relation name selected for this operation.
      feature: Existing relation column selected for the query.
  """
  schema = await get_relation_schema(relationName)
  return schema["columns"].get(feature, "")
