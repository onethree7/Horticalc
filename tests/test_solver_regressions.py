from __future__ import annotations

import os

import numpy as np
import pytest

from horticalc import __main__ as cli
from horticalc import solver
from horticalc.data_io import load_fertilizers, load_molar_masses

MOLAR_MASSES = load_molar_masses()


def _solve(targets: dict[str, float], allowed: list[str], config: dict | None = None) -> solver.SolveResult:
    return solver.solve_recipe_data(
        {
            "liters": 10.0,
            "targets_mg_per_l": targets,
            "fertilizers_allowed": allowed,
            "solver_config": config or {},
        },
        ferts=load_fertilizers(),
        mm=MOLAR_MASSES,
        water_profile_data={"mg_per_l": {}},
    )


@pytest.mark.parametrize("model", ["automatic", "nnls_tuning", "mass_nnls", "hierarchical", "precision"])
def test_nitrogen_forms_stay_targets_when_total_nitrogen_is_missing(model: str) -> None:
    result = _solve(
        {"N_total": 0.0, "N_NO3": 42.0, "Ca": 60.0},
        ["Yara Tera CALCINIT", "Haifa MAG Magnesiumnitrat 11-0-0+16MgO"],
        {"solver_model": model},
    )

    assert "N_NO3" in result.objective_elements


def test_underfill_pass_checks_every_element_not_only_the_worst() -> None:
    matrix = np.array([[1.0], [10.0], [0.0]])
    targets = {"P": 100.0, "Cu": 100.0, "Mo": 1.0}

    def achieved(doses: np.ndarray) -> dict[str, float]:
        return {"P": float(doses[0]), "Cu": 10.0 * float(doses[0]), "Mo": 11.0}

    start = np.array([10.0])
    weights, _ = solver._singleton_supplier_pass(
        A=matrix,
        x_full=start,
        variable_mask_full=np.array([True]),
        objective_keys=["P", "Cu", "Mo"],
        targets_raw=targets,
        achieved_elements=achieved(start),
        share_threshold=0.85,
        max_regress_pp=0.25,
        skip_keys=None,
        recompute_achieved_fn=achieved,
        mode="underfill",
        use_potential_share=True,
    )

    # Filling P would push Cu from 0 % to 900 % while Mo stays the worst element at 1000 %.
    assert weights == pytest.approx(start)


def test_portfolio_score_ignores_rounding_noise() -> None:
    targets = {"N_total": 100.0, "K": 100.0}
    noisy = solver._default_portfolio_score(["N_total", "K"], targets, {"N_total": 100.0 + 1e-10, "K": 100.0})
    exact = solver._default_portfolio_score(["N_total", "K"], targets, {"N_total": 100.0, "K": 90.0})

    assert noisy < exact


def test_unused_priorities_do_not_switch_off_the_candidate_comparison() -> None:
    priorities = {"target_priorities": {"K": {"under": 1, "over": 2}}, "dose_step": 0.1}

    assert solver._uses_default_solver_portfolio(priorities)
    assert not solver._uses_default_solver_portfolio({"relative_weighting": True})


@pytest.mark.parametrize("seed", range(20))
def test_bounded_nnls_satisfies_the_optimality_conditions(seed: int) -> None:
    rng = np.random.default_rng(seed)
    scale = 10.0 ** rng.uniform(-2, 2, 6)
    matrix = rng.uniform(0.0, 1.0, (8, 6)) * scale
    upper = rng.uniform(0.0, 0.6, 6) / scale
    upper[0] = 0.0
    upper[1] = np.inf
    target = rng.uniform(0.5, 1.5, 8)

    doses = solver._bounded_nnls(matrix, target, upper)

    gradient = matrix.T @ (matrix @ doses - target) / scale
    assert np.all(doses >= 0.0) and np.all(doses <= upper)
    # A product may only stop at a bound the gradient pushes it against.
    can_decrease = doses > 1e-9 / scale
    can_increase = doses < upper - 1e-9 / scale
    assert np.all(gradient[can_decrease] < 1e-7)
    assert np.all(gradient[can_increase] > -1e-7)


def test_cli_keeps_native_solver_messages_out_of_the_json(capfd: pytest.CaptureFixture[str]) -> None:
    with cli._native_output_to_stderr():
        os.write(1, b"native message\n")
    os.write(1, b"{}\n")

    captured = capfd.readouterr()
    assert captured.out == "{}\n"
    assert "native message" in captured.err
