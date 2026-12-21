from __future__ import annotations

import csv
import re
from pathlib import Path

import pytest

from horticalc.data_io import load_molar_masses

CATALOGUE = Path(__file__).resolve().parents[1] / "data" / "fertilizers.csv"
CONVERTED = re.compile(r"([\d.,]+) ?% (SO3|S)\b[^|]*?converted to SO4|SO4 from (SO3) ([\d.,]+) ?%")


def _declared_sulfur() -> list[tuple[str, str, float, float]]:
    with CATALOGUE.open(encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.DictReader(handle))
    declared = []
    for row in rows:
        match = CONVERTED.search(row["Information"])
        if match:
            percent = (match[1] or match[4]).replace(",", ".")
            declared.append((row["Düngername"], match[2] or match[3], float(percent) / 100.0, float(row["SO4"])))
    return declared


def test_sulfate_values_follow_the_declared_sulfur_content() -> None:
    mm = load_molar_masses()
    declared = _declared_sulfur()

    assert len(declared) >= 35
    for name, form, fraction, sulfate in declared:
        assert sulfate == pytest.approx(fraction * mm["SO4"] / mm[form], rel=1e-3), name


def test_insoluble_elemental_sulfur_supplies_no_dissolved_sulfate() -> None:
    with CATALOGUE.open(encoding="utf-8-sig", newline="") as handle:
        sulfur = next(row for row in csv.DictReader(handle) if row["Düngername"] == "Biolchim Schwefel gepresst")

    assert float(sulfur["SO4"]) == 0.0
