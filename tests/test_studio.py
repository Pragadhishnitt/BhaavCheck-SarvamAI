import base64
import json
import re
import subprocess
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from app import admin, lab, store, studio
from app.main import app

API = "/api/admin/"
DATA = dict(
    sentence="இது ஒரு சோதனை.",
    voice=studio.voices("ta-IN")[0],
    emotions=list(lab.EMOTIONS),
)


@pytest.fixture
def client(monkeypatch, tmp_path):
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


def test_authentication(client):
    assert client.get(API + "library").status_code == 401
    assert client.get(API + "clips/123/audio").status_code == 401
    assert (
        client.post(API + "login", json={"password": "test-password"}).status_code
        == 403
    )
    client.headers["X-CSRF-Token"] = client.get(API + "session").json()["csrf"]
    for i in range(6):
        assert client.post(API + "login", json={"password": "wrong"}).status_code == (
            429 if i == 5 else 401
        )


def test_logout(owner):
    assert owner.post(API + "logout").is_success
    assert owner.get(API + "library").status_code == 401


@pytest.fixture
def batch(owner, monkeypatch):
    monkeypatch.setenv("STUDIO_LIVE_TTS", "true")
    monkeypatch.setenv("STUDIO_LIVE_STT", "true")
    sdk = Mock()
    monkeypatch.setattr(lab, "SarvamAI", sdk)
    sdk.return_value.text_to_speech.convert.return_value = SimpleNamespace(
        warnings=[], request_id="fixture", audios=[base64.b64encode(lab.placeholder(1))]
    )
    sdk.return_value.speech_to_text.transcribe.side_effect = [
        SimpleNamespace(transcript=t)
        for t in [DATA["sentence"], "இது ஒரு", "இது ஒரு சோதனை ஆ"] * 5
    ]
    assert owner.post(API + "experiments", json=DATA).status_code == 422
    response = owner.post(
        API + "experiments", json=dict(DATA, live=True, confirm_calls=15)
    )
    assert len(response.json()["clips"]) == 15
    sdk.assert_not_called()
    return sdk


def test_batch(owner, batch):
    clips = owner.get(API + "library").json()["clips"]
    assert len(clips) == 15
    for c in clips:
        assert studio.one(c["id"])["tagged_text"].startswith("<") == (
            c["intended_emotion"] != "neutral"
        )
        route = API + "clips/" + c["id"]
        assert owner.post(route + "/generate?paid=true").json()["error"] is None
        assert owner.post(route + "/generate?paid=true").status_code == 409
        assert owner.get(route + "/audio").content.startswith(b"RIFF")
        assert owner.post(route + "/transcribe?paid=true").json()["error"] is None
    assert batch.return_value.text_to_speech.convert.call_count == 15
    clips = owner.get(API + "library").json()["clips"]
    assert sum(bool(c["missing"]) for c in clips) == 5
    assert sum(bool(c["extra"]) for c in clips) == 5
    review = dict(flags=["Unexpected sound"], notes="test-model-alias", reviewed=True)
    assert owner.put(route + "/review", json=review).is_success
    assert owner.put(route + "/active?active=false").is_success
    content = owner.get(API + "library")
    assert lab.MODEL not in content.text
    last = content.json()["clips"][-1]
    assert not last["active"] and last["reviewed"] and last["flags"] == review["flags"]
    assert (
        owner.put(route + "/review", json=dict(review, flags=["other"])).status_code
        == 422
    )
    owner.headers.pop("X-CSRF-Token")
    assert owner.post(API + "experiments", json=DATA).status_code == 403


def test_retry(owner, monkeypatch, batch):
    c = studio.library()[0]
    route = API + "clips/" + c["id"] + "/generate?paid=true"
    with monkeypatch.context() as m:
        m.setattr(store, "put", Mock(side_effect=OSError("test-model-alias")))
        assert owner.post(route).json()["error"]
    assert not owner.post(route).json()["error"]
    assert len(json.loads(studio.one(c["id"])["history"])) == 2


def test_live_guard(owner, monkeypatch):
    payload = dict(DATA, live=True, confirm_calls=15)
    assert owner.post(API + "experiments", json=payload).status_code == 403
    monkeypatch.setenv("STUDIO_LIVE_TTS", "true")
    assert (
        owner.post(API + "experiments", json=dict(payload, confirm_calls=1)).status_code
        == 403
    )
    assert owner.post(API + "experiments", json=payload).is_success
    c = studio.library()[0]
    assert owner.post(API + "clips/" + c["id"] + "/generate").status_code == 403
    lab.SarvamAI.assert_not_called()


def test_import_private(owner, monkeypatch):
    lab.generate(True)
    (lab.DATA / "mock").rename(lab.DATA / "live")
    folder = lab.DATA / "live" / json.loads((lab.DATA / "live/latest.json").read_text())
    manifest = folder / "manifest.json"
    record = json.loads(manifest.read_text())
    record["is_mock"] = False
    manifest.write_text(json.dumps(record))
    for _ in range(2):
        assert owner.post(API + "import").is_success
    assert len(studio.library()) == 3
    c = studio.library()[0]
    path = API + "clips/" + c["id"] + "/transcribe?paid=true"
    assert owner.post(path).status_code == 403
    lab.SarvamAI.assert_not_called()
    monkeypatch.setenv("STUDIO_LIVE_STT", "true")
    sdk = Mock()
    monkeypatch.setattr(lab, "SarvamAI", sdk)
    monkeypatch.setenv("SARVAM_API_KEY", "fake")
    call = sdk.return_value.speech_to_text.transcribe
    call.side_effect = [Exception(), SimpleNamespace(transcript=DATA["sentence"])]
    assert owner.post(path).json()["error"]
    assert studio.library()[0]["status"] == "ready"
    assert not owner.post(path).json()["error"]
    assert call.call_args.kwargs["mode"] == "verbatim"
    monkeypatch.setattr(store, "REMOTE", True)
    assert owner.post(API + "import").status_code == 403


def test_diff():
    assert studio.compare("<happy>கொடி,  மரம்!", "கொடி மரம்") == {
        "missing": [],
        "extra": [],
    }
    assert studio.compare("அ ஆ இ", "அ இ ஓ") == {"missing": ["ஆ"], "extra": ["ஓ"]}


def test_storage(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co/rest/v1/")
    monkeypatch.setenv("SUPABASE_SERVICE_KEY", "fake")
    monkeypatch.setattr(store, "REMOTE", True)
    cid = "1" * 32
    signed = f"/object/sign/{store.BUCKET}/{cid}.wav?token=fake"
    import httpx

    request = httpx.Request("GET", "https://example.org")

    def response(payload):
        return httpx.Response(200, json=payload, request=request)

    mock = Mock(
        side_effect=[
            response({"public": True}),
            response({"public": False}),
            response({}),
            response({"signedURL": signed}),
        ]
    )
    monkeypatch.setattr(httpx, "request", mock)
    monkeypatch.setattr(
        httpx,
        "get",
        Mock(return_value=httpx.Response(200, content=b"audio", request=request)),
    )
    with pytest.raises(ValueError):
        store.put(cid, b"audio")
    store.put(cid, b"audio")
    assert store.get(cid) == b"audio"
    assert mock.call_args.kwargs["json"]["expiresIn"] == 60
    assert all("/rest/v1" not in c.args[1] for c in mock.call_args_list)


def test_confidentiality():
    files = subprocess.check_output(
        ["git", "ls-files"], cwd=lab.ROOT, text=True
    ).splitlines()
    if lab.MODEL:
        parts = re.split(r"[:_-]", lab.MODEL)
        pattern = r"[ :_-]+".join(map(re.escape, parts))
        assert not any(
            re.search(pattern, (lab.ROOT / f).read_text(), re.I) for f in files
        )
    assert not any(
        f.startswith(("experiments/", ".env/")) or f == ".env" for f in files
    )


def test_local_owner_controls(owner, monkeypatch):
    lab.generate(True)
    root = lab.DATA / "live"
    (lab.DATA / "mock").rename(root)
    folder = root / json.loads((root / "latest.json").read_text())
    manifest = folder / "manifest.json"
    batch = json.loads(manifest.read_text())
    batch["is_mock"] = False
    manifest.write_text(json.dumps(batch))
    monkeypatch.setattr(store, "REMOTE", True)
    monkeypatch.setattr(
        store, "connection", Mock(side_effect=AssertionError("local only"))
    )
    item = owner.get(API + "local").json()[0]
    route = API + "clips/" + item["id"]
    assert owner.get(route + "/audio").content.startswith(b"RIFF")
    review = dict(flags=["Unexpected sound"], notes="check", reviewed=True)
    assert owner.put(route + "/review", json=review).is_success
    assert owner.put(route + "/active?active=false").is_success
    saved = owner.get(API + "local").json()[0]
    assert saved["notes"] == "check" and not saved["active"] and saved["reviewed"]
    assert owner.get(API + "clips/local-123/audio").status_code == 404
    lab.SarvamAI.assert_not_called()


def test_stitched_storage(monkeypatch):
    monkeypatch.setattr(store, "REMOTE", False)
    raw = lab.placeholder(1)
    upload = Mock()
    monkeypatch.setattr(store, "put", upload)
    with pytest.raises(RuntimeError):
        store.save_stitched(raw)
    upload.assert_not_called()
    monkeypatch.setattr(store, "REMOTE", True)
    identifier = store.save_stitched(raw)
    upload.assert_called_once_with(identifier, raw)
    assert len(identifier) == 32
