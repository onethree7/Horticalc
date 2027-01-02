import * as api from "../app/api.js";
import { FALLBACK_UI_SCALES } from "../app/constants.js";
import { AUTOMATIC_MODEL, NNLS_TUNING_MODEL, PRECISION_MODEL, solverModelLabel } from "../app/solver_presentation.js";
import { storageGet, storageSet } from "../app/storage.js";
import * as i18n from "../i18n/runtime.js";
import { platform } from "./platform.js";
import { NUTRIENTS, data, doc, edit, nutrientLabel, session, units } from "./store.js";
import { confirmSheet, fill, formula, h, openSheet, parseNumber, toast } from "./ui.js";

const { t } = i18n;
export const THEME_KEY = "horticalc.next.theme";
export const SCALE_KEY = "horticalc.next.scale";
const THEMES = ["system", "light", "dark", "contrast", "vt"];
/** Where a theme chosen in the classic interface leads. All others are dark. */
const CLASSIC_THEMES = { "horticalc-light": "light", "solarized-light": "light", "windows-95": "light", "high-contrast": "contrast", "vt-green": "vt" };

export function applyTheme(theme) {
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

/** The desktop window has no browser zoom, so the interface scales itself. */
export function applyScale(percent) {
  const scale = (Number(percent) || 100) / 100;
  document.documentElement.style.zoom = String(scale);
  document.documentElement.style.setProperty("--scale", String(scale));
}

const save = (changes) => api.persistPreferences(changes).then((preferences) => { data.preferences = preferences; }).catch((error) => toast(error.message, { error: true }));

function setTheme(theme) {
  storageSet(THEME_KEY, theme);
  applyTheme(theme);
}
function setScale(percent) {
  storageSet(SCALE_KEY, percent);
  applyScale(percent);
}

/** Preferences outlive the browser storage, which depends on the local port. */
export function adoptAppearance({ appearance, theme, ui_scale: scale }) {
  const fromClassic = theme && (CLASSIC_THEMES[theme] || "dark");
  const wanted = [appearance, storageGet(THEME_KEY, null), fromClassic].find((entry) => THEMES.includes(entry));
  if (wanted) setTheme(wanted);
  if (FALLBACK_UI_SCALES.includes(scale)) setScale(scale);
}

export function stepScale(direction) {
  const current = storageGet(SCALE_KEY, 100);
  const sizes = direction === 0 ? [100] : FALLBACK_UI_SCALES.filter((size) => (direction > 0 ? size > current : size < current));
  if (!sizes.length) return;
  const next = direction > 0 ? sizes[0] : sizes.at(-1);
  setScale(next);
  save({ ui_scale: next });
}

function choice(label, options, value, onChange, props = {}) {
  const select = h("select", { class: "field", ...props, onChange: () => onChange(select.value) }, options.map(([key, text]) => h("option", { value: key }, text)));
  select.value = value;
  return h("label", { class: "setting" }, h("span", {}, label), select);
}

function historyLimit() {
  const kept = () => String(data.preferences.solver_history_limit ?? 1000);
  const limit = h("input", { type: "text", inputmode: "numeric", class: "field", value: kept(), onChange: async () => {
    const value = Number(limit.value);
    if (!limit.value.trim() || !Number.isInteger(value) || value < 0 || value > 10000) { limit.value = kept(); toast(t("ui.settings.historyRange"), { error: true }); return; }
    if (value === 0 && !await confirmSheet(t("ui.settings.historyClearTitle"), t("history.confirmDisable"), t("ui.delete"))) { limit.value = kept(); return; }
    await save({ solver_history_limit: value });
    limit.value = kept();
  } });
  return h("label", { class: "setting" }, h("span", {}, t("ui.settings.history")), limit);
}

async function clearHistory() {
  if (!await confirmSheet(t("ui.settings.historyClearTitle"), t("ui.settings.historyClearText"), t("ui.delete"))) return;
  try {
    await api.clearSolverHistory(t("errors.clearSolverHistory"));
    toast(t("ui.settings.historyCleared"));
  } catch (error) { toast(error.message, { error: true }); }
}

export function openSettings() {
  const refresh = () => edit(() => {}, { calculate: false });
  const unitOptions = (list) => list.map((unit) => [unit.key, `${t(`ui.unit.${unit.key}`)} (${unit.symbol})`]);
  const control = t("ui.settings.keyCtrl");
  const keys = [[`${control} Enter`, "ui.mix.solve"], [`${control} Z`, "ui.undo"], [`${control} O`, "ui.open"], [`${control} S`, "ui.save"], ["/", "ui.mix.add"], [t("ui.settings.keyArrows"), "ui.settings.keyMove"]];
  const { close } = openSheet({
    title: t("ui.settings"), side: true,
    body: h("div", { class: "stack" },
      platform.guide && h("a", { class: "btn guide-button", href: platform.guide, target: "_blank", rel: "noopener" }, t("ui.openGuide")),
      choice(t("ui.settings.language"), i18n.supportedLocales.map((locale) => [locale, t(`language.${locale}`)]), i18n.getLocale(), (value) => {
        close();
        i18n.setLocale(value);
        save({ locale: value });
        openSettings();
        document.querySelector("dialog[open] #locale")?.focus();
      }, { id: "locale" }),
      choice(t("ui.settings.appearance"), THEMES.map((theme) => [theme, theme === "vt" ? t("theme.vtGreen") : t(`ui.settings.${theme}`)]), storageGet(THEME_KEY, "system"), (value) => { setTheme(value); save({ appearance: value }); }),
      choice(t("ui.settings.size"), FALLBACK_UI_SCALES.map((size) => [String(size), `${size} %`]), String(storageGet(SCALE_KEY, 100)), (value) => { setScale(Number(value)); save({ ui_scale: Number(value) }); }),
      choice(t("ui.top.batchVolume"), unitOptions(units.volumeUnits), units.volumeUnit, (value) => { units.setVolumeUnit(value); save({ volume_unit: value }); refresh(); }),
      choice(t("ui.settings.solidDoses"), unitOptions(units.massUnits), units.solidDoseUnit, (value) => { units.setSolidDoseUnit(value); save({ solid_dose_unit: value }); refresh(); }),
      choice(t("ui.settings.liquidDoses"), unitOptions(units.liquidVolumeUnits), units.liquidDoseUnit, (value) => { units.setLiquidDoseUnit(value); save({ liquid_dose_unit: value }); refresh(); }),
      historyLimit(),
      h("p", { class: "muted" }, t("ui.settings.historyNote")),
      h("button", { type: "button", class: "btn settings-clear", onClick: clearHistory }, t("ui.settings.historyClear")),
      platform.settingsSection(),
      h("h3", {}, t("ui.settings.keyboard")),
      h("dl", { class: "keys" }, keys.map(([key, text]) => h("div", {}, h("dt", {}, key), h("dd", {}, t(text))))),
      h("p", { class: "muted" }, `${["Horticalc", platform.edition, data.version].filter(Boolean).join(" ")}. `, platform.classicInterface ? h("a", { href: "/" }, t("ui.settings.classic")) : `${platform.stage && `${platform.stage}. `}GPL-3.0-or-later.`)),
  });
}

const MODEL_HINTS = {
  [AUTOMATIC_MODEL]: "solver.modelAutomaticHint", [PRECISION_MODEL]: "solver.modelPrecisionHint", [NNLS_TUNING_MODEL]: "solver.modelNnlsTuningHint",
};
// Settings of the NNLS + tuning model. The other models have their own fields.
const CONFIG_LABELS = {
  relative_weighting: "solver.config.relativeWeighting", overshoot_penalty: "solver.config.overshootPenalty", irls_max_outer_iter: "solver.irlsIterations",
  scale_eps_mg_per_l: "solver.config.scaleEpsilon", singleton_supplier_enabled: "solver.config.singletonOvershootPass", singleton_share_threshold: "solver.config.singletonShare",
  singleton_max_regress_pp: "solver.config.singletonMaxRegress", singleton_underfill_enabled: "solver.config.singletonUnderfillPass",
  singleton_underfill_share_threshold: "solver.config.underfillShare", singleton_underfill_max_iter: "solver.config.underfillMaxIter",
  n_total_governor_enabled: "solver.config.nTotalGovernor", n_total_governor_weight: "solver.config.nGovernorWeight",
};

export function openSolverSettings() {
  const definitions = new Map(data.solverDefinitions.map((definition) => [definition.key, definition]));
  const value = (key) => session.solverConfig[key] ?? definitions.get(key)?.default;
  const body = h("div", { class: "stack" });

  function change(next) {
    session.solverConfig = { ...session.solverConfig, ...next };
    save({ solver_config: session.solverConfig });
    edit(() => {}, { solve: true, merge: "solver-config" });
  }
  const set = (key, next) => change({ [key]: next });
  /** Elements that saved targets or settings leave out of the solution. */
  const leftOut = () => value("ignored_elements") || [];
  const without = (key) => ({ ignored_elements: leftOut().filter((entry) => entry !== key) });
  const check = (label, checked, onChange) => h("label", { class: "check" }, h("input", { type: "checkbox", checked, onChange: (event) => onChange(event.target.checked) }), label);

  function numberField(key, label = t(CONFIG_LABELS[key])) {
    const definition = definitions.get(key);
    const input = h("input", { type: "text", inputmode: "decimal", class: "field", value: String(value(key)), onChange: () => {
      let number = parseNumber(input.value);
      if (number === null || (definition.exclusive_minimum !== undefined && number <= definition.exclusive_minimum)) number = definition.default;
      if (definition.type === "integer") number = Math.round(number);
      if (definition.minimum !== undefined) number = Math.max(definition.minimum, number);
      if (definition.maximum !== undefined) number = Math.min(definition.maximum, number);
      input.value = String(number);
      set(key, number);
    } });
    return h("label", { class: "setting" }, h("span", {}, label), input);
  }

  function priorities() {
    /** An element that is left out counts as 0 on both sides until one of them is changed. */
    const current = (key) => (leftOut().includes(key) ? { under: 0, over: 0 } : { under: 3, over: 3, ...value("target_priorities")?.[key] });
    const select = (key, side) => {
      const field = h("select", { class: "field", "aria-label": t(`solver.priority.${side}Aria`, { element: key }), onChange: () => {
        change({ target_priorities: { ...value("target_priorities"), [key]: { ...current(key), [side]: Number(field.value) } }, ...without(key) });
      } }, [1, 2, 3, 4, 0].map((level) => h("option", { value: level }, level ? t(`solver.priority.level${level}`) : t("solver.priority.reportOnly"))));
      field.value = String(current(key)[side]);
      return field;
    };
    return h("div", { class: "priorities" }, h("span", {}), h("span", { class: "metric-label" }, t("solver.priority.under")), h("span", { class: "metric-label" }, t("solver.priority.over")),
      NUTRIENTS.filter(({ key }) => !["Na", "Cl"].includes(key)).map(({ key, label }) => [h("span", {}, formula(nutrientLabel({ key, label }))), select(key, "under"), select(key, "over")]));
  }

  /** Only precision has priorities. The other models need a way to take an element back in. */
  const leftOutChecks = () => NUTRIENTS.filter(({ key }) => leftOut().includes(key)).map((nutrient) =>
    check(formula(`${nutrientLabel(nutrient)}: ${t("solver.priority.reportOnly")}`), true, () => { change(without(nutrient.key)); render(); }));

  function ammoniumLimit() {
    const limits = value("concentration_limits") || {};
    const input = h("input", { type: "text", inputmode: "decimal", class: "field", placeholder: t("ui.solver.none"), value: limits.N_NH4 ?? "", onChange: () => {
      const limit = parseNumber(input.value);
      const next = { ...value("concentration_limits") };
      if (limit === null) delete next.N_NH4; else next.N_NH4 = limit;
      set("concentration_limits", next);
      input.value = limit === null ? "" : String(limit);
    } });
    return h("label", { class: "setting" }, h("span", {}, formula(t("ui.solver.ammoniumLimit"))), input);
  }

  function render() {
    const model = value("solver_model");
    const nitrogen = () => choice(t("ui.solver.nitrogen"), [["n_total_only", t("ui.solver.nitrogenTotal")], ["n_forms_only", t("ui.solver.nitrogenForms")], ["as_targets", t("ui.solver.nitrogenAll")]], value("nitrogen_objective_mode"), (next) => set("nitrogen_objective_mode", next));
    fill(body,
      h("div", { class: "radios", role: "radiogroup", "aria-label": t("ui.solver.model") }, (definitions.get("solver_model")?.choices || []).map((key) => h("label", { class: "radio" },
        h("input", { type: "radio", name: "solver-model", checked: model === key, onChange: () => { set("solver_model", key); render(); } }),
        h("span", {}, h("b", {}, solverModelLabel(key, t)), h("small", {}, MODEL_HINTS[key] && t(MODEL_HINTS[key])))))),
      check(t("ui.solver.urea"), doc.urea, (checked) => edit((draft) => { draft.urea = checked; }, { solve: true })),
      model !== PRECISION_MODEL && leftOutChecks(),
      model === NNLS_TUNING_MODEL && [
        nitrogen(),
        check(t("ui.solver.sulfur"), value("s_objective_enabled"), (checked) => set("s_objective_enabled", checked)),
        h("details", { class: "advanced" }, h("summary", {}, t("ui.solver.fineTuning")), h("div", { class: "stack" }, [...definitions.values()].filter(({ key }) => CONFIG_LABELS[key]).map(({ key, type }) =>
          (type === "boolean" ? check(t(CONFIG_LABELS[key]), value(key), (checked) => set(key, checked)) : numberField(key))))),
      ],
      model === PRECISION_MODEL && [
        nitrogen(),
        numberField("dose_step", t("ui.solver.doseStep")),
        numberField("hit_tolerance_percent", t("ui.solver.hitTolerance")),
        ammoniumLimit(),
        h("div", { class: "stacked" }, h("h3", {}, t("ui.solver.priorities")), h("p", { class: "muted" }, t("solver.priority.legend"))), priorities(),
      ],
    );
  }
  render();
  openSheet({
    title: t("ui.solver.title"), side: true, body,
    footer: h("button", { type: "button", class: "btn", onClick: () => { session.solverConfig = {}; save({ solver_config: {} }); edit(() => {}, { solve: true }); render(); toast(t("ui.solver.reset")); } }, t("ui.resetDefaults")),
  });
}
