export const AUTOMATIC_MODEL = "automatic";
export const PRECISION_MODEL = "precision";
export const NNLS_TUNING_MODEL = "nnls_tuning";
const MODEL_LABELS = new Map([
  [AUTOMATIC_MODEL, "solver.model.automatic"],
  [PRECISION_MODEL, "solver.model.precision"],
  [NNLS_TUNING_MODEL, "solver.model.nnlsTuning"],
  // Removed models still appear in saved Solver runs.
  ["hierarchical", "solver.model.hierarchical"],
  ["mass_nnls", "solver.model.massNnls"],
]);
export const DEFAULT_TARGET_PRIORITY = 3;

export function normalizedPriority(value, fallback = DEFAULT_TARGET_PRIORITY) {
  const priority = Number(value);
  return Number.isInteger(priority) && priority >= 0 && priority <= 4 ? priority : fallback;
}

export function usesTargetPriorities(model) {
  return model === PRECISION_MODEL;
}

export function solverModelLabel(model, t) {
  return MODEL_LABELS.has(model) ? t(MODEL_LABELS.get(model)) : String(model || "");
}

export function solverDiagnosticsSummary(data, t) {
  const diagnostics = data?.diagnostics;
  if (data?.solver_model !== PRECISION_MODEL || !diagnostics) return "";
  const parts = [t("solver.diagnostics.hits", {
    hit: diagnostics.targets_hit,
    total: diagnostics.targets_total,
  })];
  if (diagnostics.proven_optimal) parts.push(t("solver.diagnostics.proven"));
  if (diagnostics.limits_exceeded?.length) {
    parts.push(t("solver.diagnostics.limitsExceeded", { elements: diagnostics.limits_exceeded.join(", ") }));
  }
  return parts.join(" · ");
}

export function targetPrioritySummary(data, key, t) {
  if (!usesTargetPriorities(data?.solver_model)) return "";
  const configured = data?.target_priorities?.[key];
  if (!configured) return "";
  const under = normalizedPriority(configured.under, 0);
  const over = normalizedPriority(configured.over, 0);
  if (under === 0 && over === 0) return t("solver.priority.reportOnlyResult");
  return t("solver.priority.resultSummary", {
    under: under || "–",
    over: over || "–",
  });
}
