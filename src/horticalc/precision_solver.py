"""Exact target matching: relative L1 error plus a fixed charge for every missed target."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Sequence

import numpy as np
from scipy.optimize import Bounds, LinearConstraint

from .highs import linprog, milp

# A missed target costs as much as this much additional relative deviation.
MISS_PENALTY = 0.25
# Doses may move this many scale steps away from the continuous optimum.
DOSE_STEP_RADIUS = 2
TIME_LIMIT_SECONDS = 2.0
COST_TOLERANCE = 1e-7
TIE_BREAK_SLACK = 1e-10
# Below this relative difference a lower mass is numerical noise.
MASS_TOLERANCE = 1e-6
# The tie-break slack leaves scaled doses that supply less than this share of any target.
TRACE_DOSE = 1e-5
LP_OPTIONS = {"primal_feasibility_tolerance": 1e-10, "dual_feasibility_tolerance": 1e-10}
HIT_TOLERANCE = 1e-7


@dataclass(frozen=True)
class PrecisionSolveResult:
    doses: np.ndarray
    cost: float
    lower_bound: float
    proven_optimal: bool


@dataclass(frozen=True)
class _Problem:
    """`matrix @ scaled_doses + under - over = targets`, all rows relative to their target."""

    matrix: np.ndarray
    targets: np.ndarray
    upper: np.ndarray
    under_weights: np.ndarray
    over_weights: np.ndarray
    limit_matrix: np.ndarray
    limits: np.ndarray
    masses: np.ndarray
    tolerance: float

    def cost(self, doses: np.ndarray) -> float:
        residual = self.matrix @ doses - self.targets
        cost = 0.0
        for error, weights in ((-residual, self.under_weights), (residual, self.over_weights)):
            error = np.maximum(error, 0.0)
            cost += float(weights @ (error + MISS_PENALTY * (error > self.tolerance + HIT_TOLERANCE)))
        return cost

    def feasible(self, doses: np.ndarray) -> bool:
        return bool(
            np.all(doses >= 0.0)
            and np.all(doses <= self.upper * (1.0 + 1e-9))
            and np.all(self.limit_matrix @ doses <= self.limits + 1e-9 * np.maximum(1.0, self.limits))
        )

    def improves(self, candidate: np.ndarray, incumbent: np.ndarray) -> bool:
        """Prefer a lower cost, then the lower product mass among numerically equal costs."""
        if not self.feasible(candidate):
            return False
        cost_change = self.cost(candidate) - self.cost(incumbent)
        if abs(cost_change) > COST_TOLERANCE:
            return cost_change < 0.0
        return float(self.masses @ candidate) < float(self.masses @ incumbent) * (1.0 - MASS_TOLERANCE)


def _linear_doses(problem: _Problem, under_upper: np.ndarray, over_upper: np.ndarray) -> np.ndarray | None:
    """Minimize the weighted L1 error within residual bounds, then the product mass among equal optima."""
    rows, columns = problem.matrix.shape
    equality = np.hstack([problem.matrix, np.eye(rows), -np.eye(rows)])
    limit_rows = np.hstack([problem.limit_matrix, np.zeros((len(problem.limits), 2 * rows))])
    upper = np.concatenate([problem.upper, under_upper, over_upper])
    bounds = np.column_stack([np.zeros_like(upper), upper])
    cost = np.concatenate([np.zeros(columns), problem.under_weights, problem.over_weights])

    def solve(objective: np.ndarray, matrix: np.ndarray, targets: np.ndarray):
        return linprog(
            objective,
            A_ub=matrix if len(targets) else None,
            b_ub=targets if len(targets) else None,
            A_eq=equality,
            b_eq=problem.targets,
            bounds=bounds,
            method="highs",
            options=LP_OPTIONS,
        )

    first = solve(cost, limit_rows, problem.limits)
    if not first.success:
        return None
    retained = first.fun + TIE_BREAK_SLACK * max(1.0, abs(first.fun))
    lightest = solve(
        np.concatenate([problem.masses, np.zeros(2 * rows)]),
        np.vstack([limit_rows, cost]),
        np.append(problem.limits, retained),
    )
    best = lightest if lightest.success else first
    return np.clip(best.x[:columns], 0.0, problem.upper)


def _mixed_integer(
    problem: _Problem,
    incumbent_cost: float,
    *,
    steps: np.ndarray | None = None,
    step_bounds: tuple[np.ndarray, np.ndarray] | None = None,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, float, bool] | None:
    """Return doses, hit bounds per direction, a proven lower bound, and the optimality flag."""
    rows, columns = problem.matrix.shape
    weights = np.concatenate([problem.under_weights, problem.over_weights])
    # No optimum can spend more on one residual than the incumbent spends in total.
    # The slack keeps HiGHS from rejecting solutions that sit exactly on the bound.
    residual_upper = incumbent_cost / np.maximum(weights, 1e-12) * (1.0 + 1e-3) + 1e-3 + problem.tolerance
    residual_upper[:rows] = np.minimum(residual_upper[:rows], np.maximum(problem.targets, 0.0))
    variable_count = columns + 4 * rows
    dose_columns = problem.matrix if steps is None else problem.matrix * steps
    limit_columns = problem.limit_matrix if steps is None else problem.limit_matrix * steps

    equality = np.hstack([dose_columns, np.eye(rows), -np.eye(rows), np.zeros((rows, 2 * rows))])
    hits = np.hstack([np.zeros((2 * rows, columns)), np.eye(2 * rows), -np.diag(residual_upper)])
    constraints = [
        LinearConstraint(equality, problem.targets, problem.targets),
        LinearConstraint(hits, -np.inf, problem.tolerance),
    ]
    if len(problem.limits):
        limits = np.hstack([limit_columns, np.zeros((len(problem.limits), 4 * rows))])
        constraints.append(LinearConstraint(limits, -np.inf, problem.limits))

    lower = np.zeros(variable_count)
    upper = np.concatenate([problem.upper, residual_upper, np.ones(2 * rows)])
    integrality = np.concatenate([np.zeros(columns + 2 * rows), np.ones(2 * rows)])
    if step_bounds is not None:
        lower[:columns], upper[:columns] = step_bounds
        integrality[:columns] = 1
    result = milp(
        np.concatenate([np.zeros(columns), weights, MISS_PENALTY * weights]),
        integrality=integrality,
        bounds=Bounds(lower, upper),
        constraints=constraints,
        options={"time_limit": TIME_LIMIT_SECONDS, "mip_rel_gap": 1e-6, "presolve": False},
    )
    lower_bound = result.mip_dual_bound
    lower_bound = 0.0 if lower_bound is None or not np.isfinite(lower_bound) else max(0.0, float(lower_bound))
    if result.x is None:
        return None
    doses = result.x[:columns] if steps is None else np.round(result.x[:columns]) * steps
    missed = result.x[columns + 2 * rows :] > 0.5
    allowed = np.where(missed, np.inf, problem.tolerance)
    return np.maximum(doses, 0.0), allowed[:rows], allowed[rows:], lower_bound, bool(result.success)


def _rounded_doses(problem: _Problem, doses: np.ndarray, steps: np.ndarray) -> np.ndarray:
    nearest = np.round(doses / steps) * steps
    return nearest if problem.feasible(nearest) else np.floor(doses / steps + 1e-9) * steps


def solve_precision(
    matrix: np.ndarray,
    targets: np.ndarray,
    scales: np.ndarray,
    upper_bounds: np.ndarray,
    weights: Sequence[tuple[float, float]],
    masses: np.ndarray,
    *,
    hit_tolerance: float,
    limit_matrix: np.ndarray | None = None,
    limits: np.ndarray | None = None,
    dose_step: float = 0.0,
) -> PrecisionSolveResult:
    """Choose doses that hit as many weighted targets as possible without wrecking the rest.

    `targets` are the concentrations still missing after water and fixed doses,
    `scales` the requested targets, and `weights` the (under, over) weight per
    row. The objective is the weighted relative deviation plus `MISS_PENALTY`
    for each direction outside `hit_tolerance`. `limits` are hard caps on
    additional concentration. A positive `dose_step` restricts doses to its
    multiples.
    """
    rows, columns = matrix.shape
    direction_weights = np.asarray(weights, dtype=float).reshape(rows, 2)
    relative = matrix / scales[:, None]
    column_scale = np.max(np.abs(relative), axis=0, initial=0.0)
    # Products without any objective nutrient can only add mass.
    active = (column_scale > 0.0) & (upper_bounds > 0.0)
    if not np.any(active):
        return PrecisionSolveResult(np.zeros(columns), 0.0, 0.0, True)
    column_scale = column_scale[active]
    raw_limits = np.zeros((0, columns)) if limit_matrix is None else limit_matrix
    limit_values = np.zeros(0) if limits is None else np.maximum(limits, 0.0)
    limit_scale = np.maximum(limit_values, 1.0)
    mass_per_unit = masses[active] / column_scale
    problem = _Problem(
        matrix=relative[:, active] / column_scale,
        targets=targets / scales,
        upper=upper_bounds[active] * column_scale,
        under_weights=direction_weights[:, 0],
        over_weights=direction_weights[:, 1],
        limit_matrix=raw_limits[:, active] / column_scale / limit_scale[:, None],
        limits=limit_values / limit_scale,
        masses=mass_per_unit / np.max(mass_per_unit),
        tolerance=hit_tolerance,
    )

    unbounded = np.full(rows, np.inf)
    best = _linear_doses(problem, unbounded, unbounded)
    if best is None:
        raise ValueError("Precision solver failed to find a feasible recipe")
    best_cost = problem.cost(best)
    lower_bound = 0.0
    proven = best_cost <= COST_TOLERANCE
    if not proven:
        mixed = _mixed_integer(problem, best_cost)
        if mixed is not None:
            _, under_upper, over_upper, lower_bound, proven = mixed
            # Re-solving with fixed hits removes the integer feasibility tolerance from the doses.
            polished = _linear_doses(problem, under_upper, over_upper)
            for candidate in (polished, mixed[0]):
                if candidate is not None and problem.improves(candidate, best):
                    best, best_cost = candidate, problem.cost(candidate)
            proven = proven and best_cost <= lower_bound + 1e-5 * max(1.0, best_cost)
    trimmed = np.where(best < TRACE_DOSE, 0.0, best)
    if problem.feasible(trimmed) and problem.cost(trimmed) <= best_cost + COST_TOLERANCE:
        best, best_cost = trimmed, problem.cost(trimmed)

    if dose_step > 0.0:
        steps = dose_step * column_scale
        continuous = best
        best = _rounded_doses(problem, continuous, steps)
        best_cost = problem.cost(best)
        lowest = np.maximum(np.floor(continuous / steps) - DOSE_STEP_RADIUS, 0.0)
        highest = np.minimum(np.ceil(continuous / steps) + DOSE_STEP_RADIUS, np.floor(problem.upper / steps + 1e-9))
        mixed = _mixed_integer(problem, best_cost, steps=steps, step_bounds=(np.minimum(lowest, highest), highest))
        if mixed is not None and problem.improves(mixed[0], best):
            best, best_cost = mixed[0], problem.cost(mixed[0])
        # The step search is local, so only the continuous bound remains a proof.
        proven = best_cost <= lower_bound + 1e-5 * max(1.0, best_cost)

    doses = np.zeros(columns)
    doses[active] = best / column_scale
    if dose_step > 0.0:
        doses = np.round(doses / dose_step) * dose_step
    return PrecisionSolveResult(doses, best_cost, min(lower_bound, best_cost), bool(proven))
