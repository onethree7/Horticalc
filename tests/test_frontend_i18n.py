from __future__ import annotations

import json
import re

from tests.frontend_assets import frontend_path

LOCALES = ("de", "en", "nl", "es", "zh")


def _catalog(locale: str) -> dict[str, str]:
    content = frontend_path(f"i18n/{locale}.js").read_text(encoding="utf-8")
    match = re.search(r"export default\s*(\{.*\});", content, re.S)
    assert match, f"catalog export missing for {locale}"
    return json.loads(match.group(1))


def test_i18n_catalogs_have_matching_nonempty_keys() -> None:
    catalogs = {locale: _catalog(locale) for locale in LOCALES}
    base_keys = set(catalogs["en"])

    assert base_keys
    assert all(set(catalog) == base_keys for catalog in catalogs.values())
    assert all(all(value.strip() for value in catalog.values()) for catalog in catalogs.values())


def test_i18n_catalogs_cover_the_supported_themes_and_solver_labels() -> None:
    required_keys = {
        "theme.horticalcDark",
        "theme.horticalcLight",
        "theme.highContrast",
        "theme.soil",
        "theme.gchClassic",
        "theme.vtGreen",
        "theme.blueMatrix",
        "theme.tokyoNight",
        "theme.solarizedLight",
        "theme.dracula",
        "theme.gruvboxDark",
        "theme.catppuccinMocha",
        "theme.monokaiClassic",
        "theme.windows95",
        "theme.amberCrt",
        "solver.config.relativeWeighting",
        "solver.config.overshootPenalty",
        "solver.config.scaleEpsilon",
        "solver.config.underfillMaxIter",
        "solver.config.nTotalGovernor",
        "solver.modelLabel",
        "solver.model.massNnls",
        "solver.model.hierarchical",
        "solver.model.precision",
        "solver.model.automatic",
        "solver.model.nnlsTuning",
        "solver.modelNnlsTuningHint",
        "solver.priority.legend",
        "solver.priority.under",
        "solver.priority.over",
        "solver.priority.level1",
        "solver.priority.level4",
        "solver.priority.reportOnly",
        "solver.priority.underAria",
        "solver.priority.overAria",
        "solver.priority.underHint",
        "solver.priority.overHint",
        "solver.priority.resultSummary",
        "solver.reportOnlyHint",
        "editor.solverMaxDoseHint",
        "profile.addFavorite",
        "profile.removeFavorite",
        "history.pin",
        "history.unpin",
        "errors.pinSolverHistory",
    }

    for locale in LOCALES:
        assert required_keys <= set(_catalog(locale)), locale


def test_theme_names_are_stable_across_locales() -> None:
    catalogs = {locale: _catalog(locale) for locale in LOCALES}
    theme_keys = [key for key in catalogs["en"] if key.startswith("theme.")]

    for locale in LOCALES:
        assert [catalogs[locale][key] for key in theme_keys] == [catalogs["en"][key] for key in theme_keys], locale


def test_hydroponic_calculator_title_is_a_stable_product_name() -> None:
    catalogs = {locale: _catalog(locale) for locale in LOCALES}

    for locale, catalog in catalogs.items():
        assert catalog["calculator.title"] == "Hydroponic Solution Calculator", locale


def test_only_the_precision_model_is_marked_experimental_in_every_locale() -> None:
    markers = {
        "de": "experimentell",
        "en": "experimental",
        "nl": "experimenteel",
        "es": "experimental",
        "zh": "实验性",
    }

    for locale, marker in markers.items():
        catalog = _catalog(locale)
        assert marker not in catalog["solver.model.automatic"].casefold(), locale
        assert marker not in catalog["solver.modelAutomaticHint"].casefold(), locale
        assert marker in catalog["solver.model.precision"].casefold(), locale
        assert marker in catalog["solver.modelPrecisionHint"].casefold(), locale
        assert marker not in catalog["solver.model.nnlsTuning"].casefold(), locale
        assert marker not in catalog["solver.modelNnlsTuningHint"].casefold(), locale


def _next_sources() -> str:
    return "\n".join(path.read_text(encoding="utf-8") for path in sorted(frontend_path("next").glob("*.js")))


def test_interface_texts_exist_and_are_used() -> None:
    catalog = _catalog("en")
    sources = _next_sources()
    mentioned = set(re.findall(r'"((?:[a-z]+\.)+[A-Za-z_]\w*)"', sources))
    prefixes = tuple(re.findall(r"`(ui\.[\w.]*)\$\{", sources))
    used = {key for key in mentioned if key.split(".")[0] in {name.split(".")[0] for name in catalog}}

    assert used <= set(catalog), sorted(used - set(catalog))
    unused = {key for key in catalog if key.startswith("ui.") and key not in mentioned and not key.startswith(prefixes)}
    assert not unused, sorted(unused)


def test_interface_texts_keep_their_placeholders_in_every_locale() -> None:
    catalogs = {locale: _catalog(locale) for locale in LOCALES}
    for key, text in catalogs["en"].items():
        expected = sorted(re.findall(r"\{(\w+)\}", text))
        for locale in LOCALES:
            assert sorted(re.findall(r"\{(\w+)\}", catalogs[locale][key])) == expected, (locale, key)
