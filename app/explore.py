"""Aggregate-only guest results from completed, cleared public study cohorts."""

import asyncio
from datetime import datetime, timezone
from pathlib import Path
from time import monotonic

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from app import research, store
from app.evidence import digest

router = APIRouter()
HOST = "bhaavcheck-studio.vercel.app"
LANGUAGES = {
    "ta": "Tamil",
    "hi": "Hindi",
    "en": "English",
    "te": "Telugu",
    "ml": "Malayalam",
    "kn": "Kannada",
    "bn": "Bengali",
    "mr": "Marathi",
    "gu": "Gujarati",
    "pa": "Punjabi",
    "od": "Odia",
}
EMOTIONS = research.LABELS[:-1]
_lock = asyncio.Lock()
_cached = None
_expires = 0


def aggregate_rows():
    """Capture both admission methods in a single SQL statement."""
    queries = [
        research.eligible_query(self_reported=method, emotion_counts=True)
        for method in (False, True)
    ]
    sql = " union all ".join(
        f"select {int(method)} as admission, grouped.* from ({query}) grouped"
        for method, (query, _) in enumerate(queries)
    )
    return store.rows(sql, *(arg for _, args in queries for arg in args))


def project_counts(rows):
    captured = datetime.now(timezone.utc).isoformat()
    totals = {k: dict(lang=k, votes=0, sessions=0) for k in LANGUAGES}
    results = []
    seen = set()
    for row in rows:
        lang, target = row["lang"], row["target"]
        if lang not in LANGUAGES or row["admission"] != int(
            lang in research.SELF_REPORT_LANGUAGES
        ):
            continue
        if (lang, target) in seen:
            raise ValueError("Unexpected duplicate group")
        seen.add((lang, target))
        votes, sessions = row["votes"], row["sessions"]
        cells = {key: row[key] for key in research.LABELS}
        if (
            any(type(n) is not int or n < 0 for n in (votes, sessions, *cells.values()))
            or not 1 <= sessions <= votes
            or sum(cells.values()) != votes
        ):
            raise ValueError("Inconsistent aggregate")
        if target is None:
            totals[lang] = dict(lang=lang, votes=votes, sessions=sessions)
            continue
        if target not in EMOTIONS:
            raise ValueError("Unknown target")
        supported = votes >= 10 and sessions >= 5
        results.append(
            dict(
                lang=lang,
                target=target,
                sessions=sessions,
                votes=votes,
                recognized=cells[target],
                breakdown=cells,
                research_ready=supported
                and row["matched_sessions"] >= 5
                and row["other_sessions"] >= 5,
            )
        )
    results.sort(key=lambda r: (r["lang"], r["target"]))
    return dict(
        languages=LANGUAGES,
        progress=dict(captured=captured, rows=list(totals.values())),
        results=dict(captured=captured, rows=results),
        snapshot=digest(results),
    )


@router.get("/explore")
def explore():
    return FileResponse(Path(__file__).parent / "static/explore.html")


@router.get("/api/explore")
async def report():
    global _cached, _expires
    async with _lock:
        if monotonic() >= _expires:
            try:
                _cached = project_counts(await asyncio.to_thread(aggregate_rows))
                _expires = monotonic() + 25
            except (KeyError, TypeError, ValueError, OverflowError):
                _cached = None
                _expires = monotonic() + 5
        if _cached is None:
            raise HTTPException(503, "The public reports are temporarily unavailable.")
        return _cached
