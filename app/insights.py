"""Local, deterministic evidence for the owner Results view. No provider calls."""

import hashlib
import json
from fractions import Fraction

from app.lab import EMOTIONS


def confusion_brief(rows, language, audience, captured_at, minimum=(10, 0)):
    """Only accept the grouped confusion table. Keep sparse observations local."""
    counts = {r["group"]: r for r in rows}
    evidence = []
    for target in EMOTIONS:
        row = counts.get(target, {})
        heard = {e: row.get(e, 0) for e in (*EMOTIONS, "unsure")}
        n = sum(heard.values())
        if n != row.get("votes", 0):
            raise ValueError("Inconsistent confusion totals")
        evidence.append(
            dict(
                target=target,
                votes=n,
                sessions=row.get("listeners", 0),
                heard=heard,
                confused=n - heard[target] - heard["unsure"],
            )
        )
    key = json.dumps([language, audience, evidence, minimum], sort_keys=True)
    snapshot = hashlib.sha256(key.encode()).hexdigest()[:16]
    for i, item in enumerate(evidence):
        item["ref"] = f"{snapshot}-{i + 1}"
    result = dict(
        snapshot=snapshot,
        captured_at=captured_at,
        language=language,
        audience=audience,
        evidence=evidence,
        leaders=[],
    )
    if language == "all":
        result["next"] = "Select one language to compare intended emotions."
    elif any(r["votes"] < minimum[0] or r["sessions"] < minimum[1] for r in evidence):
        result["next"] = (
            f"Preliminary sample. Each emotion needs {minimum[0]} votes from {minimum[1]} sessions."
        )
    elif not any(r["confused"] for r in evidence):
        result["next"] = (
            "No other emotion was selected. Check the uncertain responses separately."
        )
    else:
        rates = [Fraction(r["confused"], r["votes"]) for r in evidence]
        highest = max(rates)
        result["leaders"] = [
            row["ref"]
            for row, rate in zip(evidence, rates, strict=True)
            if rate == highest
        ]
        result["next"] = (
            "Compare the leading target with its most common alternative on the same "
            "open-ended wording with one fixed voice and speed. Use fresh blind listeners."
        )
    return result
