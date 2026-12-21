from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List

import numpy as np
from scipy.optimize import lsq_linear

from .automatic_solver import solve_automatic
from .chemistry import (
    ALLOWED_TARGET_KEYS,
    DEFAULT_PORTFOLIO_MACRO_KEYS,
    DEFAULT_PORTFOLIO_MICRO_KEYS,
    FERTILIZER_N_FORM_OUTPUT_KEYS,
    MACRO_TARGET_KEYS,
    N_FORM_KEYS,
    OTHER_ELEMENT_FORMS,
    OXIDE_ELEMENT_FORMS,
)
from .core import (
    _form_to_element,
    _oxide_to_element,
    compute_solution,
)
from .data_io import (
    Fertilizer,
    load_fertilizers,
    load_molar_masses,
    load_recipe,
    load_water_profile_data,
)
from .paths import resolve_water_profile_name
from .precision_solver import solve_precision
from .priority_solver import solve_hierarchical_priorities
from .solver_config import (
    DEFAULT_TARGET_PRIORITY,
    NITROGEN_OBJECTIVE_MODES,
    SOLVER_CONFIG_DEFAULTS,
    resolve_solver_config,
)
from .validation import non_negative_float, percentage_float, positive_float, unique_strings

ALWAYS_IGNORED_TARGETS = {"NA", "CL"}
S_TARGETS = {"S"}
DEFAULT_SOLVER_CONFIG = dict(SOLVER_CONFIG_DEFAULTS)
SOLVER_OUTPUT_DOSE_EPSILON = 1e-10
# Settings of other models must not switch off the default candidate comparison.
NON_TUNING_CONFIG_KEYS = {"target_priorities", "hit_tolerance_percent", "dose_step", "concentration_limits"}
PORTFOLIO_SCORE_DECIMALS = 3
PRECISION_MACRO_WEIGHT = 3.0
PRECISION_PRIORITY_WEIGHTS = {0: 0.0, 1: 9.0, 2: 3.0, 3: 1.0, 4: 1.0 / 3.0}
# Keeps a direction with priority 0 from running away while the other direction is active.
PRECISION_REPORT_ONLY_WEIGHT = 0.01


@dataclass
class SolveResult:
    liters: float
    solver_model: str
    fertilizers: List[Dict[str, float | str]]
    objective_elements: List[str]
    ignored_elements: List[str]
    target_priorities: Dict[str, Dict[str, int]]
    priority_stages: List[Dict[str, int | float]]
    targets_mg_l: Dict[str, float]
    achieved_elements_mg_l: Dict[str, float]
    errors_mg_l: Dict[str, float]
    errors_percent: Dict[str, float]
    diagnostics: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict:
        return {
            "liters": self.liters,
            "solver_model": self.solver_model,
            "fertilizers": self.fertilizers,
            "objective_elements": self.objective_elements,
            "ignored_elements": self.ignored_elements,
            "target_priorities": self.target_priorities,
            "priority_stages": self.priority_stages,
            "targets_mg_per_l": self.targets_mg_l,
            "achieved_elements_mg_per_l": self.achieved_elements_mg_l,
            "errors_mg_per_l": self.errors_mg_l,
            "errors_percent": self.errors_percent,
            "diagnostics": self.diagnostics,
        }


def _nnls(A: np.ndarray, b: np.ndarray, tol: float = 1e-10, max_iter: int = 500) -> np.ndarray:
    m, n = A.shape
    x = np.zeros(n)
    passive = np.zeros(n, dtype=bool)
    w = A.T @ (b - A @ x)
    iters = 0
    while np.any(w > tol) and iters < max_iter:
        t = int(np.argmax(w))
        passive[t] = True
        while True:
            Ap = A[:, passive]
            if Ap.size == 0:
                break
            z = np.zeros(n)
            z_passive, *_ = np.linalg.lstsq(Ap, b, rcond=None)
            z[passive] = z_passive
            if np.all(z[passive] > tol):
                x = z
                break
            negative = (z <= tol) & passive
            alpha = np.min(x[negative] / (x[negative] - z[negative]))
            x = x + alpha * (z - x)
            passive[(np.abs(x) <= tol) & passive] = False
        w = A.T @ (b - A @ x)
        iters += 1
    return x


def _bounded_nnls(
    A: np.ndarray,
    b: np.ndarray,
    upper_bounds: np.ndarray,
    *,
    tol: float = 1e-10,
    max_iter: int = 10000,
) -> np.ndarray:
    """Solve non-negative least squares with optional per-column upper bounds."""
    if A.size == 0:
        return np.zeros(A.shape[1])
    upper = np.asarray(upper_bounds, dtype=float)
    if upper.shape != (A.shape[1],):
        raise ValueError("upper_bounds must match the number of fertilizer columns")
    if np.any(np.isnan(upper)) or np.any(upper < 0.0):
        raise ValueError("upper_bounds must be non-negative")
    if np.all(np.isinf(upper)):
        return _nnls(A, b, tol=tol)

    x = np.zeros(A.shape[1])
    usable = upper > 0.0
    if not np.any(usable):
        return x
    column_scale = np.linalg.norm(A[:, usable], axis=0)
    column_scale[column_scale <= tol] = 1.0
    result = lsq_linear(
        A[:, usable] / column_scale,
        b,
        bounds=(0.0, upper[usable] * column_scale),
        method="bvls",
        tol=1e-12,
        max_iter=max_iter,
    )
    x[usable] = result.x / column_scale
    return np.clip(x, 0.0, upper)


def _normalize_targets(targets: Dict[str, float]) -> Dict[str, float]:
    cleaned: Dict[str, float] = {}
    for key, value in (targets or {}).items():
        if key is None:
            continue
        key_text = str(key)
        if key_text not in ALLOWED_TARGET_KEYS:
            raise ValueError(f"Invalid target key: {key_text}")
        target_value = non_negative_float(value, f"target {key_text}")
        cleaned[key_text] = target_value
    return cleaned


def _objective_keys(
    targets: Dict[str, float],
    *,
    nitrogen_objective_mode: str = "as_targets",
    s_objective_enabled: bool = False,
) -> List[str]:
    if nitrogen_objective_mode not in NITROGEN_OBJECTIVE_MODES:
        allowed = ", ".join(sorted(NITROGEN_OBJECTIVE_MODES))
        raise ValueError(f"Unknown nitrogen_objective_mode: {nitrogen_objective_mode!r}; expected one of {allowed}")
    keys = []
    for key, val in targets.items():
        include_zero_n_form = nitrogen_objective_mode == "n_forms_only" and key in N_FORM_KEYS
        if val == 0 and not include_zero_n_form:
            continue
        key_upper = key.upper()
        if key_upper in ALWAYS_IGNORED_TARGETS:
            continue
        if key_upper in S_TARGETS and not s_objective_enabled:
            continue
        keys.append(key)
    if nitrogen_objective_mode == "n_total_only":
        return [key for key in keys if key not in N_FORM_KEYS]
    if nitrogen_objective_mode == "n_forms_only":
        return [key for key in keys if key != "N_total"]
    return keys


def _fertilizer_element_contrib_per_g(
    fert: Fertilizer, mm: Dict[str, float], *, urea_as_nh4: bool = False
) -> Dict[str, float]:
    elements: Dict[str, float] = {}
    wf = float(fert.weight_factor or 1.0)

    def add(key: str, value: float) -> None:
        if value == 0:
            return
        elements[key] = elements.get(key, 0.0) + value

    for form, frac in fert.comp.items():
        mg_per_g = float(frac) * 1000.0 * wf
        n_form_key = FERTILIZER_N_FORM_OUTPUT_KEYS.get("NH4" if form == "UREA" and urea_as_nh4 else form)
        if n_form_key is not None:
            add("N_total", mg_per_g)
            add(n_form_key, mg_per_g)
            continue
        if form in OXIDE_ELEMENT_FORMS:
            element, mg_el = _oxide_to_element(mg_per_g, mm, form)
            add(element, mg_el)
            continue
        if form in OTHER_ELEMENT_FORMS:
            element, mg_el = _form_to_element(mg_per_g, mm, form)
            add(element, mg_el)
            continue
        if form == "HCO3":
            add("HCO3", mg_per_g)
            continue

    return elements


def _build_row_scales(
    objective_keys: List[str],
    targets_raw: Dict[str, float],
    b: np.ndarray,
    *,
    eps_mg_per_l: float = 1.0,
) -> np.ndarray:
    scales = np.zeros(len(objective_keys))
    for idx, key in enumerate(objective_keys):
        target_i = abs(float(targets_raw.get(key, 0.0)))
        b_i = abs(float(b[idx]))
        scales[idx] = max(target_i, b_i, eps_mg_per_l)
    return scales


def _nnls_weighted_irls(
    A: np.ndarray,
    b: np.ndarray,
    *,
    scales: np.ndarray,
    priority_factors: np.ndarray | None,
    overshoot_only_weights: np.ndarray | None,
    overshoot_penalty: float,
    max_outer_iter: int,
    tol: float,
    rtol: float,
    upper_bounds: np.ndarray,
) -> np.ndarray:
    if A.size == 0:
        return np.array([])
    if priority_factors is None:
        priority_factors = np.ones_like(scales)
    base_w = priority_factors / np.maximum(scales, tol)
    overshoot_only = overshoot_only_weights
    if overshoot_only is None:
        overshoot_only = np.zeros_like(base_w)
    A_weighted = A * base_w[:, None]
    b_weighted = b * base_w
    x = _bounded_nnls(A_weighted, b_weighted, upper_bounds, tol=tol)
    for _ in range(max_outer_iter - 1):
        r = A @ x - b
        w = base_w * (1.0 + overshoot_penalty * (r > 0)) + overshoot_only * (r > 0)
        A_weighted = A * w[:, None]
        b_weighted = b * w
        x_new = _bounded_nnls(A_weighted, b_weighted, upper_bounds, tol=tol)
        if np.max(np.abs(x_new - x)) <= rtol * max(1.0, np.max(np.abs(x))):
            x = x_new
            break
        x = x_new
    return x


def _build_base_priority(
    objective_keys: List[str],
    *,
    n_form_priority_weights: Dict[str, float],
) -> np.ndarray:
    base_priority = np.ones(len(objective_keys), dtype=float)
    for idx, key in enumerate(objective_keys):
        if key in n_form_priority_weights:
            base_priority[idx] *= max(0.0, float(n_form_priority_weights[key]))
    n_total_priority = None
    for idx, key in enumerate(objective_keys):
        if key == "N_total":
            n_total_priority = base_priority[idx]
            break
    if n_total_priority is not None:
        for idx, key in enumerate(objective_keys):
            if key in ("N_NO3", "N_NH4", "N_UREA"):
                base_priority[idx] = min(base_priority[idx], n_total_priority)
    return base_priority


def _build_matrix(
    fertilizers: List[Fertilizer],
    mm: Dict[str, float],
    keys: List[str],
    liters: float,
    *,
    urea_as_nh4: bool = False,
) -> np.ndarray:
    matrix = np.zeros((len(keys), len(fertilizers)))
    for col, fert in enumerate(fertilizers):
        contrib = _fertilizer_element_contrib_per_g(fert, mm, urea_as_nh4=urea_as_nh4)
        for row, key in enumerate(keys):
            matrix[row, col] = contrib.get(key, 0.0) / liters
    return matrix


def _build_n_total_overshoot_weights(
    objective_keys: List[str],
    scales: np.ndarray,
    base_priority: np.ndarray,
    governor_weight: float,
) -> np.ndarray:
    weights = np.zeros(len(objective_keys), dtype=float)
    for idx, key in enumerate(objective_keys):
        if key == "N_total":
            scale = max(scales[idx], 1e-12)
            weights[idx] = (base_priority[idx] / scale) * max(0.0, float(governor_weight))
    return weights


def _solve_weights(
    A: np.ndarray,
    b: np.ndarray,
    fixed: np.ndarray,
    variable_mask: np.ndarray,
    *,
    relative_weighting: bool = False,
    objective_keys: List[str] | None = None,
    targets_raw: Dict[str, float] | None = None,
    n_form_priority_weights: Dict[str, float] | None = None,
    n_total_governor_enabled: bool = False,
    n_total_governor_weight: float = 1.0,
    overshoot_penalty: float = 1.0,
    irls_max_outer_iter: int = 4,
    scale_eps_mg_per_l: float = 1.0,
    upper_bounds: np.ndarray | None = None,
) -> np.ndarray:
    if A.size == 0:
        return np.array([])
    if fixed.size:
        b = b - A @ fixed
    A_var = A[:, variable_mask]
    if A_var.size == 0:
        return np.zeros(int(variable_mask.sum()))
    variable_upper_bounds = (
        np.full(A_var.shape[1], np.inf)
        if upper_bounds is None
        else np.asarray(upper_bounds, dtype=float)[variable_mask]
    )
    if not relative_weighting:
        return _bounded_nnls(A_var, b, variable_upper_bounds)
    if objective_keys is None or targets_raw is None:
        raise ValueError("objective_keys and targets_raw are required when relative_weighting is enabled")
    scales = _build_row_scales(objective_keys, targets_raw, b, eps_mg_per_l=scale_eps_mg_per_l)
    base_priority = _build_base_priority(
        objective_keys,
        n_form_priority_weights=n_form_priority_weights or {},
    )
    overshoot_only_weights = None
    if n_total_governor_enabled:
        overshoot_only_weights = _build_n_total_overshoot_weights(
            objective_keys,
            scales,
            base_priority,
            n_total_governor_weight,
        )
    return _nnls_weighted_irls(
        A_var,
        b,
        scales=scales,
        priority_factors=base_priority,
        overshoot_only_weights=overshoot_only_weights,
        overshoot_penalty=overshoot_penalty,
        max_outer_iter=irls_max_outer_iter,
        tol=1e-10,
        rtol=1e-6,
        upper_bounds=variable_upper_bounds,
    )


def _score_percent_errors(
    objective_keys: List[str],
    targets_raw: Dict[str, float],
    achieved_elements: Dict[str, float],
    *,
    scale_eps_mg_per_l: float = 1.0,
) -> tuple[float, ...]:
    errors = _objective_percent_errors(
        objective_keys, targets_raw, achieved_elements, scale_eps_mg_per_l=scale_eps_mg_per_l
    )
    return (max(errors, default=0.0),)


def _signed_percent_error(target: float, achieved: float) -> float:
    return 0.0 if target == 0.0 else (achieved - target) / target * 100.0


def _objective_percent_errors(
    objective_keys: List[str],
    targets_raw: Dict[str, float],
    achieved_elements: Dict[str, float],
    *,
    scale_eps_mg_per_l: float = 1.0,
) -> tuple[float, ...]:
    errors: list[float] = []
    for key in objective_keys:
        target = float(targets_raw.get(key, 0.0))
        achieved_val = float(achieved_elements.get(key, 0.0))
        error = (
            achieved_val / scale_eps_mg_per_l * 100.0 if target == 0.0 else _signed_percent_error(target, achieved_val)
        )
        errors.append(abs(error))
    return tuple(errors)


def _solver_config_value_matches_default(key: str, value: object) -> bool:
    if key not in DEFAULT_SOLVER_CONFIG:
        return False
    default_value = DEFAULT_SOLVER_CONFIG[key]
    if isinstance(default_value, bool):
        return bool(value) is default_value
    if isinstance(default_value, int) and not isinstance(default_value, bool):
        try:
            return int(value) == default_value
        except (TypeError, ValueError):
            return False
    if isinstance(default_value, float):
        try:
            return abs(float(value) - default_value) <= 1e-12
        except (TypeError, ValueError):
            return False
    return str(value) == str(default_value)


def _uses_default_solver_portfolio(solver_config: Dict[str, object]) -> bool:
    if not solver_config:
        return True
    return all(
        _solver_config_value_matches_default(str(key), value)
        for key, value in solver_config.items()
        if key not in NON_TUNING_CONFIG_KEYS
    )


def _percent_errors(
    keys: list[str],
    targets_raw: Dict[str, float],
    achieved_elements: Dict[str, float],
) -> list[float]:
    errors: list[float] = []
    for key in keys:
        target_value = float(targets_raw.get(key, 0.0))
        if target_value == 0.0:
            continue
        achieved_value = float(achieved_elements.get(key, 0.0))
        errors.append(_signed_percent_error(target_value, achieved_value))
    return errors


def _rms_percent_error(
    keys: list[str],
    targets_raw: Dict[str, float],
    achieved_elements: Dict[str, float],
) -> float:
    errors = _percent_errors(keys, targets_raw, achieved_elements)
    if not errors:
        return 0.0
    squared_errors = [error**2 for error in errors]
    return float(np.sqrt(sum(squared_errors) / len(squared_errors)))


def _max_percent_error(
    keys: list[str],
    targets_raw: Dict[str, float],
    achieved_elements: Dict[str, float],
) -> float:
    return max((abs(error) for error in _percent_errors(keys, targets_raw, achieved_elements)), default=0.0)


def _default_portfolio_score(
    objective_keys: List[str],
    targets_raw: Dict[str, float],
    achieved_elements: Dict[str, float],
) -> tuple[float, ...]:
    objective_key_set = set(objective_keys)
    n_total_error = _max_percent_error(["N_total"], targets_raw, achieved_elements)
    macro_keys = [key for key in DEFAULT_PORTFOLIO_MACRO_KEYS if key in objective_key_set]
    micro_keys = [key for key in DEFAULT_PORTFOLIO_MICRO_KEYS if key in objective_key_set]
    other_keys = [
        key
        for key in objective_keys
        if key not in {"N_total", *DEFAULT_PORTFOLIO_MACRO_KEYS, *DEFAULT_PORTFOLIO_MICRO_KEYS, *N_FORM_KEYS}
    ]
    scores = (
        n_total_error,
        _max_percent_error(macro_keys, targets_raw, achieved_elements),
        _rms_percent_error(macro_keys, targets_raw, achieved_elements),
        _rms_percent_error(micro_keys, targets_raw, achieved_elements),
        _max_percent_error(micro_keys, targets_raw, achieved_elements),
        _rms_percent_error(other_keys, targets_raw, achieved_elements),
    )
    # Rounding noise in a leading score must not decide the comparison.
    return tuple(round(score, PORTFOLIO_SCORE_DECIMALS) for score in scores)


def _singleton_supplier_pass(
    *,
    A: np.ndarray,
    x_full: np.ndarray,
    variable_mask_full: np.ndarray,
    objective_keys: List[str],
    targets_raw: Dict[str, float],
    achieved_elements: Dict[str, float],
    share_threshold: float,
    max_regress_pp: float,
    skip_keys: set[str] | None,
    recompute_achieved_fn: Callable[[np.ndarray], Dict[str, float]],
    mode: str = "overshoot",
    use_potential_share: bool = False,
    upper_bounds_full: np.ndarray | None = None,
    scale_eps_mg_per_l: float = 1.0,
) -> tuple[np.ndarray, Dict[str, float]]:
    adjusted = x_full.copy()
    skip = skip_keys or set()
    for row, key in enumerate(objective_keys):
        if key in skip:
            continue
        contrib_row = A[row, :] * adjusted
        sum_row = float(np.sum(contrib_row))
        potential_row = np.clip(A[row, :], 0.0, None)
        sum_potential = float(np.sum(potential_row))
        if sum_potential <= 0:
            continue
        if use_potential_share or sum_row <= 0:
            base_row = potential_row
            share_denominator = sum_potential
        else:
            base_row = contrib_row
            share_denominator = sum_row
        j_star = int(np.argmax(base_row))
        share = base_row[j_star] / share_denominator if share_denominator > 0 else 0.0
        if share < share_threshold:
            continue
        if not variable_mask_full[j_star]:
            continue
        if A[row, j_star] <= 0:
            continue
        target_value = float(targets_raw.get(key, 0.0))
        achieved_value = float(achieved_elements.get(key, 0.0))
        delta_mg_l = achieved_value - target_value
        if mode == "overshoot":
            if delta_mg_l <= 0:
                continue
            delta_g = delta_mg_l / A[row, j_star]
            if delta_g <= 0:
                continue
            proposed = adjusted.copy()
            proposed[j_star] = max(0.0, adjusted[j_star] - delta_g)
        elif mode == "underfill":
            if delta_mg_l >= 0:
                continue
            delta_g = (-delta_mg_l) / A[row, j_star]
            if delta_g <= 0:
                continue
            proposed = adjusted.copy()
            proposed[j_star] = adjusted[j_star] + delta_g
            if upper_bounds_full is not None:
                proposed[j_star] = min(proposed[j_star], upper_bounds_full[j_star])
        else:
            raise ValueError(f"Unknown singleton supplier mode: {mode}")
        achieved_new = recompute_achieved_fn(proposed)
        old_errors = _objective_percent_errors(
            objective_keys, targets_raw, achieved_elements, scale_eps_mg_per_l=scale_eps_mg_per_l
        )
        new_errors = _objective_percent_errors(
            objective_keys, targets_raw, achieved_new, scale_eps_mg_per_l=scale_eps_mg_per_l
        )
        improves = (mode == "overshoot" and achieved_new.get(key, 0.0) <= achieved_elements.get(key, 0.0)) or (
            mode == "underfill" and achieved_new.get(key, 0.0) >= achieved_elements.get(key, 0.0)
        )
        regression_ok = all(
            new_val <= old_val + max_regress_pp for new_val, old_val in zip(new_errors, old_errors, strict=True)
        )
        if improves and regression_ok:
            adjusted = proposed
            achieved_elements = achieved_new
    return adjusted, achieved_elements


def _build_solution_payload(
    *,
    weights: np.ndarray,
    allowed: List[Fertilizer],
    liters: float,
    recipe: dict,
) -> tuple[list[dict[str, float | str]], dict]:
    ferts_out: list[dict[str, float | str]] = []
    for idx, fert in enumerate(allowed):
        grams = float(weights[idx])
        if grams > SOLVER_OUTPUT_DOSE_EPSILON:
            ferts_out.append({"name": fert.name, "grams": grams})
    recipe_payload = {
        "liters": liters,
        "fertilizers": ferts_out,
        "urea_as_nh4": bool(recipe.get("urea_as_nh4", False)),
    }
    return ferts_out, recipe_payload


def _resolve_water_profile(
    recipe: dict,
    water_profile_data: dict | None,
    water_profile_path: Path | None,
) -> dict:
    if water_profile_data is not None:
        return water_profile_data
    if water_profile_path is not None:
        return load_water_profile_data(water_profile_path)
    water_profile_value = recipe.get("water_profile")
    if isinstance(water_profile_value, dict):
        return water_profile_value
    if not water_profile_value:
        water_profile_value = "default"
    return load_water_profile_data(resolve_water_profile_name(str(water_profile_value)))


@dataclass
class _PreparedProblem:
    recipe: dict
    fertilizers: Dict[str, Fertilizer]
    molar_masses: Dict[str, float]
    liters: float
    water_mg_l: Dict[str, float]
    osmosis_percent: float
    targets: Dict[str, float]
    objective_keys: List[str]
    ignored_elements: List[str]
    target_priorities: Dict[str, Dict[str, int]]
    allowed: List[Fertilizer]
    fixed_weights: np.ndarray
    variable_mask: np.ndarray
    upper_bounds: np.ndarray
    matrix: np.ndarray
    remaining_targets: np.ndarray
    water_elements: Dict[str, float]
    solver_config: dict[str, Any]


_Variant = tuple[bool, bool, bool]
_VariantResult = tuple[list[dict[str, float | str]], dict[str, float]]


class _VariantRunner:
    def __init__(self, problem: _PreparedProblem) -> None:
        self.problem = problem
        self._solved_variants: dict[_Variant, _VariantResult] = {}

    def _build_solution_for_weights(self, weights: np.ndarray) -> _VariantResult:
        problem = self.problem
        fertilizers_out, recipe_payload = _build_solution_payload(
            weights=weights,
            allowed=problem.allowed,
            liters=problem.liters,
            recipe=problem.recipe,
        )
        achieved_solution = compute_solution(
            recipe_payload,
            problem.fertilizers,
            problem.molar_masses,
            problem.water_mg_l,
            osmosis_percent=problem.osmosis_percent,
        )
        return fertilizers_out, achieved_solution.elements_mg_l

    def _achieved_for_weights(self, weights: np.ndarray) -> Dict[str, float]:
        return self._build_solution_for_weights(weights)[1]

    def _apply_singleton_pass(
        self,
        weights: np.ndarray,
        achieved_elements: Dict[str, float],
        *,
        mode: str,
        share_threshold: float,
        use_potential_share: bool,
    ) -> tuple[np.ndarray, Dict[str, float], bool]:
        problem = self.problem
        skip_keys = {"N_total"} if problem.solver_config["n_total_governor_enabled"] else None
        updated_weights, updated_elements = _singleton_supplier_pass(
            A=problem.matrix,
            x_full=weights,
            variable_mask_full=problem.variable_mask,
            objective_keys=problem.objective_keys,
            targets_raw=problem.targets,
            achieved_elements=achieved_elements,
            share_threshold=share_threshold,
            max_regress_pp=problem.solver_config["singleton_max_regress_pp"],
            skip_keys=skip_keys,
            recompute_achieved_fn=self._achieved_for_weights,
            mode=mode,
            use_potential_share=use_potential_share,
            upper_bounds_full=problem.upper_bounds,
            scale_eps_mg_per_l=problem.solver_config["scale_eps_mg_per_l"],
        )
        changed = bool(np.any(np.abs(updated_weights - weights) > 1e-12))
        return updated_weights, updated_elements, changed

    def _solve_once(self, variant: _Variant) -> _VariantResult:
        cached = self._solved_variants.get(variant)
        if cached is not None:
            return cached

        use_relative_weighting, supplier_enabled, underfill_enabled = variant
        problem = self.problem
        config = problem.solver_config
        solved_weights = _solve_weights(
            problem.matrix,
            problem.remaining_targets,
            problem.fixed_weights,
            problem.variable_mask,
            relative_weighting=use_relative_weighting,
            objective_keys=problem.objective_keys,
            targets_raw=problem.targets,
            n_form_priority_weights=config["n_form_priority_weights"],
            n_total_governor_enabled=config["n_total_governor_enabled"],
            n_total_governor_weight=config["n_total_governor_weight"],
            overshoot_penalty=config["overshoot_penalty"],
            irls_max_outer_iter=config["irls_max_outer_iter"],
            scale_eps_mg_per_l=config["scale_eps_mg_per_l"],
            upper_bounds=problem.upper_bounds,
        )
        weights = problem.fixed_weights.copy()
        weights[problem.variable_mask] += solved_weights
        achieved_elements = self._achieved_for_weights(weights)

        if supplier_enabled:
            weights, achieved_elements, _ = self._apply_singleton_pass(
                weights,
                achieved_elements,
                mode="overshoot",
                share_threshold=config["singleton_share_threshold"],
                use_potential_share=False,
            )

        if underfill_enabled:
            for _ in range(config["singleton_underfill_max_iter"]):
                weights, achieved_elements, changed = self._apply_singleton_pass(
                    weights,
                    achieved_elements,
                    mode="underfill",
                    share_threshold=config["singleton_underfill_share_threshold"],
                    use_potential_share=True,
                )
                if not changed:
                    break

        fertilizers_out, _ = _build_solution_payload(
            weights=weights,
            allowed=problem.allowed,
            liters=problem.liters,
            recipe=problem.recipe,
        )
        result = fertilizers_out, achieved_elements
        self._solved_variants[variant] = result
        return result

    def solve(self, variant: _Variant) -> _VariantResult:
        result = self._solve_once(variant)
        use_relative_weighting, supplier_enabled, underfill_enabled = variant
        config = self.problem.solver_config
        if use_relative_weighting and not (config["n_total_governor_enabled"] or config["n_form_priority_weights"]):
            unweighted = self._solve_once((False, supplier_enabled, underfill_enabled))
            weighted_score = _score_percent_errors(
                self.problem.objective_keys,
                self.problem.targets,
                result[1],
                scale_eps_mg_per_l=config["scale_eps_mg_per_l"],
            )
            unweighted_score = _score_percent_errors(
                self.problem.objective_keys,
                self.problem.targets,
                unweighted[1],
                scale_eps_mg_per_l=config["scale_eps_mg_per_l"],
            )
            if unweighted_score < weighted_score:
                return unweighted
        return result


def _prepare_solve_problem(
    recipe: dict,
    *,
    ferts: Dict[str, Fertilizer] | None,
    mm: Dict[str, float] | None,
    water_profile_data: dict | None,
    water_profile_path: Path | None,
) -> _PreparedProblem:
    fertilizers = load_fertilizers() if ferts is None else ferts
    molar_masses = load_molar_masses() if mm is None else mm

    liters_value = recipe.get("liters", 10.0)
    liters = positive_float(10.0 if liters_value is None else liters_value, "liters")
    water_profile = _resolve_water_profile(recipe, water_profile_data, water_profile_path)
    osmosis_value = recipe.get("osmosis_percent")
    if osmosis_value is None:
        osmosis_value = water_profile.get("osmosis_percent", 0.0)
    osmosis_percent = percentage_float(osmosis_value, "osmosis_percent")
    water_mg_l = water_profile.get("mg_per_l") or {}

    targets = _normalize_targets(recipe.get("targets") or recipe.get("targets_mg_per_l") or {})
    solver_config = resolve_solver_config(recipe.get("solver_config"))
    mass_model_enabled = solver_config["solver_model"] == "mass_nnls"
    hierarchical_model_enabled = solver_config["solver_model"] == "hierarchical"
    precision_model_enabled = solver_config["solver_model"] == "precision"
    priority_model_enabled = hierarchical_model_enabled or precision_model_enabled
    automatic_model_enabled = solver_config["solver_model"] == "automatic"
    fixed_objectives = mass_model_enabled or hierarchical_model_enabled or automatic_model_enabled
    nitrogen_mode = "n_total_only" if fixed_objectives else solver_config["nitrogen_objective_mode"]
    if nitrogen_mode == "n_total_only" and targets.get("N_total", 0.0) <= 0.0:
        # Without a total, dropping the nitrogen forms would leave nitrogen uncontrolled.
        nitrogen_mode = "as_targets"
    objective_keys = _objective_keys(
        targets,
        nitrogen_objective_mode=nitrogen_mode,
        s_objective_enabled=fixed_objectives or precision_model_enabled or solver_config["s_objective_enabled"],
    )
    configured_ignored_elements = list(solver_config["ignored_elements"])
    ignored_element_set = set(configured_ignored_elements)
    target_priorities: dict[str, dict[str, int]] = {}
    if priority_model_enabled:
        configured_priorities = solver_config["target_priorities"]
        active_objective_keys: list[str] = []
        ignored_elements: list[str] = []
        for key in objective_keys:
            configured = configured_priorities.get(key, {})
            under = int(configured.get("under", DEFAULT_TARGET_PRIORITY))
            over = int(configured.get("over", DEFAULT_TARGET_PRIORITY))
            if key in ignored_element_set:
                under = 0
                over = 0
            target_priorities[key] = {"under": under, "over": over}
            if under > 0 or over > 0:
                active_objective_keys.append(key)
            else:
                ignored_elements.append(key)
        objective_keys = active_objective_keys
    else:
        ignored_elements = configured_ignored_elements
        objective_keys = [key for key in objective_keys if key not in ignored_element_set]
    if not objective_keys:
        raise ValueError(
            "No solvable targets defined (all active targets are ignored, report-only, or disabled for this model)."
        )

    allowed_names = unique_strings(
        recipe.get("fertilizers_allowed", []),
        "fertilizers_allowed",
    )
    if not allowed_names:
        raise ValueError("fertilizers_allowed must list at least one fertilizer")
    allowed: list[Fertilizer] = []
    for name in allowed_names:
        if name not in fertilizers:
            raise KeyError(f"Unknown fertilizer in fertilizers_allowed: '{name}'")
        allowed.append(fertilizers[name])

    fixed_grams: dict[str, float] = {}
    for raw_name, value in (recipe.get("fixed_grams") or {}).items():
        name = str(raw_name)
        try:
            fixed_grams[name] = non_negative_float(value, "fixed_grams")
        except ValueError as exc:
            raise ValueError(f"{exc}: {name}") from exc
    unknown_fixed = sorted(set(fixed_grams) - {fert.name for fert in allowed})
    if unknown_fixed:
        raise ValueError(f"fixed_grams not in fertilizers_allowed: {unknown_fixed}")

    fixed_weights = np.array(
        [fixed_grams.get(fert.name, 0.0) for fert in allowed],
        dtype=float,
    )
    variable_mask = np.array(
        [
            fert.name not in fixed_grams
            and not (fert.solver_max_dose_per_l is not None and fert.solver_max_dose_per_l == 0.0)
            for fert in allowed
        ],
        dtype=bool,
    )
    upper_bounds = np.array(
        [
            np.inf
            if fert.name in fixed_grams or fert.solver_max_dose_per_l is None
            else non_negative_float(
                fert.solver_max_dose_per_l,
                f"solver_max_dose_per_l for {fert.name}",
            )
            * liters
            for fert in allowed
        ],
        dtype=float,
    )

    water_only_recipe = {
        "liters": liters,
        "fertilizers": [],
        "urea_as_nh4": bool(recipe.get("urea_as_nh4", False)),
    }
    water_only = compute_solution(
        water_only_recipe,
        fertilizers,
        molar_masses,
        water_mg_l,
        osmosis_percent=osmosis_percent,
    )
    remaining_targets = np.array(
        [targets.get(key, 0.0) - water_only.elements_mg_l.get(key, 0.0) for key in objective_keys],
        dtype=float,
    )
    matrix = _build_matrix(
        allowed, molar_masses, objective_keys, liters, urea_as_nh4=bool(recipe.get("urea_as_nh4", False))
    )

    return _PreparedProblem(
        recipe=recipe,
        fertilizers=fertilizers,
        molar_masses=molar_masses,
        liters=liters,
        water_mg_l=water_mg_l,
        osmosis_percent=osmosis_percent,
        targets=targets,
        objective_keys=objective_keys,
        ignored_elements=ignored_elements,
        target_priorities=target_priorities,
        allowed=allowed,
        fixed_weights=fixed_weights,
        variable_mask=variable_mask,
        upper_bounds=upper_bounds,
        matrix=matrix,
        remaining_targets=remaining_targets,
        water_elements=water_only.elements_mg_l,
        solver_config=solver_config,
    )


def _select_solver_variant(problem: _PreparedProblem, runner: _VariantRunner) -> _VariantResult:
    config = problem.solver_config
    current_variant = (
        config["relative_weighting"],
        config["singleton_supplier_enabled"],
        config["singleton_underfill_enabled"],
    )
    best_result = runner.solve(current_variant)
    if config["nitrogen_objective_mode"] != "n_total_only" or not _uses_default_solver_portfolio(config):
        return best_result

    variants = (
        current_variant,
        (True, False, current_variant[2]),
        (False, current_variant[1], current_variant[2]),
        (False, False, current_variant[2]),
    )
    best_score = _default_portfolio_score(
        problem.objective_keys,
        problem.targets,
        best_result[1],
    )
    for candidate in dict.fromkeys(variants):
        if candidate == current_variant:
            continue
        candidate_result = runner.solve(candidate)
        candidate_score = _default_portfolio_score(
            problem.objective_keys,
            problem.targets,
            candidate_result[1],
        )
        if candidate_score < best_score:
            best_result = candidate_result
            best_score = candidate_score
    return best_result


def _build_solve_result(
    problem: _PreparedProblem,
    variant_result: _VariantResult,
    *,
    priority_stages: List[Dict[str, int | float]] | None = None,
    diagnostics: Dict[str, Any] | None = None,
) -> SolveResult:
    fertilizers_out, achieved_elements = variant_result
    errors_mg_l: dict[str, float] = {}
    errors_percent: dict[str, float] = {}
    for key in problem.objective_keys:
        target = problem.targets.get(key, 0.0)
        achieved = achieved_elements.get(key, 0.0)
        errors_mg_l[key] = achieved - target
        errors_percent[key] = _signed_percent_error(target, achieved)

    return SolveResult(
        liters=problem.liters,
        solver_model=str(problem.solver_config["solver_model"]),
        fertilizers=fertilizers_out,
        objective_elements=problem.objective_keys,
        ignored_elements=problem.ignored_elements,
        target_priorities=problem.target_priorities,
        priority_stages=priority_stages or [],
        targets_mg_l=problem.targets,
        achieved_elements_mg_l=achieved_elements,
        errors_mg_l=errors_mg_l,
        errors_percent=errors_percent,
        diagnostics=diagnostics or {},
    )


def _validate_solve_result(result: SolveResult) -> SolveResult:
    values = (
        *(float(item["grams"]) for item in result.fertilizers),
        *result.achieved_elements_mg_l.values(),
        *result.errors_mg_l.values(),
    )
    model_label = {
        "mass_nnls": "Mass NNLS",
        "hierarchical": "Hierarchical solver",
        "precision": "Precision solver",
        "automatic": "Automatic solver",
        "nnls_tuning": "NNLS + tuning solver",
    }.get(result.solver_model, f"Solver model {result.solver_model!r}")
    if not all(np.isfinite(value) for value in values):
        raise ValueError(f"{model_label} produced a non-finite result")
    if any(float(item["grams"]) < 0.0 for item in result.fertilizers):
        raise ValueError(f"{model_label} produced a negative fertilizer dose")
    return result


def _solve_mass_nnls(problem: _PreparedProblem) -> SolveResult:
    """Minimize the unweighted squared elemental error in canonical mg/L."""
    return _build_solve_result(problem, _VariantRunner(problem).solve((False, False, False)))


def _solve_hierarchical(problem: _PreparedProblem) -> SolveResult:
    variable_matrix = problem.matrix[:, problem.variable_mask]
    variable_upper_bounds = problem.upper_bounds[problem.variable_mask]
    remaining_targets = problem.remaining_targets - problem.matrix @ problem.fixed_weights
    variable_fertilizers = [
        fertilizer for fertilizer, variable in zip(problem.allowed, problem.variable_mask, strict=True) if variable
    ]
    priority_result = solve_hierarchical_priorities(
        variable_matrix,
        remaining_targets,
        variable_upper_bounds,
        [
            (
                problem.target_priorities[key]["under"],
                problem.target_priorities[key]["over"],
            )
            for key in problem.objective_keys
        ],
        np.asarray([float(fertilizer.weight_factor or 1.0) for fertilizer in variable_fertilizers], dtype=float),
    )
    weights = problem.fixed_weights.copy()
    weights[problem.variable_mask] += priority_result.doses
    variant_result = _VariantRunner(problem)._build_solution_for_weights(weights)
    return _build_solve_result(
        problem,
        variant_result,
        priority_stages=[
            {
                "priority": stage.priority,
                "max_error_mg_per_l": stage.max_error_mg_per_l,
                "total_error_mg_per_l": stage.total_error_mg_per_l,
            }
            for stage in priority_result.stages
        ],
    )


def _precision_weights(problem: _PreparedProblem) -> list[tuple[float, float]]:
    weights = []
    for key in problem.objective_keys:
        base = PRECISION_MACRO_WEIGHT if key in MACRO_TARGET_KEYS else 1.0
        priorities = problem.target_priorities[key]
        under, over = (PRECISION_PRIORITY_WEIGHTS[priorities[direction]] for direction in ("under", "over"))
        weights.append((base * (under or PRECISION_REPORT_ONLY_WEIGHT), base * (over or PRECISION_REPORT_ONLY_WEIGHT)))
    return weights


def _solve_precision(problem: _PreparedProblem) -> SolveResult:
    config = problem.solver_config
    scales = np.array([problem.targets.get(key, 0.0) for key in problem.objective_keys], dtype=float)
    scales[scales <= 0.0] = config["scale_eps_mg_per_l"]
    limits: dict[str, float] = config["concentration_limits"]
    limit_matrix = _build_matrix(
        problem.allowed,
        problem.molar_masses,
        list(limits),
        problem.liters,
        urea_as_nh4=bool(problem.recipe.get("urea_as_nh4", False)),
    )
    unavoidable = limit_matrix @ problem.fixed_weights + np.array(
        [problem.water_elements.get(key, 0.0) for key in limits], dtype=float
    )
    limit_values = np.array(list(limits.values()), dtype=float)
    variable_fertilizers = [
        fertilizer for fertilizer, variable in zip(problem.allowed, problem.variable_mask, strict=True) if variable
    ]
    solved = solve_precision(
        problem.matrix[:, problem.variable_mask],
        problem.remaining_targets - problem.matrix @ problem.fixed_weights,
        scales,
        problem.upper_bounds[problem.variable_mask],
        _precision_weights(problem),
        np.array([float(fertilizer.weight_factor or 1.0) for fertilizer in variable_fertilizers], dtype=float),
        hit_tolerance=config["hit_tolerance_percent"] / 100.0,
        limit_matrix=limit_matrix[:, problem.variable_mask],
        limits=limit_values - unavoidable,
        dose_step=config["dose_step"],
    )
    weights = problem.fixed_weights.copy()
    weights[problem.variable_mask] += solved.doses
    variant_result = _VariantRunner(problem)._build_solution_for_weights(weights)
    achieved = variant_result[1]
    errors = _objective_percent_errors(
        problem.objective_keys, problem.targets, achieved, scale_eps_mg_per_l=config["scale_eps_mg_per_l"]
    )
    return _build_solve_result(
        problem,
        variant_result,
        diagnostics={
            "targets_hit": sum(error <= config["hit_tolerance_percent"] + 1e-4 for error in errors),
            "targets_total": len(errors),
            "proven_optimal": solved.proven_optimal,
            "cost": solved.cost,
            "cost_lower_bound": solved.lower_bound,
            # Water or fixed doses alone already exceed these limits.
            "limits_exceeded": [
                key for key, limit, base in zip(limits, limit_values, unavoidable, strict=True) if base > limit + 1e-9
            ],
        },
    )


def _solve_automatic(problem: _PreparedProblem) -> SolveResult:
    scales = np.array([problem.targets[key] for key in problem.objective_keys], dtype=float)
    weights = problem.fixed_weights.copy()
    weights[problem.variable_mask] += solve_automatic(
        problem.matrix[:, problem.variable_mask],
        problem.remaining_targets - problem.matrix @ problem.fixed_weights,
        scales,
        problem.upper_bounds[problem.variable_mask],
        problem.objective_keys,
    )
    return _build_solve_result(problem, _VariantRunner(problem)._build_solution_for_weights(weights))


def solve_recipe_data(
    recipe: dict,
    *,
    ferts: Dict[str, Fertilizer] | None = None,
    mm: Dict[str, float] | None = None,
    water_profile_data: dict | None = None,
    water_profile_path: Path | None = None,
) -> SolveResult:
    problem = _prepare_solve_problem(
        recipe,
        ferts=ferts,
        mm=mm,
        water_profile_data=water_profile_data,
        water_profile_path=water_profile_path,
    )
    if problem.solver_config["solver_model"] == "mass_nnls":
        result = _solve_mass_nnls(problem)
    elif problem.solver_config["solver_model"] == "hierarchical":
        result = _solve_hierarchical(problem)
    elif problem.solver_config["solver_model"] == "precision":
        result = _solve_precision(problem)
    elif problem.solver_config["solver_model"] == "automatic":
        result = _solve_automatic(problem)
    else:
        result = _build_solve_result(problem, _select_solver_variant(problem, _VariantRunner(problem)))
    return _validate_solve_result(result)


def solve_recipe(
    recipe_path: Path,
    water_profile_path: Path | None = None,
    solver_config_overrides: dict | None = None,
) -> SolveResult:
    recipe = load_recipe(recipe_path)
    if solver_config_overrides:
        recipe = dict(recipe)
        solver_config = dict(recipe.get("solver_config") or {})
        solver_config.update(solver_config_overrides)
        recipe["solver_config"] = solver_config
    return solve_recipe_data(recipe, water_profile_path=water_profile_path)
