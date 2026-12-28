"""Owner-local filing of unselected auditions. No changes to clip or review records."""

import hashlib
import json
import os
import tempfile
from pathlib import Path
from threading import Lock

from fastapi import HTTPException

lock = Lock()


def fingerprint(cid, request_id):
    return hashlib.sha256(f"{cid}/{request_id}".encode()).hexdigest()


def path():
    value = os.getenv("BHAAVCHECK_ARCHIVE_PATH")
    if not value:
        return None
    return Path(value).expanduser()


def read():
    file = path()
    if not file or not file.exists():
        return set()
    return set(json.loads(file.read_text(encoding="utf-8")))


def annotate(clips):
    entries = read()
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
