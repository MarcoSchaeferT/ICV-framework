import unittest
import asyncio
from unittest.mock import AsyncMock, patch

from backend.routes.getDataFromDB import query_rows, query_shared

conditionBuilderEquals = query_shared.conditionBuilderEquals


class QueryFilterTests(unittest.TestCase):
    def test_absent_filters_add_no_where_clause(self):
        self.assertEqual(conditionBuilderEquals([], []), (None, None))

    def test_date_year_filter_uses_index_friendly_range(self):
        where_clause, params = conditionBuilderEquals(["date"], ["2024"])

        self.assertIsNotNone(where_clause)
        self.assertEqual(
            where_clause.as_string(),
            ' WHERE "date" >= %s AND "date" < %s',
        )
        self.assertEqual(params, ["2024-01-01", "2025-01-01"])

    def test_non_year_filter_keeps_equality_semantics(self):
        where_clause, params = conditionBuilderEquals(["country_name"], ["Germany"])

        self.assertIsNotNone(where_clause)
        self.assertEqual(where_clause.as_string(), ' WHERE "country_name" = %s')
        self.assertEqual(params, ["Germany"])

    def test_request_filters_require_matching_pairs(self):
        with self.assertRaisesRegex(ValueError, "supplied together"):
            query_shared._parse_request_filters("country_name", None)
        with self.assertRaisesRegex(ValueError, "same number"):
            query_shared._parse_request_filters("'country_name','date'", "Germany")

    def test_selected_columns_apply_filters_before_limit(self):
        schema = {"columns": {"id": "integer", "species": "text", "date": "date"}}
        query_raw = AsyncMock(return_value=[{"species": "Aedes aegypti"}])
        with (
            patch.object(query_rows, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(query_rows, "query_raw", new=query_raw),
        ):
            result = asyncio.run(
                query_rows.getDBdata_selectedCols(
                    "observations", ["species"], 10, ["date"], ["2024"]
                )
            )

        self.assertIsNone(result.failure)
        self.assertFalse(result.is_truncated)
        self.assertEqual(result.payload, [{"species": "Aedes aegypti"}])
        query, params = query_raw.await_args.args
        self.assertEqual(
            query.as_string(),
            'SELECT "species" FROM "observations" WHERE "date" >= %s '
            'AND "date" < %s ORDER BY id LIMIT %s',
        )
        self.assertEqual(params, ("2024-01-01", "2025-01-01", 11))

    def test_schema_row_probe_failure_is_not_reported_as_empty_table(self):
        schema_rows = [{"column_name": "id", "data_type": "integer"}]
        query_raw = AsyncMock(side_effect=[schema_rows, RuntimeError("probe failed")])
        with (
            patch.object(query_shared.response_cache, "get", return_value=None),
            patch.object(query_shared.response_cache, "set") as cache_set,
            patch.object(query_shared, "query_raw", new=query_raw),
        ):
            schema = asyncio.run(query_shared.get_relation_schema("observations"))

        self.assertIn("probe failed", schema["error"])
        self.assertTrue(schema["exists"])
        cache_set.assert_not_called()

    def test_all_cols_projects_requested_columns_instead_of_star(self):
        schema = {
            "columns": {
                "id": "integer",
                "filename": "text",
                "structure_name": "text",
                "pdb_content": "text",
            }
        }
        query_raw = AsyncMock(
            return_value=[{"filename": "1crn.pdb", "structure_name": "1crn"}]
        )
        with (
            patch.object(query_rows, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(query_rows, "query_raw", new=query_raw),
        ):
            result = asyncio.run(
                query_rows.getDBdata_allCols(
                    "pdb_structures",
                    selected_columns=["filename", "structure_name"],
                )
            )

        self.assertIsNone(result.failure)
        self.assertEqual(
            result.payload, [{"filename": "1crn.pdb", "structure_name": "1crn"}]
        )
        query_arg = query_raw.await_args.args[0]
        self.assertEqual(
            query_arg.as_string(),
            'SELECT "filename", "structure_name" FROM "pdb_structures"',
        )


if __name__ == "__main__":
    unittest.main()
