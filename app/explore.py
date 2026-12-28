"""Guest Studio reads the same two releases as anonymous dashboard visitors."""

import asyncio
from datetime import datetime
from pathlib import Path
from time import monotonic

from app.evidence import digest

import httpx
from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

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
EMOTIONS = ("happy", "sad", "angry", "fear", "neutral")
SOURCES = {
    "progress": "https://bhaavcheck-progress.vercel.app/api/results",
    "public_results": "https://bhaavcheck-judges.vercel.app/api/results",
}
_lock = asyncio.Lock()
_cached = None
_expires = 0


def count(value, minimum=0):
    if type(value) is not int or value < minimum:
        raise ValueError
    return value


def project(payload, mode):
    """Never relay raw JSON, saved work or a report that has switched to private mode."""
    if payload["mode"] != mode or mode not in SOURCES:
        raise ValueError
    captured = datetime.fromisoformat(payload["captured"])
    if captured.tzinfo is None:
        raise ValueError
    seen = set()
    rows = []
    for row in payload["rows"]:
        lang = row["lang"]
        results = mode == "public_results"
        target = row["target"] if results else ""
        key = (lang, target)
        if lang not in LANGUAGES or key in seen or (results and target not in EMOTIONS):
            raise ValueError
        seen.add(key)
        votes = count(row["votes"], 10 if results else 0)
        sessions = count(row["sessions"], 5 if results else 0)
        if sessions > votes:
            raise ValueError
        item = dict(lang=lang, votes=votes, sessions=sessions)
        if results:
            correct = row["recognized"]
            if correct is not None and count(correct, 5) > votes - 5:
                raise ValueError
            breakdown = row.get("breakdown") if correct is not None else None
            if breakdown is not None:
                if (
                    not set(breakdown) <= {*EMOTIONS, "unsure"}
                    or sum(count(n, 5) for n in breakdown.values()) != votes
                    or breakdown.get(target) != correct
                ):
                    raise ValueError
            item.update(target=target, recognized=correct, breakdown=breakdown)
        rows.append(item)
    if mode == "progress" and len(rows) != len(LANGUAGES):
        raise ValueError
    return dict(captured=captured.isoformat(), rows=rows)


async def fetch(mode):
    async with httpx.AsyncClient(
        timeout=7, trust_env=False, follow_redirects=False
    ) as client:
        response = await client.get(SOURCES[mode])
        response.raise_for_status()
        return project(response.json(), mode)


@router.get("/explore")
def explore():
    return FileResponse(Path(__file__).parent / "static/explore.html")


@router.get("/api/explore")
async def report():
    global _cached, _expires
    async with _lock:
        if monotonic() >= _expires:
            try:
                progress, results = await asyncio.gather(
                    fetch("progress"), fetch("public_results")
                )
                _cached = dict(
                    languages=LANGUAGES,
                    progress=progress,
                    results=results,
                    snapshot=digest(results["rows"]),
                )
                _expires = monotonic() + 25
            except (httpx.HTTPError, KeyError, TypeError, ValueError, OverflowError):
                _cached = None
                _expires = monotonic() + 5
        if _cached is None:
            raise HTTPException(503, "The public reports are temporarily unavailable.")
        return _cached
