"""Validate speech plans, queue experiments and process individual paid takes."""

import base64
import json
import math
import os
import re
import time
import unicodedata
from contextlib import nullcontext
from datetime import datetime, timezone
from difflib import SequenceMatcher
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, Field

from app import lab, store
from app.voices import voices

FLAGS = [
    "Missing word",
    "Extra word",
    "Unexpected sound",
    "Pronunciation issue",
    "Robotic delivery",
    "Weak emotion",
    "Audio artifact",
]


def now():
    return datetime.now(timezone.utc).isoformat()


def enabled(feature):
    return (
        os.getenv("STUDIO_LIVE_" + feature, "").lower() == "true"
        and os.getenv("MOCK_SARVAM", "true").lower() == "false"
        and bool(os.getenv("SARVAM_API_KEY"))
    )


def clean(value):
    if not isinstance(value, str):
        return value
    for token in [
        lab.MODEL,
        os.getenv("SARVAM_API_KEY"),
        os.getenv("SUPABASE_SERVICE_KEY"),
    ]:
        if token:
            pattern = (
                r"[\s:_-]+".join(map(re.escape, re.split(r"[\s:_-]+", token)))
                if token == lab.MODEL
                else re.escape(token)
            )
            value = re.sub(
                pattern,
                lab.PUBLIC_MODEL if token == lab.MODEL else "[hidden]",
                value,
                flags=re.I,
            )
    return value


def words(s):
    s = re.sub(r"<[^>]*>", "", unicodedata.normalize("NFC", s))
    for marker in lab.SOUNDS:
        s = s.replace(marker, " ")
    return "".join(
        " " if unicodedata.category(c).startswith("P") else c for c in s
    ).split()


def compare(text, transcript):
    a, b = words(text), words(transcript)
    missing, extra = [], []
    for tag, i, j, x, y in SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if tag != "equal":
            missing.extend(a[i:j])
            extra.extend(b[x:y])
    return {"missing": missing, "extra": extra}


class Wording(BaseModel, extra="forbid"):
    sentence: str = Field(min_length=1, max_length=500)
    language: str = "ta-IN"
    per_sentence: bool = False
    takes: int = Field(default=3, ge=1, le=5)
    live: bool = False
    confirm_calls: int = 0
    draft_id: str | None = None
    draft_revision: int | None = Field(default=None, ge=1)
    pair_group: str | None = Field(default=None, max_length=64)


class Experiment(Wording):
    voice: str
    emotions: list[str] = Field(min_length=1, max_length=5)
    scene_id: str | None = None
    line_order: int | None = Field(default=None, ge=1, le=100)
    speaker: str | None = Field(default=None, max_length=60)


class Comparison(Wording):
    # Each selected emotion gets an equal number of takes for both speakers.
    pairs: dict[str, tuple[str, str]] = Field(min_length=1, max_length=5)


def compare_voices(data: Comparison):
    groups = {}
    if not data.live or data.confirm_calls != 2 * len(data.pairs) * data.takes:
        raise HTTPException(422, "Confirm the exact call count for both voices.")
    allowed = voices(data.language)
    for emotion, pair in data.pairs.items():
        if (
            emotion not in lab.EMOTIONS
            or pair[0] == pair[1]
            or any(v not in allowed for v in pair)
        ):
            raise HTTPException(
                422, "Choose two different voices in the study language."
            )
        for voice in pair:
            groups.setdefault(voice, []).append(emotion)
    common = data.model_dump(exclude={"pairs", "confirm_calls"})
    comparison = uuid4().hex
    # Use the existing per-voice experiment schema, committing the whole plan once.
    with store.connection() as db:
        return [
            create(
                Experiment(
                    **common,
                    voice=v,
                    emotions=labels,
                    confirm_calls=len(labels) * data.takes,
                ),
                db=db,
                comparison=comparison,
            )
            for v, labels in groups.items()
        ]


# Private synthesis accepts a current owner comparison. A specific revision
# request still needs attention. Voter eligibility separately requires native approval.
CHANGES_REQUESTED = """(not d.native_reviewed and exists (
    select 1 from review_items i where i.kind='draft' and i.target=d.id
    and i.revision=d.revision and i.decision='revise'
))"""
DRAFT_STATUS = f"""d.native_reviewed, {CHANGES_REQUESTED} as needs_changes,
    (d.english_reviewed and trim(d.back_translation)<>'') as english_reviewed"""


def check_translation(row, status):
    if not row or not row["english_reviewed"]:
        raise HTTPException(
            status, "Approve the current English comparison in Languages."
        )
    if row["needs_changes"]:
        raise HTTPException(
            status, "A reviewer requested changes. Edit the wording in Languages."
        )


def create(
    data,
    source="studio",
    imported=None,
    *,
    db=None,
    comparison=None,
    audition_voices=(),
):
    if not data.live:
        raise HTTPException(422, "Studio only accepts confirmed live batches.")
    # Only the private batch runner can supply explicit audition pairs.
    if source == "audition":
        if (
            imported is not None
            or data.scene_id
            or data.draft_id
            or (data.language, data.voice) not in audition_voices
        ):
            raise HTTPException(422, "Unapproved audition pair.")
        allowed = [data.voice]
    else:
        allowed = voices(data.language)
    if data.voice not in allowed or len(set(data.emotions)) != len(data.emotions):
        raise HTTPException(422, "Check voice or repeated emotions.")
    if imported is None and (
        not enabled("TTS")
        or data.confirm_calls != len(data.emotions) * data.takes
        or not lab.MODEL
    ):
        raise HTTPException(
            403, "Live generation disabled or call count not confirmed."
        )
    try:
        prompts = {
            e: lab.prompt(
                data.sentence,
                e,
                data.language,
                scene=bool(data.scene_id),
                per_sentence=data.per_sentence,
            )
            for e in data.emotions
        }
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    eid = uuid4().hex if imported is None else source
    with store.connection() if db is None else nullcontext(db) as connection:
        if (
            imported is not None
            and store.execute(
                connection, "select id from experiments where id=?", eid
            ).fetchone()
        ):
            return eid
        store.execute(
            connection,
            "insert into experiments values(?,?,?,?,?,?,?,?,?)",
            eid,
            now(),
            next(iter(prompts.values()))[0],
            data.language,
            data.voice,
            json.dumps(data.emotions),
            data.takes,
            not data.live,
            source,
        )
        from app.research import sentences

        wording = next(iter(prompts.values()))[0]
        revision = None
        if data.draft_id:
            draft = store.execute(
                connection,
                f"""select d.revision,d.wording,{DRAFT_STATUS}
                from study_drafts d where d.id=? and d.language=?""",
                data.draft_id,
                data.language,
            ).fetchone()
            check_translation(draft, 422)
            if (
                data.draft_revision is not None
                and data.draft_revision != draft["revision"]
            ) or unicodedata.normalize("NFC", draft["wording"].strip()) != wording:
                raise HTTPException(
                    422, "This translation changed. Reopen it in Languages."
                )
            revision = draft["revision"]
        elif store.execute(
            connection,
            "select 1 from study_drafts where language=? and wording=?",
            data.language,
            wording,
        ).fetchone():
            raise HTTPException(422, "Use the approved version from Languages.")
        if data.scene_id and (
            not data.line_order
            or not data.speaker
            or len(data.emotions) != 1
            or not store.execute(
                connection,
                "select 1 from scenes where id=? and language=?",
                data.scene_id,
                data.language,
            ).fetchone()
        ):
            raise HTTPException(422, "Check the scene, voice and line order.")
        settings = json.dumps(
            dict(
                voice=data.voice,
                language=data.language,
                takes=data.takes,
                emotions=data.emotions,
                codec="wav",
                per_sentence=data.per_sentence,
                comparison=comparison,
            )
        )
        store.execute(
            connection,
            """insert into experiment_details(experiment_id,draft_id,revision,pair_group,scene_id,
            line_order,speaker,sentence_count,settings) values(?,?,?,?,?,?,?,?,?)""",
            eid,
            data.draft_id,
            revision,
            data.pair_group or None,
            data.scene_id,
            data.line_order,
            data.speaker,
            sentences(wording),
            settings,
        )
        pending = []
        for e, (_, tagged) in prompts.items():
            for n in range(1, data.takes + 1):
                cid = uuid4().hex
                sql = """insert into clips(id,experiment_id,intended_emotion,take_no,
                    tagged_text,char_count,model,sdk_version,status,active)
                    values(?,?,?,?,?,?,?,?,?,?)"""
                args = (
                    cid,
                    eid,
                    e,
                    n,
                    tagged,
                    len(tagged),
                    lab.PUBLIC_MODEL,
                    lab.version("sarvamai"),
                    "queued",
                    True,
                )
                if imported is None:
                    pending.append(args)
                    continue
                store.execute(connection, sql, *args)
                row, raw = imported[n - 1]
                path = store.put(cid, raw)
                store.execute(
                    connection,
                    """update clips set status='ready', audio_path=?,duration=?,
                   latency_ms=?,request_id=?,warnings=? where id=?""",
                    path,
                    lab.inspect_audio(raw),
                    row["latency_ms"],
                    row["request_id"],
                    json.dumps(row["warnings"]),
                    cid,
                )
        if pending:
            cursor = connection.cursor()
            cursor.executemany(sql.replace("?", "%s") if store.REMOTE else sql, pending)
    return eid


def import_local():
    if store.REMOTE:
        raise HTTPException(403, "Local imports are disabled on hosted storage.")
    root = lab.DATA / "live"
    folder = root / json.loads((root / "latest.json").read_text())
    batch = json.loads((folder / "manifest.json").read_text())
    clips = [
        (r, (folder / (r["id"] + ".wav")).read_bytes())
        for r in batch["takes"]
        if not r["error"]
    ]
    if not clips or batch["is_mock"]:
        raise HTTPException(422, "No live takes available.")
    return create(
        Experiment(
            sentence=batch["text"],
            voice=batch["settings"]["speaker"],
            emotions=[batch["intended_emotion"]],
            takes=len(clips),
            live=True,
        ),
        folder.name,
        clips,
    )


SELECT = f"""select c.*,e.sentence,e.language,e.voice,e.is_mock,e.created_at,e.source,
 x.scene_id,x.line_order,x.speaker,x.draft_id,x.revision as draft_revision,
 x.pair_group,x.sentence_count,x.settings,r.flags,r.notes,r.reviewed,{DRAFT_STATUS}
 from clips c join experiments e on c.experiment_id=e.id
 left join experiment_details x on x.experiment_id=e.id
 left join study_drafts d on d.id=x.draft_id and d.revision=x.revision and d.language=e.language
 left join clip_reviews r on c.id=r.clip_id """


def one(cid):
    rows = store.rows(SELECT + "where c.id=?", cid)
    if not rows:
        raise HTTPException(404, "Clip unavailable.")
    return rows[0]


# Never fetch tagged text, storage paths or raw attempt history for the browser.
LIBRARY_SELECT = SELECT.replace(
    "c.*",
    """c.id,c.experiment_id,c.intended_emotion,c.take_no,
 c.char_count,c.model,c.sdk_version,c.status,c.active,c.duration,c.latency_ms,c.request_id,
 c.warnings,c.error,c.transcript,c.stt_error,c.missing_words_flag""",
)
LIBRARY_ORDER = "order by e.created_at desc,c.intended_emotion,c.take_no"
LIBRARY_QUERY = LIBRARY_SELECT + "where not e.is_mock " + LIBRARY_ORDER


def batch_clips(experiment_ids: list[str]):
    """Load one generation plan in one query, preserving speaker or script order."""
    if not experiment_ids:
        return []
    placeholders = ",".join("?" for _ in experiment_ids)
    rows = store.rows(
        LIBRARY_SELECT
        + f"where not e.is_mock and e.id in ({placeholders}) "
        + LIBRARY_ORDER,
        *experiment_ids,
    )
    order = {eid: index for index, eid in enumerate(experiment_ids)}
    rows.sort(key=lambda row: order[row["experiment_id"]])
    return library_rows(rows)


def library(eid=None):
    if eid:
        return batch_clips([eid])
    return library_rows(store.rows(LIBRARY_QUERY))


def library_rows(rows):
    for r in rows:
        settings = json.loads(r.pop("settings") or "{}")
        r["per_sentence"] = settings.get("per_sentence", False)
        r["comparison"] = settings.get("comparison")
        for field in ("flags", "warnings"):
            r[field] = json.loads(r[field] or "[]")
        r.update(
            compare(r["sentence"], r["transcript"])
            if r["transcript"]
            else {"missing": [], "extra": []}
        )
        for key in ("tagged_text", "audio_path", "history"):
            r.pop(key, None)
    return json.loads(clean(json.dumps(rows, ensure_ascii=False)))


def generate(cid, paid, *, audition_voices=()):
    r = one(cid)
    if audition_voices:
        permitted = (
            r["source"] == "audition"
            and (r["language"], r["voice"]) in audition_voices
            and r["status"] == "queued"
            and not json.loads(r["history"])
        )
    else:
        permitted = r["source"] == "studio"
    if r["is_mock"] or not lab.MODEL or not enabled("TTS") or not paid or not permitted:
        raise HTTPException(403, "Live generation requires confirmation.")
    if r["draft_id"]:
        check_translation(r, 409)
    history = json.loads(r["history"])
    if history:
        wait = math.ceil(history[-1].get("retry_at", 0) - time.time())
        if wait > 0:
            raise HTTPException(
                429,
                f"Wait {wait} seconds before retrying.",
                headers={"Retry-After": str(wait)},
            )
    if not store.write(
        "update clips set status='generating' where id=? and status in ('queued','failed') and history=?",
        cid,
        r["history"],
    ):
        raise HTTPException(409, "Already started.")
    start = time.monotonic()
    meta = {"attempts": 0, "started": now()}
    warnings, request_id = [], None
    try:
        client = lab.SarvamAI(
            api_subscription_key=os.environ["SARVAM_API_KEY"], timeout=90
        )
        result = lab.convert(
            client,
            dict(
                text=r["tagged_text"],
                language_code=r["language"],
                speaker=r["voice"],
                model=lab.MODEL,
                output_audio_codec="wav",
            ),
            meta,
            first=True,
        )
        warnings, request_id = result.warnings or [], result.request_id
        raw = base64.b64decode(result.audios[0], validate=True)
        duration = lab.inspect_audio(raw)
        path = store.put(cid, raw)
        err = None
    except Exception as exc:
        status = getattr(exc, "status_code", None)
        err = {
            400: "400 · Check text length, spoken words, voice, language and settings.",
            403: "403 · Check the speech API key and access.",
            422: "422 · Confirm speech access for this account with Sarvam.",
        }.get(
            status, "Generation or storage failed. Check the request before retrying."
        )
        if request_id:
            err = "Speech returned but saving failed. A retry may cost another call."
        elif status in (429, 503, 504):
            delay = math.ceil(
                lab.retry_delay(getattr(exc, "headers", None) or {}, len(history))
            )
            meta["retry_at"] = time.time() + delay
            err = f"{status} · Service busy. Wait {delay} seconds before retrying, or shorten the line."
        path = duration = None
    ms = round((time.monotonic() - start) * 1000)
    history.append(
        dict(
            meta,
            latency_ms=ms,
            error=err,
            request_id=request_id,
            warnings=[clean(w) for w in warnings],
        )
    )
    store.write(
        """update clips set status=?,error=?,audio_path=?,duration=?,latency_ms=?,
              request_id=?,warnings=?,history=? where id=?""",
        "failed" if err else "ready",
        err,
        path,
        duration,
        ms,
        request_id,
        clean(json.dumps(warnings)),
        json.dumps(history),
        cid,
    )
    return {
        "error": err,
        "duration": duration,
        "latency_ms": ms,
        "request_id": clean(request_id),
        "warnings": [clean(w) for w in warnings],
    }


def transcribe(cid, paid):
    r = one(cid)
    if r["status"] != "ready" or r["duration"] > 30:
        raise HTTPException(422, "Choose a ready clip up to 30 seconds.")
    if r["is_mock"] or not paid or not enabled("STT"):
        raise HTTPException(403, "Live transcription disabled or not confirmed.")
    try:
        client = lab.SarvamAI(
            api_subscription_key=os.environ["SARVAM_API_KEY"], timeout=90
        )
        started = time.monotonic()
        response = client.speech_to_text.transcribe(
            file=("clip.wav", store.get(cid), "audio/wav"),
            model="saaras:v4",
            mode="verbatim",
            language_code=r["language"],
            request_options={"max_retries": 0},
        )
        text = response.transcript
        store.write(
            "insert into product_requests values(?,?,?,?,?,?,?)",
            uuid4().hex,
            "STT",
            cid,
            getattr(response, "request_id", None),
            now(),
            round((time.monotonic() - started) * 1000),
            True,
        )
        if not text.strip():
            raise ValueError()
    except Exception:
        store.write(
            "update clips set stt_error=? where id=?", "Transcription failed.", cid
        )
        return {"error": "Transcription failed."}
    store.write(
        "update clips set transcript=?,stt_error=null,missing_words_flag=? where id=?",
        text,
        bool(compare(r["sentence"], text)["missing"]),
        cid,
    )
    text = clean(text)
    return {"error": None, "transcript": text, **compare(r["sentence"], text)}
