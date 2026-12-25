"""All study rows, clocks and external services here are isolated fixtures."""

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

from voter import main as v
from voter import ballot as b

HOST = "https://testserver"
ROUNDS = [f"{i:032x}" for i in range(12)]
CHECK = "f" * 32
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
def study(monkeypatch, tmp_path):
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
                recording=CHECK,
                choices=["a", "b", "c", "d"],
                answer=1,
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
        def temporary():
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
        for i, cid in enumerate(ROUNDS):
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


def passed(client, clock, correct=True):
    state = start(client).json()
    assert set(state) == {"stage", "step", "audio", "total", "choices"}
    assert client.get(state["audio"]).is_success
    clock[0] += 2
    return client.post(
        "/api/check",
        json=dict(
            step=state["step"], choice=state["choices"].index("b" if correct else "a")
        ),
    ).json()


def test_routes_and_gates(study, monkeypatch):
    c = browser()
    for route in [
        "/admin",
        "/lab",
        "/api/experiment/reveal",
        "/static/studio.js",
        "/openapi.json",
        "/.env",
    ]:
        assert c.get(route).status_code == 404
    assert c.get("/api/state?lang=hi").status_code == 403
    assert c.get("/vote?lang=ta").is_success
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
        assert set(data) == {"stage", "number", "step", "audio", "total"}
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
                workers.map(lambda _: c.post("/api/vote", json=body), range(2))
            )
        assert sorted(r.status_code for r in results) == [200, 409]
        assert c.get(data["audio"]).status_code == 409
        data = next(r.json() for r in results if r.is_success)
    assert data == c.get("/api/state").json() == {"stage": "done"}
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
    session = client.return_value.__enter__.return_value
    session.get.return_value.raise_for_status.return_value.json.return_value = {
        "public": False
    }
    session.get.return_value.raise_for_status.return_value.content = (
        raw.getvalue() + b"private metadata"
    )
    path = "/object/sign/bhaavcheck-private/" + CHECK + ".wav?token=test"
    session.post.return_value.raise_for_status.return_value.json.return_value = {
        "signedURL": path
    }
    assert b.recording(CHECK) == (raw.getvalue(), 1)
    assert session.post.call_args.kwargs["json"] == {"expiresIn": 60}
    assert (
        session.get.call_args.args[0] == "https://example.supabase.co/storage/v1" + path
    )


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
