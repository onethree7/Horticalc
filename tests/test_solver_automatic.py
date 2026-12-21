from __future__ import annotations

import pytest

from horticalc.automatic_solver import NUTRIENT_RULES, OTHER_RULE
from horticalc.data_io import Fertilizer, load_fertilizers, load_molar_masses
from horticalc.solver import solve_recipe_data

MOLAR_MASSES = load_molar_masses()
SALONER_TARGETS = {
    "N_total": 160.0,
    "P": 30.0,
    "K": 100.0,
    "Ca": 119.8,
    "Mg": 35.2,
    "S": 25.0,
    "Fe": 1.67535,
    "Mn": 1.09876,
    "Cu": 0.0508368,
    "Zn": 0.39228,
    "B": 0.09729,
    "Mo": 0.028785,
}


def _solve(targets, allowed, *, ferts=None, water=None, **recipe):
    return solve_recipe_data(
        {
            "liters": 10.0,
            "targets_mg_per_l": targets,
            "fertilizers_allowed": allowed,
            "solver_config": {"solver_model": "automatic"},
            **recipe,
        },
        ferts=ferts or load_fertilizers(),
        mm=MOLAR_MASSES,
        water_profile_data={"mg_per_l": water or {}},
    )


@pytest.mark.parametrize("rule", [*NUTRIENT_RULES.values(), OTHER_RULE])
def test_penalty_curves_are_convex(rule) -> None:
    for curve in (rule.under, rule.over):
        starts, slopes = zip(*curve, strict=True)
        assert starts[0] == 0.0
        assert list(starts) == sorted(set(starts))
        assert list(slopes) == sorted(set(slopes))
        assert slopes[0] > 0.0


def test_extra_sulfur_is_accepted_to_reach_magnesium() -> None:
    result = _solve(
        SALONER_TARGETS,
        [
            "Compo Fetrilon Combi 1",
            "Compo Fetrilon 13",
            "Haifa Monokaliumphosphat MKP",
            "Compo Hakaphos Soft16-8-22(+3) Spezial",
            "Peters Professional Combi Sol 6-18-36+3MgO+TE",
            "Yara Tera CALCINIT",
            "K+S EPSO Top Bittersalz 16-39",
        ],
    )

    for key in ("N_total", "P", "K", "Ca", "Mg"):
        assert abs(result.errors_percent[key]) <= 10.0 + 1e-6, key
    for key in ("Fe", "Mn", "Zn"):
        assert -50.0 <= result.errors_percent[key] <= 50.0, key
    assert result.errors_percent["S"] > 50.0


def test_automatic_ignores_priorities_and_tuning_settings() -> None:
    allowed = ["Yara Tera CALCINIT", "K+S EPSO Top Bittersalz 16-39", "Compo Hakaphos Soft16-8-22(+3) Spezial"]
    plain = _solve(SALONER_TARGETS, allowed)
    configured = _solve(
        SALONER_TARGETS,
        allowed,
        solver_config={
            "solver_model": "automatic",
            "target_priorities": {"N_total": {"under": 4, "over": 0}},
            "relative_weighting": True,
            "s_objective_enabled": False,
        },
    )

    assert configured.fertilizers == plain.fertilizers


def test_automatic_honors_fixed_doses_and_product_maximums() -> None:
    ferts = {
        "Fixed": Fertilizer("Fixed", False, 1.0, {"NO3": 0.1}),
        "Limited": Fertilizer("Limited", False, 1.0, {"NO3": 0.1}, solver_max_dose_per_l=0.5),
    }
    result = _solve({"N_total": 100.0}, list(ferts), ferts=ferts, fixed_grams={"Fixed": 2.0})

    doses = {row["name"]: float(row["grams"]) for row in result.fertilizers}
    assert doses == pytest.approx({"Fixed": 2.0, "Limited": 5.0}, abs=1e-6)
