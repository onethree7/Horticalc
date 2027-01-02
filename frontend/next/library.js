// Everything that can be opened or saved: recipes, targets, and past solver runs.
import * as api from "../app/api.js";
import { nutrientSolutionHasSetup } from "../app/solver_payload.js";
import { getLocale, t } from "../i18n/runtime.js";
import { createLatestRequestGate } from "../request_gate.js";
import { confirmSheet, h, icon, iconButton, matchesAll, openSheet, toast } from "./ui.js";
import { NUTRIENTS, activeRows, adoptSolverConfig, data, doc, edit, hasTargets, loadWater, replaceDoc, session } from "./store.js";

const PAGE = 120;
const yml = (name) => (name.endsWith(".yml") ? name : `${name}.yml`);
const positive = (values = {}) => Object.fromEntries(NUTRIENTS.map(({ key }) => [key, Number(values[key]) || 0]).filter(([, value]) => value > 0));

function poolRows(fertilizers, allowed = [], fixed = {}) {
  const doses = new Map();
  fertilizers.forEach(({ name, grams }) => { if (name) doses.set(name, (doses.get(name) || 0) + (Number(grams) || 0)); });
  // "Every product allowed" is not a pool worth listing.
  if (allowed.length <= 40) allowed.forEach((name) => { if (!doses.has(name)) doses.set(name, 0); });
  return [...doses].map(([name, grams]) => ({ name, grams, mode: fixed[name] > 0 ? "lock" : "auto" }));
}

/* Each of these loads an entry and returns the step that puts it into the mix. */

async function openRecipe({ filename }) {
  const recipe = await api.fetchRecipeData(filename, t("errors.loadRecipe"));
  const changes = {
    name: recipe.name || "", file: filename, liters: Number(recipe.liters) || 10, urea: Boolean(recipe.urea_as_nh4), solved: false,
    rows: poolRows(recipe.fertilizers || [], recipe.fertilizers_allowed), stock: recipe.stock_solution || null, targets: {}, targetName: "",
  };
  const stockWater = recipe.stock_solution?.source_water;
  if (stockWater) changes.water = { profile: "", name: t("ui.library.fromRecipe"), mg: stockWater.mg_per_l || {}, ro: stockWater.osmosis_percent || 0, edited: false };
  else if (recipe.water_profile) changes.water = await loadWater(yml(recipe.water_profile));
  if (changes.water && Number.isFinite(recipe.osmosis_percent) && !stockWater) changes.water.ro = recipe.osmosis_percent;
  return () => replaceDoc(changes);
}

async function openTarget({ filename }) {
  const target = await api.fetchNutrientSolutionData(filename, t("errors.loadNutrientSolution"));
  return () => applyTarget(target);
}

function applyTarget(target) {
  edit((draft) => {
    draft.targets = positive(target.targets_mg_per_l || target.targets);
    draft.targetName = target.name || "";
  }, { solve: true });
  if (!nutrientSolutionHasSetup(target)) return;
  toast(t("ui.library.hasSetup"), { action: t("ui.library.loadSetup"), onAction: async () => {
    try {
      const water = target.water_profile ? await loadWater(yml(target.water_profile)) : window.structuredClone(doc.water);
      if (Number.isFinite(target.osmosis_percent)) water.ro = target.osmosis_percent;
      adoptSolverConfig(target.solver_config);
      replaceDoc({
        water, liters: Number(target.liters) || doc.liters, urea: Boolean(target.urea_as_nh4), solved: false,
        rows: poolRows(Object.entries(target.fixed_grams || {}).map(([name, grams]) => ({ name, grams })), target.fertilizers_allowed || [], target.fixed_grams),
      });
    } catch (error) { toast(error.message, { error: true }); }
  } });
}

async function openRun({ id }) {
  const { setup, result: solved, created_at: created } = await api.fetchSolverHistoryEntry(id, t("errors.loadSolverHistoryEntry"));
  return () => {
    adoptSolverConfig(setup.solver_config, { replace: true });
    replaceDoc({
      name: "", file: "", liters: setup.liters, targets: positive(setup.targets), targetName: t("ui.library.runFrom", { date: new Date(created).toLocaleDateString(getLocale(), { dateStyle: "medium" }) }), urea: Boolean(setup.urea_as_nh4), solved: true, stock: null,
      water: { profile: "", name: t("ui.library.fromRun"), mg: setup.water_profile?.mg_per_l || {}, ro: setup.water_profile?.osmosis_percent || 0, edited: false },
      rows: poolRows(solved.fertilizers, setup.fertilizers_allowed, setup.fixed_grams),
    }, solved);
  };
}

const favoriteKey = { recipes: "favorite_recipes", targets: "favorite_nutrient_solutions" };

const SOURCES = {
  recipes: { load: async () => data.recipes, open: openRecipe, remove: api.deleteRecipeData, refresh: async () => { data.recipes = await api.fetchRecipes(t("errors.loadRecipes")); } },
  targets: { load: async () => data.targets, open: openTarget, remove: api.deleteNutrientSolutionData, refresh: async () => { data.targets = await api.fetchNutrientSolutions(t("errors.loadNutrientSolutions")); } },
  runs: { load: async () => (await api.fetchSolverHistory(t("errors.loadSolverHistory"))).entries, open: openRun },
};

function runText(run) {
  const macros = ["N_total", "N_NO3", "P", "K", "Ca", "Mg"].filter((key) => run.targets_mg_per_l[key] > 0 && !(key === "N_NO3" && run.targets_mg_per_l.N_total > 0));
  return {
    title: macros.map((key) => `${{ N_total: "N", N_NO3: "NO3-N" }[key] || key} ${Number(run.targets_mg_per_l[key].toPrecision(4))}`).join(", ") || t("ui.library.noMacro"),
    note: `${new Date(run.created_at).toLocaleString(getLocale(), { dateStyle: "medium", timeStyle: "short" })}, ${Number(run.liters.toFixed(1))} L, ${t("ui.library.products", { count: run.fertilizer_count })}`,
    search: `${macros.map((key) => `${{ N_total: "N" }[key] || key}${run.targets_mg_per_l[key]}`).join(" ")} ${new Date(run.created_at).toLocaleString(getLocale(), { dateStyle: "medium" })} ${run.liters}L`,
  };
}

export function openLibrary(initial = "recipes") {
  let kind = initial;
  let items = [];
  let limit = PAGE;
  // The last choice counts, however long an earlier one takes to load. Closing cancels it.
  const opening = createLatestRequestGate();
  const search = h("input", { type: "search", class: "field", "aria-label": t("ui.library.search"), autocomplete: "off", onInput: () => { limit = PAGE; render(); },
    onKeydown: (event) => { if (event.key === "Enter") list.querySelector(".lib-open")?.click(); if (event.key === "ArrowDown") { event.preventDefault(); list.querySelector(".lib-open")?.focus(); } } });
  const list = h("ul", { class: "lib-list", onKeydown: (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const buttons = [...list.querySelectorAll(".lib-open")];
    const next = buttons[buttons.indexOf(document.activeElement) + (event.key === "ArrowDown" ? 1 : -1)];
    (next || search).focus();
  } });
  const tabs = h("div", { class: "segments", role: "tablist" }, Object.keys(SOURCES).map((key) =>
    h("button", { type: "button", role: "tab", "data-kind": key, onClick: () => switchTo(key) }, t(`ui.library.${key}`))));
  const { close } = openSheet({ title: t("ui.open"), body: [tabs, search, list], wide: true, onClose: opening.invalidate });

  const favorites = () => new Set(data.preferences[favoriteKey[kind]] || []);
  const isStarred = (item) => (kind === "runs" ? item.pinned : favorites().has(item.filename));

  async function toggleStar(item) {
    try {
      if (kind === "runs") {
        await api.setSolverHistoryPinned(item.id, !item.pinned, t("errors.pinSolverHistory"));
        item.pinned = !item.pinned;
      } else {
        const next = favorites();
        if (!next.delete(item.filename)) next.add(item.filename);
        data.preferences = await api.persistPreferences({ [favoriteKey[kind]]: [...next] });
      }
      render();
    } catch (error) { toast(error.message, { error: true }); }
  }

  async function remove(item) {
    if (!await confirmSheet(t("ui.library.deleteTitle"), t("ui.library.deleteText", { name: item.name }), t("ui.delete"))) return;
    try {
      await SOURCES[kind].remove(item.filename, t("errors.deleteProfileFailed"));
      await SOURCES[kind].refresh();
      switchTo(kind);
    } catch (error) { toast(error.message, { error: true }); }
  }

  async function open(item) {
    const version = opening.reserve();
    try {
      const apply = await SOURCES[kind].open(item);
      if (!opening.isCurrent(version)) return;
      apply();
      close();
    } catch (error) { if (opening.isCurrent(version)) toast(error.message, { error: true }); }
  }

  function render() {
    const query = search.value.trim();
    const found = items.map((item) => ({ item, text: kind === "runs" ? runText(item) : { title: String(item.name), note: item.deletable ? t("ui.library.yours") : "", search: `${item.name} ${item.filename}` } }))
      .filter(({ text }) => matchesAll(text.search, query));
    const rank = ({ item }) => (isStarred(item) ? 0 : item.deletable ? 1 : 2);
    found.sort((left, right) => rank(left) - rank(right));
    list.replaceChildren(...found.slice(0, limit).map(({ item, text }) => {
      const starred = isStarred(item);
      return h("li", {},
        h("button", { type: "button", class: "lib-open", onClick: () => open(item) }, h("span", {}, text.title), text.note && h("small", {}, text.note)),
        item.deletable && iconButton("close", t("ui.library.deleteOf", { name: item.name }), () => remove(item)),
        h("button", { type: "button", class: `icon-btn star${starred ? " is-on" : ""}`, "aria-pressed": String(starred), "aria-label": t(starred ? "ui.library.unstar" : "ui.library.star"), title: t(starred ? "ui.library.unstar" : "ui.library.star"), onClick: () => toggleStar(item) }, icon("star")));
    }));
    if (!found.length) list.append(h("li", { class: "picker-empty" }, query ? t("ui.library.noMatch", { query }) : t("ui.library.empty")));
    if (found.length > limit) list.append(h("li", {}, h("button", { type: "button", class: "text-btn", onClick: () => { limit += PAGE * 3; render(); } }, t("ui.showMore", { count: found.length - limit }))));
  }

  async function switchTo(next) {
    kind = next;
    limit = PAGE;
    search.value = "";
    search.placeholder = t(`ui.library.${kind}Hint`);
    tabs.querySelectorAll("button").forEach((tab) => tab.setAttribute("aria-selected", String(tab.dataset.kind === kind)));
    try { items = await SOURCES[kind].load(); } catch (error) { items = []; toast(error.message, { error: true }); }
    if (kind === next) render();
  }
  switchTo(initial);
  if (window.matchMedia("(pointer: fine)").matches) search.focus();
}

export function openSave() {
  let kind = "recipe";
  const name = h("input", { type: "text", class: "field", value: doc.name, "aria-label": t("ui.name"), placeholder: t("ui.name") });
  const setup = h("input", { type: "checkbox", checked: false });
  const note = h("p", { class: "muted" });
  const setupRow = h("label", { class: "check" }, setup, t("ui.save.setup"));
  const kinds = h("div", { class: "segments" }, [["recipe", t("ui.save.recipe")], ["target", t("ui.save.targets")]].map(([key, label]) =>
    h("button", { type: "button", "data-kind": key, disabled: key === "target" && !hasTargets(), onClick: () => { kind = key; render(); } }, label)));

  function render() {
    kinds.querySelectorAll("button").forEach((button) => button.setAttribute("aria-selected", String(button.dataset.kind === kind)));
    setupRow.hidden = kind !== "target";
    const looseWater = !doc.water.profile || doc.water.edited;
    note.textContent = kind === "recipe"
      ? `${t("ui.save.recipeNote")} ${looseWater ? t("ui.save.looseWater") : t("ui.save.usesWater", { name: doc.water.name })}`
      : t("ui.save.targetNote");
    note.classList.toggle("warn", kind === "recipe" && looseWater && Object.values(doc.water.mg).some((value) => value > 0));
  }

  async function saveRecipe(title) {
    const existing = data.recipes.find((recipe) => String(recipe.name) === title);
    if (existing && !await confirmSheet(t("ui.save.replaceRecipe"), t("ui.save.recipeExists", { name: title }), t("ui.replace"))) return false;
    const payload = {
      name: title, liters: doc.liters, urea_as_nh4: doc.urea, osmosis_percent: doc.water.ro,
      fertilizers: activeRows().filter((row) => row.grams > 0).map(({ name: product, grams }) => ({ name: product, grams })),
      fertilizers_allowed: activeRows().map((row) => row.name),
    };
    if (doc.water.profile && !doc.water.edited) payload.water_profile = doc.water.profile.replace(/\.yml$/, "");
    if (doc.stock) payload.stock_solution = { ...doc.stock, source_water: { mg_per_l: doc.water.mg, osmosis_percent: doc.water.ro } };
    await api.saveRecipeData(payload, t("errors.saveRecipeFailed"));
    data.recipes = await api.fetchRecipes(t("errors.loadRecipes"));
    return true;
  }

  async function saveTarget(title) {
    const payload = { name: title, source: "Horticalc UI", targets_mg_per_l: doc.targets };
    if (setup.checked) {
      if (!doc.water.profile || doc.water.edited) throw new Error(t("ui.save.waterFirst"));
      Object.assign(payload, {
        liters: doc.liters, water_profile: doc.water.profile.replace(/\.yml$/, ""), osmosis_percent: doc.water.ro, urea_as_nh4: doc.urea,
        fertilizers_allowed: activeRows().map((row) => row.name), solver_config: session.solverConfig,
        fixed_grams: Object.fromEntries(activeRows().filter((row) => row.mode === "lock" && row.grams > 0).map((row) => [row.name, row.grams])),
      });
    }
    try {
      await api.saveNutrientSolutionData(payload, t("errors.saveNutrientSolutionFailed"));
    } catch (error) {
      if (error.status !== 409) throw error;
      const loses = error.detail?.has_solver_setup && !setup.checked;
      if (!await confirmSheet(t("ui.save.replaceTargets"), [t("ui.save.targetsExist", { name: error.detail?.name || title }), loses && t("ui.save.losesSetup")].filter(Boolean).join(" "), t("ui.replace"))) return false;
      await api.saveNutrientSolutionData({ ...payload, overwrite: true }, t("errors.saveNutrientSolutionFailed"));
    }
    data.targets = await api.fetchNutrientSolutions(t("errors.loadNutrientSolutions"));
    return true;
  }

  async function save(event) {
    event?.preventDefault();
    const title = name.value.trim();
    if (!title) { name.focus(); toast(t("ui.nameNeeded"), { error: true }); return; }
    try {
      if (!await (kind === "recipe" ? saveRecipe(title) : saveTarget(title))) return;
      edit((draft) => { if (kind === "recipe") draft.name = title; else draft.targetName = title; }, { calculate: false });
      close();
      toast(t(kind === "recipe" ? "ui.save.recipeDone" : "ui.save.targetsDone"));
    } catch (error) { toast(error.message, { error: true }); }
  }
  const form = h("form", { class: "stack", onSubmit: save }, kinds, name, setupRow, note);
  const { close } = openSheet({ title: t("ui.save"), body: form, footer: h("button", { type: "button", class: "btn btn-main", onClick: save }, t("ui.save")) });
  render();
  name.focus();
  name.select();
}
