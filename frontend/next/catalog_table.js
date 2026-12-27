// Editing many products at once, as in a spreadsheet. Nothing is stored before "Save changes".
import { t } from "../i18n/runtime.js";
import { data } from "./store.js";
import { matchesProduct } from "./substances.js";
import { fill, formula, h, iconButton, parseNumber, toast } from "./ui.js";

const PAGE = 60;
const BLANK = { name: "", liquid: false, weight_factor: 1, comp: {}, solver_max_dose_per_l: null };
const TEXT = /^(name|liquid|factor|limit)$/;
export const COMPOSITION_LABELS = { NO3: "NO3-N", NH4: "NH4-N", UREA: "Urea-N" };
export const percent = (value) => String(Number((value * 100).toPrecision(10)));

const stored = (product, key) => {
  if (key === "name") return product.name;
  if (key === "liquid") return Boolean(product.liquid);
  if (key === "factor") return String(product.weight_factor ?? 1);
  if (key === "limit") return product.solver_max_dose_per_l === null || product.solver_max_dose_per_l === undefined ? "" : String(product.solver_max_dose_per_l);
  return product.comp[key] ? percent(product.comp[key]) : "";
};
const yes = (text) => /^(1|true|yes|x|ja|sí|si|是)$/i.test(text.trim());

export function createCatalogTable({ store, onRename }) {
  const changes = new Map();
  const removed = new Set();
  let added = [];
  let serial = 0;
  let query = "";
  let sort = { key: "name", direction: 1 };
  let limit = PAGE;

  const columns = () => ["name", "liquid", "factor", ...data.compKeys, "limit"];
  const base = (id) => data.byName.get(id) || BLANK;
  const value = (id, key) => changes.get(id)?.[key] ?? stored(base(id), key);
  const label = (key) => {
    if (TEXT.test(key)) return t({ name: "ui.table.product", liquid: "ui.table.liquid", factor: "ui.table.factor", limit: "ui.table.limit" }[key]);
    return key === "UREA" ? t("ui.nutrient.N_UREA") : COMPOSITION_LABELS[key] || key;
  };
  const title = (id) => value(id, "name") || t("ui.table.newRow");

  function change(id, key, next) {
    const entry = { ...changes.get(id), [key]: next };
    if (next === stored(base(id), key)) delete entry[key];
    if (Object.keys(entry).length) changes.set(id, entry); else changes.delete(id);
  }

  function build(id) {
    const product = base(id);
    const fail = (key) => { throw Object.assign(new Error(t("ui.table.invalid", { name: title(id), field: label(key) })), { id, key }); };
    const name = value(id, "name").trim();
    if (!name) fail("name");
    const factor = parseNumber(value(id, "factor"));
    if (!factor) fail("factor");
    const limitText = value(id, "limit").trim();
    const maximum = limitText ? parseNumber(limitText) : null;
    if (limitText && maximum === null) fail("limit");
    const comp = { ...product.comp };
    data.compKeys.filter((key) => changes.get(id)?.[key] !== undefined).forEach((key) => {
      const text = value(id, key).trim();
      const amount = text ? parseNumber(text) : 0;
      if (amount === null || amount > 100) fail(key);
      if (amount > 0) comp[key] = amount / 100; else delete comp[key];
    });
    return { name, liquid: value(id, "liquid"), weight_factor: factor, comp, solver_max_dose_per_l: maximum };
  }

  const wrap = h("div", { class: "grid-wrap" });
  const status = h("span", { class: "muted" });
  const discard = h("button", { type: "button", class: "btn", onClick: () => { reset(); render(); } }, t("ui.table.discard"));
  const saveButton = h("button", { type: "button", class: "btn btn-main", onClick: save }, t("ui.table.save"));
  const element = h("div", { class: "catalog-table" }, h("p", { class: "muted grid-hint" }, t("ui.table.hint")), wrap,
    h("footer", { class: "detail-foot" }, h("button", { type: "button", class: "btn", onClick: addRow }, t("ui.table.addRow")), h("span", { class: "spacer" }), status, discard, saveButton));

  const touched = () => new Set([...changes.keys(), ...removed, ...added]).size;
  function updateFoot() {
    const count = touched();
    status.textContent = !count ? "" : count === 1 ? t("ui.table.pendingOne") : t("ui.table.pending", { count });
    discard.disabled = !count;
    saveButton.disabled = !count;
  }
  function reset() { changes.clear(); removed.clear(); added = []; }

  function addRow() {
    serial += 1;
    added.unshift(`\u0000${serial}`);
    render();
    wrap.scrollTop = 0;
    wrap.querySelector("tbody input")?.focus();
  }

  async function save() {
    try {
      const kept = data.fertilizers.filter((product) => !removed.has(product.name));
      const renames = kept.map(({ name }) => [name, value(name, "name").trim()]).filter(([before, after]) => before !== after);
      const list = [...kept.map((product) => (changes.has(product.name) ? build(product.name) : product)), ...added.map(build)];
      const names = new Set();
      list.forEach(({ name }) => {
        const key = name.toLowerCase();
        if (names.has(key)) throw new Error(`${name}: ${t("ui.catalog.nameTaken")}`);
        names.add(key);
      });
      await store(list, t("ui.table.saved"));
      onRename(new Map(renames));
      reset();
      render();
    } catch (error) {
      toast(typeof error.detail === "string" ? error.detail : error.message, { error: true });
      if (error.key) focusCell(error.id, error.key);
    }
  }

  function rowIds() {
    const amount = (id) => (["name", "liquid"].includes(sort.key) ? 0 : Number(stored(base(id), sort.key)) || 0);
    const ids = data.fertilizers.map(({ name }) => name).filter((name) => matchesProduct(name, query));
    if (sort.key === "liquid") ids.sort((left, right) => sort.direction * (base(right).liquid - base(left).liquid) || left.localeCompare(right));
    else if (sort.key === "name") { if (sort.direction < 0) ids.reverse(); }
    else ids.sort((left, right) => sort.direction * (amount(right) - amount(left)) || left.localeCompare(right));
    return [...added, ...ids];
  }

  const cellOf = (id, key) => [...wrap.querySelectorAll("tbody tr")].find((row) => row.dataset.id === id)?.querySelector(`[data-key="${key}"]`);
  function focusCell(id, key) {
    if (!cellOf(id, key)) { query = ""; limit = Infinity; render(); }
    const field = cellOf(id, key);
    field?.focus();
    field?.scrollIntoView({ block: "center", inline: "center" });
  }

  function paste(event, id, key) {
    const text = event.clipboardData?.getData("text/plain") || "";
    if (!/[\t\n]/.test(text)) return;
    event.preventDefault();
    const ids = [...wrap.querySelectorAll("tbody tr")].map((row) => row.dataset.id);
    const keys = columns();
    text.replace(/\r/g, "").replace(/\n$/, "").split("\n").forEach((line, down) => line.split("\t").forEach((cell, right) => {
      const target = ids[ids.indexOf(id) + down];
      const field = keys[keys.indexOf(key) + right];
      if (target !== undefined && field) change(target, field, field === "liquid" ? yes(cell) : cell.trim());
    }));
    const scroll = [wrap.scrollLeft, wrap.scrollTop];
    render();
    [wrap.scrollLeft, wrap.scrollTop] = scroll;
    cellOf(id, key)?.focus({ preventScroll: true });
  }

  function cell(id, key) {
    const props = {
      "data-key": key, "aria-label": t("ui.table.cell", { field: label(key), name: title(id) }), disabled: removed.has(id),
      onKeydown: (event) => {
        if (!["Enter", "ArrowDown", "ArrowUp"].includes(event.key)) return;
        event.preventDefault();
        const row = event.target.closest("tr");
        const next = event.key === "ArrowUp" || (event.key === "Enter" && event.shiftKey) ? row.previousElementSibling : row.nextElementSibling;
        next?.querySelector(`[data-key="${key}"]`)?.focus();
      },
    };
    const input = key === "liquid"
      ? h("input", { type: "checkbox", checked: value(id, key), ...props })
      : h("input", { type: "text", inputmode: key === "name" ? "text" : "decimal", value: value(id, key), ...props, onFocus: () => input.select(), onPaste: (event) => paste(event, id, key) });
    const td = h(key === "name" ? "th" : "td", { class: `cell-${TEXT.test(key) ? key : "content"}${changes.get(id)?.[key] === undefined ? "" : " is-changed"}`, scope: key === "name" ? "row" : null }, input);
    input.addEventListener(key === "liquid" ? "change" : "input", () => {
      change(id, key, key === "liquid" ? input.checked : input.value);
      td.classList.toggle("is-changed", changes.get(id)?.[key] !== undefined);
      updateFoot();
    });
    return td;
  }

  function row(id) {
    const gone = removed.has(id);
    const toggle = iconButton(gone ? "undo" : "close", t(gone ? "ui.table.restore" : "ui.table.remove", { name: title(id) }), () => {
      if (added.includes(id)) { added = added.filter((entry) => entry !== id); changes.delete(id); }
      else if (!removed.delete(id)) removed.add(id);
      const scroll = [wrap.scrollLeft, wrap.scrollTop];
      render();
      [wrap.scrollLeft, wrap.scrollTop] = scroll;
    });
    return h("tr", { class: gone ? "is-removed" : "", "data-id": id }, columns().map((key) => cell(id, key)), h("td", { class: "cell-remove" }, toggle));
  }

  function render() {
    const ids = rowIds();
    const head = columns().map((key) => {
      const current = sort.key === key;
      return h("th", { scope: "col", class: `cell-${TEXT.test(key) ? key : "content"}`, "aria-sort": current ? (sort.direction > 0 === (key === "name") ? "ascending" : "descending") : null },
        h("button", { type: "button", title: t("ui.table.sort", { field: label(key) }), onClick: () => { sort = { key, direction: current ? -sort.direction : 1 }; render(); } }, formula(label(key))));
    });
    fill(wrap, h("table", { class: "grid" }, h("thead", {}, h("tr", {}, head, h("th", { class: "cell-remove" }))), h("tbody", {}, ids.slice(0, limit).map(row))),
      ids.length > limit && h("button", { type: "button", class: "text-btn", onClick: () => { limit += PAGE * 3; const top = wrap.scrollTop; render(); wrap.scrollTop = top; } }, t("ui.showMore", { count: ids.length - limit })));
    updateFoot();
  }

  return {
    element, render,
    filter(next) { query = next; limit = PAGE; render(); },
    /** Names that no longer exist have nothing to change. */
    prune() { [...changes.keys(), ...removed].filter((id) => !added.includes(id) && !data.byName.has(id)).forEach((id) => { changes.delete(id); removed.delete(id); }); },
  };
}
