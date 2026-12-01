import importlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from flask import Flask, jsonify, request
from shapely.geometry import box
from shapely.strtree import STRtree

from backend.routes.processData import assignGeoPosToCountry as country_module
from backend.routes.processData.assignGeoPosToCountry import _vectorized_updates
from backend.routes.setFilesToDB import createTable as create_table_module
from backend.routes.setFilesToDB.parseCSVdata import ParsedData, stream_csv_records
from backend.upload_request import DirectUploadRequest, UPLOAD_DIR_ENV_KEY
from backend.upload_state import _UploadState


insert_module = importlib.import_module(
    "backend.routes.setFilesToDB.insertData"
)


class DirectUploadRequestTests(unittest.TestCase):
    def test_multipart_file_is_streamed_to_configured_work_directory(self):
        with tempfile.TemporaryDirectory() as temp_directory:
            upload_directory = Path(temp_directory).resolve()
            app = Flask(__name__)
            app.request_class = DirectUploadRequest

            @app.post("/upload")
            def upload():
                request.environ[UPLOAD_DIR_ENV_KEY] = str(upload_directory)
                uploaded_file = request.files["files"]
                destination = Path(uploaded_file.stream.name).resolve()
                uploaded_file.stream.flush()
                uploaded_file.close()
                return jsonify({"destination": str(destination)})

            response = app.test_client().post(
                "/upload",
                data={"files": (io.BytesIO(b"geometry,value\nPOINT (1 2),3\n"), "sample.csv")},
                content_type="multipart/form-data",
            )

            self.assertEqual(response.status_code, 200)
            destination = Path(response.get_json()["destination"])
            self.assertEqual(destination.parent, upload_directory)
            self.assertEqual(destination.name, "sample.csv")
            self.assertEqual(
                destination.read_bytes(), b"geometry,value\nPOINT (1 2),3\n"
            )

    def test_client_path_components_are_removed_from_filename(self):
        with tempfile.TemporaryDirectory() as temp_directory:
            upload_directory = Path(temp_directory).resolve()
            app = Flask(__name__)
            app.request_class = DirectUploadRequest

            @app.post("/upload")
            def upload():
                request.environ[UPLOAD_DIR_ENV_KEY] = str(upload_directory)
                uploaded_file = request.files["files"]
                destination = Path(uploaded_file.stream.name).resolve()
                uploaded_file.close()
                return jsonify({"destination": str(destination)})

            boundary = "test-boundary"
            body = (
                f"--{boundary}\r\n"
                'Content-Disposition: form-data; name="files"; filename="C:\\\\client\\\\sample.csv"\r\n'
                "Content-Type: text/csv\r\n\r\n"
                "value\n1\n\r\n"
                f"--{boundary}--\r\n"
            ).encode("utf-8")
            response = app.test_client().post(
                "/upload",
                data=body,
                content_type=f"multipart/form-data; boundary={boundary}",
            )

            self.assertEqual(response.status_code, 200)
            destination = Path(response.get_json()["destination"])
            self.assertEqual(destination, upload_directory / "sample.csv")


class UploadTypePreparationTests(unittest.TestCase):
    def test_column_types_are_inferred_and_resolved_only_once(self):
        data = ParsedData()
        data.column_names = ["value", "geometry"]

        with (
            patch.object(
                create_table_module,
                "infer_column_types",
                return_value={"value": "float4", "geometry": "varchar"},
            ) as infer_types,
            patch.object(
                create_table_module,
                "getColumnSQLdataType",
                side_effect=["float4", "varchar"],
            ) as resolve_type,
        ):
            first = create_table_module.prepare_column_types(data)
            second = create_table_module.prepare_column_types(data)

        self.assertEqual(first, second)
        self.assertEqual(first[1], ["float4", "varchar"])
        infer_types.assert_called_once_with(data)
        self.assertEqual(resolve_type.call_count, 2)


class TableReplacementTests(unittest.IsolatedAsyncioTestCase):
    STAGING_TABLE = "_davis_upload_0123456789abcdef0123456789abcdef"

    @staticmethod
    def _data() -> ParsedData:
        data = ParsedData()
        data.db_name = "rolling_forecast"
        data.column_names = ["Forecast: Sep 2026"]
        data.sanitized_column_names = ["forecast___sep_2026"]
        return data

    async def test_staging_schema_creation_does_not_touch_public_table(self):
        connection_context = MagicMock()
        connection = connection_context.__enter__.return_value
        cursor = connection.cursor.return_value.__enter__.return_value

        with (
            patch.object(
                create_table_module,
                "prepare_column_types",
                return_value=({}, ["float4"]),
            ),
            patch.object(
                create_table_module,
                "get_db_connection",
                return_value=connection_context,
            ),
        ):
            result = await create_table_module.createTable(self._data(), self.STAGING_TABLE)

        self.assertIsNone(result)
        cursor.execute.assert_called_once()
        connection.commit.assert_called_once_with()
        self.assertIn("CREATE TABLE", str(cursor.execute.call_args.args[0]))
        self.assertNotIn("DROP TABLE", str(cursor.execute.call_args.args[0]))

    async def test_failed_staging_create_propagates_through_transaction_context(self):
        connection_context = MagicMock()
        connection = connection_context.__enter__.return_value
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.execute.side_effect = RuntimeError("invalid schema")

        with (
            patch.object(
                create_table_module,
                "prepare_column_types",
                return_value=({}, ["float4"]),
            ),
            patch.object(
                create_table_module,
                "get_db_connection",
                return_value=connection_context,
            ),
        ):
            result = await create_table_module.createTable(self._data(), self.STAGING_TABLE)

        self.assertIn("invalid schema", result["error"])
        self.assertIs(connection_context.__exit__.call_args.args[0], RuntimeError)

    def test_publish_serializes_and_swaps_in_one_transaction(self):
        connection_context = MagicMock()
        connection = connection_context.__enter__.return_value
        cursor = connection.cursor.return_value.__enter__.return_value
        with patch.object(
            create_table_module,
            "get_db_connection",
            return_value=connection_context,
        ):
            create_table_module.publish_staging_table(self.STAGING_TABLE, "rolling_forecast")

        queries = [str(call.args[0]) for call in cursor.execute.call_args_list]
        self.assertEqual(len(queries), 3)
        self.assertIn("pg_advisory_xact_lock", queries[0])
        self.assertIn("DROP TABLE IF EXISTS", queries[1])
        self.assertIn("ALTER TABLE", queries[2])
        connection.commit.assert_called_once_with()
        connection_context.__exit__.assert_called_once_with(None, None, None)

    def test_failed_publish_rolls_back_drop_and_retains_stage(self):
        connection_context = MagicMock()
        cursor = connection_context.__enter__.return_value.cursor.return_value.__enter__.return_value
        cursor.execute.side_effect = [None, None, RuntimeError("rename failed")]
        with patch.object(
            create_table_module,
            "get_db_connection",
            return_value=connection_context,
        ):
            with self.assertRaisesRegex(RuntimeError, "rename failed"):
                create_table_module.publish_staging_table(self.STAGING_TABLE, "rolling_forecast")

        self.assertIs(connection_context.__exit__.call_args.args[0], RuntimeError)

    def test_cleanup_rejects_public_relation_name(self):
        with self.assertRaises(ValueError):
            create_table_module.discard_staging_table("rolling_forecast")


class NativeCopyUploadTests(unittest.IsolatedAsyncioTestCase):
    async def test_native_copy_preserves_quotes_tabs_and_geojson(self):
        data = ParsedData()
        data.db_name = "uploaded_dataset"
        data.file_path = Path("uploaded_dataset.csv")
        data.file_size = 100
        data.column_names = ["geometry", "label"]
        data.sanitized_column_names = ["geometry", "label"]
        source_values = [
            '{"type":"Point","coordinates":[2.3,48.8]}',
            'O\'Brien\t"quoted"',
        ]

        connection_context = MagicMock()
        connection = connection_context.__enter__.return_value
        cursor = connection.cursor.return_value.__enter__.return_value
        copy = cursor.copy.return_value.__enter__.return_value

        with (
            patch.object(
                insert_module,
                "prepare_column_types",
                return_value=({}, ["varchar", "varchar"]),
            ),
            patch.object(
                insert_module,
                "stream_csv_records",
                return_value=iter([(source_values, 100)]),
            ),
            patch.object(
                insert_module,
                "get_db_connection",
                return_value=connection_context,
            ),
            patch.object(insert_module, "cleanUp"),
            patch("backend.upload_state.upload_state") as state,
        ):
            state.get_status.return_value = {"error": "false"}
            inserted_rows = await insert_module.insertData(
                data, "upload-id", TableReplacementTests.STAGING_TABLE
            )

        self.assertEqual(inserted_rows, 1)
        copy.write_row.assert_called_once_with(source_values)
        connection.commit.assert_called_once_with()
        self.assertEqual(state.set_db_ingestion_progress.call_count, 2)


class StreamCsvRecordsTests(unittest.TestCase):
    def test_stream_csv_records_preserves_quotes_tabs_and_short_rows(self):
        with tempfile.TemporaryDirectory() as temp_directory:
            csv_path = Path(temp_directory) / "sample.csv"
            csv_path.write_text(
                "\ufefflabel,geometry\n\"O'Brien\t\"\"quoted\"\"\",\"{\"\"type\"\":\"\"Point\"\"}\"\nonly_label\n",
                encoding="utf-8",
            )
            records = list(
                stream_csv_records(
                    csv_path, ["geometry", "label", "missing_col"], progress_interval=1
                )
            )

        self.assertEqual(len(records), 2)
        self.assertEqual(
            records[0][0], ['{"type":"Point"}', 'O\'Brien\t"quoted"', ""]
        )
        self.assertEqual(records[1][0], ["", "only_label", ""])
        self.assertGreater(records[0][1], 0)
        self.assertGreaterEqual(records[1][1], records[0][1])


class CountryAssignmentVectorizationTests(unittest.TestCase):
    def test_packaged_world_map_assigns_a_known_country(self):
        country_module._load_country_index.cache_clear()
        try:
            country_index = country_module._load_country_index()
            updates = country_module._country_updates(
                [(1, "POINT (13.405 52.52)")], country_index
            )
        finally:
            country_module._load_country_index.cache_clear()

        self.assertEqual(updates, [(1, "DEU", "Germany")])

    def test_batch_parsing_and_spatial_query_support_wkt_and_geojson(self):
        countries = [box(0, 0, 10, 10), box(10, 0, 20, 10)]
        tree = STRtree(countries)
        rows = [
            (1, "POINT (2 2)"),
            (2, '{"type":"Point","coordinates":[12,2]}'),
            (3, "not-a-geometry"),
            (4, ""),
        ]

        updates = _vectorized_updates(
            rows,
            tree,
            ["AAA", "BBB"],
            ["Country A", "Country B"],
        )

        self.assertCountEqual(
            updates,
            [(1, "AAA", "Country A"), (2, "BBB", "Country B")],
        )

    def test_vector_failure_falls_back_to_scalar_assignment(self):
        country = box(0, 0, 10, 10)
        index = (
            STRtree([country]),
            [country],
            ["AAA"],
            ["Country A"],
            {id(country): 0},
        )

        with patch.object(
            country_module, "_vectorized_updates", side_effect=ValueError("bad batch")
        ):
            updates = country_module._country_updates([(1, "POINT (2 2)")], index)

        self.assertEqual(updates, [(1, "AAA", "Country A")])


class CombinedProgressTests(unittest.TestCase):
    def test_db_progress_uses_one_redis_pipeline(self):
        state = _UploadState()
        redis_client = MagicMock()
        pipeline = redis_client.pipeline.return_value
        state._client = redis_client

        state.set_db_ingestion_progress("upload-id", 42.0, 43.0)

        redis_client.pipeline.assert_called_once_with()
        self.assertEqual(pipeline.set.call_count, 2)
        pipeline.execute.assert_called_once_with()

    def test_status_reads_all_progress_fields_in_one_redis_request(self):
        state = _UploadState()
        redis_client = MagicMock()
        redis_client.mget.return_value = [
            "42.0",
            "false",
            "db",
            "true",
            "43.0",
            "12.0",
        ]
        state._client = redis_client

        status = state.get_status("upload-id")

        redis_client.mget.assert_called_once()
        self.assertEqual(
            status,
            {
                "progress": 42.0,
                "error": "false",
                "phase": "db",
                "has_geometry": True,
                "db_progress": 43.0,
                "country_progress": 12.0,
            },
        )

    def test_db_progress_updates_both_local_fallback_values(self):
        state = _UploadState()
        state._redis_down_until = float("inf")

        state.set_db_ingestion_progress("upload-id", 42.0, 43.0)
        status = state.get_status("upload-id")

        self.assertEqual(status["progress"], 42.0)
        self.assertEqual(status["db_progress"], 43.0)


class UploadTempDirectoryCleanupTests(unittest.TestCase):
    def test_aborted_multipart_stream_removes_upload_work_directory(self):
        from backend.routes.setFilesToDB import route_setFilesToDB as route_module
        import backend.index as index_module

        class _DisconnectingUploadRequest(DirectUploadRequest):
            def _get_file_stream(
                self,
                total_content_length,
                content_type,
                filename=None,
                content_length=None,
            ):
                stream = super()._get_file_stream(
                    total_content_length,
                    content_type,
                    filename=filename,
                    content_length=content_length,
                )
                stream.write(b"partial-bytes")
                stream.close()
                raise RuntimeError("client disconnected during multipart upload")

        with tempfile.TemporaryDirectory() as temp_directory:
            app = Flask(__name__)
            app.request_class = _DisconnectingUploadRequest
            app.register_blueprint(
                route_module.route_setFilesToDB,
                url_prefix="/api/setFilesToDB",
            )

            with patch.object(
                index_module.dataPaths,
                "data_sets_save_location",
                Path(temp_directory),
            ):
                response = app.test_client().post(
                    "/api/setFilesToDB",
                    data={
                        "files": (
                            io.BytesIO(b"geometry,value\nPOINT (1 2),3\n"),
                            "sample.csv",
                        )
                    },
                    content_type="multipart/form-data",
                )

            self.assertEqual(response.status_code, 500)
            self.assertEqual(list(Path(temp_directory).iterdir()), [])


if __name__ == "__main__":
    unittest.main()
