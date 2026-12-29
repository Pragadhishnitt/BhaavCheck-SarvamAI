"""Standalone HTTPS listener service. Never mount the owner application here."""

import hashlib
import json
import os
import re
import secrets
from collections import Counter
from functools import lru_cache
from pathlib import Path
from time import time
from typing import Literal, get_args
from uuid import uuid4

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from pydantic import BaseModel, Field

if __package__:
    from . import ballot as b
else:
    import ballot as b

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
UI = Path(__file__).parent / "listener"
ListenerAsset = Literal[
    "vote.js",
    "vote.css",
    "icon.svg",
    "languages.js",
    "invitation.js",
    "home.css",
    "home.js",
    "listener.svg",
]
COOKIE = "__Host-bhaav"
STALE = "This step has changed. Refresh to resume."
CLOSED = "This listening test is closed."


@app.middleware("http")
async def protect(request, call_next):
    metrics = {}
    token = b.timings.set(metrics)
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
    finally:
        b.timings.reset(token)
    if metrics:
        response.headers["Server-Timing"] = ", ".join(
            f"{stage};dur={ms:.1f}" for stage, ms in metrics.items()
        )
        if os.getenv("VERCEL") == "1":
            lang = request.query_params.get("lang", "ta")
            lang = CODE_LANGUAGE.get(lang, lang)
            if lang in b.LANGUAGES:
                if "bucket" in metrics:
                    print(
                        json.dumps(
                            {
                                "event": "playback_ms",
                                "language": lang,
                                "inline": "X-Ballot-State" in response.headers,
                                "audio": response.headers.get(
                                    "content-type", ""
                                ).startswith("audio/"),
                                "stages": {k: round(v, 1) for k, v in metrics.items()},
                            }
                        )
                    )
                previous = request.headers.get("x-clip-ms", "")
                if (
                    request.url.path in ("/api/vote", "/api/check")
                    and response.status_code == 200
                    and (re.fullmatch(r"(flac|wav)(,[0-9]{1,5}){3}", previous))
                ):
                    codec, headers, body, ready = previous.split(",")
                    print(
                        json.dumps(
                            {
                                "event": "clip_client_ms",
                                "language": lang,
                                "format": codec,
                                "headers": int(headers),
                                "body": int(body),
                                "ready": int(ready),
                            }
                        )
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
    version = (
        asset_versions().get(request.url.path)
        if request.url.path.startswith("/listen/")
        else None
    )
    if (
        version
        and request.method == "GET"
        and response.status_code == 200
        and "set-cookie" not in response.headers
        and request.query_params.get("v") == version
    ):
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        response.headers["Vercel-CDN-Cache-Control"] = "public, s-maxage=86400"
    return response


@app.exception_handler(RequestValidationError)
async def invalid(request, exc):
    return JSONResponse({"detail": "Check your answers and try again."}, 422)


@app.get("/health")
def health():
    return {"ready": True}


# Stable public aliases for sharing. Only the existing release and session gates
# authorize a round. Two-letter links and private pilot invitations remain valid.
PUBLIC_CODES = {
    "ta": "m7k4px",
    "en": "v7cs4r",
    "hi": "h8q5wn",
    "te": "b3z6vt",
    "ml": "p4r9gy",
    "kn": "j6xs3f",
    "bn": "z2q7md",
    "mr": "n8vw2y",
    "gu": "k9fg4t",
    "pa": "w3yx8c",
    "od": "d5sn6j",
}
CODE_LANGUAGE = {code: lang for lang, code in PUBLIC_CODES.items()}


@app.get("/")
def home():
    return HTMLResponse(template_html("home.html"))


def round_key(release, study):
    kind = "self" if study.self_reported else "scene" if study.scene else "study"
    return f"{release}-{kind}-" + b.fingerprint(study.model_dump_json())


def public_languages(cookies=None):
    # Recheck from the same manifest, approvals and eligible pool used at join.
    # Discovery creates no listener, playback ticket or assignment.
    languages = [
        lang for lang in b.LANGUAGES if os.getenv(lang.upper() + "_RELEASE") == "public"
    ]
    if not languages:
        return []
    with b.transaction(pipeline=True) as run:
        return open_rounds(run, languages, cookies)


def open_rounds(run, languages, cookies):
    # Queue all independent reads before fetching any result. No eligibility
    # or completion decision is reused across requests.
    releases = b.releases_for(run, languages)
    pending = []
    for lang in languages:
        study, missing = b.configuration(lang, releases=releases)
        if missing or not study or study.scene:
            continue
        completed = None
        if cookies:
            cohort = round_key("public", study)
            name_key = cookie_name(cohort)
            sid = b.unpack(cookies.get(name_key), name_key, 86400)
            if sid:
                completed = run(
                    "select 1 from listeners where id=? and cohort=? and completed_at is not null",
                    sid,
                    cohort,
                )
        pool = candidate_cursor(run, study, "", "", rank=False, counts_only=True)
        pending.append((lang, study, pool, completed))

    result = []
    for lang, study, pool, completed in pending:
        counts = pool.fetchone()
        if completed is not None and completed.fetchone():
            continue
        if not sufficient(study, counts["clips"], counts["emotions"]):
            continue
        name, native = b.LANGUAGES[lang]
        result.append(
            (
                PUBLIC_CODES[lang],
                "or" if lang == "od" else lang,
                name,
                native,
                study.size,
                study.self_reported,
            )
        )
    return result


@lru_cache
def asset_versions():
    # Studio also imports ballot helpers without packaging the listener UI.
    return {
        "/listen/" + name: hashlib.sha256((UI / name).read_bytes()).hexdigest()[:16]
        for name in get_args(ListenerAsset)
    }


@lru_cache
def template_html(template: str) -> str:
    """Version public files once, before inserting any request-specific content."""
    html = (UI / template).read_text(encoding="utf-8")
    for path, version in asset_versions().items():
        html = html.replace(f'"{path}"', f'"{path}?v={version}"')
    return html


def listener_html(template: str, **fields: str) -> str:
    """Insert trusted application labels and markup into explicit template slots."""
    html = template_html(template)
    return re.sub(r"\{\{(\w+)\}\}", lambda match: fields[match[1]], html)


@app.get("/languages")
def language_picker(request: Request, after: str = ""):
    if request.url.hostname != os.getenv("VOTER_HOST"):
        raise HTTPException(403, CLOSED)
    # Only published aliases can filter discovery. The session gates at join
    # still apply even if someone edits a URL or opens a previous invitation.
    other = after in CODE_LANGUAGE
    status = 200
    heading = "Choose a <em>language</em>"
    lead = (
        "Choose a language you understand well. Self-report rounds start with your "
        "confirmation. Other rounds start with two listening questions."
    )
    try:
        options = public_languages(request.cookies if other else None)
    except Exception:
        status = 503
        options = []
    cards = "".join(
        f'<a class="language" href="/vote?lang={code}">'
        f'<span class="script" lang="{native_lang}">{native if name != native else "Aa"}</span>'
        f'<span class="cardText"><b>{name}</b><small>{size} clips{" · Self-report" if self_reported else ""}</small></span>'
        '<span class="go" aria-hidden="true">→</span></a>'
        for code, native_lang, name, native, size, self_reported in options
        if code != after
    )
    if not cards:
        if other and status == 200:
            heading = "Thanks for <em>listening!</em>"
            lead = "There are no other rounds for you right now."
            message = 'You’re all caught up. More languages will open after review. <a href="/">Back home</a>'
        else:
            lead = (
                "We couldn’t load the open rounds. Please try again."
                if status == 503
                else "There are no open rounds right now. Please check back soon."
            )
            retry = f"/languages?after={after}" if other else "/languages"
            message = f'<a href="{retry}">Refresh</a>'
        cards = f'<p class="empty">{message}</p>'
    html = listener_html("languages.html", heading=heading, lead=lead, rounds=cards)
    return Response(html, status, media_type="text/html")


@app.get("/vote")
def page(lang: str = ""):
    if not lang:
        return RedirectResponse("/languages", status_code=302)
    lang = CODE_LANGUAGE.get(lang, lang)
    if lang not in b.LANGUAGES:
        raise HTTPException(404, CLOSED)
    name, native = b.LANGUAGES[lang]
    native_lang = "or" if lang == "od" else lang
    # Only substitute explicit round fields. First-language choices stay unchanged.
    script = f'<span lang="{native_lang}">{native}</span>'
    html = listener_html(
        "index.html",
        language=lang,
        code=PUBLIC_CODES[lang],
        name=name,
        script=script if native != name else "Aa",
        round_label=f"{name} · {script}" if native != name else name,
    )
    return Response(html, media_type="text/html")


@app.get("/listen/{asset}")
def asset(asset: ListenerAsset):
    return FileResponse(UI / asset)


def cookie_name(cohort):
    # Keep the pool and release type out of browser-visible headers.
    return COOKIE + "-" + b.fingerprint("session:" + cohort)[:24]


def context(request: Request, lang: str = "ta"):
    lang = CODE_LANGUAGE.get(lang, lang)
    with b.measure("config"):
        study, missing = b.configuration(lang)
    paused = missing == ["voting paused"]
    if (missing and not paused) or request.url.hostname != os.environ["VOTER_HOST"]:
        raise HTTPException(403, CLOSED)
    release = os.environ[f"{lang.upper()}_RELEASE"]
    invitation = request.headers.get("x-pilot", "")
    # An invited test uses a separate cookie and cohort, even during a public pause.
    if release == "pilot" or (invitation and (study._managed or b.owner_round(study))):
        key = os.getenv(f"{lang.upper()}_PILOT_KEY", "")
        if len(key) < 24 or not secrets.compare_digest(
            invitation.encode(), key.encode()
        ):
            raise HTTPException(403, CLOSED)
        release = "pilot"
    elif paused:
        raise HTTPException(423, "Your saved answers are safe. Please come back later.")
    cohort = round_key(release, study)
    cookie = cookie_name(cohort)
    sid = b.unpack(request.cookies.get(cookie), cookie, 86400)
    if request.url.path != "/api/state" and not sid:
        raise HTTPException(409, STALE)
    sid = sid or uuid4().hex
    with b.measure("limits"):
        b.limit(request, sid, request.url.path.split("/")[2], lang)
    return sid, cohort, study


def candidates(run, study, sid, cohort, *, only=None, rank=True):
    if only is not None and only not in study.clips:
        return []
    return candidate_cursor(run, study, sid, cohort, only=only, rank=rank).fetchall()


def candidate_cursor(run, study, sid, cohort, *, rank, only=None, counts_only=False):
    # Only completed, cleared responses influence exposure. Pilot and public are separate.
    # A private dry run can use reviewed direct entries without asserting native
    # approval. Only the server creates the cohort after checking the pilot key.
    private = (
        cohort.startswith("pilot-study-") and not study.scene and not study._managed
    )
    owner = b.owner_round(study)
    ids = [only] if only is not None else study.clips
    marks = ",".join("?" for _ in ids)
    # Checking access or availability does not require exposure counts or a shuffle.
    rank = rank and only is None and not counts_only
    exposure = (
        """(select count(*) from votes v join listeners l on l.id=v.listener_id
         where v.clip_id=c.id and l.cohort=? and l.quality_status='cleared'
         and l.passed_check=? and l.completed_at is not null)"""
        if rank
        else "0"
    )
    order = "order by n,random()" if rank else ""
    fields = (
        "count(*) as clips, count(distinct c.intended_emotion) as emotions"
        if counts_only
        else f"c.id,c.intended_emotion,e.sentence,c.duration,c.experiment_id,{exposure} as n"
    )
    return run(
        f"""select {fields}
        from clips c join experiments e on e.id=c.experiment_id
        left join clip_reviews r on r.clip_id=c.id
        left join experiment_details d on d.experiment_id=e.id
        left join study_drafts draft on draft.id=d.draft_id
        where (d.draft_id is null or (draft.revision=d.revision and draft.english_reviewed and draft.native_reviewed))
        and c.id in ({marks}) and e.language=?
        and (e.source='studio' or (e.source='audition' and ? and r.reviewed
            and d.experiment_id is not null and d.draft_id is null
            and not exists (select 1 from review_items blocked where blocked.kind='clip'
              and blocked.target=c.id and blocked.decision='revise')))
        and c.intended_emotion in ('happy','sad','angry','fear','neutral')
        and (d.scene_id is null or (replace(e.sentence,'[','')=e.sentence and replace(e.sentence,'<','')=e.sentence))
        and coalesce(d.scene_id,'')=?
        and ((?='ta' and r.reviewed) or (
          ? and r.reviewed and d.experiment_id is not null and d.draft_id is null
          and not exists (select 1 from review_items withheld where withheld.kind='clip'
            and withheld.target=c.id and withheld.decision='revise')
        ) or exists (
          select 1 from review_items ri where ri.kind='clip' and ri.target=c.id
          and ri.decision='approved' and ri.decided_at=(
            select max(latest.decided_at) from review_items latest
            where latest.target=c.id and latest.kind='clip')))
        and not e.is_mock and c.active and c.status='ready'
        and c.audio_path=c.id || '.wav' and c.duration>0 and c.duration<=30
        and not exists(select 1 from votes where listener_id=? and clip_id=c.id)
        {order}""",
        *((cohort, not study.self_reported) if rank else ()),
        *ids,
        study.language + "-IN",
        private or (owner and (study.self_reported or study.language in ("kn", "ml"))),
        study.scene or "",
        study.language,
        owner or private,
        sid,
    )


def history(run, sid):
    return run(
        """select e.sentence,c.intended_emotion,coalesce(c.duration,0) as duration,c.experiment_id from votes v
      left join clips c on c.id=v.clip_id left join experiments e on e.id=c.experiment_id
      where listener_id=? order by v.created_at""",
        sid,
    ).fetchall()


def choose(run, sid, rows, *, diverse=False, avoid_takes=False, prior=None):
    if prior is None:
        prior = history(run, sid)
    labels = Counter(x["intended_emotion"] for x in prior)
    texts = Counter(x["sentence"] for x in prior)
    long_count = sum(x["duration"] >= 10 for x in prior)

    pairs = Counter((x["sentence"], x["intended_emotion"]) for x in prior)

    batches = {(x["experiment_id"], x["intended_emotion"]) for x in prior}

    def rank(c):
        # SQL randomizes ties. In the new rounds exhaust fresh wordings and
        # performances before replaying a different take of the same prompt.
        if diverse:
            return (
                pairs[c["sentence"], c["intended_emotion"]],
                avoid_takes and (c["experiment_id"], c["intended_emotion"]) in batches,
                texts[c["sentence"]],
                bool(prior and prior[-1]["sentence"] == c["sentence"]),
                c["n"],
                labels[c["intended_emotion"]],
                int(c["duration"] >= 10 and long_count >= 2),
            )
        return (
            c["n"],
            int(c["duration"] >= 10 and long_count >= 2),
            bool(prior and prior[-1]["sentence"] == c["sentence"]),
            labels[c["intended_emotion"]],
            texts[c["sentence"]],
        )

    return min(rows, key=rank)["id"]


def sufficient(study, clips, emotions):
    return clips >= study.size and (bool(study.scene) or emotions >= 2)


def available(run, ctx, *, rank=True):
    sid, cohort, study = ctx
    choices = candidates(run, study, sid, cohort, rank=rank)
    if not sufficient(
        study, len(choices), len({c["intended_emotion"] for c in choices})
    ):
        raise HTTPException(403, CLOSED)
    return choices


def listener(run, ctx, step=None, lock=False):
    sid, cohort, study = ctx
    row = run(
        "select * from listeners where id=?" + (" for update" if lock else ""), sid
    ).fetchone()
    if not row and step is None:
        return None
    if not row or row["study_language"] != study.language or row["cohort"] != cohort:
        raise HTTPException(409, "This session has expired.")
    if step is not None and (step != row["step"] or row["quality_status"] != "pending"):
        raise HTTPException(409, STALE)
    if row["current_clip"] and not candidates(
        run, study, sid, cohort, only=row["current_clip"]
    ):
        raise HTTPException(403, CLOSED)
    return row


def count(run, sid):
    return run("select count(*) as n from votes where listener_id=?", sid).fetchone()[
        "n"
    ]


def whole_clip_session(row):
    # The protocol is fixed at join. Older sessions have no marker, even
    # when resumed on a new deployment. Keep the signed cohort unchanged.
    return json.loads(row["choices"])[0].get("protocol") == 2


def vote_wait(duration):
    return min(1.0, duration / 2)


def current_check(row, study):
    assigned = json.loads(row["choices"])
    for index, item in enumerate(assigned):
        if item["step"] == row["step"]:
            return index, study.checks[item["pick"]], assigned
    raise HTTPException(409, STALE)


def view(run, ctx):
    sid, _, study = ctx
    row = listener(run, ctx, lock=True)
    if not row:
        available(run, ctx, rank=False)
        return dict(
            stage="join",
            total=study.size,
            site=os.environ["TURNSTILE_SITE_KEY"],
            **(
                {"self_reported": b.LANGUAGES[study.language][0]}
                if study.self_reported
                else {}
            ),
        )
    if row["quality_status"] == "excluded":
        return dict(stage="failed")
    if row["completed_at"]:
        return dict(stage="done")
    voting = row["passed_check"] or study.self_reported
    return step_view(row, study, sid, count(run, sid) + 1 if voting else None)


def step_view(row, study, sid, number):
    ticket = b.signing("audio").dumps([b.fingerprint(sid), row["step"]])
    common = dict(step=row["step"], audio="/api/audio/" + ticket, total=study.size)
    if whole_clip_session(row):
        common["protocol"] = 2
    if not study.self_reported and not row["passed_check"]:
        index, item, assigned = current_check(row, study)
        return dict(
            stage="check",
            number=index + 1,
            checks=len(assigned),
            question=b.english_question(item.question),
            kind=item.kind,
            **({"credit": "fleurs"} if item.fleurs else {}),
            **common,
        )
    return dict(stage="vote", number=number, **common)


@app.get("/api/state")
def state(request: Request, response: Response, ctx=Depends(context)):
    cookie = cookie_name(ctx[1])
    if not b.unpack(request.cookies.get(cookie), cookie, 86400):
        response.set_cookie(
            cookie,
            b.signing(cookie).dumps(ctx[0]),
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
    understands: bool = False
    token: str = Field(min_length=1, max_length=2048)


@app.post("/api/join")
def join(data: Join, request: Request, ctx=Depends(context)):
    if not data.consent:
        raise HTTPException(422, "Consent is required.")
    sid, cohort, study = ctx
    if study.self_reported and not data.understands:
        raise HTTPException(422, "Confirm that you understand this language.")
    b.verify(data.token)
    assigned = (
        [dict(step=uuid4().hex, self_reported=True)]
        if study.self_reported
        else study.draw_checks()
    )
    if not study.scene:
        assigned[0]["protocol"] = 2
    with b.transaction() as run:
        clips = available(run, ctx, rank=study.self_reported)
        if not run(
            """insert into listeners(id,study_language,cohort,nickname,first_language,
            device,voice_professional,created_at,challenge_hash,step,choices)
            values(?,?,?,?,?,?,?,?,?,?,?) on conflict do nothing""",
            sid,
            study.language,
            cohort,
            data.nickname,
            data.first_language,
            data.device,
            data.voice_professional,
            time(),
            b.fingerprint(data.token),
            assigned[0]["step"],
            json.dumps(assigned),
        ).rowcount:
            raise HTTPException(409, STALE)
        if study.self_reported:
            row = run(
                "update listeners set current_clip=? where id=? returning *",
                choose(run, sid, clips, diverse=True, prior=[]),
                sid,
            ).fetchone()
            state = step_view(row, study, sid, 1)
            identifier = row["current_clip"]
        else:
            state = view(run, ctx)
            identifier = study.checks[assigned[0]["pick"]].recording
    return inline_or_ticket(request, ctx, state, identifier)


@app.get("/api/audio/{ticket}")
def audio(ticket: str, request: Request, ctx=Depends(context)):
    sid, _, study = ctx
    pair = b.unpack(ticket, "audio", 120)
    if not pair or pair[0] != b.fingerprint(sid):
        raise HTTPException(409, STALE)
    with b.transaction() as run:
        row = listener(run, ctx, pair[1])
    identifier = (
        row["current_clip"]
        if row["passed_check"] or study.self_reported
        else current_check(row, study)[1].recording
    )
    return deliver(request, ctx, pair[1], identifier)


def deliver(request, ctx, step, identifier, state=None):
    # Do not hold the listener lock or a pool connection during storage I/O.
    sid, _, _ = ctx
    try:
        raw, duration = b.recording(identifier)
    except Exception:
        if state is None:
            raise
        # The vote is already committed. The regular ticket is still valid.
        return state
    with b.measure("encode"):
        raw, mime = b.transport_audio(
            raw, request.headers.get("X-Audio-Format") == "flac"
        )
    with b.measure("delivery"), b.transaction() as run:
        listener(run, ctx, step, lock=True)
        run(
            "update listeners set delivered_at=coalesce(delivered_at,?), duration=? where id=?",
            time(),
            duration,
            sid,
        )
    headers = {"X-Ballot-State": json.dumps(state)} if state else {}
    return Response(raw, media_type=mime, headers=headers)


class Answer(BaseModel, extra="forbid", strict=True):
    step: b.Identifier


class Check(Answer):
    response: str = Field(min_length=1, max_length=32)


class Vote(Answer):
    emotion: Literal["happy", "sad", "angry", "fear", "neutral", "unsure"]
    robotic: bool = False
    wrong_word: bool = False


@app.post("/api/check")
def check(data: Check, request: Request, ctx=Depends(context)):
    return advance(data, ctx, request)


@app.post("/api/vote")
def vote(data: Vote, request: Request, ctx=Depends(context)):
    return advance(data, ctx, request)


def advance(data, ctx, request):
    with b.measure("assignment"), b.transaction() as run:
        result = save_step(run, data, ctx, request)
    if isinstance(result, tuple):
        state, identifier = result
        return inline_or_ticket(request, ctx, state, identifier)
    return result


def save_step(run, data, ctx, request):
    sid, cohort, study = ctx
    row = listener(run, ctx, data.step, lock=True)
    if bool(row["passed_check"] or study.self_reported) != isinstance(data, Vote):
        raise HTTPException(409, STALE)
    now = time()
    whole_clip = whole_clip_session(row)
    early_vote = whole_clip and isinstance(data, Vote)
    duration = row["duration"]
    if (
        row["delivered_at"] is None
        or not duration
        or now - row["delivered_at"]
        < (vote_wait(duration) if early_vote else duration * 0.95)
    ):
        run("update listeners set early_attempts=early_attempts+1 where id=?", sid)
        detail = (
            "Listen a little longer before submitting."
            if early_vote
            else "Listen to the full recording first."
        )
        return JSONResponse({"detail": detail}, 425)
    if isinstance(data, Check):
        index, item, assigned = current_check(row, study)
        try:
            response = b.normalize_answer(data.response, item.kind)
        except ValueError:
            raise HTTPException(422, "Check the answer format and try again.") from None
        missed = row["reason"] == "comprehension" or response != item.answer
        if index + 1 < len(assigned):
            # Rotate the ticket even on a miss. Never reveal which question failed.
            run(
                """update listeners set step=?,reason=?,delivered_at=null,duration=null
                where id=?""",
                assigned[index + 1]["step"],
                "comprehension" if missed else None,
                sid,
            )
            return view(run, ctx), study.checks[assigned[index + 1]["pick"]].recording
        if missed:
            b.record_failure(run, request, study.language)
            run(
                "update listeners set quality_status='excluded',reason='comprehension' where id=?",
                sid,
            )
            return dict(stage="failed")
        clips = available(run, ctx)
        prior = []
        number = 1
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
        prior = history(run, sid)
        number = len(prior) + 1
        if number > study.size:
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
    assigned = run(
        """update listeners set passed_check=?,current_clip=?,step=?,
        delivered_at=null,duration=null where id=? returning *""",
        not study.self_reported,
        choose(
            run,
            sid,
            clips,
            diverse=not study.scene
            and (whole_clip or study.language in ("te", "ml", "kn")),
            avoid_takes=whole_clip,
            prior=prior,
        ),
        uuid4().hex,
        sid,
    ).fetchone()
    state = step_view(assigned, study, sid, number)
    return state, assigned["current_clip"]


def inline_or_ticket(request, ctx, state, identifier):
    sid, _, study = ctx
    # Only the committed current assignment may travel with the response.
    # Legacy clients and non-study sessions retain ticket-based loading.
    if state.get("protocol") == 2 and request.headers.get("X-Playback") == "inline":
        try:
            with b.measure("limits"):
                b.limit(request, sid, "audio", study.language)
        except HTTPException:
            # Return the saved step, never audio, when the audio limit is hit.
            return state
        return deliver(request, ctx, state["step"], identifier, state)
    return state


@app.get("/review")
def review_page():
    return HTMLResponse(template_html("review.html"))


@app.get("/listen-review.js")
def review_script():
    return FileResponse(UI / "review.js")


@app.post("/api/review")
def gateway(request: Request, body: dict):
    import hashlib
    import re

    import httpx

    binding = os.getenv("REVIEW_URL")
    key = os.getenv("VOTER_SECRET", "")
    token = request.headers.get("x-invitation", "")
    if (
        not binding
        or len(key) < 32
        or request.url.hostname != os.getenv("VOTER_HOST")
        or os.getenv("VOTER_DB_ROTATED") != "yes"
        or os.getenv("REVIEW_ENABLED") != "yes"
        or not re.fullmatch(r"[a-zA-Z0-9_-]{43}", token)
    ):
        raise HTTPException(403, "Review unavailable.")
    b.limit(request, b.fingerprint(token), "review")
    result = httpx.post(
        binding.rstrip("/") + "/check",
        json=body,
        headers={
            "X-Invitation": token,
            "X-Service": hashlib.sha256(("review:" + key).encode()).hexdigest(),
        },
        timeout=12,
    )
    if not result.is_success:
        raise HTTPException(result.status_code, "Invitation or item unavailable.")
    data = result.json()
    if "audio" in data:
        raw, _ = b.recording(data["audio"])
        return Response(raw, media_type="audio/wav")
    return data


@app.get("/language-review")
def listening_page():
    return HTMLResponse(template_html("listening.html"))


@app.get("/language-review.js")
def listening_script():
    return FileResponse(UI / "listening.js")


@app.post("/api/language-review")
def listening_gateway(request: Request, body: dict):
    """Only this gateway can acknowledge delivery after the signed object is read."""
    import hashlib
    import re

    import httpx

    binding = os.getenv("REVIEW_URL")
    key = os.getenv("VOTER_SECRET", "")
    token = request.headers.get("x-invitation", "")
    if (
        not binding
        or len(key) < 32
        or request.url.hostname != os.getenv("VOTER_HOST")
        or os.getenv("VOTER_DB_ROTATED") != "yes"
        or not re.fullmatch(r"[a-zA-Z0-9_-]{43}", token)
        or body.get("operation") not in ("state", "audio", "answer")
    ):
        raise HTTPException(403, "Review unavailable.")
    b.limit(request, b.fingerprint(token), "review")

    def call(payload):
        result = httpx.post(
            binding.rstrip("/") + "/listening",
            json=payload,
            timeout=12,
            headers={
                "X-Invitation": token,
                "X-Service": hashlib.sha256(("listening:" + key).encode()).hexdigest(),
            },
        )
        if not result.is_success:
            raise HTTPException(result.status_code, "Review unavailable.")
        return result.json()

    data = call(body)
    if body["operation"] == "audio":
        raw, _ = b.recording(data["audio"])
        if hashlib.sha256(raw).hexdigest() != data["sha256"]:
            raise HTTPException(503, "Audio unavailable.")
        call({"operation": "delivered", "position": body["position"]})
        return Response(raw, media_type="audio/wav")
    if data.get("done"):
        return {"done": True}
    name, native = b.LANGUAGES[data["language"]]
    return dict(
        language=data["language"],
        name=name,
        native=native,
        question=b.english_question(data["question"]),
        position=data["position"],
        total=data["total"],
    )
