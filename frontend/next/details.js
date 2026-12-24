// Everything beyond the levels: ion balance, ratios, oxide forms and EC.
import { t } from "../i18n/runtime.js";
import { openRatios, ratioName, ratioText, savedRatios } from "./ratios.js";
import { fill, formatMg, formula, h, iconButton } from "./ui.js";
import { result } from "./store.js";

const OXIDES = [["P", "P2O5"], ["K", "K2O"], ["Ca", "CaO"], ["Mg", "MgO"], ["S", "SO4"], ["Si", "SiO2"], ["Na", "Na2O"]];
const fixed = (value, digits = 1) => (Number.isFinite(Number(value)) ? Number(value).toFixed(digits).replace("-", "−") : "–");

/** Drop the charge only: "NH4+" is NH4, "Ca+2" is Ca, "SO4^2-" is SO4. */
export const ionName = (key) => key.replace(/(\^\d)?[+-]\d?$/, "");

const cell = (tag, content, props = {}) => h(tag, props, content);
const table = (className, head, rows) => h("table", { class: `data ${className}` },
  head && h("thead", {}, h("tr", {}, head.map((label) => cell("th", label, { scope: "col" })))),
  h("tbody", {}, rows.map(([label, ...values]) => h("tr", {}, cell("th", label, { scope: "row" }), values.map((value) => cell("td", value))))));

function ionBar(label, ions, sum, scale) {
  const bar = h("span", { class: "ion-bar" }, ions.map(({ name, value }) => {
    const part = h("i", { title: `${name} ${fixed(value, 2)} meq/L` }, h("span", {}, formula(name)));
    part.style.width = `${(value / scale) * 100}%`;
    return part;
  }));
  return h("div", { class: "ion-line" }, h("span", {}, label), bar, h("b", {}, fixed(sum)));
}

function ionBalance(calc) {
  const ions = Object.entries(calc.ions_meq_per_l).map(([key, value]) => ({ name: ionName(key), value: Math.abs(value), positive: value > 0 })).filter(({ value }) => value >= 0.005);
  const side = (positive) => ions.filter((ion) => ion.positive === positive).sort((left, right) => right.value - left.value);
  const [cations, anions] = [side(true), side(false)];
  const balance = calc.ion_balance;
  const scale = Math.max(balance.cations_meq_per_l, balance.anions_meq_per_l, 0.001);
  const column = (label, list, sum) => table("ions", [label, "meq/L", "%"], list.map(({ name, value }) => [formula(name), fixed(value, value < 1 ? 2 : 1), fixed((value / Math.max(sum, 0.001)) * 100, 0)]));
  return h("section", { class: "detail detail-ions" }, h("h3", {}, t("ui.details.balance")),
    ionBar(t("ui.details.cations"), cations, balance.cations_meq_per_l, scale), ionBar(t("ui.details.anions"), anions, balance.anions_meq_per_l, scale),
    h("div", { class: "ion-tables" }, column(t("ui.details.cations"), cations, balance.cations_meq_per_l), column(t("ui.details.anions"), anions, balance.anions_meq_per_l)),
    table("", null, [[t("ui.details.cbe"), `${fixed(balance.raw_cbe_percent_signed)} %`], [t("ui.details.din"), `${fixed(balance.din_38402_62_percent_signed)} %`]]));
}

export function createDetailsPane() {
  const body = h("div", { class: "details-body" });

  function update() {
    const { calc } = result;
    if (!calc) { body.replaceChildren(); return; }
    const metrics = calc.npk_metrics;
    const ec = (source) => [fixed(source?.ec_mS_per_cm["25.0"], 2), fixed(source?.ec_mS_per_cm["18.0"], 2)];
    const oxides = OXIDES.filter(([element]) => calc.elements_mg_per_l[element] > 0);
    fill(body,
      ionBalance(calc),
      h("section", { class: "detail" }, h("h3", {}, t("ui.details.ec")),
        table("", ["", "25 °C", "18 °C"], [[t("ui.details.mix"), ...ec(calc.ec)], [t("ui.details.fertilizerAlone"), ...ec(calc.ec_fertilizer)], [t("ui.details.waterAlone"), ...ec(calc.ec_water)]])),
      h("section", { class: "detail" }, h("div", { class: "row-between" }, h("h3", {}, t("ui.details.ratios")), iconButton("settings", t("ui.details.chooseRatios"), () => openRatios(update))),
        table("", null, [[t("ui.details.npkNorm"), metrics.npk_p_norm], [t("ui.details.npkShare"), metrics.npk_npk_pct],
          ...savedRatios().map((parts) => [ratioName(parts), ratioText(parts, calc)])])),
      oxides.length > 0 && h("section", { class: "detail" }, h("h3", {}, t("ui.details.oxides")),
        table("", ["", t("ui.details.element"), t("ui.details.oxide")], oxides.map(([element, oxide]) => [formula(t("ui.details.as", { element, oxide })), formatMg(calc.elements_mg_per_l[element]), formatMg(calc.oxides_mg_per_l[oxide] || 0)]))),
    );
  }
  return {
    element: h("section", { class: "pane pane-details", "aria-label": t("ui.mix.details") }, h("header", { class: "pane-head" }, h("h2", {}, t("ui.mix.details"))), body),
    update,
  };
}
