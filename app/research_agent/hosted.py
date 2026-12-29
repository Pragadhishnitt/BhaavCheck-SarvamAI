"""Hosted run registry. One HTTP request owns execution until its final result."""

import json

from fastapi import HTTPException
from psycopg.errors import UniqueViolation

from app import store, studio

from .harness import Investigation, analyze


def stage(token, q, budget):
    with store.connection() as db:
        db.execute("delete from runs where expires<=now()")
        store.execute(
            db,
            """insert into runs(token,expires,question,budget,state)
           values(?,now()+interval '5 minutes',?::jsonb,?,'preview')""",
            token,
            q.model_dump_json(),
            budget,
        )


def job_for(token):
    result = store.rows(
        "select state,payload,cancelled from runs where token=? and expires>now()",
        token,
    )
    if not result:
        raise HTTPException(404, "Investigation expired.")
    row = result[0]
    state = row["state"]
    return dict({"events": [], "calls": 0}, **row["payload"]) | {
        "status": (
            "cancelled"
            if row["cancelled"]
            else "checking"
            if state == "preview"
            else state
        )
    }


def cancel(token):
    store.write(
        "update runs set cancelled=true where token=? and state in ('preview','running')",
        token,
    )


class Run(dict):
    def __init__(self, token, tool):
        super().__init__(
            status="running",
            events=["get_coverage", tool, "check_confounders"],
            calls=0,
            cancel=False,
        )
        self.token = token

    def __getitem__(self, key):
        if key == "cancel" and not self.get(key):
            rows = store.rows(
                "select cancelled from runs where token=? and state='running' and expires>now()",
                self.token,
            )
            self[key] = not rows or rows[0]["cancelled"]
        return super().__getitem__(key)

    def checkpoint(self):
        store.write(
            "update runs set payload=?::jsonb where token=? and state='running'",
            json.dumps(self),
            self.token,
        )


def run(token, budget, current, execute):
    try:
        with store.connection() as db:
            db.execute("delete from runs where expires<=now()")
            row = store.execute(
                db,
                """update runs set state='running',expires=now()+interval '4 minutes'
                where token=? and budget=? and not cancelled and state='preview'
                returning question""",
                token,
                budget,
            ).fetchone()
    except UniqueViolation:
        raise HTTPException(409, "Another investigation is running.") from None
    if not row:
        raise HTTPException(409, "Preview expired, already used or budget changed.")
    q = Investigation.model_validate(row["question"])
    job = Run(token, q.tool)
    try:
        w = current(q)
        evidence = analyze(w, q)
        if budget and (
            not studio.enabled("CHAT")
            or not studio.enabled("RESEARCH")
            or q.tool not in evidence["safe"]
        ):
            raise HTTPException(409, "Refresh Results and check the evidence again.")
        execute(token, q, w, evidence, budget, job)
    finally:
        if job["status"] == "running":
            job["status"] = "failed"
        store.write(
            """update runs set state=?,payload=?::jsonb,expires=now()+interval '1 hour'
                       where token=? and state='running'""",
            job["status"],
            json.dumps(job),
            token,
        )
    return {"id": token}
