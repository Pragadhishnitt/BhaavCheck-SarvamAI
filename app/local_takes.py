"""Owner-only access to the last CLI recording session. Never use hosted storage."""

import json
from threading import Lock
from uuid import UUID

from fastapi import HTTPException

from app import lab

_lock = Lock()


def latest():
    root = lab.DATA / "live"
    if not (root / "latest.json").exists():
        return []
    batch_id = UUID(json.loads((root / "latest.json").read_text())).hex
    folder = root / batch_id
    batch = json.loads((folder / "manifest.json").read_text())
    if batch["is_mock"]:
        return []
    clips = []
    for r in batch["takes"]:
        if r["error"]:
            continue
        cid = UUID(r["id"]).hex
        if not (folder / (cid + ".wav")).is_file():
            continue
        review = folder / (cid + ".review.json")
        state = dict(flags=[], notes="", reviewed=False, active=True)
        if review.exists():
            state.update(json.loads(review.read_text()))
        clips.append(
            dict(
                id="local-" + cid,
                experiment_id="local-" + batch_id,
                source="local",
                is_mock=False,
                status="ready",
                model=lab.PUBLIC_MODEL,
                language=batch["settings"]["language_code"],
                voice=batch["settings"]["speaker"],
                intended_emotion=batch["intended_emotion"],
                sentence=batch["text"],
                created_at=batch["takes"][0]["created_at"],
                transcript=None,
                missing=[],
                extra=[],
                **{
                    k: r[k]
                    for k in (
                        "take_no",
                        "duration",
                        "latency_ms",
                        "request_id",
                        "warnings",
                    )
                },
                **state,
            )
        )
    return clips


def resolve(cid):
    for row in latest():
        if row["id"] == cid:
            return lab.DATA / "live" / row["experiment_id"][6:] / cid[6:]
    raise HTTPException(404, "Local recording unavailable.")


def update(cid, changes):
    with _lock:
        path = resolve(cid).with_suffix(".review.json")
        state = json.loads(path.read_text()) if path.exists() else {}
        lab.save(path, {**state, **changes})
