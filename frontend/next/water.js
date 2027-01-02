// Water analysis: rarely changed, so it lives in a side sheet instead of a page.
import * as api from "../app/api.js";
import { t } from "../i18n/runtime.js";
import { createLatestRequestGate } from "../request_gate.js";
import { NUTRIENTS, data, doc, edit, endMerge, loadWater, nutrientLabel, resolveWater, result, subscribe, waterName } from "./store.js";
import { confirmSheet, fill, formatMg, formula, h, openSheet, parseNumber, toast } from "./ui.js";

const FIELDS = [
  ["main", ["Ca", "Mg", "Na", "K", "HCO3", "SO4", "Cl", "NO3", "NH4"]],
  ["phosphorus", ["P", "PO4", "SiO2"]],
  ["trace", ["Fe", "Mn", "Cu", "Zn", "B", "Mo"]],
];

export function openWater() {
  let mmol = false;
  const inputs = new Map();
  const loading = createLatestRequestGate();
  const mass = (key) => (mmol && data.molar[key] ? data.molar[key] : 1);
  const show = (key) => { const value = (doc.water.mg[key] || 0) / mass(key); return value ? String(Number(value.toPrecision(4))) : ""; };

  const setValue = (key, mg, merge = `water:${key}`) => edit((draft) => {
    if (mg > 0) draft.water.mg[key] = mg; else delete draft.water.mg[key];
    draft.water.edited = true;
  }, { solve: true, merge });

  const select = h("select", { class: "field", "aria-label": t("ui.water.analysisAria"), onChange: async () => {
    const filename = select.value;
    if (!filename) return;
    const version = loading.reserve();
    try {
      const { ro } = doc.water;
      const water = await loadWater(filename);
      if (!loading.isCurrent(version)) return;
      edit((draft) => { draft.water = { ...water, ro: water.ro || ro }; }, { solve: true });
      api.persistPreferences({ last_water_profile: filename }).catch(() => {});
      refresh();
    } catch (error) { if (loading.isCurrent(version)) toast(error.message, { error: true }); }
  } });
  const fillSelect = () => {
    select.replaceChildren(h("option", { value: "" }, doc.water.profile ? t("ui.water.choose") : waterName()),
      ...data.waters.map((water) => h("option", { value: water.filename }, String(water.name || water.filename))));
    select.value = doc.water.profile;
  };

  const roRange = h("input", { type: "range", min: 0, max: 100, step: 1, "aria-label": t("ui.water.ro"), onInput: () => setRo(Number(roRange.value)), onChange: endMerge });
  const roInput = h("input", { type: "text", inputmode: "decimal", class: "field", "aria-label": t("ui.water.roPercent"), onInput: () => { const value = parseNumber(roInput.value || "0"); if (value !== null && value <= 100) setRo(value); }, onBlur: () => { endMerge(); refresh(); } });
  const roNote = h("p", { class: "muted" });
  function setRo(value) {
    edit((draft) => { draft.water.ro = value; }, { solve: true, merge: "ro" });
    refresh();
  }

  const field = (key) => {
    const input = h("input", {
      type: "text", inputmode: "decimal", class: "field", placeholder: "0", "aria-label": key, onFocus: () => input.select(),
      onInput: () => { const value = input.value.trim() ? parseNumber(input.value) : 0; if (value !== null) setValue(key, value * mass(key)); },
      onBlur: () => { endMerge(); refresh(); },
    });
    inputs.set(key, input);
    return h("label", { class: "water-field" }, h("span", {}, formula(key)), input);
  };

  const reported = h("input", { type: "text", inputmode: "decimal", class: "field", placeholder: "0", "aria-label": t("ui.water.reportedValue") });
  const reportedAs = h("select", { class: "field", "aria-label": t("ui.water.reportedAs") },
    [["KH", "°dKH"], ["CaCO3", "mg/L CaCO3"], ["CO3", "mg/L CO3"], ["S", "mg/L S"]].map(([key, label]) => h("option", { value: key }, label)));
  const convert = () => {
    const value = parseNumber(reported.value);
    if (!value) { reported.focus(); return; }
    edit((draft) => {
      draft.water.mg = resolveWater({ ...draft.water.mg, [reportedAs.value]: value });
      draft.water.edited = true;
    }, { solve: true });
    reported.value = "";
    refresh();
    toast(t({ KH: "ui.water.bicarbonateReplaced", CaCO3: "ui.water.bicarbonateReplaced", CO3: "ui.water.bicarbonateAdded", S: "ui.water.sulfateReplaced" }[reportedAs.value]));
  };

  const name = h("input", { type: "text", class: "field", placeholder: t("ui.water.nameLabel"), "aria-label": t("ui.water.nameLabel") });
  async function save() {
    const title = name.value.trim();
    if (!title) { name.focus(); return; }
    const existing = data.waters.find((water) => String(water.name) === title);
    if (existing && !await confirmSheet(t("ui.water.replaceTitle"), t("ui.water.exists", { name: title }), t("ui.replace"))) return;
    try {
      const saved = await api.saveWaterProfileData({ name: title, source: "", mg_per_l: doc.water.mg, osmosis_percent: doc.water.ro }, t("errors.saveFailed"));
      data.waters = await api.fetchWaterProfiles(t("errors.loadWaterProfiles"));
      edit((draft) => { Object.assign(draft.water, { profile: saved.filename, name: title, edited: false }); }, { calculate: false });
      refresh();
      toast(t("ui.water.saved"));
    } catch (error) { toast(error.message, { error: true }); }
  }

  const unitToggle = h("input", { type: "checkbox", onChange: () => { mmol = unitToggle.checked; refresh(); } });

  function refresh() {
    fillSelect();
    inputs.forEach((input, key) => { if (document.activeElement !== input) input.value = show(key); });
    if (document.activeElement !== roInput) roInput.value = String(Number(doc.water.ro.toFixed(2)));
    roRange.value = doc.water.ro;
    const source = 100 - doc.water.ro;
    roNote.textContent = doc.water.ro > 0 ? t("ui.water.roNote", { percent: Number(source.toFixed(1)) }) : t("ui.water.fullNote");
    if (document.activeElement !== name) name.value = doc.water.profile ? doc.water.name : "";
  }

  /** What is left of the analysis after RO, in the finished batch. */
  const reaches = h("div", { class: "stacked water-result" });
  function showResult() {
    const { calc } = result;
    if (!calc) return;
    const values = NUTRIENTS.filter(({ group }) => group !== "nform").map((nutrient) => [nutrient, calc.water_elements_mg_per_l[nutrient.key] || 0]).filter(([, value]) => value > 0);
    fill(reaches, h("h3", {}, t("ui.water.reaches")), values.length
      ? [h("p", { class: "muted" }, t("ui.water.reachesNote", { ec: calc.ec_water.ec_mS_per_cm["25.0"].toFixed(2) })),
        h("dl", { class: "water-values" }, values.map(([nutrient, value]) => h("div", {}, h("dt", {}, formula(nutrientLabel(nutrient))), h("dd", {}, formatMg(value)))))]
      : h("p", { class: "muted" }, t("ui.water.reachesNothing")));
  }
  const unsubscribe = subscribe((reason) => { if (reason === "result") showResult(); });
  showResult();

  openSheet({
    title: t("ui.top.water"), side: true, onClose: unsubscribe,
    body: h("div", { class: "stack" },
      h("label", { class: "stacked" }, t("ui.water.analysis"), select),
      h("div", { class: "stacked" }, h("span", {}, t("ui.water.ro")), h("div", { class: "ro" }, roRange, h("span", { class: "dose-wrap" }, roInput, h("span", { class: "unit" }, "%"))), roNote),
      h("div", { class: "row-between" }, h("h3", {}, t("ui.water.tap")), h("label", { class: "check" }, unitToggle, "mmol/L")),
      FIELDS.map(([label, keys]) => h("fieldset", { class: "water-grid" }, h("legend", {}, t(`ui.water.${label}`)), keys.map(field))),
      h("div", { class: "stacked" }, h("span", {}, t("ui.water.reported")), h("div", { class: "inline" }, reported, reportedAs, h("button", { type: "button", class: "btn", onClick: convert }, t("ui.water.convert")))),
      reaches),
    footer: [name, h("button", { type: "button", class: "btn btn-main", onClick: save }, t("ui.water.save"))],
  });
  refresh();
}
