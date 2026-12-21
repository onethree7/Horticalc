"""Balanced doses without user priorities: rising penalties per nutrient group."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.optimize import linprog

# Each curve lists (relative deviation, penalty slope from there on). Slopes
# must rise so that the problem stays convex and has one global optimum.
Curve = tuple[tuple[float, float], ...]


@dataclass(frozen=True)
class NutrientRule:
    under: Curve
    over: Curve


def _scaled(curve: Curve, weight: float) -> Curve:
    return tuple((start, slope * weight) for start, slope in curve)


MACRO_CURVE: Curve = ((0.0, 1.0), (0.03, 4.0), (0.10, 12.0), (0.25, 30.0))
NITROGEN_RULE = NutrientRule(_scaled(MACRO_CURVE, 10.0), _scaled(MACRO_CURVE, 10.0))
MACRO_RULE = NutrientRule(_scaled(MACRO_CURVE, 2.0), _scaled(MACRO_CURVE, 2.0))
# Extra sulfur is the accepted price for reaching magnesium and potassium.
SULFUR_RULE = NutrientRule(((0.0, 0.5), (0.1, 2.0), (0.3, 8.0)), ((0.0, 0.05), (2.0, 0.5), (4.0, 4.0)))
# Iron, manganese, and zinc must not collapse.
MAIN_TRACE_RULE = NutrientRule(
    ((0.0, 0.5), (0.2, 1.5), (0.5, 4.0)),
    ((0.0, 0.15), (0.5, 0.3), (1.5, 0.75), (4.0, 1.5)),
)
# Trace mixes couple copper, boron, and molybdenum to the main trace elements.
SIDE_TRACE_RULE = NutrientRule(((0.0, 0.25), (0.3, 1.0), (0.6, 2.5)), ((0.0, 0.05), (4.0, 0.2), (9.0, 1.5)))
OTHER_RULE = NutrientRule(((0.0, 0.06),), ((0.0, 0.06),))

NUTRIENT_RULES: dict[str, NutrientRule] = {
    **dict.fromkeys(("N_total", "N_NO3", "N_NH4", "N_UREA"), NITROGEN_RULE),
    **dict.fromkeys(("P", "K", "Ca", "Mg"), MACRO_RULE),
    "S": SULFUR_RULE,
    **dict.fromkeys(("Fe", "Mn", "Zn"), MAIN_TRACE_RULE),
    **dict.fromkeys(("Cu", "B", "Mo"), SIDE_TRACE_RULE),
}
# Only separates otherwise equal recipes.
MASS_COST = 1e-6


def solve_automatic(
    matrix: np.ndarray,
    targets: np.ndarray,
    scales: np.ndarray,
    upper_bounds: np.ndarray,
    keys: list[str],
) -> np.ndarray:
    """Minimize the summed deviation penalties.

    `targets` are the concentrations still missing after water and fixed doses,
    `scales` the requested targets the deviations are relative to.
    """
    rows, columns = matrix.shape
    if columns == 0:
        return np.zeros(0)
    relative = matrix / scales[:, None]
    column_scale = np.max(np.abs(relative), axis=0, initial=0.0)
    column_scale[column_scale <= 0.0] = 1.0

    segment_columns: list[np.ndarray] = []
    costs: list[float] = []
    widths: list[float] = []
    for row, key in enumerate(keys):
        rule = NUTRIENT_RULES.get(key, OTHER_RULE)
        for direction, curve in ((1.0, rule.under), (-1.0, rule.over)):
            for index, (start, slope) in enumerate(curve):
                column = np.zeros(rows)
                column[row] = direction
                segment_columns.append(column)
                costs.append(slope)
                widths.append(curve[index + 1][0] - start if index + 1 < len(curve) else np.inf)

    upper = np.concatenate([upper_bounds * column_scale, widths])
    result = linprog(
        np.concatenate([np.full(columns, MASS_COST), costs]),
        A_eq=np.hstack([relative / column_scale, np.column_stack(segment_columns)]),
        b_eq=targets / scales,
        bounds=np.column_stack([np.zeros_like(upper), upper]),
        method="highs",
    )
    if not result.success or result.x is None:
        raise ValueError(f"Automatic solver failed: {result.message}")
    return np.clip(result.x[:columns] / column_scale, 0.0, upper_bounds)
