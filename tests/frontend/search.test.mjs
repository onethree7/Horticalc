import assert from "node:assert/strict";
import test from "node:test";

import { matchesAll } from "../../frontend/next/search.js";

test("formulas are found with plain digits", () => {
  assert.ok(matchesAll("KNO₃", "KNO3"));
  assert.ok(matchesAll("KNO₃", "kno₃"));
  assert.ok(matchesAll("Ca(NO₃)₂·4H₂O", "ca(no3)2"));
  assert.ok(!matchesAll("KNO₃", "KNO2"));
});

test("hydrates are found with a star, a space or the original dot", () => {
  for (const query of ["MgSO4*7H2O", "MgSO4 7H2O", "MgSO₄·7H₂O"]) assert.ok(matchesAll("MgSO₄·7H₂O", query), query);
});

test("every word has to match, in any order", () => {
  assert.ok(matchesAll("Yara Tera CALCINIT", "calcinit yara"));
  assert.ok(!matchesAll("Yara Tera CALCINIT", "yara krista"));
  assert.ok(matchesAll("Yara Tera CALCINIT", "  "));
});
