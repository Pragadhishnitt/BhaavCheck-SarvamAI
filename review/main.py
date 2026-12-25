"""Invitation-scoped native review. No public service rewrite or owner credentials."""

import hashlib
import os
import secrets
from contextlib import contextmanager
from functools import lru_cache
from time import time
from typing import Literal
from fastapi import FastAPI, HTTPException, Header
from pydantic import BaseModel, Field
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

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
