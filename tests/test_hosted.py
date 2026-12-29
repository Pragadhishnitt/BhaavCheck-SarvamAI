"""Hosted packaging and database grants. Never access project credentials."""

import os
import re
from pathlib import Path

import pytest

from hosted.package import package


def test_standalone_studio_assets(tmp_path):
    output = tmp_path / "hosted"
    package(output)
    static = output / "app/static"
    for name in ("studio.html", "explore.html"):
        html = (static / name).read_text(encoding="utf-8")
        assets = re.findall(r'(?:src|href)="/static/([^"]+)"', html)
        assert assets
        for asset in assets:
            assert (static / asset).is_file(), f"{name} references missing {asset}"
    assert not (static / "lab.js").exists()
    assert not (static / "index.html").exists()
    assert not (output / "app/main.py").exists()
    assert not list(output.rglob(".env*"))
    assert not list(output.rglob("*.wav"))


@pytest.mark.skipif(os.getenv("TEST_TEMP_PG") != "1", reason="Needs local PostgreSQL")
def test_hosted_grants(tmp_path):
    import pgserver
    import psycopg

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
