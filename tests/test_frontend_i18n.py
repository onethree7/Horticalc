from __future__ import annotations

import json
import re

from tests.frontend_assets import frontend_modules, frontend_path, read_frontend_file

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


def test_theme_names_are_stable_across_locales() -> None:
    catalogs = {locale: _catalog(locale) for locale in LOCALES}
    theme_keys = [key for key in catalogs["en"] if key.startswith("theme.")]

    for locale in LOCALES:
        assert [catalogs[locale][key] for key in theme_keys] == [catalogs["en"][key] for key in theme_keys], locale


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


def _sources() -> str:
    return "\n".join(read_frontend_file(name) for name in frontend_modules() if name.startswith(("app/", "next/")))


def test_interface_texts_exist_and_are_used() -> None:
    catalog = _catalog("en")
    sources = _sources()
    sections = {key.split(".")[0] for key in catalog}
    mentioned = {key for key in re.findall(r'"([A-Za-z]\w*(?:\.\w+)+)"', sources) if key.split(".")[0] in sections}
    # A name with a variable part, for example `stock.risk.${risk}`. The severity of a stock finding is always "review".
    templates = set(re.findall(r"`([a-z]\w*\.[\w.]*\$\{[^`]*)`", sources)) - {"stock.${item.severity}"}
    patterns = [re.compile(re.sub(r"\\\$\\\{.*?\\\}", r"\\w+", re.escape(name))) for name in templates]

    assert mentioned <= set(catalog), sorted(mentioned - set(catalog))
    unused = set(catalog) - mentioned - {"stock.review"}
    unused = {key for key in unused if not any(pattern.fullmatch(key) for pattern in patterns)}
    assert not unused, sorted(unused)


def test_interface_texts_keep_their_placeholders_in_every_locale() -> None:
    catalogs = {locale: _catalog(locale) for locale in LOCALES}
    for key, text in catalogs["en"].items():
        expected = sorted(re.findall(r"\{(\w+)\}", text))
        for locale in LOCALES:
            assert sorted(re.findall(r"\{(\w+)\}", catalogs[locale][key])) == expected, (locale, key)
