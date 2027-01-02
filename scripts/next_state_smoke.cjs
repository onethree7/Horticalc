// The new interface when things overlap or fail: held doses, late answers, Solver runs, stock solutions, failed saving.
const assert = require("node:assert");
const { chromium } = require("playwright");
const { addProduct, closeSheet, dose, executablePath, openSettings, settle, start, watchErrors } = require("./next_helpers.cjs");

const CALCIUM = "Yara Tera CALCINIT";
const PRODUCTS = ["CALCINIT", "Haifa MAG", "PeKacid", "Haifa SOP"];
const TARGETS = [["N total", 150], ["P", 35], ["K", 180], ["Ca", 140], ["Mg", 40]];

const target = (page, name) => page.getByLabel(`Target for ${name} in mg/L`, { exact: true });
const row = (page, name) => page.locator(".row", { hasText: name });
const view = (page, name) => page.locator(`.nav [data-view=${name}]`).click();
const toast = (page, text) => page.locator("#toasts", { hasText: text }).waitFor();
const isPost = (path) => (request) => request.method() === "POST" && new globalThis.URL(request.url()).pathname === path;
const isPreferenceWrite = (request) => request.method() === "PUT" && request.url().endsWith("/preferences");

/** The body of the next matching request that the action causes. */
async function sent(page, matches, action) {
  const request = page.waitForRequest(matches);
  await action();
  return (await request).postDataJSON();
}

/** Holds the first answer from a path until release() is called. */
async function holdFirst(page, pattern) {
  let release;
  let markRequested;
  let held = false;
  const requested = new Promise((resolve) => { markRequested = resolve; });
  const released = new Promise((resolve) => { release = resolve; });
  const handler = async (route) => {
    if (held) { await route.continue(); return; }
    held = true;
    const response = await route.fetch();
    markRequested();
    await released;
    await route.fulfill({ response });
  };
  await page.route(pattern, handler);
  return {
    requested,
    finish: async () => {
      const received = page.waitForResponse(pattern);
      release();
      await (await received).finished();
      await settle(page);
      await page.unroute(pattern, handler);
    },
  };
}

const fail = (page, pattern, method) => page.route(pattern, (route) => (route.request().method() === method
  ? route.fulfill({ status: 500, json: { detail: "disk unavailable" } }) : route.fallback()));

async function newMix(page) {
  await view(page, "mix");
  if (await page.locator(".top .new-mix").isEnabled()) await page.locator(".top .new-mix").click();
  await settle(page);
}

async function solvedMix(page) {
  await newMix(page);
  for (const product of PRODUCTS) await addProduct(page, product);
  for (const [nutrient, value] of TARGETS) await target(page, nutrient).fill(String(value));
  const payload = await sent(page, isPost("/solve"), () => page.click("#solve"));
  await settle(page);
  return payload;
}

async function post(page, path, data) {
  const response = await page.request.post(path, { data });
  assert.ok(response.ok(), await response.text());
  return response.json();
}

async function heldDoses(page) {
  assert.strictEqual((await solvedMix(page)).record_history, true, "Solve doses records a run");
  const free = Number(await dose(page, "Haifa MAG"));

  const typed = await sent(page, isPost("/solve"), () => row(page, "CALCINIT").locator(".dose").fill("3"));
  await settle(page);
  assert.deepStrictEqual(typed.fixed_grams, { [CALCIUM]: 3 }, "A typed dose is held");
  assert.strictEqual(typed.record_history, false, "Following a change records nothing");
  assert.strictEqual(Number(await dose(page, "CALCINIT")), 3, "The Solver leaves it alone");
  assert.notStrictEqual(Number(await dose(page, "Haifa MAG")), free, "The others move");

  const raised = await sent(page, isPost("/solve"), () => row(page, "CALCINIT").getByRole("button", { name: /^Raise dose/ }).click());
  await settle(page);
  assert.ok(raised.fixed_grams[CALCIUM] > 3, "The plus button raises and holds");

  const left = await sent(page, isPost("/solve"), () => row(page, "PeKacid").locator(".row-use input").uncheck());
  await settle(page);
  assert.ok(!left.fertilizers_allowed.some((name) => name.includes("PeKacid")), "An unchecked product is left out");
  assert.strictEqual(await row(page, "PeKacid").count(), 1, "It stays in the list");

  const unlocked = await sent(page, isPost("/solve"), () => page.getByRole("button", { name: "Unlock all" }).click());
  await settle(page);
  assert.deepStrictEqual(unlocked.fixed_grams, {}, "Unlock all frees every dose");
  assert.notStrictEqual(Number(await dose(page, "CALCINIT")), 3);
}

async function lateSolve(page) {
  await solvedMix(page);
  const slow = await holdFirst(page, "**/solve");
  await target(page, "Ca").fill("80");
  await slow.requested;
  const current = page.waitForResponse((response) => isPost("/solve")(response.request()) && response.request().postDataJSON().targets.Ca === 200);
  await target(page, "Ca").fill("200");
  const { fertilizers } = await (await current).json();
  await settle(page);
  await slow.finish();
  const expected = fertilizers.find(({ name }) => name === CALCIUM).grams;
  assert.ok(Math.abs(Number(await dose(page, "CALCINIT")) - expected) < 0.01, "A late answer does not replace the newer one");

  const follow = page.getByLabel("Follow changes");
  await follow.uncheck();
  let solves = 0;
  const count = (request) => { if (isPost("/solve")(request)) solves += 1; };
  page.on("request", count);
  await target(page, "Ca").fill("120");
  await settle(page);
  assert.strictEqual(solves, 0, "Without following, an edit does not solve");
  await page.getByText("Inputs changed since the last solve.").waitFor();
  await follow.check();
  await settle(page);
  assert.ok(solves > 0, "Following again catches up");
  page.off("request", count);

  await page.route("**/solve", (route) => route.fulfill({ status: 400, json: { detail: "no solution" } }));
  const before = await dose(page, "CALCINIT");
  await page.click("#solve");
  await page.locator(".status.is-error", { hasText: "no solution" }).waitFor();
  assert.strictEqual(await dose(page, "CALCINIT"), before, "A failed solve keeps the doses");
  await page.unroute("**/solve");
}

async function solverRuns(page) {
  const entries = async () => (await (await page.request.get("/solver-history")).json()).entries;
  await solvedMix(page);
  const solved = await dose(page, "CALCINIT");
  await target(page, "K").fill("160");
  await settle(page);
  await page.click("#solve");
  await settle(page);
  const recorded = (await entries()).length;
  assert.ok(recorded >= 2, "Both runs are kept");

  const runs = async () => {
    await page.locator("[data-command=open]").click();
    await page.locator("[data-kind=runs]").click();
    await page.locator(".lib-open", { hasText: "K 180" }).first().waitFor();
  };
  await newMix(page);
  await runs();
  const older = page.locator(".lib-list li", { hasText: "K 180" }).first();
  await older.locator(".star").click();
  await page.locator(".star.is-on").waitFor();
  assert.strictEqual((await entries()).filter(({ pinned }) => pinned).length, 1, "The star protects the run");
  await page.locator(".lib-list li", { hasText: "K 180" }).first().locator(".lib-open").click();
  await row(page, "CALCINIT").waitFor();
  await settle(page);
  assert.strictEqual(await dose(page, "CALCINIT"), solved, "An opened run brings its doses back");
  assert.strictEqual(Number(await target(page, "K").inputValue()), 180);
  assert.strictEqual((await entries()).length, recorded, "Opening a run does not record one");

  await openSettings(page);
  await page.locator(".settings-clear").click();
  await page.locator("dialog[open]").last().locator(".btn-main").click();
  await toast(page, "Solver runs deleted");
  await closeSheet(page);
  const kept = await entries();
  assert.deepStrictEqual([kept.length, kept[0].pinned], [1, true], "Clearing keeps starred runs");
}

/** Two entries opened one after the other: the last click counts, however long the first answer takes. */
async function lateOpening(page) {
  const files = [];
  for (const [index, name] of ["Late A", "Late B"].entries()) {
    files.push((await post(page, "/recipes", { name, liters: (index + 1) * 11, fertilizers: [{ name: CALCIUM, grams: index + 1 }] })).filename);
  }
  const masses = await (await page.request.get("/molar-masses")).json();
  const waters = [];
  for (const [name, values] of [["Late water", { Ca: 43 }], ["Two phosphorus values", { P: 2, PO4: (3 * masses.PO4) / masses.P }]]) {
    waters.push((await post(page, "/water-profiles", { name, mg_per_l: values })).filename);
  }
  await page.reload();
  await page.locator("#add-fertilizer").waitFor();
  await settle(page);
  const volume = page.getByLabel("Batch volume");

  await page.locator("[data-command=open]").click();
  let slow = await holdFirst(page, `**/recipes/${files[0]}`);
  await page.locator(".lib-open", { hasText: "Late A" }).click();
  await slow.requested;
  await page.locator(".lib-open", { hasText: "Late B" }).click();
  await page.locator(".doc-name", { hasText: "Late B" }).waitFor();
  await slow.finish();
  assert.strictEqual(await page.locator(".doc-name").innerText(), "Late B", "The recipe chosen last stays open");
  assert.strictEqual(Number(await volume.inputValue()), 22);

  await page.locator("[data-command=open]").click();
  slow = await holdFirst(page, `**/recipes/${files[0]}`);
  await page.locator(".lib-open", { hasText: "Late A" }).click();
  await slow.requested;
  await closeSheet(page);
  await slow.finish();
  assert.strictEqual(await page.locator(".doc-name").innerText(), "Late B", "Closing the list cancels the opening");

  await page.locator(".context-btn").click();
  const choice = page.locator("dialog[open] select").first();
  slow = await holdFirst(page, `**/water-profiles/${waters[0]}`);
  await choice.selectOption(waters[0]);
  await slow.requested;
  const calculated = page.waitForResponse((response) => isPost("/calculate")(response.request()) && response.request().postDataJSON().water_mg_l.P > 0);
  await choice.selectOption(waters[1]);
  const response = await calculated;
  const values = response.request().postDataJSON().water_mg_l;
  assert.ok(Math.abs(values.P - 5) < 1e-9 && !values.PO4, "P and PO4 of a report count once");
  assert.ok(Math.abs((await response.json()).water_elements_mg_per_l.P - 5) < 1e-9);
  await slow.finish();
  assert.strictEqual(await page.getByLabel("Ca", { exact: true }).inputValue(), "", "The water chosen last stays");
  await closeSheet(page);
}

async function stockSolutions(page) {
  await newMix(page);
  await page.getByLabel("Batch volume").fill("10");
  await page.keyboard.press("Enter");
  for (const [product, grams] of [["CALCINIT", "10"], ["EPSO Top Bittersalz 16-39", "10"]]) {
    await addProduct(page, product);
    await row(page, product).locator(".dose").fill(grams);
  }
  await settle(page);
  await view(page, "stock");
  const copy = page.getByRole("button", { name: "Copy plan" });
  const batch = page.locator(".batch-line");
  const ready = () => page.waitForFunction(() => document.querySelector(".stock .btn-main")?.disabled === false);
  await ready();
  assert.strictEqual(await page.locator(".tank").count(), 2, "Calcium and sulfate get a tank each");
  assert.match(await batch.innerText(), /100 mL A \+ 100 mL B/);

  const strength = page.getByLabel("Strength, tank A");
  await strength.fill("0");
  await strength.fill("50");
  await batch.getByText("200 mL A").waitFor();
  const magnesium = (tank) => page.locator(`[data-focus$="EPSO Top Bittersalz 16-39:${tank}"]`).click();
  const risk = page.locator(".findings", { hasText: "Calcium and sulfate come from different products" });
  await magnesium("A");
  await risk.waitFor();
  await page.getByRole("button", { name: "Add tank C" }).click();
  await magnesium("C");
  await risk.waitFor({ state: "detached" });
  await page.waitForFunction(() => /mL C/.test(document.querySelector(".batch-line").textContent));
  await ready();

  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await copy.click();
  await toast(page, "Stock plan copied");
  const text = await page.evaluate(() => globalThis.navigator.clipboard.readText());
  assert.match(text, /200 mL A \+ 200 mL C/, "Tank C starts with the settings of tank A");

  await page.locator("[data-command=save]").click();
  await page.locator(".sheet input[type=text]").fill("Stock recipe");
  await page.locator(".sheet-foot .btn-main").click();
  await toast(page, "Recipe saved");
  const saved = (await (await page.request.get("/recipes")).json()).find(({ name }) => name === "Stock recipe");
  const recipe = await (await page.request.get(`/recipes/${saved.filename}`)).json();
  assert.strictEqual(recipe.stock_solution.tanks.A.factor, 50);
  assert.ok(Object.values(recipe.stock_solution.assignments).includes("C"));
  assert.ok(recipe.stock_solution.source_water, "The recipe keeps its water");

  // The same recipe, but one product has changed since its tank was chosen.
  await page.route(`**/recipes/${saved.filename}`, (route) => route.fulfill({ json: {
    ...recipe, stock_solution: { ...recipe.stock_solution, material_fingerprints: { ...recipe.stock_solution.material_fingerprints, [CALCIUM]: "0".repeat(64) } },
  } }));
  await newMix(page);
  await page.locator("[data-command=open]").click();
  await page.locator(".lib-open", { hasText: "Stock recipe" }).click();
  await row(page, "CALCINIT").waitFor();
  await view(page, "stock");
  const checked = page.getByRole("button", { name: "I checked this product" });
  await checked.waitFor();
  assert.ok(await copy.isDisabled(), "A changed product has to be checked before copying");
  assert.strictEqual(await strength.inputValue(), "50", "The tanks come back with the recipe");
  await checked.click();
  await ready();
  assert.strictEqual(await checked.count(), 0);

  const tank = page.locator(".tank").first();
  const weighed = await tank.locator("li b").first().innerText();
  await page.getByLabel("Batch volume").fill("20");
  await page.keyboard.press("Enter");
  await batch.getByText("400 mL A").waitFor();
  assert.strictEqual(await tank.locator("li b").first().innerText(), weighed, "A larger batch needs more stock, not a stronger one");

  await page.route("**/stock-solutions/plan", (route) => route.fulfill({ status: 400, json: { detail: "no plan" } }));
  await strength.fill("60");
  await page.locator(".stock .is-error", { hasText: "no plan" }).waitFor();
  assert.ok(await copy.isDisabled(), "Nothing is copied from a failed plan");
  await page.unroute("**/stock-solutions/plan");
  await page.unroute(`**/recipes/${saved.filename}`);
}

async function savedSetup(page) {
  await solvedMix(page);
  await sent(page, isPost("/solve"), () => row(page, "CALCINIT").locator(".dose").fill("2"));
  await settle(page);
  await page.locator(".context-btn").click();
  await page.locator("dialog[open] select").first().selectOption("default.yml");
  await settle(page);
  await closeSheet(page);

  const save = async (withSetup) => {
    await page.locator("[data-command=save]").click();
    await page.locator(".sheet [data-kind=target]").click();
    await page.locator(".sheet input[type=text]").fill("Setup targets");
    await page.locator(".sheet .check input").setChecked(withSetup);
    await page.locator(".sheet-foot .btn-main").click();
  };
  const stored = async () => {
    const { filename } = (await (await page.request.get("/nutrient-solutions")).json()).find(({ name }) => name === "Setup targets");
    return (await page.request.get(`/nutrient-solutions/${filename}`)).json();
  };
  await save(true);
  await toast(page, "Targets saved");
  assert.deepStrictEqual((await stored()).fixed_grams, { [CALCIUM]: 2 });

  await save(false);
  const warning = page.locator("dialog[open]").last();
  await warning.getByText("It contains a solver setup, which would be removed.").waitFor();
  await warning.getByRole("button", { name: "Cancel" }).click();
  await closeSheet(page);
  assert.ok((await stored()).fixed_grams, "A refused replacement keeps the setup");

  await newMix(page);
  await page.getByRole("button", { name: "Open targets" }).click();
  await page.locator(".lib-open", { hasText: "Setup targets" }).click();
  await page.getByRole("button", { name: "Load setup" }).waitFor();
  assert.strictEqual(await page.locator(".row").count(), 0, "Targets alone leave the products untouched");
  await page.getByRole("button", { name: "Load setup" }).click();
  await row(page, "CALCINIT").waitFor();
  assert.strictEqual(await page.locator(".row").count(), PRODUCTS.length);
  assert.ok(await page.locator(".row.is-locked", { hasText: "CALCINIT" }).isVisible(), "The held dose comes back held");
}

async function failedSaving(page) {
  await solvedMix(page);
  await fail(page, "**/recipes", "POST");
  await page.locator("[data-command=save]").click();
  await page.locator(".sheet input[type=text]").fill("Not saved");
  await page.locator(".sheet-foot .btn-main").click();
  await toast(page, "disk unavailable");
  assert.ok(await page.locator("dialog[open]").isVisible(), "The sheet stays open to try again");
  assert.notStrictEqual(await page.locator(".doc-name").innerText(), "Not saved");
  await page.unroute("**/recipes");
  await page.locator(".sheet-foot .btn-main").click();
  await toast(page, "Recipe saved");

  await fail(page, "**/preferences", "PUT");
  await page.locator("[data-command=open]").click();
  const star = page.locator(".lib-list li", { hasText: "Not saved" }).locator(".star");
  await star.click();
  await toast(page, "disk unavailable");
  assert.strictEqual(await star.getAttribute("aria-pressed"), "false", "A star that was not saved does not light up");
  await closeSheet(page);

  await openSettings(page);
  const limit = page.getByLabel("Solver runs to keep");
  const kept = await limit.inputValue();
  const refused = page.waitForResponse((response) => isPreferenceWrite(response.request()));
  await limit.fill("25");
  await limit.press("Tab");
  await refused;
  await page.waitForFunction(([element, value]) => element.value === value, [await limit.elementHandle(), kept]);
  await page.unroute("**/preferences");
  await limit.fill("25");
  const accepted = page.waitForResponse((response) => isPreferenceWrite(response.request()));
  await limit.press("Tab");
  assert.ok((await accepted).ok());
  assert.strictEqual(await limit.inputValue(), "25");
  await closeSheet(page);
}

/** Older targets and settings can name elements that the Solver leaves out. */
async function leftOutElements(page) {
  const openSolver = () => page.locator(".pane-foot > .icon-btn").click();
  for (const model of ["automatic", "nnls_tuning", "precision"]) {
    const response = await page.request.put("/preferences", { data: { solver_config: { solver_model: model, ignored_elements: ["Cu"] } } });
    assert.ok(response.ok(), await response.text());
    await page.reload();
    await page.locator("#add-fertilizer").waitFor();
    await newMix(page);
    for (const product of [...PRODUCTS, "Fetrilon Combi 1"]) await addProduct(page, product);
    for (const [nutrient, value] of [...TARGETS, ["Cu", 0.05]]) await target(page, nutrient).fill(String(value));
    const first = await sent(page, isPost("/solve"), () => page.click("#solve"));
    await settle(page);
    assert.deepStrictEqual(first.solver_config.ignored_elements, ["Cu"], `${model} keeps the element left out`);
    await page.locator(".nutrient.is-left-out .diff button").click();

    const written = page.waitForRequest(isPreferenceWrite);
    if (model === "precision") {
      const copper = ["little", "much"].map((side) => page.getByLabel(`Priority for too ${side} Cu`, { exact: true }));
      for (const side of copper) assert.strictEqual(await side.inputValue(), "0", "The settings show that Cu is only reported");
      await copper[0].selectOption("2");
      assert.deepStrictEqual((await written).postDataJSON().solver_config.target_priorities.Cu, { under: 2, over: 0 });
    } else {
      await page.locator("dialog[open] .check", { hasText: "Cu" }).locator("input").click();
    }
    assert.deepStrictEqual((await written).postDataJSON().solver_config.ignored_elements, [], `${model} aims for Cu again`);
    await settle(page);
    await closeSheet(page);
    assert.strictEqual(await page.locator(".nutrient.is-left-out").count(), 0);
    await openSolver();
    assert.strictEqual(await page.locator("dialog[open] .check", { hasText: "Cu" }).count(), 0);
    await page.getByRole("button", { name: "Reset to defaults" }).click();
    await closeSheet(page);
  }
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    const context = await browser.newContext({ baseURL: start.origin, viewport: { width: 1280, height: 860 }, locale: "en-US" });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    // The browser itself reports every refused request. Those are caused on purpose here.
    const errors = watchErrors(page, (message) => message.text().startsWith("Failed to load resource"));
    await page.goto(start.href);
    await page.getByRole("button", { name: "Start mixing" }).click();
    for (const step of [heldDoses, lateSolve, solverRuns, lateOpening, stockSolutions, savedSetup, failedSaving, leftOutElements]) {
      await step(page);
      console.log(`${step.name} ok`);
    }
    assert.deepStrictEqual(errors, [], "The browser reports no errors");
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exit(1); });
