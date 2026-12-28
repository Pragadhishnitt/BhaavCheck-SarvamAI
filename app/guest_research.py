"""Public research uses released counts only. No free text, clip IDs or owner tools."""

import hmac
import os
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request

from app import explore, store, studio
from app.research_agent import harness as h
from app.evidence import digest

router = APIRouter(prefix="/api/explore")


class Question(h.Strict):
    language: str = h.Field(pattern="^[a-z]{2}$")
    target: Literal["happy", "sad", "angry", "fear", "neutral"]
    mode: Literal["quick", "deep"]
    snapshot: str = h.Field(pattern="^[a-f0-9]{20}$")


def enabled():
    return studio.enabled("CHAT") and studio.enabled("RESEARCH")


@router.get("/usage")
def usage():
    rows = store.rows("select hits from throttle where id='guest:105b'")
    return dict(enabled=enabled(), calls=rows[0]["hits"] if rows else 0)


def throttle(request):
    source = (
        request.headers.get("x-vercel-forwarded-for", "unknown").split(",")[0].strip()
    )
    key = hmac.digest(
        os.environ["STUDIO_SESSION_SIGNING_KEY"].encode(), source.encode(), "sha256"
    ).hex()
    with store.connection() as db:
        for bucket, limit in (("guest:minute", 20), ("guest:ip:" + key, 5)):
            hit = store.execute(
                db,
                """
                insert into throttle values(?,1,now()+interval '1 minute')
                on conflict(id) do update set
                 hits=case when throttle.expires<=now() then 1 else throttle.hits+1 end,
                 expires=case when throttle.expires<=now() then now()+interval '1 minute' else throttle.expires end
                returning hits""",
                bucket,
            ).fetchone()
            if hit["hits"] > limit:
                raise HTTPException(
                    429, "Several investigations just started. Try again in a minute."
                )


class GuestJob(dict):
    def checkpoint(self):
        # Count outbound attempts, including failed requests and each tool-loop step.
        self["total"] = store.rows("""
            insert into throttle values('guest:105b',1,'infinity')
            on conflict(id) do update set hits=throttle.hits+1 returning hits
        """)[0]["hits"]


def evidence(question, data):
    rows = data["results"]["rows"]
    if question.snapshot != digest(rows):
        raise HTTPException(
            409, "Published counts changed. Refresh and check the evidence again."
        )
    group = [
        r
        for r in rows
        if r["lang"] == question.language and r["recognized"] is not None
    ]
    focus = next((r for r in group if r["target"] == question.target), None)
    if not focus:
        raise HTTPException(409, "Recognition is not released for this group.")
    method = (
        "listening_checks"
        if question.language in ("ta", "hi", "en", "te", "ml", "kn")
        else "self_reported"
    )
    q = h.Investigation(
        scope=h.Scope(language=question.language, method=method),
        snapshot=question.snapshot,
        tool="get_emotion_breakdown",
        target=question.target,
        mode="quick" if question.mode == "quick" else "agent",
    )

    def measurement(row, ref):
        return {k: row[k] for k in ("target", "recognized", "votes", "sessions")} | {
            "ref": ref
        }

    safe = {
        q.tool: [measurement(focus, "E3.1")],
        "check_confounders": [
            dict(
                ref="E6.1",
                cautions=[
                    "These are public batches. Sessions can include multiple votes.",
                    "Non-matches include uncertain votes. Do not infer which other emotion was heard.",
                    "No matched wording, voice or playback controls. No causal claims.",
                ],
            )
        ],
        "design_followup": [dict(ref="E8.1", allowed=list(h.DESIGNS))],
    }
    if len(group) > 1:
        safe["get_confusion_matrix"] = [
            measurement(r, f"E2.{i+1}") for i, r in enumerate(group)
        ]
    return q, dict(safe=safe, barriers=[])


@router.post("/research")
def investigate(question: Question, request: Request, data=Depends(explore.report)):
    if request.headers.get("x-studio-action") != "investigate":
        raise HTTPException(403, "Open a new investigation from Studio.")
    if not enabled():
        raise HTTPException(503, "The live model is currently disabled.")
    q, analysis = evidence(question, data)
    throttle(request)
    job = GuestJob(events=[], cancel=False, calls=0)
    try:
        decision, issued = h.run_model(q, analysis, 1 if q.mode == "quick" else 4, job)
    except (HTTPException, ValueError, KeyError, TypeError, IndexError, AttributeError):
        raise HTTPException(
            502,
            "No verified model answer returned. You can still inspect the published counts.",
        ) from None
    return dict(
        snapshot=q.snapshot,
        captured=data["results"]["captured"],
        language=q.scope.language,
        method=q.scope.method,
        target=q.target,
        model="Sarvam 105B",
        mode=question.mode,
        calls=job["calls"],
        total=job["total"],
        hypothesis=h.IDEAS[decision.hypothesis],
        design=decision.experiment,
        experiment=h.DESIGNS[decision.experiment],
        refs=decision.refs,
        evidence=issued,
        tools=job["events"],
    )
