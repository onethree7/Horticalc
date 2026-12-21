# Solver

The Solver chooses non-negative fertilizer doses for elemental concentration
targets. Its standard optimization is non-negative least squares (NNLS). The
implementation is split between `src/horticalc/solver.py`, the configuration
contract in `src/horticalc/solver_config.py`, the staged linear program in
`src/horticalc/priority_solver.py`, the exact target matching in
`src/horticalc/precision_solver.py`, and the balanced model in
`src/horticalc/automatic_solver.py`.

## Inputs and constraints

A solve provides:

- elemental targets in `mg/L`;
- positive batch volume;
- the fertilizers available for variable dosing;
- optional fixed fertilizer amounts;
- optional water composition and RO-water proportion;
- urea handling and Solver configuration.

Target keys must belong to `ALLOWED_TARGET_KEYS` in
`src/horticalc/chemistry.py`. Values and fixed doses must be finite and
non-negative. Each allowed fertilizer name is unique, and every fixed-dose
fertilizer must also be allowed.

Water and fixed doses are calculated first and subtracted from the requested
targets. Variable doses respect `SolverMaxDosePerL`; a limit of `0` disables
variable dosing for that product while retaining an explicit fixed dose. All
models remove doses at or below `1e-10` canonical dose units before recomputing
the reported solution.

## Objective selection

`objective_elements` in the result is the authoritative list of targets that
affected a solve.

- Numeric zero targets are normally report-only.
- In `n_forms_only` mode, explicit zero nitrogen-form targets remain objectives.
- `Na` and `Cl` are always report-only.
- `nitrogen_objective_mode` selects provided nitrogen targets, total nitrogen
  only, or individual nitrogen forms only. The default is `n_total_only`.
  Without a positive total nitrogen target, that mode uses the provided
  nitrogen forms.
- For the standard model, `S` is report-only unless
  `s_objective_enabled=true`; the experimental models include a non-zero
  elemental `S` target.
- Targets with priority `0` in both directions are report-only in the
  hierarchical and precision models.

Urea mode applies to both optimization coefficients and reported results. With
`urea_as_nh4=true`, fertilizer urea contributes to `N_NH4` instead of `N_UREA`;
its contribution to total nitrogen is unchanged.

`ignored_elements` remains part of accepted persisted/API data and survives GUI
load/save cycles for every model. The models with priorities display each listed
element at priority `0` in both directions. Editing either priority replaces
that element's ignore entry with the selected directional priorities.

## NNLS + tuning

`nnls_tuning` is the production default. Rows of the matrix are objective
elements, columns are allowed fertilizers, and each value is the contribution
in `mg/L` per canonical dose:

```text
minimize ||A x - b||₂
subject to 0 <= x <= per-product dose limit
```

The standard path can apply relative weighting, iterative reweighted least
squares (IRLS) overshoot penalties, an optional nitrogen-total governor, and
dominant-supplier correction passes. These controls affect only `nnls_tuning`.

Candidate comparisons include explicit zero nitrogen-form objectives. Their
errors are measured against `scale_eps_mg_per_l`; non-zero targets use their
percentage error. Zero targets outside the selected objectives stay report-only.
With default tuning settings, the Solver compares several candidates by
nitrogen, macronutrient, and trace-element errors, rounded to 0.001 percentage
points. Singleton passes may worsen any single objective by at most
`singleton_max_regress_pp`.

## Automatic (experimental)

`automatic` needs no priorities or tuning. It minimizes a penalty per target
that grows faster the further the result is from the target:

| Targets | Behavior |
| --- | --- |
| N | Strongest penalty in both directions |
| P, K, Ca, Mg | Small deviations are cheap, more than 10 % or 25 % becomes expensive |
| S | Must not fall short, but may reach about three times the target cheaply |
| Fe, Mn, Zn | Shortage costs more than excess |
| Cu, B, Mo | Moderate excess is cheap because trace mixes couple them to Fe, Mn, and Zn |

The curves in `src/horticalc/automatic_solver.py` own the exact values. They are
hand-set preferences, not biological limits. All curves are convex and
piecewise linear, so SciPy HiGHS finds the global optimum of one linear program.
The model uses total nitrogen when provided, always includes S, and respects
fixed doses, product dose limits, and `ignored_elements`.

## Precision (experimental)

`precision` hits as many targets as possible while keeping the remaining
relative deviations small:

```text
e_i = |achieved_i - target_i| / target_i
minimize Σ w_i · (e_i + 0.25 · [e_i > hit tolerance])
subject to 0 <= x <= per-product dose limit
           added concentration <= concentration limit - water and fixed doses
```

A missed target therefore costs as much as 25 percentage points of additional
deviation. The indicator makes this a mixed-integer linear program. The Solver
first minimizes the relative error alone, uses that cost to bound every
residual, solves the exact problem with SciPy HiGHS, and finally selects the
lowest effective product mass among equal solutions.

The weight `w_i` is `3` for nitrogen, P, K, Ca, Mg, and S and `1` for other
elements, multiplied by the directional priority: `9` for priority `1`, `3` for
`2`, `1` for `3`, and `1/3` for `4`. Unlike the hierarchical model, priorities
are trade-offs, not strict stages. A direction at priority `0` keeps a weight
of `0.01` while the opposite direction is active.

| Key | Meaning |
| --- | --- |
| `hit_tolerance_percent` | Deviation that still counts as a hit; default `1` |
| `dose_step` | Smallest weighable amount per product and batch in canonical dose units; `0` allows any dose |
| `concentration_limits` | Upper concentrations in `mg/L`, for example `{Cl: 70, N_NH4: 15}` |

With a positive `dose_step`, the Solver searches the multiples around the
continuous optimum instead of rounding each product alone. Limits also apply to
elements without a target. If water and fixed doses already exceed a limit, no
product that supplies the element is added and the result lists it in
`diagnostics.limits_exceeded`.

`diagnostics` also returns the hit count and `proven_optimal`. The flag is true
when the remaining gap between the cost and its lower bound is negligible.
Rounded doses are usually not proven because the bound belongs to unrounded
doses.

## Mass NNLS (experimental)

`mass_nnls` minimizes unweighted squared residuals in elemental `mg/L`:

```text
minimize Σ(achieved_mg_per_l - target_mg_per_l)²
subject to fertilizer dose >= 0 and product dose limits
```

It does not apply relative weighting, IRLS, the nitrogen governor, or singleton
passes. Because the objective uses raw mass concentration, a residual of
`30 mg/L` contributes 10,000 times as much squared error as `0.3 mg/L`.

## Prioritized targets (experimental)

`hierarchical` uses SciPy HiGHS to solve directional priorities as a staged
linear program:

```text
achieved + under - over = target
```

Each target has separate under- and over-priorities:

| Priority | Meaning |
| ---: | --- |
| `1` | Must; solved first |
| `2` | Important |
| `3` | Normal; default |
| `4` | Flexible; solved last |
| `0` | Report only |

For each populated tier, the Solver first minimizes its largest directional
residual, then its total residual. Those optima become constraints for later
tiers, so a lower-priority improvement cannot worsen an earlier tier. A final
effective-product-mass minimization breaks equivalent ties. `priority_stages`
reports each retained tier optimum.

## Configuration and output

Use `GET /schema/solver-config` or, after activating the source environment as
described in [Command-line interface](cli.md),
`python -m horticalc solve --help` for current configuration keys, types,
defaults, and bounds. API/YAML values use native JSON types; CLI `KEY=VALUE`
overrides parse JSON when possible. Unknown keys, non-finite values, invalid
choices, and values outside declared bounds are rejected.

Every result identifies `solver_model`, proposed fertilizers,
`objective_elements`, targets, achieved concentrations, and residuals.
Hierarchical and precision results also return resolved `target_priorities`.
Hierarchical results add `priority_stages`, precision results `diagnostics`. See [Data formats](data-formats.md#results) for the ownership
of the exact output mapping.

## Compare models

`scripts/solver_benchmark.py` compares models on reproducible random problems
and, optionally, on distinct setups from a Solver history file. Run it from the
activated source environment:

```bash
python scripts/solver_benchmark.py problems --seed 1 --count 1500 --out logs/benchmark/problems.jsonl
python scripts/solver_benchmark.py solve --problems logs/benchmark/problems.jsonl --out logs/benchmark/doses.jsonl
python scripts/solver_benchmark.py report --problems logs/benchmark/problems.jsonl --results logs/benchmark/doses.jsonl
```

Add `--history user/solver_history.jsonl` to `problems` for local setups. To
compare another checkout, repeat `solve` with its `src` directory and a label,
for example `--src ../other/src --label @other`, and pass both dose files to
`report`. Other programs can take part with a dose file that has one JSON object
per line: `{"id": ..., "solver": ..., "doses": {"Product": grams}}`.

`report` scores all dose files with the same forward calculation. It resamples
whole target profiles for the confidence intervals because variants of one
profile are not independent. `--draws` adds random label deviations, and
`--dose-step` rounds every dose first. `relative_ls` is a least-squares
reference; `hit_ceiling` maximizes the hit count alone and shows how much
improvement remains possible.
