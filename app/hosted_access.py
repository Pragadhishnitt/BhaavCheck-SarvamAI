"""Server-side login revocation and cross-instance sign-in throttling."""

import hashlib
import hmac
import os
import secrets

from fastapi import HTTPException

from app import store


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def valid(request):
    sid = request.session.get("sid")
    return bool(
        sid
        and store.rows(
            "select 1 from sessions where id=? and expires>now()", digest(sid)
        )
    )


def sign_in(request, password):
    source = (
        request.headers.get("x-vercel-forwarded-for", "unknown").split(",")[0].strip()
    )
    bucket = hmac.digest(
        os.environ["STUDIO_SESSION_SIGNING_KEY"].encode(), source.encode(), "sha256"
    ).hex()
    with store.connection() as db:
        db.execute("delete from throttle where expires<=now()")
        db.execute("delete from sessions where expires<=now()")
        counts = [
            store.execute(
                db,
                """insert into throttle values(?,1,now()+interval '1 minute')
             on conflict(id) do update set hits=throttle.hits+1 returning hits""",
                key,
            ).fetchone()["hits"]
            for key in ("global", bucket)
        ]
    if counts[0] > 40 or counts[1] > 5:
        raise HTTPException(429, "Too many sign-in attempts. Wait one minute.")
    salt, check = os.environ["HOSTED_PASSWORD_HASH"].split(".")
    actual = hashlib.pbkdf2_hmac(
        "sha256", password.encode(), bytes.fromhex(salt), 600000
    )
    if not secrets.compare_digest(actual, bytes.fromhex(check)):
        raise HTTPException(401, "Incorrect password.")
    sid = secrets.token_urlsafe(32)
    with store.connection() as db:
        store.execute(db, "delete from throttle where id=?", bucket)
        store.execute(
            db, "insert into sessions values(?,now()+interval '4 hours')", digest(sid)
        )
    request.session.clear()
    request.session.update(owner=True, sid=sid)


def revoke(request):
    store.write("delete from sessions where id=?", digest(request.session["sid"]))
