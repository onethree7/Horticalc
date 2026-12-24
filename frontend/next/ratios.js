// Ratios the user wants to see, by weight in mg/L. The choice is kept in this browser.
import { storageGet, storageSet } from "../app/storage.js";
import { t } from "../i18n/runtime.js";
import { fill, formula, h, iconButton, openSheet, toast } from "./ui.js";
import { result } from "./store.js";

const RATIOS_KEY = "horticalc.next.ratios";
const DEFAULTS = [["N_total", "K"], ["Ca", "K"], ["SO4", "P"], ["P", "K"], ["Fe", "Mg"]];
const ELEMENTS = ["N_total", "N_NO3", "N_NH4", "N_UREA", "P", "K", "Ca", "Mg", "S", "Fe", "Mn", "Cu", "Zn", "B", "Mo", "Si", "Cl", "Na"];
const FORMS = ["P2O5", "K2O", "CaO", "MgO", "SO4", "SiO2", "Na2O"];
const LABELS = { N_total: "N", N_NO3: "NO3-N", N_NH4: "NH4-N" };

const label = (key) => (key === "N_UREA" ? t("ui.nutrient.N_UREA") : LABELS[key] || key);
const known = (key) => ELEMENTS.includes(key) || FORMS.includes(key);
const isRatio = (parts) => Array.isArray(parts) && parts.length >= 2 && parts.length <= 3 && parts.every(known);
const same = (left, right) => left.join() === right.join();

export const ratioName = (parts) => formula(parts.map(label).join(" : "));

export function savedRatios() {
  const saved = storageGet(RATIOS_KEY, null);
  return Array.isArray(saved) ? saved.filter(isRatio) : DEFAULTS;
}

/** The smallest part becomes 1. A ratio with a missing part says nothing. */
export function ratioText(parts, calc) {
  if (!calc) return "–";
  const amounts = parts.map((key) => Number((FORMS.includes(key) ? calc.oxides_mg_per_l : calc.elements_mg_per_l)[key]) || 0);
  const least = Math.min(...amounts);
  if (least <= 0) return "–";
  return amounts.map((amount) => {
    const share = amount / least;
    return share >= 100 ? share.toFixed(0) : String(Number(share.toFixed(share >= 10 ? 1 : 2)));
  }).join(" : ");
}

export function openRatios(onChange) {
  let ratios = savedRatios();
  const list = h("div", { class: "ratio-list" });
  const options = (keys) => keys.map((key) => h("option", { value: key }, label(key)));
  const part = (name, value, optional = false) => {
    const select = h("select", { class: "field", "aria-label": name }, optional && h("option", { value: "" }, t("ui.ratios.none")),
      h("optgroup", { label: t("ui.ratios.elements") }, options(ELEMENTS)), h("optgroup", { label: t("ui.ratios.forms") }, options(FORMS)));
    select.value = value;
    return select;
  };
  const picks = [part(t("ui.ratios.first"), "K"), part(t("ui.ratios.second"), "Ca"), part(t("ui.ratios.third"), "Mg", true)];

  function change(next) {
    ratios = next;
    if (!storageSet(RATIOS_KEY, ratios)) toast(t("ui.ratios.notKept"), { error: true });
    render();
    onChange();
  }

  function add() {
    const parts = picks.map((select) => select.value).filter(Boolean);
    if (new Set(parts).size !== parts.length) toast(t("ui.ratios.different"), { error: true });
    else if (ratios.some((entry) => same(entry, parts))) toast(t("ui.ratios.listed"));
    else change([...ratios, parts]);
  }

  function render() {
    fill(list, ratios.length ? ratios.map((parts) => h("div", { class: "ratio-row" }, h("span", {}, ratioName(parts)), h("b", {}, ratioText(parts, result.calc)),
      iconButton("close", t("ui.mix.removeOf", { name: parts.map(label).join(" : ") }), () => change(ratios.filter((entry) => entry !== parts))))) : h("p", { class: "muted" }, t("ui.ratios.empty")));
  }

  render();
  openSheet({
    title: t("ui.details.ratios"), side: true,
    body: h("div", { class: "stack" }, list,
      h("div", { class: "stacked" }, h("h3", {}, t("ui.ratios.addTitle")),
        h("div", { class: "ratio-new" }, picks[0], h("span", {}, ":"), picks[1], h("span", {}, ":"), picks[2]),
        h("button", { type: "button", class: "btn", onClick: add }, t("ui.ratios.add"))),
      h("p", { class: "muted" }, t("ui.ratios.note"))),
    footer: h("button", { type: "button", class: "btn", onClick: () => change(DEFAULTS) }, t("ui.resetDefaults")),
  });
}
