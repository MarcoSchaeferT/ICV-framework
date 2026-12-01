import test from "node:test";
import assert from "node:assert/strict";

import { resolvePlausibleScriptUrl } from "../../src/lib/app-config.ts";
import { apiRoutes } from "../../src/app/api_routes.ts";

test("resolvePlausibleScriptUrl permits HTTPS, HTTP, and root-relative paths and rejects unsafe schemes", () => {
  assert.equal(resolvePlausibleScriptUrl(undefined), null);
  assert.equal(resolvePlausibleScriptUrl("   "), null);
  assert.equal(
    resolvePlausibleScriptUrl("https://analytics.example.org/js/script.js"),
    "https://analytics.example.org/js/script.js",
  );
  assert.equal(
    resolvePlausibleScriptUrl("http://89.168.106.64:8081/js/script.js"),
    "http://89.168.106.64:8081/js/script.js",
  );
  assert.equal(
    resolvePlausibleScriptUrl("/js/plausible.js"),
    "/js/plausible.js",
  );
  assert.equal(
    resolvePlausibleScriptUrl("//analytics.example.org/js/script.js"),
    null,
  );
  assert.equal(
    resolvePlausibleScriptUrl("javascript:alert(1)"),
    null,
  );
});

test("apiRoutes PDB helpers encode identifiers cleanly", () => {
  assert.equal(
    apiRoutes.pdbStructure("1crn.pdb"),
    "/api/pdb/1crn.pdb",
  );
  assert.equal(
    apiRoutes.pdbScoreMatrix("peptide 01"),
    "/api/pdb/peptide%2001/score-matrix",
  );
});
