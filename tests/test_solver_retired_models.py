from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from api import app as api_app
from horticalc import paths
from horticalc.data_io import Fertilizer, load_molar_masses
from horticalc.solver import solve_recipe_data
from horticalc.solver_config import SOLVER_MODELS, migrate_solver_config, validate_solver_config
from horticalc.solver_history import SOLVER_HISTORY_SCHEMA_VERSION, append_solver_history

PRIORITIES = {"N_total": {"under": 1, "over": 1}, "Cu": {"under": 0, "over": 0}}


def _solve(config: dict) -> object:
    return solve_recipe_data(
        {
            "liters": 10.0,
            "targets_mg_per_l": {"N_total": 100.0, "S": 20.0, "Cu": 0.1},
            "fertilizers_allowed": ["N", "S"],
            "solver_config": config,
        },
        ferts={
            "N": Fertilizer("N", False, 1.0, {"NO3": 0.1, "Cu": 0.001}),
            "S": Fertilizer("S", False, 1.0, {"SO4": 0.1}),
        },
        mm=load_molar_masses(),
        water_profile_data={"mg_per_l": {}},
    )


def test_removed_priority_model_keeps_its_priorities_in_the_precision_model() -> None:
    saved = {
        "solver_model": "hierarchical",
        "nitrogen_objective_mode": "n_forms_only",
        "target_priorities": PRIORITIES,
        "ignored_elements": ["B"],
    }

    assert validate_solver_config(saved) == {
        "solver_model": "precision",
        "nitrogen_objective_mode": "n_total_only",
        "target_priorities": PRIORITIES,
        "ignored_elements": ["B"],
    }
    assert saved["solver_model"] == "hierarchical"
    result = _solve(saved)
    assert result.solver_model == "precision"
    assert result.objective_elements == ["N_total", "S"]
    assert result.ignored_elements == ["Cu"]
    assert result.errors_mg_l == pytest.approx({"N_total": 0.0, "S": 0.0}, abs=1e-6)


def test_removed_mass_model_keeps_its_objectives_in_the_tuning_model() -> None:
    result = _solve(
        {
            "solver_model": "mass_nnls",
            "nitrogen_objective_mode": "n_forms_only",
            "s_objective_enabled": False,
            "ignored_elements": ["Cu"],
        }
    )

    assert result.solver_model == "nnls_tuning"
    assert result.objective_elements == ["N_total", "S"]
    assert result.errors_mg_l == pytest.approx({"N_total": 0.0, "S": 0.0}, abs=1e-6)


@pytest.mark.parametrize("model", SOLVER_MODELS)
def test_current_models_are_not_migrated(model: str) -> None:
    config = {"solver_model": model, "s_objective_enabled": False}

    assert migrate_solver_config(config) == config


@pytest.mark.parametrize("value", ["unknown", None, 1, ["hierarchical"]])
def test_other_unknown_models_stay_invalid(value: object) -> None:
    with pytest.raises(ValueError, match="solver_model"):
        validate_solver_config({"solver_model": value})


def test_api_returns_saved_setups_with_the_successor_model(api_client: TestClient, monkeypatch, tmp_path: Path) -> None:
    api_app._ensure_initialized()
    layout = api_app._portable_layout()
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)
    monkeypatch.setattr(api_app, "PORTABLE_LAYOUT", replace(layout, root=tmp_path, user=tmp_path / "user"))
    config = {"solver_model": "hierarchical", "target_priorities": PRIORITIES}
    preferences = paths.user_preferences_path()
    preferences.parent.mkdir(parents=True, exist_ok=True)
    preferences.write_text(json.dumps({"solver_config": config}), encoding="utf-8")
    append_solver_history(
        api_app._solver_history_path(),
        {
            "schema_version": SOLVER_HISTORY_SCHEMA_VERSION,
            "id": "old",
            "created_at": "2026-01-01T00:00:00+00:00",
            "setup": {"liters": 10, "solver_config": config},
            "result": {"liters": 10, "solver_model": "hierarchical", "priority_stages": []},
        },
        10,
    )

    assert api_client.get("/preferences").json()["solver_config"]["solver_model"] == "precision"
    assert api_client.put("/preferences", json={"theme": "soil"}).json()["solver_config"] == {
        "solver_model": "precision",
        "nitrogen_objective_mode": "n_total_only",
        "target_priorities": PRIORITIES,
    }
    entry = api_client.get("/solver-history/old").json()
    assert entry["setup"]["solver_config"]["solver_model"] == "precision"
    # The stored result still names the model that calculated it.
    assert entry["result"]["solver_model"] == "hierarchical"
