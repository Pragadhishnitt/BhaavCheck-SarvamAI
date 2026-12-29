"""Standalone aggregate dashboard. No dependency on Studio or voter configuration."""

import hashlib
import json
import os
import secrets
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import psycopg
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from psycopg.rows import dict_row

STATIC = Path(__file__).resolve().parent / "static"
# Only these public files may outlive a deployment in a browser cache.
ASSETS = {
    "/static/" + name: hashlib.sha256((STATIC / name).read_bytes()).hexdigest()[:16]
    for name in ("style.css", "results.js", "icon.svg")
}
INDEX = (STATIC / "index.html").read_text(encoding="utf-8")
for path, version in ASSETS.items():
    INDEX = INDEX.replace(f'"{path}"', f'"{path}?v={version}"')

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.mount("/static", StaticFiles(directory=STATIC))
LANGUAGES = dict(
    ta="Tamil",
    hi="Hindi",
    en="English",
    te="Telugu",
    ml="Malayalam",
    kn="Kannada",
    bn="Bengali",
    mr="Marathi",
    gu="Gujarati",
    pa="Punjabi",
    od="Odia",
)
EMOTIONS = ("happy", "sad", "angry", "fear", "neutral")
lock = threading.Lock()
cache = {}


@app.middleware("http")
async def private(request, call_next):
    response = await call_next(request)
    response.headers.update(
        {
            "Cache-Control": "private, no-store",
            "X-Robots-Tag": "noindex, nofollow",
            "Content-Security-Policy": "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
            "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff",
        }
    )
    version = ASSETS.get(request.url.path)
    if (
        version
        and request.method == "GET"
        and response.status_code == 200
        and "set-cookie" not in response.headers
        and request.query_params.get("v") == version
    ):
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        response.headers["Vercel-CDN-Cache-Control"] = "public, s-maxage=86400"
    return response


@app.get("/")
async def index():
    response = HTMLResponse(INDEX)
    if os.getenv("DASHBOARD_MODE") in ("progress", "public_results"):
        response.headers["Link"] = "</api/results>; rel=preload; as=fetch; crossorigin"
    return response


def query(mode):
    with psycopg.connect(
        os.environ["REPORTING_URL"],
        row_factory=dict_row,
        connect_timeout=5,
        prepare_threshold=None,
        sslmode="require",
    ) as db:
        # Send setup and the access check together, before reading any report.
        with db.pipeline():
            db.execute("set transaction read only")
            db.execute("set local statement_timeout='5s'")
            # Fail closed if a credential can see raw study data or the other endpoint.
            privileges = db.execute(
                """select has_table_privilege(current_user,'public.votes','SELECT')
                or has_table_privilege(current_user,'public.listeners','SELECT')
                or has_function_privilege(current_user,%s,'EXECUTE') as excessive""",
                (
                    (
                        "bc_reporting.judge()"
                        if mode == "progress"
                        else "bc_reporting.progress()"
                    ),
                ),
            )
        result = privileges.fetchone()
        if result["excessive"]:
            raise PermissionError
        sql = (
            "select * from bc_reporting.progress()"
            if mode == "progress"
            else "select * from bc_reporting.judge()"
        )
        return db.execute(sql).fetchall()


def approved():
    # Explicit projection from separately approved Studio exports. Never echo free text.
    output = []
    for x in json.loads(os.environ.get("APPROVED_RESULTS", "[]")):
        assert_fields = (
            x["language"] in LANGUAGES
            and x["target"] in EMOTIONS
            and x["design"]
            in ("contrast", "repeat", "voice", "wording", "coverage", "length")
            and x["version"] == 1
            and x["protocol"] in ("all", "2", "legacy")
            and x["audience"] == "all"
            and x["method"]
            == (
                "self_reported"
                if x["language"] in ("bn", "mr", "gu", "pa", "od")
                else "listening_checks"
            )
        )
        key = x["snapshot"]
        if (
            not assert_fields
            or len(key) != 20
            or any(c not in "abcdef0123456789" for c in key)
        ):
            raise ValueError
        row = next(r for r in x["matrix"] if r["target"] == x["target"])
        n, s, c = row["votes"], row["sessions"], row.get("confused")
        if not all(type(i) is int for i in (n, s, c)) or not (
            5 <= s <= n and 5 <= c <= n - 5
        ):
            raise ValueError
        output.append(
            dict(
                snapshot=key,
                date=datetime.fromisoformat(x["captured"]).date().isoformat(),
                lang=x["language"],
                protocol=x["protocol"],
                target=x["target"],
                votes=n,
                sessions=s,
                confused=c,
                design=x["design"],
            )
        )
    return output


@app.get("/api/results")
def read(authorization: str = Header(default="")):
    mode = os.environ.get("DASHBOARD_MODE")
    if mode not in ("progress", "judge", "public_results"):
        raise HTTPException(503, "Dashboard unavailable")
    if mode == "judge":
        hashes = os.environ.get("JUDGE_INVITE_HASHES", "").split(",")
        token = authorization.removeprefix("Bearer ")
        digest = hashlib.sha256(token.encode()).hexdigest()
        if (
            not authorization.startswith("Bearer ")
            or len(token) < 32
            or not any(
                secrets.compare_digest(digest, h.strip())
                for h in hashes
                if h.isascii() and len(h.strip()) == 64
            )
        ):
            raise HTTPException(401, "Invitation required")
    with lock:
        if mode in cache and time.monotonic() - cache[mode][0] < 25:
            return cache[mode][1]
        try:
            rows = query("judge" if mode == "public_results" else mode)
            if mode == "public_results":
                # Public reporting uses the same suppressed groups, never private exports.
                fields = (
                    "lang",
                    "target",
                    "sessions",
                    "votes",
                    "recognized",
                    "breakdown",
                )
                rows = [{k: row[k] for k in fields} for row in rows]
            data = dict(
                mode=mode,
                languages=LANGUAGES,
                captured=datetime.now(timezone.utc).isoformat(),
                rows=rows,
            )
            if mode == "judge":
                data["approved"] = approved()
            elif mode == "public_results":
                data["approved"] = []
            cache[mode] = (time.monotonic(), data)
            return data
        except Exception:
            return JSONResponse(
                {"detail": "Report temporarily unavailable"}, status_code=503
            )
