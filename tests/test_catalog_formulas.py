"""The contents of products named by their formula follow from the formula."""

from __future__ import annotations

import re

import pytest

from horticalc import paths
from horticalc.data_io import load_fertilizers, load_molar_masses

ATOMS = {"H": 1.008, "O": 15.999}
CONTAINS = {"P2O5": {"P": 2}, "K2O": {"K": 2}, "CaO": {"Ca": 1}, "MgO": {"Mg": 1}, "Na2O": {"Na": 2}, "SO4": {"S": 1}}
NITROGEN = {"NH4", "NO3", "UREA"}
PLAIN = str.maketrans("₀₁₂₃₄₅₆₇₈₉", "0123456789")


def atoms_in(formula: str) -> dict[str, int]:
    total: dict[str, int] = {}
    for part in formula.translate(PLAIN).split("·"):
        factor, body = re.fullmatch(r"(\d*)(.*)", part).groups()
        groups: list[dict[str, int]] = [{}]
        for symbol, count, opening, closing, repeat in re.findall(r"([A-Z][a-z]?)(\d*)|(\()|(\))(\d*)", body):
            if opening:
                groups.append({})
                continue
            found = groups.pop() if closing else {symbol: int(count or 1)}
            for name, number in found.items():
                groups[-1][name] = groups[-1].get(name, 0) + number * (int(repeat or 1) if closing else 1)
        for name, number in groups[0].items():
            total[name] = total.get(name, 0) + number * int(factor or 1)
    return total


FERTILIZERS = load_fertilizers(paths.shipped_fertilizers_path(paths.app_root()))
FORMULAS = [name for name in FERTILIZERS if not re.search(r"[a-zà-ÿ]{2}", name)]


@pytest.mark.parametrize("name", FORMULAS)
def test_contents_follow_from_the_formula(name: str) -> None:
    masses = load_molar_masses(paths.app_root() / "data" / "molar_masses.yml") | ATOMS
    atoms = atoms_in(name)
    weight = sum(masses[symbol] * count for symbol, count in atoms.items())
    declared: dict[str, float] = {}
    for column, fraction in FERTILIZERS[name].comp.items():
        for symbol, count in ({"N": 1} if column in NITROGEN else CONTAINS.get(column, {column: 1})).items():
            mass = masses["N"] if column in NITROGEN else masses[column]
            declared[symbol] = declared.get(symbol, 0) + fraction * masses[symbol] * count / mass
    declared = {symbol: share for symbol, share in declared.items() if share and symbol != "HCO3"}
    expected = {symbol: masses[symbol] * count / weight for symbol, count in atoms.items() if symbol not in "HOC"}
    assert declared == pytest.approx(expected, rel=1e-3)
