"""Owner-local filing of unselected auditions. No changes to clip or review records."""

import hashlib
import json
import os
import tempfile
from pathlib import Path
from threading import Lock

from fastapi import HTTPException

from app import store

lock = Lock()


def fingerprint(cid, request_id):
    return hashlib.sha256(f"{cid}/{request_id}".encode()).hexdigest()


def path():
    value = os.getenv("BHAAVCHECK_ARCHIVE_PATH")
    if not value:
        return None
    return Path(value).expanduser()


ARCHIVED_SQL = "select fingerprint from archived"


def read(rows=None):
    if store.HOSTED:
        if rows is None:
            rows = store.rows(ARCHIVED_SQL)
        return {r["fingerprint"] for r in rows}
    file = path()
    if not file or not file.exists():
        return set()
    return set(json.loads(file.read_text(encoding="utf-8")))


def annotate(clips, rows=None):
    entries = read(rows)
    for c in clips:
        if (
            c["source"] == "audition"
            and c["status"] == "ready"
            and c["active"]
            and not c["reviewed"]
            and c["request_id"]
            and fingerprint(c["id"], c["request_id"]) in entries
        ):
            c["archived"] = True


def restore(cid, request_id):
    if store.HOSTED:
        if not store.write(
            "delete from archived where fingerprint=?", fingerprint(cid, request_id)
        ):
            raise HTTPException(409, "Archive changed. Refresh the library.")
        return
    with lock:
        entries = read()
        key = fingerprint(cid, request_id)
        if key not in entries:
            raise HTTPException(409, "Archive changed. Refresh the library.")
        entries.remove(key)
        file = path()
        with tempfile.NamedTemporaryFile(
            mode="w", dir=file.parent, delete=False
        ) as tmp:
            json.dump(sorted(entries), tmp)
        os.replace(tmp.name, file)
