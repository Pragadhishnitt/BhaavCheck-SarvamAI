import base64
import io
import json
import time
import wave
import zipfile
from types import SimpleNamespace as Obj

import pytest
from test_evidence import sample

from app import dictate, research
from app.research_agent import harness as h
from app.research_agent import routes

API = "/api/admin/"
P = API + "research-agent/"


def question(w, **kwargs):
    return h.Investigation(
        scope=w["scope"],
        snapshot=w["snapshot"],
        target="sad",
        heard="neutral",
        tool="get_emotion_breakdown",
        **kwargs,
    )


def test_agent_safety(monkeypatch):
    w = sample()
    q = question(w, mode="agent")
    a = h.analyze(w, q)
    assert not a["barriers"]
    messages, _ = h.messages_for(q, a, False)
    assert "private" not in json.dumps([messages, a["safe"]])

    def reply(refs):
        return Obj(
            content=json.dumps(
                dict(refs=refs, hypothesis="delivery", experiment="contrast")
            ),
            tool_calls=[],
        )

    def tool(name):
        return Obj(
            tool_calls=[Obj(id="tool1", function=Obj(name=name, arguments="{}"))]
        )

    for responses in (
        [reply(["invented"])],
        [tool("write_vote")],
        [reply(["E1.1"])],
        [tool("get_coverage"), tool("get_coverage")],
        [tool("get_coverage"), reply(["E3.1", "E1.1"])],
    ):
        happy = len(responses) == 2 and not responses[-1].tool_calls

        def invoke(*args, queue=responses):
            return Obj(choices=[Obj(message=queue.pop(0))])

        monkeypatch.setattr(h, "invoke", invoke)
        job = dict(events=[], cancel=False, calls=0)
        if happy:
            decision, issued = h.run_model(q, a, 4, job)
            assert all(x in routes.citations(w, q, a, issued) for x in decision.refs)
            assert job["calls"] == 2
        else:
            with pytest.raises(ValueError):
                h.run_model(q, a, 4, job)
    w["reviewed"] = False
    assert not h.analyze(w, q)["safe"]
    assert not h.analyze(sample([]), q)["safe"]


def test_findings_and_export(owner, monkeypatch, tmp_path):
    monkeypatch.setenv("BHAAVCHECK_RESEARCH_HOME", str(tmp_path / "archive"))
    w = sample()
    monkeypatch.setattr(research, "report", lambda *a, **kw: dict(workbench=w))
    data = question(w).model_dump()
    assert (
        owner.post(P + "preview", json=dict(data, snapshot="a" * 20)).status_code == 409
    )
    preview = owner.post(P + "preview", json=data).json()
    token = preview["token"]
    assert preview["budget"] == 0
    assert (
        owner.post(P + "runs", json=dict(token=token, confirm_calls=1)).status_code
        == 422
    )
    for _ in range(2):
        assert (
            owner.post(P + "runs", json=dict(token=token, confirm_calls=0)).json()["id"]
            == token
        )
    for _ in range(30):
        j = owner.get(P + "runs/" + token).json()
        if j["status"] == "done":
            break
        time.sleep(0.05)
    result = j["result"]
    assert (
        result["engine"] == "Offline"
        and result["sources"][result["ref"]]["source"]["heard"]["neutral"] == 6
    )
    assert (
        owner.post(P + "findings", json=dict(token=token, approved=False)).status_code
        == 409
    )
    saved = owner.post(
        P + "findings", json=dict(token=token, approved=True, notes="private-owner")
    ).json()
    url = P + "findings/" + saved["id"] + "/export?format="
    assert b"private-owner" in owner.get(url + "private").content
    clean = owner.get(url + "redacted").json()
    assert clean["count"] == 6 and clean["response"] == "neutral"
    assert owner.post(P + "import", json=clean).status_code == 200
    assert owner.post(P + "import", json=dict(clean, count=1)).status_code == 422
    assert owner.post(P + "import", json=dict(clean, notes="x")).status_code == 422
    with zipfile.ZipFile(io.BytesIO(owner.get(url + "cowork").content)) as z:
        assert "cowork/SKILL.md" in z.namelist()
        for path in z.namelist():
            assert b"private-" not in z.read(path)
    assert len(owner.get(P + "findings").json()) == 1


def test_workbench_roles(client):
    assert client.get(P + "findings").status_code == 401
    assert (
        client.post(API + "dictate", json={"wav": "", "confirmed": True}).status_code
        == 401
    )


def test_note_validation(owner, monkeypatch):
    def wav(n, value):
        buf = io.BytesIO()
        with wave.open(buf, "wb") as f:
            f.setparams((1, 2, 16000, n, "NONE", ""))
            f.writeframes(value * n)
        return base64.b64encode(buf.getvalue()).decode()

    call = owner.post
    for raw in ["abc", wav(16000, b"\0\0"), wav(480001, b"xx"), wav(400, b"xx")]:
        assert (
            call(API + "dictate", json=dict(wav=raw, confirmed=True)).status_code == 422
        )
    monkeypatch.setattr(
        dictate.preparation,
        "call",
        lambda *args: Obj(text="note", transcript="raw", degraded="reason"),
    )
    raw = wav(16000, b"xx")
    assert call(API + "dictate", json=dict(wav=raw, confirmed=False)).status_code == 422
    assert call(API + "dictate", json=dict(wav=raw, confirmed=True)).json() == dict(
        raw="raw", text="note", degraded=True
    )


def test_eleven_languages_and_protocols(owner):
    for lang in ("all", "self", *research.NATIVE):
        r = owner.get(API + "results?workbench=true&language=" + lang).json()
        assert len(r["workbench"]["index"]) == 11 and r["total"]["votes"] == 0
        assert (r["method"] == "self_reported") == (
            lang == "self" or lang in research.SELF_REPORT_LANGUAGES
        )


def test_wording_dictate(owner, monkeypatch):
    from unittest.mock import Mock

    from app import lab

    buf = io.BytesIO()
    with wave.open(buf, "wb") as f:
        f.setparams((1, 2, 16000, 16000, "NONE", ""))
        f.writeframes(b"xx" * 16000)
    audio = dict(wav=base64.b64encode(buf.getvalue()).decode(), confirmed=True)
    sdk = Mock()
    monkeypatch.setattr(lab, "SarvamAI", sdk)
    monkeypatch.setenv("STUDIO_LIVE_DICTATE", "false")

    def send(**fields):
        return owner.post(API + "dictate", json={**audio, **fields})

    assert send(language="auto").status_code == 422
    monkeypatch.setenv("STUDIO_LIVE_DICTATE", "true")
    for invalid in ("or-IN", "ml", "auto ", "", "zz-IN"):
        assert send(language=invalid).status_code == 422
    assert send(language="auto", confirmed=False).status_code == 422
    assert send(language="auto", mode="translit").status_code == 422
    sdk.assert_not_called()
    transcribe = sdk.return_value.dictate.transcribe
    response = Obj(
        text="മലയാളം", transcript="മലയാളം", degraded=None, language_code="ml-IN"
    )
    transcribe.return_value = response
    assert send(language="auto").json()["language"] == "ml-IN"
    assert transcribe.call_args.kwargs["language_code"] == "auto"
    assert transcribe.call_args.kwargs["mode"] == "transcribe"
    assert "native script" in transcribe.call_args.kwargs["style"]["rules"]
    response.language_code = None
    assert send(language="auto").json()["language"] is None
    for lang in lab.LANGUAGES:
        code = "or-IN" if lang == "od-IN" else lang
        response.language_code = code
        assert send(language="auto").json()["language"] == lang
        assert send(language=lang).json()["language"] == lang
        args = transcribe.call_args.kwargs
        assert args["language_code"] == code and args["mode"] == "transcribe"
        assert args["request_options"]["max_retries"] == 0
    assert send().status_code == 200
    assert transcribe.call_args.kwargs["mode"] == "codemix"
    assert "style" not in transcribe.call_args.kwargs
    assert transcribe.call_count == 25


def test_translate_sources_and_independent_confirmation(owner, monkeypatch):
    from app import lab, preparation

    calls = []

    def translate(text, source, target, key):
        calls.append((source, target))
        return "Reference"

    monkeypatch.setattr(preparation, "translate", translate)

    def save(code, text, count):
        return owner.post(
            API + "sources",
            json=dict(language=code, original=text, confirm_calls=count),
        )

    assert save("xx-IN", "test", 1).status_code == 422
    assert save("ml-IN", "Malayalam", 1).status_code == 422
    for code in lab.LANGUAGES:
        text = preparation.LANGUAGES[code[:2]][1]
        count = int(code != "en-IN")
        before = len(calls)
        assert save(code, text, 1 - count).status_code == 422
        assert len(calls) == before
        result = save(code, text, count)
        assert result.status_code == 200
        assert len(calls) == before + count
        if count:
            assert calls[-1] == (code, "en-IN")
        row = preparation.one(
            "select * from study_sources where id=?", result.json()["id"]
        )
        assert row["original"] == text
        assert bool(row["confirmed"]) == (code == "en-IN")
