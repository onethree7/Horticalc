// The fertilizer catalog: a searchable list with one readable form per product, or a table for many.
import * as api from "../app/api.js";
import { t } from "../i18n/runtime.js";
import { COMPOSITION_LABELS, createCatalogTable, percent } from "./catalog_table.js";
import { data, doc, edit, setFertilizers } from "./store.js";
import { matchesProduct } from "./substances.js";
import { compositionText, confirmSheet, describedName, fill, formula, h, parseNumber, toast } from "./ui.js";

const GROUPS = [["nitrogen", ["NO3", "NH4", "UREA"]], ["macro", ["P2O5", "K2O", "CaO", "MgO", "SO4"]], ["trace", ["Fe", "Mn", "Cu", "Zn", "B", "Mo"]], ["other", ["SiO2", "Na2O", "Cl", "CO3", "HCO3"]]];
const contentLabel = (key) => (key === "UREA" ? t("ui.nutrient.N_UREA") : COMPOSITION_LABELS[key] || key);

export function createCatalogView(show) {
  let selected = null;
  let query = "";
  let mode = "list";
  const list = h("ul", { class: "catalog-list" });
  const detail = h("div", { class: "catalog-detail" });
  const count = h("span", { class: "muted" });
  const table = createCatalogTable({ store, onRename: (names) => {
    if (doc.rows.some((row) => names.has(row.name))) edit((draft) => { draft.rows.forEach((row) => { row.name = names.get(row.name) || row.name; }); }, { solve: true });
  } });
  const modes = h("div", { class: "segments", role: "group", "aria-label": t("ui.catalog.view") }, ["list", "table"].map((key) =>
    h("button", { type: "button", "data-mode": key, onClick: () => { mode = key; if (key === "table") clear(); showMode(); } }, t(`ui.catalog.${key}`))));
  const create = h("button", { type: "button", class: "btn", onClick: () => select({ name: "", liquid: false, weight_factor: 1, comp: {}, solver_max_dose_per_l: null }, true) }, t("ui.catalog.new"));
  const element = h("div", { class: "catalog" },
    h("section", { class: "pane" }, h("header", { class: "pane-head" }, h("h2", {}, t("ui.nav.catalog")), count, h("span", { class: "spacer" }), create),
      h("div", { class: "catalog-find" }, h("input", { type: "search", class: "field catalog-search", placeholder: t("ui.catalog.search"), "aria-label": t("ui.catalog.search"), onInput: (event) => { query = event.target.value; renderList(); if (mode === "table") table.filter(query); } }), modes), list, table.element),
    detail);

  function showMode() {
    const wide = mode === "table";
    element.classList.toggle("is-table", wide);
    modes.querySelectorAll("button").forEach((button) => { const on = String(button.dataset.mode === mode); button.setAttribute("aria-pressed", on); button.setAttribute("aria-selected", on); });
    list.hidden = wide;
    detail.hidden = wide;
    create.hidden = wide;
    table.element.hidden = !wide;
    if (wide) { table.prune(); table.filter(query); }
  }

  function renderList() {
    const found = data.fertilizers.filter((entry) => matchesProduct(entry.name, query));
    count.textContent = query ? t("ui.catalog.countOf", { count: found.length, total: data.fertilizers.length }) : t("ui.catalog.count", { count: data.fertilizers.length });
    list.replaceChildren(...found.map((entry) => h("li", {}, h("button", { type: "button", "aria-current": selected?.name === entry.name ? "true" : null, onClick: () => select(entry) }, describedName(entry.name), h("small", {}, formula(compositionText(entry) || t("ui.catalog.noComposition")))))));
    if (!found.length) list.append(h("li", { class: "picker-empty" }, t("ui.catalog.noMatch", { query })));
  }

  async function store(next, message) {
    await api.putFertilizers(next, t("errors.saveFailed"));
    setFertilizers(await api.fetchFertilizers(t("errors.loadFertilizers")));
    renderList();
    toast(message);
  }

  function select(entry, isNew = false) {
    selected = isNew ? null : entry;
    element.classList.add("has-detail");
    renderList();
    const name = h("input", { type: "text", class: "field", value: entry.name, placeholder: t("ui.catalog.namePlaceholder") });
    const kind = h("select", { class: "field" }, h("option", { value: "solid" }, t("ui.catalog.solid")), h("option", { value: "liquid" }, t("ui.catalog.liquid")));
    kind.value = entry.liquid ? "liquid" : "solid";
    const density = h("input", { type: "text", inputmode: "decimal", class: "field", value: String(entry.weight_factor ?? 1) });
    const densityLabel = h("span", {});
    const labelDensity = () => { densityLabel.textContent = t(kind.value === "liquid" ? "ui.catalog.density" : "ui.catalog.factor"); };
    kind.addEventListener("change", labelDensity);
    labelDensity();
    const limit = h("input", { type: "text", inputmode: "decimal", class: "field", value: entry.solver_max_dose_per_l ?? "", placeholder: t("ui.catalog.noLimit") });
    const comp = new Map(data.compKeys.map((key) => [key, h("input", { type: "text", inputmode: "decimal", class: "field", placeholder: "0", value: entry.comp[key] ? percent(entry.comp[key]) : "" })]));

    async function save() {
      const title = name.value.trim();
      if (!title) { name.focus(); toast(t("ui.catalog.nameNeeded"), { error: true }); return; }
      if (title !== selected?.name && data.byName.has(title)) { name.focus(); toast(t("ui.catalog.nameTaken"), { error: true }); return; }
      const values = {};
      for (const [key, input] of comp) {
        const value = input.value.trim() ? parseNumber(input.value) : 0;
        if (value === null || value > 100) { input.focus(); toast(t("ui.catalog.percentNeeded", { field: contentLabel(key) }), { error: true }); return; }
        // An untouched field keeps the stored fraction exactly.
        if (value > 0) values[key] = entry.comp[key] && input.value === percent(entry.comp[key]) ? entry.comp[key] : value / 100;
      }
      const factor = parseNumber(density.value);
      if (!factor) { density.focus(); toast(t(kind.value === "liquid" ? "ui.catalog.densityNeeded" : "ui.catalog.factorNeeded"), { error: true }); return; }
      const maximum = limit.value.trim() ? parseNumber(limit.value) : null;
      if (limit.value.trim() && maximum === null) { limit.focus(); toast(t("ui.table.invalid", { name: title, field: t("ui.catalog.limit") }), { error: true }); return; }
      const next = { name: title, liquid: kind.value === "liquid", weight_factor: factor, comp: values, solver_max_dose_per_l: maximum };
      const previous = selected?.name;
      try {
        await store([...data.fertilizers.filter((product) => product.name !== previous), next], t("ui.catalog.saved"));
        edit((draft) => { draft.rows.forEach((row) => { if (row.name === previous) row.name = title; }); }, { solve: true });
        select(data.byName.get(title));
      } catch (error) { toast(typeof error.detail === "string" ? error.detail : error.message, { error: true }); }
    }
    async function remove() {
      if (!await confirmSheet(t("ui.catalog.deleteTitle"), t("ui.catalog.deleteText", { name: entry.name }), t("ui.delete"))) return;
      try {
        await store(data.fertilizers.filter((product) => product.name !== entry.name), t("ui.catalog.deleted"));
        clear();
      } catch (error) { toast(error.message, { error: true }); }
    }
    const present = doc.rows.some((row) => row.name === entry.name);
    fill(detail,
      h("button", { type: "button", class: "text-btn catalog-back", onClick: clear }, t("ui.catalog.back")),
      h("div", { class: "stack" },
        h("label", { class: "stacked" }, t("ui.name"), name),
        h("div", { class: "form-grid" }, h("label", { class: "stacked" }, t("ui.catalog.form"), kind), h("label", { class: "stacked" }, densityLabel, density), h("label", { class: "stacked" }, t("ui.catalog.limit"), limit)),
        GROUPS.map(([group, keys]) => h("fieldset", { class: "water-grid" }, h("legend", {}, t("ui.catalog.groupPercent", { group: t(`ui.catalog.${group}`) })), keys.filter((key) => comp.has(key)).map((key) => h("label", { class: "water-field" }, h("span", {}, formula(contentLabel(key))), comp.get(key)))))),
      h("footer", { class: "detail-foot" },
        h("button", { type: "button", class: "btn btn-main", onClick: save }, t(isNew ? "ui.catalog.addToCatalog" : "ui.catalog.saveProduct")),
        !isNew && h("button", { type: "button", class: "btn", disabled: present, onClick: () => {
          edit((draft) => { draft.rows.push({ name: entry.name, grams: 0, mode: "auto" }); }, { solve: true });
          show("mix");
        } }, t(present ? "ui.catalog.inMix" : "ui.catalog.addToMix")),
        !isNew && h("button", { type: "button", class: "btn", onClick: () => select({ ...window.structuredClone(entry), name: t("ui.catalog.copyName", { name: entry.name }) }, true) }, t("ui.catalog.duplicate")),
        h("span", { class: "spacer" }),
        !isNew && h("button", { type: "button", class: "text-btn danger", onClick: remove }, t("ui.delete"))));
    detail.scrollTop = 0;
  }
  function clear() {
    selected = null;
    element.classList.remove("has-detail");
    fill(detail, h("div", { class: "empty" }, h("p", {}, t("ui.catalog.pick"))));
    renderList();
  }
  clear();
  showMode();
  return { element, update(reason) { if (reason === "show") { renderList(); if (mode === "table") showMode(); } } };
}
