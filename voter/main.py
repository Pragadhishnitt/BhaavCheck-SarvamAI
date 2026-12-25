"""Standalone HTTPS listener service. Never mount the owner application here."""

import json
import os
import secrets
from pathlib import Path
from time import time
from typing import Literal
from uuid import uuid4

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

if __package__:
    from . import ballot as b
else:
    import ballot as b

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
UI = Path(__file__).parent / "listener"
COOKIE = "__Host-bhaav"
STALE = "This step has changed. Refresh to resume."
CLOSED = "This listening test is closed."


@app.middleware("http")
async def protect(request, call_next):
    try:
        if request.method == "POST" and (
            request.headers.get("origin") != "https://" + os.getenv("VOTER_HOST", "")
            or request.headers.get("content-type", "").split(";")[0]
            != "application/json"
        ):
            response = Response(status_code=403)
        else:
            response = await call_next(request)
    except Exception:
        response = JSONResponse(
            {"detail": "Temporarily unavailable. Please retry."}, 503
        )
    response.headers.update(
        {
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
            "Permissions-Policy": "microphone=(), camera=(), geolocation=()",
            "Content-Security-Policy": "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; "
            "frame-src https://challenges.cloudflare.com; media-src blob:; object-src 'none'; "
            "frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        }
    )
    return response


@app.exception_handler(RequestValidationError)
async def invalid(request, exc):
    return JSONResponse({"detail": "Check your answers and try again."}, 422)


@app.get("/health")
def health():
    return {"ready": True}


@app.get("/")
@app.get("/vote")
def page():
    return FileResponse(UI / "index.html")


@app.get("/listen/{asset}")
def asset(asset: Literal["vote.js", "vote.css", "icon.svg"]):
    return FileResponse(UI / asset)


def context(request: Request, lang: str = "ta"):
    study, missing = b.configuration()
    if lang != "ta" or missing or request.url.hostname != os.environ["VOTER_HOST"]:
        raise HTTPException(403, CLOSED)
    release = os.environ["TA_RELEASE"]
    sid = b.unpack(request.cookies.get(COOKIE), "session", 86400)
    if release == "pilot" and not secrets.compare_digest(
        request.headers.get("x-pilot", "").encode(), os.environ["TA_PILOT_KEY"].encode()
    ):
        raise HTTPException(403, CLOSED)
    cohort = release + "-" + b.fingerprint(study.model_dump_json())
    if request.url.path != "/api/state" and not sid:
        raise HTTPException(409, STALE)
    sid = sid or uuid4().hex
    b.limit(request, sid, request.url.path.split("/")[2])
    return sid, cohort, study


def candidates(run, study, sid, cohort):
    # Only completed, cleared responses influence exposure. Pilot and public are separate.
    marks = ",".join("?" for _ in study.clips)
    return run(
        f"""select c.id,c.intended_emotion,
        (select count(*) from votes v join listeners l on l.id=v.listener_id
         where v.clip_id=c.id and l.cohort=? and l.quality_status='cleared'
         and l.passed_check and l.completed_at is not null) as n
        from clips c join experiments e on e.id=c.experiment_id
        join clip_reviews r on r.clip_id=c.id
        where c.id in ({marks}) and e.language='ta-IN' and e.source='studio'
        and not e.is_mock and c.active and r.reviewed and c.status='ready'
        and c.audio_path=c.id || '.wav' and c.duration>0 and c.duration<=30
        and not exists(select 1 from votes where listener_id=? and clip_id=c.id)
        order by n,random()""",
        cohort,
        *study.clips,
        sid,
    ).fetchall()


def available(run, ctx):
    sid, cohort, study = ctx
    choices = candidates(run, study, sid, cohort)
    if len(choices) < b.SIZE or len({c["intended_emotion"] for c in choices}) < 2:
        raise HTTPException(403, CLOSED)


def listener(run, ctx, step=None, lock=False):
    sid, cohort, study = ctx
    row = run(
        "select * from listeners where id=?" + (" for update" if lock else ""), sid
    ).fetchone()
    if not row and step is None:
        return None
    if not row or row["study_language"] != "ta" or row["cohort"] != cohort:
        raise HTTPException(409, "This session has expired.")
    if step is not None and (step != row["step"] or row["quality_status"] != "pending"):
        raise HTTPException(409, STALE)
    if row["current_clip"] and not any(
        c["id"] == row["current_clip"] for c in candidates(run, study, sid, cohort)
    ):
        raise HTTPException(403, CLOSED)
    return row


def count(run, sid):
    return run("select count(*) as n from votes where listener_id=?", sid).fetchone()[
        "n"
    ]


def view(run, ctx):
    sid, cohort, study = ctx
    row = listener(run, ctx, lock=True)
    if not row:
        available(run, ctx)
        return dict(stage="join", total=b.SIZE, site=os.environ["TURNSTILE_SITE_KEY"])
    if row["quality_status"] == "excluded":
        return dict(stage="failed")
    if row["completed_at"]:
        return dict(stage="done")
    ticket = b.signing("audio").dumps([b.fingerprint(sid), row["step"]])
    common = dict(step=row["step"], audio="/api/audio/" + ticket, total=b.SIZE)
    if not row["passed_check"]:
        return dict(
            stage="check",
            choices=[study.choices[i] for i in json.loads(row["choices"])],
            **common,
        )
    return dict(stage="vote", number=count(run, sid) + 1, **common)


@app.get("/api/state")
def state(request: Request, response: Response, ctx=Depends(context)):
    if not b.unpack(request.cookies.get(COOKIE), "session", 86400):
        response.set_cookie(
            COOKIE,
            b.signing("session").dumps(ctx[0]),
            secure=True,
            httponly=True,
            samesite="strict",
            max_age=86400,
        )
    with b.transaction() as run:
        return view(run, ctx)


class Join(BaseModel, extra="forbid", strict=True, str_strip_whitespace=True):
    nickname: str = Field(min_length=1, max_length=32, pattern=r"^[^<>\x00-\x1f]+$")
    first_language: str = Field(
        min_length=1, max_length=50, pattern=r"^[^<>\x00-\x1f]+$"
    )
    device: Literal["headphones", "speaker"]
    voice_professional: bool
    consent: bool
    token: str = Field(min_length=1, max_length=2048)


@app.post("/api/join")
def join(data: Join, ctx=Depends(context)):
    if not data.consent:
        raise HTTPException(422, "Consent is required.")
    b.verify(data.token)
    sid, cohort, study = ctx
    order = list(range(4))
    secrets.SystemRandom().shuffle(order)
    with b.transaction() as run:
        available(run, ctx)
        if not run(
            """insert into listeners(id,study_language,cohort,nickname,first_language,
            device,voice_professional,created_at,challenge_hash,step,choices)
            values(?,?,?,?,?,?,?,?,?,?,?) on conflict do nothing""",
            sid,
            "ta",
            cohort,
            data.nickname,
            data.first_language,
            data.device,
            data.voice_professional,
            time(),
            b.fingerprint(data.token),
            uuid4().hex,
            json.dumps(order),
        ).rowcount:
            raise HTTPException(409, STALE)
        return view(run, ctx)


@app.get("/api/audio/{ticket}")
def audio(ticket: str, ctx=Depends(context)):
    sid, cohort, study = ctx
    pair = b.unpack(ticket, "audio", 120)
    if not pair or pair[0] != b.fingerprint(sid):
        raise HTTPException(409, STALE)
    with b.transaction() as run:
        row = listener(run, ctx, pair[1])
    raw, duration = b.recording(row["current_clip"] or study.recording)
    with b.transaction() as run:
        listener(run, ctx, pair[1], lock=True)
        run(
            "update listeners set delivered_at=coalesce(delivered_at,?), duration=? where id=?",
            time(),
            duration,
            sid,
        )
    return Response(raw, media_type="audio/wav")


class Answer(BaseModel, extra="forbid", strict=True):
    step: b.Identifier


class Check(Answer):
    choice: int = Field(ge=0, le=3)


class Vote(Answer):
    emotion: Literal["happy", "sad", "angry", "fear", "neutral", "unsure"]
    robotic: bool = False
    wrong_word: bool = False


@app.post("/api/check")
def check(data: Check, ctx=Depends(context)):
    return advance(data, ctx)


@app.post("/api/vote")
def vote(data: Vote, ctx=Depends(context)):
    return advance(data, ctx)


def advance(data, ctx):
    sid, cohort, study = ctx
    with b.transaction() as run:
        row = listener(run, ctx, data.step, lock=True)
        if bool(row["passed_check"]) != isinstance(data, Vote):
            raise HTTPException(409, STALE)
        now = time()
        if (
            row["delivered_at"] is None
            or now - row["delivered_at"] < row["duration"] * 0.95
        ):
            run("update listeners set early_attempts=early_attempts+1 where id=?", sid)
            return JSONResponse({"detail": "Listen to the full recording first."}, 425)
        if isinstance(data, Check):
            if json.loads(row["choices"])[data.choice] != study.answer:
                run(
                    "update listeners set quality_status='excluded',reason='comprehension' where id=?",
                    sid,
                )
                return dict(stage="failed")
            available(run, ctx)
        else:
            run(
                "insert into votes values(?,?,?,?,?,?)",
                sid,
                row["current_clip"],
                data.emotion,
                data.robotic,
                data.wrong_word,
                now,
            )
            if count(run, sid) == b.SIZE:
                hold = row["early_attempts"] >= 3
                run(
                    """update listeners set completed_at=?,quality_status=?,reason=?,
                    current_clip=null where id=?""",
                    now,
                    "review" if hold else "cleared",
                    "repeated_early_attempts" if hold else None,
                    sid,
                )
                return dict(stage="done")
        clips = candidates(run, study, sid, cohort)
        if not clips:
            raise HTTPException(403, CLOSED)
        run(
            """update listeners set passed_check=true,current_clip=?,step=?,
            delivered_at=null,duration=null where id=?""",
            clips[0]["id"],
            uuid4().hex,
            sid,
        )
        return view(run, ctx)
