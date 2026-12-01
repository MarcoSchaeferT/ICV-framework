import datetime
import json
import struct
import unittest
from unittest.mock import AsyncMock, patch

import numpy as np

from backend.routes.getDataFromDB import query_grid, query_rows, query_shared


def _run_coro(coro):
    try:
        while True:
            coro.send(None)
    except StopIteration as exc:
        return exc.value


def _decode_frame_header(frame: bytes) -> dict:
    assert frame[:8] == query_grid.BINARY_GRID_MAGIC
    header_len = struct.unpack("<I", frame[8:12])[0]
    assert (12 + header_len) % 8 == 0
    return json.loads(frame[12 : 12 + header_len].decode("utf-8"))


class QueryGridPerformanceTests(unittest.TestCase):
    def test_pack_geometry_detects_uniform_bounds_corners_and_empty(self):
        empty = query_grid._pack_geometry_arrays([], has_id=True, header=["id", "geometry"])
        self.assertEqual(empty.row_count, 0)
        self.assertEqual(empty.geometry_mode, "uniform-nw")

        uniform_rows = [
            (1, "POLYGON ((0 10, 1 10, 1 11, 0 11, 0 10))"),
            (2, "POLYGON ((1 10, 2 10, 2 11, 1 11, 1 10))"),
        ]
        uniform = query_grid._pack_geometry_arrays(
            uniform_rows, has_id=True, header=["id", "geometry"]
        )
        self.assertEqual(uniform.geometry_mode, "uniform-nw")
        self.assertEqual(uniform.row_count, 2)
        self.assertEqual(len(uniform.coords_bytes), 2 * 2 * 4)

        bounds_rows = [
            (1, "POLYGON ((0 10, 1 10, 1 11, 0 11, 0 10))"),
            (2, "POLYGON ((1 10, 3 10, 3 12, 1 12, 1 10))"),
        ]
        bounds = query_grid._pack_geometry_arrays(
            bounds_rows, has_id=True, header=["id", "geometry"]
        )
        self.assertEqual(bounds.geometry_mode, "bounds")
        self.assertEqual(len(bounds.coords_bytes), 2 * 4 * 4)

        rotated_rows = [
            (1, "POLYGON ((0 10, 1 10.2, 0.8 11, -0.2 10.8, 0 10))"),
        ]
        corners = query_grid._pack_geometry_arrays(
            rotated_rows, has_id=True, header=["id", "geometry"]
        )
        self.assertEqual(corners.geometry_mode, "corners")
        self.assertEqual(len(corners.coords_bytes), 1 * 8 * 4)

    def test_pack_values_preserves_nan_vs_zero_and_skips_digest_when_disabled(self):
        rows = [(1, 0.0), (2, None), (3, True), (4, 12)]
        raw, bounds, count, digest_off = query_grid._pack_values_array(
            rows, has_id=True, compute_digest=False
        )
        self.assertEqual(count, 4)
        self.assertEqual(digest_off, 0)
        self.assertEqual(bounds, [0.0, 12.0])
        arr = np.frombuffer(raw, dtype="<f4")
        self.assertEqual(arr[0], 0.0)
        self.assertTrue(np.isnan(arr[1]))
        self.assertTrue(np.isnan(arr[2]))
        self.assertEqual(arr[3], 12.0)

        _, _, _, digest_on = query_grid._pack_values_array(
            rows, has_id=True, compute_digest=True
        )
        self.assertNotEqual(digest_on, 0)

    def test_map_grid_v2_full_cold_cache_uses_single_scan_and_self_heals_digest_mismatch(self):
        schema = {
            "exists": True,
            "has_data": True,
            "columns": {"id": "integer", "geometry": "text", "val": "double precision"},
        }
        combined_rows = [
            (1, "POLYGON ((0 10, 1 10, 1 11, 0 11, 0 10))", 1.5),
            (2, "POLYGON ((1 10, 2 10, 2 11, 1 11, 1 10))", 2.5),
        ]
        stale_geom = query_grid.CachedGridGeometry(
            ids_bytes=b"\x09\x00\x00\x00\x0a\x00\x00\x00",
            id_type="int32",
            id_digest=123456,
            coords_bytes=b"\x00" * 16,
            geometry_mode="uniform-nw",
            cell_size=[1.0, 1.0],
            row_count=2,
            header=["id", "geometry", "val"],
        )

        store: dict[str, object] = {}

        class _FakeCache:
            def get(self, key):
                return store.get(key)

            def set(self, key, value, **_kwargs):
                store[key] = value

        fetch_mock = AsyncMock(return_value=combined_rows)
        with (
            patch.object(query_grid, "response_cache", _FakeCache()),
            patch.object(query_grid, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(query_grid, "_fetch_grid_tuples", new=fetch_mock),
        ):
            res_cold = _run_coro(
                query_grid.getDBdata_mapGridV2("grid_tbl", "val", "full", None, None, None, None)
            )
            self.assertIsNone(res_cold.failure)
            self.assertEqual(fetch_mock.await_count, 1)
            meta = _decode_frame_header(res_cold.payload)
            self.assertEqual(meta["part"], "full")
            self.assertEqual(meta["rowCount"], 2)

            # Inject mismatched id_digest and confirm self-healing re-fetch runs.
            geom_key = next(iter(store))
            store[geom_key] = stale_geom
            fetch_mock.reset_mock()
            fetch_mock.side_effect = [
                [(1, 1.5), (2, 2.5)],
                combined_rows,
            ]
            res_healed = _run_coro(
                query_grid.getDBdata_mapGridV2("grid_tbl", "val", "full", None, None, None, None)
            )
            self.assertIsNone(res_healed.failure)
            self.assertEqual(fetch_mock.await_count, 2)
            self.assertNotEqual(store[geom_key].id_digest, 123456)


class QueryRowsAndSharedPerfTests(unittest.TestCase):
    def test_selected_and_all_cols_skip_dict_copy_when_no_date_columns(self):
        schema = {"columns": {"id": "integer", "species": "text"}}
        raw_rows = [{"id": 1, "species": "aegypti"}]
        with (
            patch.object(query_rows, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(query_rows, "query_raw", new=AsyncMock(return_value=raw_rows)),
        ):
            res_all = _run_coro(query_rows.getDBdata_allCols("obs", row_limit=10))
            res_sel = _run_coro(query_rows.getDBdata_selectedCols("obs", ["species"], 10))

        self.assertIs(res_all.payload[0], raw_rows[0])
        self.assertIs(res_sel.payload[0], raw_rows[0])

    def test_all_cols_formats_date_columns_only(self):
        schema = {"columns": {"id": "integer", "date": "date"}}
        raw_rows = [{"id": 1, "date": datetime.date(2026, 5, 1)}]
        with (
            patch.object(query_rows, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(query_rows, "query_raw", new=AsyncMock(return_value=raw_rows)),
        ):
            res = _run_coro(
                query_rows.getDBdata_allCols("obs", selected_columns=["date"], row_limit=10)
            )

        self.assertEqual(res.payload, [{"id": 1, "date": "2026-05-01"}])

    def test_query_shared_year_filter_and_consume_args(self):
        self.assertEqual(query_shared.consumeARGSvalues("'A', 'B'"), ["A", "B"])
        conditions, params = [], []
        query_shared._append_filter_condition(conditions, params, "date", "2024")
        self.assertEqual(params, ["2024-01-01", "2025-01-01"])


if __name__ == "__main__":
    unittest.main()
