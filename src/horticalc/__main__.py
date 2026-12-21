from __future__ import annotations

import argparse
import ctypes
import json
import os
import sys
from collections.abc import Iterator
from contextlib import contextmanager, suppress
from pathlib import Path

from . import __version__
from .core import run_recipe, solve_recipe
from .paths import resolve_recipe_path, resolve_water_profile_path
from .solver_config import add_solver_config_arguments, solver_config_overrides_from_args


def _add_common_arguments(parser: argparse.ArgumentParser, recipe_help: str) -> None:
    parser.add_argument("recipe", nargs="?", help=recipe_help)
    parser.add_argument(
        "--load-recipe",
        help="Optional: load a recipe file explicitly (overrides the positional argument)",
        default=None,
    )
    parser.add_argument(
        "--load-water",
        help="Optional: water profile file (for example, 65936.yml or a path)",
        default=None,
    )
    parser.add_argument(
        "--out",
        help="Optional: write the JSON result to a file",
        default=None,
    )
    parser.add_argument(
        "--pretty",
        help="Pretty-print the JSON output",
        action="store_true",
    )


def _resolve_cli_paths(args: argparse.Namespace, parser: argparse.ArgumentParser) -> tuple[Path, Path | None]:
    recipe_arg = args.load_recipe or args.recipe
    if not recipe_arg:
        parser.error("Recipe missing: provide a positional argument or --load-recipe.")
    recipe_path = resolve_recipe_path(recipe_arg)
    water_profile_path = resolve_water_profile_path(args.load_water) if args.load_water else None
    return recipe_path, water_profile_path


@contextmanager
def _native_output_to_stderr() -> Iterator[None]:
    """Keep messages printed by compiled solver libraries out of the JSON on stdout."""
    sys.stdout.flush()
    try:
        saved = os.dup(1)
        os.dup2(2, 1)
    except OSError:
        yield
        return
    try:
        yield
    finally:
        # Compiled code buffers separately, so flush before restoring the descriptor.
        with suppress(AttributeError, OSError):
            (ctypes.cdll.ucrtbase if os.name == "nt" else ctypes.CDLL(None)).fflush(None)
        os.dup2(saved, 1)
        os.close(saved)


def _write_result(result: dict, args: argparse.Namespace) -> None:
    text = json.dumps(result, indent=2 if args.pretty else None, ensure_ascii=False)
    print(text)
    if args.out:
        out_path = Path(args.out).expanduser().resolve()
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(text + "\n", encoding="utf-8")


def main(argv: list[str] | None = None) -> None:
    args_list = list(argv) if argv is not None else sys.argv[1:]

    if args_list and args_list[0] == "solve":
        parser = argparse.ArgumentParser(
            prog="horticalc solve",
            description="Horticalc Solver – Solver Recipe to Nutrient Solution",
        )
        parser.add_argument("--version", action="version", version=__version__)
        _add_common_arguments(parser, "Path to a Solver Recipe (YAML)")
        add_solver_config_arguments(parser)
        args = parser.parse_args(args_list[1:])
        recipe_path, water_profile_path = _resolve_cli_paths(args, parser)
        try:
            solver_config_overrides = solver_config_overrides_from_args(args)
        except (json.JSONDecodeError, ValueError) as exc:
            parser.error(str(exc))
        try:
            with _native_output_to_stderr():
                result = solve_recipe(
                    recipe_path,
                    water_profile_path=water_profile_path,
                    solver_config_overrides=solver_config_overrides,
                )
        except (KeyError, ValueError) as exc:
            parser.error(str(exc))
    else:
        parser = argparse.ArgumentParser(
            prog="horticalc",
            description="Horticalc Nutrient Solution – Recipe to Solution Output",
        )
        parser.add_argument("--version", action="version", version=__version__)
        _add_common_arguments(
            parser,
            "Path to a Recipe (YAML), e.g. recipes/reference_calcinit_1g_per_l.yml",
        )
        args = parser.parse_args(args_list)
        recipe_path, water_profile_path = _resolve_cli_paths(args, parser)
        try:
            result = run_recipe(recipe_path, water_profile_path=water_profile_path)
        except (KeyError, ValueError) as exc:
            parser.error(str(exc))

    _write_result(result, args)


if __name__ == "__main__":
    main()
