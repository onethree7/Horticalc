// Shared by the browser tests of the interface.
const fs = require("node:fs");

const baseUrl = process.env.HORTICALC_TEST_URL || "http://127.0.0.1:8000/";
const start = new globalThis.URL(baseUrl);
start.pathname = "/next/";
const candidates = process.platform === "win32"
  ? ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"]
  : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
const executablePath = process.env.HORTICALC_BROWSER_PATH || candidates.find((candidate) => fs.existsSync(candidate));

const settle = (page) => page.waitForTimeout(350).then(() => page.waitForFunction(() => !document.querySelector(".readout.is-busy"), null, { timeout: 15_000 }));
const closeSheet = async (page) => { await page.locator(".sheet-head .icon-btn").last().click(); await page.locator("dialog[open]").waitFor({ state: "detached" }); };
const openSettings = (page) => page.locator(".top > .icon-btn").last().click();
const dose = (page, name) => page.locator(".row", { hasText: name }).locator(".dose").inputValue();

async function addProduct(page, text) {
  await page.fill("#add-fertilizer", text);
  await page.keyboard.press("Enter");
  await page.locator(".row", { hasText: text }).first().waitFor();
}

/** Collects what a page reports as wrong. allowed: failures that a test causes on purpose. */
function watchErrors(page, allowed = () => false) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error" && !allowed(message)) errors.push(message.text()); });
  return errors;
}

module.exports = { addProduct, baseUrl, closeSheet, dose, executablePath, openSettings, settle, start, watchErrors };
