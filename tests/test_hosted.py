"""Disposable PostgreSQL only. No access to project credentials."""

import os
from pathlib import Path

import pytest


@pytest.mark.skipif(os.getenv("TEST_TEMP_PG") != "1", reason="Needs local PostgreSQL")
def test_hosted_grants(tmp_path):
    import pgserver, psycopg

    server = pgserver.get_server(tmp_path / "hosted")
    with psycopg.connect(server.get_uri(), autocommit=True) as db:
        for path in sorted(Path("migrations").glob("*.sql")):
            db.execute(path.read_text())
        db.execute(Path("hosted/studio.sql").read_text())
        db.execute("set role bc_studio_web")
        db.execute("set search_path = bc_studio,pg_catalog")
        db.execute(
            "insert into study_releases values('ta','{}','now') on conflict(language) do update set manifest=excluded.manifest"
        )
        db.execute("select * from listening_links for update")
        db.execute("select * from votes")
        for sql in [
            "delete from votes",
            "update listeners set step='x'",
            "update votes set heard_emotion='sad'",
            "delete from clips",
            "select * from public.votes",
        ]:
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                db.execute(sql)
