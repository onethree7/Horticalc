export function formatClipboardIonLabel(key) {
  return key === "N_total" ? "N" : key;
}

const NUTRIENT_SOLUTION_SETUP_FIELDS = [
  "liters",
  "water_profile",
  "osmosis_percent",
  "fertilizers_allowed",
  "fixed_grams",
  "urea_as_nh4",
  "solver_config",
];

export function nutrientSolutionHasSetup(solution = {}) {
  return NUTRIENT_SOLUTION_SETUP_FIELDS.some((field) =>
    Object.prototype.hasOwnProperty.call(solution, field)
  );
}

export function solverResultDisplayKeys(data, elementOrder) {
  const nitrogenKeys = ["N_total", "N_NO3", "N_NH4", "N_UREA"];
  const orderedKeys = [
    ...nitrogenKeys,
    ...elementOrder.filter((key) => !nitrogenKeys.includes(key)),
  ];
  const seen = new Set(orderedKeys);
  const addKey = (key) => {
    if (key && !seen.has(key)) {
      seen.add(key);
      orderedKeys.push(key);
    }
  };
  Object.keys(data?.targets_mg_per_l || {}).forEach(addKey);
  Object.keys(data?.achieved_elements_mg_per_l || {}).forEach(addKey);
  (data?.objective_elements || []).forEach(addKey);
  return orderedKeys;
}
