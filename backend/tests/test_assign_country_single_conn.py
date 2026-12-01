import unittest
from unittest.mock import MagicMock, patch

from shapely.geometry import box
from shapely.strtree import STRtree

from backend.routes.processData import assignGeoPosToCountry as country_module


class AssignCountrySingleConnectionTests(unittest.TestCase):
    def test_keyset_pagination_uses_single_pooled_connection_across_batches(self):
        country = box(0, 0, 20, 20)
        country_index = (
            STRtree([country]),
            [country],
            ["AAA"],
            ["Country A"],
            {id(country): 0},
        )

        conn_ctx = MagicMock()
        conn = conn_ctx.__enter__.return_value
        cur = conn.cursor.return_value.__enter__.return_value
        cur.fetchone.return_value = (3,)
        cur.fetchall.side_effect = [
            [(1, "POINT (2 2)"), (2, "POINT (3 3)")],
            [(5, "POINT (4 4)")],
            [],
        ]
        cur.rowcount = 1

        progress_updates: list[tuple[int, int]] = []
        with (
            patch.object(country_module, "_load_country_index", return_value=country_index),
            patch.object(country_module, "get_db_connection", return_value=conn_ctx) as get_conn,
            patch.object(country_module, "_BATCH_SIZE", 2),
        ):
            updated = country_module.assign_geo_pos_to_country(
                "uploaded_grid",
                skip_existing=True,
                progress_callback=lambda done, total: progress_updates.append((done, total)),
                update_metadata=False,
            )

        self.assertEqual(get_conn.call_count, 1)
        self.assertEqual(updated, 2)
        self.assertEqual(progress_updates, [(2, 3), (3, 3)])
        executed = [
            call.args[0].as_string(None)
            if hasattr(call.args[0], "as_string")
            else str(call.args[0])
            for call in cur.execute.call_args_list
        ]
        keyset_queries = [q for q in executed if "SELECT id, geometry FROM" in q]
        self.assertEqual(len(keyset_queries), 3)
        self.assertIn("ORDER BY id LIMIT", keyset_queries[0])
        self.assertIn("id >", keyset_queries[1])
        self.assertGreaterEqual(conn.commit.call_count, 5)


if __name__ == "__main__":
    unittest.main()
