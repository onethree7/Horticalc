import assert from "node:assert/strict";
import test from "node:test";

import { resolveWaterHelpers } from "../../frontend/app/water_helpers.js";

const masses = { HCO3: 61.016, CO3: 60.008, CaCO3: 100.086, SO4: 96.06, S: 32.06 };
const resolve = (values) => resolveWaterHelpers(values, (key) => masses[key] ?? null);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.1, `${actual} != ${expected}`);

test("carbonate is added to bicarbonate", () => {
  const result = resolve({ HCO3: 120, CO3: 5 });
  near(result.HCO3, 130.2);
  assert.equal(result.CO3, 0);
});

test("total alkalinity replaces bicarbonate and carbonate", () => {
  for (const total of [{ KH: 15.3 }, { CaCO3: 15.3 * 17.848 }]) {
    const result = resolve({ HCO3: 334, CO3: 5, ...total });
    near(result.HCO3, 333);
    assert.deepEqual([result.CO3, result.CaCO3 ?? 0, result.KH ?? 0], [0, 0, 0]);
  }
});

test("sulfur replaces the equivalent sulfate instead of doubling it", () => {
  near(resolve({ SO4: 70, S: 70 * masses.S / masses.SO4 }).SO4, 70);
});

test("resolving twice changes nothing and leaves the input untouched", () => {
  const values = { HCO3: 100, CO3: 5, S: 10, Ca: 80 };
  const once = resolve(values);
  assert.deepEqual(resolve(once), once);
  assert.deepEqual(values, { HCO3: 100, CO3: 5, S: 10, Ca: 80 });
});
