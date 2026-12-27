// Small DOM helpers shared by every view.
import { getLocale, t } from "../i18n/runtime.js";
import { substanceName } from "./substances.js";

export { matchesAll } from "./search.js";

export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") element.className = value;
    else if (key.startsWith("on")) element.addEventListener(key.slice(2).toLowerCase(), value);
    else if (["value", "checked", "disabled", "hidden", "indeterminate", "open"].includes(key)) element[key] = value;
    else element.setAttribute(key, value === true ? "" : value);
  }
  element.append(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false));
  return element;
}

/** Replace the content of an element. Nested arrays are flattened and empty values skipped. */
export function fill(element, ...children) {
  element.replaceChildren(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false && child !== ""));
}

const ICONS = {
  lock: "M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13v9h-13z",
  unlock: "M7 11V8a5 5 0 0 1 9.6-2M5.5 11h13v9h-13z",
  close: "M6 6l12 12M18 6 6 18",
  undo: "M8 5 4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11h-3",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5",
  star: "m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z",
  mix: "M9 3h6M10 3v6l-5 9.5A1.7 1.7 0 0 0 6.5 21h11a1.7 1.7 0 0 0 1.5-2.5L14 9V3M7.5 15h9",
  stock: "M4 9h6v12H4zM14 9h6v12h-6zM5.5 5h3v4h-3zM15.5 5h3v4h-3z",
  catalog: "M5 4h14v16H5zM9 4v16M12 8h4M12 12h4",
  chevron: "m9 6 6 6-6 6",
};

export function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

export function iconButton(name, label, onClick, props = {}) {
  return h("button", { type: "button", class: "icon-btn", "aria-label": label, title: label, onClick, ...props }, icon(name));
}

const FORMULA = /([A-Za-z)])(\d+)/g;
/** Render a chemical formula such as "NO3-N" with real subscripts. */
export function formula(text) {
  const parts = [];
  let last = 0;
  for (const match of text.matchAll(FORMULA)) {
    parts.push(text.slice(last, match.index + match[1].length), h("sub", {}, match[2]));
    last = match.index + match[0].length;
  }
  parts.push(text.slice(last));
  return h("span", {}, parts);
}

/** Keep grades such as "11-0-0+16MgO" and chelates such as "Fe-DTPA" in one piece when a name wraps. Formulas wrap at their dots. */
export function productName(name) {
  const breakable = (part) => part.split(/(?<=·)/).flatMap((piece, index) => (index ? [h("wbr"), piece] : [piece]));
  return h("span", {}, name.split(/(\s+)/).flatMap((part) => (/\d-|-\d|^[A-Z][a-z]-[A-Z]/.test(part) ? [h("span", { class: "nowrap" }, part)] : breakable(part))));
}

/** The product name, followed by the common name of its substance when that is not obvious. */
export function describedName(name) {
  const substance = substanceName(name, getLocale());
  return substance ? h("span", {}, productName(name), " ", h("span", { class: "substance" }, substance)) : productName(name);
}

export function toast(message, { action, onAction, error = false } = {}) {
  const host = document.querySelector("#toasts");
  const element = h("div", { class: `toast${error ? " toast-error" : ""}` }, h("span", {}, message),
    action && h("button", { type: "button", class: "text-btn", onClick: () => { element.remove(); onAction(); } }, action));
  host.replaceChildren(element);
  setTimeout(() => element.remove(), action ? 9000 : error ? 7000 : 2600);
}

/** Modal sheet: a side panel or centred dialog on wide screens, full height on phones. */
export function openSheet({ title, body, footer, side = false, wide = false, class: extra = "", onClose }) {
  const dialog = h("dialog", { class: `sheet${side ? " sheet-side" : ""}${wide ? " sheet-wide" : ""} ${extra}`, "aria-label": title });
  const close = () => dialog.close();
  dialog.append(
    h("header", { class: "sheet-head" }, h("h2", {}, title), iconButton("close", t("ui.close"), close)),
    h("div", { class: "sheet-body" }, body),
  );
  if (footer) dialog.append(h("footer", { class: "sheet-foot" }, footer));
  dialog.addEventListener("click", (event) => { if (event.target === dialog) close(); });
  dialog.addEventListener("close", () => { dialog.remove(); onClose?.(); });
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, close };
}

export function confirmSheet(title, message, actionLabel) {
  return new Promise((resolve) => {
    let answer = false;
    const { close } = openSheet({
      title,
      body: h("p", {}, message),
      footer: [
        h("button", { type: "button", class: "btn", onClick: () => close() }, t("ui.cancel")),
        h("button", { type: "button", class: "btn btn-main", onClick: () => { answer = true; close(); } }, actionLabel),
      ],
      onClose: () => resolve(answer),
    });
  });
}

/** The declared analysis in percent, nitrogen forms summed up. */
export function compositionText(fertilizer) {
  const comp = fertilizer?.comp || {};
  const nitrogen = (comp.NO3 || 0) + (comp.NH4 || 0) + (comp.UREA || 0);
  return [["N", nitrogen], ...Object.entries(comp).filter(([key]) => !["NO3", "NH4", "UREA"].includes(key))]
    .filter(([, value]) => value > 0)
    .map(([key, value]) => `${key} ${Number((value * 100).toPrecision(3))}`)
    .join(", ");
}

/** For windows without the clipboard interface. The field has to sit in an open dialog to take the focus. */
function copySelected(text) {
  const area = h("textarea", { readonly: true, class: "copy-source", "aria-hidden": "true" });
  area.value = text;
  (document.querySelector("dialog[open]") || document.body).append(area);
  area.select();
  const copied = document.execCommand("copy");
  area.remove();
  return copied;
}

export async function copyText(text, message = t("ui.copied")) {
  let copied = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    copied = copySelected(text);
  }
  toast(copied ? message : t("ui.copyFailed"), { error: !copied });
}

/** Doses are weighed, so show scale precision. The stored value keeps every digit. */
export function formatDose(value) {
  const amount = Math.abs(value);
  if (!Number.isFinite(value) || amount === 0) return "0";
  if (amount >= 1000) return value.toFixed(0);
  if (amount >= 100) return value.toFixed(1);
  if (amount >= 1) return value.toFixed(2);
  if (amount >= 0.01) return value.toFixed(3);
  return String(Number(value.toPrecision(2)));
}

export function formatMg(value) {
  const amount = Math.abs(value);
  if (!Number.isFinite(value)) return "–";
  if (amount === 0) return "0";
  if (amount >= 100) return value.toFixed(0);
  if (amount >= 10) return value.toFixed(1);
  if (amount >= 1) return value.toFixed(2);
  return value.toFixed(3);
}

export function parseNumber(raw) {
  const text = String(raw ?? "").trim().replace(",", ".");
  if (!text) return null;
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 ? value : null;
}
