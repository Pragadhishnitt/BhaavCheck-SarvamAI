"""Separate password-protected Studio service. No CLI lab or voter routes."""

import logging
import os
import re

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware
from starlette.middleware.sessions import SessionMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app import admin, explore, guest_research, lab, store

host = os.environ["STUDIO_HOST"]
secret = os.environ["STUDIO_SESSION_SIGNING_KEY"]
if not (
    store.HOSTED
    and store.REMOTE
    and len(secret) >= 40
    and os.getenv("HOSTED_PASSWORD_HASH")
    and os.getenv("DATABASE_URL")
    and host
    and "*" not in host
    and os.getenv("COOKIE_SECURE") == "true"
):
    raise RuntimeError("Incomplete hosted Studio configuration")

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(GZipMiddleware, minimum_size=1500, compresslevel=4)
app.add_middleware(
    SessionMiddleware,
    secret_key=secret,
    session_cookie="__Host-studio",
    same_site="strict",
    https_only=True,
    max_age=14400,
)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=[host])
static = lab.ROOT / "app/static"
app.mount("/static", StaticFiles(directory=static))
app.include_router(admin.router)
if host == explore.HOST:
    app.state.explore = True
    app.include_router(explore.router)
    app.include_router(guest_research.router)


@app.get("/")
@app.get("/admin")
@app.get("/results")
@app.get("/scene/{sid}")
def home():
    return FileResponse(static / "studio.html")


@app.get("/health")
def health():
    return {"ready": True}


@app.exception_handler(RequestValidationError)
async def invalid_input(request, exc):
    return JSONResponse({"detail": "Check the submitted fields."}, status_code=422)


@app.middleware("http")
async def protect(request: Request, call_next):
    write = request.method not in ("GET", "HEAD")
    if write and request.headers.get("origin") != "https://" + host:
        return JSONResponse({"detail": "Invalid origin."}, status_code=403)
    try:
        response = await call_next(request)
    except Exception as exc:
        # Do not expose provider messages, request content or database details.
        logging.warning("Studio request failed (%s)", type(exc).__name__)
        response = JSONResponse(
            {"detail": "Studio temporarily unavailable."}, status_code=503
        )
    if write and request.url.path.startswith("/api/admin/"):
        admin.invalidate_library()
    response.headers.update(
        {
            "Cache-Control": "private, no-store",
            "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "X-Robots-Tag": "noindex, nofollow",
            "Permissions-Policy": "microphone=(self), camera=(), geolocation=()",
            "Content-Security-Policy": "default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
        }
    )
    # Only content-addressed code from hosted/package.py is public. Samples,
    # HTML, session responses and every API route must remain uncacheable.
    if (
        request.method == "GET"
        and response.status_code == 200
        and "set-cookie" not in response.headers
        and re.fullmatch(
            r"/static/(studio|explore)\.[a-f0-9]{16}\.(js|css)", request.url.path
        )
    ):
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        response.headers["Vercel-CDN-Cache-Control"] = "public, s-maxage=86400"
    return response
