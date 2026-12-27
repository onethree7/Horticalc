import * as i18n from "../i18n/runtime.js";
import { sidebarRatioRows } from "../app/formatting.js";
import { storageGet } from "../app/storage.js";
import { createCatalogView } from "./catalog.js";
import { openLibrary, openSave } from "./library.js";
import { createMixView } from "./mix.js";
import { platform } from "./platform.js";
import { adoptAppearance, applyScale, applyTheme, openSettings, SCALE_KEY, stepScale, THEME_KEY } from "./settings.js";
import { createStockView } from "./stock.js";
import { canUndo, data, doc, endMerge, hasTargets, replaceDoc, result, setVolume, solveNow, start, subscribe, undo, units, waterName } from "./store.js";
import { fill, formula, h, icon, iconButton, parseNumber, toast } from "./ui.js";
import { openWater } from "./water.js";
import { showWelcome } from "./welcome.js";

const { t } = i18n;

applyTheme(storageGet(THEME_KEY, "system"));
applyScale(storageGet(SCALE_KEY, 100));

const TABS = ["mix", "stock", "catalog"];
const views = {};
let active = "mix";
let chrome;
let started = false;

/** Keep water and batch volume: they belong to the place, not to the recipe. */
function startNew() {
  replaceDoc({ name: "", file: "", rows: [], targets: {}, targetName: "", solved: false, stock: null });
  show("mix");
  toast(t("ui.newDone"), { action: t("ui.undo"), onAction: undo });
}

function createChrome() {
  const name = h("span", { class: "doc-name ellipsis" });
  const undoButton = iconButton("undo", t("ui.undoShortcut"), undo);
  const newButton = h("button", { type: "button", class: "btn new-mix", title: t("ui.newHint"), onClick: startNew }, t("ui.new"));
  const nav = h("nav", { class: "nav", "aria-label": t("ui.nav.main") }, TABS.map((key) =>
    h("button", { type: "button", "data-view": key, onClick: () => show(key) }, icon(key), h("span", {}, t(`ui.nav.${key}`)))));
  const label = platform.edition ? `${platform.edition} ${data.version}` : platform.stage;
  const top = h("header", { class: "top" },
    h("span", { class: "brand" }, h("b", {}, "Horticalc"), label && h("small", {}, label)), nav, h("span", { class: "spacer" }), name,
    newButton,
    h("button", { type: "button", class: "btn", "data-command": "open", onClick: () => openLibrary("recipes") }, t("ui.open")),
    h("button", { type: "button", class: "btn", "data-command": "save", onClick: openSave }, t("ui.save")),
    undoButton, platform.guide && h("a", { class: "text-btn guide-link", href: platform.guide, target: "_blank", rel: "noopener" }, t("ui.guide")),
    iconButton("settings", t("ui.settings"), openSettings));

  const volume = h("input", {
    type: "text", inputmode: "decimal", class: "field", "aria-label": t("ui.top.batchVolume"),
    onFocus: () => volume.select(),
    onChange: () => {
      const value = parseNumber(volume.value);
      if (value > 0) setVolume(units.displayVolumeToLiters(value));
      endMerge();
      update();
    },
    onKeydown: (event) => { if (event.key === "Enter" && !event.ctrlKey) volume.blur(); },
  });
  const volumeUnit = h("span", { class: "unit" });
  const water = h("button", { type: "button", class: "context-btn", onClick: openWater });
  const metric = (label, className = "") => {
    const value = h("strong", {});
    const note = h("small", {});
    return { element: h("div", { class: `metric ${className}` }, h("span", { class: "metric-label" }, label), h("span", { class: "metric-value" }, value, note)), value, note };
  };
  const ec = metric(t("ui.top.ec"), "metric-ec");
  const npk = metric(t("ui.top.npk"), "metric-npk");
  const forms = metric(h("span", {}, formula("NO3"), " : ", formula("NH4"), " : ", t("ui.top.urea")), "metric-forms");
  const caMg = metric("Ca : Mg", "metric-camg");
  const balance = metric(t("ui.top.balance"), "metric-balance");
  const readout = h("section", { class: "readout", "aria-label": t("ui.top.results") },
    h("div", { class: "context" }, h("label", { class: "context-volume" }, h("span", { class: "metric-label" }, t("ui.top.batch")), h("span", { class: "dose-wrap" }, volume, volumeUnit)), water),
    h("div", { class: "metrics" }, ec.element, npk.element, forms.element, caMg.element, balance.element));

  function update() {
    name.textContent = doc.name || t("ui.top.untitled");
    name.title = name.textContent;
    undoButton.disabled = !canUndo();
    newButton.disabled = !doc.rows.length && !hasTargets() && !doc.name;
    if (document.activeElement !== volume) volume.value = units.formatVolumeValue(units.litersToDisplayVolume(doc.liters));
    volumeUnit.textContent = units.getVolumeUnitDefinition().symbol;
    fill(water, h("span", { class: "metric-label" }, t("ui.top.water")), h("span", { class: "context-water" },
      h("span", { class: "ellipsis" }, doc.water.edited ? t("ui.top.edited", { name: waterName() }) : waterName()),
      doc.water.ro > 0 && h("small", {}, t("ui.top.ro", { percent: Number(doc.water.ro.toFixed(1)) })), icon("chevron")));
    const calc = result.calc;
    readout.classList.toggle("is-busy", result.busy);
    if (!calc) return;
    const { npk_metrics: npkMetrics, ion_balance: ionBalance } = calc;
    ec.value.textContent = calc.ec.ec_mS_per_cm["25.0"].toFixed(2);
    ec.note.textContent = t("ui.top.ecWater", { value: calc.ec_water.ec_mS_per_cm["25.0"].toFixed(2) });
    const [, main, extra] = /^([^(]*)(?:\((.*)\))?$/.exec(npkMetrics.npk_all_pct || "–");
    npk.value.textContent = main;
    npk.note.replaceChildren(...(extra ? [formula(extra)] : []));
    const ratios = Object.fromEntries(sidebarRatioRows(npkMetrics).map(([label, value]) => [label, value]));
    forms.value.textContent = calc.elements_mg_per_l.N_total > 0 ? ratios["NO3:NH4:UR (%)"].replaceAll(":", " : ") : "–";
    const { Ca = 0, Mg = 0 } = calc.elements_mg_per_l;
    caMg.value.textContent = Ca > 0 && Mg > 0 ? `${(Ca / Mg).toFixed(1)} : 1` : "–";
    balance.value.textContent = ionBalance.cations_meq_per_l > 0 ? `${ionBalance.raw_cbe_percent_signed.toFixed(1)} %` : "–";
  }
  return { top, readout, nav, update };
}

const host = h("main", { class: "view" });

/** Build the frame for the current language. Views are rebuilt when they are shown next. */
function mount() {
  chrome = createChrome();
  TABS.forEach((view) => delete views[view]);
  document.querySelector("#app").replaceChildren(chrome.top, chrome.readout, host);
}

export function show(view) {
  active = view;
  views[view] ||= { mix: createMixView, stock: () => createStockView(show), catalog: () => createCatalogView(show) }[view]();
  host.replaceChildren(views[view].element);
  document.body.dataset.view = view;
  chrome.nav.querySelectorAll("button").forEach((button) => {
    if (button.dataset.view === view) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  views[view].activate?.();
  views[view].update("show");
}

subscribe((reason) => {
  chrome.update();
  views[active]?.update(reason);
});

i18n.onLocaleChange(() => {
  mount();
  if (!started) return;
  chrome.update();
  show(active);
});

// Browsers zoom by themselves; the desktop window does not.
window.addEventListener("wheel", (event) => {
  if (!(event.ctrlKey || event.metaKey) || !window.pywebview || !event.deltaY) return;
  event.preventDefault();
  stepScale(event.deltaY < 0 ? 1 : -1);
}, { passive: false });

document.addEventListener("keydown", (event) => {
  const command = event.ctrlKey || event.metaKey;
  if (command && window.pywebview && ["+", "=", "-", "0"].includes(event.key)) {
    event.preventDefault();
    stepScale({ "-": -1, 0: 0 }[event.key] ?? 1);
    return;
  }
  const typing = event.target.matches?.("input:not([type=checkbox]), textarea, select");
  if (!started || document.querySelector("dialog[open]")) return;
  if (command && event.key === "Enter") { event.preventDefault(); if (active === "mix" && !document.querySelector("#solve").disabled) solveNow(); }
  else if (command && event.key.toLowerCase() === "s") { event.preventDefault(); openSave(); }
  else if (command && event.key.toLowerCase() === "o") { event.preventDefault(); openLibrary("recipes"); }
  else if (command && event.key.toLowerCase() === "z" && !typing) { event.preventDefault(); undo(); }
  else if (event.key === "/" && !typing) { event.preventDefault(); document.querySelector("#add-fertilizer, .catalog-search")?.focus(); }
});

mount();
start().then(() => {
  const { locale } = data.preferences;
  adoptAppearance(data.preferences);
  started = true;
  active = "mix";
  i18n.setLocale(locale || i18n.getLocale(), { persist: Boolean(locale) });
  showWelcome();
}).catch((error) => {
  host.replaceChildren(h("div", { class: "empty" }, h("h2", {}, t("ui.loadFailed")), h("p", {}, error.message),
    h("button", { type: "button", class: "btn btn-main", onClick: () => window.location.reload() }, t("ui.tryAgain"))));
  toast(error.message, { error: true });
});
