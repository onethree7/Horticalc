import assert from "node:assert/strict";
import test from "node:test";

import { nutrientSolutionHasSetup } from "../../frontend/app/solver_payload.js";

test("profiles containing only solver_config still report saved setup", () => {
  assert.equal(nutrientSolutionHasSetup({
    name: "Legacy",
    targets_mg_per_l: { K: 100 },
    solver_config: { solver_model: "automatic" },
  }), true);
  assert.equal(nutrientSolutionHasSetup({ targets_mg_per_l: { K: 100 } }), false);
});
