import base64
import json
import re
import subprocess
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from app import lab, store, studio

API = "/api/admin/"
DATA = dict(
    sentence="இது ஒரு சோதனை.",
    voice=studio.voices("ta-IN")[0],
    emotions=list(lab.EMOTIONS),
)


def test_local_upgrade_repairs_missing_voting_schema(client):
    # The release tables can exist even if a previous voting migration is missing.
    with store.connection() as db:
        db.executescript("drop table votes; drop table listeners;")
    with store.connection() as db:
        assert db.execute("select count(*) from listeners").fetchone()[0] == 0
        assert db.execute("select count(*) from votes").fetchone()[0] == 0
        assert db.execute("pragma foreign_keys").fetchone()[0] == 1


def test_studio_reports_enabled_preparation_tools(owner, monkeypatch):
    for tool in ("CHAT", "MAYURA", "PRISM"):
        monkeypatch.setenv(f"STUDIO_LIVE_{tool}", "false")
    assert owner.get(API + "library").json()["preparation_tools"] == []
    monkeypatch.setenv("STUDIO_LIVE_PRISM", "true")
    assert owner.get(API + "library").json()["preparation_tools"] == ["PRISM"]
    assert owner.get(API + "preparation").json()["enabled"] == ["PRISM"]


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
    client = Mock(request=mock)
    client.get.return_value = httpx.Response(200, content=b"audio", request=request)
    monkeypatch.setattr(store, "storage_client", lambda: client)
    with pytest.raises(ValueError):
        store.put(cid, b"audio")
    store.put(cid, b"audio")
    assert store.get(cid) == b"audio"
    client.get.assert_called_once_with(
        "https://example.supabase.co/storage/v1" + signed
    )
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


def test_private_report_and_quality(owner, batch):
    from app import research

    cid = studio.library()[0]["id"]
    studio.generate(cid, True)
    label = studio.one(cid)["intended_emotion"]
    for idx, (status, cohort, heard) in enumerate(
        [
            ("cleared", "public-study-x", label),
            ("cleared", "public-study-x", "unsure"),
            ("review", "public-study-x", label),
            ("cleared", "pilot-study-x", label),
            ("cleared", "public-scene-x", label),
        ]
    ):
        sid = str(idx)
        store.write(
            """insert into listeners(id,study_language,cohort,nickname,first_language,device,
         voice_professional,created_at,challenge_hash,passed_check,quality_status,step,choices,completed_at)
         values(?,'ta',?,'Never Export','தமிழ்','speaker',true,1,?,true,?,?,'[]',4)""",
            sid,
            cohort,
            sid,
            status,
            sid,
        )
        store.write("insert into votes values(?,?,?,false,true,3)", sid, cid, heard)
    assert owner.get(API + "preparation").json()["pilot_counts"] == [
        dict(language="ta", joined=1, passed=1, finished=1, failed=0, held=0, votes=1)
    ]
    result = owner.get(API + "results?audience=native").json()
    assert result["total"]["recognition"] == 50 and result["total"]["listeners"] == 2
    assert result["confusion"][0]["unsure"] == 1 and result["total"]["wrong_word"] == 2
    assert research.report(audience="other")["total"]["recognition"] is None
    for ext in ["md", "csv"]:
        output = owner.get(API + "results?download=" + ext)
        assert "fixture" in output.text and "Never Export" not in output.text
    assert owner.post(API + "quality/2?decision=cleared").is_success
    assert research.report()["total"]["votes"] == 3
    assert owner.post(API + "quality/2?decision=excluded").status_code == 409


def test_language_desk(owner, monkeypatch):
    monkeypatch.setenv("STUDIO_LIVE_MAYURA", "true")
    monkeypatch.setenv("STUDIO_LIVE_TTS", "true")
    monkeypatch.setenv("STUDIO_LIVE_PRISM", "true")
    sdk = Mock()
    monkeypatch.setattr(lab, "SarvamAI", sdk)
    client = sdk.return_value
    calls = client.text.translate
    calls.side_effect = lambda **kw: SimpleNamespace(
        translated_text="The key" if kw["target_language_code"] == "en-IN" else "चाबी",
        request_id="provider",
    )
    languages = owner.get(API + "library").json()["languages"]
    assert len(languages) == 11 and "en-IN" in languages
    for lang, word in zip(
        ["ta", "hi", "te", "ml", "kn", "mr", "bn", "od", "pa", "gu"],
        [
            "தமிழ்",
            "नमस्ते",
            "వాక్యం",
            "മലയാളം",
            "ಕನ್ನಡ",
            "मराठी",
            "বাংলা",
            "ଓଡ଼ିଆ",
            "ਪੰਜਾਬੀ",
            "ગુજરાતી",
        ],
        strict=True,
    ):
        assert lab.prompt(word, "happy", lang + "-IN")[0]
    original = "சாவி"
    for source, total in [("ta-IN", 19), ("en-IN", 20)]:
        tamil = source == "ta-IN"
        key = owner.post(
            API + "sources",
            json=dict(
                original=original if tamil else "The key",
                language=source,
                confirm_calls=int(tamil),
            ),
        ).json()["id"]
        route = API + "sources/" + key
        targets = dict(
            languages=[x for x in languages if x not in (source, "en-IN")],
            confirm_calls=total - int(tamil),
            revision=1,
        )
        if tamil:
            assert owner.post(route + "/translate", json=targets).status_code == 422
            assert owner.put(
                route, json=dict(confirmed=True, value="The key", revision=1)
            ).is_success
        assert owner.post(route + "/translate", json=targets).json() == {"failed": []}
        assert calls.call_count == total
        assert owner.post(route + "/translate", json=targets).status_code == 422
        assert calls.call_count == total
        calls.reset_mock()
    d = next(
        x
        for x in owner.get(API + "preparation").json()["drafts"]
        if x["group_id"] == key and x["language"] == "hi-IN"
    )
    assert owner.put(
        API + "drafts/" + d["id"], json=dict(value="चाबी है", revision=1)
    ).is_success
    assert owner.post(
        route + "/translate",
        json=dict(languages=["hi-IN"], revision=1, confirm_calls=1),
    ).is_success
    assert calls.call_count == 1
    monkeypatch.setitem(lab.LANGUAGES["hi-IN"], "voice", "test_voice")
    payload = dict(
        sentence="चाबी है",
        language="hi-IN",
        voice="test_voice",
        emotions=["sad"],
        confirm_calls=3,
        live=True,
        draft_id=d["id"],
    )
    assert owner.post(API + "experiments", json=payload).status_code == 422
    assert owner.put(
        API + "drafts/" + d["id"],
        json=dict(value="चाबी है", revision=2, confirmed=True),
    ).is_success
    store.write("update study_drafts set native_reviewed=true where id=?", d["id"])
    assert owner.post(API + "experiments", json=payload).is_success
    assert owner.put(
        route, json=dict(confirmed=True, value="Updated reference", revision=1)
    ).is_success
    assert owner.post(API + "experiments", json=payload).status_code == 422
    prism = client.decisions.with_raw_response.create
    prism.return_value = SimpleNamespace(
        headers={},
        data=SimpleNamespace(
            answers={
                "cue": SimpleNamespace(
                    choice="sad", probabilities={k: 0.2 for k in lab.EMOTIONS}
                )
            }
        ),
    )
    for _ in range(2):
        assert (
            owner.post(
                API + "cue",
                json=dict(language="ta-IN", sentence=original, confirm_calls=1),
            ).json()["prediction"]
            == "sad"
        )
    assert prism.call_count == 1
    assert prism.call_args.kwargs["state"] == original
    assert store.rows(
        "select request_id from product_requests where product='PRISM'"
    ) == [{"request_id": None}]


def test_scene_is_atomic_and_preserves_script_order(owner, monkeypatch):
    monkeypatch.setenv("STUDIO_LIVE_TTS", "true")
    line = dict(speaker="A", text=DATA["sentence"], emotion="sad", voice=DATA["voice"])
    second = dict(line, speaker="B", emotion="happy")
    plan = dict(
        script="\n".join([line["text"], second["text"]]),
        title="Two lines",
        language="ta-IN",
        takes=2,
        confirm_calls=4,
        lines=[line, second],
    )
    route = API + "scenes"
    invalid = [line, dict(second, voice="missing")]
    assert owner.post(route, json=plan | {"lines": invalid}).status_code == 422
    for table in ("scenes", "experiments", "experiment_details", "clips"):
        assert not store.rows(f"select * from {table}")

    clips = owner.post(route, json=plan).json()["clips"]
    assert [(c["speaker"], c["take_no"]) for c in clips] == [
        ("A", 1),
        ("A", 2),
        ("B", 1),
        ("B", 2),
    ]
    assert all(c["status"] == "queued" for c in clips)
    lab.SarvamAI.assert_not_called()


def test_scenes(owner, monkeypatch, batch):
    import io
    import wave

    from app import research, scenes

    lines = [
        dict(speaker="A", text=DATA["sentence"], emotion="sad", voice=DATA["voice"])
    ]
    script = DATA["sentence"]
    bad = SimpleNamespace(
        choices=[SimpleNamespace(message=SimpleNamespace(content="[]"))]
    )
    good = SimpleNamespace(
        choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps(lines)))]
    )
    monkeypatch.setenv("STUDIO_LIVE_CHAT", "true")
    batch.return_value.chat.completions.side_effect = [bad, good]
    assert (
        owner.post(API + "suggest", json=dict(script=script, confirm_calls=2)).json()
        == lines
    )
    r = owner.post(
        API + "scenes",
        json=dict(
            script=script,
            title="Short",
            language="ta-IN",
            takes=3,
            confirm_calls=3,
            lines=lines,
        ),
    ).json()
    for c in r["clips"]:
        studio.generate(c["id"], True)
    info = scenes.details(r["id"])
    assert info["lines"][0]["winner"] is None
    take = r["clips"][0]["id"]
    assert owner.post(API + "scenes/" + r["id"] + "/1/override?clip=" + take).is_success
    assert scenes.details(r["id"])["lines"][0]["winner"] == take
    assert research.report()["generation"]["total"] == 15
    a, b, c = info["lines"][0]["rows"]
    a.update(matches=4, votes=4)
    b.update(matches=4, votes=5)
    c.update(matches=7, votes=10)
    assert scenes.winner([a, b, c]) == b["id"]
    a["intended_emotion"] = "neutral"
    assert scenes.winner([a, b, c]) == a["id"]
    part = lab.placeholder(1)
    raw = scenes.stitch([part, part])
    with wave.open(io.BytesIO(raw)) as w:
        assert (
            abs(w.getnframes() / w.getframerate() - 2 * lab.inspect_audio(part) - 0.3)
            < 0.002
        )
    with pytest.raises(ValueError):
        different = io.BytesIO()
        with wave.open(different, "wb") as w:
            w.setparams((2, 2, 44100, 0, "NONE", ""))
            w.writeframes(bytes(400))
        scenes.stitch([part, different.getvalue()])


def test_private_routes(client):
    for path in ["results", "results?download=csv", "scenes", "preparation"]:
        assert client.get(API + path).status_code == 401
    for path in ["sources", "invitations", "release", "scenes", "suggest", "cue"]:
        assert client.post(API + path, json={}).status_code == 401


def test_private_generation_without_native_review_and_later_revision_request(
    owner, batch
):
    store.write("insert into study_sources values('s','a','en-IN','a',true,1,'now')")
    store.write(
        "insert into study_drafts values('d','s','ta-IN',?,'a',1,true,false)",
        DATA["sentence"],
    )
    plan = dict(
        DATA,
        draft_id="d",
        draft_revision=1,
        emotions=["sad"],
        takes=2,
        live=True,
        confirm_calls=2,
    )
    first, second = owner.post(API + "experiments", json=plan).json()["clips"]

    def url(clip):
        return API + "clips/" + clip["id"] + "/generate?paid=true"

    assert owner.post(url(first)).json()["request_id"] == "fixture"
    assert not studio.one(first["id"])["native_reviewed"]

    # Withdrawing approval, a stale back-translation and an explicit change request
    # must stop the next paid call even when the batch has already been created.
    store.write("update study_drafts set english_reviewed=false")
    assert owner.post(url(second)).status_code == 409
    store.write("update study_drafts set english_reviewed=true, back_translation=''")
    assert owner.post(url(second)).status_code == 409
    assert owner.post(API + "experiments", json=plan).status_code == 422
    store.write("update study_drafts set back_translation='a'")
    store.write("insert into review_invites values('i','ta-IN',0,false,'now')")
    store.write(
        "insert into review_items values('i','draft','d',1,'revise','Check wording',1)"
    )
    assert owner.post(url(second)).status_code == 409
    assert owner.post(API + "experiments", json=plan).status_code == 422
    assert owner.get(API + "preparation").json()["drafts"][0]["needs_changes"]
    assert studio.one(second["id"])["status"] == "queued"
    batch.return_value.text_to_speech.convert.assert_called_once()


def test_approval_stale_before_synthesis(owner, monkeypatch, batch):
    store.write("insert into study_sources values('s','a','en-IN','a',true,1,'now')")
    store.write(
        "insert into study_drafts values('d','s','ta-IN',?,'a',1,true,true)",
        DATA["sentence"],
    )
    item = owner.post(
        API + "experiments",
        json=dict(
            DATA, draft_id="d", emotions=["sad"], takes=1, live=True, confirm_calls=1
        ),
    ).json()["clips"][0]
    store.write("update study_drafts set revision=2,english_reviewed=false")
    assert (
        owner.post(
            API + "clips/" + item["id"] + "/generate?paid=true", json={}
        ).status_code
        == 409
    )
    batch.return_value.text_to_speech.convert.assert_not_called()


def test_pilot_invitation_is_owner_only_and_not_prefetched(owner, monkeypatch):
    route = API + "pilot/ta"
    key = "a" * 43
    monkeypatch.setenv("TA_PILOT_KEY", key)
    monkeypatch.delenv("VOTER_HOST", raising=False)
    monkeypatch.delenv("HI_PILOT_KEY", raising=False)
    manifest = dict(
        language="ta",
        clips=[f"{i:032x}" for i in range(15)],
        checks=[
            dict(
                question="How many?",
                kind="number",
                answer=str(i),
                recording=f"{i:032x}",
            )
            for i in range(20, 24)
        ],
        per_listener=15,
        human_reviewed=True,
    )
    assert owner.post(route).status_code == 404
    store.write(
        "insert into study_releases values(?,?,?)", "ta", json.dumps(manifest), "today"
    )
    overview = owner.get(API + "preparation")
    assert "ta" in overview.json()["pilots"] and key not in overview.text
    assert owner.post(route, headers={"X-CSRF-Token": "wrong"}).status_code == 403
    assert owner.post(API + "pilot/hi").status_code == 404
    assert owner.get(route).status_code == 405
    response = owner.post(route)
    assert (
        response.status_code == 200 and "no-store" in response.headers["cache-control"]
    )
    data = response.json()
    assert set(data) == {"size", "link", "matrix"} and data["size"] == 15
    assert (
        data["link"] == "https://bhaavcheck-voting.vercel.app/vote?lang=ta#pilot=" + key
    )
    matrix = data["matrix"]
    assert len(matrix) >= 29 and all(len(row) == len(matrix) for row in matrix)
    assert all(not any(row) for row in matrix[:4] + matrix[-4:])
    monkeypatch.setenv("TA_PILOT_KEY", "invalid")
    assert owner.post(route).status_code == 404
    assert owner.post(API + "logout").is_success
    assert owner.post(route).status_code == 401


def test_balanced_comparisons_and_cost(owner, monkeypatch):
    from app import voices

    monkeypatch.setenv("STUDIO_LIVE_TTS", "true")
    monkeypatch.setattr(
        voices, "CATALOGUE", {"en-IN": {"voices": ["a", "b", "c"], "suggestions": {}}}
    )
    route = API + "comparisons"
    payload = dict(
        sentence="The keys are here. Come inside.",
        language="en-IN",
        takes=3,
        live=True,
        per_sentence=True,
        pairs={e: ["a", "b"] for e in lab.EMOTIONS},
        confirm_calls=30,
    )
    for invalid in [
        dict(confirm_calls=15),
        dict(pairs={"happy": ["a", "a"]}, confirm_calls=6),
        dict(pairs={"fear": ["a", "x"]}, confirm_calls=6),
        dict(pairs={"shout": ["a", "b"]}, confirm_calls=6),
        dict(live=False),
        dict(scene_id="bad"),
    ]:
        assert owner.post(route, json=payload | invalid).status_code == 422
    assert not studio.library()
    clips = owner.post(route, json=payload).json()["clips"]
    assert len(clips) == 30 and len({c["comparison"] for c in clips}) == 1
    assert len({c["experiment_id"] for c in clips}) == 2
    for label in lab.EMOTIONS:
        for voice in ("a", "b"):
            takes = [
                c
                for c in clips
                if c["intended_emotion"] == label and c["voice"] == voice
            ]
            assert [x["take_no"] for x in takes] == [1, 2, 3]
            assert all(x["status"] == "queued" and x["per_sentence"] for x in takes)
    pairs = {"happy": ["a", "b"], "sad": ["c", "a"]}
    clips = owner.post(
        route, json=payload | dict(pairs=pairs, confirm_calls=12)
    ).json()["clips"]
    assert len(clips) == 12
    assert all(c["voice"] in pairs[c["intended_emotion"]] for c in clips)
    lab.SarvamAI.assert_not_called()


def test_atomic_comparison_queue(owner, monkeypatch):
    monkeypatch.setenv("STUDIO_LIVE_TTS", "true")
    # The first two voices fit because neutral has no tag. The third would overflow.
    monkeypatch.setitem(lab.LANGUAGES["en-IN"], "voice", "a,b,c,d")
    data = dict(
        sentence="a" * 499,
        language="en-IN",
        takes=1,
        live=True,
        pairs={"neutral": ["a", "b"], "happy": ["c", "d"]},
        confirm_calls=4,
    )
    assert owner.post(API + "comparisons", json=data).status_code == 422
    assert not studio.library()


def test_scene_controls_require_manual_selection(owner, monkeypatch):
    from app import scenes

    monkeypatch.setenv("STUDIO_LIVE_TTS", "true")
    monkeypatch.setitem(lab.LANGUAGES["en-IN"], "voice", "audition")
    line = "Just a moment [COUGH]</whisper> Come in."
    body = dict(
        language="en-IN",
        title="Quiet",
        script=line,
        takes=1,
        confirm_calls=1,
        lines=[dict(speaker="Host", text=line, voice="audition", emotion="whisper")],
    )
    clip = owner.post(API + "scenes", json=body).json()["clips"][0]
    assert studio.one(clip["id"])["tagged_text"] == "<whisper>" + line
    assert not studio.compare(line, "Just a moment Come in.")["missing"]
    row = clip | dict(status="ready", votes=10, matches=10)
    assert scenes.winner([row]) is None
    assert scenes.winner([row], clip["id"]) == clip["id"]
    assert not scenes.research.report()["takes"]
    lab.SarvamAI.assert_not_called()


@pytest.mark.parametrize("code", [400, 403, 422, 429, 503, 504])
def test_studio_failures_and_backoff(owner, batch, code):
    from sarvamai.core.api_error import ApiError

    clip = studio.library()[0]
    url = API + "clips/" + clip["id"] + "/generate?paid=true"
    call = batch.return_value.text_to_speech.convert
    call.side_effect = ApiError(
        status_code=code, headers={"Retry-After": "90"}, body="sensitive details"
    )
    result = owner.post(url).json()["error"]
    assert str(code) in result and "sensitive" not in result
    if code in (429, 503, 504):
        response = owner.post(url)
        assert response.status_code == 429 and int(response.headers["retry-after"]) > 0
    assert call.call_count == 1


@pytest.mark.parametrize("comparison", [False, True])
def test_pending_creation_follows_current_approved_revision(
    owner, monkeypatch, comparison
):
    from app import voices

    monkeypatch.setenv("STUDIO_LIVE_TTS", "true")
    monkeypatch.setattr(
        voices, "CATALOGUE", {"hi-IN": {"voices": ["a", "b"], "suggestions": {}}}
    )
    store.write(
        "insert into study_sources values('s','The key','en-IN','The key',true,1,'now')"
    )
    store.write(
        "insert into study_drafts values('d','s','hi-IN','चाबी','The key',1,false,false)"
    )

    def pending():
        return owner.get(API + "library").json()["pending_creation"]

    def approve(revision):
        result = owner.put(
            API + "drafts/d", json=dict(value="चाबी", revision=revision, confirmed=True)
        )
        assert result.is_success

    assert not pending()
    approve(1)
    approve(1)
    (draft,) = pending()
    assert draft["id"] == "d" and draft["revision"] == 1
    assert draft["reference_text"] == "The key"
    assert draft["pending_creation"] and not draft["native_reviewed"]
    assert owner.get(API + "preparation").json()["drafts"] == [draft]
    assert not studio.library()

    payload = dict(
        sentence="चाबी",
        language="hi-IN",
        draft_id="d",
        draft_revision=1,
        live=True,
        takes=1,
    )
    if comparison:
        route = API + "comparisons"
        payload.update(pairs={"sad": ["a", "b"]}, confirm_calls=2)
    else:
        route = API + "experiments"
        payload.update(voice="a", emotions=["sad"], confirm_calls=1)

    # Absence of a native review never creates a native approval.
    assert owner.post(route, json=payload | dict(sentence="चाबी है")).status_code == 422
    assert owner.post(route, json=payload | dict(draft_id=None)).status_code == 422
    assert owner.post(route, json=payload | dict(confirm_calls=99)).is_error
    assert len(pending()) == 1 and not studio.library()
    saved = owner.post(route, json=payload)
    assert saved.is_success
    assert len(saved.json()["clips"]) == payload["confirm_calls"]
    assert all(
        c["draft_id"] == "d" and c["draft_revision"] == 1 for c in studio.library()
    )
    assert not pending()
    assert all(
        c["english_reviewed"] and not c["native_reviewed"] for c in studio.library()
    )
    current = owner.get(API + "preparation").json()["drafts"][0]
    assert current["has_batch"] and not current["native_reviewed"]
    store.write("update study_drafts set native_reviewed=true")
    assert all(c["native_reviewed"] for c in studio.library())

    # A changed reference invalidates even identical wording. The earlier batch stays intact.
    assert owner.put(
        API + "sources/s", json=dict(value="Key", revision=1, confirmed=True)
    ).is_success
    assert not pending()
    approve(2)
    store.write("update study_drafts set native_reviewed=true")
    assert pending()[0]["revision"] == 2
    assert all(not c["native_reviewed"] for c in studio.library())
    assert owner.post(route, json=payload).status_code == 422
    assert len(pending()) == 1
    assert owner.put(API + "drafts/d", json=dict(value="चाबी है", revision=2)).is_success
    assert not pending()
    assert len(studio.library()) == payload["confirm_calls"]
    lab.SarvamAI.assert_not_called()


def test_prism_sdk_request_id_fallback(owner, monkeypatch):
    import httpx
    from sarvamai import SarvamAI

    monkeypatch.setenv("STUDIO_LIVE_PRISM", "true")
    requests = []

    def reply(request):
        requests.append(request)
        return httpx.Response(
            200,
            headers={"X-Request-ID": "prism-trace"},
            json={
                "model": "sarvam-prism",
                "answers": {
                    "cue": {
                        "type": "choice",
                        "choice": "neutral",
                        "confidence": 0.2,
                        "probabilities": {k: 0.2 for k in lab.EMOTIONS},
                    }
                },
                "usage": {"input_tokens": 10, "output_tokens": 0},
            },
        )

    with httpx.Client(transport=httpx.MockTransport(reply)) as http:
        monkeypatch.setattr(
            lab, "SarvamAI", lambda **kw: SarvamAI(httpx_client=http, **kw)
        )
        for _ in range(2):
            result = owner.post(
                API + "cue",
                json=dict(language="en-IN", sentence="The key.", confirm_calls=1),
            )
            assert result.json()["prediction"] == "neutral"
    assert len(requests) == 1
    assert store.rows(
        "select request_id from product_requests where product='PRISM'"
    ) == [{"request_id": "prism-trace"}]


def test_publication_controls_require_owner_and_current_version(owner, monkeypatch):
    from voter import ballot
    from voter.main import PUBLIC_CODES

    monkeypatch.delenv("VOTER_HOST", raising=False)
    route = API + "publication/ta"
    pause = {"paused": True, "version": 1}
    pool = ballot.Study(
        language="ta",
        clips=[f"{i:032x}" for i in range(12)],
        human_reviewed=True,
        checks=[
            dict(
                question="How many?",
                kind="number",
                answer=str(i),
                recording=f"{i:032x}",
            )
            for i in range(20, 24)
        ],
    )
    store.write(
        "insert into study_releases values(?,?,?)", "ta", pool.model_dump_json(), "now"
    )
    assert owner.put(route, json=pause).status_code == 404
    store.write(
        "insert into study_publications values('ta',?,false,1,'now')",
        ballot.round_digest(pool),
    )
    summary = owner.get(API + "publications")
    assert "answer" not in summary.text and "round_digest" not in summary.text
    info = summary.json()["releases"][0]
    assert (
        info["public_url"]
        == "https://bhaavcheck-voting.vercel.app/vote?lang=" + PUBLIC_CODES["ta"]
    )
    assert info["paused"] is False and info["version"] == 1
    assert (
        owner.put(route, json=pause, headers={"X-CSRF-Token": "bad"}).status_code == 403
    )
    assert owner.put(route, json={**pause, "paused": "false"}).status_code == 422
    assert owner.put(route, json=pause).json() == {"paused": True, "version": 2}
    assert owner.put(route, json=pause).status_code == 409
    resume = {"paused": False, "version": 2}
    assert owner.put(route, json=resume).status_code == 409  # not enough eligible clips
    with store.connection() as db:
        for i, cid in enumerate(pool.clips):
            db.execute(
                "insert into experiments values(?,?,?,?,?,?,?,?,?)",
                (cid, "now", "test", "ta-IN", "voice", "[]", 1, False, "studio"),
            )
            db.execute(
                """insert into clips(id,experiment_id,intended_emotion,take_no,tagged_text,
                char_count,model,sdk_version,status,active,duration,audio_path)
                values(?,?,?,1,'test',1,'test','0','ready',true,2,?)""",
                (cid, cid, "happy" if i % 2 else "sad", cid + ".wav"),
            )
            db.execute(
                "insert into clip_reviews values(?, '[]', '', true, 'now')", (cid,)
            )
    assert owner.put(route, json=resume).json() == {"paused": False, "version": 3}
    assert (
        store.rows("select manifest from study_releases")[0]["manifest"]
        == pool.model_dump_json()
    )
    assert owner.post(API + "logout").is_success
    assert owner.put(route, json=pause).status_code == 401


def test_private_audition_scope(owner, monkeypatch):
    monkeypatch.setenv("STUDIO_LIVE_TTS", "true")
    exp = studio.Experiment(
        **{**DATA, "voice": "other_voice", "emotions": ["neutral"]},
        live=True,
        takes=1,
        confirm_calls=1,
    )
    pairs = {(exp.language, exp.voice)}
    assert owner.post(API + "experiments", json=exp.model_dump()).status_code == 422
    with pytest.raises(studio.HTTPException):
        studio.create(exp, source="audition")
    eid = studio.create(exp, source="audition", audition_voices=pairs)
    (clip,) = studio.library(eid)
    assert clip["source"] == "audition"
    cid = clip["id"]
    assert owner.post(API + f"clips/{cid}/generate?paid=true").status_code == 403
    with pytest.raises(studio.HTTPException):
        studio.generate(cid, True, audition_voices={("other", exp.voice)})
    monkeypatch.setattr(lab, "SarvamAI", Mock())
    monkeypatch.setattr(
        lab,
        "convert",
        Mock(
            return_value=SimpleNamespace(
                warnings=[],
                request_id="test",
                audios=[base64.b64encode(lab.placeholder(1))],
            )
        ),
    )
    assert not studio.generate(cid, True, audition_voices=pairs)["error"]
    assert owner.get(API + f"clips/{cid}/audio").is_success
    with pytest.raises(studio.HTTPException):
        studio.generate(cid, True, audition_voices=pairs)
    assert lab.convert.call_count == 1
