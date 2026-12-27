// Finding products and saved files by words, free of any page access.

// KNO₃ is found by KNO3, and MgSO₄·7H₂O by MgSO4*7H2O.
const searchable = (text) => text.normalize("NFKC").toLowerCase().replace(/[·*]/g, " ");

export function matchesAll(text, query) {
  const haystack = searchable(text);
  return searchable(query).split(/\s+/).filter(Boolean).every((part) => haystack.includes(part));
}
