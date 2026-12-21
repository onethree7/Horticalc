from __future__ import annotations

import pytest

from horticalc.data_io import load_fertilizers
from horticalc.solver import _uses_default_solver_portfolio, solve_recipe_data
from horticalc.solver_config import SOLVER_CONFIG_DEFAULTS, resolve_solver_config

SETUP = {
    "liters": 10.0,
    "targets_mg_per_l": {"N_total": 160.0, "P": 30.0, "K": 100.0, "Ca": 120.0, "Mg": 35.0, "Fe": 1.7, "Mn": 0.6},
    "fertilizers_allowed": [
        "Yara Tera CALCINIT",
        "Haifa MAG Magnesiumnitrat 11-0-0+16MgO",
        "Haifa Monokaliumphosphat MKP",
        "Compo Fetrilon Combi 1",
    ],
}


def _solve(config: dict | None):
    return solve_recipe_data(
        {**SETUP, "solver_config": config}, ferts=load_fertilizers(), water_profile_data={"mg_per_l": {}}
    )


@pytest.mark.parametrize("config", [None, {}, {"ignored_elements": ["Cu"]}])
def test_automatic_is_the_default_model(config: dict | None) -> None:
    assert _solve(config).solver_model == "automatic"


@pytest.mark.parametrize(
    "config",
    [{"relative_weighting": True}, {"s_objective_enabled": False}, {"nitrogen_objective_mode": "n_forms_only"}],
)
def test_setups_with_only_tuning_settings_keep_the_model_they_were_made_for(config: dict) -> None:
    assert resolve_solver_config(config)["solver_model"] == "nnls_tuning"
    assert resolve_solver_config({**config, "solver_model": "precision"})["solver_model"] == "precision"


def test_naming_the_tuning_model_does_not_switch_off_its_candidate_comparison() -> None:
    assert SOLVER_CONFIG_DEFAULTS["solver_model"] != "nnls_tuning"
    assert _uses_default_solver_portfolio(resolve_solver_config({"solver_model": "nnls_tuning"}))
    assert not _uses_default_solver_portfolio(
        resolve_solver_config({"solver_model": "nnls_tuning", "relative_weighting": True})
    )
