"""Check HTTP status and envelope behavior of the database query route."""

import unittest
from unittest.mock import AsyncMock, patch

from flask import Flask
from psycopg import OperationalError

from backend.routes.getDataFromDB import route_getDataFromDB as query_module
from backend.routes.getDataFromDB.query_errors import (
    QueryFailure, QueryFailureKind, QueryResult, database_failure,
)


class QueryHttpContractTests(unittest.TestCase):
    def setUp(self):
        app = Flask(__name__)
        app.register_blueprint(query_module.route_getDataFromDB, url_prefix="/api/getDataFromDB")
        self.client = app.test_client()

    def assert_error(self, response, status):
        self.assertEqual(response.status_code, status)
        payload = response.get_json()
        self.assertIsInstance(payload["error"], str)
        self.assertIsNone(payload["response"])
        self.assertEqual(payload["isTruncated"], False)
        self.assertIsNone(payload["rowLimit"])

    def test_missing_relation_is_bad_request(self):
        response = self.client.get("/api/getDataFromDB")
        self.assert_error(response, 400)

    def test_unknown_relation_is_not_found(self):
        schema = {"exists": False, "has_data": False, "columns": {}}
        with (
            patch.object(query_module.response_cache, "get", return_value=None),
            patch.object(query_module, "get_relation_schema", new=AsyncMock(return_value=schema)),
        ):
            response = self.client.get("/api/getDataFromDB?relationName=missing")
        self.assert_error(response, 404)

    def test_unpublished_staging_relation_is_not_readable(self):
        staging = "_davis_upload_" + "a" * 32
        with patch.object(query_module.response_cache, "get") as cache_get:
            response = self.client.get(f"/api/getDataFromDB?relationName={staging}")
        self.assert_error(response, 404)
        cache_get.assert_not_called()

    def test_empty_relation_is_unprocessable(self):
        schema = {"exists": True, "has_data": False, "columns": {"id": "integer"}}
        with (
            patch.object(query_module.response_cache, "get", return_value=None),
            patch.object(query_module, "get_relation_schema", new=AsyncMock(return_value=schema)),
        ):
            response = self.client.get("/api/getDataFromDB?relationName=empty")
        self.assert_error(response, 422)

    def test_schema_connection_error_is_unavailable(self):
        schema = {
            "error": "Database connection error: unreachable",
            "is_connection_error": True,
        }
        with (
            patch.object(query_module.response_cache, "get", return_value=None),
            patch.object(query_module, "get_relation_schema", new=AsyncMock(return_value=schema)),
        ):
            response = self.client.get("/api/getDataFromDB?relationName=observations")
        self.assert_error(response, 503)

    def test_bad_filter_pair_is_bad_request_and_not_cached(self):
        with (
            patch.object(query_module.response_cache, "get") as cache_get,
            patch.object(query_module.response_cache, "set") as cache_set,
        ):
            response = self.client.get(
                "/api/getDataFromDB?relationName=observations&filterBy=species"
            )
        self.assert_error(response, 400)
        cache_get.assert_not_called()
        cache_set.assert_not_called()

    def test_typed_query_failures_keep_status_categories(self):
        schema = {"exists": True, "has_data": True, "columns": {"species": "text"}}
        for kind, status in (
            (QueryFailureKind.EMPTY, 422),
            (QueryFailureKind.UNAVAILABLE, 503),
            (QueryFailureKind.INTERNAL, 500),
        ):
            with self.subTest(kind=kind):
                with (
                    patch.object(query_module.response_cache, "get", return_value=None),
                    patch.object(query_module.response_cache, "set") as cache_set,
                    patch.object(query_module, "get_relation_schema", new=AsyncMock(return_value=schema)),
                    patch.object(
                        query_module, "getDBdata_selectedCols",
                        new=AsyncMock(return_value=QueryResult([], QueryFailure("query failed", kind))),
                    ),
                ):
                    response = self.client.get(
                        "/api/getDataFromDB?relationName=observations&features=species"
                    )
                    self.assert_error(response, status)
                    cache_set.assert_not_called()

    def test_database_failure_classification_uses_exception_type(self):
        self.assertEqual(
            database_failure(OperationalError("server down")).kind,
            QueryFailureKind.UNAVAILABLE,
        )
        self.assertEqual(
            database_failure(ValueError("Database connection error: misleading text")).kind,
            QueryFailureKind.INTERNAL,
        )

    def test_grouped_count_requires_group_by(self):
        schema = {"exists": True, "has_data": True, "columns": {"species": "text"}}
        with (
            patch.object(query_module.response_cache, "get", return_value=None),
            patch.object(query_module, "get_relation_schema", new=AsyncMock(return_value=schema)),
        ):
            response = self.client.get(
                "/api/getDataFromDB?relationName=observations&feature=species&task=getGroupedCount"
            )
        self.assert_error(response, 400)

    def test_selected_columns_use_filters_and_keep_success_envelope(self):
        schema = {
            "exists": True,
            "has_data": True,
            "columns": {"id": "integer", "species": "text", "date": "date"},
        }
        selected = AsyncMock(return_value=QueryResult([{"species": "Aedes aegypti"}]))
        with (
            patch.object(query_module.response_cache, "get", return_value=None),
            patch.object(query_module.response_cache, "set"),
            patch.object(query_module, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(query_module, "getDBdata_selectedCols", new=selected),
        ):
            response = self.client.get(
                "/api/getDataFromDB?relationName=observations&features=species"
                "&filterBy=date&filterValue=2024"
            )

        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.get_json()["error"])
        self.assertEqual(response.get_json()["response"], [{"species": "Aedes aegypti"}])
        self.assertEqual(selected.await_args.args[3:], (["date"], ["2024"]))

    def test_query_failure_is_not_cached(self):
        schema = {"exists": True, "has_data": True, "columns": {"species": "text"}}
        with (
            patch.object(query_module.response_cache, "get", return_value=None),
            patch.object(query_module.response_cache, "set") as cache_set,
            patch.object(query_module, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(
                query_module,
                "getDBdata_selectedCols",
                new=AsyncMock(return_value=QueryResult([], QueryFailure("Database connection error: down", QueryFailureKind.UNAVAILABLE))),
            ),
        ):
            response = self.client.get(
                "/api/getDataFromDB?relationName=observations&features=species"
            )

        self.assert_error(response, 503)
        cache_set.assert_not_called()

    def test_unexpected_query_exception_keeps_error_envelope(self):
        schema = {"exists": True, "has_data": True, "columns": {"species": "text"}}
        with (
            patch.object(query_module.response_cache, "get", return_value=None),
            patch.object(query_module.response_cache, "set") as cache_set,
            patch.object(query_module, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(
                query_module,
                "getDBdata_selectedCols",
                new=AsyncMock(side_effect=RuntimeError("unexpected failure")),
            ),
        ):
            response = self.client.get(
                "/api/getDataFromDB?relationName=observations&features=species"
            )

        self.assert_error(response, 500)
        cache_set.assert_not_called()

    def test_feature_all_with_features_projects_selected_columns(self):
        schema = {
            "exists": True,
            "has_data": True,
            "columns": {
                "id": "integer",
                "filename": "text",
                "structure_name": "text",
                "pdb_content": "text",
            },
        }
        all_cols = AsyncMock(return_value=QueryResult([{"filename": "1crn.pdb"}]))
        with (
            patch.object(query_module.response_cache, "get", return_value=None),
            patch.object(query_module.response_cache, "set"),
            patch.object(query_module, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(query_module, "getDBdata_allCols", new=all_cols),
        ):
            response = self.client.get(
                "/api/getDataFromDB?relationName=pdb_structures&feature=ALL"
                "&features=filename,structure_name"
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["response"], [{"filename": "1crn.pdb"}])
        self.assertEqual(
            all_cols.await_args.kwargs.get("selected_columns"),
            ["filename", "structure_name"],
        )
        self.assertIsNone(all_cols.await_args.kwargs.get("row_limit"))

    def test_feature_all_applies_and_caps_optional_limit(self):
        schema = {
            "exists": True,
            "has_data": True,
            "columns": {"id": "integer", "filename": "text"},
        }
        all_cols = AsyncMock(return_value=QueryResult([{"filename": "1crn.pdb"}], None, True))
        with (
            patch.object(query_module.response_cache, "get", return_value=None),
            patch.object(query_module.response_cache, "set"),
            patch.object(query_module, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(query_module, "getDBdata_allCols", new=all_cols),
        ):
            response = self.client.get(
                "/api/getDataFromDB?relationName=pdb_structures&feature=ALL"
                "&features=filename&limit=25000"
            )

        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertEqual(payload["rowLimit"], 10000)
        self.assertTrue(payload["isTruncated"])
        self.assertEqual(all_cols.await_args.kwargs.get("row_limit"), 10000)

    def test_feature_all_without_features_passes_optional_limit(self):
        schema = {
            "exists": True,
            "has_data": True,
            "columns": {"id": "integer", "species": "text"},
        }
        all_cols = AsyncMock(return_value=QueryResult([{"id": 1, "species": "albopictus"}], None, True))
        with (
            patch.object(query_module.response_cache, "get", return_value=None),
            patch.object(query_module.response_cache, "set"),
            patch.object(query_module, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(query_module, "getDBdata_allCols", new=all_cols),
        ):
            response = self.client.get(
                "/api/getDataFromDB?relationName=observations&feature=ALL&limit=2000"
            )

        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertEqual(payload["rowLimit"], 2000)
        self.assertTrue(payload["isTruncated"])
        self.assertEqual(all_cols.await_args.kwargs.get("row_limit"), 2000)

    def test_binary_grid_v2_returns_octet_stream_and_rejects_invalid_part(self):
        schema = {
            "exists": True,
            "has_data": True,
            "columns": {"id": "integer", "geometry": "text", "tp_4": "real"},
        }
        with (
            patch.object(query_module.response_cache, "get", return_value=None),
            patch.object(query_module.response_cache, "set"),
            patch.object(query_module, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(
                query_module,
                "getDBdata_mapGridV2",
                new=AsyncMock(return_value=QueryResult(b"ICVGRID2\x00\x00\x00\x00")),
            ),
        ):
            ok_resp = self.client.get(
                "/api/getDataFromDB?relationName=climate&responseFormat=map-grid-v2&part=geometry"
            )
            bad_part = self.client.get(
                "/api/getDataFromDB?relationName=climate&responseFormat=map-grid-v2&part=bogus"
            )

        self.assertEqual(ok_resp.status_code, 200)
        self.assertEqual(ok_resp.mimetype, "application/octet-stream")
        self.assertTrue(ok_resp.data.startswith(b"ICVGRID2"))
        self.assert_error(bad_part, 400)

    def test_wildcard_series_forwards_optional_limit(self):
        schema = {
            "exists": True,
            "has_data": True,
            "columns": {"id": "integer", "geometry": "text", "tp_1": "real"},
        }
        series_mock = AsyncMock(return_value=QueryResult({"geometry": [], "features": []}))
        with (
            patch.object(query_module.response_cache, "get", return_value=None),
            patch.object(query_module.response_cache, "set"),
            patch.object(query_module, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(query_module, "getDBdata_multiCol", new=series_mock),
        ):
            resp = self.client.get(
                "/api/getDataFromDB?relationName=climate&feature=tp_*&limit=1"
            )

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(series_mock.await_args.kwargs.get("row_limit"), 1)


if __name__ == "__main__":
    unittest.main()
