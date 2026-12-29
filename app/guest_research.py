"""Public research uses released counts only. No free text, clip IDs or owner tools."""

import base64
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request

from app import admin, explore, store
from app.evidence import digest
from app.research_agent import harness as h
from app.research_agent import routes

router = APIRouter(prefix="/api/explore")


class Question(h.Strict):
    language: str = h.Field(pattern="^[a-z]{2}$")
    target: Literal["happy", "sad", "angry", "fear", "neutral"]
    compare: Literal["happy", "sad", "angry", "fear", "neutral", ""] = ""
    mode: Literal["quick", "deep", "offline"]
    snapshot: str = h.Field(pattern="^[a-f0-9]{20}$")


@router.get("/usage", dependencies=[Depends(admin.authenticated)])
def usage():
    # Historical attempts from before guest research became counts-only.
    rows = store.rows("select hits from throttle where id='guest:105b'")
    return dict(enabled=False, calls=rows[0]["hits"] if rows else 0)


def evidence(question, data):
    rows = data["results"]["rows"]
    if question.snapshot != digest(rows):
        raise HTTPException(
            409, "Published counts changed. Refresh and check the evidence again."
        )
    group = [r for r in rows if r["lang"] == question.language and r["research_ready"]]
    focus = next((r for r in group if r["target"] == question.target), None)
    if not focus:
        raise HTTPException(409, "This group has too little support for research.")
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
        mode="offline",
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
                    "These are completed, cleared public sessions. Sessions can include multiple votes.",
                    "Non-matches include uncertain votes. Do not infer which other emotion was heard.",
                    "No matched wording, voice or playback controls. No causal claims.",
                ],
            )
        ],
        "design_followup": [dict(ref="E8.1", allowed=list(h.DESIGNS))],
    }
    if len(group) > 1:
        safe["get_confusion_matrix"] = [
            measurement(r, f"E2.{i + 1}") for i, r in enumerate(group)
        ]
    if question.compare:
        other = next((r for r in group if r["target"] == question.compare), None)
        if not other or question.compare == question.target:
            raise HTTPException(409, "Choose a second released emotion.")
        safe["get_confusion_matrix"] = [
            measurement(focus, "E2.1"),
            measurement(other, "E2.2"),
        ]
        q.tool = "get_confusion_matrix"
    return q, dict(safe=safe, barriers=[])


def exports(q, data, finding):
    # Only fields reconstructed on the server. No guest-provided text or owner records.
    matrix = []
    for row in data["results"]["rows"]:
        if row["lang"] != q.scope.language or row["votes"] < 10 or row["sessions"] < 5:
            continue
        item = {key: row[key] for key in ("target", "votes", "sessions")}
        if row["research_ready"]:
            item["correct"] = row["recognized"]
        matrix.append(item)
    cautions = [
        "Guest analysis of cleared public sessions. No owner approval.",
        *finding["evidence"]["check_confounders"][0]["cautions"],
    ]
    if finding["compare"]:
        other = next(r for r in matrix if r["target"] == finding["compare"])
        cautions.append(
            f"Comparison group — {other['target']}, {other['correct']} matches in {other['votes']} votes from {other['sessions']} sessions."
        )
    portable = dict(
        version=2,
        min_votes=10,
        min_sessions=5,
        snapshot=q.snapshot,
        captured=finding["captured"],
        language=q.scope.language,
        method=q.scope.method,
        audience="all",
        protocol="all",
        tool=q.tool,
        target=q.target,
        design=finding["design"],
        engine=finding["model"],
        steps=list(dict.fromkeys([q.tool, "check_confounders", *finding["tools"]])),
        matrix=matrix,
        cautions=cautions,
        hypothesis=finding["hypothesis"],
    )
    archive = routes.package([portable], guest=True)
    return dict(redacted=portable, cowork=base64.b64encode(archive).decode("ascii"))


def counts_only(question: Question, request: Request):
    if request.headers.get("x-studio-action") != "investigate":
        raise HTTPException(403, "Open a new investigation from Studio.")
    # Never accept a paid run here, even from an old tab with a valid owner cookie.
    # Owner Studio requires its own session, CSRF, snapshot preview and cost approval.
    if question.mode != "offline":
        raise HTTPException(401, "Sign in as owner in Studio to use Quick or Deep.")
    return question


@router.post("/research")
def investigate(
    question: Question = Depends(counts_only), data=Depends(explore.report)
):
    q, analysis = evidence(question, data)
    issued = {
        k: v
        for k, v in analysis["safe"].items()
        if k in {q.tool, "get_emotion_breakdown", "check_confounders"}
    }
    decision = h.Decision(
        refs=[item["ref"] for item in issued[q.tool]],
        hypothesis="unknown",
        experiment="repeat",
    )
    finding = dict(
        compare=question.compare,
        snapshot=q.snapshot,
        captured=data["results"]["captured"],
        language=q.scope.language,
        method=q.scope.method,
        target=q.target,
        model="Offline",
        mode=question.mode,
        calls=0,
        total=None,
        hypothesis=h.IDEAS[decision.hypothesis],
        design=decision.experiment,
        experiment=h.DESIGNS[decision.experiment],
        refs=decision.refs,
        evidence=issued,
        tools=[],
    )
    return finding | exports(q, data, finding)
