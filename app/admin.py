import os
import secrets
import time
from collections import defaultdict, deque
from threading import Lock

from app import voices
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from app import (
    listening,
    lab,
    local_takes,
    store,
    studio,
    research,
    preparation,
    scenes,
)

router = APIRouter(prefix="/api/admin")
attempts = defaultdict(deque)
lock = Lock()


def csrf(request: Request):
    token = request.session.get("csrf")
    if not token or not secrets.compare_digest(
        token.encode(), request.headers.get("x-csrf-token", "").encode()
    ):
        raise HTTPException(403, "Reload to refresh your session.")


def authenticated(request: Request):
    if not request.session.get("owner"):
        raise HTTPException(401, "Sign in again.")
    if request.method != "GET":
        csrf(request)


class Password(BaseModel):
    password: str = Field(max_length=1024)


@router.get("/session")
def session(request: Request):
    return {
        "csrf": request.session.setdefault("csrf", secrets.token_urlsafe()),
        "owner": bool(request.session.get("owner")),
    }


@router.post("/login", dependencies=[Depends(csrf)])
def login(request: Request, data: Password):
    key = request.client.host
    current = time.monotonic()
    with lock:
        queue = attempts[key]
        while queue and queue[0] < current - 60:
            queue.popleft()
        if len(queue) >= 5:
            raise HTTPException(429, "Too many attempts. Wait one minute.")
        password = os.getenv("ADMIN_PASSWORD")
        if not password or not os.getenv("SESSION_SECRET"):
            raise HTTPException(503, "Set ADMIN_PASSWORD and SESSION_SECRET.")
        if not secrets.compare_digest(password.encode(), data.password.encode()):
            queue.append(current)
            raise HTTPException(401, "Incorrect password.")
        queue.clear()
    request.session.clear()
    request.session["owner"] = True
    return session(request)


private = APIRouter(dependencies=[Depends(authenticated)])


@private.post("/logout")
def logout(request: Request):
    request.session.clear()
    return {}


@private.get("/local")
def local_library():
    return studio.json.loads(
        studio.clean(studio.json.dumps(local_takes.latest(), ensure_ascii=False))
    )


@private.get("/library")
def library():
    return {
        "clips": studio.library(),
        "pending_creation": preparation.studio_drafts(pending_only=True),
        "voices": studio.voices("ta-IN"),
        "languages": {
            key: {
                "name": preparation.LANGUAGES[key[:2]][0],
                "native": preparation.LANGUAGES[key[:2]][1],
                "voices": studio.voices(key),
                "suggestions": voices.suggestions(key),
            }
            for key in lab.LANGUAGES
        },
        "scene_styles": lab.SCENE_STYLES,
        "sounds": lab.SOUNDS,
        "flags": studio.FLAGS,
        "tts": studio.enabled("TTS") and bool(lab.MODEL),
        "stt": studio.enabled("STT"),
        "remote": store.REMOTE,
        "importable": not store.REMOTE and (lab.DATA / "live/latest.json").exists(),
    }


@private.post("/experiments")
def create(data: studio.Experiment):
    eid = studio.create(data)
    return {"id": eid, "clips": studio.library(eid)}


@private.post("/comparisons")
def compare_voices(data: studio.Comparison):
    ids = studio.compare_voices(data)
    return {"clips": [clip for eid in ids for clip in studio.library(eid)]}


@private.post("/import")
def local_import():
    return {"id": studio.import_local()}


@private.post("/clips/{cid}/generate")
def generate(cid: str, paid: bool = False):
    return studio.generate(cid, paid)


@private.post("/clips/{cid}/transcribe")
def transcribe(cid: str, paid: bool = False):
    return studio.transcribe(cid, paid)


@private.get("/clips/{cid}/audio")
def audio(cid: str):
    if cid.startswith("local-"):
        return Response(
            local_takes.resolve(cid).with_suffix(".wav").read_bytes(),
            media_type="audio/wav",
        )
    clip = studio.one(cid)
    if clip["status"] != "ready" or clip["is_mock"]:
        raise HTTPException(404)
    return Response(store.get(cid), media_type="audio/wav")


class Review(BaseModel):
    flags: list[str] = Field(max_length=7)
    notes: str = Field(max_length=2000)
    reviewed: bool


@private.put("/clips/{cid}/review")
def review(cid: str, data: Review):
    if not set(data.flags).issubset(studio.FLAGS):
        raise HTTPException(422, "Unknown review category.")
    if cid.startswith("local-"):
        local_takes.update(cid, data.model_dump())
        return {}
    studio.one(cid)
    store.write(
        """insert into clip_reviews values(?,?,?,?,?) on conflict(clip_id)
        do update set flags=excluded.flags, notes=excluded.notes, reviewed=excluded.reviewed,
        updated_at=excluded.updated_at""",
        cid,
        studio.json.dumps(data.flags),
        data.notes,
        data.reviewed,
        studio.now(),
    )
    return {}


@private.put("/clips/{cid}/active")
def active(cid: str, active: bool):
    if cid.startswith("local-"):
        local_takes.update(cid, {"active": active})
        return {}
    studio.one(cid)
    store.write("update clips set active=? where id=?", active, cid)
    return {}


private.include_router(listening.router)
private.include_router(scenes.router)
private.include_router(preparation.router)
private.include_router(research.router)
router.include_router(private)
