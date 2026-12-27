// The new interface in a real browser: mixing, solving, saving, languages, appearance and the catalog table.
const assert = require("node:assert");
const fs = require("node:fs");
const { chromium } = require("playwright");

const baseUrl = process.env.HORTICALC_TEST_URL || "http://127.0.0.1:8000/";
const start = new globalThis.URL(baseUrl);
start.pathname = "/next/";
const candidates = process.platform === "win32"
  ? ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"]
  : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
const executablePath = process.env.HORTICALC_BROWSER_PATH || candidates.find((candidate) => fs.existsSync(candidate));
const LANGUAGES = { de: "Dosen berechnen", nl: "Doses berekenen", es: "Calcular dosis", zh: "求解用量", en: "Solve doses" };
const WINDOWS = [[1280, 860], [1000, 760], [640, 640]];
/** Upright, and sideways below the address bar. Fingers get larger controls, so phones need their own page. */
const PHONES = [[390, 800], [360, 700], [724, 292], [804, 324], [900, 400]];

const settle = (page) => page.waitForTimeout(350).then(() => page.waitForFunction(() => !document.querySelector(".readout.is-busy"), null, { timeout: 15_000 }));
const closeSheet = async (page) => { await page.locator(".sheet-head .icon-btn").last().click(); await page.locator("dialog[open]").waitFor({ state: "detached" }); };
const openSettings = (page) => page.locator(".top > .icon-btn").last().click();
const dose = (page, name) => page.locator(".row", { hasText: name }).locator(".dose").inputValue();
const overflow = (page) => page.evaluate(() => [...document.querySelectorAll("#app, .top, .nav button, .readout, .metrics, .pane, .pane-head, .pane-tools, .pane-foot, .nutrient, .symbol, .btn, .row, .sheet-body, .sheet-foot, .shelf-value, .water-field, .segments, .tank, .setting, .catalog-detail")]
  .filter((element) => element.offsetParent && element.scrollWidth > element.clientWidth + 1)
  .map((element) => `${element.className || element.id} ${element.scrollWidth}>${element.clientWidth} ${element.innerText.slice(0, 50).replaceAll("\n", " ")}`));

async function addProduct(page, text) {
  await page.fill("#add-fertilizer", text);
  await page.keyboard.press("Enter");
  await page.locator(".row", { hasText: text }).first().waitFor();
}

async function welcome(page) {
  const dialog = page.getByRole("dialog", { name: "Welcome to Horticalc" });
  await dialog.waitFor();
  const guide = dialog.getByRole("link", { name: "Open the guide" });
  assert.strictEqual(await guide.getAttribute("href"), "https://docs.horticalc.com/");
  assert.ok(await guide.evaluate((link) => link === document.activeElement), "Enter opens the guide");
  assert.deepStrictEqual(await overflow(page), []);
  await dialog.getByRole("button", { name: "Start mixing" }).click();
  await dialog.waitFor({ state: "detached" });
  assert.ok(await page.locator(".top .guide-link").isVisible(), "The guide stays one click away");
}

async function mixAndSave(page) {
  assert.ok(await page.locator(".top .new-mix").isDisabled(), "An empty mix cannot be started again");
  for (const product of ["CALCINIT", "Haifa MAG", "PeKacid", "Haifa SOP", "Fetrilon Combi 1"]) await addProduct(page, product);
  for (const [nutrient, value] of [["N total", 150], ["P", 35], ["K", 180], ["Ca", 140], ["Mg", 40]]) {
    await page.getByLabel(`Target for ${nutrient} in mg/L`, { exact: true }).fill(String(value));
  }
  await page.click("#solve");
  await settle(page);
  assert.ok(Number(await page.locator(".metric-ec strong").innerText()) > 0.5, "The solved mix has an EC");
  const solved = await dose(page, "CALCINIT");
  assert.ok(Number(solved) > 0, "CALCINIT gets a dose");

  await page.locator("[data-command=save]").click();
  await page.locator(".sheet input[type=text]").fill("Smoke recipe");
  await page.locator(".sheet-foot .btn-main").click();
  await page.locator("#toasts", { hasText: "Recipe saved" }).waitFor();

  await page.locator(".top .new-mix").click();
  assert.strictEqual(await page.locator(".row").count(), 0, "New starts without products");
  await page.locator("#toasts .text-btn").click();
  await settle(page);
  assert.strictEqual(await dose(page, "CALCINIT"), solved, "Undo brings the mix back");

  await page.locator(".top .new-mix").click();
  await page.locator("[data-command=open]").click();
  await page.locator(".lib-open", { hasText: "Smoke recipe" }).click();
  await page.locator(".row", { hasText: "CALCINIT" }).waitFor();
  await settle(page);
  assert.strictEqual(await dose(page, "CALCINIT"), solved, "The saved recipe opens with the same dose");
}

async function water(page) {
  await page.locator(".context-btn").click();
  await page.getByLabel("Ca", { exact: true }).fill("80");
  await settle(page);
  const row = page.locator(".water-values div", { hasText: "Ca" }).first();
  assert.strictEqual(await row.locator("dd").innerText(), "80.0", "The water sheet shows what reaches the batch");
  await page.getByLabel("RO share in percent").fill("50");
  await settle(page);
  assert.strictEqual(await row.locator("dd").innerText(), "40.0", "RO halves it");
  await closeSheet(page);
}

async function catalogTable(page) {
  await page.locator(".nav [data-view=catalog]").click();
  await page.locator("[data-mode=table]").click();
  await page.fill(".catalog-search", "CALCINIT");
  const line = page.locator(".grid tbody tr").first();
  const name = await line.locator("[data-key=name]").inputValue();
  assert.ok(await page.locator(".catalog-table .btn-main").isDisabled(), "Nothing to save yet");
  await line.locator("[data-key=Fe]").fill("0,25");
  await page.locator(".catalog-table .btn", { hasText: "Add row" }).click();
  await page.locator(".grid tbody tr").first().locator("[data-key=name]").evaluate((input) => {
    const clipboardData = new globalThis.DataTransfer();
    clipboardData.setData("text/plain", "Smoke product\tyes\t1,2\n");
    input.dispatchEvent(new globalThis.ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });
  await page.getByText("2 products changed").waitFor();
  await page.locator(".catalog-table .btn-main").click();
  await page.locator("#toasts", { hasText: "Catalog saved" }).waitFor();
  const saved = await page.evaluate(() => globalThis.fetch("/fertilizers").then((response) => response.json()));
  assert.strictEqual(saved.find((entry) => entry.name === name).comp.Fe, 0.0025, "A decimal comma is understood");
  const added = saved.find((entry) => entry.name === "Smoke product");
  assert.deepStrictEqual([added.liquid, added.weight_factor], [true, 1.2], "Pasted cells fill the row");

  await page.fill(".catalog-search", "Smoke product");
  const pasted = page.locator(".grid tbody tr").first();
  await pasted.locator("[data-key=K2O]").fill("140");
  await page.locator(".catalog-table .btn-main").click();
  await page.locator("#toasts", { hasText: "check K2O" }).waitFor();
  await pasted.locator("[data-key=K2O]").fill("");
  await pasted.locator(".cell-remove button").click();
  await page.locator(".catalog-table .btn-main").click();
  await page.locator("#toasts", { hasText: "Catalog saved" }).waitFor();
  assert.strictEqual(await page.locator(".grid tbody tr").count(), 0, "The deleted product is gone");
  await page.fill(".catalog-search", "");
  await page.locator("[data-mode=list]").click();
}

/** Every sheet that opens from the Mix view. */
async function sheets(page, note) {
  for (const [name, button] of [["shelf", ".picker .btn"], ["water", ".context-btn"], ["solver", ".pane-foot > .icon-btn"], ["open", "[data-command=open]"], ["save", "[data-command=save]"]]) {
    await page.locator(button).click();
    if (name === "solver") await page.locator(".radio input").nth(1).check();
    await page.waitForTimeout(150);
    (await overflow(page)).forEach((text) => note(`${name}: ${text}`));
    await closeSheet(page);
  }
}

async function everyView(page, locale, sizes) {
  const problems = [];
  for (const [width, height] of sizes) {
    const note = (text) => problems.push(`${locale} ${width} ${text}`);
    await page.setViewportSize({ width, height });
    await page.locator(".nav [data-view=mix]").click();
    for (const button of await page.locator(".top > .btn, .top > .icon-btn").all()) {
      const box = await button.boundingBox();
      if (!box || box.x < 0 || box.x + box.width > width) note(`${await button.getAttribute("aria-label") || await button.innerText()} is out of reach`);
    }
    await sheets(page, note);
    for (const view of ["mix", "stock", "catalog"]) {
      await page.locator(`.nav [data-view=${view}]`).click();
      await settle(page);
      (await overflow(page)).forEach((text) => note(`${view}: ${text}`));
      if (view !== "mix" || !await page.locator(".tabs").isVisible()) continue;
      for (const tab of [1, 2, 0]) {
        await page.locator(".tabs button").nth(tab).click();
        (await overflow(page)).forEach((text) => note(`tab ${tab}: ${text}`));
      }
    }
  }
  return problems;
}

async function languages(page) {
  const draft = await page.evaluate(() => globalThis.localStorage.getItem("horticalc.next.draft"));
  const context = await page.context().browser().newContext({ viewport: { width: 390, height: 800 }, locale: "en-US", hasTouch: true, isMobile: true, storageState: await page.context().storageState() });
  await context.addInitScript((value) => globalThis.localStorage.setItem("horticalc.next.draft", value), draft);
  const phone = await context.newPage();
  const problems = [];
  phone.on("pageerror", (error) => problems.push(`phone: ${error.message}`));
  for (const [locale, solve] of Object.entries(LANGUAGES)) {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.locator(".nav [data-view=mix]").click();
    await openSettings(page);
    await page.selectOption("dialog[open] #locale", locale);
    await page.locator("dialog[open] #locale").waitFor();
    (await overflow(page)).forEach((text) => problems.push(`${locale} settings: ${text}`));
    await closeSheet(page);
    assert.strictEqual(await page.locator("#solve").innerText(), solve, locale);
    assert.strictEqual(await page.getAttribute("html", "lang"), locale);
    problems.push(...await everyView(page, locale, WINDOWS));
    await phone.goto(new globalThis.URL("/next/", baseUrl).href);
    await phone.locator("#solve").waitFor();
    assert.strictEqual(await phone.getAttribute("html", "lang"), locale, "The language is kept with the preferences");
    problems.push(...await everyView(phone, `${locale} phone`, PHONES));
  }
  await context.close();
  await page.setViewportSize({ width: 1280, height: 860 });
  assert.deepStrictEqual(problems, [], "Nothing is cut off in any language");
}

async function appearance(page) {
  await openSettings(page);
  const select = page.locator(".setting select").nth(1);
  for (const theme of ["light", "dark", "contrast", "vt"]) {
    await select.selectOption(theme);
    assert.strictEqual(await page.getAttribute("html", "data-theme"), theme);
  }
  await page.waitForTimeout(300);
  await closeSheet(page);
  await page.evaluate(() => globalThis.localStorage.clear());
  await page.reload();
  await page.locator("#add-fertilizer").waitFor();
  assert.strictEqual(await page.getAttribute("html", "data-theme"), "vt", "The appearance is kept with the preferences");
  assert.strictEqual(await page.locator("dialog[open]").count(), 0, "The welcome is shown once");
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: "en-US" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    await page.goto(start.href);
    await page.locator("#add-fertilizer").waitFor();
    for (const step of [welcome, mixAndSave, water, catalogTable, languages, appearance]) {
      await step(page);
      console.log(`${step.name} ok`);
    }
    await page.goto(new globalThis.URL("/", baseUrl).href);
    await page.locator('a[href="/next/"]').waitFor({ state: "attached" });
    const icon = await page.locator('link[rel="icon"]').evaluate((link) => link.href);
    assert.ok((await page.request.get(icon)).ok(), "The classic interface has a site icon");
    assert.deepStrictEqual(errors, [], "The browser reports no errors");
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exit(1); });
