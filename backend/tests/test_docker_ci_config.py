from pathlib import Path
import re
import unittest

import yaml


ROOT = Path(__file__).resolve().parents[2]


class DockerAndCiConfigTests(unittest.TestCase):
    def test_compose_and_workflows_are_valid_yaml(self):
        for rel_path in (
            "compose.yaml",
            ".github/workflows/ci.yml",
            ".github/workflows/cleanupOldPackages.yml",
        ):
            with self.subTest(file=rel_path):
                data = yaml.safe_load((ROOT / rel_path).read_text(encoding="utf-8"))
                self.assertIsInstance(data, dict)

    def test_compose_has_grace_periods_and_internal_isolation(self):
        compose = yaml.safe_load((ROOT / "compose.yaml").read_text(encoding="utf-8"))
        services = compose["services"]

        self.assertIn("icv-database", services[ "icv-backend"]["depends_on"])
        self.assertIn( "icv-redis", services[ "icv-backend"]["depends_on"])
        self.assertIn( "icv-backend", services[ "icv-frontend"]["depends_on"])
        self.assertIn("stop_grace_period", services["icv-database"])
        self.assertIn("stop_grace_period", services[ "icv-backend"])
        self.assertIn("stop_grace_period", services[ "icv-frontend"])
        self.assertTrue(compose["networks"][ "icv-internal"]["internal"])
        self.assertEqual(services[ "icv-redis"]["networks"], [ "icv-internal"])
        self.assertNotIn( "icv-internal", services[ "icv-frontend"]["networks"])
        self.assertNotIn("default", services[ "icv-frontend"]["networks"])

    def test_env_example_documents_all_compose_variables(self):
        compose_text = (ROOT / "compose.yaml").read_text(encoding="utf-8")
        env_example_text = (ROOT / ".env.example").read_text(encoding="utf-8")

        referenced = set(re.findall(r"\$\{([A-Za-z_][A-Za-z0-9_]*)", compose_text))
        referenced.discard("isAnalytics")  # legacy lowercase fallback only
        defined = set(
            re.findall(
                r"^#?\s*([A-Za-z_][A-Za-z0-9_]*)=",
                env_example_text,
                flags=re.MULTILINE,
            )
        )
        missing = sorted(referenced - defined)
        self.assertEqual(missing, [], f"Missing in .env.example: {missing}")

    def test_dockerfiles_and_requirements_follow_hardening_rules(self):
        fe = (ROOT / "Dockerfile.frontend").read_text(encoding="utf-8")
        self.assertNotIn("--platform=$BUILDPLATFORM", fe)
        self.assertIn("HEALTHCHECK", fe)
        self.assertIn("127.0.0.1:3000/api/appConfig", fe)

        be = (ROOT / "backend" / "Dockerfile.backend").read_text(encoding="utf-8")
        self.assertIn("127.0.0.1:5222/health", be)
        self.assertNotIn("http://localhost:5222/health", be)

        prod_reqs = (ROOT / "backend" / "requirements.txt").read_text(encoding="utf-8")
        dev_reqs = (ROOT / "backend" / "requirements-dev.txt").read_text(encoding="utf-8")
        self.assertNotIn("debugpy", prod_reqs)
        self.assertIn("debugpy", dev_reqs)


if __name__ == "__main__":
    unittest.main()
