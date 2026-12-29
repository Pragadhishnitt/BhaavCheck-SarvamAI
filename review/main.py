"""Invitation-scoped native review. No public service rewrite or owner credentials."""

import hashlib
import os
import secrets
from contextlib import contextmanager
from functools import lru_cache
from time import time
from typing import Literal

from fastapi import FastAPI, Header, HTTPException
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool
from pydantic import BaseModel, Field

app = FastAPI(openapi_url=None, docs_url=None, redoc_url=None)


@lru_cache
def pool():
    return ConnectionPool(
        os.environ["VOTER_DATABASE_URL"],
        min_size=0,
        max_size=2,
        kwargs=dict(
            row_factory=dict_row,
            sslmode="require",
            prepare_threshold=None,
            connect_timeout=6,
        ),
        check=ConnectionPool.check_connection,
        timeout=10,
        open=True,
    )


@contextmanager
def transaction():
    with pool().connection() as db:
        yield lambda sql, *args: db.execute(sql.replace("?", "%s"), args)


class Action(BaseModel, extra="forbid"):
    operation: Literal["list", "audio", "save"]
    target: str = Field(default="", max_length=32)
    kind: Literal["draft", "clip"] = "clip"
    decision: Literal["approved", "revise"] | None = None
    note: str = Field(default="", max_length=600)


def review(run, digest, action):
    invite = run(
        """select language from review_invites where digest=? and not revoked
        and expires>? for update""",
        digest,
        time(),
    ).fetchone()
    if not invite:
        raise HTTPException(403)
    lang = invite["language"]
    rows = run(
        """select i.target,i.kind,i.revision,i.decision,i.note,
      coalesce(e.sentence,d.wording) as wording,s.reference_text as reference,
      c.intended_emotion as emotion
      from review_items i
      left join study_drafts d on i.kind='draft' and d.id=i.target and i.revision=d.revision
      left join study_sources s on s.id=d.group_id
      left join clips c on i.kind='clip' and c.id=i.target and c.status='ready' and c.active
      left join experiments e on c.experiment_id=e.id and not e.is_mock and e.source='studio'
      where i.invite=? and coalesce(e.language,d.language)=?
      order by i.kind desc,i.target""",
        digest,
        lang,
    ).fetchall()
    if action.operation == "list":
        return dict(language=lang, items=[dict(r) for r in rows])
    item = next(
        (r for r in rows if r["target"] == action.target and r["kind"] == action.kind),
        None,
    )
    if not item:
        raise HTTPException(404)
    if action.operation == "audio":
        if item["kind"] != "clip":
            raise HTTPException(404)
        return {"audio": item["target"]}
    if not action.decision or item["decision"]:
        raise HTTPException(409)
    if action.decision == "revise" and not action.note.strip():
        raise HTTPException(422)
    run(
        """update review_items set decision=?,note=?,decided_at=?
        where invite=? and target=? and kind=?""",
        action.decision,
        action.note.strip(),
        time(),
        digest,
        action.target,
        action.kind,
    )
    if action.kind == "draft":
        if not run(
            "update study_drafts set native_reviewed=? where id=? and revision=?",
            action.decision == "approved",
            action.target,
            item["revision"],
        ).rowcount:
            raise HTTPException(409)
    return {"saved": True}


@app.post("/check")
def check(action: Action, x_invitation: str = Header(""), x_service: str = Header("")):
    key = os.getenv("VOTER_SECRET", "")
    if len(key) < 32 or not secrets.compare_digest(
        x_service, hashlib.sha256(("review:" + key).encode()).hexdigest()
    ):
        raise HTTPException(403)
    with transaction() as run:
        return review(run, hashlib.sha256(x_invitation.encode()).hexdigest(), action)


class ListeningAction(BaseModel, extra="forbid", strict=True):
    operation: Literal["state", "audio", "delivered", "answer"]
    position: int = Field(default=-1, ge=-1, le=7)
    answer: str = Field(default="", max_length=9)
    clear: bool | None = None
    note: str = Field(default="", max_length=300)


def listening(run, digest, action):
    """Serialize final submissions, revocations and retries for one invitation."""
    import json
    import unicodedata

    link = run(
        """select id,bank from listening_links where digest=? and expires>?
                and not revoked for update""",
        digest,
        time(),
    ).fetchone()
    if not link:
        raise HTTPException(403)
    row = run(
        """select position,delivered_at from listening_answers
               where invitation=? and decided_at is null order by position limit 1""",
        link["id"],
    ).fetchone()
    if not row:
        raise HTTPException(410)
    position = row["position"]
    if action.operation != "state" and position != action.position:
        raise HTTPException(409)
    bank = run(
        "select language,prompts from listening_banks where id=?", link["bank"]
    ).fetchone()
    prompts = json.loads(bank["prompts"])
    item = prompts[position]

    def current(n):
        return dict(
            language=bank["language"],
            position=n,
            total=len(prompts),
            question=prompts[n]["question"],
        )

    if action.operation == "state":
        return current(position)
    if action.operation == "audio":
        return {"audio": item["recording"], "sha256": item["sha256"]}
    if action.operation == "delivered":
        run(
            """update listening_answers set delivered_at=coalesce(delivered_at,?)
               where invitation=? and position=? and decided_at is null""",
            time(),
            link["id"],
            position,
        )
        return {"ready": True}
    if (
        row["delivered_at"] is None
        or time() - row["delivered_at"] < item["duration"] * 0.95
    ):
        raise HTTPException(425)
    text = action.answer.strip()
    if (
        action.clear is None
        or (action.clear and not text)
        or (not action.clear and not action.note.strip())
    ):
        raise HTTPException(422)
    if text and not text.isdecimal():
        raise HTTPException(422)
    answer = (
        str(int("".join(str(unicodedata.decimal(c)) for c in text))) if text else None
    )
    if not run(
        """update listening_answers set answer=?,clear=?,note=?,decided_at=?
             where invitation=? and position=? and decided_at is null""",
        answer,
        action.clear,
        action.note.strip(),
        time(),
        link["id"],
        position,
    ).rowcount:
        raise HTTPException(409)
    return {"done": True} if position + 1 == len(prompts) else current(position + 1)


@app.post("/listening")
def listening_endpoint(
    action: ListeningAction, x_invitation: str = Header(""), x_service: str = Header("")
):
    key = os.getenv("VOTER_SECRET", "")
    if len(key) < 32 or not secrets.compare_digest(
        x_service, hashlib.sha256(("listening:" + key).encode()).hexdigest()
    ):
        raise HTTPException(403)
    with transaction() as run:
        return listening(run, hashlib.sha256(x_invitation.encode()).hexdigest(), action)
