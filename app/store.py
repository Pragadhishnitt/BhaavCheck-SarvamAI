"""One data model for local SQLite and the project's private PostgreSQL database."""

import logging
import os
import sqlite3
from contextlib import closing, contextmanager, nullcontext
from functools import lru_cache
from urllib.parse import urlparse
from uuid import UUID

import httpx
from psycopg import Connection
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from app import lab

logging.getLogger("httpx").setLevel(logging.WARNING)
SCHEMA = (lab.ROOT / "migrations/001_studio.sql").read_text()
HOME = lab.DATA / "studio"
HOSTED = os.getenv("STUDIO_HOSTED") == "true"
REMOTE = os.getenv("STUDIO_BACKEND", "local") == "supabase"
BUCKET = "bhaavcheck-private"


# Open sockets only on the first hosted operation, never during offline tests.
pool = ConnectionPool(
    os.getenv("DATABASE_URL", ""),
    kwargs={
        "prepare_threshold": None if HOSTED else 5,
        "row_factory": dict_row,
        "sslmode": "require",
        "connect_timeout": 8,
    },
    min_size=0,
    max_size=4,
    timeout=15,
    open=False,
    check=ConnectionPool.check_connection,
)


@contextmanager
def connection():
    if REMOTE:
        if not os.getenv("DATABASE_URL"):
            raise RuntimeError("Missing DATABASE_URL")
        pool.open()
        with pool.connection() as db:
            if HOSTED:
                db.execute("set local search_path = bc_studio, pg_catalog")
            yield db
        return
    HOME.mkdir(exist_ok=True, parents=True)
    with closing(sqlite3.connect(HOME / "studio.sqlite3", timeout=10)) as db:
        db.row_factory = sqlite3.Row
        db.execute("pragma foreign_keys=on")
        initialize_local(db)
        with db:
            yield db


# Each migration starts with portable DDL followed by PostgreSQL-only row
# security statements. Check each independently when upgrading an old store.
LOCAL_MIGRATIONS = (
    ("experiments", "001_studio.sql"),
    ("listeners", "002_voting.sql"),
    ("study_releases", "003_research.sql"),
    ("listening_banks", "004_listening_reviews.sql"),
    ("study_publications", "005_publication.sql"),
)


def initialize_local(db: sqlite3.Connection) -> None:
    tables = {
        row[0]
        for row in db.execute("select name from sqlite_master where type='table'")
    }
    for table, filename in LOCAL_MIGRATIONS:
        if table not in tables:
            sql = (lab.ROOT / "migrations" / filename).read_text(encoding="utf-8")
            portable, _, _ = sql.partition("ALTER TABLE")
            db.executescript(portable + "COMMIT;")


def execute(db, sql, *args):
    return db.execute(sql.replace("?", "%s") if REMOTE else sql, args)


def rows(sql, *args):
    with connection() as db:
        return [dict(row) for row in execute(db, sql, *args)]


def snapshot(**queries):
    """Read independent SELECTs in a single snapshot, pipelined on PostgreSQL."""
    with connection() as db:
        remote = isinstance(db, Connection)
        with db.pipeline() if remote else nullcontext():
            if remote:
                db.execute("set transaction isolation level repeatable read read only")
            elif isinstance(db, sqlite3.Connection) and not db.in_transaction:
                db.execute("begin")
            cursors = {}
            for name, query in queries.items():
                sql, args = (query, ()) if isinstance(query, str) else query
                cursors[name] = execute(db, sql, *args)
        return {name: [dict(row) for row in cur] for name, cur in cursors.items()}


def write(sql, *args):
    with connection() as db:
        return execute(db, sql, *args).rowcount


@lru_cache(maxsize=1)
def storage_client():
    """Reuse storage connections. Authorization and signed URLs stay per request."""
    return httpx.Client(
        timeout=30,
        limits=httpx.Limits(
            max_connections=24, max_keepalive_connections=8, keepalive_expiry=45
        ),
    )


def storage(method, path, **kw):
    url = urlparse(os.environ["SUPABASE_URL"])
    if url.scheme != "https" or not url.hostname.endswith(".supabase.co"):
        raise ValueError("Invalid Supabase URL")
    key = os.environ["SUPABASE_SERVICE_KEY"]
    headers = {"apikey": key}
    if key.startswith("eyJ"):
        headers["Authorization"] = "Bearer " + key
    if "content" in kw:
        headers.update({"Content-Type": "audio/wav", "x-upsert": "true"})
    r = storage_client().request(
        method,
        f"https://{url.hostname}/storage/v1/{path}",
        headers=headers,
        **kw,
    )
    r.raise_for_status()
    return r


def ensure_private(create=False):
    try:
        info = storage("GET", "bucket/" + BUCKET).json()
    except httpx.HTTPStatusError as e:
        if not create or e.response.status_code not in (400, 404):
            raise
        storage("POST", "bucket", json={"id": BUCKET, "name": BUCKET, "public": False})
        info = storage("GET", "bucket/" + BUCKET).json()
    if info.get("public") is not False:
        raise ValueError("Storage must be private")


def put(clip_id, raw):
    name = UUID(clip_id).hex + ".wav"
    if REMOTE:
        ensure_private()
        storage("POST", f"object/{BUCKET}/{name}", content=raw)
    else:
        HOME.mkdir(exist_ok=True, parents=True)
        (HOME / name).write_bytes(raw)
    return name


def get(clip_id):
    name = UUID(clip_id).hex + ".wav"
    if not REMOTE:
        return (HOME / name).read_bytes()
    signed = storage(
        "POST", f"object/sign/{BUCKET}/{name}", json={"expiresIn": 60}
    ).json()
    path = signed["signedURL"]
    if not path.startswith(f"/object/sign/{BUCKET}/{name}?"):
        raise ValueError("Invalid signed path")
    host = urlparse(os.environ["SUPABASE_URL"]).hostname
    r = storage_client().get(f"https://{host}/storage/v1{path}")
    r.raise_for_status()
    return r.content


if __name__ == "__main__":
    if not REMOTE:
        raise SystemExit("Set STUDIO_BACKEND=supabase for remote setup.")
    with connection() as db:
        db.execute(SCHEMA)
    ensure_private(create=True)
    print("Database and private bucket ready.")


def save_stitched(raw: bytes) -> str:
    """Store a finished scene privately under a new ID, never in the study library."""
    from uuid import uuid4

    if not REMOTE:
        raise RuntimeError("Stitched audio requires private hosted storage.")
    lab.inspect_audio(raw)
    identifier = uuid4().hex
    put(identifier, raw)
    return identifier
