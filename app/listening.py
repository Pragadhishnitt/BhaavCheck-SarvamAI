"""Owner-only administration for the private language-check reviews."""

import base64
import hashlib
import hmac
import json
import os
from collections import defaultdict
from pathlib import Path
from time import time
from uuid import uuid4

from fastapi import APIRouter, HTTPException

from app import lab, store
from voter.ballot import (
    LANGUAGES,
    ListeningCheck,
    Question,
    english_question,
    fleurs_locale,
)

router = APIRouter(prefix="/listening")
LIFETIME = 72 * 3600


def require(condition, message="Check the listening review."):
    if not condition:
        raise HTTPException(422, message)


def stage(path: Path):
    """Import only an owner FLEURS draft. Never put expected answers in prompts."""
    data = json.loads(path.read_bytes())
    lang = data["language"]
    require(
        store.REMOTE
        and lang in LANGUAGES
        and data.get("format") == "bhaavcheck-audio-draft-v2"
    )
    require(4 <= len(data["checks"]) <= 8)
    locale = fleurs_locale(lang)
    prompts, keys, files = [], [], []
    for item in data["checks"]:
        q = Question.model_validate(
            {k: item[k] for k in ("question", "kind", "answer", "fleurs")}
        )
        raw = base64.b64decode(item["recording"], validate=True)
        duration = lab.inspect_audio(raw)
        require(
            q.kind == "number"
            and q.fleurs
            and q.fleurs.locale == locale
            and 0 < duration <= 30
            and len(raw) <= 4000000
        )
        require(hashlib.sha256(raw).hexdigest() == q.fleurs.sha256)
        prompts.append(
            dict(question=q.question, sha256=q.fleurs.sha256, duration=duration)
        )
        keys.append(dict(answer=q.answer, fleurs=q.fleurs.model_dump()))
        files.append(raw)
    require(len({p["sha256"] for p in prompts}) == len(files))
    bank = hashlib.sha256(
        json.dumps([lang, prompts, keys], sort_keys=True).encode()
    ).hexdigest()
    if store.rows("select id from listening_banks where id=?", bank):
        return bank
    for prompt, raw in zip(prompts, files, strict=True):
        identifier = uuid4().hex
        store.put(identifier, raw)
        prompt["recording"] = identifier
    store.write(
        """insert into listening_banks(id,language,created_at,prompts,owner_keys)
        values(?,?,?,?,?) on conflict(id) do nothing""",
        bank,
        lang,
        time(),
        json.dumps(prompts),
        json.dumps(keys),
    )
    return bank


def token_for(identifier):
    # The local owner can copy a live link again. The database stores only its digest.
    secret = os.environ["SESSION_SECRET"]
    require(bool(secret), "Owner session secret unavailable.")
    value = hmac.digest(
        secret.encode(), ("listening-invitation/" + identifier).encode(), "sha256"
    )
    return base64.urlsafe_b64encode(value).decode().rstrip("=")


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def details(link, bank, answers):
    prompts = json.loads(bank["prompts"])
    keys = json.loads(bank["owner_keys"])
    items = []
    for a, p, key in zip(answers, prompts, keys, strict=True):
        done = a["decided_at"] is not None
        matched = done and bool(a["clear"]) and a["answer"] == key["answer"]
        items.append(
            dict(
                question=english_question(p["question"]),
                expected=key["answer"],
                answer=a["answer"],
                note=a["note"],
                status=("matched" if matched else "flagged") if done else "waiting",
            )
        )
    count = sum(i["status"] != "waiting" for i in items)
    if link["revoked"]:
        status = "revoked"
    elif count == len(items):
        status = (
            "verified" if all(i["status"] == "matched" for i in items) else "flagged"
        )
    elif link["expires"] <= time():
        status = "expired"
    else:
        status = "started" if count else "waiting"
    return dict(
        id=link["id"], status=status, items=items, count=count, expires=link["expires"]
    )


def list_banks():
    # Invitations and their answers must come from the same point in time.
    snapshot = store.snapshot(
        banks="select * from listening_banks order by created_at desc",
        links="select * from listening_links order by created_at desc",
        answers="select * from listening_answers order by position",
    )
    links = defaultdict(list)
    answers = defaultdict(list)
    for link in snapshot["links"]:
        links[link["bank"]].append(link)
    for answer in snapshot["answers"]:
        answers[answer["invitation"]].append(answer)
    result = []
    seen = set()
    for bank in snapshot["banks"]:
        lang = bank["language"]
        if lang in seen:
            continue
        seen.add(lang)
        history = [
            details(link, bank, answers[link["id"]]) for link in links[bank["id"]]
        ]
        result.append(
            dict(
                language=lang,
                name=LANGUAGES[lang][0],
                history=history,
                total=len(json.loads(bank["prompts"])),
            )
        )
    return sorted(result, key=lambda b: list(LANGUAGES).index(b["language"]))


@router.get("")
def dashboard():
    return {"banks": list_banks()}


@router.post("/{lang}/create")
def create(lang: str):
    require(store.REMOTE and lang in LANGUAGES)
    with store.connection() as db:
        bank = store.execute(
            db,
            """select id,prompts from listening_banks where language=?
            order by created_at desc limit 1 for update""",
            lang,
        ).fetchone()
        require(bank, "Prepare this language’s checks first.")
        last = store.execute(
            db,
            """select id,revoked,expires from listening_links where bank=?
            order by created_at desc limit 1 for update""",
            bank["id"],
        ).fetchone()
        if last and not last["revoked"]:
            rows = store.execute(
                db,
                "select decided_at from listening_answers where invitation=?",
                last["id"],
            ).fetchall()
            if last["expires"] > time() and any(a["decided_at"] is None for a in rows):
                raise HTTPException(409, "This language already has a live link.")
        identifier = uuid4().hex
        now = time()
        store.execute(
            db,
            """insert into listening_links(id,digest,bank,created_at,expires)
            values(?,?,?,?,?)""",
            identifier,
            digest(token_for(identifier)),
            bank["id"],
            now,
            now + LIFETIME,
        )
        for i in range(len(json.loads(bank["prompts"]))):
            store.execute(
                db,
                "insert into listening_answers(invitation,position) values(?,?)",
                identifier,
                i,
            )
    return {"id": identifier}


@router.post("/{identifier}/link")
def copy_link(identifier: str):
    token = token_for(identifier)
    rows = store.rows(
        """select id from listening_links where id=? and digest=? and not revoked and expires>?
        and exists(select 1 from listening_answers where invitation=? and decided_at is null)""",
        identifier,
        digest(token),
        time(),
        identifier,
    )
    require(rows, "This review link is closed or no longer available.")
    host = os.getenv("VOTER_HOST") or "bhaavcheck-voting.vercel.app"
    return {"link": "https://" + host + "/language-review#invite=" + token}


@router.post("/{identifier}/revoke")
def revoke(identifier: str):
    require(
        store.write(
            """update listening_links set revoked=true where id=? and not revoked
         and exists(select 1 from listening_answers where invitation=? and decided_at is null)""",
            identifier,
            identifier,
        ),
        "This link is already closed.",
    )
    return {"revoked": True}


def approved_checks(lang, identifier):
    """Reuse exactly the reviewed private objects. No file round trip or new upload."""
    with store.connection() as db:
        bank = store.execute(
            db,
            "select * from listening_banks where language=? order by created_at desc limit 1",
            lang,
        ).fetchone()
        require(bank)
        link = store.execute(
            db,
            "select * from listening_links where bank=? order by created_at desc limit 1",
            bank["id"],
        ).fetchone()
        require(link and link["id"] == identifier, "Select the current review.")
        answers = store.execute(
            db,
            "select * from listening_answers where invitation=? order by position",
            identifier,
        ).fetchall()
        require(
            details(link, bank, answers)["status"] == "verified",
            "Resolve the listening review first.",
        )
        return [
            ListeningCheck(
                question=english_question(p["question"]),
                kind="number",
                recording=p["recording"],
                **k,
            )
            for p, k in zip(
                json.loads(bank["prompts"]), json.loads(bank["owner_keys"]), strict=True
            )
        ]
