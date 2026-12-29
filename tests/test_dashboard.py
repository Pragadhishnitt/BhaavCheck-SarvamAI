"""Isolated, optional PostgreSQL tests never read project credentials."""

import hashlib
import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import dashboard.app as dashboard


def test_only_versioned_dashboard_assets_are_cacheable(monkeypatch):
    client = TestClient(dashboard.app)
    monkeypatch.setenv("DASHBOARD_MODE", "progress")
    page = client.get("/")
    assert "no-store" in page.headers["cache-control"]
    assert "/api/results" in page.headers["link"]
    for path, digest in dashboard.ASSETS.items():
        url = f"{path}?v={digest}"
        assert url in page.text
        asset = client.get(url)
        assert hashlib.sha256(asset.content).hexdigest()[:16] == digest
        assert "immutable" in asset.headers["cache-control"]
        assert "set-cookie" not in asset.headers
        assert "no-store" in client.get(path + "?v=old").headers["cache-control"]
    monkeypatch.setenv("DASHBOARD_MODE", "judge")
    assert "link" not in client.get("/").headers
    assert "no-store" in client.get("/static/index.html").headers["cache-control"]
    assert client.get("/api/results").status_code == 401


def test_public_and_private(monkeypatch):
    dashboard.cache.clear()
    client = TestClient(dashboard.app)
    url = "/api/results"
    monkeypatch.delenv("DASHBOARD_MODE", raising=False)
    assert client.get(url).status_code == 503
    monkeypatch.setattr(
        dashboard, "query", lambda mode: [dict(lang="ta", sessions=5, votes=75)]
    )
    monkeypatch.setenv("DASHBOARD_MODE", "progress")
    r = client.get(url)
    assert r.status_code == 200 and "no-store" in r.headers["cache-control"]
    assert "approved" not in r.json() and len(r.json()["languages"]) == 11
    monkeypatch.setenv("DASHBOARD_MODE", "judge")
    key = "d" * 42
    monkeypatch.setenv("JUDGE_INVITE_HASHES", hashlib.sha256(key.encode()).hexdigest())
    monkeypatch.setenv("APPROVED_RESULTS", "[]")
    headers = {"Authorization": "Bearer " + key}
    assert client.get(url + "?code=" + key).status_code == 401
    assert client.get(url, headers=headers).json()["approved"] == []
    assert client.get(url).status_code == 401
    monkeypatch.setenv("JUDGE_INVITE_HASHES", "")
    assert client.get(url, headers=headers).status_code == 401
    assert client.get("/api/admin/library").status_code == 404
    assert client.post(url).status_code == 405
    dashboard.cache.clear()


def test_public_results_are_explicit_and_exclude_private_history(monkeypatch):
    dashboard.cache.clear()
    client = TestClient(dashboard.app)
    monkeypatch.setenv("DASHBOARD_MODE", "public_results")
    monkeypatch.delenv("JUDGE_INVITE_HASHES", raising=False)
    monkeypatch.setenv("APPROVED_RESULTS", "never read private exports")
    row = dict(
        lang="ta", target="sad", sessions=10, votes=10, recognized=5, breakdown=None
    )

    def query(mode):
        assert mode == "judge"
        return [dict(row, extra="private")]

    monkeypatch.setattr(dashboard, "query", query)
    response = client.get("/api/results")
    assert response.status_code == 200
    assert response.json()["rows"] == [row]
    assert response.json()["approved"] == []
    assert response.json()["mode"] == "public_results"
    assert "no-store" in response.headers["cache-control"]
    monkeypatch.setenv("DASHBOARD_MODE", "judge")
    assert client.get("/api/results?mode=public_results").status_code == 401
    dashboard.cache.clear()


@pytest.mark.skipif(
    os.getenv("TEST_TEMP_PG") != "1", reason="Requires temporary PostgreSQL"
)
def test_dashboard_sql(tmp_path):
    import pgserver
    import psycopg
    from psycopg.rows import dict_row

    server = pgserver.get_server(tmp_path / "report")
    with psycopg.connect(server.get_uri(), autocommit=True, row_factory=dict_row) as db:
        run = db.execute
        for path in sorted(Path("migrations").glob("*.sql")):
            run(path.read_text())
        run(Path("dashboard/reporting.sql").read_text())
        for k in dashboard.LANGUAGES:
            run("insert into study_releases values(%s,'{}','now')", (k,))
            run(
                "insert into study_publications values(%s,repeat('x',64),false,1,'now')",
                (k,),
            )
        run(
            "insert into experiments values('e','now','only for tests','ta-IN','voice','[]',1,false,'studio')"
        )
        run(
            """insert into clips(id,experiment_id,intended_emotion,take_no,tagged_text,char_count,model,sdk_version,status,active)
          values ('c','e','sad',1,'x',1,'test','0','ready',true)"""
        )
        run(
            """insert into listeners(id,study_language,cohort,nickname,first_language,device,voice_professional,created_at,
            challenge_hash,passed_check,quality_status,completed_at,step,choices)
            select i::text,'ta','public-study-a','private','ta','speaker',false,0,i::text,true,
            case when i=13 then 'review' else 'cleared' end,i,i::text,'[]' from generate_series(1,13) i"""
        )
        run(
            """insert into votes select id,'c',case when id::int<=5 then 'sad' else 'neutral' end,false,false,0 from listeners"""
        )
        for role, permitted, blocked in [
            ("bc_progress_read", "progress", "judge"),
            ("bc_research_read", "judge", "progress"),
        ]:
            run("set role " + role)
            rows = run("select * from bc_reporting." + permitted + "()").fetchall()
            if permitted == "progress":
                assert len(rows) == 11
                assert next(r for r in rows if r["lang"] == "ta") == dict(
                    lang="ta", sessions=12, votes=12
                )
            else:
                assert rows == [
                    dict(
                        lang="ta",
                        target="sad",
                        sessions=10,
                        votes=10,
                        recognized=5,
                        breakdown=dict(sad=5, neutral=5),
                    )
                ]
            for table in [
                "public.listeners",
                "public.votes",
                "bc_reporting.eligible",
                "bc_reporting." + blocked + "()",
            ]:
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    run("select * from " + table)
            run("reset role")
        run("update votes set heard_emotion='happy' where listener_id='1'")
        assert run("select * from bc_reporting.judge()").fetchone()["breakdown"] is None
        run("update listeners set quality_status='review' where id::int>9")
        assert not run("select * from bc_reporting.judge()").fetchall()
