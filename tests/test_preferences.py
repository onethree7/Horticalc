from __future__ import annotations

import json
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

import api.app as api_app
from horticalc import data_io, paths
from horticalc.data_io import load_user_preferences, save_user_preferences
from tests.frontend_assets import frontend_path


@pytest.mark.parametrize(
    "theme",
    [
        "tokyo-night",
        "solarized-light",
        "dracula",
        "gruvbox-dark",
        "catppuccin-mocha",
        "monokai-classic",
        "windows-95",
        "amber-crt",
    ],
)
def test_theme_preference_persists_in_user_directory(api_client: TestClient, monkeypatch, tmp_path, theme: str) -> None:
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)

    response = api_client.put("/preferences", json={"theme": theme})

    assert response.status_code == 200
    assert api_client.get("/preferences").json() == {"theme": theme}
    assert paths.user_preferences_path(tmp_path).exists()


def test_theme_preference_rejects_unknown_theme(api_client: TestClient, monkeypatch, tmp_path) -> None:
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)
    response = api_client.put("/preferences", json={"theme": "surprise-me"})

    assert response.status_code == 400


def test_preference_schema_matches_canonical_frontend_asset(api_client: TestClient) -> None:
    response = api_client.get("/schema/preferences")

    assert response.status_code == 200
    assert response.json() == json.loads(frontend_path("preferences.json").read_text(encoding="utf-8"))


def test_volume_unit_preference_persists_and_rejects_ambiguous_unit(
    api_client: TestClient, monkeypatch, tmp_path
) -> None:
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)

    response = api_client.put("/preferences", json={"volume_unit": "us_gallon"})

    assert response.status_code == 200
    assert response.json()["volume_unit"] == "us_gallon"
    rejected = api_client.put("/preferences", json={"volume_unit": "gallon"})
    assert rejected.status_code == 400
    assert rejected.json()["detail"] == "Unknown volume unit"


def test_dose_unit_preferences_persist_and_validate_dimension(api_client: TestClient, monkeypatch, tmp_path) -> None:
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)

    response = api_client.put(
        "/preferences",
        json={"solid_dose_unit": "ounce", "liquid_dose_unit": "us_fluid_ounce"},
    )

    assert response.status_code == 200
    assert response.json()["solid_dose_unit"] == "ounce"
    assert response.json()["liquid_dose_unit"] == "us_fluid_ounce"
    assert api_client.put("/preferences", json={"solid_dose_unit": "milliliter"}).status_code == 400
    assert api_client.put("/preferences", json={"liquid_dose_unit": "gram"}).status_code == 400


def test_preferences_merge_typed_workspace_defaults(api_client: TestClient, monkeypatch, tmp_path) -> None:
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)
    assert api_client.put("/preferences", json={"theme": "soil"}).status_code == 200

    response = api_client.put(
        "/preferences",
        json={
            "locale": "es",
            "default_liters": 100,
            "last_water_profile": "tap.yml",
            "solver_config": {
                "solver_model": "precision",
                "relative_weighting": True,
                "overshoot_penalty": 1.2,
                "target_priorities": {
                    "N_total": {"under": 1, "over": 1},
                    "Ca": {"under": 2, "over": 3},
                },
            },
        },
    )

    assert response.status_code == 200
    assert response.json() == {
        "theme": "soil",
        "locale": "es",
        "default_liters": 100.0,
        "last_water_profile": "tap.yml",
        "solver_config": {
            "solver_model": "precision",
            "relative_weighting": True,
            "overshoot_penalty": 1.2,
            "target_priorities": {
                "N_total": {"under": 1, "over": 1},
                "Ca": {"under": 2, "over": 3},
            },
        },
    }
    assert api_client.get("/preferences").json() == response.json()


def test_locale_preference_rejects_unknown_locale(api_client: TestClient, monkeypatch, tmp_path) -> None:
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)

    response = api_client.put("/preferences", json={"locale": "fr"})

    assert response.status_code == 400
    assert response.json()["detail"] == "Unknown locale"


def test_ui_scale_preference_persists_only_supported_steps(api_client: TestClient, monkeypatch, tmp_path) -> None:
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)

    response = api_client.put("/preferences", json={"ui_scale": 125})

    assert response.status_code == 200
    assert response.json()["ui_scale"] == 125
    rejected = api_client.put("/preferences", json={"ui_scale": 123})
    assert rejected.status_code == 400
    assert rejected.json()["detail"] == "Unknown UI scale"


def test_preferences_reject_unknown_solver_key_and_profile_path(api_client: TestClient, monkeypatch, tmp_path) -> None:
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)

    assert api_client.put("/preferences", json={"solver_config": {"mystery": True}}).status_code == 400
    assert api_client.put("/preferences", json={"last_water_profile": "../tap.yml"}).status_code == 400


def test_preferences_reject_advanced_solver_config(api_client: TestClient, monkeypatch, tmp_path) -> None:
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)

    advanced = api_client.put(
        "/preferences",
        json={"solver_config": {"n_form_priority_weights": {"N_NO3": 3.0}}},
    )
    rejected = api_client.put(
        "/preferences",
        json={"solver_config": {"relative_weighting": "false"}},
    )

    assert advanced.status_code == 400
    assert advanced.json()["detail"] == ("Advanced solver config key is not accepted here: n_form_priority_weights")
    assert rejected.status_code == 400
    assert rejected.json()["detail"] == "Invalid solver config value: relative_weighting"


def test_preferences_can_reset_solver_config_to_defaults(api_client: TestClient, monkeypatch, tmp_path) -> None:
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)
    assert (
        api_client.put(
            "/preferences",
            json={"solver_config": {"relative_weighting": True}},
        ).status_code
        == 200
    )

    response = api_client.put("/preferences", json={"solver_config": {}})

    assert response.status_code == 200
    assert response.json()["solver_config"] == {}
    assert api_client.get("/preferences").json()["solver_config"] == {}


def test_profile_favorites_persist_and_validate_filenames(api_client: TestClient, monkeypatch, tmp_path) -> None:
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)

    response = api_client.put(
        "/preferences",
        json={
            "favorite_recipes": ["Feed_A.yml", "Feed_B.yml"],
            "favorite_nutrient_solutions": ["Target_A.yml"],
        },
    )

    assert response.status_code == 200
    assert response.json()["favorite_recipes"] == ["Feed_A.yml", "Feed_B.yml"]
    assert response.json()["favorite_nutrient_solutions"] == ["Target_A.yml"]
    assert api_client.put("/preferences", json={"favorite_recipes": ["Feed_A.yml", "Feed_A.yml"]}).status_code == 400
    assert api_client.put("/preferences", json={"favorite_recipes": ["../Feed_A.yml"]}).status_code == 400
    assert api_client.put("/preferences", json={"favorite_recipes": ["Feed A.yml"]}).status_code == 400


@pytest.mark.parametrize("content", ["{broken", "[]", '{"value": NaN}'])
def test_invalid_preferences_are_logged_and_ignored(
    monkeypatch,
    tmp_path,
    caplog,
    content: str,
) -> None:
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)
    preference_path = paths.user_preferences_path(tmp_path)
    preference_path.parent.mkdir(parents=True)
    preference_path.write_text(content, encoding="utf-8")

    assert load_user_preferences() == {}
    assert "Ignoring invalid preferences file" in caplog.text


def test_preferences_save_rejects_non_finite_numbers(monkeypatch, tmp_path) -> None:
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)

    with pytest.raises(ValueError, match="finite numbers"):
        save_user_preferences({"default_liters": float("inf")})

    assert not paths.user_preferences_path(tmp_path).exists()


def test_preferences_save_requires_object(monkeypatch, tmp_path) -> None:
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)

    with pytest.raises(ValueError, match="JSON object"):
        save_user_preferences(["invalid"])

    assert not paths.user_preferences_path(tmp_path).exists()


def test_concurrent_preference_updates_preserve_disjoint_fields(monkeypatch) -> None:
    first_read = threading.Event()
    second_read = threading.Event()
    read_lock = threading.Lock()
    reads = 0

    def overlapping_read():
        nonlocal reads
        preferences = load_user_preferences()
        with read_lock:
            reads += 1
            first = reads == 1
        if first:
            first_read.set()
            second_read.wait(timeout=0.5)
        else:
            second_read.set()
        return preferences

    monkeypatch.setattr(api_app, "load_user_preferences", overlapping_read)
    with ThreadPoolExecutor(max_workers=2) as workers:
        theme = workers.submit(api_app.put_preferences, api_app.PreferencesPayload(theme="soil"))
        assert first_read.wait(timeout=5)
        locale = workers.submit(api_app.put_preferences, api_app.PreferencesPayload(locale="de"))
        theme.result(timeout=5)
        locale.result(timeout=5)

    assert load_user_preferences() == {"theme": "soil", "locale": "de"}


def test_preference_replace_failure_preserves_confirmed_data(api_client_no_raise, monkeypatch) -> None:
    save_user_preferences({"theme": "soil"})

    def fail_replace(*_args):
        raise OSError("disk unavailable")

    monkeypatch.setattr(data_io.os, "replace", fail_replace)
    response = api_client_no_raise.put("/preferences", json={"locale": "de"})

    assert response.status_code == 500
    assert load_user_preferences() == {"theme": "soil"}
    assert list(paths.user_preferences_path().parent.glob(".preferences.json.tmp-*")) == []


def test_retention_failure_reports_failure_after_preferences_are_persisted(api_client_no_raise, monkeypatch) -> None:
    def fail_trim(*_args):
        raise OSError("history unavailable")

    monkeypatch.setattr(api_app, "trim_solver_history", fail_trim)
    response = api_client_no_raise.put("/preferences", json={"solver_history_limit": 10})

    assert response.status_code == 500
    assert load_user_preferences()["solver_history_limit"] == 10


def test_appearance_is_kept_apart_from_the_classic_theme(api_client: TestClient, monkeypatch, tmp_path) -> None:
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)
    api_client.put("/preferences", json={"theme": "dracula"})

    assert api_client.put("/preferences", json={"appearance": "contrast"}).json() == {
        "theme": "dracula",
        "appearance": "contrast",
    }
    assert api_client.put("/preferences", json={"appearance": "surprise-me"}).status_code == 422
