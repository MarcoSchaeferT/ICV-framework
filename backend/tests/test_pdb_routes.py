import importlib
import io
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from flask import Flask
from psycopg import OperationalError

from backend.routes.pdb import pdb_parser
from backend.routes.pdb.pdb_parser import (
    iter_pdb_entries,
    iter_score_matrix_entries,
    parse_pdb_content,
    validate_score_matrix_csv,
)

route_pdb_module = importlib.import_module("backend.routes.pdb.route_pdb")


SAMPLE_PDB = """\
HEADER    TEST PROTEIN                            01-JAN-26   1TST
TITLE     SAMPLE TEST PEPTIDE
ATOM      1  N   ALA A   1      11.104  13.207  10.000  1.00 10.00           N
ATOM      2  CA  ALA A   1      12.560  13.207  10.000  1.00 10.00           C
ATOM      3  N   GLY A   2      13.104  14.207  10.000  1.00 10.00           N
ENDMDL
MODEL        2
ATOM      4  N   ALA A   1      11.104  13.207  10.000  1.00 10.00           N
ENDMDL
"""


class PdbParserAndZipBoundsTests(unittest.TestCase):
    def test_parse_pdb_content_first_model_and_explicit_file_size(self):
        meta = parse_pdb_content("1tst.pdb", SAMPLE_PDB, file_size=999)

        self.assertEqual(meta.filename, "1tst.pdb")
        self.assertEqual(meta.structure_name, "1tst")
        self.assertEqual(meta.sequence, "AG")
        self.assertEqual(meta.residue_count, 2)
        self.assertEqual(meta.atom_count, 3)
        self.assertEqual(meta.file_size, 999)

    def test_parse_pdb_content_rejects_missing_atoms(self):
        with self.assertRaises(ValueError):
            parse_pdb_content("empty.pdb", "HEADER    EMPTY\n")

    def test_validate_score_matrix_csv_handles_semicolons_and_rejects_non_numeric(self):
        valid = b"\xef\xbb\xbfresidue;score\n1;0.75\n"
        self.assertEqual(validate_score_matrix_csv("1tst.csv", valid), valid)

        with self.assertRaises(ValueError):
            validate_score_matrix_csv("bad.csv", b"residue,score\nres_a,abc\n")

    def test_iter_pdb_entries_streams_flat_zip_and_enforces_subfolder_check(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            zip_path = Path(tmpdir) / "bundle.zip"
            with zipfile.ZipFile(zip_path, "w") as zf:
                zf.writestr("1tst.pdb", SAMPLE_PDB)
                zf.writestr("__MACOSX/._1tst.pdb", b"junk")

            entries = list(iter_pdb_entries([zip_path]))
            self.assertEqual(len(entries), 1)
            self.assertEqual(entries[0][0], "1tst.pdb")
            self.assertEqual(entries[0][2], len(SAMPLE_PDB.encode("utf-8")))

            nested_zip = Path(tmpdir) / "nested.zip"
            with zipfile.ZipFile(nested_zip, "w") as zf:
                zf.writestr("sub/1tst.pdb", SAMPLE_PDB)

            with self.assertRaisesRegex(ValueError, "subfolder"):
                list(iter_pdb_entries([nested_zip]))

    def test_iter_score_matrix_entries_skips_unmatched_before_decompression(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            zip_path = Path(tmpdir) / "matrices.zip"
            with zipfile.ZipFile(zip_path, "w") as zf:
                zf.writestr("keep.csv", b"res,val\n1,0.5\n")
                zf.writestr("skip.csv", b"res,val\n1,0.9\n")

            with patch.object(
                pdb_parser,
                "_read_zip_member_bounded",
                wraps=pdb_parser._read_zip_member_bounded,
            ) as read_member:
                entries = list(
                    iter_score_matrix_entries([zip_path], allowed_names={"keep.csv"})
                )

            self.assertEqual(entries, [("keep.csv", b"res,val\n1,0.5\n")])
            self.assertEqual(read_member.call_count, 1)

    def test_zip_bomb_limits_reject_oversized_member_total_and_count(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            zip_path = Path(tmpdir) / "big.zip"
            with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.writestr("a.pdb", SAMPLE_PDB)
                zf.writestr("b.pdb", SAMPLE_PDB)

            with patch.object(pdb_parser, "MAX_ZIP_ENTRIES", 1):
                with self.assertRaisesRegex(ValueError, "maximum allowed entry count"):
                    list(iter_pdb_entries([zip_path]))

            with patch.object(pdb_parser, "MAX_ZIP_MEMBER_BYTES", 32):
                with self.assertRaisesRegex(ValueError, "per-file limit"):
                    list(iter_pdb_entries([zip_path]))

            with patch.object(
                pdb_parser, "MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES", len(SAMPLE_PDB) + 10
            ):
                with self.assertRaisesRegex(ValueError, "total uncompressed size limit"):
                    list(iter_pdb_entries([zip_path]))


class PdbRouteHttpTests(unittest.TestCase):
    def setUp(self):
        self.app = Flask(__name__)
        self.app.register_blueprint(route_pdb_module.route_pdb, url_prefix="/api/pdb")
        self.client = self.app.test_client()

    def test_list_pdb_structures_returns_metadata_or_503(self):
        payload = [{"id": 1, "filename": "1tst.pdb", "has_score_matrix": True}]
        with patch.object(route_pdb_module, "list_pdb_metadata", return_value=payload):
            res = self.client.get("/api/pdb")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.get_json(), payload)

        with patch.object(
            route_pdb_module,
            "list_pdb_metadata",
            side_effect=OperationalError("db down"),
        ):
            res = self.client.get("/api/pdb")
        self.assertEqual(res.status_code, 503)

    def test_get_pdb_structure_returns_text_400_404(self):
        res_blank = self.client.get("/api/pdb/%20%20")
        self.assertEqual(res_blank.status_code, 400)

        with patch.object(route_pdb_module, "fetch_pdb_column", return_value=None):
            res_missing = self.client.get("/api/pdb/missing")
        self.assertEqual(res_missing.status_code, 404)

        with patch.object(
            route_pdb_module,
            "fetch_pdb_column",
            return_value=("1tst.pdb", SAMPLE_PDB),
        ):
            res_ok = self.client.get("/api/pdb/1tst")
        self.assertEqual(res_ok.status_code, 200)
        self.assertIn("chemical/x-pdb", res_ok.content_type)
        self.assertEqual(res_ok.get_data(as_text=True), SAMPLE_PDB)

    def test_get_pdb_score_matrix_returns_payload_or_404(self):
        with patch.object(
            route_pdb_module,
            "fetch_pdb_column",
            return_value=("1tst.pdb", b"\xef\xbb\xbfres,score\n1,0.5\n"),
        ):
            res_ok = self.client.get("/api/pdb/1tst/score-matrix")
        self.assertEqual(res_ok.status_code, 200)
        self.assertEqual(
            res_ok.get_json(),
            {
                "filename": "1tst.pdb",
                "has_score_matrix": True,
                "score_matrix": "res,score\n1,0.5\n",
            },
        )

        with patch.object(route_pdb_module, "fetch_pdb_column", return_value=None):
            res_missing = self.client.get("/api/pdb/unknown/score-matrix")
        self.assertEqual(res_missing.status_code, 404)


if __name__ == "__main__":
    unittest.main()
