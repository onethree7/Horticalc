export const HIERARCHICAL_MODEL = "hierarchical";
export const AUTOMATIC_MODEL = "automatic";
export const PRECISION_MODEL = "precision";
export const NNLS_TUNING_MODEL = "nnls_tuning";
const PRIORITY_MODELS = new Set([HIERARCHICAL_MODEL, PRECISION_MODEL]);
export const DEFAULT_TARGET_PRIORITY = 3;

export function normalizedPriority(value, fallback = DEFAULT_TARGET_PRIORITY) {
  const priority = Number(value);
  return Number.isInteger(priority) && priority >= 0 && priority <= 4 ? priority : fallback;
}

export function usesTargetPriorities(model) {
  return PRIORITY_MODELS.has(model);
}

export function solverModelLabel(model, t) {
  if (model === AUTOMATIC_MODEL) return t("solver.model.automatic");
  if (model === PRECISION_MODEL) return t("solver.model.precision");
  if (model === HIERARCHICAL_MODEL) return t("solver.model.hierarchical");
  return model === NNLS_TUNING_MODEL ? t("solver.model.nnlsTuning") : t("solver.model.massNnls");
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
