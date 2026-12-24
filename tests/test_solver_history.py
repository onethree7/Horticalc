from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path

from fastapi.testclient import TestClient

import api.app as api_app
from horticalc import paths
from horticalc.solver_history import (
    SOLVER_HISTORY_SCHEMA_VERSION,
    append_solver_history,
    clear_solver_history,
    load_solver_history,
    set_solver_history_pinned,
    solver_history_entry,
    solver_history_summaries,
    trim_solver_history,
)


def _entry(entry_id: str, created_at: str) -> dict:
    return {
        "schema_version": SOLVER_HISTORY_SCHEMA_VERSION,
        "id": entry_id,
        "created_at": created_at,
        "setup": {"liters": 10},
        "result": {
            "liters": 10,
            "solver_model": "mass_nnls",
            "targets_mg_per_l": {"N_total": 100, "P": 20, "K": 150},
            "fertilizers": [{"name": "A", "grams": 1}],
        },
    }


def test_history_retention_order_detail_and_clear(tmp_path: Path) -> None:
    history_path = tmp_path / "solver_history.jsonl"
    append_solver_history(history_path, _entry("first", "2026-01-01T00:00:00+00:00"), 2)
    append_solver_history(history_path, _entry("second", "2026-01-02T00:00:00+00:00"), 2)
    append_solver_history(history_path, _entry("third", "2026-01-03T00:00:00+00:00"), 2)

    assert [entry["id"] for entry in load_solver_history(history_path)] == ["second", "third"]
    assert [entry["id"] for entry in solver_history_summaries(history_path)] == ["third", "second"]
    assert solver_history_entry(history_path, "second")["created_at"] == "2026-01-02T00:00:00+00:00"
    assert solver_history_entry(history_path, "missing") is None

    clear_solver_history(history_path)
    assert load_solver_history(history_path) == []
    assert not history_path.exists()


def test_history_skips_corrupt_lines_and_trims_to_zero(tmp_path: Path, caplog) -> None:
    history_path = tmp_path / "solver_history.jsonl"
    history_path.write_text(
        json.dumps(_entry("valid", "2026-01-01T00:00:00+00:00")) + "\n{broken\n{}\n",
        encoding="utf-8",
    )

    assert [entry["id"] for entry in load_solver_history(history_path)] == ["valid"]
    assert "Skipping invalid solver history" in caplog.text
    assert trim_solver_history(history_path, 0) == 0
    assert not history_path.exists()


def test_pinned_history_is_sorted_first_and_excluded_from_retention(tmp_path: Path) -> None:
    history_path = tmp_path / "solver_history.jsonl"
    append_solver_history(history_path, _entry("first", "2026-01-01T00:00:00+00:00"), 2)
    append_solver_history(history_path, _entry("second", "2026-01-02T00:00:00+00:00"), 2)
    assert set_solver_history_pinned(history_path, "first", True, 2)

    append_solver_history(history_path, _entry("third", "2026-01-03T00:00:00+00:00"), 2)

    assert [entry["id"] for entry in load_solver_history(history_path)] == ["first", "second", "third"]
    summaries = solver_history_summaries(history_path)
    assert [entry["id"] for entry in summaries] == ["first", "third", "second"]
    assert summaries[0]["pinned"] is True
    assert all(entry["pinned"] is False for entry in summaries[1:])

    assert trim_solver_history(history_path, 1) == 2
    assert [entry["id"] for entry in load_solver_history(history_path)] == ["first", "third"]
    assert clear_solver_history(history_path) == 1
    assert [entry["id"] for entry in load_solver_history(history_path)] == ["first"]
    assert trim_solver_history(history_path, 0) == 1
    append_solver_history(history_path, _entry("ignored", "2026-01-04T00:00:00+00:00"), 0)
    assert [entry["id"] for entry in load_solver_history(history_path)] == ["first"]
    assert set_solver_history_pinned(history_path, "first", False, 0)
    assert not history_path.exists()


def test_setting_pin_rejects_unknown_history_entry(tmp_path: Path) -> None:
    history_path = tmp_path / "solver_history.jsonl"
    append_solver_history(history_path, _entry("known", "2026-01-01T00:00:00+00:00"), 2)

    assert not set_solver_history_pinned(history_path, "missing", True, 2)


def test_solver_history_api_records_success_and_exposes_routes(
    api_client: TestClient, monkeypatch, tmp_path: Path
) -> None:
    api_app._ensure_initialized()
    layout = api_app._portable_layout()
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)
    monkeypatch.setattr(api_app, "PORTABLE_LAYOUT", replace(layout, root=tmp_path, user=tmp_path / "user"))
    assert api_client.put("/preferences", json={"solver_history_limit": 1000}).status_code == 200

    failed = api_client.post("/solve", json={"targets": {"INVALID": 1}})
    successful = api_client.post(
        "/solve",
        json={
            "liters": 10,
            "targets": {"N_total": 20},
            "water_profile": {"mg_per_l": {"Ca": 5}, "osmosis_percent": 10},
            "fertilizers_allowed": ["Compo Basfoliar Top-N SL"],
            "solver_config": {"solver_model": "automatic"},
        },
    )

    assert failed.status_code == 400
    assert successful.status_code == 200
    listing = api_client.get("/solver-history")
    assert listing.status_code == 200
    assert listing.json()["limit"] == 1000
    assert len(listing.json()["entries"]) == 1
    assert listing.json()["entries"][0]["pinned"] is False

    entry_id = listing.json()["entries"][0]["id"]
    detail = api_client.get(f"/solver-history/{entry_id}")
    assert detail.status_code == 200
    assert detail.json()["setup"]["water_profile"]["mg_per_l"] == {"Ca": 5.0}
    assert detail.json()["result"] == successful.json()
    assert detail.json()["calculation"]["ec"]
    assert detail.json()["pinned"] is False

    assert api_client.delete("/solver-history").status_code == 200
    assert api_client.get("/solver-history").json()["entries"] == []


def test_solver_history_api_pins_and_preserves_entry_on_clear(
    api_client: TestClient, monkeypatch, tmp_path: Path
) -> None:
    api_app._ensure_initialized()
    layout = api_app._portable_layout()
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)
    monkeypatch.setattr(api_app, "PORTABLE_LAYOUT", replace(layout, root=tmp_path, user=tmp_path / "user"))
    history_path = api_app._solver_history_path()
    append_solver_history(history_path, _entry("keep", "2026-01-01T00:00:00+00:00"), 1000)
    append_solver_history(history_path, _entry("remove", "2026-01-02T00:00:00+00:00"), 1000)
    pinned = api_client.put("/solver-history/keep", json={"pinned": True})

    assert pinned.status_code == 200
    assert pinned.json() == {"status": "ok", "pinned": True}
    assert api_client.put("/solver-history/missing", json={"pinned": True}).status_code == 404
    assert api_client.get("/solver-history/keep").json()["pinned"] is True
    assert api_client.delete("/solver-history").status_code == 200
    assert [entry["id"] for entry in api_client.get("/solver-history").json()["entries"]] == ["keep"]


def test_history_limit_preference_trims_immediately(api_client: TestClient, monkeypatch, tmp_path: Path) -> None:
    api_app._ensure_initialized()
    layout = api_app._portable_layout()
    monkeypatch.setattr(paths, "app_root", lambda: tmp_path)
    monkeypatch.setattr(api_app, "PORTABLE_LAYOUT", replace(layout, root=tmp_path, user=tmp_path / "user"))
    history_path = api_app._solver_history_path()
    append_solver_history(history_path, _entry("first", "2026-01-01T00:00:00+00:00"), 1000)
    append_solver_history(history_path, _entry("second", "2026-01-02T00:00:00+00:00"), 1000)

    assert api_client.put("/preferences", json={"solver_history_limit": 1}).status_code == 200
    assert [entry["id"] for entry in load_solver_history(history_path)] == ["second"]
    assert api_client.put("/preferences", json={"solver_history_limit": 0}).status_code == 200
    assert not history_path.exists()
    assert api_client.put("/preferences", json={"solver_history_limit": 10001}).status_code == 422


def test_history_write_failure_does_not_fail_successful_solve(api_client: TestClient, monkeypatch) -> None:
    api_app._ensure_initialized()

    def fail_write(*_args, **_kwargs):
        raise OSError("disk unavailable")

    monkeypatch.setattr(api_app, "_effective_solver_history_limit", lambda *_args, **_kwargs: 1000)
    monkeypatch.setattr(api_app, "append_solver_history", fail_write)
    response = api_client.post(
        "/solve",
        json={
            "targets": {"N_total": 20},
            "water_profile": {"mg_per_l": {}, "osmosis_percent": 0},
            "fertilizers_allowed": ["Compo Basfoliar Top-N SL"],
            "solver_config": {"solver_model": "automatic"},
        },
    )

    assert response.status_code == 200
    assert response.json()["solver_model"] == "automatic"


def test_fertilizer_usage_counts_runs_with_a_dose(api_client, tmp_path: Path, monkeypatch) -> None:
    path = tmp_path / "solver_history.jsonl"
    monkeypatch.setattr("api.app._solver_history_path", lambda: path)
    for index, doses in enumerate(({"A": 2.0, "B": 0.0}, {"A": 1.0, "C": 0.5})):
        entry = {
            "schema_version": 1,
            "id": str(index),
            "created_at": "2026-12-22T00:00:00+00:00",
            "setup": {},
            "result": {"fertilizers": [{"name": name, "grams": grams} for name, grams in doses.items()]},
        }
        append_solver_history(path, entry, 10)

    assert api_client.get("/fertilizers/usage").json() == {"A": 2, "C": 1}
