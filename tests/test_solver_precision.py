from __future__ import annotations

from itertools import product

import numpy as np
import pytest
from scipy.optimize import linprog

from horticalc.data_io import Fertilizer, load_molar_masses
from horticalc.precision_solver import MISS_PENALTY, solve_precision
from horticalc.solver import solve_recipe_data

MOLAR_MASSES = load_molar_masses()


def _fertilizer(name: str, comp: dict[str, float], *, maximum: float | None = None) -> Fertilizer:
    return Fertilizer(name=name, liquid=False, weight_factor=1.0, comp=comp, solver_max_dose_per_l=maximum)


def _solve(targets: dict[str, float], ferts: list[Fertilizer], *, config=None, water=None, **recipe):
    return solve_recipe_data(
        {
            "liters": 10.0,
            "targets_mg_per_l": targets,
            "fertilizers_allowed": [item.name for item in ferts],
            "solver_config": {"solver_model": "precision", **(config or {})},
            **recipe,
        },
        ferts={item.name: item for item in ferts},
        mm=MOLAR_MASSES,
        water_profile_data={"mg_per_l": water or {}},
    )


def _enumerated_optimum(matrix: np.ndarray, targets: np.ndarray, weights: np.ndarray, tolerance: float) -> float:
    """Solve one linear program per possible set of hit targets."""
    rows, columns = matrix.shape
    best = np.inf
    for hits in product((True, False), repeat=rows):
        hit = np.array(hits)
        bound = np.where(hit, tolerance, np.inf)
        result = linprog(
            np.concatenate([np.zeros(columns), weights, weights]),
            A_eq=np.hstack([matrix, np.eye(rows), -np.eye(rows)]),
            b_eq=targets,
            bounds=[(0, None)] * columns + [(0, value) for value in bound] * 2,
            method="highs",
        )
        if result.success:
            best = min(best, result.fun + MISS_PENALTY * float(weights @ ~hit))
    return best


@pytest.mark.parametrize("seed", range(25))
def test_precision_matches_the_enumerated_global_optimum(seed: int) -> None:
    rng = np.random.default_rng(seed)
    rows, columns = int(rng.integers(3, 7)), int(rng.integers(2, 6))
    matrix = rng.uniform(0.0, 1.0, (rows, columns)) * (rng.random((rows, columns)) < 0.6)
    matrix[0] += 0.1
    targets = rng.uniform(0.5, 1.5, rows)
    weights = rng.choice([1.0, 3.0], rows)
    relative = matrix / targets[:, None]

    result = solve_precision(
        matrix,
        targets,
        targets,
        np.full(columns, np.inf),
        [(weight, weight) for weight in weights],
        np.ones(columns),
        hit_tolerance=0.01,
    )

    assert result.proven_optimal
    optimum = _enumerated_optimum(relative, np.ones(rows), weights, 0.01)
    assert result.cost == pytest.approx(optimum, abs=1e-4)
    assert result.lower_bound <= result.cost + 1e-9


@pytest.mark.parametrize("seed", range(40))
def test_precision_uses_the_lighter_of_two_equivalent_products(seed: int) -> None:
    rng = np.random.default_rng(seed)
    rows, columns = int(rng.integers(3, 7)), int(rng.integers(2, 5))
    matrix = rng.uniform(0.0, 1.0, (rows, columns)) * (rng.random((rows, columns)) < 0.6)
    matrix[0] += 0.1
    targets = rng.uniform(0.5, 1.5, rows)
    weights = rng.choice([1.0, 3.0], rows)

    # Every product exists twice with the same nutrient supply, first heavy and then light.
    result = solve_precision(
        np.hstack([matrix, matrix]),
        targets,
        targets,
        np.full(2 * columns, np.inf),
        [(weight, weight) for weight in weights],
        np.concatenate([np.full(columns, 2.0), np.ones(columns)]),
        hit_tolerance=0.01,
    )

    assert np.any(result.doses[columns:] > 0.0)
    # Exactly zero: the tie-break must not leave traces of the heavy products either.
    assert np.all(result.doses[:columns] == 0.0)


def test_precision_keeps_a_small_dose_that_improves_accuracy() -> None:
    result = solve_precision(
        np.ones((1, 1)),
        np.array([5e-6]),
        np.ones(1),
        np.array([np.inf]),
        [(1.0, 1.0)],
        np.ones(1),
        hit_tolerance=0.01,
    )

    assert result.cost < 1e-7


def test_precision_hits_two_targets_instead_of_spreading_the_error() -> None:
    result = _solve(
        {"N_total": 100.0, "S": 100.0, "Fe": 1.0},
        [_fertilizer("Coupled", {"NO3": 0.1, "S": 0.0, "Fe": 0.001, "SO4": 0.15})],
    )

    assert result.solver_model == "precision"
    assert result.errors_percent["N_total"] == pytest.approx(0.0, abs=1e-4)
    assert result.errors_percent["Fe"] == pytest.approx(0.0, abs=1e-4)
    assert result.diagnostics["targets_hit"] == 2
    assert result.diagnostics["targets_total"] == 3
    assert result.diagnostics["proven_optimal"] is True


def test_precision_honors_fixed_doses_and_product_maximums() -> None:
    result = _solve(
        {"N_total": 100.0},
        [_fertilizer("Fixed", {"NO3": 0.1}), _fertilizer("Limited", {"NO3": 0.1}, maximum=0.5)],
        fixed_grams={"Fixed": 2.0},
    )

    doses = {row["name"]: float(row["grams"]) for row in result.fertilizers}
    assert doses == pytest.approx({"Fixed": 2.0, "Limited": 5.0}, abs=1e-6)


def test_concentration_limit_redirects_to_a_product_without_the_limited_element() -> None:
    ferts = [_fertilizer("Chloride", {"K2O": 0.6, "Cl": 0.47}), _fertilizer("Sulfate", {"K2O": 0.5, "Na2O": 0.01})]
    unlimited = _solve({"K": 200.0}, ferts)
    limited = _solve({"K": 200.0}, ferts, config={"concentration_limits": {"Cl": 20.0}})

    assert unlimited.achieved_elements_mg_l["Cl"] > 100.0
    assert limited.achieved_elements_mg_l["Cl"] <= 20.0 + 1e-6
    assert limited.errors_percent["K"] == pytest.approx(0.0, abs=1e-4)
    assert limited.diagnostics["limits_exceeded"] == []


def test_limit_already_exceeded_by_water_blocks_further_supply_and_is_reported() -> None:
    result = _solve(
        {"K": 200.0},
        [_fertilizer("Chloride", {"K2O": 0.6, "Cl": 0.47}), _fertilizer("Clean", {"K2O": 0.5})],
        config={"concentration_limits": {"Cl": 20.0}},
        water={"Cl": 50.0},
    )

    assert [row["name"] for row in result.fertilizers] == ["Clean"]
    assert result.achieved_elements_mg_l["Cl"] == pytest.approx(50.0)
    assert result.diagnostics["limits_exceeded"] == ["Cl"]


def test_dose_step_returns_weighable_doses_that_hit_more_than_plain_rounding() -> None:
    ferts = [
        _fertilizer("A", {"NO3": 0.12, "K2O": 0.31}),
        _fertilizer("B", {"NO3": 0.155, "CaO": 0.26}),
        _fertilizer("C", {"P2O5": 0.52, "K2O": 0.34}),
    ]
    targets = {"N_total": 61.0, "K": 73.0, "Ca": 58.0, "P": 11.0}
    stepped = _solve(targets, ferts, config={"dose_step": 0.5})

    doses = np.array([float(row["grams"]) for row in stepped.fertilizers])
    assert doses == pytest.approx(np.round(doses / 0.5) * 0.5, abs=1e-12)
    free = {row["name"]: float(row["grams"]) for row in _solve(targets, ferts).fertilizers}
    rounded = _solve(
        targets, ferts, fixed_grams={item.name: round(free.get(item.name, 0.0) / 0.5) * 0.5 for item in ferts}
    )

    def cost(result) -> float:
        errors = np.abs(list(result.errors_percent.values())) / 100.0
        return float(np.sum(errors + MISS_PENALTY * (errors > 0.01)))

    assert cost(stepped) <= cost(rounded) + 1e-9


def test_priorities_weigh_targets_and_zero_reports_only() -> None:
    ferts = [_fertilizer("Coupled", {"NO3": 0.1, "K2O": 0.1})]
    targets = {"N_total": 100.0, "K": 100.0}
    nitrogen = _solve(targets, ferts, config={"target_priorities": {"K": {"under": 4, "over": 4}}})
    potassium = _solve(targets, ferts, config={"target_priorities": {"N_total": {"under": 4, "over": 4}}})
    ignored = _solve(targets, ferts, config={"target_priorities": {"K": {"under": 0, "over": 0}}})

    assert nitrogen.errors_percent["N_total"] == pytest.approx(0.0, abs=1e-4)
    # A hit is enough: inside the tolerance the solver still helps the lower priority.
    assert abs(potassium.errors_percent["K"]) <= 1.0 + 1e-4
    assert ignored.objective_elements == ["N_total"]


@pytest.mark.parametrize("value", [{"Cl": -1.0}, {"Cl": True}, {"Unknown": 1.0}, {"Cl": float("nan")}, [1]])
def test_invalid_concentration_limits_are_rejected(value: object) -> None:
    with pytest.raises(ValueError, match="concentration_limits"):
        _solve({"K": 1.0}, [_fertilizer("K", {"K2O": 0.5})], config={"concentration_limits": value})


def test_nitrogen_leads_by_default_and_yields_to_one_priority_step() -> None:
    ferts = [_fertilizer("Coupled", {"NO3": 0.1, "CaO": 0.168, "MgO": 0.0995})]
    targets = {"N_total": 100.0, "Ca": 100.0, "Mg": 50.0}
    default = _solve(targets, ferts)
    preferred = _solve(targets, ferts, config={"target_priorities": {"Ca": {"under": 2, "over": 2}}})
    flexible = _solve(
        {"N_total": 100.0, "Ca": 100.0}, ferts, config={"target_priorities": {"N_total": {"under": 4, "over": 4}}}
    )

    # Calcium and magnesium agree on a smaller dose, yet nitrogen decides.
    assert default.errors_percent["N_total"] == pytest.approx(0.0, abs=1e-4)
    assert abs(preferred.errors_percent["Ca"]) <= 1.0 + 1e-4
    assert abs(flexible.errors_percent["Ca"]) <= 1.0 + 1e-4


def test_precision_rejects_report_only_configuration_for_every_target() -> None:
    with pytest.raises(ValueError, match="all active targets are ignored"):
        _solve(
            {"N_total": 100.0},
            [_fertilizer("N", {"NO3": 0.1})],
            config={"target_priorities": {"N_total": {"under": 0, "over": 0}}},
        )
