import importlib
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from backend.routes.setFilesToDB.parseCSVdata import ParsedData, sanitize_names


upload_module = importlib.import_module(
    "backend.routes.setFilesToDB.uploadFileToDB"
)
STAGING_TABLE = "_davis_upload_0123456789abcdef0123456789abcdef"


class UploadCountryAssignmentTests(unittest.IsolatedAsyncioTestCase):
    async def _run_upload(
        self,
        columns: list[str],
        *,
        insert_error: Exception | None = None,
        country_error: Exception | None = None,
        relation_locked: bool = False,
        cache_error: Exception | None = None,
        publish_error: Exception | None = None,
    ):
        data = ParsedData()
        data.db_name = "uploaded_dataset"
        data.column_names = columns
        data.sanitized_column_names = sanitize_names(columns)
        data.column_sql_types = [
            "float4" if column == "value" else "varchar"
            for column in columns
        ]

        state = MagicMock()
        state.try_acquire_file_lock.side_effect = [True, not relation_locked]
        state.get_status.return_value = {"error": "false"}
        insert_mock = AsyncMock(
            side_effect=insert_error if insert_error else None,
            return_value=100,
        )

        def run_assignment(*args, progress_callback, **kwargs):
            if country_error:
                raise country_error
            progress_callback(50, 100)
            return 4

        assignment_mock = MagicMock(side_effect=run_assignment)
        metadata_mock = MagicMock()

        with (
            patch.object(upload_module, "upload_state", state),
            patch.object(
                upload_module,
                "parseCSVdata",
                AsyncMock(return_value=data),
            ),
            patch.object(upload_module, "createTable", AsyncMock(return_value=None)),
            patch.object(upload_module, "insertData", insert_mock),
            patch.object(upload_module, "populate_column_metadata", metadata_mock),
            patch.object(upload_module, "assign_geo_pos_to_country", assignment_mock),
            patch.object(upload_module, "new_upload_staging_relation", return_value=STAGING_TABLE),
            patch.object(upload_module, "publish_staging_table") as publish_mock,
            patch.object(upload_module, "discard_staging_table") as discard_mock,
            patch.object(upload_module.response_cache, "invalidate") as invalidate_mock,
        ):
            if cache_error:
                invalidate_mock.side_effect = cache_error
            if publish_error:
                publish_mock.side_effect = publish_error
            result = await upload_module.uploadFileToDB(
                Path("uploaded_dataset.csv"), "upload-id"
            )

        return result, data, state, insert_mock, assignment_mock, metadata_mock, publish_mock, discard_mock, invalidate_mock

    async def test_geometry_column_runs_country_assignment(self):
        result, data, state, insert_mock, assignment_mock, metadata_mock, publish_mock, discard_mock, invalidate_mock = await self._run_upload(
            ["value", "Geometry"]
        )

        self.assertIsNone(result)
        insert_mock.assert_awaited_once_with(data, "upload-id", STAGING_TABLE)
        state.set_has_geometry.assert_called_once_with("upload-id", True)
        state.set_phase.assert_any_call("upload-id", "country")
        assignment_mock.assert_called_once()
        self.assertEqual(assignment_mock.call_args.args, (STAGING_TABLE,))
        self.assertTrue(assignment_mock.call_args.kwargs["skip_existing"])
        self.assertFalse(assignment_mock.call_args.kwargs["update_metadata"])
        self.assertEqual(assignment_mock.call_args.kwargs["total_rows"], 100)
        progress_callback = assignment_mock.call_args.kwargs["progress_callback"]
        self.assertTrue(callable(progress_callback))
        state.set_country_progress.assert_any_call("upload-id", 50.0)
        state.set_country_progress.assert_any_call("upload-id", 100.0)
        metadata_mock.assert_called_once_with(
            "uploaded_dataset",
            ["value", "Geometry", "iso_a3", "admin"],
            resolved_sql_types={"value": "float4", "Geometry": "varchar", "iso_a3": "varchar", "admin": "varchar"},
            replace_existing=True,
        )
        publish_mock.assert_called_once_with(STAGING_TABLE, "uploaded_dataset")
        discard_mock.assert_not_called()
        invalidate_mock.assert_called_once_with("uploaded_dataset")

    async def test_dataset_without_geometry_skips_country_assignment(self):
        result, data, state, insert_mock, assignment_mock, metadata_mock, publish_mock, discard_mock, invalidate_mock = await self._run_upload(
            ["value", "date"]
        )

        self.assertIsNone(result)
        insert_mock.assert_awaited_once_with(data, "upload-id", STAGING_TABLE)
        state.set_has_geometry.assert_called_once_with("upload-id", False)
        assignment_mock.assert_not_called()
        metadata_mock.assert_called_once()
        publish_mock.assert_called_once_with(STAGING_TABLE, "uploaded_dataset")
        discard_mock.assert_not_called()
        invalidate_mock.assert_called_once_with("uploaded_dataset")

    async def test_copy_failure_never_publishes_or_invalidates(self):
        result, _, state, _, assignment_mock, metadata_mock, publish_mock, discard_mock, invalidate_mock = await self._run_upload(
            ["value", "Geometry"], insert_error=RuntimeError("COPY failed")
        )

        self.assertIn("COPY failed", result["error"])
        assignment_mock.assert_not_called()
        metadata_mock.assert_not_called()
        publish_mock.assert_not_called()
        invalidate_mock.assert_not_called()
        discard_mock.assert_called_once_with(STAGING_TABLE)
        state.release_file_lock.assert_any_call("relation:uploaded_dataset")

    async def test_country_failure_never_publishes_or_invalidates(self):
        result, _, state, _, _, metadata_mock, publish_mock, discard_mock, invalidate_mock = await self._run_upload(
            ["value", "Geometry"], country_error=RuntimeError("geography failed")
        )

        self.assertIn("geography failed", result["error"])
        metadata_mock.assert_not_called()
        publish_mock.assert_not_called()
        invalidate_mock.assert_not_called()
        discard_mock.assert_called_once_with(STAGING_TABLE)
        state.release_file_lock.assert_any_call("relation:uploaded_dataset")

    async def test_relation_lock_contention_does_not_release_other_workers_lock(self):
        result, _, state, insert_mock, _, _, publish_mock, discard_mock, invalidate_mock = await self._run_upload(
            ["value"], relation_locked=True
        )

        self.assertIn("already being processed", result["error"])
        insert_mock.assert_not_awaited()
        publish_mock.assert_not_called()
        discard_mock.assert_not_called()
        invalidate_mock.assert_not_called()
        state.release_file_lock.assert_called_once_with("uploaded_dataset.csv")

    async def test_cache_failure_reports_that_publication_already_happened(self):
        result, _, state, _, _, metadata_mock, publish_mock, discard_mock, invalidate_mock = await self._run_upload(
            ["value"], cache_error=RuntimeError("cache unavailable")
        )

        self.assertIn("Dataset published", result["error"])
        publish_mock.assert_called_once_with(STAGING_TABLE, "uploaded_dataset")
        invalidate_mock.assert_called_once_with("uploaded_dataset")
        metadata_mock.assert_called_once()
        discard_mock.assert_not_called()
        state.release_file_lock.assert_any_call("relation:uploaded_dataset")

    async def test_publish_failure_keeps_old_relation_and_discards_stage(self):
        result, _, state, _, _, metadata_mock, publish_mock, discard_mock, invalidate_mock = await self._run_upload(
            ["value"], publish_error=RuntimeError("rename failed")
        )

        self.assertIn("Could not publish", result["error"])
        publish_mock.assert_called_once_with(STAGING_TABLE, "uploaded_dataset")
        invalidate_mock.assert_not_called()
        metadata_mock.assert_not_called()
        discard_mock.assert_called_once_with(STAGING_TABLE)
        state.release_file_lock.assert_any_call("relation:uploaded_dataset")


if __name__ == "__main__":
    unittest.main()
