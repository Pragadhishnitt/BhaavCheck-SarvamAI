"""Owner sessions, Library reads and recording actions shared by both Studio servers."""

import json
import os
import secrets
import time
from collections import defaultdict, deque
from threading import Lock

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app import (
    archive,
    dictate,
    hosted_access,
    lab,
    listening,
    local_takes,
    preparation,
    research,
    scenes,
    store,
    studio,
    voices,
)
from app.research_agent import routes as agent_routes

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
    if not request.session.get("owner") or (
        store.HOSTED and not hosted_access.valid(request)
    ):
        raise HTTPException(401, "Sign in again.")
    if request.method != "GET":
        csrf(request)


class Password(BaseModel):
    password: str = Field(max_length=1024)


@router.get("/session")
def session(request: Request):
    if (
        store.HOSTED
        and request.session.get("owner")
        and not hosted_access.valid(request)
    ):
        request.session.clear()
    return {
        "csrf": request.session.setdefault("csrf", secrets.token_urlsafe()),
        "owner": bool(request.session.get("owner")),
        "hosted": store.HOSTED,
        "explore": getattr(request.app.state, "explore", False),
    }


@router.post("/login", dependencies=[Depends(csrf)])
def login(request: Request, data: Password):
    if store.HOSTED:
        hosted_access.sign_in(request, data.password)
        return session(request)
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
    if store.HOSTED:
        hosted_access.revoke(request)
    request.session.clear()
    return {}


@private.get("/local")
def local_library():
    return json.loads(
        studio.clean(json.dumps(local_takes.latest(), ensure_ascii=False))
    )


# The single-owner UI can reuse a recent, sanitized response across page reloads.
# Explicit refresh and normal API requests always read through. No disk/HTTP cache.
_library_lock = Lock()
_library_fetch = Lock()
_library_version = 0
_library_cache = None


def invalidate_library():
    global _library_version, _library_cache
    with _library_lock:
        _library_version += 1
        _library_cache = None


@private.get("/library")
def library_view(request: Request):
    return library_response(recent=request.headers.get("X-Studio-View") == "recent")


def library_response(*, recent):
    global _library_cache
    # Coalesce a simultaneous sign-in and optional startup read. Writes can still
    # invalidate an in-flight snapshot without waiting for the remote query.
    with _library_fetch:
        with _library_lock:
            version = _library_version
            if (
                store.REMOTE
                and not store.HOSTED
                and recent
                and _library_cache
                and time.monotonic() < _library_cache[0]
            ):
                return Response(_library_cache[1], media_type="application/json")
        response = JSONResponse(library())
        with _library_lock:
            if store.REMOTE and not store.HOSTED and version == _library_version:
                _library_cache = (time.monotonic() + 45, response.body)
        return response


def library():
    batch = store.snapshot(
        clips=studio.LIBRARY_QUERY,
        drafts=preparation.drafts_sql(pending_only=True),
        **({"archived": archive.ARCHIVED_SQL} if store.HOSTED else {}),
    )
    clips = studio.library_rows(batch["clips"])
    archive.annotate(clips, batch.get("archived"))
    return {
        "clips": clips,
        "pending_creation": preparation.studio_drafts(
            pending_only=True, rows=batch["drafts"]
        ),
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
        "dictate": studio.enabled("DICTATE"),
        "preparation_tools": preparation.enabled_tools(),
        "research": studio.enabled("CHAT") and studio.enabled("RESEARCH"),
        "remote": store.REMOTE,
        "importable": not store.REMOTE and (lab.DATA / "live/latest.json").exists(),
    }


class Restore(BaseModel, extra="forbid"):
    request_id: str = Field(min_length=1, max_length=512)


@private.post("/archive/{cid}/restore")
def restore(cid: str, data: Restore):
    archive.restore(cid, data.request_id)
    return {}


@private.post("/experiments")
def create(data: studio.Experiment):
    eid = studio.create(data)
    return {"id": eid, "clips": studio.library(eid)}


@private.post("/comparisons")
def compare_voices(data: studio.Comparison):
    ids = studio.compare_voices(data)
    return {"clips": studio.batch_clips(ids)}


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
        json.dumps(data.flags),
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
private.include_router(agent_routes.router)
private.include_router(dictate.router)
router.include_router(private)
