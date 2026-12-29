"""Bounded 105B tool loop. Never send the Studio report, free text or provider IDs."""

from __future__ import annotations

import json
import re
from fractions import Fraction
from time import monotonic
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app import preparation
from app.evidence import EMOTIONS, LABELS, TOOLS, disclosure

DESIGNS = {
    "contrast": "Compare requested and commonly mistaken emotions on identical wording, voice and settings.",
    "repeat": "Repeat one generation three times with identical settings. Balance exposure across new sessions.",
    "wording": "Compare open and emotionally suggestive wording with the same requested delivery and voice.",
    "voice": "Use the same wording, emotion and settings with two eligible voices. Voice style may differ.",
    "length": "Plan matched 1, 2, 4 and 6 sentence passages with explicit end judgments in a separate study.",
    "coverage": "Recruit fresh blind sessions and balance exposure before comparing groups.",
}
IDEAS = {
    "delivery": "Delivery strength may affect recognition.",
    "wording": "Sentence meaning may influence judgments.",
    "mix": "Voice, wording or listener mix could contribute.",
    "variation": "Repeated generation may change the performance.",
    "unknown": "These judgments alone cannot explain the cause.",
}
DEFAULTS = {
    "compare_wordings": "wording",
    "analyze_text_cues": "wording",
    "compare_voices": "voice",
    "compare_voice_languages": "voice",
    "analyze_duration": "length",
    "analyze_fading": "length",
    "check_take_consistency": "repeat",
    "get_coverage_gaps": "coverage",
}


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Scope(Strict):
    min_votes: int = Field(default=10, ge=3, le=10000)
    min_sessions: int = Field(default=5, ge=2, le=10000)
    language: str
    audience: Literal["all", "professional", "native", "other"] = "all"
    protocol: Literal["all", "legacy", "2"] = "all"
    cohort: str = Field(default="all", pattern="^(all|[a-f0-9]{20})$")
    method: Literal["listening_checks", "self_reported"]


class Investigation(Strict):
    scope: Scope
    snapshot: str = Field(pattern="^[a-f0-9]{20}$")
    tool: str
    target: str
    heard: str = ""
    mode: Literal["offline", "quick", "agent"] = "offline"


class Decision(Strict):
    refs: list[str] = Field(min_length=1, max_length=8)
    hypothesis: Literal["delivery", "wording", "mix", "variation", "unknown"]
    experiment: Literal["contrast", "repeat", "wording", "voice", "length", "coverage"]


def analyze(w, q):
    """Build private drill-down and a separate allowlist of sendable measurements."""
    if q.tool not in TOOLS or q.target not in EMOTIONS or q.heard not in ("", *LABELS):
        raise ValueError("Unknown tool or emotion")
    row = next(r for r in w["matrix"] if r["group"] == q.target)
    alternatives = [k for k in EMOTIONS if k != q.target]
    high = max(row["heard"][k] for k in alternatives)
    choices = [k for k in alternatives if high and row["heard"][k] == high]
    selected = q.heard or (choices[0] if choices else "")
    takes = [c for c in w["details"].values() if c["intended_emotion"] == q.target]
    barriers = []
    minimum = f"{q.scope.min_votes} votes from {q.scope.min_sessions} sessions"
    limits = [
        "Sessions can contain repeated judgments. These are descriptive results.",
        (
            "Self-reported understanding. No scored checks."
            if q.scope.method == "self_reported"
            else "Two listening checks passed."
        ),
    ]
    limits.append(
        f"Exploratory minimum per group · {minimum}. Small samples can be unstable."
    )
    if len(w["protocols"]) > 1:
        limits.append("Early answers and legacy playback are pooled.")
    if len({c["voice"] for c in takes}) <= 1:
        limits.append("At most one voice for this target.")
    if any(not c["supported"] for c in takes):
        limits.append("Some takes lack individual support.")
    if any(c["bulk"] for c in takes):
        limits.append(
            "Includes bulk approvals. Individual listening and pronunciation checks are unverified."
        )
    if not w["reviewed"]:
        barriers.append("Review contributing recordings before promoting this finding.")
    if q.scope.language in ("all", "self") and q.tool != "compare_languages":
        barriers.append("Choose one study language for a finding.")
    if not row["supported"]:
        barriers.append(f"Collect at least {minimum} for this target.")
    if q.tool == "get_confusion_matrix" and not all(
        r["supported"] for r in w["matrix"]
    ):
        barriers.append(f"Each target needs at least {minimum}.")
    if q.heard and not row["heard"][q.heard]:
        barriers.append("The selected response has no observations.")
    slices = w["tools"][q.target]
    if q.tool in slices:
        candidates = slices[q.tool]
        if len(candidates) < 2 or not all(c["supported"] for c in candidates):
            barriers.append(f"Need at least two comparable groups with {minimum} each.")
        if q.tool == "analyze_text_cues" and any(
            c["group"] == "No cue" for c in candidates
        ):
            barriers.append("Missing Prism cues. Check the wording independently.")
        if q.tool == "analyze_fading":
            limits.append("Length alone cannot establish fading.")
            barriers.append(
                "Verify an explicit end-of-clip question in a dedicated study before reporting fading."
            )
        if q.tool in ("compare_languages", "compare_voice_languages"):
            limits.append(
                "Translation, speaker identity and style can differ. No language effect is established."
            )
    if q.tool == "compare_audiences" and q.scope.audience not in (
        "all",
        "professional",
    ):
        barriers.append("Select an audience covering both first-language groups.")
    safe = {}

    def put(name, items):
        if items:
            safe[name] = [
                dict(item, ref=f"E{list(TOOLS).index(name) + 1}.{i + 1}")
                for i, item in enumerate(items)
            ]

    if not barriers:
        put("get_coverage", [disclosure(w["total"])])
        put("check_confounders", [dict(cautions=limits)])
        put("get_coverage_gaps", [dict(remaining=sum(c["gap"] for c in w["coverage"]))])
        put("design_followup", [dict(allowed=list(DESIGNS))])
        focus = disclosure(row)
        if (
            selected
            and 5 <= row["heard"][selected] <= row["votes"] - 5
            and (
                selected in (q.target, "unsure")
                or row["confused"] - row["heard"][selected] >= 5
            )
        ):
            focus = {
                "votes": row["votes"],
                "sessions": row["sessions"],
                "response": selected,
                "count": row["heard"][selected],
            }
        put("get_emotion_breakdown", [dict(focus, target=q.target)])
        if all(r["supported"] for r in w["matrix"]):
            put(
                "get_confusion_matrix",
                [
                    dict(
                        target=r["group"],
                        votes=r["votes"],
                        **(
                            {"confused": r["confused"]}
                            if 5 <= r["confused"] <= r["votes"] - 5
                            else {}
                        ),
                    )
                    for r in w["matrix"]
                ],
            )
        for name, group in slices.items():
            if name == "analyze_fading" or (
                name == "analyze_text_cues"
                and any(r["group"] == "No cue" for r in group)
            ):
                continue
            if 2 <= len(group) <= 12 and all(x["supported"] for x in group):
                put(
                    name,
                    [
                        dict(
                            code=f"G{i + 1}",
                            block=x.get("block", 0),
                            **(
                                {"meaning": x["group"]}
                                if name
                                in (
                                    "compare_audiences",
                                    "analyze_duration",
                                    "analyze_naturalness",
                                    "analyze_word_errors",
                                    "compare_languages",
                                )
                                else {}
                            ),
                            **disclosure(x),
                        )
                        for i, x in enumerate(group)
                    ],
                )
    design = "coverage" if barriers else DEFAULTS.get(q.tool, "contrast")
    observed = f"{q.target.title()} · {row['correct']} recognized, {row['confused']} confused and {row['unsure']} uncertain out of {row['votes']} votes from {row['sessions']} sessions."
    if selected:
        observed += f" Heard as {selected} in {row['heard'][selected]} judgments."
    if len(choices) > 1 and not q.heard:
        observed += " Tied alternatives · " + ", ".join(choices) + "."
    if q.tool in slices and not barriers:
        first, second = candidates[:2]
        observed += (
            f" In the first comparison, G1 had {first['correct']} matches in {first['votes']} judgments "
            f"and G2 had {second['correct']} in {second['votes']}. Compare within each set only."
        )
    if q.tool == "get_coverage":
        observed += f" Overall · {w['total']['votes']} judgments from {w['total']['sessions']} sessions in this selection."
    if q.tool == "get_confusion_matrix" and not barriers:
        top = max(Fraction(r["confused"], r["votes"]) for r in w["matrix"])
        tied = [
            r["group"]
            for r in w["matrix"]
            if Fraction(r["confused"], r["votes"]) == top
        ]
        observed += (
            (" Highest observed confusion rate · " + ", ".join(tied) + ".")
            if top
            else " No confusion recorded."
        )
    if q.tool == "get_coverage_gaps":
        observed += f" Current selection needs {sum(c['gap'] for c in w['coverage'])} additional judgments in this slice to reach {q.scope.min_votes} per take."
    return dict(
        observed=observed,
        limits=limits,
        barriers=barriers,
        alternative=selected,
        design=design,
        rows=slices.get(q.tool, []),
        safe=safe,
        ref=row["ref"],
    )


def messages_for(q, analysis, quick):
    safe = analysis["safe"]
    initial = {
        k: safe[k]
        for k in dict.fromkeys(("get_emotion_breakdown", "check_confounders", q.tool))
        if k in safe
    }
    context = dict(
        language=q.scope.language,
        method=q.scope.method,
        audience=q.scope.audience,
        playback=q.scope.protocol,
        task=TOOLS[q.tool],
        target=q.target,
        evidence=initial,
    )
    context["required_reference"] = initial[q.tool][0]["ref"]
    prompt = (
        "Review one blind speech study. Request relevant tools to check competing explanations when available. "
        "Group codes are local to each tool. Missing fields are suppressed, never zeros. No causal claims. "
        "Choose a controlled follow-up. Request at most two relevant tools per step, then decide. Final answer MUST be one JSON object. "
        "Use exactly these three keys with no extra prose or Markdown. Include required_reference in refs. "
        'Example format {"refs":["E3.1"],"hypothesis":"mix","experiment":"voice"}. '
        "Use actual evidence refs only. Allowed hypothesis values "
        + ", ".join(IDEAS)
        + ". Allowed experiment values "
        + ", ".join(DESIGNS)
        + "."
    )
    return [
        {"role": "system", "content": prompt},
        {"role": "user", "content": json.dumps(context)},
    ], initial


def invoke(messages, tools, seconds):
    args = dict(
        model="sarvam-105b",
        messages=messages,
        max_tokens=1200,
        reasoning_effort=None,
        request_options={"max_retries": 0, "timeout_in_seconds": seconds},
    )
    if tools:
        args.update(tools=tools, tool_choice="auto")
    elif len(messages) == 2:
        args["response_format"] = {"type": "json_object"}
    return preparation.call(
        "CHAT", "research", lambda client: client.chat.completions(**args)
    )


def run_model(q, analysis, budget, job):
    safe = analysis["safe"]
    if q.tool not in safe or analysis["barriers"] or budget not in (1, 4):
        raise ValueError
    messages, issued = messages_for(q, analysis, budget == 1)
    deadline = monotonic() + 90
    used = set()
    for i in range(budget):
        tools = (
            [
                {
                    "type": "function",
                    "function": {
                        "name": name,
                        "description": TOOLS[name],
                        "parameters": {
                            "type": "object",
                            "properties": {},
                            "additionalProperties": False,
                        },
                    },
                }
                for name in safe
                if name not in issued
            ]
            if i + 1 < budget and len(used) < 8
            else []
        )
        if (
            job["cancel"]
            or monotonic() >= deadline
            or len(json.dumps([messages, tools]).encode()) > 7900
        ):
            raise ValueError
        job["calls"] += 1
        if hasattr(job, "checkpoint"):
            job.checkpoint()
        message = (
            invoke(messages, tools, max(0.1, deadline - monotonic())).choices[0].message
        )
        if job["cancel"] or monotonic() >= deadline:
            raise ValueError
        if not message.tool_calls:
            content = (message.content or "").strip()
            if content.startswith("```json") and content.endswith("```"):
                content = content[7:-3].strip()
            decision = Decision.model_validate_json(content)
            if len(set(decision.refs)) != len(decision.refs):
                raise ValueError
            refs = {item["ref"] for rows in issued.values() for item in rows}
            if (
                not set(decision.refs) <= refs
                or issued[q.tool][0]["ref"] not in decision.refs
            ):
                raise ValueError
            return decision, issued
        if not tools or len(used) + len(message.tool_calls) > 8:
            raise ValueError
        calls = []
        results = []
        for request in message.tool_calls:
            name = request.function.name
            if (
                name not in safe
                or name in issued
                or request.id in used
                or not re.fullmatch("[a-zA-Z0-9_-]{1,128}", request.id)
                or json.loads(request.function.arguments) != {}
            ):
                raise ValueError
            used.add(request.id)
            issued[name] = safe[name]
            calls.append(
                dict(
                    id=request.id,
                    type="function",
                    function=dict(name=name, arguments="{}"),
                )
            )
            results.append(
                dict(
                    role="tool", tool_call_id=request.id, content=json.dumps(safe[name])
                )
            )
            job["events"].append(name)
        messages.extend(
            [dict(role="assistant", tool_calls=calls, content=""), *results]
        )
    raise ValueError
