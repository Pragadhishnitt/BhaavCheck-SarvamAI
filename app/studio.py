import base64
import json
import os
import re
import time
import unicodedata
from datetime import datetime, timezone
from difflib import SequenceMatcher
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, Field

from app import lab, store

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


class Experiment(BaseModel):
    sentence: str = Field(min_length=1, max_length=500)
    language: str = "ta-IN"
    voice: str
    emotions: list[str] = Field(min_length=1, max_length=5)
    takes: int = Field(default=3, ge=1, le=5)
    live: bool = False
    confirm_calls: int = 0


def create(data, source="studio", imported=None):
    if data.voice not in voices(data.language) or len(set(data.emotions)) != len(
        data.emotions
    ):
        raise HTTPException(422, "Check voice or repeated emotions.")
    if (
        data.live
        and imported is None
        and (
            not enabled("TTS")
            or data.confirm_calls != len(data.emotions) * data.takes
            or not lab.MODEL
        )
    ):
        raise HTTPException(
            403, "Live generation disabled or call count not confirmed."
        )
    try:
        prompts = {
            e: lab.prompt(data.sentence, e, data.language) for e in data.emotions
        }
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    eid = uuid4().hex if imported is None else source
    with store.connection() as db:
        if (
            imported is not None
            and store.execute(
                db, "select id from experiments where id=?", eid
            ).fetchone()
        ):
            return eid
        store.execute(
            db,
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
        for e, (_, tagged) in prompts.items():
            for n in range(1, data.takes + 1):
                cid = uuid4().hex
                store.execute(
                    db,
                    """insert into clips(id,experiment_id,intended_emotion,take_no,
                    tagged_text,char_count,model,sdk_version,status,active)
                    values(?,?,?,?,?,?,?,?,?,?)""",
                    cid,
                    eid,
                    e,
                    n,
                    tagged,
                    len(tagged),
                    lab.PUBLIC_MODEL if data.live else "Mock",
                    lab.version("sarvamai"),
                    "queued",
                    True,
                )
                if imported is not None:
                    row, raw = imported[n - 1]
                    path = store.put(cid, raw)
                    store.execute(
                        db,
                        """update clips set status='ready', audio_path=?,duration=?,
                       latency_ms=?,request_id=?,warnings=? where id=?""",
                        path,
                        lab.inspect_audio(raw),
                        row["latency_ms"],
                        row["request_id"],
                        json.dumps(row["warnings"]),
                        cid,
                    )
    return eid


def voices(lang):
    if lang not in lab.LANGUAGES:
        return []
    return list(
        dict.fromkeys(
            [lab.LANGUAGES[lang]["voice"]]
            + [
                v.strip()
                for v in os.getenv("STUDIO_EXTRA_VOICES", "").split(",")
                if v.strip()
            ]
        )
    )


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


SELECT = """select c.*,e.sentence,e.language,e.voice,e.is_mock,e.created_at,e.source,
 r.flags,r.notes,r.reviewed from clips c join experiments e on c.experiment_id=e.id
 left join clip_reviews r on c.id=r.clip_id """


def one(cid):
    rows = store.rows(SELECT + "where c.id=?", cid)
    if not rows:
        raise HTTPException(404, "Clip unavailable.")
    return rows[0]


def library():
    rows = store.rows(
        SELECT + "order by e.created_at desc,c.intended_emotion,c.take_no"
    )
    for r in rows:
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


def generate(cid, paid):
    r = one(cid)
    if not r["is_mock"] and (not enabled("TTS") or not paid or r["source"] != "studio"):
        raise HTTPException(403, "Live generation requires confirmation.")
    if not store.write(
        "update clips set status='generating' where id=? and status in ('queued','failed')",
        cid,
    ):
        raise HTTPException(409, "Already started.")
    start = time.monotonic()
    history = json.loads(r["history"])
    meta = {"attempts": 0, "started": now()}
    try:
        warnings, request_id = [], None
        if r["is_mock"]:
            raw = lab.placeholder(r["take_no"])
        else:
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
        err = f"Generation or storage failed ({getattr(exc, 'status_code', type(exc).__name__)})."
        path = duration = None
    ms = round((time.monotonic() - start) * 1000)
    history.append(dict(meta, latency_ms=ms, error=err, request_id=request_id))
    store.write(
        """update clips set status=?,error=?,audio_path=?,duration=?,latency_ms=?,
              request_id=?,warnings=?,history=? where id=?""",
        "failed" if err else "ready",
        err,
        path,
        duration,
        ms,
        request_id,
        json.dumps(warnings),
        json.dumps(history),
        cid,
    )
    return {"error": err}


def transcribe(cid, paid):
    r = one(cid)
    if r["status"] != "ready" or r["duration"] > 30:
        raise HTTPException(422, "Choose a ready clip up to 30 seconds.")
    if not r["is_mock"] and (not paid or not enabled("STT")):
        raise HTTPException(403, "Live transcription disabled or not confirmed.")
    try:
        if r["is_mock"]:
            tokens = words(r["sentence"])
            text = (
                " ".join(tokens[:-1] or tokens) if r["take_no"] == 2 else r["sentence"]
            )
            if r["take_no"] == 3:
                text += " ஆ"
        else:
            client = lab.SarvamAI(
                api_subscription_key=os.environ["SARVAM_API_KEY"], timeout=90
            )
            text = client.speech_to_text.transcribe(
                file=("clip.wav", store.get(cid), "audio/wav"),
                model="saaras:v4",
                mode="verbatim",
                language_code=r["language"],
                request_options={"max_retries": 0},
            ).transcript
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
    return {"error": None}
