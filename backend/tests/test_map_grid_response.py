import asyncio
from decimal import Decimal
import gzip
import json
import struct
import unittest
from unittest.mock import AsyncMock, patch

import numpy as np

from backend.cache import ResponseCache
from backend.routes.getDataFromDB import query_grid, route_getDataFromDB as route_module


class CompactGridQueryTests(unittest.TestCase):
    def test_default_grid_feature_uses_numeric_non_structural_column(self):
        columns = {
            "id": "integer",
            "geometry": "character varying",
            "latitude": "real",
            "longitude": "real",
            "temperature": "real",
            "label": "text",
        }

        feature = query_grid._default_grid_feature(list(columns), columns)

        self.assertEqual(feature, "temperature")

    def test_default_grid_feature_requires_numeric_value_column(self):
        columns = {
            "id": "integer",
            "geometry": "character varying",
            "label": "text",
        }

        feature = query_grid._default_grid_feature(list(columns), columns)

        self.assertEqual(feature, "")


class SerializedCacheTests(unittest.TestCase):
    def test_gzip_response_round_trip(self):
        payload = {
            "response": {
                "format": "row-test",
                "id": list(range(1_000)),
                "feature": [0.5] * 1_000,
            }
        }
        cached = route_module._encode_json_response(payload, "gzip")

        self.assertEqual(json.loads(gzip.decompress(cached.body)), payload)
        self.assertLess(len(cached.body), cached.uncompressed_length)

    def test_postgres_decimal_values_remain_json_serializable(self):
        cached = route_module._encode_json_response(
            {"response": [{"feature": Decimal("2024")}]},
            "identity",
        )

        self.assertEqual(json.loads(cached.body), {"response": [{"feature": "2024"}]})

    def test_explicit_size_skips_deep_object_walk(self):
        cache = ResponseCache(max_entries=2, max_bytes=1024, ttl_seconds=60)
        with (
            patch.object(cache, "_current_epochs", return_value=None),
            patch("backend.cache._deep_getsizeof", side_effect=AssertionError("must not run")),
        ):
            cache.set("serialized", b"payload", size_bytes=7)

        self.assertEqual(cache.get("serialized"), b"payload")
        self.assertEqual(cache.stats()["size_bytes"], 7)


def _decode_binary_grid_frame(frame: bytes) -> tuple[dict, bytes]:
    if frame[:8] != b"ICVGRID2":
        raise AssertionError(f"Unexpected magic: {frame[:8]!r}")
    header_len = struct.unpack("<I", frame[8:12])[0]
    if (12 + header_len) % 8 != 0:
        raise AssertionError("Header + 12-byte prefix must be 8-byte aligned")
    header = json.loads(frame[12:12 + header_len].decode("utf-8").strip())
    return header, frame[12 + header_len:]


class BinaryGridV2Tests(unittest.TestCase):
    def test_uniform_grid_packs_compact_nw_coordinates_at_arbitrary_resolution(self):
        schema = {
            "exists": True,
            "has_data": True,
            "columns": {"id": "integer", "geometry": "text", "temp": "real"},
        }
        geom_rows = [
            (10, "POLYGON ((10 52, 10.5 52, 10.5 51.5, 10 51.5, 10 52))"),
            (11, "POLYGON ((10.5 52, 11 52, 11 51.5, 10.5 51.5, 10.5 52))"),
        ]
        val_rows = [(10, 12.5), (11, None)]

        with (
            patch.object(query_grid.response_cache, "get", return_value=None),
            patch.object(query_grid.response_cache, "set"),
            patch.object(query_grid, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(query_grid, "_fetch_grid_tuples", new=AsyncMock(side_effect=[val_rows, geom_rows])),
        ):
            result = asyncio.run(
                query_grid.getDBdata_mapGridV2("climate_half_deg", "temp", "full", None, None, None, None)
            )

        self.assertIsNone(result.failure)
        header, payload = _decode_binary_grid_frame(result.payload)
        self.assertEqual(header["format"], "map-grid-v2")
        self.assertEqual(header["geometryMode"], "uniform-nw")
        self.assertEqual(header["cellSize"], [0.5, 0.5])
        self.assertEqual(header["rowCount"], 2)
        self.assertEqual(header["featureRange"], [12.5, 12.5])

        ids = np.frombuffer(payload[:8], dtype="<i4")
        coords = np.frombuffer(payload[8:24], dtype="<f4")
        vals = np.frombuffer(payload[24:32], dtype="<f4")
        self.assertEqual(ids.tolist(), [10, 11])
        self.assertEqual(coords.tolist(), [52.0, 10.0, 52.0, 10.5])
        self.assertEqual(vals[0], 12.5)
        self.assertTrue(np.isnan(vals[1]))

    def test_mixed_resolution_grid_selects_bounds_mode_losslessly(self):
        schema = {
            "exists": True,
            "has_data": True,
            "columns": {"id": "integer", "geometry": "text", "prob": "real"},
        }
        geom_rows = [
            (1, "POLYGON ((20 11, 21 11, 21 10, 20 10, 20 11))"),
            (2, "POLYGON ((21 11, 22.5 11, 22.5 9.5, 21 9.5, 21 11))"),
        ]
        with (
            patch.object(query_grid.response_cache, "get", return_value=None),
            patch.object(query_grid.response_cache, "set"),
            patch.object(query_grid, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(query_grid, "_fetch_grid_tuples", new=AsyncMock(return_value=geom_rows)),
        ):
            geom_res = asyncio.run(
                query_grid.getDBdata_mapGridV2("mixed_grid", "", "geometry", None, None, None, None)
            )

        self.assertIsNone(geom_res.failure)
        header, payload = _decode_binary_grid_frame(geom_res.payload)
        self.assertEqual(header["geometryMode"], "bounds")
        self.assertEqual(header["part"], "geometry")
        self.assertTrue(header["hasIds"])
        self.assertTrue(header["hasCoords"])
        self.assertFalse(header["hasValues"])
        coords = np.frombuffer(payload[8:], dtype="<f4")
        self.assertEqual(coords.tolist(), [11.0, 10.0, 20.0, 21.0, 11.0, 9.5, 21.0, 22.5])

    def test_non_axis_aligned_quad_falls_back_to_corners_mode(self):
        schema = {
            "exists": True,
            "has_data": True,
            "columns": {"id": "integer", "geometry": "text", "val": "real"},
        }
        geom_rows = [
            (1, "POLYGON ((0 0, 1 0.2, 0.8 1.2, -0.2 1, 0 0))"),
        ]
        with (
            patch.object(query_grid.response_cache, "get", return_value=None),
            patch.object(query_grid.response_cache, "set"),
            patch.object(query_grid, "get_relation_schema", new=AsyncMock(return_value=schema)),
            patch.object(query_grid, "_fetch_grid_tuples", new=AsyncMock(return_value=geom_rows)),
        ):
            geom_res = asyncio.run(
                query_grid.getDBdata_mapGridV2("rotated_grid", "", "geometry", None, None, None, None)
            )

        self.assertIsNone(geom_res.failure)
        header, _payload = _decode_binary_grid_frame(geom_res.payload)
        self.assertEqual(header["geometryMode"], "corners")


if __name__ == "__main__":
    unittest.main()
