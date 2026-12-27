// Nutrient levels: every bar is read against its own target.
import { storageGet, storageSet } from "../app/storage.js";
import { t } from "../i18n/runtime.js";
import { openLibrary } from "./library.js";
import { openSolverSettings } from "./settings.js";
import { content, openShelf } from "./shelf.js";
import { formatMg, formula, h, parseNumber } from "./ui.js";
import { NUTRIENTS, activeRows, data, doc, edit, endMerge, hasTargets, nutrientLabel, result } from "./store.js";

const DIFFERENCE_KEY = "horticalc.next.difference";

/**
 * Relative deviations that count as fine and as noticeable, below and above target.
 * They follow the penalty steps in src/horticalc/automatic_solver.py: a trace mix brings
 * copper, boron and molybdenum along, so these may overshoot far more than potassium.
 */
const MAIN = { under: [0.03, 0.1], over: [0.03, 0.1] };
const MAIN_TRACE = { under: [0.2, 0.5], over: [0.5, 1.5] };
const SIDE_TRACE = { under: [0.3, 0.6], over: [4, 9] };
const TOLERANCES = {
  S: { under: [0.1, 0.3], over: [2, 4] },
  Fe: MAIN_TRACE, Mn: MAIN_TRACE, Zn: MAIN_TRACE,
  Cu: SIDE_TRACE, B: SIDE_TRACE, Mo: SIDE_TRACE,
  Si: MAIN_TRACE, Cl: MAIN_TRACE, Na: MAIN_TRACE, HCO3: MAIN_TRACE,
};

/** The target mark in percent of the track. Left of it the scale is linear. */
const MARK = 55;
/** Right of it the scale is compressed up to ten times the target, starting with nearly the same slope. */
const OVER_END = 9;
const OVER_BEND = 4;
const overPosition = (excess) => MARK + (100 - MARK)
  * (Math.log1p(OVER_BEND * Math.min(OVER_END, excess)) / Math.log1p(OVER_BEND * OVER_END));

function levelPositions(value, water, target, anyTargets) {
  if (target > 0) {
    const inside = Math.min(1, value / target) * MARK;
    const waterEnd = Math.min(inside, (water / target) * MARK);
    const end = value > target ? overPosition(value / target - 1) : inside;
    return { water: waterEnd, fert: inside - waterEnd, over: end - inside };
  }
  if (anyTargets || value <= 0) return { water: 0, fert: 0, over: 0 };
  const share = (water / value) * 100;
  return { water: share, fert: 100 - share, over: 0 };
}

export function judge(key, value, target) {
  const deviation = (value - target) / target;
  const size = Math.abs(deviation);
  const side = deviation < 0 ? "under" : "over";
  const [fine, noticeable] = (TOLERANCES[key] || MAIN)[side];
  // Half a displayed step of slack, so that "3.0 %" is judged as 3 %.
  const grade = size <= fine + 0.0005 ? "fine" : size <= noticeable + 0.0005 ? "noticeable" : "far";
  return { deviation, size, side, grade, fine };
}

const percentText = (fraction) => `${fraction * 100 >= 10 ? Math.round(fraction * 100) : Number((fraction * 100).toFixed(1))} %`;

function differenceText(verdict, value, target, absolute) {
  const sign = verdict.deviation > 0 ? "+" : "−";
  if (verdict.size < 0.005) return absolute ? "0" : "0 %";
  if (absolute) return `${sign}${formatMg(Math.abs(value - target))}`;
  // "6.4×" is easier to grasp than "+539 %".
  if (verdict.deviation >= 1) return `${(value / target).toFixed(value / target >= 10 ? 0 : 1)}×`;
  return `${sign}${percentText(verdict.size)}`;
}

function toleranceTitle(verdict, value, target) {
  const difference = `${verdict.deviation > 0 ? "+" : "−"}${formatMg(Math.abs(value - target))}`;
  if (verdict.side === "over" && verdict.fine >= 1) return t("ui.levels.upToTimes", { difference, limit: verdict.fine + 1 });
  return t("ui.levels.within", { difference, limit: `${verdict.side === "over" ? "+" : "−"}${percentText(verdict.fine)}` });
}

function ignoredReason(key) {
  if (!result.solve || result.stale || !doc.targets[key]) return "";
  if (result.solve.objective_elements.includes(key)) return "";
  if (key.startsWith("N_")) return result.solve.solver_model === "automatic"
    ? t("ui.levels.leftOutTotal")
    : t("ui.levels.leftOutNitrogen");
  if (key === "S") return t("ui.levels.leftOutSulfur");
  return t("ui.levels.leftOut");
}

/** No solver can reach a target that nothing in the mix contains. */
const hasSource = (key) => activeRows().some((row) => content(data.byName.get(row.name), key) > 0);

/** Which products bring a nutrient, as shares of the fertilizer part, largest first. */
function sources(key) {
  const parts = activeRows().map((row) => {
    const product = data.byName.get(row.name);
    return { name: row.name, amount: row.grams * (product.weight_factor || 1) * content(product, key) };
  }).filter(({ amount }) => amount > 0);
  const total = parts.reduce((sum, { amount }) => sum + amount, 0);
  return parts.map(({ name, amount }) => ({ name, share: amount / total })).sort((left, right) => right.share - left.share);
}

/** Thin gaps between the shares, so that the number of sources can be seen. */
function shareGaps(parts) {
  let position = 0;
  return parts.slice(0, -1).map(({ share }) => {
    position += share * 100;
    return `linear-gradient(var(--paper), var(--paper)) ${position}% 0 / 2px 100% no-repeat`;
  }).join(", ");
}

/** Judged state of every nutrient that has a target and that the solver aims for. */
export function verdicts() {
  const elements = result.calc?.elements_mg_per_l || {};
  return NUTRIENTS.filter(({ key }) => doc.targets[key] > 0 && !ignoredReason(key))
    .map(({ key, label }) => ({ key, label, value: elements[key] || 0, target: doc.targets[key], ...judge(key, elements[key] || 0, doc.targets[key]) }));
}

/** All levels at a glance, for layouts that cannot show both panes. */
export function createMiniLevels(onOpen) {
  const element = h("button", { type: "button", class: "mini", "aria-label": t("ui.levels.show"), onClick: onOpen });
  return {
    element,
    update() {
      const list = verdicts();
      element.hidden = !list.length;
      element.replaceChildren(...list.map(({ key, label, value, target, side, grade }) => {
        const bar = h("i", {});
        bar.style.height = `${value > target ? overPosition(value / target - 1) : (value / target) * MARK}%`;
        return h("span", { class: `mini-level is-${side} is-${grade}` }, h("span", { class: "mini-track" }, bar), h("span", {}, key === "N_total" ? "N" : key === "N_UREA" ? t("ui.nutrient.ureaShort") : formula(label.replace("-N", ""))));
      }));
    },
  };
}

function createNutrientRow({ key, label: symbolText, group }, onLeave, focusNext) {
  const label = nutrientLabel({ key, label: symbolText });
  const target = h("input", {
    type: "text", inputmode: "decimal", class: "field target", placeholder: "–", "aria-label": t("ui.levels.targetFor", { name: label }),
    onFocus: () => { target.value = doc.targets[key] ? String(Number(doc.targets[key].toPrecision(10))) : ""; target.select(); },
    onInput: () => {
      const value = target.value.trim() ? parseNumber(target.value) : 0;
      if (value === null) { target.setAttribute("aria-invalid", "true"); return; }
      target.removeAttribute("aria-invalid");
      edit((draft) => { if (value > 0) draft.targets[key] = value; else delete draft.targets[key]; }, { solve: true, merge: `target:${key}` });
    },
    onBlur: () => { target.removeAttribute("aria-invalid"); endMerge(); onLeave(); },
    onKeydown: (event) => {
      if (!["Enter", "ArrowDown", "ArrowUp"].includes(event.key) || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      focusNext(target, event.key === "ArrowUp" ? -1 : 1);
    },
  });
  const symbol = h("button", { type: "button", class: "symbol", title: t("ui.levels.find", { name: label }), "aria-label": t("ui.levels.find", { name: label }), onClick: () => openShelf(key) }, formula(label));
  const [water, fert, over] = ["water", "fert", "over"].map((kind) => h("i", { class: `lv-${kind}` }));
  const track = h("span", { class: "level" }, water, fert, over);
  const value = h("span", { class: "value" });
  const difference = h("span", { class: "diff" });
  return { element: h("div", { class: `nutrient group-${group}` }, symbol, target, track, value, difference), target, water, fert, over, track, value, difference };
}

export function createNutrientPane() {
  let absolute = storageGet(DIFFERENCE_KEY, false);
  const refs = new Map();
  const title = h("span", { class: "muted ellipsis" });
  const fit = h("p", { class: "fit", title: t("ui.levels.fitHint") });
  const scaler = h("span", { class: "stepper", role: "group", "aria-label": t("ui.levels.strength") },
    h("button", { type: "button", "aria-label": t("ui.levels.weaker"), onClick: () => scale(0.95) }, "−"), h("span", { class: "stepper-label" }, t("ui.levels.strength")),
    h("button", { type: "button", "aria-label": t("ui.levels.stronger"), onClick: () => scale(1 / 0.95) }, "+"));
  const clear = h("button", { type: "button", class: "text-btn", onClick: () => edit((draft) => {
    draft.targets = {}; draft.targetName = ""; draft.solved = false;
    draft.rows.forEach((row) => { if (row.mode === "lock") row.mode = "auto"; });
  }) }, t("ui.levels.clear"));
  const adopt = h("button", { type: "button", class: "text-btn", title: t("ui.levels.adoptHint"), onClick: () => {
    if (!result.calc) return;
    edit((draft) => {
      const elements = result.calc.elements_mg_per_l;
      draft.targets = Object.fromEntries(NUTRIENTS.filter(({ group }) => group === "macro" || group === "micro")
        .map(({ key }) => [key, Number((elements[key] || 0).toPrecision(4))]).filter(([, value]) => value > 0));
      draft.targetName = draft.name ? t("ui.levels.fromName", { name: draft.name }) : t("ui.levels.fromMix");
    });
  } }, t("ui.levels.adopt"));
  const axis = h("span", { class: "axis" });
  const differenceUnit = h("button", { type: "button", class: "diff-unit", onClick: () => {
    absolute = !absolute;
    storageSet(DIFFERENCE_KEY, absolute);
    update();
  } });

  function scale(factor) {
    edit((draft) => {
      if (hasTargets()) NUTRIENTS.forEach(({ key }) => { if (draft.targets[key]) draft.targets[key] = Number((draft.targets[key] * factor).toPrecision(6)); });
      else draft.rows.forEach((row) => { row.grams *= factor; });
    }, { solve: true });
  }

  const table = h("div", { class: "nutrients" },
    h("div", { class: "nutrient nutrient-head" }, h("span", {}, "mg/L"), h("span", {}, t("ui.levels.target")), axis, h("span", {}, t("ui.levels.mix")), differenceUnit),
    NUTRIENTS.map((nutrient) => {
      const ref = createNutrientRow(nutrient, () => update(), (field, step) => {
        const fields = [...table.querySelectorAll(".target")];
        fields[fields.indexOf(field) + step]?.focus();
      });
      refs.set(nutrient.key, ref);
      return ref.element;
    }));

  function updateDifference(ref, key, value, target) {
    const reason = ignoredReason(key);
    const { difference } = ref;
    ref.element.classList.toggle("is-left-out", Boolean(reason));
    ref.element.classList.remove("is-fine", "is-noticeable", "is-far", "is-under", "is-over");
    if (!target) { difference.textContent = ""; difference.title = ""; return; }
    if (reason) {
      difference.replaceChildren(h("button", { type: "button", class: "text-btn", onClick: openSolverSettings }, t("ui.levels.notSolved")));
      difference.title = reason;
      return;
    }
    const verdict = judge(key, value, target);
    ref.element.classList.add(`is-${verdict.grade}`, `is-${verdict.side}`);
    if (verdict.side === "under" && verdict.grade !== "fine" && activeRows().length && !hasSource(key)) {
      difference.replaceChildren(h("button", { type: "button", class: "text-btn", onClick: () => openShelf(key) }, t("ui.levels.noSource")));
      difference.title = t("ui.levels.noSourceHint");
      return;
    }
    difference.textContent = differenceText(verdict, value, target, absolute);
    difference.title = toleranceTitle(verdict, value, target);
  }

  function updateRow(key, targets) {
    const ref = refs.get(key);
    const target = doc.targets[key] || 0;
    const value = result.calc?.elements_mg_per_l[key] || 0;
    const water = Math.min(value, result.calc?.water_elements_mg_per_l[key] || 0);
    if (document.activeElement !== ref.target) ref.target.value = target ? String(Number(target.toPrecision(target >= 1 ? 4 : 3))) : "";
    ref.value.textContent = value ? formatMg(value) : "0";
    ref.element.classList.toggle("is-aimed", target > 0);
    ref.element.classList.toggle("is-zero", value === 0 && !target);
    const positions = levelPositions(value, water, target, targets);
    ref.water.style.width = `${positions.water}%`;
    ref.fert.style.width = `${positions.fert}%`;
    ref.over.style.width = `${positions.over}%`;
    const parts = sources(key);
    ref.fert.style.background = targets ? "" : [shareGaps(parts), "var(--fert)"].filter(Boolean).join(", ");
    ref.track.title = value ? [water > 0 && t("ui.levels.fromWater", { amount: formatMg(water) }), ...parts.map(({ name, share }) => t("ui.levels.fromProduct", { amount: formatMg(share * (value - water)), name }))].filter(Boolean).join("\n") : "";
    updateDifference(ref, key, value, target);
  }

  /** Words that a narrow column leaves out. */
  const wide = (text) => h("span", { class: "wide-only" }, text);

  function update() {
    const targets = hasTargets();
    table.classList.toggle("no-targets", !targets);
    axis.replaceChildren(...(targets
      ? [["100 %", "at-target"], ["2×", "at-double"], ["5×", "at-five"]].map(([text, place]) => h("span", { class: `axis-mark ${place}` }, text))
      : [h("span", { class: "key key-water" }, t("ui.levels.keyWater")), h("span", { class: "key key-fert" }, t("ui.levels.keyFertilizer"), wide(t("ui.levels.keyParts")))]));
    NUTRIENTS.forEach(({ key }) => updateRow(key, targets));
    differenceUnit.replaceChildren(t("ui.levels.offBy"), " ", h("b", {}, absolute ? "mg/L" : "%"));
    differenceUnit.title = t(absolute ? "ui.levels.showPercent" : "ui.levels.showMg");
    const judged = verdicts();
    const far = judged.filter(({ grade }) => grade === "far").length;
    title.textContent = targets ? doc.targetName || t("ui.levels.own") : "";
    title.title = title.textContent;
    fit.textContent = t(far ? "ui.levels.onTargetFar" : "ui.levels.onTarget", { hit: judged.filter(({ grade }) => grade === "fine").length, total: judged.length, far });
    fit.hidden = !judged.length;
    clear.hidden = !targets;
    adopt.hidden = targets || !activeRows().some((row) => row.grams > 0);
    scaler.title = t(targets ? "ui.levels.scaleTargets" : "ui.levels.scaleDoses");
    scaler.hidden = !targets && !doc.rows.length;
  }

  const element = h("section", { class: "pane pane-nutrients", "aria-label": t("ui.mix.nutrients") },
    h("header", { class: "pane-head" }, h("h2", {}, t("ui.mix.nutrients")), title, h("span", { class: "spacer" }), fit),
    h("div", { class: "pane-tools" }, h("button", { type: "button", class: "btn", onClick: () => openLibrary("targets") }, t("ui.levels.openTargets")), scaler, h("span", { class: "spacer" }), adopt, clear),
    table);
  return { element, update };
}
