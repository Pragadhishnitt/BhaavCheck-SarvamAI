import json
import random
from uuid import UUID

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app import lab

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "testserver"])
STATIC = lab.ROOT / "app/static"
app.mount("/static", StaticFiles(directory=STATIC))


def current():
    pointer = lab.DATA / "current.json"
    if not pointer.exists():
        raise HTTPException(404, "No experiment yet")
    mode, run = json.loads(pointer.read_text())
    folder = lab.DATA / mode / run
    return folder, json.loads((folder / "manifest.json").read_text())


@app.get("/")
def home():
    return FileResponse(STATIC / "index.html")


@app.get("/health")
def health():
    return {"ready": True}


@app.get("/api/experiment")
def experiment():
    _, batch = current()
    clips = [{"id": row["id"], "duration": row["duration"]} for row in batch["takes"] if not row["error"]]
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
    batch["settings"] = {"speaker": batch["settings"]["speaker"], "model": lab.PUBLIC_MODEL}
    batch["takes"] = [r for r in batch["takes"] if not r["error"]]
    serialized = json.dumps(batch)
    if lab.MODEL:
        serialized = serialized.replace(lab.MODEL, lab.PUBLIC_MODEL)
    return json.loads(serialized)
