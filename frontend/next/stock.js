// Stock solutions planned from the current mix. The plan follows the mix, there is no update step.
import * as api from "../app/api.js";
import { buildStockClipboardText } from "../app/stocks.js";
import { createLatestRequestGate } from "../request_gate.js";
import { t } from "../i18n/runtime.js";
import { activeRows, calculationPayload, doc, edit, endMerge, units } from "./store.js";
import { copyText, fill, formatDose, h, parseNumber, productName } from "./ui.js";

const defaults = () => ({ schema_version: 2, tanks: { A: { liters: 1, factor: 100 }, B: { liters: 1, factor: 100 } }, assignments: {}, material_fingerprints: {} });
const READING = [
  ["Science in Hydroponics", "https://scienceinhydroponics.com/2017/09/five-things-you-should-know-when-mixing-your-own-hydroponic-liquid-nutrients.html"],
  ["Frontiers in Agronomy", "https://www.frontiersin.org/journals/agronomy/articles/10.3389/fagro.2026.1823187/full"],
];
const STEPS = ["stock.waterAssumption", "stock.prepare", "stock.store", "stock.dilute", "stock.smallBatch"];

export function createStockView(show) {
  const gate = createLatestRequestGate();
  let plan = null;
  let error = "";
  let timer;
  const settings = () => doc.stock || defaults();
  const amount = (item, value) => (value === null ? "–" : `${formatDose(value / units.displayDoseToCanonical(1, item.name))} ${units.doseUnitDefinition(item.name).symbol}`);
  const volumeText = (liters) => `${units.formatVolumeValue(units.litersToDisplayVolume(liters))} ${units.getVolumeUnitDefinition().symbol}`;

  function change(mutate, merge = "") {
    edit((draft) => { draft.stock = window.structuredClone(draft.stock || defaults()); mutate(draft.stock); }, { calculate: false, merge });
  }

  async function load() {
    const recipe = calculationPayload();
    const version = gate.reserve();
    if (!recipe.fertilizers.length) { plan = null; error = ""; render(); return; }
    try {
      const sent = { ...settings() };
      delete sent.source_water;
      const next = await api.planStocks({ recipe, settings: sent, suggest_assignments: true }, t("stock.failed"));
      if (!gate.isCurrent(version)) return;
      plan = next;
      error = "";
    } catch (failure) {
      if (!gate.isCurrent(version)) return;
      error = typeof failure.detail === "string" ? failure.detail : t("ui.stock.invalid");
    }
    render();
  }

  const body = h("div", { class: "stock" });

  function tankCard(id) {
    const tank = settings().tanks[id];
    const planned = plan?.tanks.find((entry) => entry.id === id);
    const field = (key, label, unit, value) => {
      const input = h("input", { type: "text", inputmode: "decimal", class: "field", value: String(value), "data-focus": `${id}:${key}`, "aria-label": t("ui.stock.fieldOf", { field: label, tank: id }),
        onInput: () => {
          const number = parseNumber(input.value);
          if (!number) return;
          change((stock) => { stock.tanks[id][key] = key === "liters" ? units.displayVolumeToLiters(number) : number; }, `stock:${id}:${key}`);
        }, onBlur: endMerge });
      return h("label", {}, h("span", { class: "metric-label" }, label), h("span", { class: "dose-wrap" }, input, h("span", { class: "unit" }, unit)));
    };
    return h("section", { class: "tank" },
      h("header", {}, h("h3", {}, id), field("liters", t("ui.stock.bottle"), units.getVolumeUnitDefinition().symbol, units.formatVolumeValue(units.litersToDisplayVolume(tank.liters))), field("factor", t("ui.stock.strength"), "×", tank.factor)),
      h("ul", {}, (planned?.ingredients || []).map((item) => h("li", {}, productName(item.name), h("b", {}, amount(item, item.stock_amount)))),
        !planned && h("li", { class: "muted" }, t("ui.stock.empty"))),
      planned && h("p", { class: "tank-dose" }, h("b", {}, t("ui.stock.perLitre", { amount: Number(planned.dose_ml_per_l.toPrecision(4)) })), t("ui.stock.enoughFor", { volume: volumeText(planned.capacity_liters) })));
  }

  function render() {
    const focus = document.activeElement?.dataset?.focus;
    const caret = document.activeElement?.selectionStart;
    if (!activeRows().some((row) => row.grams > 0)) {
      fill(body, h("div", { class: "empty" }, h("h2", {}, t("ui.stock.nothing")), h("p", {}, t("ui.stock.nothingText")),
        h("button", { type: "button", class: "btn btn-main", onClick: () => show("mix") }, t("ui.stock.goMix"))));
      return;
    }
    const ids = Object.keys(settings().tanks);
    const separate = plan?.ingredients.filter((item) => item.assignment === "separate") || [];
    const assignment = (item) => h("div", { class: `assign${item.assignment ? "" : " is-open"}` }, h("span", { class: "assign-name" }, productName(item.name)),
      h("div", { class: "segments", role: "radiogroup", "aria-label": t("ui.stock.tankFor", { name: item.name }) }, [...ids, "separate"].map((id) => h("button", {
        type: "button", role: "radio", "aria-checked": String(item.assignment === id), "aria-selected": String(item.assignment === id), "data-focus": `${item.name}:${id}`,
        onClick: () => change((stock) => { Object.assign(stock.assignments, plan.settings.assignments, { [item.name]: id }); stock.material_fingerprints = plan.settings.material_fingerprints; }),
      }, id === "separate" ? t("ui.stock.direct") : id))));
    const findings = plan?.findings || [];
    fill(body,
      h("header", { class: "pane-head" }, h("h2", {}, t("ui.nav.stock")), h("span", { class: "muted ellipsis" }, t("ui.stock.forName", { name: doc.name || t("ui.stock.thisMix") })), h("span", { class: "spacer" }),
        h("button", { type: "button", class: "btn", onClick: () => change((stock) => {
          if (stock.tanks.C) { delete stock.tanks.C; for (const [name, id] of Object.entries(stock.assignments)) if (id === "C") delete stock.assignments[name]; }
          else stock.tanks.C = { ...stock.tanks.A };
        }) }, t(ids.includes("C") ? "ui.stock.removeC" : "ui.stock.addC")),
        h("button", { type: "button", class: "btn btn-main", disabled: !plan?.exportable || Boolean(error), onClick: () => copyText(buildStockClipboardText(plan, t, units), t("ui.stock.copied")) }, t("ui.stock.copy"))),
      error && h("p", { class: "status is-error" }, error),
      h("p", { class: "batch-line" }, plan?.complete ? [t("ui.stock.batchFor", { volume: volumeText(plan.liters) }), " ", plan.tanks.map((tank, index) => [index ? " + " : "", h("b", {}, `${Number(tank.dose_ml.toPrecision(5))} mL ${tank.id}`)]), separate.length ? t("ui.stock.plusDirect") : "", t("ui.stock.fillUp"), " ", h("span", { class: "muted" }, t("ui.stock.expectedEc", { ec: plan.final_solution.ec.ec_mS_per_cm["25.0"].toFixed(2) }))] : t("ui.stock.assignAll")),
      h("div", { class: "tanks" }, ids.map(tankCard), separate.length > 0 && h("section", { class: "tank" }, h("header", {}, h("h3", {}, t("ui.stock.direct"))), h("ul", {}, separate.map((item) => h("li", {}, productName(item.name), h("b", {}, amount(item, item.recipe_amount))))), h("p", { class: "tank-dose" }, t("ui.stock.intoBatch")))),
      h("div", { class: "stock-lower" },
        h("section", {}, h("h3", {}, t("ui.stock.which")), [...(plan?.ingredients || [])].sort((left, right) => Boolean(left.assignment) - Boolean(right.assignment)).map(assignment)),
        h("section", {},
          findings.length > 0 && [h("h3", {}, t("ui.stock.check")), h("ul", { class: "findings" }, findings.map((item) => h("li", {},
            h("b", {}, [item.tank && t("ui.stock.tank", { tank: item.tank }), item.materials.join(" + ")].filter(Boolean).join(": ")),
            h("span", {}, item.code === "pair_risk" ? item.risks.map((risk) => t(`stock.risk.${risk}`)).join(" ") : t(`stock.finding.${item.code}`)),
            item.code === "material_changed" && h("button", { type: "button", class: "btn", onClick: () => change((stock) => { stock.material_fingerprints[item.materials[0]] = item.fingerprint; }) }, t("ui.stock.checked")))))],
          h("h3", {}, t("ui.stock.how")), h("ol", { class: "steps" }, STEPS.map((key) => h("li", {}, t(key)))),
          h("p", { class: "muted" }, t("stock.guidance")),
          h("p", { class: "muted reading" }, t("ui.stock.reading"), " ", READING.map(([label, href], index) => [index ? ", " : "", h("a", { href, target: "_blank", rel: "noopener noreferrer" }, label)])))),
    );
    if (focus) {
      const element = [...body.querySelectorAll("[data-focus]")].find((entry) => entry.dataset.focus === focus);
      element?.focus();
      if (element?.setSelectionRange) element.setSelectionRange(caret, caret);
    }
  }

  return {
    element: h("div", { class: "page" }, body),
    update(reason) {
      if (reason === "busy" || reason === "recorded") return;
      clearTimeout(timer);
      timer = setTimeout(load, reason === "show" ? 0 : 220);
    },
  };
}
