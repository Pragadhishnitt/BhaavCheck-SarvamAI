"""Pure analysis of one owner snapshot. Only disclosure() can feed an external tool."""

import json
import re
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from hashlib import sha256

from app.lab import EMOTIONS

TOOLS = {
    "get_coverage": "Check study coverage",
    "get_confusion_matrix": "Compare requested emotions",
    "get_emotion_breakdown": "Trace a mistaken emotion",
    "compare_wordings": "Compare sentence groups",
    "check_take_consistency": "Compare repeated takes",
    "check_confounders": "Check study limitations",
    "get_coverage_gaps": "Find recordings needing votes",
    "design_followup": "Design a controlled follow-up",
    "compare_voices": "Compare matched voices",
    "compare_voice_languages": "Compare voice origins",
    "analyze_text_cues": "Compare wording cues",
    "analyze_naturalness": "Investigate robotic flags",
    "analyze_word_errors": "Investigate word errors",
    "analyze_duration": "Compare short and long clips",
    "analyze_fading": "Check for end-of-clip evidence",
    "compare_audiences": "Compare first languages",
    "compare_languages": "Compare matched translations",
}
LABELS = (*EMOTIONS, "unsure")


def digest(value):
    return sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()[
        :20
    ]


def stats(group, rows, minimum=(10, 5)):
    counts = Counter(v["heard_emotion"] for v in rows)
    n = len(rows)
    correct = sum(v["heard_emotion"] == v["intended_emotion"] for v in rows)
    sessions = len({v["listener_id"] for v in rows})
    return dict(
        group=group,
        votes=n,
        sessions=sessions,
        correct=correct,
        confused=n - correct - counts["unsure"],
        unsure=counts["unsure"],
        supported=n >= minimum[0] and sessions >= minimum[1],
        heard={key: counts[key] for key in LABELS},
        robotic=sum(bool(v["flag_robotic"]) for v in rows),
        wrong_word=sum(bool(v["flag_wrong_word"]) for v in rows),
    )


def groups(votes, key):
    result = defaultdict(list)
    for v in votes:
        result[key(v)].append(v)
    return result


def by(votes, key, minimum=(10, 5)):
    return [
        dict(stats(k, rows, minimum), clips=sorted({r["clip_id"] for r in rows}))
        for k, rows in sorted(groups(votes, key).items())
    ]


def protocol(v):
    try:
        return "2" if json.loads(v["choices"])[0].get("protocol") == 2 else "legacy"
    except (IndexError, KeyError, TypeError, ValueError, AttributeError):
        return "legacy"


def cohort(v):
    return digest(v["cohort"])


def origin(voice):
    match = re.search(r"_([a-z]{2})_", voice)
    return match[1] if match else "unknown"


def comparisons(rows, minimum=(10, 5)):
    """Stratify on actual shared settings. No inferred translations from similar strings."""
    output = {}

    def paired(tool, keys, split, pool=rows, exact=None):
        found = []
        number = 0
        for block in groups(pool, lambda r: tuple(r[k] for k in keys)).values():
            parts = groups(block, lambda v: v[split])
            if len(parts) < 2 or (exact and set(parts) != exact):
                continue
            number += 1
            for name, subset in sorted(parts.items()):
                found.append(
                    dict(
                        stats(str(name), subset, minimum),
                        block=number,
                        clips=sorted({v["clip_id"] for v in subset}),
                    )
                )
        output[tool] = found

    base = ["study_language", "sentence", "intended_emotion", "config", "protocol"]
    paired("check_take_consistency", base + ["voice", "experiment_id"], "take_no")
    paired("compare_voices", base, "voice")
    paired(
        "compare_voice_languages",
        base,
        "origin",
        [r for r in rows if r["origin"] != "unknown"],
    )
    paired(
        "compare_languages",
        ["translation", "intended_emotion", "protocol", "config"],
        "study_language",
        [r for r in rows if r["translation"]],
    )
    paired(
        "analyze_fading",
        ["pair_group", "study_language", "voice", "intended_emotion", "config"],
        "sentence_count",
        [
            r
            for r in rows
            if r["pair_group"]
            and r["protocol"] == "legacy"
            and r["sentence_count"] in (1, 2, 4, 6)
            and r["duration"] >= 10
        ],
        {1, 2, 4, 6},
    )
    return output


def build(votes, inventory, scope, rounds, captured):
    from functools import partial

    scope = {"min_votes": 10, "min_sessions": 5, **scope}
    minimum = (scope["min_votes"], scope["min_sessions"])
    measure = partial(stats, minimum=minimum)
    split_by = partial(by, minimum=minimum)
    votes = sorted(votes, key=lambda r: (r["listener_id"], r["clip_id"]))
    for v in votes:
        v["origin"] = origin(v["voice"])
        settings = json.loads(v["settings"] or "{}")
        v["config"] = digest(
            [
                v["model"],
                {
                    k: val
                    for k, val in settings.items()
                    if k not in ("comparison", "takes", "emotions", "voice", "language")
                },
            ]
        )
    snapshot = digest(["v4.1", scope, votes, inventory])
    words = sorted({(v["study_language"], v["sentence"]) for v in votes})
    codes = {pair: f"W{i + 1:02}" for i, pair in enumerate(words)}
    for v in votes:
        v["wording"] = codes[v["study_language"], v["sentence"]]
    targets = groups(votes, lambda r: r["intended_emotion"])
    matrix = [dict(measure(t, targets[t]), ref=f"{snapshot}-{t}") for t in EMOTIONS]
    counts = Counter(v["clip_id"] for v in votes)
    coverage = []
    for lang, record in inventory.items():
        rows = [v for v in votes if v["study_language"] == lang]
        clips = record["clips"]
        missing = [max(0, max(minimum) - counts[c]) for c in clips]
        coverage.append(
            dict(
                measure(lang, rows),
                selected=len(clips),
                ready=missing.count(0),
                deficits=[
                    dict(clip=cid, needed=gap)
                    for cid, gap in zip(clips, missing, strict=True)
                    if gap
                ],
                gap=sum(missing),
                paused=record["paused"],
                targets=[
                    measure(t, [r for r in rows if r["intended_emotion"] == t])
                    for t in EMOTIONS
                ],
            )
        )
    details = {}
    for cid, values in groups(votes, lambda r: r["clip_id"]).items():
        v = values[0]
        details[cid] = {
            k: v[k]
            for k in (
                "wording",
                "voice",
                "study_language",
                "sentence",
                "intended_emotion",
                "take_no",
                "duration",
                "prediction",
                "request_id",
                "reviewed",
            )
        }
        details[cid].update(
            measure(cid, values),
            bulk=bool(v.get("bulk")),
            per_sentence=bool(json.loads(v["settings"] or "{}").get("per_sentence")),
            protocols=sorted({r["protocol"] for r in values}),
            config=v["config"],
        )

    comparisons_by_tool = comparisons(votes, minimum)
    tools = {}
    for t in EMOTIONS:
        subset = targets[t]
        tools[t] = {
            "compare_wordings": split_by(subset, lambda v: v["wording"]),
            "analyze_text_cues": split_by(
                subset, lambda v: v["prediction"] or "No cue"
            ),
            "analyze_naturalness": split_by(
                subset, lambda v: "Reported" if v["flag_robotic"] else "Unflagged"
            ),
            "analyze_word_errors": split_by(
                subset, lambda v: "Reported" if v["flag_wrong_word"] else "Unflagged"
            ),
            "analyze_duration": split_by(
                subset,
                lambda v: "10s or longer" if v["duration"] >= 10 else "Under 10s",
            ),
            "compare_audiences": split_by(
                subset, lambda v: "Matched" if v["native"] else "Other"
            ),
        }
        for name, rows in comparisons_by_tool.items():
            tools[t][name] = [
                x for x in rows if details[x["clips"][0]]["intended_emotion"] == t
            ]
    dates = split_by(
        votes,
        lambda v: (
            datetime.fromtimestamp(
                v["completed_at"], timezone(timedelta(hours=5, minutes=30))
            )
            .date()
            .isoformat()
        ),
    )
    return dict(
        snapshot=snapshot,
        captured=captured,
        scope=scope,
        rounds=rounds,
        total=measure("All", votes),
        matrix=matrix,
        coverage=coverage,
        details=details,
        timeline=dates,
        protocols=split_by(votes, lambda v: v["protocol"]),
        tools=tools,
        names=TOOLS,
        reviewed=all(v["reviewed"] for v in votes),
    )


def disclosure(row):
    """Release only supported groups. Hide small cells and their complements."""
    if not row["supported"]:
        return None
    out = dict(votes=row["votes"], sessions=row["sessions"])
    for name in ("correct", "confused", "unsure", "robotic", "wrong_word"):
        if min(row[name], row["votes"] - row[name]) >= 5:
            out[name] = row[name]
    # Avoid reconstructing a suppressed component of a three-way partition.
    if any(k not in out for k in ("correct", "confused", "unsure")):
        out.pop("correct", None)
        out.pop("unsure", None)
    return out
