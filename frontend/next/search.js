// Finding products and saved files by words, free of any page access.

// KNO₃ is found by KNO3, MgSO₄·7H₂O by MgSO4*7H2O, and Borsäure by borsaure.
export const fold = (text) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[·*]/g, " ");

export function matchesAll(text, query) {
  const haystack = fold(text);
  return fold(query).split(/\s+/).filter(Boolean).every((part) => haystack.includes(part));
}
