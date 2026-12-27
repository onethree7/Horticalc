import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { LANGUAGES, SUBSTANCES, byName, isFormula, matchesProduct, substanceName } from "../../frontend/next/substances.js";

const catalog = readFileSync(new URL("../../data/fertilizers.csv", import.meta.url), "utf8").split("\n").slice(1)
  .map((line) => (line.startsWith('"') ? line.slice(1, line.indexOf('"', 1)) : line.split(",")[0]).trim()).filter(Boolean);
const find = (query) => catalog.map((name) => ({ name })).filter(({ name }) => matchesProduct(name, query)).sort(byName(query)).map(({ name }) => name);

test("every substance has a name in every language and only products of the catalog", () => {
  const listed = SUBSTANCES.flatMap(({ products }) => products);
  assert.equal(new Set(listed).size, listed.length, "A product belongs to one substance");
  assert.deepEqual(listed.filter((name) => !catalog.includes(name)), []);
  for (const substance of SUBSTANCES) for (const language of LANGUAGES) assert.ok(substance[language], `${substance.products[0]} ${language}`);
});

test("every formula of the catalog has a common name", () => {
  const formulas = catalog.filter(isFormula);
  assert.ok(formulas.length > 30);
  assert.deepEqual(formulas.filter((name) => !substanceName(name, "en")), []);
});

test("a substance is found in any language, with its brands", () => {
  for (const query of ["Magnesiumsulfat", "epsom salt", "bitterzout", "sulfato de magnesio", "硫酸镁"]) assert.ok(find(query).includes("MgSO₄·7H₂O"), query);
  for (const query of ["calciumnitrat", "calcium nitrate", "nitrato de calcio"]) {
    for (const name of ["Ca(NO₃)₂·4H₂O", "5Ca(NO₃)₂·NH₄NO₃·10H₂O", "Yara Tera CALCINIT"]) assert.ok(find(query).includes(name), `${query}: ${name}`);
  }
  for (const query of ["Borsäure", "borsaure", "boric acid", "acido borico"]) assert.deepEqual(find(query), ["H₃BO₃"], query);
});

test("an acid is found without the salts named after it", () => {
  assert.ok(find("säure").every((name) => /säure|H₃BO₃/.test(name)), find("säure").join());
  assert.ok(find("acid").includes("Salpetersäure 65%"));
});

test("products that only look alike are not listed as the substance", () => {
  assert.ok(!find("calciumnitrat").includes("Athena Pro Core 14-0-0"));
});

test("the exact name comes first, then products with the words in their own name", () => {
  assert.equal(find("ZnSO4*H2O")[0], "ZnSO₄·H₂O", "not the heptahydrate, which contains the same letters");
  assert.equal(find("calciumnitrat")[0], "Haifa Cal GG Calciumnitrat 15,5% N, 26,5% CaO");
});

test("the common name is left out when the product name already says it", () => {
  assert.equal(substanceName("H₃BO₃", "de"), "Borsäure");
  assert.equal(substanceName("Salpetersäure 65%", "de"), "");
  assert.equal(substanceName("Salpetersäure 65%", "en"), "Nitric acid");
  assert.equal(substanceName("Athena Bloom A", "de"), "");
});
