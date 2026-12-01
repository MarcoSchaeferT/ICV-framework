import unittest
from unittest.mock import MagicMock, patch

from backend.routes.processData import aggregateRKIdata as rki_module


class AggregateRkiTests(unittest.TestCase):
    def test_missing_source_table_raises_value_error(self):
        conn_ctx = MagicMock()
        cur = conn_ctx.__enter__.return_value.cursor.return_value.__enter__.return_value
        cur.fetchone.return_value = (False,)

        with patch.object(rki_module, "get_db_connection", return_value=conn_ctx):
            with self.assertRaisesRegex(ValueError, "does not exist"):
                rki_module.aggregate_rki_data(source_table="missing_rki")

    def test_cache_hit_uses_offset_probe_and_pg_class_estimate_without_count_star(self):
        conn_ctx = MagicMock()
        conn = conn_ctx.__enter__.return_value
        cur = conn.cursor.return_value.__enter__.return_value
        cur.fetchone.side_effect = [
            (True,),  # source table exists
            ("2026-05-01",),  # MAX(meldedatum::date)
            (1,),  # target date exists in target_table
            (1,),  # OFFSET 999 LIMIT 1
            (12800,),  # pg_class.reltuples estimate
        ]
        cur.fetchall.return_value = [
            ("idlandkreis", "integer"),
            ("meldedatum", "date"),
            ("anzahlfall", "integer"),
            ("anzahltodesfall", "integer"),
            ("anzahlgenesen", "integer"),
            ("neuerfall", "integer"),
            ("neuertodesfall", "integer"),
            ("neugenesen", "integer"),
        ]

        with (
            patch.object(rki_module, "get_db_connection", return_value=conn_ctx),
            patch(
                "backend.routes.columnMetadata.route_columnMetadata.populate_column_metadata"
            ),
        ):
            result = rki_module.aggregate_rki_data(
                source_table="rki_src",
                target_table="rki_agg",
                targetDate="2026-05-01",
            )

        self.assertEqual(result["insertedRows"], 12800)
        self.assertIn("already present", result["message"])
        executed_sql = "\n".join(str(call.args[0]) for call in cur.execute.call_args_list)
        self.assertNotIn("COUNT(*)", executed_sql)
        self.assertIn("OFFSET 999 LIMIT 1", executed_sql)

    def test_rebuild_uses_integer_coalesce_for_int_cols_and_cur_rowcount(self):
        conn_ctx = MagicMock()
        conn = conn_ctx.__enter__.return_value
        cur = conn.cursor.return_value.__enter__.return_value
        cur.fetchone.side_effect = [
            (True,),  # source table exists
            ("2026-05-01",),  # MAX(meldedatum::date)
            None,  # target date not present
        ]
        cur.fetchall.return_value = [
            ("idlandkreis", "integer"),
            ("meldedatum", "date"),
            ("anzahlfall", "integer"),
            ("anzahltodesfall", "integer"),
            ("anzahlgenesen", "integer"),
            ("neuerfall", "integer"),
            ("neuertodesfall", "integer"),
            ("neugenesen", "text"),
        ]
        cur.rowcount = 1600

        with (
            patch.object(rki_module, "get_db_connection", return_value=conn_ctx),
            patch.object(rki_module.response_cache, "invalidate", return_value=2) as inv,
            patch(
                "backend.routes.columnMetadata.route_columnMetadata.populate_column_metadata"
            ),
        ):
            result = rki_module.aggregate_rki_data(
                source_table="rki_src",
                target_table="rki_agg",
                targetDate="2026-05-01",
            )

        self.assertEqual(result["insertedRows"], 1600)
        inv.assert_called_once_with("rki_agg")
        executed_sql = "\n".join(
            call.args[0].as_string(None)
            if hasattr(call.args[0], "as_string")
            else str(call.args[0])
            for call in cur.execute.call_args_list
        )
        self.assertNotIn("COUNT(*)", executed_sql)
        self.assertIn('COALESCE("anzahlfall", 0)', executed_sql)
        self.assertIn('NULLIF("neugenesen"::text, \'\')::integer', executed_sql)


if __name__ == "__main__":
    unittest.main()
