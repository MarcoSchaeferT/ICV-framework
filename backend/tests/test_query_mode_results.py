"""Check result shapes and failure categories across extracted query modes."""

import asyncio
import unittest
from unittest.mock import AsyncMock, patch

from psycopg import OperationalError

from backend.routes.getDataFromDB import query_aggregates, query_rows, query_series
from backend.routes.getDataFromDB.query_errors import QueryFailureKind, QueryResult


class QueryModeResultTests(unittest.TestCase):
    def test_count_mode_returns_typed_rows(self):
        rows = [{"species": "Aedes aegypti", "count": 2}]
        with patch.object(query_aggregates, "query_raw", new=AsyncMock(return_value=rows)):
            result = asyncio.run(
                query_aggregates.getDBdata_singleColCount("observations", "species", [], [])
            )

        self.assertIsInstance(result, QueryResult)
        self.assertIsNone(result.failure)
        self.assertEqual(result.payload, [{"feature": "Aedes aegypti", "count": 2}])

    def test_numbered_series_keeps_parallel_arrays(self):
        schema = {"columns": {"id": "integer", "geometry": "text", "prob_1": "real", "prob_2": "real"}}
        rows = [
            {"geometry": "POLYGON ((0 0, 1 0, 1 1, 0 1, 0 0))", "prob_1": 0.1, "prob_2": 0.2},
            {"geometry": "POLYGON ((1 0, 2 0, 2 1, 1 1, 1 0))", "prob_1": 0.3, "prob_2": 0.4},
        ]
        with (
            patch.object(query_series, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(query_series, "query_raw", new=AsyncMock(return_value=rows)),
        ):
            result = asyncio.run(
                query_series.getDBdata_multiCol("observations", "prob_", [], [], None, None)
            )

        self.assertIsInstance(result, QueryResult)
        self.assertIsNone(result.failure)
        self.assertEqual(result.payload["geometry"], [row["geometry"] for row in rows])
        self.assertEqual(result.payload["features"], [[0.1, 0.3], [0.2, 0.4]])

    def test_database_failure_has_stable_category(self):
        schema = {"columns": {"id": "integer", "species": "text"}}
        with (
            patch.object(query_rows, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(query_rows, "query_raw", new=AsyncMock(side_effect=OperationalError("down"))),
        ):
            result = asyncio.run(
                query_rows.getDBdata_selectedCols("observations", ["species"], 10)
            )

        self.assertIsInstance(result, QueryResult)
        self.assertEqual(result.failure.kind, QueryFailureKind.UNAVAILABLE)
        self.assertFalse(result.is_truncated)

    def test_all_cols_bounded_limit_sets_is_truncated(self):
        schema = {"columns": {"id": "integer", "species": "text"}}
        rows = [
            {"id": 1, "species": "albopictus"},
            {"id": 2, "species": "aegypti"},
            {"id": 3, "species": "japonicus"},
        ]
        mock_query = AsyncMock(return_value=rows)
        with (
            patch.object(query_rows, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(query_rows, "query_raw", new=mock_query),
        ):
            result = asyncio.run(
                query_rows.getDBdata_allCols("observations", selected_columns=["species"], row_limit=2)
            )

        self.assertIsNone(result.failure)
        self.assertTrue(result.is_truncated)
        self.assertEqual(len(result.payload), 2)
        self.assertEqual(mock_query.await_args.args[1], (3,))

    def test_single_col_aggregate_by_location_uses_max_for_cumulative_and_omits_geometry_and_order(self):
        schema = {
            "columns": {
                "id": "integer",
                "geometry": "text",
                "latitude": "double precision",
                "longitude": "double precision",
                "cumulative_confirmed": "double precision",
                "country_name": "text",
                "subregion1_name": "text",
                "date": "date",
            }
        }
        rows = [
            {
                "id": 10,
                "latitude": 52.5,
                "longitude": 13.4,
                "cumulative_confirmed": 1200,
                "country_name": "Germany",
                "subregion1_name": "Berlin",
                "date": "2022-01-31",
            }
        ]
        mock_query = AsyncMock(return_value=rows)
        with (
            patch.object(query_rows, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(query_rows, "query_raw", new=mock_query),
        ):
            result = asyncio.run(
                query_rows.getDBdata_singleCol(
                    "epidemiology_geography_whole_df_w_geometry",
                    "cumulative_confirmed",
                    [],
                    [],
                    "2022-01-01",
                    "2022-01-31",
                    aggregation_level="0",
                    aggregate_by_location=True,
                    include_geometry=False,
                    order_by_id=False,
                )
            )

        self.assertIsNone(result.failure)
        self.assertEqual(len(result.payload), 1)
        self.assertEqual(result.payload[0]["feature"], 1200)
        self.assertIsNone(result.payload[0]["geometry"])
        sql_text = mock_query.await_args.args[0].as_string(None)
        self.assertIn('MAX("cumulative_confirmed") AS "cumulative_confirmed"', sql_text)
        self.assertIn('GROUP BY "latitude", "longitude"', sql_text)
        self.assertNotIn('"geometry"', sql_text)
        self.assertNotIn("ORDER BY id", sql_text)

    def test_single_col_aggregate_by_location_uses_sum_for_incremental_and_non_agg_flags(self):
        schema = {
            "columns": {
                "id": "integer",
                "geometry": "text",
                "latitude": "double precision",
                "longitude": "double precision",
                "new_confirmed": "double precision",
            }
        }
        mock_query = AsyncMock(return_value=[{"id": 1, "latitude": 1.0, "longitude": 2.0, "new_confirmed": 42}])
        with (
            patch.object(query_rows, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(query_rows, "query_raw", new=mock_query),
        ):
            asyncio.run(
                query_rows.getDBdata_singleCol(
                    "epidemiology_geography_whole_df_w_geometry",
                    "new_confirmed",
                    [],
                    [],
                    "2022-01-01",
                    "2022-01-31",
                    aggregate_by_location=True,
                )
            )
            sum_sql = mock_query.await_args.args[0].as_string(None)
            self.assertIn('SUM("new_confirmed") AS "new_confirmed"', sum_sql)

            asyncio.run(
                query_rows.getDBdata_singleCol(
                    "epidemiology_geography_whole_df_w_geometry",
                    "new_confirmed",
                    [],
                    [],
                    None,
                    None,
                    include_geometry=False,
                    order_by_id=False,
                )
            )
            raw_sql = mock_query.await_args.args[0].as_string(None)
            self.assertNotIn('"geometry"', raw_sql)
            self.assertNotIn("ORDER BY id", raw_sql)


if __name__ == "__main__":
    unittest.main()
