// The Mix view: fertilizers on one side, nutrients on the other, one loop.
import { buildSolverPrintableText } from "../app/solver_printable.js";
import { solverDiagnosticsSummary } from "../app/solver_presentation.js";
import { t } from "../i18n/runtime.js";
import { createDetailsPane } from "./details.js";
import { openLibrary } from "./library.js";
import { createMiniLevels, createNutrientPane } from "./nutrients.js";
import { platform } from "./platform.js";
import { openSolverSettings } from "./settings.js";
import { byUse, openShelf } from "./shelf.js";
import { activeRows, calculationPayload, data, doc, edit, endMerge, hasTargets, result, session, setLive, solveNow, units } from "./store.js";
import { byName, isFormula, matchesProduct } from "./substances.js";
import { compositionText, copyText, describedName, formatDose, formatMg, formula, h, icon, iconButton, productName, toast } from "./ui.js";

const SUGGESTIONS = 8;

/* ---------- Quick add ---------- */

function createPicker(onPick) {
  const list = h("ul", { class: "picker-list", role: "listbox", id: "picker-list", hidden: true });
  let options = [];
  let active = -1;
  let closing;
  const input = h("input", {
    type: "search", class: "field", placeholder: t("ui.mix.add"), "aria-label": t("ui.mix.add"), autocomplete: "off",
    role: "combobox", "aria-expanded": "false", "aria-controls": "picker-list", id: "add-fertilizer",
    onInput: () => { active = input.value.trim() ? 0 : -1; render(); },
    onFocus: render,
    onClick: render,
    onBlur: () => { closing = setTimeout(close, 120); },
    onKeydown: (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        active = Math.max(0, Math.min(options.length - 1, active + (event.key === "ArrowDown" ? 1 : -1)));
        render();
      } else if (event.key === "Enter" && options[active]) {
        event.preventDefault();
        pick(options[active]);
      } else if (event.key === "Escape") {
        input.value = "";
        close();
      }
    },
  });

  function close() {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
  }
  function pick(fertilizer) {
    input.value = "";
    active = -1;
    // Close first: an open list would cover the row that was just added.
    close();
    input.focus();
    onPick(fertilizer);
  }
  function render() {
    clearTimeout(closing);
    const query = input.value.trim();
    const used = new Set(doc.rows.map((row) => row.name));
    const free = data.fertilizers.filter((entry) => !used.has(entry.name));
    options = query
      ? free.filter((entry) => matchesProduct(entry.name, query)).sort((left, right) => byName(query)(left, right) || byUse(left, right)).slice(0, 40)
      : free.filter((entry) => data.usage[entry.name]).sort(byUse).slice(0, SUGGESTIONS);
    if (!options.length && !query) { close(); return; }
    list.replaceChildren(
      ...(query ? [] : [h("li", { class: "picker-head", role: "presentation" }, t("ui.mix.usedMost"))]),
      ...options.map((entry, index) => h("li", {
        role: "option", class: "picker-option", "aria-selected": String(index === active),
        onPointerdown: (event) => { event.preventDefault(); pick(entry); },
      }, describedName(entry.name), h("small", {}, formula(compositionText(entry))))),
      ...(options.length ? [] : [h("li", { class: "picker-empty" }, t("ui.mix.noMatch", { query }))]),
    );
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }
  return h("div", { class: "picker" }, input, h("button", { type: "button", class: "btn", onClick: () => openShelf() }, t("ui.mix.browse")), list);
}

/* ---------- Fertilizer rows ---------- */

const perUnit = (name) => units.displayDoseToCanonical(1, name) || 1;

/** One click moves a dose by about five percent, in steps that a scale can follow. */
function nudged(value, direction, liters) {
  const rough = (value || liters * 0.1) * 0.05;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].find((factor) => factor * magnitude >= rough * 0.999) * magnitude;
  const position = value / step;
  const next = direction > 0 ? Math.floor(position + 1e-6) + 1 : Math.ceil(position - 1e-6) - 1;
  return Math.max(0, Number((next * step).toPrecision(6)));
}

/** What a product adds to the batch, in the forms printed on the bag. */
function contribution(row) {
  const product = data.byName.get(row.name);
  if (!product || !row.grams) return "";
  const milligrams = (row.grams * (product.weight_factor || 1) * 1000) / doc.liters;
  const nitrogen = ["NO3", "NH4", "UREA"].reduce((sum, key) => sum + (product.comp[key] || 0), 0);
  return [["N", nitrogen], ...Object.entries(product.comp).filter(([key]) => !["NO3", "NH4", "UREA"].includes(key))]
    .filter(([, share]) => share > 0).map(([key, share]) => `${key} ${formatMg(share * milligrams)}`).join(", ");
}

const findRow = (name) => doc.rows.find((row) => row.name === name) || { name, grams: 0, mode: "off" };
const setMode = (name, mode) => edit(() => { findRow(name).mode = mode; }, { solve: true });
const removeRow = (name) => edit((draft) => { draft.rows = draft.rows.filter((entry) => entry.name !== name); }, { solve: findRow(name).mode !== "off" });

/** With targets set, a dose you choose is a decision: hold it and let the others move. */
function setDose(name, grams) {
  edit(() => {
    const row = findRow(name);
    row.grams = grams;
    if (hasTargets()) row.mode = grams > 0 ? "lock" : "auto";
  }, { solve: grams > 0, merge: `dose:${name}` });
}

function createRow(name, { onLeave, onToggle, focusNext }) {
  const missing = !data.byName.has(name);
  const use = h("input", { type: "checkbox", "aria-label": t("ui.mix.use", { name }), onChange: () => setMode(name, use.checked ? "auto" : "off") });
  const dose = h("input", {
    type: "text", inputmode: "decimal", class: "field dose", "aria-label": t("ui.mix.doseOf", { name }), disabled: missing,
    onFocus: () => { dose.value = units.formatDoseInput(findRow(name).grams, name); dose.select(); },
    onInput: () => {
      const grams = units.displayDoseToCanonical(dose.value || "0", name);
      if (grams === null || grams < 0) { dose.setAttribute("aria-invalid", "true"); return; }
      dose.removeAttribute("aria-invalid");
      setDose(name, grams);
    },
    onBlur: () => { dose.removeAttribute("aria-invalid"); endMerge(); onLeave(); },
    onKeydown: (event) => {
      if (!["Enter", "ArrowDown", "ArrowUp"].includes(event.key) || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      focusNext(dose, event.key === "ArrowUp" ? -1 : 1);
    },
  });
  const nudge = (direction, sign, label) => h("button", {
    type: "button", class: "nudge", "aria-label": t(`ui.mix.${label}Of`, { name }), title: t(`ui.mix.${label}`), disabled: missing,
    onClick: () => { setDose(name, nudged(findRow(name).grams / perUnit(name), direction, doc.liters) * perUnit(name)); },
  }, sign);
  const before = h("span", { class: "before" });
  const unit = h("span", { class: "unit" });
  const lock = iconButton("unlock", "", () => setMode(name, findRow(name).mode === "lock" ? "auto" : "lock"));
  const remove = iconButton("close", t("ui.mix.removeOf", { name }), () => removeRow(name));
  const title = h("button", { type: "button", class: "row-name", "aria-expanded": "false", onClick: () => onToggle(name) }, isFormula(name) ? describedName(name) : productName(name),
    missing && h("small", { class: "warn" }, " ", t("ui.mix.missing")));
  const adds = h("p", {});
  const composition = compositionText(data.byName.get(name));
  const more = h("div", { class: "row-more", hidden: true }, adds,
    h("p", { class: "muted" }, missing ? "" : formula(composition ? t("ui.mix.contains", { composition }) : t("ui.mix.containsNothing"))),
    h("button", { type: "button", class: "text-btn", onClick: () => removeRow(name) }, t("ui.mix.remove")));
  const element = h("div", { class: "row", role: "listitem" },
    h("label", { class: "row-use" }, use), title, before,
    h("span", { class: "dose-wrap" }, nudge(-1, "−", "lower"), dose, nudge(1, "+", "raise"), unit),
    h("span", { class: "row-end" }, lock, remove), more);
  return { element, use, title, before, dose, unit, lock, remove, more, adds };
}

function doseBefore(row) {
  const previous = result.before?.doses[row.name];
  if (!doc.solved || row.mode === "off" || previous === undefined) return "";
  const scaled = previous * (doc.liters / result.before.liters);
  return Math.abs(scaled - row.grams) > Math.max(0.005 * scaled, 1e-4) ? formatDose(scaled / perUnit(row.name)) : "";
}

function updateRow(ref, row, { targets, open }) {
  const off = row.mode === "off";
  const locked = row.mode === "lock";
  ref.element.classList.toggle("is-off", off);
  ref.element.classList.toggle("is-unused", !off && row.grams === 0);
  ref.element.classList.toggle("is-locked", locked);
  ref.element.classList.toggle("is-open", open);
  ref.title.setAttribute("aria-expanded", String(open));
  ref.more.hidden = !open;
  if (open) {
    const adds = contribution(row);
    ref.adds.replaceChildren(formula(off ? t("ui.mix.off") : adds
      ? t("ui.mix.adds", { dose: `${formatDose(row.grams / perUnit(row.name) / doc.liters)} ${units.doseUnitDefinition(row.name).symbol}`, amounts: adds }) : t("ui.mix.unused")));
  }
  ref.use.checked = !off;
  if (document.activeElement !== ref.dose) ref.dose.value = formatDose(row.grams / perUnit(row.name));
  ref.unit.textContent = units.doseUnitDefinition(row.name).symbol;
  ref.lock.hidden = off || !targets;
  ref.remove.hidden = !off;
  const lockLabel = t(locked ? "ui.mix.unhold" : "ui.mix.hold");
  if (ref.lock.title !== lockLabel) {
    ref.lock.title = lockLabel;
    ref.lock.setAttribute("aria-label", `${lockLabel}: ${row.name}`);
    ref.lock.replaceChildren(icon(locked ? "lock" : "unlock"));
  }
  ref.before.textContent = doseBefore(row);
  ref.before.title = ref.before.textContent ? t("ui.mix.before") : "";
}

function statusText(targets) {
  if (result.error) return result.error;
  if (!doc.rows.length) return "";
  if (!targets) return t("ui.mix.needTarget");
  if (result.stale) return t("ui.mix.stale");
  if (doc.solved && session.live) return [t("ui.mix.following"), result.solve && solverDiagnosticsSummary(result.solve, t)].filter(Boolean).join(" ");
  const free = activeRows().filter((row) => row.mode !== "lock").length;
  return free === 1 ? t("ui.mix.willSetOne") : t("ui.mix.willSet", { count: free });
}

function createFertilizerPane({ showNutrients }) {
  const refs = new Map();
  let signature = "";
  let openName = "";
  const rowsHost = h("div", { class: "rows", role: "list" });
  const count = h("span", { class: "muted" });
  const status = h("p", { class: "status" });
  const mini = createMiniLevels(showNutrients);
  const solveButton = h("button", { type: "button", class: "btn btn-main", id: "solve", title: `${t("ui.settings.keyCtrl")}+Enter`, onClick: solveNow }, t("ui.mix.solve"));
  const live = h("input", { type: "checkbox", onChange: (event) => setLive(event.target.checked) });
  const unlockAll = h("button", { type: "button", class: "text-btn", onClick: () => edit((draft) => {
    draft.rows.forEach((row) => { if (row.mode === "lock") row.mode = "auto"; });
  }, { solve: true }) }, t("ui.mix.unlockAll"));
  const chart = h("a", { class: "text-btn", href: "/references/plagron.html", target: "_blank", rel: "noopener" }, t("ui.mix.charts"));
  const empty = h("div", { class: "empty" }, h("p", {}, t("ui.mix.empty")),
    platform.stage && h("p", { class: "muted stage" }, t("ui.mix.stage", { stage: platform.stage })),
    h("div", { class: "inline" }, h("button", { type: "button", class: "btn btn-main", onClick: () => openShelf() }, t("ui.mix.choose")),
      h("button", { type: "button", class: "btn", onClick: () => openLibrary("recipes") }, t("ui.mix.openRecipe"))));

  const handlers = {
    onLeave: () => update(),
    onToggle: (name) => { openName = openName === name ? "" : name; update(); },
    focusNext: (field, step) => {
      const fields = [...rowsHost.querySelectorAll(".dose:not(:disabled)")];
      const next = fields[fields.indexOf(field) + step] || (step > 0 && element.querySelector("#add-fertilizer"));
      if (next) next.focus();
    },
  };

  function update() {
    const next = doc.rows.map((row) => `${row.name}|${data.byName.has(row.name)}`).join("\n");
    if (next !== signature) {
      refs.clear();
      doc.rows.forEach((row) => refs.set(row.name, createRow(row.name, handlers)));
      rowsHost.replaceChildren(...[...refs.values()].map((ref) => ref.element));
      signature = next;
    }
    const targets = hasTargets();
    doc.rows.forEach((row) => updateRow(refs.get(row.name), row, { targets, open: row.name === openName }));
    count.textContent = doc.rows.length ? t("ui.mix.inUse", { used: activeRows().filter((row) => row.grams > 0).length, total: doc.rows.length }) : "";
    empty.hidden = doc.rows.length > 0;
    solveButton.disabled = !targets || !activeRows().length;
    live.checked = session.live;
    unlockAll.hidden = !doc.rows.some((row) => row.mode === "lock");
    chart.hidden = !doc.file?.startsWith("plagron_");
    status.classList.toggle("is-error", Boolean(result.error));
    status.textContent = statusText(targets);
    mini.update();
  }

  const element = h("section", { class: "pane pane-fert", "aria-label": t("ui.mix.fertilizers") },
    h("header", { class: "pane-head" }, h("h2", {}, t("ui.mix.fertilizers")), count, h("span", { class: "spacer" }), chart, unlockAll,
      h("button", { type: "button", class: "text-btn", onClick: copyMix }, t("ui.mix.copy"))),
    createPicker((fertilizer) => {
      edit((draft) => { draft.rows.push({ name: fertilizer.name, grams: 0, mode: "auto" }); }, { solve: true });
      const added = refs.get(fertilizer.name);
      added?.element.scrollIntoView({ block: "nearest" });
      // Without targets the next thing you need is the dose.
      if (!hasTargets() && window.matchMedia("(pointer: fine)").matches) added?.dose.focus();
    }),
    empty, rowsHost,
    h("footer", { class: "pane-foot" }, mini.element, solveButton,
      h("label", { class: "check", title: t("ui.mix.followHint") }, live, t("ui.mix.follow")),
      h("span", { class: "spacer" }), iconButton("settings", t("ui.solver.title"), openSolverSettings), status));
  return { element, update };
}

async function copyMix() {
  const rows = calculationPayload().fertilizers;
  if (!rows.length || !result.calc) { toast(t("ui.mix.nothingToCopy")); return; }
  const solved = result.solve || { fertilizers: rows };
  const text = buildSolverPrintableText({
    result: { ...solved, fertilizers: rows, targets_mg_per_l: doc.targets, achieved_elements_mg_per_l: result.calc.elements_mg_per_l, errors_mg_per_l: {}, solver_model: solved.solver_model || session.solverConfig.solver_model },
    calculation: result.calc, liters: doc.liters, osmosisPercent: doc.water.ro, t: t, units,
  });
  await copyText(doc.name ? `${doc.name}\n\n${text}` : text, t("ui.mix.copyDone"));
}

export function createMixView() {
  const element = h("div", { class: "mix", "data-tab": "0" });
  const tabs = ["fertilizers", "nutrients", "details"].map((name, index) => h("button", { type: "button", role: "tab", onClick: () => show(index) }, t(`ui.mix.${name}`)));
  function show(index) {
    element.dataset.tab = String(index);
    tabs.forEach((tab, position) => tab.setAttribute("aria-selected", String(position === index)));
  }
  const panes = [createFertilizerPane({ showNutrients: () => show(1) }), createNutrientPane(), createDetailsPane()];
  show(0);
  element.append(h("div", { class: "tabs", role: "tablist", "aria-label": t("ui.nav.mix") }, tabs), panes[0].element, h("div", { class: "side" }, panes[1].element, panes[2].element));
  return { element, update: () => panes.forEach((pane) => pane.update()) };
}
