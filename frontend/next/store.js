// Application state, persistence, undo, and the calculate/solve cycle.
import * as api from "../app/api.js";
import { createLatestRequestGate } from "../request_gate.js";
import { storageGet, storageSet } from "../app/storage.js";
import { t } from "../i18n/runtime.js";
import { createUnitService } from "../app/units.js";
import { resolveWaterHelpers } from "../app/water_helpers.js";

const DRAFT_KEY = "horticalc.next.draft";
const LIVE_KEY = "horticalc.next.live";
export const NUTRIENTS = [
  { key: "N_total", label: "N total", group: "macro" },
  { key: "N_NO3", label: "NO3-N", group: "nform" },
  { key: "N_NH4", label: "NH4-N", group: "nform" },
  { key: "N_UREA", label: "Urea-N", group: "nform" },
  { key: "P", label: "P", group: "macro" },
  { key: "K", label: "K", group: "macro" },
  { key: "Ca", label: "Ca", group: "macro" },
  { key: "Mg", label: "Mg", group: "macro" },
  { key: "S", label: "S", group: "macro" },
  { key: "Fe", label: "Fe", group: "micro" },
  { key: "Mn", label: "Mn", group: "micro" },
  { key: "Cu", label: "Cu", group: "micro" },
  { key: "Zn", label: "Zn", group: "micro" },
  { key: "B", label: "B", group: "micro" },
  { key: "Mo", label: "Mo", group: "micro" },
  { key: "Si", label: "Si", group: "other" },
  { key: "Cl", label: "Cl", group: "other" },
  { key: "Na", label: "Na", group: "other" },
  { key: "HCO3", label: "HCO3", group: "other" },
];

/** Most names are formulas. Only total nitrogen and urea nitrogen contain a word. */
export const nutrientLabel = ({ key, label }) => (["N_total", "N_UREA"].includes(key) ? t(`ui.nutrient.${key}`) : label);

export const units = createUnitService();
export const data = {
  fertilizers: [], byName: new Map(), compKeys: [], molar: {}, recipes: [], targets: [], waters: [], usage: {},
  preferences: {}, solverDefinitions: [], version: "",
};

const emptyDoc = () => ({
  name: "", file: "", liters: 10, rows: [], targets: {}, targetName: "", urea: false, solved: false,
  water: { profile: "", name: "", mg: {}, ro: 0, edited: false },
  stock: null,
});

/** The document the user edits. Everything here is undoable. */
export let doc = emptyDoc();
/** Values derived from the document by the server. Never edited directly. */
export const result = { calc: null, solve: null, before: null, busy: false, error: "", stale: false };
export const session = { live: storageGet(LIVE_KEY, true), solverConfig: {} };

const listeners = new Set();
/** Returns the function that ends the subscription. */
export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const emit = (reason) => listeners.forEach((listener) => listener(reason));

const undoStack = [];
const gate = createLatestRequestGate();
let timer;

export const activeRows = () => doc.rows.filter((row) => row.mode !== "off" && data.byName.has(row.name));
export const hasTargets = () => Object.values(doc.targets).some((value) => value > 0);
export const canUndo = () => undoStack.length > 0;
export const waterName = () => doc.water.name || t("ui.water.none");
const clone = (value) => JSON.parse(JSON.stringify(value));

/**
 * Take over saved solver settings. Saved runs also hold internal keys that preferences reject.
 * replace: settings missing from the saved config use their defaults, so an old run solves as it did.
 */
export function adoptSolverConfig(config = {}, { replace = false } = {}) {
  const known = new Set(data.solverDefinitions.map((definition) => definition.key));
  session.solverConfig = { ...(replace ? {} : session.solverConfig), ...Object.fromEntries(Object.entries(config).filter(([key]) => known.has(key))) };
}

export function setLive(value) {
  session.live = value;
  storageSet(LIVE_KEY, value);
  if (value && result.stale) schedule(true);
  if (!value && schedule.solve) { schedule.solve = false; result.stale = true; }
  emit("live");
}

/**
 * Apply one user edit.
 * solve: the edit changes what the solver should answer, so solved doses follow it.
 * merge: keystrokes in one field collapse into a single undo step.
 */
export function edit(mutate, { solve = false, merge = "", calculate = true } = {}) {
  const top = undoStack.at(-1);
  if (!merge || top?.merge !== merge) {
    undoStack.push({ doc: clone(doc), merge });
    if (undoStack.length > 100) undoStack.shift();
  }
  mutate(doc);
  storageSet(DRAFT_KEY, doc);
  if (calculate) schedule(solve);
  emit("edit");
}
/** Close the current keystroke group so the next edit gets its own undo step. */
export function endMerge() {
  if (undoStack.length) undoStack.at(-1).merge = "";
}

export function undo() {
  const previous = undoStack.pop();
  if (!previous) return;
  doc = previous.doc;
  storageSet(DRAFT_KEY, doc);
  result.solve = null;
  result.stale = false;
  schedule(false);
  emit("replace");
}

export function replaceDoc(changes, solved = null) {
  undoStack.push({ doc: clone(doc), merge: "" });
  doc = { ...doc, ...changes };
  result.solve = solved;
  result.before = null;
  result.stale = false;
  storageSet(DRAFT_KEY, doc);
  schedule(false, 0);
  emit("replace");
}

export function calculationPayload() {
  return {
    liters: doc.liters,
    fertilizers: activeRows().filter((row) => row.grams > 0).map(({ name, grams }) => ({ name, grams })),
    water_mg_l: doc.water.mg,
    osmosis_percent: doc.water.ro,
    urea_as_nh4: doc.urea,
  };
}

function solvePayload(record) {
  const rows = activeRows();
  return {
    liters: doc.liters,
    targets: Object.fromEntries(NUTRIENTS.map(({ key }) => [key, doc.targets[key] || 0])),
    water_profile: { mg_per_l: doc.water.mg, osmosis_percent: doc.water.ro },
    fertilizers_allowed: rows.map((row) => row.name),
    fixed_grams: Object.fromEntries(rows.filter((row) => row.mode === "lock" && row.grams > 0).map((row) => [row.name, row.grams])),
    urea_as_nh4: doc.urea,
    solver_config: session.solverConfig,
    record_history: record,
  };
}

function schedule(solve, delay = 220) {
  const follow = solve && doc.solved && hasTargets();
  if (follow && !session.live) result.stale = true;
  clearTimeout(timer);
  // A pending solve must survive a later edit that only needs a recalculation.
  schedule.solve = (schedule.solve || false) || (follow && session.live);
  timer = setTimeout(() => run({ solve: schedule.solve }), delay);
}

export const solveNow = () => run({ solve: true, record: true });

async function run({ solve = false, record = false }) {
  clearTimeout(timer);
  schedule.solve = false;
  const version = gate.reserve();
  const before = result.calc && {
    doses: Object.fromEntries(activeRows().map((row) => [row.name, row.grams])),
    elements: result.calc.elements_mg_per_l,
    liters: result.calc.liters,
  };
  result.busy = true;
  result.error = "";
  emit("busy");
  try {
    if (solve) {
      const solved = await api.solve(solvePayload(record), t("errors.solveFailed"));
      if (!gate.isCurrent(version)) return;
      if (record && !doc.solved) undoStack.push({ doc: clone(doc), merge: "" });
      const doses = new Map(solved.fertilizers.map((entry) => [entry.name, entry.grams]));
      activeRows().forEach((row) => { if (row.mode !== "lock") row.grams = doses.get(row.name) || 0; });
      doc.solved = true;
      result.solve = solved;
      result.stale = false;
      result.before = before;
      storageSet(DRAFT_KEY, doc);
    }
    const calculation = await api.calculate(calculationPayload(), t("errors.calculateFailed"));
    if (!gate.isCurrent(version)) return;
    result.calc = calculation;
    if (record) emit("recorded");
  } catch (error) {
    if (!gate.isCurrent(version)) return;
    result.error = typeof error.detail === "object" ? t("ui.mix.checkValues") : error.message;
  } finally {
    if (gate.isCurrent(version)) {
      result.busy = false;
      emit("result");
    }
  }
}

export function setFertilizers(list) {
  data.fertilizers = [...list].sort((left, right) => left.name.localeCompare(right.name));
  data.byName = new Map(data.fertilizers.map((entry) => [entry.name, entry]));
  units.setFertilizers(data.fertilizers);
}

export function setVolume(liters) {
  edit((draft) => {
    const factor = liters / draft.liters;
    draft.rows.forEach((row) => { row.grams *= factor; });
    draft.liters = liters;
  }, { merge: "volume" });
}

const WATER_KEYS = ["NH4", "NO3", "PO4", "P", "K", "Ca", "Mg", "Na", "SO4", "S", "Fe", "Mn", "Cu", "Zn", "B", "Mo", "Cl", "HCO3", "CO3", "CaCO3", "KH", "SiO2"];
export const resolveWater = (values) => Object.fromEntries(
  Object.entries(resolveWaterHelpers(values, (key) => data.molar[key])).filter(([, value]) => value > 0),
);

export function waterFromProfile(profile, filename) {
  const source = profile.normalized_mg_per_l || profile.mg_per_l || {};
  const mg = Object.fromEntries(WATER_KEYS.map((key) => [key, Number(source[key]) || 0]));
  // Normalized profiles state the same phosphorus as P and as PO4.
  if (profile.normalized_mg_per_l) mg.PO4 = 0;
  return {
    profile: filename, name: String(profile.name || filename.replace(/\.yml$/, "")),
    mg: resolveWater(mg), ro: Number(profile.osmosis_percent) || 0, edited: false,
  };
}

export async function loadWater(filename) {
  return waterFromProfile(await api.fetchWaterProfileData(filename, t("errors.loadWaterProfile")), filename);
}

export async function start() {
  const [preferences, fertilizers, compKeys, molar, waters, recipes, targets, unitDefinitions, definitions, version] = await Promise.all([
    api.loadPreferences(), api.fetchFertilizers(t("errors.loadFertilizers")), api.fetchFertilizerCompKeys(t("errors.loadFertilizerSchema")),
    api.fetchMolarMasses(t("errors.loadMolarMasses")), api.fetchWaterProfiles(t("errors.loadWaterProfiles")),
    api.fetchRecipes(t("errors.loadRecipes")), api.fetchNutrientSolutions(t("errors.loadNutrientSolutions")),
    api.fetchUnitDefinitions(t("errors.loadUnitSchema")), api.fetchSolverConfigDefinitions(t("errors.loadSolverConfig")), api.fetchAppVersion(),
  ]);
  Object.assign(data, { preferences, compKeys, molar, waters, recipes, targets, version });
  data.solverDefinitions = definitions.filter((definition) => definition.ui !== false);
  units.configure(unitDefinitions);
  units.setVolumeUnit(preferences.volume_unit);
  units.setSolidDoseUnit(preferences.solid_dose_unit);
  units.setLiquidDoseUnit(preferences.liquid_dose_unit);
  setFertilizers(fertilizers);
  data.usage = await api.getJson("/fertilizers/usage", "").catch(() => ({}));
  adoptSolverConfig(preferences.solver_config);

  const draft = storageGet(DRAFT_KEY, null);
  if (draft?.rows && draft?.water) {
    doc = { ...emptyDoc(), ...draft };
  } else {
    doc = emptyDoc();
    doc.liters = Number(preferences.default_liters) > 0 ? Number(preferences.default_liters) : 10;
    try { doc.water = await loadWater(preferences.last_water_profile || "default.yml"); } catch { /* Start without water. */ }
  }
  await run({});
}
