import base64
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sarvamai.core.api_error import ApiError

from app import lab
from app.main import app, current

web = TestClient(app)


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    monkeypatch.setattr(lab, "DATA", tmp_path / "experiments")
    monkeypatch.setattr(lab, "ROOT", tmp_path)
    monkeypatch.setenv("SARVAM_API_KEY", "fake-secret")
    monkeypatch.setenv("MOCK_SARVAM", "false")
    (tmp_path / "sentence.txt").write_text("இது ஒரு சோதனை.")
    monkeypatch.setattr(lab, "MODEL", "private-test-id")
    sdk = Mock()
    monkeypatch.setattr(lab, "SarvamAI", sdk)
    return sdk


def response():
    return SimpleNamespace(
        audios=[base64.b64encode(lab.placeholder(1))],
        request_id="abc",
        warnings=["notice"],
    )


def test_limits():
    assert len(lab.prompt("அ" * 493, "happy")[1]) == 500
    assert lab.prompt("அ", "neutral")[1] == "அ"
    for invalid in ["அ" * 494, "", "<sad>அ", "english"]:
        with pytest.raises(ValueError):
            lab.prompt(invalid, "happy")


def test_offline_and_blind(isolated):
    assert web.get("/health").is_success
    assert web.get("/api/experiment").status_code == 404
    lab.generate(True)
    isolated.assert_not_called()
    data = web.get("/api/experiment").json()
    assert set(data) == {"mock", "clips"} and data["mock"]
    assert len(data["clips"]) == 3
    audio = set()
    for clip in data["clips"]:
        assert set(clip) == {"id", "duration"}
        raw = web.get("/api/audio/" + clip["id"]).content
        assert lab.inspect_audio(raw) == clip["duration"]
        audio.add(raw)
    assert len(audio) == 3
    assert web.get("/api/audio/" + uuid4().hex).status_code == 404
    assert web.get("/.env").status_code == 404
    assert web.get("/api/experiment/reveal").json()["intended_emotion"] == "happy"


def test_live_checkpoint(isolated):
    call = isolated.return_value.text_to_speech.convert
    call.return_value = response()
    lab.generate(False)
    assert call.call_count == 1
    assert call.call_args.kwargs["text"] == "<happy>இது ஒரு சோதனை."
    assert call.call_args.kwargs["speaker"] == lab.LANGUAGES["ta-IN"]["voice"]
    assert call.call_args.kwargs["request_options"]["max_retries"] == 0
    with pytest.raises(ValueError):
        lab.generate(False, True, "sad")
    lab.generate(True)
    lab.generate(False, True)
    lab.generate(False, True)
    assert call.call_count == 3
    assert all(c == call.call_args for c in call.call_args_list)
    rows = current()[1]["takes"]
    assert rows[-1]["duplicate"] and rows[0]["warnings"] == ["notice"]


def test_disabled(monkeypatch, isolated):
    for key, mock in [("", "false"), ("fake", "true")]:
        monkeypatch.setenv("SARVAM_API_KEY", key)
        monkeypatch.setenv("MOCK_SARVAM", mock)
        with pytest.raises(ValueError):
            lab.generate(False)
    isolated.assert_not_called()


@pytest.mark.parametrize("code", [422, 429, 503, 504])
def test_first_never_retries(code, isolated):
    call = isolated.return_value.text_to_speech.convert
    call.side_effect = ApiError(status_code=code, body="fake-secret")
    with pytest.raises(ValueError):
        lab.generate(False)
    assert call.call_count == 1
    error = current()[1]["takes"][0]["error"]
    assert str(code) in error and "fake-secret" not in error


def test_retry_and_recover(monkeypatch, isolated):
    sleep = Mock()
    monkeypatch.setattr(lab.time, "sleep", sleep)
    call = isolated.return_value.text_to_speech.convert
    good = response()
    bad = response()
    bad.audios = ["AAAA"]
    call.side_effect = [
        good,
        ApiError(status_code=429, headers={"retry-after": "4"}),
        good,
        bad,
        good,
    ]
    lab.generate(False)
    with pytest.raises(ValueError):
        lab.generate(False, True)
    sleep.assert_called_once_with(4)
    assert len(web.get("/api/experiment").json()["clips"]) == 2
    lab.generate(False, True)
    assert len(web.get("/api/experiment").json()["clips"]) == 3


def test_study_and_scene_controls_are_distinct():
    line = "The lift is here. The doors just opened."
    assert lab.prompt(line, "sad", "en-IN", per_sentence=True)[1] == (
        "<sad>The lift is here. <sad>The doors just opened."
    )
    assert lab.prompt(line, "neutral", "en-IN", per_sentence=True)[1] == line
    assert lab.prompt(line, "sad", "en-IN")[1] == "<sad>" + line
    assert (
        lab.prompt("चाबी मिली। अब चलें?", "fear", "hi-IN", per_sentence=True)[1]
        == "<fear>चाबी मिली। <fear>अब चलें?"
    )
    for style in ("confused", "lust", "whisper", "shout"):
        with pytest.raises(ValueError):
            lab.prompt(line, style, "en-IN")
        for sound in lab.SOUNDS:
            text = f"Stay here {sound}</{style}> I will return."
            assert (
                lab.prompt(text, style, "en-IN", scene=True, per_sentence=True)[1]
                == f"<{style}>" + text
            )
    for bad in (
        "[SIGH]",
        "[YAWN] Wait",
        "[/LAUGH] Wait",
        "Please [CR[LAUGH]Y] wait",
        "Please </sa[SIGH]d> wait",
        "Wait </fear> now",
        "<speak>Wait</speak>",
        "<sad>Wait",
        "[cry] Wait",
        "Wait</sad>",
        "तैयार",
    ):
        with pytest.raises(ValueError):
            lab.prompt(bad, "sad", "en-IN", scene=True)
    with pytest.raises(ValueError):
        lab.prompt("One. Two! Three.", "sad", "en-IN", per_sentence=True)
    with pytest.raises(ValueError):
        lab.prompt("One. " + "x" * 484, "happy", "en-IN", per_sentence=True)
    with pytest.raises(ValueError):
        lab.prompt("Wait [SIGH]", "sad", "en-IN")
