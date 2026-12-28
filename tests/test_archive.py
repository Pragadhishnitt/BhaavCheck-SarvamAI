"""All archive and review metadata in this test belongs to a temporary Studio."""

import json
from app import archive, store
from test_studio import API, client, owner


def test_private_archive(owner, tmp_path, monkeypatch):
    file = tmp_path / "archive.json"
    monkeypatch.setenv("BHAAVCHECK_ARCHIVE_PATH", str(file))
    file.write_text(
        json.dumps(
            [
                archive.fingerprint("a", "request-a"),
                archive.fingerprint("b", "request-b"),
                archive.fingerprint("c", "request-c"),
            ]
        )
    )
    store.write(
        "insert into experiments values('x','2026-01-01','test','ta-IN','voice','[]',3,?, 'audition')",
        False,
    )
    for n, cid in enumerate("abc", 1):
        store.write(
            """insert into clips(id,experiment_id,intended_emotion,take_no,tagged_text,char_count,model,
                sdk_version,status,active,request_id,duration,audio_path)
                values(?,'x','sad',?,'test',4,'test','test','ready',?,?,1,'private.wav')""",
            cid,
            n,
            True,
            "request-" + cid,
        )
    store.write("insert into clip_reviews values('b','[]','checked',?,'time')", True)
    store.write("update clips set request_id='different' where id='c'")
    before = store.rows("select * from clips")

    def library():
        return owner.get(API + "library").json()["clips"]

    rows = library()
    assert [c["id"] for c in rows if c.get("archived")] == ["a"]
    assert not rows[0]["reviewed"]
    path = API + "archive/a/restore"
    assert owner.post(path, json={"request_id": "wrong"}).status_code == 409
    assert owner.post(path, json={"request_id": "request-a"}).status_code == 200
    assert not any(c.get("archived") for c in library())
    assert owner.post(path, json={"request_id": "request-a"}).status_code == 409
    assert store.rows("select * from clips") == before
    assert store.rows("select clip_id from clip_reviews") == [{"clip_id": "b"}]
    assert store.rows("select * from votes") == []
    assert len(archive.read()) == 2


def test_archive_owner_required(client):
    assert (
        client.post(API + "archive/a/restore", json={"request_id": "x"}).status_code
        == 401
    )


def test_navigation_cache_and_invalidation(monkeypatch):
    from app import admin
    from unittest.mock import Mock

    load = Mock(return_value={"clips": []})
    monkeypatch.setattr(store, "REMOTE", True)
    monkeypatch.setattr(admin, "library", load)
    admin.invalidate_library()
    try:
        admin.library_response(recent=True)
        admin.library_response(recent=True)
        assert load.call_count == 1
        admin.library_response(recent=False)
        assert load.call_count == 2
        admin.invalidate_library()
        admin.library_response(recent=True)
        assert load.call_count == 3
        load.side_effect = lambda: (admin.invalidate_library() or {"clips": []})
        admin.library_response(recent=False)
        admin.library_response(recent=True)
        assert load.call_count == 5
    finally:
        admin.invalidate_library()
