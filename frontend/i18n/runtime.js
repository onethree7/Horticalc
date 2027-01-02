import de from "./de.js";
import en from "./en.js";
import es from "./es.js";
import nl from "./nl.js";
import zh from "./zh.js";

const DEFAULT_LOCALE = "en";
const LOCALE_STORAGE_KEY = "horticalc.locale";
const catalogs = { de, en, es, nl, zh };
export const supportedLocales = Object.keys(catalogs);
const listeners = new Set();

function isSupportedLocale(locale) {
  return supportedLocales.includes(locale);
}

function readStoredLocale() {
  try {
    return localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredLocale(locale) {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // The active page language still changes when storage is unavailable.
  }
}

function normalizeLocale(locale) {
  return isSupportedLocale(locale) ? locale : DEFAULT_LOCALE;
}

function detectBrowserLocale(languages = navigator.languages, language = navigator.language) {
  const browserLocales = Array.isArray(languages) && languages.length ? languages : [language];
  for (const locale of browserLocales) {
    const candidate = String(locale || "").trim().toLowerCase().split(/[-_]/, 1)[0];
    if (isSupportedLocale(candidate)) return candidate;
  }
  return DEFAULT_LOCALE;
}

let currentLocale = normalizeLocale(readStoredLocale() || detectBrowserLocale());

function interpolate(text, params) {
  return String(text).replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(params || {}, key) ? String(params[key]) : match
  );
}

export function t(key, params = {}) {
  const activeCatalog = catalogs[currentLocale] || {};
  const fallbackCatalog = catalogs[DEFAULT_LOCALE] || {};
  const value = Object.prototype.hasOwnProperty.call(activeCatalog, key)
    ? activeCatalog[key]
    : fallbackCatalog[key] || key;
  return interpolate(value, params);
}

export function setLocale(locale, { persist = true } = {}) {
  currentLocale = normalizeLocale(locale);
  document.documentElement.lang = currentLocale;
  if (persist) writeStoredLocale(currentLocale);
  listeners.forEach((listener) => listener(currentLocale));
}

export function getLocale() {
  return currentLocale;
}

export function onLocaleChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

document.documentElement.lang = currentLocale;
