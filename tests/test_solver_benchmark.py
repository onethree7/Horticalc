from __future__ import annotations

import pytest

from scripts import solver_benchmark as benchmark


def test_problem_generation_is_reproducible() -> None:
    first = benchmark.generate_problems(7, 6)

    assert first == benchmark.generate_problems(7, 6)
    assert first != benchmark.generate_problems(8, 6)
    assert {row["stratum"] for row in first} == {"covered", "random", "attainable"}


def test_report_scores_every_solver_with_the_same_forward_calculation() -> None:
    problems = benchmark.generate_problems(3, 9)
    results = list(
        benchmark.solve_problems(problems, ["nnls_tuning", "precision", "relative_ls"], configs=benchmark.MODEL_CONFIGS)
    )
    outside = [{"id": row["id"], "solver": "empty", "doses": {}} for row in problems]

    report = benchmark.build_report(problems, results + outside, baseline="nnls_tuning", bootstrap=200, draws=3)

    solvers = report["strata"]["attainable"]["solvers"]
    assert solvers["precision"]["hit_1"] == pytest.approx(100.0)
    assert solvers["relative_ls"]["hit_1"] == pytest.approx(100.0)
    assert report["strata"]["all"]["solvers"]["empty"]["losses"] > 0
    assert report["strata"]["all"]["solvers"]["precision"]["gain"] >= 0.0
    assert "`precision`" in benchmark.format_report(report)


def test_dose_file_with_an_unknown_product_is_rejected() -> None:
    problems = benchmark.generate_problems(3, 1)
    results = [{"id": problems[0]["id"], "solver": "outside", "doses": {"Not allowed": 1.0}}]

    with pytest.raises(ValueError, match="outside the problem"):
        benchmark.build_report(problems, results, baseline="outside")
