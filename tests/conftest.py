"""Shared Studio fixtures. Each client gets its own local store and offline SDK."""

from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

API = "/api/admin/"


@pytest.fixture
def client(monkeypatch, tmp_path):
    from app import admin, lab, store
    from app.main import app

    monkeypatch.setattr(store, "HOME", tmp_path / "store")
    monkeypatch.setattr(store, "REMOTE", False)
    monkeypatch.setattr(lab, "DATA", tmp_path / "data")
    monkeypatch.setattr(lab, "MODEL", "test-model-alias")
    monkeypatch.setattr(
        lab, "SarvamAI", Mock(side_effect=AssertionError("offline only"))
    )
    monkeypatch.setenv("MOCK_SARVAM", "false")
    monkeypatch.setenv("SARVAM_API_KEY", "dummy-api-key")
    monkeypatch.setenv("ADMIN_PASSWORD", "test-password")
    monkeypatch.setenv("SESSION_SECRET", "temporary")
    monkeypatch.setenv("STUDIO_LIVE_TTS", "false")
    monkeypatch.setenv("STUDIO_LIVE_STT", "false")
    admin.attempts.clear()
    with TestClient(app) as c:
        yield c


@pytest.fixture
def owner(client):
    client.headers["X-CSRF-Token"] = client.get(API + "session").json()["csrf"]
    client.headers["X-CSRF-Token"] = client.post(
        API + "login", json={"password": "test-password"}
    ).json()["csrf"]
    return client
