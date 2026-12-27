// Choosing fertilizers without typing: what you use most comes first, filters do the rest.
import { t } from "../i18n/runtime.js";
import { data, doc, edit } from "./store.js";
import { matchesProduct } from "./substances.js";
import { describedName, formula, h, openSheet } from "./ui.js";

/**
 * Everything a label can declare. Main nutrients and trace elements form two sets of six, so a narrow
 * list stacks them in the same six columns. Nitrogen forms and rare contents go below the name.
 */
const CONTENTS = [
  { key: "N", label: "N", fields: ["NO3", "NH4", "UREA"], group: "main" },
  { key: "N_NO3", label: "NO3-N", fields: ["NO3"], group: "form" },
  { key: "N_NH4", label: "NH4-N", fields: ["NH4"], group: "form" },
  { key: "N_UREA", label: "Urea-N", fields: ["UREA"], group: "form" },
  ...[["P", "P2O5"], ["K", "K2O"], ["Ca", "CaO"], ["Mg", "MgO"], ["S", "SO4"]].map(([key, field]) => ({ key, label: field, fields: [field], group: "main" })),
  ...["Fe", "Mn", "Cu", "Zn", "B", "Mo"].map((key) => ({ key, label: key, fields: [key], group: "trace" })),
  ...[["Si", "SiO2"], ["Cl", "Cl"], ["Na", "Na2O"], ["CO3", "CO3"], ["HCO3", "HCO3"]].map(([key, field]) => ({ key, label: field, fields: [field], group: "rare" })),
];
const inGroup = (...groups) => CONTENTS.filter(({ group }) => groups.includes(group));
const PLACE = Object.fromEntries(["main", "trace"].flatMap((group) => inGroup(group).map(({ key }, index) => [key, ` at-${index + 1}`])));
const COLUMNS = inGroup("main", "form", "trace");
const NOTES = inGroup("form", "rare");
const FILTERS = ["N", "P", "K", "Ca", "Mg", "S", "Fe", "Mn", "Cu", "Zn", "B", "Mo", "Si"];
const FIELDS = { ...Object.fromEntries(CONTENTS.map(({ key, fields }) => [key, fields])), N_total: ["NO3", "NH4", "UREA"], HCO3: ["HCO3", "CO3"] };
const CHIP_LABEL = { N_NO3: "NO3-N", N_NH4: "NH4-N" };
const nameOf = (key, label) => (key === "N_UREA" ? t("ui.nutrient.N_UREA") : label);
const PAGE = 80;

export const content = (product, key) => FIELDS[key].reduce((sum, field) => sum + (product.comp[field] || 0), 0) * 100;
const brandOf = (product) => product.name.split(/\s/, 1)[0].toLowerCase();
const uses = (product) => data.usage[product.name] || 0;
export const byUse = (left, right) => uses(right) - uses(left) || left.name.localeCompare(right.name);

export function toggleProduct(name) {
  const present = doc.rows.some((row) => row.name === name);
  edit((draft) => {
    if (present) draft.rows = draft.rows.filter((row) => row.name !== name);
    else draft.rows.push({ name, grams: 0, mode: "auto" });
  }, { solve: true });
}

export function openShelf(nutrient = "") {
  const wanted = new Set(nutrient ? [nutrient === "N_total" ? "N" : nutrient] : []);
  let brand = "";
  let sortKey = "";
  let limit = PAGE;
  const brands = new Map();
  data.fertilizers.forEach((product) => {
    const key = brandOf(product);
    const entry = brands.get(key) || { key, label: product.name.slice(0, key.length), count: 0, uses: 0 };
    entry.count += 1;
    entry.uses += uses(product);
    brands.set(key, entry);
  });
  const brandNames = [...brands.values()].filter(({ count: products }) => products > 1).sort((left, right) => left.label.localeCompare(right.label));

  const search = h("input", { type: "search", class: "field", placeholder: t("ui.name"), "aria-label": t("ui.shelf.filterName"), autocomplete: "off", onInput: () => { limit = PAGE; render(); } });
  const chips = h("div", { class: "chips", role: "group", "aria-label": t("ui.shelf.contains") });
  const brandSelect = h("select", { class: "field", "aria-label": t("ui.shelf.brand"), onChange: () => { brand = brandSelect.value; render(); } },
    h("option", { value: "" }, t("ui.shelf.allBrands")), brandNames.map(({ key, label, count: products }) => h("option", { value: key }, `${label} (${products})`)));
  const list = h("div", { class: "shelf-list" });
  const count = h("span", { class: "muted" });
  const chip = (id, label, pressed, onClick) => h("button", { type: "button", class: "chip", "data-key": id, "aria-pressed": String(pressed), onClick }, label);

  function renderChips() {
    const keys = [...FILTERS];
    wanted.forEach((key) => { if (!keys.includes(key)) keys.push(key); });
    chips.replaceChildren(h("span", { class: "chips-label" }, t("ui.shelf.with")), ...keys.map((key) => chip(`has ${key}`, formula(nameOf(key, CHIP_LABEL[key] || key)), wanted.has(key), () => {
      if (!wanted.delete(key)) wanted.add(key);
      render();
    })));
  }

  const amount = (product, fields) => {
    const value = fields.reduce((sum, field) => sum + (product.comp[field] || 0), 0) * 100;
    if (!value) return "";
    // A column holds six characters.
    if (value < 0.00005) return "<.0001";
    const text = String(Number(value.toPrecision(3)));
    return text.length > 6 ? String(Number(value.toFixed(4))) : text;
  };

  function row(product, present) {
    const box = h("input", { type: "checkbox", "data-key": product.name, checked: present, onChange: () => { toggleProduct(product.name); render({ keepScroll: true }); } });
    const strong = (key) => (wanted.has(key) || sortKey === key ? " is-wanted" : "");
    const hasTrace = inGroup("trace").some(({ key }) => content(product, key) > 0);
    const notes = NOTES.map(({ key, label, fields, group }) => [amount(product, fields), key, label, group]).filter(([value]) => value)
      .map(([value, key, label, group]) => h("span", { class: `in-${group}${strong(key)}` }, formula(nameOf(key, label)), " ", h("b", {}, value)));
    if (product.liquid) notes.unshift(h("span", {}, t("ui.liquid")));
    return h("label", { class: `shelf-row${present ? " is-in" : ""}${hasTrace ? " has-trace" : ""}` }, box,
      h("span", { class: "shelf-name" }, describedName(product.name), notes.length > 0 && h("span", { class: "shelf-notes" }, notes.map((note) => [" ", note]))),
      COLUMNS.map(({ key, fields, group }) => h("span", { class: `shelf-value in-${group}${PLACE[key] || ""}${strong(key)}` }, amount(product, fields))));
  }

  /** Column heads sort by content, highest first; a second click returns to the usual order. */
  const head = () => h("div", { class: "shelf-row shelf-head" }, h("span", { class: "shelf-unit" }, "%"), h("span", { class: "shelf-name" }, t("ui.shelf.contentIn")),
    COLUMNS.map(({ key, label: text, group }) => h("button", {
      type: "button", class: `shelf-value in-${group}${PLACE[key] || ""}${sortKey === key ? " is-wanted" : ""}`, "data-key": `sort ${key}`, "aria-pressed": String(sortKey === key),
      title: sortKey === key ? t("ui.shelf.usualOrder") : t("ui.shelf.mostFirst", { name: nameOf(key, text) }), onClick: () => { sortKey = sortKey === key ? "" : key; render(); },
    }, key === "N_UREA" ? t("ui.nutrient.ureaShort") : formula(text))));
  const section = (label) => h("h3", { class: "shelf-section" }, label);

  function render({ keepScroll = false } = {}) {
    // The controls are rebuilt, so the keyboard position has to be carried over.
    const focused = document.activeElement?.dataset.key;
    renderChips();
    limit = keepScroll ? limit : PAGE;
    const present = new Set(doc.rows.map((entry) => entry.name));
    const query = search.value.trim();
    const found = data.fertilizers.filter((product) => (!brand || brandOf(product) === brand)
      && [...wanted].every((key) => content(product, key) > 0) && (!query || matchesProduct(product.name, query)));
    found.sort((left, right) => (sortKey ? content(right, sortKey) - content(left, sortKey) : 0) || byUse(left, right));
    const familiar = sortKey ? [] : found.filter((product) => uses(product) > 0);
    const rest = sortKey ? found : found.filter((product) => uses(product) === 0);
    const scroll = list.scrollTop;
    list.replaceChildren(
      ...(found.length ? [head()] : []),
      ...(familiar.length ? [section(t("ui.shelf.familiar")), ...familiar.map((product) => row(product, present.has(product.name)))] : []),
      ...(rest.length ? [familiar.length > 0 && section(t("ui.shelf.rest")), ...rest.slice(0, limit).map((product) => row(product, present.has(product.name)))].filter(Boolean) : []),
      ...(rest.length > limit ? [h("button", { type: "button", class: "text-btn", onClick: () => { limit += PAGE * 3; render({ keepScroll: true }); } }, t("ui.showMore", { count: rest.length - limit }))] : []),
      ...(found.length ? [] : [h("div", { class: "picker-empty" }, t("ui.shelf.noMatch"), " ", h("button", { type: "button", class: "text-btn", onClick: () => { wanted.clear(); brand = ""; brandSelect.value = ""; search.value = ""; render(); } }, t("ui.shelf.clear")))]),
    );
    list.scrollTop = keepScroll ? scroll : 0;
    count.textContent = t("ui.shelf.inMix", { count: doc.rows.length });
    if (focused) [chips, list].flatMap((host) => [...host.querySelectorAll("[data-key]")]).find((control) => control.dataset.key === focused)?.focus({ preventScroll: true });
  }

  const { close } = openSheet({
    title: t("ui.shelf.title"), wide: true, class: "sheet-shelf",
    body: [h("div", { class: "shelf-find" }, search, brandSelect), chips, list],
    footer: [count, h("span", { class: "spacer" }), h("button", { type: "button", class: "btn btn-main", onClick: () => close() }, t("ui.shelf.done"))],
  });
  render();
}
