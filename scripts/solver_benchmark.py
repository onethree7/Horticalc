"""Compare solver models on reproducible random problems and saved solver runs.

The three steps exchange JSON Lines files, so any program can take part by
writing its own dose file:

  problems  -> {"id", "stratum", "cluster", "setup"}
  solve     -> {"id", "solver", "doses", "milliseconds"}
  report    -> scores every dose file with the same forward calculation
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import time
from collections import defaultdict
from pathlib import Path
from typing import Any, Callable, Iterable

import numpy as np
import yaml
from scipy.optimize import Bounds, LinearConstraint, lsq_linear, milp

ROOT = Path(__file__).resolve().parents[1]
REPORT_ONLY = {"Na", "Cl", "HCO3"}
NITROGEN_FORMS = {"N_NO3", "N_NH4", "N_UREA"}
MACROS = {"N_total", *NITROGEN_FORMS, "P", "K", "Ca", "Mg", "S"}
ROLES = (("CaO", 0.1), ("MgO", 0.05), ("P2O5", 0.1), ("K2O", 0.1), ("Fe", 0.0005))
MODEL_CONFIGS: dict[str, dict[str, Any]] = {
    "nnls_tuning_shipped": {"solver_model": "nnls_tuning"},
    "nnls_tuning": {"solver_model": "nnls_tuning", "s_objective_enabled": True},
    "nnls_relative": {"solver_model": "nnls_tuning", "s_objective_enabled": True, "relative_weighting": True},
    "mass_nnls": {"solver_model": "mass_nnls"},
    "hierarchical": {"solver_model": "hierarchical"},
    "precision": {"solver_model": "precision"},
    "automatic": {"solver_model": "automatic"},
}
REFERENCES = ("relative_ls", "hit_ceiling")


def _read_lines(path: Path) -> list[dict[str, Any]]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def _write_lines(path: Path, rows: Iterable[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as stream:
        for row in rows:
            stream.write(json.dumps(row, ensure_ascii=False) + "\n")


def _load_yaml(path: Path) -> dict[str, Any]:
    return yaml.safe_load(path.read_text(encoding="utf-8")) or {}


def scored_keys(targets: dict[str, float]) -> list[str]:
    skipped = REPORT_ONLY | (NITROGEN_FORMS if targets.get("N_total", 0.0) > 0 else set())
    return [key for key, value in targets.items() if value > 0 and key not in skipped]


# --- problems ---------------------------------------------------------------


def _random_palette(
    rng: np.random.Generator, fertilizers: dict[str, Any], names: list[str], covered: bool
) -> list[str]:
    chosen: list[str] = []
    if covered:
        for form, minimum in ROLES:
            suppliers = [name for name in names if fertilizers[name].comp.get(form, 0.0) >= minimum]
            chosen.append(str(rng.choice(suppliers)))
    extra = int(rng.integers(1, 9) if covered else rng.integers(4, 17))
    chosen.extend(str(name) for name in rng.choice(names, size=extra, replace=False))
    return list(dict.fromkeys(chosen))


def generate_problems(seed: int, count: int, *, history: Path | None = None) -> list[dict[str, Any]]:
    from horticalc.core import compute_solution
    from horticalc.data_io import load_fertilizers, load_molar_masses

    rng = np.random.default_rng(seed)
    fertilizers = load_fertilizers(ROOT / "data" / "fertilizers.csv")
    molar_masses = load_molar_masses()
    names = sorted(name for name, item in fertilizers.items() if item.solver_max_dose_per_l != 0.0)
    profiles = {}
    for path in sorted((ROOT / "data" / "nutrient_solutions").glob("*.yml")):
        targets = {key: float(value or 0.0) for key, value in _load_yaml(path)["targets_mg_per_l"].items()}
        if targets.get("N_total", 0.0) > 0:
            profiles[path.stem] = targets
    waters = [_load_yaml(path) for path in sorted((ROOT / "data" / "water_profiles").glob("*.yml"))]

    rows = []
    for index in range(count):
        stratum = ("covered", "random", "attainable")[index % 3]
        profile = str(rng.choice(sorted(profiles)))
        palette = _random_palette(rng, fertilizers, names, covered=stratum != "random")
        water = waters[int(rng.integers(len(waters)))]
        water_profile = {
            "mg_per_l": water.get("mg_per_l") or {},
            "osmosis_percent": float(rng.choice([0.0, 50.0, 80.0, 100.0])),
        }
        liters = round(float(np.exp(rng.uniform(math.log(5.0), math.log(200.0)))), 1)
        if stratum == "attainable":
            # Targets produced by a known recipe, so a zero-error solution exists.
            used = [name for name in palette if rng.random() < 0.7] or palette[:1]
            doses = [{"name": name, "grams": float(rng.gamma(1.5, 0.25)) * liters} for name in used]
            solution = compute_solution(
                {"liters": liters, "fertilizers": doses},
                fertilizers,
                molar_masses,
                water_profile["mg_per_l"],
                osmosis_percent=water_profile["osmosis_percent"],
            )
            targets = {key: value for key, value in solution.elements_mg_l.items() if value > 1e-6 and key != "C"}
            cluster = f"attainable-{index}"
        else:
            strength = rng.uniform(0.5, 1.5)
            targets = {
                key: float(value * strength * np.exp(rng.normal(0.0, 0.15))) if value > 0 else 0.0
                for key, value in profiles[profile].items()
            }
            cluster = profile
        rows.append(
            {
                "id": f"{seed}-{index}",
                "stratum": stratum,
                "cluster": cluster,
                "setup": {
                    "liters": liters,
                    "targets": targets,
                    "fertilizers_allowed": palette,
                    "fixed_grams": {},
                    "water_profile": water_profile,
                },
            }
        )

    if history is not None:
        seen = set()
        for entry in _read_lines(history):
            setup = {
                key: entry["setup"][key]
                for key in ("liters", "targets", "fertilizers_allowed", "fixed_grams", "water_profile")
            }
            identity = json.dumps({key: value for key, value in setup.items() if key != "liters"}, sort_keys=True)
            if identity in seen or any(name not in fertilizers for name in setup["fertilizers_allowed"]):
                continue
            seen.add(identity)
            if not scored_keys(setup["targets"]):
                continue
            cluster = json.dumps(setup["targets"], sort_keys=True)
            rows.append({"id": entry["id"], "stratum": "history", "cluster": cluster, "setup": setup})
    return rows


# --- solve ------------------------------------------------------------------


def _linear_system(setup: dict[str, Any], fertilizers: dict[str, Any], molar_masses: dict[str, float]):
    """Relative rows per scored target and per canonical dose of every free product."""
    from horticalc.solver import _prepare_solve_problem

    problem = _prepare_solve_problem(
        {**setup, "solver_config": {"solver_model": "mass_nnls"}},
        ferts=fertilizers,
        mm=molar_masses,
        water_profile_data=setup["water_profile"],
        water_profile_path=None,
    )
    scale = np.array([problem.targets[key] for key in problem.objective_keys])
    matrix = problem.matrix[:, problem.variable_mask] / scale[:, None]
    missing = (problem.remaining_targets - problem.matrix @ problem.fixed_weights) / scale
    names = [item.name for item, free in zip(problem.allowed, problem.variable_mask, strict=True) if free]
    return names, matrix, missing, problem.upper_bounds[problem.variable_mask]


def _relative_ls(matrix: np.ndarray, missing: np.ndarray, upper: np.ndarray) -> np.ndarray:
    """Least squares in target-relative units, the common textbook objective."""
    scale = np.maximum(np.linalg.norm(matrix, axis=0), 1e-12)
    return lsq_linear(matrix / scale, missing, bounds=(0.0, upper * scale), method="bvls", tol=1e-12).x / scale


def _hit_ceiling(matrix: np.ndarray, missing: np.ndarray, upper: np.ndarray, tolerance: float = 0.01) -> np.ndarray:
    """Maximize the number of hit targets alone; residuals are capped at 100 times the target."""
    rows, columns = matrix.shape
    scale = np.maximum(np.max(matrix, axis=0, initial=0.0), 1e-12)
    slack = 100.0
    block = np.hstack([matrix / scale, -slack * np.eye(rows)])
    mirrored = np.hstack([-matrix / scale, -np.diag(np.maximum(missing, 0.0) + 1e-6)])
    result = milp(
        np.concatenate([np.full(columns, 1e-7), np.ones(rows)]),
        integrality=np.concatenate([np.zeros(columns), np.ones(rows)]),
        bounds=Bounds(0.0, np.concatenate([np.minimum(upper * scale, 1e4), np.ones(rows)])),
        constraints=[
            LinearConstraint(block, -np.inf, missing + tolerance),
            LinearConstraint(mirrored, -np.inf, tolerance - missing),
        ],
        options={"time_limit": 5.0, "presolve": False},
    )
    return np.zeros(columns) if result.x is None else np.maximum(result.x[:columns], 0.0) / scale


def solve_problems(
    problems: list[dict[str, Any]], solvers: list[str], *, configs: dict[str, dict[str, Any]], label: str = ""
) -> Iterable[dict[str, Any]]:
    from horticalc.data_io import load_fertilizers, load_molar_masses
    from horticalc.solver import solve_recipe_data

    fertilizers = load_fertilizers(ROOT / "data" / "fertilizers.csv")
    molar_masses = load_molar_masses()
    references: dict[str, Callable[..., np.ndarray]] = {"relative_ls": _relative_ls, "hit_ceiling": _hit_ceiling}
    for problem in problems:
        setup = problem["setup"]
        for solver in solvers:
            started = time.perf_counter()
            error = None
            doses: dict[str, float] = {}
            try:
                if solver in references:
                    names, matrix, missing, upper = _linear_system(setup, fertilizers, molar_masses)
                    values = references[solver](matrix, missing, upper) if names else []
                    doses = dict(setup["fixed_grams"])
                    doses.update({name: float(value) for name, value in zip(names, values, strict=True) if value > 0})
                else:
                    result = solve_recipe_data(
                        {**setup, "solver_config": configs[solver]},
                        ferts=fertilizers,
                        mm=molar_masses,
                        water_profile_data=setup["water_profile"],
                    )
                    doses = {str(item["name"]): float(item["grams"]) for item in result.fertilizers}
            except ValueError as exc:
                error = str(exc)
            row = {
                "id": problem["id"],
                "solver": solver + label,
                "doses": doses,
                "milliseconds": (time.perf_counter() - started) * 1000.0,
            }
            yield {**row, "error": error} if error else row


# --- report -----------------------------------------------------------------


class _Scorer:
    """Percent deviations of one problem for any dose vector, nominal or disturbed."""

    def __init__(self, problem: dict[str, Any], fertilizers: dict[str, Any], molar_masses: dict[str, float]) -> None:
        from horticalc.core import compute_solution

        setup = problem["setup"]
        self.keys = scored_keys(setup["targets"])
        self.names = list(setup["fertilizers_allowed"])
        self.targets = np.array([setup["targets"][key] for key in self.keys])
        self.macro = np.array([key in MACROS for key in self.keys])
        self.liters = float(setup["liters"])
        water = setup["water_profile"]

        def solution(items: list[dict[str, Any]], mg_per_l: dict[str, float]) -> np.ndarray:
            elements = compute_solution(
                {"liters": self.liters, "fertilizers": items},
                fertilizers,
                molar_masses,
                mg_per_l,
                osmosis_percent=float(water.get("osmosis_percent") or 0.0),
            ).elements_mg_l
            return np.array([elements.get(key, 0.0) for key in self.keys])

        self.base = solution([], water.get("mg_per_l") or {})
        self.matrix = np.column_stack([solution([{"name": name, "grams": 1.0}], {}) for name in self.names])

    def dose_vector(self, doses: dict[str, float]) -> np.ndarray:
        unknown = set(doses) - set(self.names)
        if unknown:
            raise ValueError(f"Dose file uses products outside the problem: {sorted(unknown)}")
        return np.array([float(doses.get(name, 0.0)) for name in self.names])

    def errors(self, doses: np.ndarray, composition: np.ndarray | float = 1.0) -> np.ndarray:
        achieved = self.base + (self.matrix * composition) @ doses
        return (achieved - self.targets) / self.targets * 100.0


def _summary(errors: list[np.ndarray], macros: list[np.ndarray]) -> dict[str, float]:
    absolute = np.abs(np.concatenate(errors))
    signed = np.concatenate(errors)
    macro = np.concatenate(macros)
    return {
        "hit_1": 100.0 * np.mean(absolute <= 1.0 + 1e-4),
        "hit_1_macro": 100.0 * np.mean(absolute[macro] <= 1.0 + 1e-4) if macro.any() else math.nan,
        "hit_1_micro": 100.0 * np.mean(absolute[~macro] <= 1.0 + 1e-4) if (~macro).any() else math.nan,
        "hit_5": 100.0 * np.mean(absolute <= 5.0),
        "rms_capped": float(np.sqrt(np.mean(np.minimum(absolute, 100.0) ** 2))),
        "median_worst": float(np.median([np.max(np.abs(item)) for item in errors])),
        "over_100": 100.0 * np.mean(signed > 100.0),
    }


def _cluster_interval(
    differences: np.ndarray, clusters: list[str], rng: np.random.Generator, samples: int
) -> tuple[float, float]:
    """Percentile bootstrap that resamples whole target profiles, not single problems."""
    unique, index = np.unique(clusters, return_inverse=True)
    sums = np.bincount(index, weights=differences, minlength=len(unique))
    sizes = np.bincount(index, minlength=len(unique))
    picks = rng.integers(len(unique), size=(samples, len(unique)))
    means = sums[picks].sum(axis=1) / sizes[picks].sum(axis=1)
    low, high = np.percentile(means, [2.5, 97.5])
    return float(low), float(high)


def build_report(
    problems: list[dict[str, Any]],
    results: list[dict[str, Any]],
    *,
    baseline: str,
    seed: int = 0,
    bootstrap: int = 10000,
    draws: int = 0,
    label_sd_macro: float = 0.02,
    label_sd_micro: float = 0.05,
    dose_step: float = 0.0,
) -> dict[str, Any]:
    from horticalc.data_io import load_fertilizers, load_molar_masses

    fertilizers = load_fertilizers(ROOT / "data" / "fertilizers.csv")
    molar_masses = load_molar_masses()
    by_problem: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
    for row in results:
        by_problem[row["id"]][row["solver"]] = row
    solvers = list(dict.fromkeys(row["solver"] for row in results))
    if baseline not in solvers:
        raise ValueError(f"Baseline {baseline!r} has no results")
    failures = {
        name: sum(name not in rows or "error" in rows[name] for rows in by_problem.values()) for name in solvers
    }

    rng = np.random.default_rng(seed)
    strata: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for problem in problems:
        rows = by_problem.get(problem["id"], {})
        # Only problems every solver answered are compared.
        if any(name not in rows or "error" in rows[name] for name in solvers):
            continue
        scorer = _Scorer(problem, fertilizers, molar_masses)
        entry: dict[str, Any] = {"cluster": problem["cluster"], "macro": scorer.macro, "errors": {}, "ms": {}}
        entry["products"], entry["delivered"] = {}, {}
        noise = None
        if draws:
            deviation = np.where(scorer.macro, label_sd_macro, label_sd_micro)[:, None]
            shape = (draws, len(scorer.keys), len(scorer.names))
            noise = np.maximum(1.0 + deviation * rng.standard_normal(shape), 0.0)
        for name in solvers:
            doses = scorer.dose_vector(rows[name]["doses"])
            if dose_step > 0.0:
                doses = np.round(doses / dose_step) * dose_step
            entry["errors"][name] = scorer.errors(doses)
            entry["ms"][name] = float(rows[name].get("milliseconds", math.nan))
            entry["products"][name] = int(np.count_nonzero(doses > 1e-9))
            if noise is not None:
                # Every solver sees the same disturbed products.
                delivered = np.abs(np.array([scorer.errors(doses, item) for item in noise]))
                entry["delivered"][name] = float(np.mean(delivered <= 5.0))
        strata[problem["stratum"]].append(entry)
        strata["all"].append(entry)

    report: dict[str, Any] = {"baseline": baseline, "failures": failures, "strata": {}}
    for stratum, entries in strata.items():
        clusters = [entry["cluster"] for entry in entries]
        macros = [entry["macro"] for entry in entries]
        hits = {
            name: np.array([100.0 * np.mean(np.abs(entry["errors"][name]) <= 1.0 + 1e-4) for entry in entries])
            for name in solvers
        }
        table = {}
        for name in solvers:
            row = _summary([entry["errors"][name] for entry in entries], macros)
            row["products"] = float(np.mean([entry["products"][name] for entry in entries]))
            row["milliseconds"] = float(np.median([entry["ms"][name] for entry in entries]))
            if draws:
                row["delivered_5"] = 100.0 * float(np.mean([entry["delivered"][name] for entry in entries]))
            if name != baseline:
                gain = hits[name] - hits[baseline]
                row["gain"] = float(np.mean(gain))
                row["gain_low"], row["gain_high"] = _cluster_interval(gain, clusters, rng, bootstrap)
                row["wins"], row["losses"] = int(np.sum(gain > 1e-9)), int(np.sum(gain < -1e-9))
            table[name] = row
        report["strata"][stratum] = {"problems": len(entries), "clusters": len(set(clusters)), "solvers": table}
    return report


def format_report(report: dict[str, Any]) -> str:
    lines = [f"Baseline: `{report['baseline']}`. Gain: mean hits within 1 % per problem in percentage points, 95 % CI."]
    failed = {name: count for name, count in report["failures"].items() if count}
    if failed:
        lines.append(f"Unanswered problems: {failed}")
    for stratum, data in report["strata"].items():
        delivered = any("delivered_5" in row for row in data["solvers"].values())
        lines += [
            "",
            f"## {stratum} ({data['problems']} problems, {data['clusters']} clusters)",
            "",
            "| Solver | <=1 % | macro | micro | <=5 % | RMS (cap 100) | median worst | > +100 % "
            + ("| delivered <=5 % " if delivered else "")
            + "| products | ms | gain [95 % CI] | wins/losses |",
            "|---|" + "---:|" * (11 + delivered),
        ]
        for name, row in data["solvers"].items():
            cells = [
                f"{row[key]:.1f}"
                for key in ("hit_1", "hit_1_macro", "hit_1_micro", "hit_5", "rms_capped", "median_worst", "over_100")
            ]
            if delivered:
                cells.append(f"{row['delivered_5']:.1f}")
            cells += [f"{row['products']:.1f}", f"{row['milliseconds']:.1f}"]
            if "gain" in row:
                cells.append(f"{row['gain']:+.1f} [{row['gain_low']:+.1f}, {row['gain_high']:+.1f}]")
                cells.append(f"{row['wins']}/{row['losses']}")
            else:
                cells += ["-", "-"]
            lines.append(f"| `{name}` | " + " | ".join(cells) + " |")
    return "\n".join(lines) + "\n"


# --- command line -----------------------------------------------------------


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    problems = commands.add_parser("problems", help="Write reproducible problems")
    problems.add_argument("--seed", type=int, default=1)
    problems.add_argument("--count", type=int, default=1500)
    problems.add_argument("--history", type=Path, help="Add distinct setups from a solver_history.jsonl")
    problems.add_argument("--out", type=Path, required=True)

    solve = commands.add_parser("solve", help="Solve problems and write doses")
    solve.add_argument("--problems", type=Path, required=True)
    solve.add_argument("--solvers", default=",".join([*MODEL_CONFIGS, *REFERENCES]))
    solve.add_argument("--config", action="append", default=[], metavar="NAME=JSON", help="Add a named solver_config")
    solve.add_argument("--src", type=Path, default=ROOT / "src", help="Package source of another checkout")
    solve.add_argument("--label", default="", help="Suffix for the solver names, e.g. @main")
    solve.add_argument("--out", type=Path, required=True)

    report = commands.add_parser("report", help="Score dose files and compare them")
    report.add_argument("--problems", type=Path, required=True)
    report.add_argument("--results", type=Path, nargs="+", required=True)
    report.add_argument("--baseline", default="nnls_tuning")
    report.add_argument("--seed", type=int, default=0)
    report.add_argument("--bootstrap", type=int, default=10000)
    report.add_argument("--draws", type=int, default=0, help="Monte Carlo draws of label deviations per problem")
    report.add_argument("--label-sd-macro", type=float, default=0.02)
    report.add_argument("--label-sd-micro", type=float, default=0.05)
    report.add_argument("--dose-step", type=float, default=0.0, help="Round every dose to this scale step first")
    report.add_argument("--json", type=Path)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    sys.path.insert(0, str((args.src if args.command == "solve" else ROOT / "src").resolve()))
    if args.command == "problems":
        rows = generate_problems(args.seed, args.count, history=args.history)
        _write_lines(args.out, rows)
        print(f"{len(rows)} problems written to {args.out}")
    elif args.command == "solve":
        configs = dict(MODEL_CONFIGS)
        for item in args.config:
            name, _, payload = item.partition("=")
            configs[name] = json.loads(payload)
        solvers = [name.strip() for name in args.solvers.split(",") if name.strip()]
        unknown = sorted(set(solvers) - set(configs) - set(REFERENCES))
        if unknown:
            raise SystemExit(f"Unknown solvers: {unknown}")
        _write_lines(args.out, solve_problems(_read_lines(args.problems), solvers, configs=configs, label=args.label))
        print(f"Doses written to {args.out}")
    else:
        report = build_report(
            _read_lines(args.problems),
            [row for path in args.results for row in _read_lines(path)],
            baseline=args.baseline,
            seed=args.seed,
            bootstrap=args.bootstrap,
            draws=args.draws,
            label_sd_macro=args.label_sd_macro,
            label_sd_micro=args.label_sd_micro,
            dose_step=args.dose_step,
        )
        if args.json:
            args.json.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        print(format_report(report))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
