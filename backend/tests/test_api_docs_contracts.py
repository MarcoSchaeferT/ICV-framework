from pathlib import Path
import unittest

import yaml


API_DOCS_DIR = Path(__file__).resolve().parent.parent / "API_docs"
ROUTE_PDB_FILE = Path(__file__).resolve().parent.parent / "routes" / "pdb" / "route_pdb.py"


class ApiDocsContractTests(unittest.TestCase):
    def test_all_api_docs_yaml_files_parse_cleanly(self):
        yaml_files = sorted(API_DOCS_DIR.glob("*.yml"))
        self.assertGreater(len(yaml_files), 20)
        for path in yaml_files:
            with self.subTest(file=path.name):
                parsed = yaml.safe_load(path.read_text(encoding="utf-8"))
                self.assertIsInstance(parsed, dict)
                self.assertIn("responses", parsed)

    def test_pdb_score_matrix_specs_exist_and_are_wired(self):
        route_source = ROUTE_PDB_FILE.read_text(encoding="utf-8")
        for spec_name in ("upload_pdb_score_matrices.yml", "get_pdb_score_matrix.yml"):
            self.assertTrue((API_DOCS_DIR / spec_name).is_file())
            self.assertIn(spec_name, route_source)

        list_spec = yaml.safe_load((API_DOCS_DIR / "list_pdb_structures.yml").read_text(encoding="utf-8"))
        item_props = list_spec["responses"][200]["content"]["application/json"]["schema"]["items"]["properties"]
        self.assertIn("has_score_matrix", item_props)
        self.assertIn(503, list_spec["responses"])

        get_spec = yaml.safe_load((API_DOCS_DIR / "get_pdb_structure.yml").read_text(encoding="utf-8"))
        self.assertIn(400, get_spec["responses"])
        self.assertIn(503, get_spec["responses"])

    def test_fixed_specs_use_lowercase_error_key(self):
        for spec_name in (
            "get_datasets_metadata.yml",
            "get_uncertainty_svg.yml",
            "get_upload_status.yml",
            "set_entry_to_table.yml",
        ):
            spec = yaml.safe_load((API_DOCS_DIR / spec_name).read_text(encoding="utf-8"))
            for status_code, resp in spec["responses"].items():
                if int(status_code) < 400:
                    continue
                props = (
                    resp.get("content", {})
                    .get("application/json", {})
                    .get("schema", {})
                    .get("properties", {})
                )
                self.assertNotIn("ERROR", props, f"{spec_name} HTTP {status_code} still uses ERROR")
                self.assertIn("error", props, f"{spec_name} HTTP {status_code} missing lowercase error")


if __name__ == "__main__":
    unittest.main()
