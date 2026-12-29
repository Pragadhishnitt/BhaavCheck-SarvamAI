"""Private studio operations for translation, text checks and native review."""

import base64
import hashlib
import io
import json
import os
import re
import secrets
import time
import unicodedata
import wave
from typing import Literal
from uuid import uuid4

import segno
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, StrictBool

from app import lab, store, studio
from voter.ballot import (
    LANGUAGES,
    SELF_REPORT_LANGUAGES,
    ListeningCheck,
    Question,
    RoundSize,
    Study,
    normalize_answer,
    owner_round,
    round_digest,
)

router = APIRouter()


def require(ok, message="Check the selected language or item."):
    if not ok:
        raise HTTPException(422, message)


def one(sql, *args):
    rows = store.rows(sql, *args)
    if not rows:
        raise HTTPException(404, "Item unavailable.")
    return rows[0]


def call(product, target, invoke, *, raw=False):
    require(studio.enabled(product), "Enable this product in the local studio first.")
    start = time.monotonic()
    result = None
    header_id = None
    try:
        response = invoke(
            lab.SarvamAI(api_subscription_key=os.environ["SARVAM_API_KEY"], timeout=90)
        )
        if raw:
            # Successful Prism bodies can omit the provider's trace identifier.
            header_id = response.headers.get("x-request-id") or response.headers.get(
                "x-sarvam-request-id"
            )
            result = response.data
        else:
            result = response
        return result
    except Exception:
        raise HTTPException(
            502, "Provider request failed. Check access and credits before retrying."
        ) from None
    finally:
        rid = (
            getattr(result, "request_id", None)
            or getattr(result, "id", None)
            or header_id
        )
        store.write(
            "insert into product_requests values(?,?,?,?,?,?,?)",
            uuid4().hex,
            product,
            target,
            studio.clean(str(rid)) if rid else None,
            studio.now(),
            round((time.monotonic() - start) * 1000),
            result is not None,
        )


def translate(text, source, target, key):
    r = call(
        "MAYURA",
        key,
        lambda client: client.text.translate(
            input=text,
            source_language_code=source,
            target_language_code=target,
            model="mayura:v1",
            request_options={"max_retries": 0},
        ),
    )
    require(r.translated_text.strip(), "Empty translation. Retry only this step.")
    return studio.clean(r.translated_text.strip())


class Source(BaseModel):
    original: str = Field(min_length=1, max_length=500)
    language: str
    confirm_calls: int = 0


@router.post("/sources")
def source(data: Source):
    key = uuid4().hex
    require(data.language in lab.LANGUAGES)
    require(data.original.strip() and not any(c in data.original for c in "<>\n\r"))
    needs_reference = data.language != "en-IN"
    require(
        data.confirm_calls == int(needs_reference),
        "Confirm the English reference call.",
    )
    reference = data.original
    if needs_reference:
        lo, hi = lab.LANGUAGES[data.language]["range"]
        require(
            any(lo <= x <= hi and x.isalpha() for x in data.original),
            "Check that the text uses the selected source language’s script.",
        )
        reference = translate(data.original, data.language, "en-IN", key)
    store.write(
        """insert into study_sources(id,original,language,reference_text,confirmed,created_at)
        values(?,?,?,?,?,?)""",
        key,
        data.original,
        data.language,
        reference,
        data.language == "en-IN",
        studio.now(),
    )
    return {"id": key}


class Change(BaseModel):
    value: str = Field(min_length=1, max_length=1200)
    revision: int
    confirmed: bool = False


@router.put("/sources/{key}")
def reference(key: str, data: Change):
    require(data.value.strip() and data.confirmed)
    with store.connection() as db:
        row = store.execute(
            db,
            "select * from study_sources where id=? and revision=?",
            key,
            data.revision,
        ).fetchone()
        require(row, "Reload the current reference.")
        changed = data.value != row["reference_text"]
        require(
            store.execute(
                db,
                """update study_sources set reference_text=?,confirmed=true,revision=revision+?
            where id=? and revision=?""",
                data.value,
                int(changed),
                key,
                data.revision,
            ).rowcount
        )
        if changed:
            store.execute(
                db,
                """update study_drafts set revision=revision+1,english_reviewed=false,native_reviewed=false
                where group_id=?""",
                key,
            )
            store.execute(
                db,
                """insert into study_versions select id,revision,wording,?,back_translation
                from study_drafts where group_id=?""",
                data.value,
                key,
            )
    return {}


class Targets(BaseModel):
    languages: list[str] = Field(min_length=1, max_length=10)
    confirm_calls: int
    revision: int


def plan(group, langs):
    require(
        len(set(langs)) == len(langs)
        and all(
            x in lab.LANGUAGES and x not in (group["language"], "en-IN") for x in langs
        )
    )
    existing = {
        r["language"]: r
        for r in store.rows("select * from study_drafts where group_id=?", group["id"])
    }
    return {
        x: (0 if existing[x]["back_translation"] else 1) if x in existing else 2
        for x in langs
    }


@router.post("/sources/{key}/translate")
def drafts(key: str, data: Targets):
    group = one("select * from study_sources where id=?", key)
    require(
        group["confirmed"] and group["revision"] == data.revision,
        "Review the current reference first.",
    )
    counts = plan(group, data.languages)
    require(
        sum(counts.values()) == data.confirm_calls,
        "Translation counts changed. Refresh before spending credits.",
    )
    failed = []
    for lang, n in counts.items():
        if not n:
            continue
        try:
            if n == 2:
                did = uuid4().hex
                wording = unicodedata.normalize(
                    "NFC", translate(group["reference_text"], "en-IN", lang, did)
                )
                require(not any(c in wording for c in "<>\r\n"))
                with store.connection() as db:
                    require(
                        store.execute(
                            db,
                            """insert into study_drafts(id,group_id,language,wording,back_translation)
                       select ?,id,?,?,''
                       from study_sources where id=? and revision=? on conflict do nothing""",
                            did,
                            lang,
                            wording,
                            key,
                            data.revision,
                        ).rowcount
                    )
                    store.execute(
                        db,
                        "insert into study_versions values(?,1,?,?,'')",
                        did,
                        wording,
                        group["reference_text"],
                    )
            row = one(
                "select * from study_drafts where group_id=? and language=?", key, lang
            )
            if row["back_translation"]:
                continue
            back = translate(row["wording"], lang, "en-IN", row["id"])
            with store.connection() as db:
                require(
                    store.execute(
                        db,
                        "update study_drafts set back_translation=? where id=? and revision=?",
                        back,
                        row["id"],
                        row["revision"],
                    ).rowcount
                )
                store.execute(
                    db,
                    "update study_versions set back_translation=? where draft_id=? and revision=?",
                    back,
                    row["id"],
                    row["revision"],
                )
        except HTTPException:
            failed.append(lang)
    return {"failed": failed}


@router.put("/drafts/{did}")
def edit(did: str, data: Change):
    data.value = unicodedata.normalize("NFC", data.value.strip())
    row = one(
        """select d.*,s.reference_text from study_drafts d join study_sources s on s.id=d.group_id
        where d.id=? and d.revision=?""",
        did,
        data.revision,
    )
    require(data.value.strip() and not any(c in data.value for c in "<>\n\r"))
    with store.connection() as db:
        if data.value != row["wording"]:
            require(
                store.execute(
                    db,
                    """update study_drafts set wording=?,revision=revision+1,back_translation='',
                english_reviewed=false,native_reviewed=false where id=? and revision=?""",
                    data.value,
                    did,
                    data.revision,
                ).rowcount
            )
            store.execute(
                db,
                "insert into study_versions values(?,?,?,?,'')",
                did,
                data.revision + 1,
                data.value,
                row["reference_text"],
            )
        else:
            require(
                row["back_translation"] and data.confirmed,
                "Review the current English back-translation first.",
            )
            require(
                store.execute(
                    db,
                    "update study_drafts set english_reviewed=true where id=? and revision=?",
                    did,
                    data.revision,
                ).rowcount
            )
    return {}


class Cue(BaseModel):
    language: str
    sentence: str = Field(min_length=1, max_length=500)
    confirm_calls: Literal[1]


@router.post("/cue")
def cue(data: Cue):
    require(data.language in lab.LANGUAGES)
    try:
        text = lab.prompt(data.sentence, "neutral", data.language)[0]
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    cached = store.rows(
        "select * from text_cues where language=? and sentence=?", data.language, text
    )
    if cached:
        return cached[0]
    options = {x: x for x in lab.EMOTIONS}
    options["neutral"] = "No clear emotion in the wording alone"
    answer = call(
        "PRISM",
        data.language,
        lambda client: client.decisions.with_raw_response.create(
            model="sarvam-prism",
            state=text,
            questions={
                "cue": {
                    "type": "choice",
                    "instructions": "Which emotion do the words alone suggest?",
                    "criteria": options,
                }
            },
            request_options={"max_retries": 0},
        ),
        raw=True,
    ).answers["cue"]
    require(answer.choice in options and set(answer.probabilities) == set(options))
    store.write(
        "insert into text_cues values(?,?,?,?) on conflict do nothing",
        data.language,
        text,
        answer.choice,
        json.dumps(answer.probabilities),
    )
    return one(
        "select * from text_cues where language=? and sentence=?", data.language, text
    )


class Invite(BaseModel):
    language: str
    kind: Literal["draft", "clip"]
    ids: list[str] = Field(min_length=1, max_length=100)


@router.post("/invitations")
def invite(data: Invite):
    require(
        store.REMOTE
        and data.language in lab.LANGUAGES
        and len(data.ids) == len(set(data.ids))
    )
    token = secrets.token_urlsafe(32)
    digest = hashlib.sha256(token.encode()).hexdigest()
    with store.connection() as db:
        store.execute(
            db,
            "insert into review_invites values(?,?,?,false,?)",
            digest,
            data.language,
            time.time() + 86400,
            studio.now(),
        )
        for target in data.ids:
            sql = (
                "select revision from study_drafts where id=? and language=? and english_reviewed"
                if data.kind == "draft"
                else """select 1 as revision from clips c join experiments e on e.id=c.experiment_id
                   where c.id=? and e.language=? and c.active and c.status='ready' and not e.is_mock and e.source='studio'"""
            )
            row = store.execute(db, sql, target, data.language).fetchone()
            require(
                row,
                "Review the English translation or check recording readiness first.",
            )
            store.execute(
                db,
                "insert into review_items(invite,kind,target,revision) values(?,?,?,?)",
                digest,
                data.kind,
                target,
                row["revision"],
            )
    return {
        "link": "https://"
        + (os.getenv("VOTER_HOST") or "bhaavcheck-voting.vercel.app")
        + "/review#invite="
        + token
    }


@router.post("/invitations/{digest}/revoke")
def revoke(digest: str):
    store.write("update review_invites set revoked=true where digest=?", digest)
    return {}


RELEASES_SQL = """select r.language,r.updated_at,r.manifest,p.round_digest,p.paused,p.version
        from study_releases r left join study_publications p on p.language=r.language
        order by r.language"""


def release_summaries(*, include_private=False, rows=None):
    # Keep the answer key and private object IDs out of the dashboard response.
    summaries = []
    from voter.main import PUBLIC_CODES

    for row in store.rows(RELEASES_SQL) if rows is None else rows:
        raw = row.pop("manifest")
        digest = row.pop("round_digest")
        if not digest:
            row.pop("paused")
            row.pop("version")
        try:
            study = Study.model_validate_json(raw)
            if digest:
                if study.language != row["language"] or digest != round_digest(study):
                    raise ValueError("Unexpected round")
                row["public_url"] = (
                    f"https://{voter_host()}/vote?lang={PUBLIC_CODES[study.language]}"
                )
                row["paused"] = bool(row["paused"])
            if digest or owner_round(study):
                row["owner_clips"] = study.clips
            elif include_private:
                row["private_clips"] = study.clips
            if study.self_reported:
                row["self_reported"] = True
            row.update(
                pool_size=len(study.clips),
                per_listener=study.per_listener,
                round_size=study.size,
                check_count=len(study.checks),
            )
        except ValueError:
            row["invalid"] = True
        summaries.append(row)
    return summaries


def voter_host():
    host = os.getenv("VOTER_HOST") or "bhaavcheck-voting.vercel.app"
    require(re.fullmatch(r"[a-z0-9.-]+", host), "Check the voting hostname.")
    return host


class Availability(BaseModel, extra="forbid"):
    paused: StrictBool
    version: int = Field(strict=True, ge=1, le=2147483647)


@router.get("/publications")
def publications():
    return {"releases": release_summaries(), "pilot_counts": pilot_progress()}


@router.put("/publication/{language}")
def change_availability(language: str, data: Availability):
    """Only the owner can change access to an already registered selection."""
    from voter.main import candidates

    with store.connection() as db:

        def run(sql, *args):
            return store.execute(db, sql, *args)

        row = run(
            """select r.manifest,p.round_digest,p.version from study_releases r
            join study_publications p on p.language=r.language where r.language=?""",
            language,
        ).fetchone()
        if not row or language not in LANGUAGES:
            raise HTTPException(404, "No published round in this language.")
        try:
            study = Study.model_validate_json(row["manifest"])
        except ValueError:
            raise HTTPException(409, "Check the saved selection.") from None
        if study.language != language or round_digest(study) != row["round_digest"]:
            raise HTTPException(409, "Check the published selection.")
        if not data.paused:
            rows = candidates(run, study, "", "")
            if (
                not (study.human_reviewed or study.self_reported)
                or len(rows) < study.size
                or len({r["intended_emotion"] for r in rows}) < 2
            ):
                raise HTTPException(
                    409, "Review the eligible recordings before resuming."
                )
        changed = run(
            """update study_publications set paused=?,version=version+1,updated_at=?
            where language=? and version=? and round_digest=? and paused<>?""",
            data.paused,
            studio.now(),
            language,
            data.version,
            row["round_digest"],
            data.paused,
        )
        if changed.rowcount != 1:
            raise HTTPException(409, "The round changed. Refresh before trying again.")
    return {"paused": data.paused, "version": data.version + 1}


PILOT_SQL = """select study_language as language, count(*) as joined,
        sum(case when passed_check then 1 else 0 end) as passed,
        sum(case when completed_at is not null then 1 else 0 end) as finished,
        sum(case when reason='comprehension' and quality_status='excluded'
            then 1 else 0 end) as failed,
        sum(case when quality_status='review' then 1 else 0 end) as held,
        cast(sum((select count(*) from votes v where v.listener_id=l.id)) as integer) as votes
        from listeners l where substr(cohort,1,12)='pilot-study-'
        or substr(cohort,1,11)='pilot-self-'
        group by study_language order by study_language"""


def pilot_progress():
    """All private study pilots by language. Exclude public and scene sessions."""
    return store.rows(PILOT_SQL)


def pilot_key(language):
    if language not in LANGUAGES:
        return None
    key = os.getenv(f"{language.upper()}_PILOT_KEY", "")
    return key if re.fullmatch(r"[A-Za-z0-9_-]{24,128}", key) else None


@router.post("/pilot/{language}")
def phone_pilot(language: str):
    """Reveal an invitation only in the signed-in local studio on explicit request."""
    key = pilot_key(language)
    if not key:
        raise HTTPException(404, "No phone pilot configured.")
    saved = one("select manifest from study_releases where language=?", language)
    try:
        study = Study.model_validate_json(saved["manifest"])
    except ValueError:
        raise HTTPException(409, "Check this language’s saved round.") from None
    require(
        study.language == language
        and (study.human_reviewed or study.self_reported)
        and len(study.clips) >= study.size,
        "Check this language’s saved round.",
    )
    link = f"https://{voter_host()}/vote?lang={language}#pilot={key}"
    code = segno.make_qr(link, error="m")
    return {
        "link": link,
        "matrix": [list(row) for row in code.matrix_iter(border=4)],
        "size": study.size,
    }


def drafts_sql(*, pending_only=False):
    """Derive the queue from current approvals and real batches, including older drafts."""
    sql = f"""
        select d.*, s.reference_text,
        exists (
            select 1 from experiment_details x join experiments e on e.id=x.experiment_id
            where x.draft_id=d.id and x.revision=d.revision and x.scene_id is null
            and not e.is_mock and e.source='studio'
        ) as has_batch,
        {studio.CHANGES_REQUESTED} as needs_changes
        from study_drafts d join study_sources s on s.id=d.group_id
    """
    if pending_only:
        sql += " where d.english_reviewed and trim(d.back_translation)<>''"
    return sql + " order by s.created_at desc, d.language, d.id"


def studio_drafts(*, pending_only=False, rows=None):
    if rows is None:
        rows = store.rows(drafts_sql(pending_only=pending_only))
    for row in rows:
        row["pending_creation"] = bool(
            row["english_reviewed"]
            and row["back_translation"].strip()
            and not row["has_batch"]
        )
    if pending_only:
        rows = [r for r in rows if r["pending_creation"]]
    return json.loads(studio.clean(json.dumps(rows, ensure_ascii=False)))


def enabled_tools() -> list[str]:
    return [name for name in ("MAYURA", "PRISM", "CHAT") if studio.enabled(name)]


@router.get("/preparation")
def preparation():
    batches = store.snapshot(
        sources="select * from study_sources order by created_at desc",
        drafts=drafts_sql(),
        invites="select * from review_invites order by created_at desc",
        items="select * from review_items order by decided_at desc",
        releases=RELEASES_SQL,
        pilots=PILOT_SQL,
    )
    return json.loads(
        studio.clean(
            json.dumps(
                dict(
                    sources=batches["sources"],
                    drafts=studio_drafts(rows=batches["drafts"]),
                    invites=batches["invites"],
                    items=batches["items"],
                    releases=release_summaries(
                        include_private=True, rows=batches["releases"]
                    ),
                    self_report_languages=sorted(SELF_REPORT_LANGUAGES),
                    pilots=[lang for lang in LANGUAGES if pilot_key(lang)],
                    pilot_counts=batches["pilots"],
                    enabled=enabled_tools(),
                ),
                ensure_ascii=False,
            )
        )
    )


class ListeningReview(BaseModel, extra="forbid"):
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    question: str = Field(min_length=1, max_length=160)
    answer: str = Field(min_length=1, max_length=32)
    clear: StrictBool


class CheckUpload(Question):
    review: ListeningReview | None = None
    recording: str = Field(max_length=5400000)


class Manifest(BaseModel, extra="forbid"):
    language: str
    checks: list[CheckUpload] | None = Field(default=None, min_length=4, max_length=8)
    reuse_checks: StrictBool = False
    listening_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")
    ids: list[str]
    human_reviewed: StrictBool
    self_reported: StrictBool = False
    scene: str | None = None
    per_listener: RoundSize = 12


def prepare_checks(data):
    if data.self_reported:
        require(
            data.language in SELF_REPORT_LANGUAGES
            and not data.human_reviewed
            and not data.scene
            and not data.listening_id
            and data.checks is None
            and not data.reuse_checks,
            "Self-reported studies cannot use listening checks or scenes.",
        )
        return [], []
    require(data.human_reviewed, "Verify the listening checks first.")
    if data.listening_id:
        from app.listening import approved_checks

        require(not data.reuse_checks and data.checks is None)
        return approved_checks(data.language, data.listening_id), []
    if data.reuse_checks:
        require(data.checks is None)
        saved = one(
            "select manifest from study_releases where language=?", data.language
        )
        previous = Study.model_validate_json(saved["manifest"])
        require(previous.language == data.language and previous.human_reviewed)
        return previous.checks, []
    require(
        data.checks and 4 <= len(data.checks) <= 8,
        "Provide four to eight human checks.",
    )
    checks, uploads, seen = [], [], set()
    for item in data.checks:
        raw = base64.b64decode(item.recording, validate=True)
        require(
            len(raw) <= 4_000_000 and 0 < lab.inspect_audio(raw) <= 30,
            "Each question needs a PCM WAV up to 30 seconds and 4 MB.",
        )
        if item.fleurs:
            review = item.review
            require(
                review
                and review.clear
                and review.question == item.question
                and review.sha256
                == item.fleurs.sha256
                == hashlib.sha256(raw).hexdigest()
                and normalize_answer(review.answer, item.kind) == item.answer,
                "A matching fluent review is required for each FLEURS recording.",
            )
        else:
            require(item.review is None)
        with wave.open(io.BytesIO(raw)) as wav:
            digest = hashlib.sha256(wav.readframes(wav.getnframes())).digest()
        require(digest not in seen, "Use a different recording for each question.")
        seen.add(digest)
        key = uuid4().hex
        checks.append(
            ListeningCheck(
                **item.model_dump(exclude={"recording", "review"}), recording=key
            )
        )
        uploads.append((key, raw))
    return checks, uploads


@router.post("/release")
def prepare(data: Manifest):
    require(store.REMOTE and data.language in LANGUAGES)
    if store.rows("select 1 from study_publications where language=?", data.language):
        raise HTTPException(
            409, "The published selection is locked, including while paused."
        )
    try:
        checks, uploads = prepare_checks(data)
        study = Study(
            clips=data.ids,
            checks=checks,
            human_reviewed=data.human_reviewed,
            self_reported=data.self_reported,
            scene=data.scene,
            per_listener=data.per_listener,
            language=data.language,
        )
    except (EOFError, ValueError, wave.Error):
        raise HTTPException(
            422,
            "Check the PCM WAVs, questions, numbers or times and selection of up to 100 clips.",
        ) from None
    require(
        len(study.clips) >= study.size,
        f"Select at least {study.size} reviewed clips for this round.",
    )
    from voter.main import candidates

    if os.getenv(f"{data.language.upper()}_OWNER_ROUND") and not owner_round(study):
        raise HTTPException(409, "The approved public round is locked.")
    with store.connection() as db:
        rows = candidates(
            lambda sql, *args: store.execute(db, sql, *args),
            study,
            "",
            "pilot-study-preparation",
        )
        require(
            len(rows) == len(data.ids)
            and len(rows) >= study.size
            and (study.scene or len({r["intended_emotion"] for r in rows}) >= 2),
            "Select approved, active clips for this study, with at least two emotions.",
        )
    for key, raw in uploads:
        store.put(key, raw)
    changed = store.write(
        """insert into study_releases values(?,?,?) on conflict(language)
       do update set manifest=excluded.manifest,updated_at=excluded.updated_at
       where not exists(select 1 from study_publications where language=excluded.language)""",
        data.language,
        study.model_dump_json(),
        studio.now(),
    )
    if not changed:
        raise HTTPException(409, "The published selection is locked.")
    return {"count": len(rows)}
