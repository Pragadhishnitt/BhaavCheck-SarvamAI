"""All study rows, clocks and external services here are isolated fixtures."""

import hashlib
import json
import os
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import Mock

import httpx
import pytest
from fastapi.testclient import TestClient

from voter import ballot as b
from voter import main as v

HOST = "https://testserver"
ROUNDS = [f"{i:032x}" for i in range(12)]
CHECK = "f" * 32
CHECKS = [
    dict(
        recording=f"{i + 500:032x}",
        question=f"Question {i}",
        kind="time" if i == 0 else "number",
        answer="08:45" if i == 0 else str(i),
    )
    for i in range(4)
]


def check_answer(state, correct=True):
    item = next(item for item in CHECKS if item["question"] == state["question"])
    assert item["kind"] == state["kind"]
    return item["answer"] if correct else ("11:25" if item["kind"] == "time" else "99")


PROFILE = dict(
    nickname="Listener",
    first_language="Tamil",
    device="headphones",
    voice_professional=True,
    consent=True,
    token="once",
)


def browser():
    return TestClient(
        v.app, base_url=HOST, headers={"origin": HOST}, client=("127.0.0.1", 10001)
    )


@pytest.fixture
def study(monkeypatch, tmp_path, request):
    pool_ids = getattr(request, "param", ROUNDS)
    for key in (
        "VOTER_DATABASE_URL",
        "TURNSTILE_SITE_KEY",
        "TURNSTILE_SECRET",
        "SUPABASE_URL",
        "SUPABASE_SERVICE_KEY",
        "VOTER_SECRET",
    ):
        monkeypatch.setenv(key, "x" * 40)
    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.setenv("VOTER_HOST", "testserver")
    monkeypatch.setenv("VOTER_DB_ROTATED", "yes")
    monkeypatch.setenv("TA_RELEASE", "public")
    monkeypatch.setenv("TA_PHONE_VERIFIED", "yes")
    monkeypatch.setenv("TA_SHARING_APPROVED", "yes")
    monkeypatch.setenv(
        "TA_STUDY",
        json.dumps(
            dict(
                clips=ROUNDS,
                checks=CHECKS,
                human_reviewed=True,
            )
        ),
    )
    monkeypatch.setattr(
        b.httpx,
        "post",
        Mock(
            return_value=httpx.Response(
                200,
                request=httpx.Request("POST", HOST),
                json=dict(success=True, hostname="testserver", action="join"),
            )
        ),
    )
    monkeypatch.setattr(b, "recording", lambda _: (b"private pcm", 2.0))
    clock = [1000.0]
    monkeypatch.setattr(v, "time", lambda: clock[0])
    schemas = [p.read_text() for p in sorted(Path("migrations").glob("*.sql"))]
    if os.getenv("TEST_TEMP_PG") == "1":
        import pgserver

        server = pgserver.get_server(tmp_path / "pg")
        monkeypatch.setenv("VOTER_DATABASE_URL", server.get_uri())
        b.pool.cache_clear()
        with b.pool().connection() as db:
            for schema in schemas:
                db.execute(schema)
    else:
        path = tmp_path / "votes.db"
        with sqlite3.connect(path) as db:
            for schema in schemas:
                db.executescript(schema.split("ALTER TABLE")[0] + "COMMIT;")

        @contextmanager
        def temporary(*, pipeline=False):
            db = sqlite3.connect(path)
            db.row_factory = sqlite3.Row
            try:
                with db:
                    db.execute("begin immediate")
                    yield lambda sql, *args: db.execute(
                        sql.replace(" for update", ""), args
                    )
            finally:
                db.close()

        monkeypatch.setattr(b, "transaction", temporary)
    with b.transaction() as run:
        for i, cid in enumerate(pool_ids):
            run(
                "insert into experiments values(?,?,?,?,?,?,?,?,?)",
                cid,
                "now",
                "private sentence",
                "ta-IN",
                "private voice",
                "[]",
                1,
                False,
                "studio",
            )
            run(
                """insert into clips(id,experiment_id,intended_emotion,take_no,tagged_text,
                char_count,model,sdk_version,status,active,duration,audio_path)
                values(?,?,?,1,'secret wording',1,'private','0','ready',?,2,?)""",
                cid,
                cid,
                "happy" if i % 2 else "sad",
                True,
                cid + ".wav",
            )
            run(
                "insert into clip_reviews values(?,?,?,?,?)",
                cid,
                "[]",
                "secret note",
                True,
                "now",
            )
    yield clock
    if os.getenv("TEST_TEMP_PG") == "1":
        b.pool().close()
        b.pool.cache_clear()
        server.cleanup()


def start(client, token="once"):
    response = client.get("/api/state")
    assert response.json()["stage"] == "join"
    assert all(
        x in response.headers["set-cookie"]
        for x in ["Secure", "HttpOnly", "SameSite=strict"]
    )
    return client.post("/api/join", json=dict(PROFILE, token=token))


def passed(client, clock, correct=True, *, legacy=False):
    state = start(client).json()
    seen = set()
    for number in (1, 2):
        assert set(state) == {
            "stage",
            "step",
            "audio",
            "total",
            "kind",
            "question",
            "number",
            "checks",
        } | (set() if legacy else {"protocol"})
        assert state["number"] == number and state["checks"] == 2
        assert state["question"] not in seen
        seen.add(state["question"])
        assert client.get(state["audio"]).is_success
        clock[0] += 2
        state = client.post(
            "/api/check",
            json=dict(
                step=state["step"], response=check_answer(state, correct or number == 2)
            ),
        ).json()
    return state


def test_language_checks_resume_replay_and_failure(study, monkeypatch):
    client = browser()
    first = start(client).json()
    assert first["number"] == 1 and first["stage"] == "check"
    heard = []
    monkeypatch.setattr(b, "recording", lambda key: (heard.append(key) or b"audio", 2))
    body = dict(step=first["step"], response=check_answer(first))
    assert client.post("/api/check", json=body).status_code == 425
    assert client.get(first["audio"]).is_success
    assert client.get(first["audio"]).is_success
    assert heard[0] == heard[1]
    study[0] += 2
    with ThreadPoolExecutor(2) as workers:
        results = list(
            workers.map(lambda _: client.post("/api/check", json=body), range(2))
        )
    assert sorted(r.status_code for r in results) == [200, 409]
    second = next(r.json() for r in results if r.is_success)
    assert second["stage"] == "check" and second["number"] == 2
    assert second["question"] != first["question"]
    assert client.get(first["audio"]).status_code == 409
    resumed = client.get("/api/state").json()
    assert resumed["step"] == second["step"] and resumed["kind"] == second["kind"]
    assert (
        client.post(
            "/api/vote", json=dict(step=second["step"], emotion="sad")
        ).status_code
        == 409
    )
    assert client.get(resumed["audio"]).is_success
    assert heard[2] != heard[0]
    study[0] += 2
    assert client.post(
        "/api/check",
        json=dict(step=second["step"], response=check_answer(second, False)),
    ).json() == {"stage": "failed"}
    assert client.get(second["audio"]).status_code == 409
    with b.transaction() as run:
        assert not run("select count(*) as n from votes").fetchone()["n"]


def test_language_check_failure_burst_is_temporary(study, monkeypatch):
    clock = [900.0]
    monkeypatch.setattr(b, "time", lambda: clock[0])
    ongoing = browser()
    assert passed(ongoing, study)["stage"] == "vote"
    for n in range(6):
        client = browser()
        state = start(client, f"join-{n}").json()
        for number in (1, 2):
            assert state["stage"] == "check" and state["number"] == number
            assert client.get(state["audio"]).is_success
            study[0] += 2
            state = client.post(
                "/api/check",
                json=dict(
                    step=state["step"], response=check_answer(state, number == 2)
                ),
            ).json()
        assert state == {"stage": "failed"}
    assert start(browser(), "limited").status_code == 429
    assert ongoing.get("/api/state").json()["stage"] == "vote"
    clock[0] += 301
    assert start(browser(), "after").json()["stage"] == "check"


def test_routes_and_gates(study, monkeypatch):
    c = browser()
    for route in [
        "/admin",
        "/lab",
        "/api/experiment/reveal",
        "/static/studio.js",
        "/static/check-recorder.js",
        "/static/check-capture.js",
        "/openapi.json",
        "/.env",
    ]:
        assert c.get(route).status_code == 404
    assert c.get("/api/state?lang=hi").status_code == 403
    page = c.get("/vote?lang=ta")
    assert page.is_success
    assert "microphone=()" in page.headers["permissions-policy"]
    assert "check-recorder" not in page.text
    with b.transaction() as run:
        run("update experiments set is_mock=? where id=?", True, ROUNDS[0])
    assert c.get("/api/state").status_code == 403
    with b.transaction() as run:
        run("update experiments set is_mock=?", False)
    for key in [
        "TA_SHARING_APPROVED",
        "TA_PHONE_VERIFIED",
        "TA_STUDY",
        "TA_RELEASE",
        "VOTER_SECRET",
    ]:
        with monkeypatch.context() as m:
            m.delenv(key)
            assert c.get("/api/state").status_code == 403


def test_check_and_replay(study):
    c = browser()
    assert passed(c, study, False) == {"stage": "failed"}
    assert c.get("/api/state").json() == {"stage": "failed"}
    assert c.post("/api/vote", json=dict(step=CHECK, emotion="sad")).status_code == 409
    assert start(browser()).status_code == 409
    assert start(browser(), "another").is_success


def test_challenge(study):
    c = browser()
    for key, value in [("success", False), ("action", "other"), ("hostname", "other")]:
        result = dict(success=True, action="join", hostname="testserver")
        result[key] = value
        b.httpx.post.return_value = httpx.Response(
            200, request=httpx.Request("POST", HOST), json=result
        )
        assert c.get("/api/state").json()["stage"] == "join"
        assert c.post("/api/join", json=PROFILE).status_code == 403
    b.httpx.post.side_effect = httpx.TimeoutException("offline")
    assert c.post("/api/join", json=PROFILE).status_code == 503
    assert c.post("/api/join", json=PROFILE).status_code == 429


@pytest.mark.parametrize("attempts", [0, 3])
def test_session(study, attempts):
    c = browser()
    data = passed(c, study)
    assert browser().get(data["audio"]).status_code == 409
    for i in range(12):
        assert set(data) == {"stage", "number", "step", "audio", "total", "protocol"}
        assert data["number"] == i + 1
        assert c.get("/api/state").json()["step"] == data["step"]
        body = dict(step=data["step"], emotion="unsure", wrong_word=True)
        if not i:
            assert c.post("/api/vote?lang=te", json=body).status_code == 403
            assert (
                c.post("/api/vote", json=dict(body, clip_id=CHECK)).status_code == 422
            )
            assert c.post("/api/vote", json=dict(body, step=CHECK)).status_code == 409
            for _ in range(attempts):
                assert c.post("/api/vote", json=body).status_code == 425
        assert c.get(data["audio"]).is_success
        study[0] += 2
        assert c.get(data["audio"]).is_success
        with ThreadPoolExecutor(2) as workers:
            results = list(
                workers.map(
                    lambda payload: c.post("/api/vote", json=payload), [body, body]
                )
            )
        assert sorted(r.status_code for r in results) == [200, 409]
        assert c.get(data["audio"]).status_code == 409
        data = next(r.json() for r in results if r.is_success)
    assert data == c.get("/api/state").json() == {"stage": "done"}
    # Coming back from a second language should not suggest a completed round.
    assert "caught up" in c.get("/languages?after=" + v.PUBLIC_CODES["en"]).text
    assert v.PUBLIC_CODES["ta"] in c.get("/languages").text
    with b.transaction() as run:
        assert (
            run("select count(distinct clip_id) as n from votes").fetchone()["n"] == 12
        )
        assert run("select quality_status from listeners").fetchone()[
            "quality_status"
        ] == ("review" if attempts else "cleared")


def test_invitation_and_withdrawal(study, monkeypatch):
    monkeypatch.setenv("TA_RELEASE", "pilot")
    monkeypatch.setenv("TA_PILOT_KEY", "k" * 32)
    c = browser()
    assert c.get("/api/state").status_code == 403
    c.headers["x-pilot"] = "k" * 32
    step = passed(c, study)
    with b.transaction() as run:
        run(
            "update clips set active=? where id=(select current_clip from listeners)",
            False,
        )
    assert c.get(step["audio"]).status_code == 403
    assert c.get("/api/state").status_code == 403


def test_private_audio(monkeypatch):
    import io
    import wave
    from unittest.mock import MagicMock

    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co/rest/v1/")
    monkeypatch.setenv("SUPABASE_SERVICE_KEY", "test")
    raw = io.BytesIO()
    with wave.open(raw, "wb") as wav:
        wav.setparams((1, 2, 8000, 0, "NONE", ""))
        wav.writeframes(bytes(16000))
    client = MagicMock()
    monkeypatch.setattr(b.httpx, "Client", client)
    b.storage_client.cache_clear()
    session = client.return_value
    session.get.return_value.raise_for_status.return_value.json.return_value = {
        "public": False
    }
    session.get.return_value.raise_for_status.return_value.content = (
        raw.getvalue() + b"private metadata"
    )
    try:
        assert b.recording(CHECK) == (raw.getvalue(), 1)
        assert b.recording(CHECK) == (raw.getvalue(), 1)
        assert client.call_count == 1 and session.get.call_count == 4
        session.post.assert_not_called()
        assert session.get.call_args.args[0] == (
            "https://example.supabase.co/storage/v1/object/bhaavcheck-private/"
            + CHECK
            + ".wav"
        )
        assert session.get.call_args.kwargs == {
            "headers": {"apikey": "test"},
            "follow_redirects": False,
        }
        session.get.return_value.raise_for_status.return_value.json.return_value = {
            "public": True
        }
        with pytest.raises(ValueError):
            b.recording(CHECK)
        assert session.get.call_count == 5
        with pytest.raises(ValueError):
            b.recording("invalid")
        assert session.get.call_count == 5
    finally:
        b.storage_client.cache_clear()


def test_private_translation_requires_current_native_approval_to_vote(study):
    with b.transaction() as run:
        run(
            "insert into study_sources values('s','words','en-IN','words',true,1,'now')"
        )
        run(
            "insert into study_drafts values('d','s','ta-IN','private sentence','words',1,true,false)"
        )
        run(
            """insert into experiment_details(experiment_id,draft_id,revision,sentence_count,settings)
            values(?,'d',1,1,'{}')""",
            ROUNDS[0],
        )

        def eligible():
            rows = v.candidates(run, b.configuration()[0], "new", "public")
            return {row["id"] for row in rows}

        # This clip already has audio approval. Its translated wording is checked separately.
        assert eligible() == set(ROUNDS[1:])
        run("update study_drafts set native_reviewed=true")
        assert eligible() == set(ROUNDS)
        run("update study_drafts set revision=2")
        assert eligible() == set(ROUNDS[1:])


def test_balancing_and_expired_link(study, monkeypatch):
    from itsdangerous import TimestampSigner

    c = browser()
    passed(c, study)
    # A completed listener who heard all but one of the available recordings.
    with b.transaction() as run:
        run("""update listeners set completed_at=1200,quality_status='cleared',
            current_clip=null""")
        for cid in ROUNDS[:-1]:
            run(
                "insert into votes select id,?,'sad',?,?,1200 from listeners",
                cid,
                False,
                False,
            )
        rows = v.candidates(
            run,
            b.configuration()[0],
            "another",
            run("select cohort from listeners").fetchone()["cohort"],
        )
        assert rows[0]["id"] == ROUNDS[-1]
        run("update listeners set quality_status='review'")
        rows = v.candidates(
            run,
            b.configuration()[0],
            "another",
            run("select cohort from listeners").fetchone()["cohort"],
        )
        assert all(row["n"] == 0 for row in rows)
    other = browser()
    data = start(other, "other").json()
    now = TimestampSigner("test").get_timestamp()
    monkeypatch.setattr(TimestampSigner, "get_timestamp", lambda self: now + 121)
    assert other.get(data["audio"]).status_code == 409
    refreshed = other.get("/api/state").json()
    assert refreshed["step"] == data["step"]
    assert other.get(refreshed["audio"]).is_success


def test_invited_review(study):
    import time

    from fastapi import HTTPException

    from review.main import Action, review

    digest = "x" * 64
    with b.transaction() as run:
        run(
            "insert into review_invites values(?,'ta-IN',?,false,'today')",
            digest,
            time.time() + 3600,
        )
        run(
            "insert into review_items(invite,kind,target,revision) values(?,'clip',?,1)",
            digest,
            ROUNDS[0],
        )
        row = review(run, digest, Action(operation="list"))["items"][0]
        assert row["emotion"] == "sad" and "request_id" not in row
        with pytest.raises(HTTPException):
            review(run, digest, Action(operation="audio", target=ROUNDS[1]))
        assert review(
            run,
            digest,
            Action(
                operation="save",
                target=ROUNDS[0],
                decision="approved",
                note="heard clearly",
            ),
        )["saved"]
        assert run("select count(*) as n from votes").fetchone()["n"] == 0
        run("update review_invites set revoked=true")
        with pytest.raises(HTTPException):
            review(run, digest, Action(operation="list"))


def test_languages_stay_independent(study, monkeypatch):
    c = browser()
    for lang, (_, native) in b.LANGUAGES.items():
        assert native in c.get("/vote?lang=" + lang).text
        if lang != "ta":
            assert c.get("/api/state?lang=" + lang).status_code == 403
    for key in ("RELEASE", "STUDY", "PHONE_VERIFIED", "SHARING_APPROVED"):
        monkeypatch.setenv("TE_" + key, os.environ["TA_" + key])
    assert c.get("/api/state?lang=te").status_code == 403
    with b.transaction() as run:
        run("update experiments set language='te-IN'")
    assert c.get("/api/state?lang=te").status_code == 403
    with b.transaction() as run:
        run("insert into review_invites values('i','te-IN',0,false,'now')")
        run(
            "insert into review_items select 'i','clip',id,1,'approved','',12 from clips"
        )
    assert c.get("/api/state?lang=te").json()["stage"] == "join"
    assert c.get("/api/state?lang=ta").status_code == 403
    assert c.post("/api/join?lang=te", json=PROFILE).is_success
    assert (
        c.post(
            "/api/vote?lang=ta", json={"step": CHECK, "emotion": "angry"}
        ).status_code
        == 409
    )


def test_pilot_then_public_and_manifests(study, monkeypatch):
    c = browser()
    monkeypatch.setenv("TA_RELEASE", "pilot")
    monkeypatch.setenv("TA_PILOT_KEY", "p" * 32)
    c.headers["x-pilot"] = "p" * 32
    assert passed(c, study)["stage"] == "vote"
    with b.transaction() as run:
        run("insert into study_releases values('ta',?,'today')", os.environ["TA_STUDY"])
    monkeypatch.delenv("TA_STUDY")
    monkeypatch.setenv("TA_RELEASE", "public")
    assert start(c, "public").json()["stage"] == "check"
    with b.transaction() as run:
        assert (
            run("select count(distinct cohort) as n from listeners").fetchone()["n"]
            == 2
        )


def test_fewest_votes_then_mix(study):
    with b.transaction() as run:
        run("update experiments set sentence='other' where id=?", ROUNDS[2])
    client = browser()
    data = passed(client, study)
    assert client.get(data["audio"]).is_success
    study[0] += 3
    assert client.post(
        "/api/vote", json=dict(step=data["step"], emotion="unsure")
    ).is_success
    with b.transaction() as run:
        prev = run(
            """select v.listener_id,e.sentence,c.intended_emotion,c.experiment_id from votes v join clips c
          on v.clip_id=c.id join experiments e on e.id=c.experiment_id"""
        ).fetchone()
        same = dict(
            id="same",
            n=0,
            duration=2,
            sentence=prev["sentence"],
            intended_emotion=prev["intended_emotion"],
        )
        other = dict(same, id="other", sentence="new sentence")
        assert v.choose(run, prev["listener_id"], [same, other]) == "other"
        assert v.choose(run, prev["listener_id"], [same, dict(other, n=1)]) == "same"
        take = dict(same, experiment_id=prev["experiment_id"])
        different_voice = dict(take, id="voice", experiment_id="other-batch", n=3)
        assert (
            v.choose(
                run,
                prev["listener_id"],
                [take, different_voice],
                diverse=True,
                avoid_takes=True,
            )
            == "voice"
        )
        alternative = dict(same, id="different", intended_emotion="neutral")
        assert (
            v.choose(run, prev["listener_id"], [same, alternative], diverse=True)
            == "different"
        )
        assert (
            v.choose(
                run,
                prev["listener_id"],
                [same, alternative, dict(other, n=1)],
                diverse=True,
            )
            == "other"
        )


def test_scene_pool_separation(study, monkeypatch):
    manifest = json.loads(os.environ["TA_STUDY"])
    manifest.update(clips=ROUNDS[:2], scene=CHECK)
    monkeypatch.setenv("TA_STUDY", json.dumps(manifest))
    with b.transaction() as run:
        run(
            "insert into scenes(id,title,language,created_at) values(?,'title','ta-IN','today')",
            CHECK,
        )
        for i, cid in enumerate(ROUNDS[:2]):
            run(
                "insert into experiment_details(experiment_id,scene_id,line_order,sentence_count,settings) values(?,?,?,1,'{}')",
                cid,
                CHECK,
                i + 1,
            )
    c = browser()
    data = passed(c, study, legacy=True)
    assert data["total"] == 2 and "scene" not in data
    assert all(
        "scene" not in name and "public" not in name for name in c.cookies.keys()
    )
    for _ in range(2):
        assert c.get(data["audio"]).is_success
        study[0] += 3
        data = c.post(
            "/api/vote", json=dict(step=data["step"], emotion="neutral")
        ).json()
    assert data == {"stage": "done"}
    with b.transaction() as run:
        assert (
            run("select cohort from listeners")
            .fetchone()["cohort"]
            .startswith("public-scene-")
        )
    manifest.pop("scene")
    manifest.update(clips=ROUNDS)
    monkeypatch.setenv("TA_STUDY", json.dumps(manifest))
    assert browser().get("/api/state").status_code == 403


def test_round_size_and_check_bank_gates(study, monkeypatch):
    from pydantic import ValidationError

    from app.preparation import Manifest

    raw = json.loads(os.environ["TA_STUDY"])
    legacy = b.Study.model_validate(raw)
    assert legacy.size == 12
    assert legacy == b.Study(**raw, per_listener=12)
    for checks in (
        CHECKS[:1],
        CHECKS[:3],
        CHECKS[:3] + [CHECKS[0]],
        CHECKS[:3] + [dict(CHECKS[3], recording=ROUNDS[0])],
        CHECKS[:3] + [dict(CHECKS[3], answer="not a number")],
    ):
        monkeypatch.setenv("TA_STUDY", json.dumps(dict(raw, checks=checks)))
        assert browser().get("/api/state").status_code == 403
    for size in (10, 13, 16, "15", True):
        with pytest.raises(ValidationError):
            Manifest(
                language="ta",
                ids=ROUNDS,
                checks=CHECKS,
                human_reviewed=True,
                per_listener=size,
            )
    for size in (15, 13):
        monkeypatch.setenv("TA_STUDY", json.dumps(dict(raw, per_listener=size)))
        assert browser().get("/api/state").status_code == 403


@pytest.mark.parametrize(
    "study,per_listener",
    [(ROUNDS, 12), ([f"{i:032x}" for i in range(18)], 15)],
    indirect=["study"],
)
def test_review_to_release_to_findings(study, monkeypatch, request, per_listener):
    """Only temporary database rows and in-process audio fixtures."""
    import base64
    import contextlib
    import hashlib
    from unittest.mock import Mock

    from fastapi import HTTPException

    from app import lab, preparation, research, store
    from review.main import Action, review

    pool_ids = request.node.callspec.params["study"]

    # Adapt the studio connection interface to the disposable voter store.
    @contextlib.contextmanager
    def isolated():
        with b.transaction() as run:
            yield run

    monkeypatch.setattr(store, "connection", isolated)
    monkeypatch.setattr(store, "execute", lambda run, sql, *args: run(sql, *args))
    monkeypatch.setattr(store, "REMOTE", True)
    monkeypatch.delenv("ML_OWNER_ROUND", raising=False)
    upload = Mock()
    monkeypatch.setattr(store, "put", upload)
    monkeypatch.setenv("ML_RELEASE", "public")
    monkeypatch.setenv("ML_SHARING_APPROVED", "yes")
    monkeypatch.setenv("ML_PHONE_VERIFIED", "yes")
    with b.transaction() as run:
        run("update experiments set language='ml-IN'")
    manifest = preparation.Manifest(
        language="ml",
        checks=[
            dict(check, recording=base64.b64encode(lab.placeholder(i)).decode())
            for i, check in enumerate(CHECKS)
        ],
        ids=pool_ids,
        per_listener=per_listener,
        human_reviewed=True,
    )
    with pytest.raises(HTTPException):
        preparation.prepare(manifest)
    upload.assert_not_called()
    link = preparation.invite(
        preparation.Invite(language="ml-IN", kind="clip", ids=pool_ids)
    )["link"]
    digest = hashlib.sha256(link.split("#invite=")[1].encode()).hexdigest()
    for cid in pool_ids:
        with b.transaction() as run:
            review(
                run, digest, Action(operation="save", target=cid, decision="approved")
            )
    short = manifest.model_copy(update={"ids": pool_ids[: per_listener - 1]})
    with pytest.raises(HTTPException) as error:
        preparation.prepare(short)
    assert error.value.status_code == 422
    upload.assert_not_called()
    duplicate = manifest.model_copy(update={"checks": [manifest.checks[0]] * 4})
    with pytest.raises(HTTPException):
        preparation.prepare(duplicate)
    upload.assert_not_called()
    assert preparation.prepare(manifest) == {"count": len(pool_ids)}
    (saved,) = preparation.release_summaries()
    assert saved["pool_size"] == len(pool_ids)
    assert saved["round_size"] == saved["per_listener"] == per_listener
    assert set(saved) == {
        "language",
        "updated_at",
        "pool_size",
        "round_size",
        "per_listener",
        "check_count",
    }
    assert saved["check_count"] == upload.call_count == 4
    reuse = manifest.model_copy(update={"checks": None, "reuse_checks": True})
    assert preparation.prepare(reuse) == {"count": len(pool_ids)}
    assert upload.call_count == 4
    preparation.revoke(digest)
    with b.transaction() as run:
        with pytest.raises(HTTPException):
            review(run, digest, Action(operation="list"))
    c = browser()
    joined = c.get("/api/state?lang=ml").json()
    assert joined["stage"] == "join" and joined["total"] == per_listener
    state = c.post(
        "/api/join?lang=ml", json=dict(PROFILE, first_language="മലയാളം")
    ).json()
    for i in range(-1, per_listener + 1):
        assert state["total"] == per_listener
        if i > 0:
            assert state["number"] == i
        else:
            assert state["stage"] == "check" and state["number"] == i + 2
        if i == 7:
            resumed = c.get("/api/state?lang=ml").json()
            assert resumed["step"] == state["step"] and resumed["total"] == per_listener
        assert c.get(state["audio"] + "?lang=ml").is_success
        study[0] += 3
        fields = {"response": check_answer(state)} if i <= 0 else {"emotion": "unsure"}
        state = c.post(
            "/api/" + state["stage"] + "?lang=ml",
            json=dict(step=state["step"], **fields),
        ).json()
    assert state == {"stage": "done"}
    result = research.report("ml", "native")
    assert result["total"]["listeners"] == 1
    assert result["total"]["unsure"] == per_listener
    with b.transaction() as run:
        heard = [row["clip_id"] for row in run("select clip_id from votes").fetchall()]
    assert len(heard) == len(set(heard)) == per_listener
    assert set(heard).issubset(pool_ids)
    assert not research.report("ta")["total"]["votes"]


@pytest.mark.parametrize("zero", list("0௦०൦౦೦০૦੦୦"))
def test_decimal_scripts(zero):
    def native(text):
        return "".join(chr(ord(zero) + int(c)) if c.isdecimal() else c for c in text)

    assert b.normalize_answer(native("0042"), "number") == "42"
    assert b.normalize_answer(native("9:05"), "time") == "09:05"
    assert b.normalize_answer(native("9.05 PM"), "time") == "21:05"


def test_format_validation_and_private_responses(study):
    assert b.normalize_answer("12:00 am", "time") == "00:00"
    assert b.normalize_answer("12:15 p.m.", "time") == "12:15"
    assert b.normalize_answer(" 00 ", "number") == "0"
    for value, kind in [
        ("", "number"),
        ("3.5", "number"),
        ("-1", "number"),
        ("1e5", "number"),
        ("25:10", "time"),
        ("1:65", "time"),
        ("00:00 pm", "time"),
        ("9", "time"),
    ]:
        with pytest.raises(ValueError):
            b.normalize_answer(value, kind)
    c = browser()
    first = start(c).json()
    assert "choices" not in first and "answer" not in first
    assert c.get(first["audio"]).is_success
    study[0] += 3
    for params in (
        {"choice": 1},
        {"response": 1},
        {"response": "x"},
        {"response": "1", "kind": "number"},
    ):
        assert (
            c.post("/api/check", json={"step": first["step"], **params}).status_code
            == 422
        )
    assert c.get("/api/state").json()["step"] == first["step"]
    for state_number in (1, 2):
        state = c.get("/api/state").json()
        assert state["number"] == state_number
        assert c.get(state["audio"]).is_success
        study[0] += 3
        response = check_answer(state).translate(
            str.maketrans("0123456789", "௦௧௨௩௪௫௬௭௮௯")
        )
        result = c.post(
            "/api/check", json=dict(step=state["step"], response=response)
        ).json()
    assert result["stage"] == "vote"
    with b.transaction() as run:
        assignments = json.loads(
            run("select choices from listeners").fetchone()["choices"]
        )
        assert assignments[0].pop("protocol") == 2
        assert all(set(item) == {"pick", "step"} for item in assignments)


def test_old_or_mismatched_manifest_stays_closed(study, monkeypatch):
    c = browser()
    config = json.loads(os.environ["TA_STUDY"])
    monkeypatch.setenv("TA_STUDY", json.dumps(dict(config, language="hi")))
    assert c.get("/api/state").status_code == 403
    old = config["checks"][0]
    old.pop("kind")
    old.update(choices=["1", "2", "3", "4"], answer=1)
    monkeypatch.setenv("TA_STUDY", json.dumps(config))
    assert c.get("/api/state").status_code == 403
    assert 'lang="or"' in c.get("/vote?lang=od").text


def test_fleurs_requires_review_for_exact_audio_and_question():
    import base64
    import hashlib

    from fastapi import HTTPException

    from app import lab, preparation

    items = []
    for i in range(4):
        wav = lab.placeholder(i)
        digest = hashlib.sha256(wav).hexdigest()
        question = f"Number {i}?"
        items.append(
            dict(
                question=question,
                kind="number",
                answer=str(i),
                recording=base64.b64encode(wav).decode(),
                fleurs=dict(file=f"{i}.wav", locale="or_in", sha256=digest),
                review=dict(
                    sha256=digest, question=question, answer=str(i), clear=True
                ),
            )
        )
    m = preparation.Manifest(
        language="od", checks=items, ids=ROUNDS, human_reviewed=True
    )
    checks, uploads = preparation.prepare_checks(m)
    assert len(uploads) == 4
    assert all(c.fleurs and "review" not in c.model_dump() for c in checks)
    b.Study(language="od", clips=ROUNDS, checks=checks, human_reviewed=True)
    with pytest.raises(ValueError):
        b.Study(language="hi", clips=ROUNDS, checks=checks, human_reviewed=True)
    for field, value in [
        ("review", None),
        ("review.clear", False),
        ("review.answer", "7"),
        ("review.sha256", "a" * 64),
        ("question", "Changed question"),
        ("recording", items[2]["recording"]),
    ]:
        candidate = m.model_copy(deep=True)
        item = candidate.checks[0]
        if "." in field:
            setattr(item.review, field.split(".")[1], value)
        else:
            setattr(item, field, value)
        with pytest.raises(HTTPException, match="review"):
            preparation.prepare_checks(candidate)


def test_credit_exposes_no_source_identifiers(study, monkeypatch):
    config = json.loads(os.environ["TA_STUDY"])
    for i, item in enumerate(config["checks"]):
        item["fleurs"] = dict(file=f"{i}.wav", locale="ta_in", sha256="e" * 64)
    monkeypatch.setenv("TA_STUDY", json.dumps(config))
    c = browser()
    state = start(c).json()
    assert state["credit"] == "fleurs"
    assert "answer" not in state and "fleurs" not in state
    assert all(
        term not in json.dumps(state) for term in [".wav", "sha256", "ta_in", "review"]
    )
    assert "creativecommons.org/licenses/by/4.0/" in c.get("/vote?lang=ta").text


def test_temporary_language_link(study, monkeypatch, tmp_path):
    """Isolated owner -> gateway -> private service -> owner. No hosted writes."""
    import base64
    import hashlib

    from fastapi import HTTPException

    from app import lab, listening, preparation, store
    from review import main as review_service

    @contextmanager
    def isolated():
        with b.transaction() as run:
            yield run

    monkeypatch.setattr(store, "connection", isolated)
    monkeypatch.setattr(store, "execute", lambda run, sql, *a: run(sql, *a))
    monkeypatch.setattr(store, "REMOTE", True)
    objects = {}
    monkeypatch.setattr(store, "put", lambda key, raw: objects.update({key: raw}))
    monkeypatch.setenv("SESSION_SECRET", "test-owner" * 5)
    monkeypatch.setenv("REVIEW_URL", "https://internal.invalid")
    monkeypatch.delenv("REVIEW_ENABLED", raising=False)
    monkeypatch.setattr(review_service, "transaction", b.transaction)
    monkeypatch.setattr(review_service, "time", lambda: study[0])
    monkeypatch.setattr(b, "recording", lambda key: (objects[key], 1))
    checks = []
    for i in range(4):
        raw = lab.placeholder(i)
        checks.append(
            dict(
                kind="number",
                question=f"कितने? · Question {i}",
                answer=str(i + 12),
                recording=base64.b64encode(raw).decode(),
                fleurs=dict(
                    locale="hi_in",
                    file=f"{i}.wav",
                    sha256=hashlib.sha256(raw).hexdigest(),
                ),
            )
        )
    source = tmp_path / "sheet.json"
    source.write_text(
        json.dumps(
            dict(format="bhaavcheck-audio-draft-v2", language="hi", checks=checks)
        )
    )
    assert listening.stage(source) == listening.stage(source)
    assert len(objects) == 4
    private = TestClient(review_service.app)
    assert private.post("/listening", json={"operation": "state"}).status_code == 403

    def relay(url, json, headers, timeout):
        assert url == "https://internal.invalid/listening"
        return private.post("/listening", json=json, headers=headers)

    monkeypatch.setattr(httpx, "post", relay)
    c = browser()

    def fetch(action, **payload):
        return c.post(
            "/api/language-review",
            json={"operation": action, **payload},
            headers={"x-invitation": token},
        )

    def new():
        identifier = listening.create("hi")["id"]
        link = listening.copy_link(identifier)["link"]
        assert link.startswith("https://testserver/language-review#invite=")
        return identifier, link.split("#invite=")[1]

    identifier, token = new()
    assert token not in json.dumps(listening.dashboard())
    with pytest.raises(HTTPException):
        listening.create("hi")
    assert fetch("delivered", position=0).status_code == 403
    assert fetch("audio", position=3).status_code == 409
    assert fetch("answer", position=0, clear=True, answer="12").status_code == 425
    assert fetch("audio", position=0).content in objects.values()
    assert fetch("answer", position=0, clear=True, answer="12").status_code == 425
    study[0] += 10
    assert fetch("answer", position=0, clear=False, note=" ").status_code == 422
    assert fetch("answer", position=0, clear=True, answer="twelve").status_code == 422
    assert fetch("answer", position=0, clear=False, note="unclear").is_success
    assert fetch("state").json()["position"] == 1
    assert fetch("answer", position=0, clear=True, answer="12").status_code == 409
    assert listening.list_banks()[0]["history"][0]["items"][0]["note"] == "unclear"
    listening.revoke(identifier)
    assert fetch("state").status_code == 403
    identifier, token = new()
    with b.transaction() as run:
        run("update listening_links set created_at=1,expires=2 where id=?", identifier)
    assert fetch("state").status_code == 403
    identifier, token = new()
    manifest = preparation.Manifest(
        language="hi", ids=ROUNDS, human_reviewed=True, listening_id=identifier
    )
    with pytest.raises(HTTPException):
        preparation.prepare_checks(manifest)
    for i in range(4):
        state = fetch("state").json()
        assert state["language"] == "hi" and state["position"] == i
        assert state["question"] == f"Question {i}"
        assert set(state) == {
            "language",
            "name",
            "native",
            "question",
            "position",
            "total",
        }
        assert fetch("audio", position=i).is_success
        study[0] += 10
        result = fetch(
            "answer",
            position=i,
            answer=str(i + 12).translate(str.maketrans("0123456789", "०१२३४५६७८९")),
            clear=True,
        )
        assert result.is_success
    assert result.json() == {"done": True}
    assert (
        fetch("state").status_code == 410
        and fetch("audio", position=3).status_code == 410
    )
    assert fetch("answer", position=3, answer="15", clear=True).status_code == 410
    with pytest.raises(HTTPException):
        listening.copy_link(identifier)
    with pytest.raises(HTTPException):
        listening.approved_checks("ml", identifier)
    assert listening.list_banks()[0]["history"][0]["status"] == "verified"
    picked, uploads = preparation.prepare_checks(manifest)
    assert (
        len(picked) == 4 and not uploads and all(q.recording in objects for q in picked)
    )
    with b.transaction() as run:
        assert run("select count(*) as n from votes").fetchone()["n"] == 0


def test_english_check_question_preserves_original_bank(study, monkeypatch):
    config = json.loads(os.environ["TA_STUDY"])
    for item in config["checks"]:
        item["question"] = "எத்தனை? · " + item["question"]
    monkeypatch.setenv("TA_STUDY", json.dumps(config))
    state = start(browser()).json()
    assert state["question"] in {item["question"] for item in CHECKS}
    assert b.english_question("At home · how many?") == "At home · how many?"
    assert b.english_question("எத்தனை? · How many?") == "How many?"
    assert json.loads(os.environ["TA_STUDY"]) == config


def test_only_versioned_listener_assets_are_cacheable():
    client = browser()
    for route in ("/", "/vote?lang=ta", "/review", "/language-review"):
        page = client.get(route)
        assert "no-store" in page.headers["cache-control"]
        for path, digest in v.asset_versions().items():
            if path in page.text:
                url = f"{path}?v={digest}"
                assert url in page.text
                asset = client.get(url)
                assert hashlib.sha256(asset.content).hexdigest()[:16] == digest
                assert "immutable" in asset.headers["cache-control"]
                assert "set-cookie" not in asset.headers
                assert (
                    "no-store" in client.get(path + "?v=old").headers["cache-control"]
                )
    assert "no-store" in client.get("/listen/missing.js?v=old").headers["cache-control"]


def test_picker_reads_releases_once_and_requires_diverse_clips(study):
    with b.transaction(pipeline=True) as run:
        tracked = Mock(wraps=run)
        assert len(v.open_rounds(tracked, ["ta", "en"], {})) == 1
        statements = [call.args[0] for call in tracked.call_args_list]
        assert sum("from study_releases" in sql for sql in statements) == 1
        assert any("count(distinct c.intended_emotion)" in sql for sql in statements)
    with b.transaction() as run:
        run("update clips set intended_emotion='happy'")
    assert v.public_languages() == []


def test_shared_entry_only_lists_live_public_studies(study, monkeypatch):
    c = browser()
    assert set(v.PUBLIC_CODES) == set(b.LANGUAGES)
    assert len(set(v.PUBLIC_CODES.values())) == len(b.LANGUAGES)
    code = v.PUBLIC_CODES["ta"]
    alias = f"/vote?lang={code}"
    home = c.get("/")
    assert home.is_success and 'href="/languages"' in home.text
    assert "turnstile" not in home.text.lower()
    for asset in ("home.css", "home.js", "listener.svg"):
        assert c.get("/listen/" + asset).status_code == 200
    assert c.get("/listen/index.html").status_code == 422
    assert c.get("/listen/invitation.js").is_success
    assert c.get("/vote").url.path == "/languages"
    picker = c.get("/languages")
    assert picker.is_success and "no-store" in picker.headers["cache-control"]
    assert alias in picker.text and picker.text.count('class="language"') == 1
    assert (
        "தமிழ்" in picker.text and "Tamil" in picker.text and "12 clips" in picker.text
    )
    assert all(
        s not in picker.text
        for s in (
            "private sentence",
            "private voice",
            "secret wording",
            "Question 1",
            "happy",
            "pilot",
            "request_id",
        )
    )
    assert not c.cookies
    with b.transaction() as run:
        assert run("select count(*) n from listeners").fetchone()["n"] == 0
    assert c.get(alias).text == c.get("/vote?lang=ta").text
    assert c.get("/vote?lang=invalid").status_code == 404
    assert c.get("/api/state?lang=invalid").status_code == 403
    assert c.get("/api/state?lang=" + v.PUBLIC_CODES["kn"]).status_code == 403
    for name, new in [
        ("TA_RELEASE", "pilot"),
        ("TA_RELEASE", "closed"),
        ("TA_SHARING_APPROVED", "no"),
        ("TA_PHONE_VERIFIED", "no"),
        ("TA_STUDY", "malformed"),
    ]:
        with monkeypatch.context() as m:
            m.setenv(name, new)
            m.setenv("TA_PILOT_KEY", "p" * 32)
            assert alias not in c.get("/languages").text
            assert c.get("/api/state?lang=" + code).status_code == 403
    with b.transaction() as run:
        run("update clip_reviews set reviewed=?", False)
    assert alias not in c.get("/languages").text
    assert c.get("/api/state?lang=" + code).status_code == 403


def test_public_code_and_legacy_link_resume_one_session(study):
    c = browser()
    state = passed(c, study)
    query = "?lang=" + v.PUBLIC_CODES["ta"]
    assert c.get("/api/state" + query).json()["step"] == state["step"]
    assert c.get(state["audio"] + query).status_code == 200
    study[0] += 2
    vote = dict(step=state["step"], emotion="unsure")
    next_item = c.post("/api/vote" + query, json=vote).json()
    assert next_item["number"] == 2
    assert c.get("/api/state?lang=ta").json()["step"] == next_item["step"]
    assert c.post("/api/vote?lang=ta", json=vote).status_code == 409
    with b.transaction() as run:
        assert run("select count(*) n from votes").fetchone()["n"] == 1
        assert run("select count(*) n from listeners").fetchone()["n"] == 1


def test_language_label_is_independent_of_first_language(study):
    for lang, (name, native) in b.LANGUAGES.items():
        page = browser().get("/vote?lang=" + v.PUBLIC_CODES[lang])
        assert page.is_success and f'data-language="{lang}"' in page.text
        assert f"{name} listening test" in page.text and native in page.text
        assert "{{" not in page.text
        assert f"/languages?after={v.PUBLIC_CODES[lang]}" in page.text
        assert '<option value="Tamil">Tamil · தமிழ்</option>' in page.text


def test_unavailable_picker_stays_private(study, monkeypatch):
    monkeypatch.setattr(v.b, "configuration", Mock(side_effect=RuntimeError("secret")))
    r = browser().get("/languages")
    assert r.status_code == 503 and "Refresh" in r.text
    assert "secret" not in r.text and "/vote?lang=" not in r.text
    retry_url = "/languages?after=" + v.PUBLIC_CODES["ta"]
    retry = browser().get(retry_url)
    assert retry.status_code == 503 and f'href="{retry_url}"' in retry.text
    assert "caught up" not in retry.text


def test_switch_to_another_released_language(study, monkeypatch):
    c = browser()
    ta = v.PUBLIC_CODES["ta"]
    en = v.PUBLIC_CODES["en"]
    assert 'href="/languages?after=' + ta + '"' in c.get("/vote?lang=ta").text
    finished = c.get("/languages?after=" + ta).text
    assert "caught up" in finished and "Thanks for <em>listening!</em>" in finished
    assert "Choose a language you understand" not in finished and "{{" not in finished
    monkeypatch.setattr(
        v,
        "public_languages",
        lambda cookies=None: [
            (ta, "ta", "Tamil", "தமிழ்", 15, False),
            (en, "en", "English", "English", 12, False),
        ],
    )
    page = c.get("/languages?after=" + ta)
    assert "lang=" + en in page.text and "lang=" + ta not in page.text
    assert c.get("/api/state?lang=" + en).status_code == 403
    assert "/languages?after=" + en in c.get("/vote?lang=" + en).text
    assert "English · English" not in page.text
    assert not c.cookies


def test_english_fleurs_source_is_distinct():
    checks = [
        dict(check, fleurs=dict(file=f"{i}.wav", locale="en_us", sha256="a" * 64))
        for i, check in enumerate(CHECKS)
    ]
    b.Study(language="en", clips=ROUNDS, checks=checks, human_reviewed=True)
    with pytest.raises(ValueError):
        b.Study(language="hi", clips=ROUNDS, checks=checks, human_reviewed=True)


@pytest.mark.parametrize("study", [[f"{i:032x}" for i in range(16)]], indirect=True)
@pytest.mark.parametrize("lang", ["hi", "en", "te", "ml", "kn"])
def test_owner_release_and_private_phone_test(study, monkeypatch, request, lang):
    prefix = lang.upper()
    from hashlib import sha256

    ids = request.node.callspec.params["study"]
    pool = b.Study(
        clips=ids, checks=CHECKS, human_reviewed=True, language=lang, per_listener=15
    )
    with b.transaction() as run:
        run("update experiments set language=?", lang + "-IN")
        if lang in ("kn", "ml"):
            run("update experiments set source='audition'")
        run("""insert into experiment_details(experiment_id,sentence_count,settings)
            select id,1,'{}' from experiments""")
        run(
            "insert into study_releases values(?,?,'now')", lang, pool.model_dump_json()
        )
    monkeypatch.setenv(prefix + "_RELEASE", "public")
    monkeypatch.setenv(prefix + "_SHARING_APPROVED", "yes")
    monkeypatch.delenv(prefix + "_PHONE_VERIFIED", raising=False)
    monkeypatch.delenv(prefix + "_STUDY", raising=False)
    original = pool.model_dump_json()
    code = v.PUBLIC_CODES[lang]
    client = browser()
    state_url = "/api/state?lang=" + code
    monkeypatch.setenv(prefix + "_OWNER_ROUND", "0" * 64)
    assert client.get(state_url).status_code == 403
    monkeypatch.setenv(prefix + "_OWNER_ROUND", sha256(original.encode()).hexdigest())
    assert b.owner_round(pool)
    assert not b.owner_round(pool.model_copy(update={"language": "ta"}))
    assert not b.owner_round(pool.model_copy(update={"per_listener": 12}))
    assert not b.owner_round(pool.model_copy(update={"clips": ids[1:]}))
    assert not b.owner_round(pool.model_copy(update={"scene": CHECK}))
    assert code in client.get("/languages").text
    assert client.get(state_url).json()["total"] == 15
    monkeypatch.setenv(prefix + "_SHARING_APPROVED", "no")
    assert client.get(state_url).status_code == 403
    monkeypatch.setenv(prefix + "_SHARING_APPROVED", "yes")
    key = "x" * 36
    monkeypatch.setenv(prefix + "_PILOT_KEY", key)
    client.headers["x-pilot"] = "invalid"
    assert client.get(state_url).status_code == 403

    # Exercise both flows in the same browser with separate cookies and attribution.
    for mode, invitation in [("pilot", key), ("public", "")]:
        client.headers["x-pilot"] = invitation
        assert client.get(state_url).json()["stage"] == "join"
        state = client.post(
            "/api/join?lang=" + lang, json=dict(PROFILE, token=mode)
        ).json()
        for _ in range(2):
            assert client.get(state["audio"] + "?lang=" + lang).is_success
            study[0] += 3
            state = client.post(
                "/api/check?lang=" + lang,
                json={"step": state["step"], "response": check_answer(state)},
            ).json()
        for i in range(15):
            assert state["stage"] == "vote" and state["number"] == i + 1
            assert client.get(state["audio"] + "?lang=" + lang).is_success
            study[0] += 3
            state = client.post(
                "/api/vote?lang=" + lang,
                json={"step": state["step"], "emotion": "unsure"},
            ).json()
        assert state["stage"] == "done"
    with b.transaction() as run:
        for mode in ["pilot", "public"]:
            assert (
                run(
                    """select count(distinct clip_id) as n from votes v join listeners l
                on l.id=v.listener_id where l.cohort=?""",
                    v.round_key(mode, pool),
                ).fetchone()["n"]
                == 15
            )
        run("update clip_reviews set reviewed=false where clip_id=?", ids[0])
        run("insert into review_invites values('r',?,0,false,'now')", lang + "-IN")
        run(
            "insert into review_items values('r','clip',?,1,'revise','check',1)",
            ids[1],
        )
        assert len(v.candidates(run, pool, "", "")) == 14
    assert browser().get(state_url).status_code == 403


def test_managed_pause_blocks_public_activity_and_preserves_progress(
    study, monkeypatch
):
    pool = b.Study.model_validate_json(os.environ["TA_STUDY"])
    monkeypatch.setenv("MANAGED_LANGUAGES", "ta")
    monkeypatch.setenv("TA_PILOT_KEY", "k" * 32)
    code = v.PUBLIC_CODES["ta"]
    state_url = "/api/state?lang=" + code
    client = browser()
    with b.transaction() as run:
        run("insert into study_releases values('ta',?,'now')", pool.model_dump_json())
    # Environment fallback cannot accidentally bypass missing controls.
    assert client.get(state_url).status_code == 403
    with b.transaction() as run:
        run(
            "insert into study_publications values('ta',?,false,1,'now')",
            b.round_digest(pool),
        )
    state = passed(client, study)
    assert client.get(state["audio"]).is_success
    study[0] += 3
    answer = {"step": state["step"], "emotion": "unsure"}
    with b.transaction() as run:
        run("update study_publications set paused=true")
    assert code not in client.get("/languages").text
    assert (
        client.get(state_url).status_code == client.get("/api/state").status_code == 423
    )
    assert client.post("/api/vote", json=answer).status_code == 423
    assert client.get(state["audio"]).status_code == 423
    assert client.get(state_url, headers={"x-pilot": "bad"}).status_code == 403
    pilot = client.get(state_url, headers={"x-pilot": "k" * 32})
    assert pilot.json()["stage"] == "join"
    with b.transaction() as run:
        assert not run("select 1 from votes").fetchone()
        run("update study_publications set paused=false")
    assert code in client.get("/languages").text
    assert client.get(state_url).json()["step"] == state["step"]
    assert client.post("/api/vote", json=answer).json()["number"] == 2
    with b.transaction() as run:
        run("update study_publications set round_digest=?", "0" * 64)
    assert client.get(state_url).status_code == 403
    assert client.get(state_url, headers={"x-pilot": "k" * 32}).status_code == 403


@pytest.mark.parametrize("duration,wait", [(12, 1), (1.5, 0.75)])
def test_answer_during_playback(study, monkeypatch, duration, wait):
    client = browser()
    state = passed(client, study)
    assert state["protocol"] == 2
    monkeypatch.setattr(b, "recording", lambda _: (b"audio", duration))
    assert client.get(state["audio"]).is_success
    body = dict(step=state["step"], emotion="happy")
    study[0] += wait - 0.1
    assert client.post("/api/vote", json=body).status_code == 425
    study[0] += 0.11
    assert client.post("/api/vote", json=body).json()["number"] == 2
    assert client.post("/api/vote", json=body).status_code == 409


def test_old_listener_resumes_original_assignment_and_timing(study, monkeypatch):
    client = browser()
    first = passed(client, study)
    with b.transaction() as run:
        before = run("select choices,current_clip from listeners").fetchone()
        old = json.loads(before["choices"])
        old[0].pop("protocol")
        run("update listeners set choices=?", json.dumps(old))
    state = client.get("/api/state").json()
    assert "protocol" not in state and state["step"] == first["step"]
    assert client.get(state["audio"]).is_success
    study[0] += 1.1
    body = dict(step=state["step"], emotion="neutral")
    assert client.post("/api/vote", json=body).status_code == 425
    study[0] += 1
    spy = Mock(wraps=v.choose)
    monkeypatch.setattr(v, "choose", spy)
    assert client.post("/api/vote", json=body).json()["number"] == 2
    assert spy.call_args.kwargs["diverse"] is False
    with b.transaction() as run:
        assert (
            run("select clip_id from votes").fetchone()["clip_id"]
            == before["current_clip"]
        )


def test_check_still_requires_full_listen(study):
    client = browser()
    state = start(client).json()
    assert client.get(state["audio"]).is_success
    study[0] += 1.1
    body = dict(step=state["step"], response=check_answer(state))
    assert client.post("/api/check", json=body).status_code == 425


def test_inline_audio_is_committed_blind_and_resumable(study, monkeypatch):
    client = browser()
    client.headers["X-Playback"] = "inline"
    response = start(client)
    for n in range(2):
        assert response.content == b"private pcm"
        state = json.loads(response.headers["x-ballot-state"])
        assert state["stage"] == "check" and state["number"] == n + 1
        study[0] += 2
        response = client.post(
            "/api/check", json={"step": state["step"], "response": check_answer(state)}
        )
    for n in range(1, 13):
        assert response.status_code == 200
        assert response.headers["content-type"] == "audio/wav"
        assert response.headers["cache-control"] == "private, no-store"
        assert "assignment;dur=" in response.headers["server-timing"]
        assert "delivery;dur=" in response.headers["server-timing"]
        assert response.content == b"private pcm"
        state = json.loads(response.headers["x-ballot-state"])
        assert set(state) == {"audio", "number", "total", "protocol", "step", "stage"}
        assert state["number"] == n
        assert client.get("/api/state").json()["step"] == state["step"]
        study[0] += 2
        body = {"step": state["step"], "emotion": "unsure"}
        response = client.post("/api/vote", json=body)
        if n == 1:
            assert client.post("/api/vote", json=body).status_code == 409
            assert client.get(state["audio"]).status_code == 409
    assert response.json() == {"stage": "done"}
    with b.transaction() as run:
        assert run("select count(*) n from votes").fetchone()["n"] == 12


def test_inline_storage_failure_preserves_vote_and_ticket(study, monkeypatch):
    client = browser()
    state = passed(client, study)
    assert client.get(state["audio"]).is_success
    study[0] += 2
    body = {"step": state["step"], "emotion": "neutral"}
    with monkeypatch.context() as patch:
        patch.setattr(
            b, "recording", Mock(side_effect=httpx.TimeoutException("timeout"))
        )
        response = client.post("/api/vote", json=body, headers={"X-Playback": "inline"})
    new = response.json()
    assert new["number"] == 2 and new["step"] != state["step"]
    assert client.post("/api/vote", json=body).status_code == 409
    assert client.get(new["audio"]).is_success
    with b.transaction() as run:
        assert run("select count(*) n from votes").fetchone()["n"] == 1


def test_inline_withdrawal_during_fetch_rejected(study, monkeypatch):
    client = browser()
    state = passed(client, study)
    assert client.get(state["audio"]).is_success
    study[0] += 2

    def withdraw(cid):
        with b.transaction() as run:
            run("update clips set active=? where id=?", False, cid)
        return b"withdrawn", 2

    monkeypatch.setattr(b, "recording", withdraw)
    response = client.post(
        "/api/vote",
        json={"step": state["step"], "emotion": "angry"},
        headers={"X-Playback": "inline"},
    )
    assert response.status_code == 403 and b"withdrawn" not in response.content
    assert "x-ballot-state" not in response.headers


def test_self_report_is_explicit_and_never_a_missing_check_fallback():
    from fastapi import HTTPException

    from app.preparation import Manifest, prepare_checks

    checked = b.Study(clips=ROUNDS, checks=CHECKS, human_reviewed=True)
    assert "self_reported" not in json.loads(checked.model_dump_json())
    base = dict(
        language="bn", clips=ROUNDS, human_reviewed=False, checks=[], self_reported=True
    )
    for change in (
        dict(language="ta"),
        dict(scene=CHECK),
        dict(human_reviewed=True),
        dict(checks=CHECKS),
        dict(self_reported=False),
    ):
        with pytest.raises(ValueError):
            b.Study(**{**base, **change})
    data = Manifest(language="bn", ids=ROUNDS, human_reviewed=False, self_reported=True)
    assert prepare_checks(data) == ([], [])
    for change in (
        dict(listening_id=CHECK),
        dict(reuse_checks=True),
        dict(language="hi"),
        dict(scene=CHECK),
        dict(self_reported=False),
        dict(human_reviewed=True),
    ):
        with pytest.raises(HTTPException):
            prepare_checks(data.model_copy(update=change))


@pytest.mark.parametrize("study", [[f"{i:032x}" for i in range(16)]], indirect=True)
@pytest.mark.parametrize("lang", sorted(b.SELF_REPORT_LANGUAGES))
def test_self_reported_public_and_pilot(study, monkeypatch, request, lang):
    from app import preparation, research, store

    @contextmanager
    def isolated():
        with b.transaction() as run:
            yield run

    monkeypatch.setattr(store, "connection", isolated)
    monkeypatch.setattr(store, "execute", lambda run, sql, *args: run(sql, *args))
    monkeypatch.setattr(store, "REMOTE", True)
    ids = request.node.callspec.params["study"]
    prefix = lang.upper() + "_"
    monkeypatch.delenv(prefix + "OWNER_ROUND", raising=False)
    with b.transaction() as run:
        run("update experiments set language=?,source='audition'", lang + "-IN")
        run("""insert into experiment_details(experiment_id,sentence_count,settings)
            select id,1,'{}' from experiments""")
    data = preparation.Manifest(
        language=lang,
        ids=ids,
        human_reviewed=False,
        per_listener=15,
        self_reported=True,
    )
    assert preparation.prepare(data) == {"count": 16}
    with b.transaction() as run:
        raw = run("select manifest from study_releases").fetchone()["manifest"]
    pool = b.Study.model_validate_json(raw)
    assert not pool.human_reviewed and pool.self_reported and not pool.checks
    monkeypatch.setenv(prefix + "RELEASE", "public")
    monkeypatch.setenv(prefix + "SHARING_APPROVED", "yes")
    monkeypatch.setenv(prefix + "PHONE_VERIFIED", "yes")
    digest = b.round_digest(pool)
    monkeypatch.setenv(prefix + "OWNER_ROUND", digest)
    code = v.PUBLIC_CODES[lang]
    client = browser()
    query = "?lang=" + code
    state_url = "/api/state" + query
    # Neither a pin nor a manual phone flag can publish a private selection.
    assert client.get(state_url).status_code == 403
    monkeypatch.setenv("MANAGED_LANGUAGES", lang)
    with b.transaction() as run:
        run("insert into study_publications values(?,?,false,1,'now')", lang, digest)
    with monkeypatch.context() as changed:
        changed.setenv(prefix + "OWNER_ROUND", "a" * 64)
        assert client.get(state_url).status_code == 403
    assert "Self-report" in client.get("/languages").text
    (summary,) = preparation.release_summaries()
    assert summary["self_reported"] and summary["check_count"] == 0
    key = "p" * 32
    monkeypatch.setenv(prefix + "PILOT_KEY", key)
    for mode, invitation in (("pilot", key), ("public", "")):
        client.headers["x-pilot"] = invitation
        initial = client.get(state_url).json()
        assert (
            initial["self_reported"] == b.LANGUAGES[lang][0] and initial["total"] == 15
        )
        assert client.post("/api/join" + query, json=PROFILE).status_code == 422
        profile = dict(PROFILE, understands=True, token=mode)
        headers = {"X-Playback": "inline"} if mode == "public" else {}
        joined = client.post("/api/join" + query, json=profile, headers=headers)
        if headers:
            assert joined.content == b"private pcm"
            state = json.loads(joined.headers["x-ballot-state"])
        else:
            state = joined.json()
        assert (
            client.post(
                "/api/check" + query, json=dict(step=state["step"], response="1")
            ).status_code
            == 409
        )
        for i in range(15):
            assert state["stage"] == "vote" and state["number"] == i + 1
            assert state["protocol"] == 2 and "question" not in state
            assert client.get(state_url).json()["step"] == state["step"]
            assert client.get(state["audio"] + query).is_success
            vote = dict(step=state["step"], emotion="unsure")
            if i == 0:
                assert client.post("/api/vote" + query, json=vote).status_code == 425
            study[0] += 3
            state = client.post("/api/vote" + query, json=vote).json()
        assert state == {"stage": "done"}
        with b.transaction() as run:
            row = run(
                "select passed_check, choices from listeners where cohort=?",
                v.round_key(mode, pool),
            ).fetchone()
            assert (
                not row["passed_check"]
                and json.loads(row["choices"])[0]["self_reported"]
            )
    assert b.httpx.post.call_count == 2
    assert preparation.pilot_progress()[0]["votes"] == 15
    assert research.report()["total"]["votes"] == 0
    assert not research.report()["takes"] and not research.report()["quality"]
    for label in (lang, "self"):
        result = research.report(label)
        assert result["method"] == "self_reported" and result["total"]["votes"] == 15
        assert result["total"]["listeners"] == 1 and len(result["takes"]) == 16
        assert result["quality"][0]["sessions"] == 1
        assert b"self_reported" in research.results(label, download="csv").body
        assert b"self-reported" in research.results(label, download="md").body
    with b.transaction() as run:
        run("update listeners set quality_status='review'")
    (held,) = research.report(lang)["held"]
    assert not research.report()["held"]
    research.decide(held["id"], "cleared")
    assert research.report(lang)["total"]["votes"] == 15
    preparation.change_availability(
        lang, preparation.Availability(paused=True, version=1)
    )
    assert browser().get(state_url).status_code == 423
    preparation.change_availability(
        lang, preparation.Availability(paused=False, version=2)
    )
    assert browser().get(state_url).is_success


def test_lossless_transport(study, monkeypatch, capsys):
    import io
    import wave

    import soundfile as sf

    wav = io.BytesIO()
    frames = bytes(range(256)) * 1024
    with wave.open(wav, "wb") as out:
        out.setparams((1, 2, 22050, 0, "NONE", ""))
        out.writeframes(frames)
    raw = wav.getvalue()
    client = browser()
    state = passed(client, study)
    monkeypatch.setattr(b, "recording", lambda _: (raw, len(frames) / 44100))
    client.headers.update({"X-Audio-Format": "flac", "X-Playback": "inline"})
    monkeypatch.setenv("VERCEL", "1")
    client.headers["x-vercel-forwarded-for"] = "127.0.0.1"
    response = client.get(state["audio"])
    assert client.get(state["audio"], headers={"X-Audio-Format": "wav"}).content == raw
    for i in range(2):
        assert response.headers["content-type"] == "audio/flac"
        assert len(response.content) < len(raw)
        assert "encode;dur=" in response.headers["server-timing"]
        with sf.SoundFile(io.BytesIO(response.content)) as src:
            assert src.samplerate == 22050 and src.channels == 1
            assert bytes(src.buffer_read(-1, dtype="int16")) == frames
        study[0] += 7
        response = client.post(
            "/api/vote",
            json=dict(step=state["step"], emotion="sad"),
            headers={"X-Clip-Ms": "flac,145,1220,32" if not i else "private input"},
        )
        state = json.loads(response.headers["x-ballot-state"])
    log = capsys.readouterr().out
    assert log.count("clip_client_ms") == 1 and '"body": 1220' in log
    assert "private input" not in log and state["step"] not in log
    monkeypatch.setattr(
        sf, "SoundFile", Mock(side_effect=RuntimeError("codec unavailable"))
    )
    assert b.transport_audio(raw, True) == (raw, "audio/wav")
    assert b.transport_audio(raw[:100], True) == (raw[:100], "audio/wav")
