import json
import os
import random
import secrets
from uuid import UUID

from fastapi import FastAPI, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.sessions import SessionMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app import admin, lab, studio

if os.getenv("VERCEL") == "1":
    raise RuntimeError("The local owner studio cannot run on Vercel.")

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(
    TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "testserver"]
)
STATIC = lab.ROOT / "app/static"
app.mount("/static", StaticFiles(directory=STATIC))


def current():
    pointer = lab.DATA / "current.json"
    if not pointer.exists():
        raise HTTPException(404, "No experiment yet")
    mode, run = json.loads(pointer.read_text())
    folder = lab.DATA / mode / run
    return folder, json.loads((folder / "manifest.json").read_text())


@app.get("/lab")
def home():
    return FileResponse(STATIC / "index.html")


@app.get("/health")
def health():
    return {"ready": True}


@app.get("/api/experiment")
def experiment():
    _, batch = current()
    clips = [
        {"id": row["id"], "duration": row["duration"]}
        for row in batch["takes"]
        if not row["error"]
    ]
    random.SystemRandom().shuffle(clips)
    return {"mock": batch["is_mock"], "clips": clips}


@app.get("/api/audio/{clip}")
def audio(clip: UUID):
    folder, batch = current()
    if not any(row["id"] == clip.hex and not row["error"] for row in batch["takes"]):
        raise HTTPException(404)
    return FileResponse(folder / (clip.hex + ".wav"), media_type="audio/wav")


@app.get("/api/experiment/reveal")
def reveal():
    batch = current()[1]
    batch["settings"] = {
        "speaker": batch["settings"]["speaker"],
        "model": lab.PUBLIC_MODEL,
    }
    batch["takes"] = [r for r in batch["takes"] if not r["error"]]
    serialized = json.dumps(batch)
    if lab.MODEL:
        serialized = serialized.replace(lab.MODEL, lab.PUBLIC_MODEL)
    return json.loads(studio.clean(serialized))


@app.get("/")
@app.get("/scene/{sid}")
@app.get("/results")
@app.get("/admin")
def studio_home():
    return FileResponse(STATIC / "studio.html")


app.add_middleware(
    SessionMiddleware,
    secret_key=os.getenv("SESSION_SECRET") or secrets.token_hex(),
    max_age=28800,
    same_site="strict",
    session_cookie="bhaav_owner",
    https_only=os.getenv("COOKIE_SECURE") == "true",
)
app.include_router(admin.router)


@app.middleware("http")
async def private_cache(request, call_next):
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'"
    )
    return response


@app.exception_handler(RequestValidationError)
async def invalid_input(request, exc):
    return JSONResponse({"detail": "Check the submitted fields."}, status_code=422)
