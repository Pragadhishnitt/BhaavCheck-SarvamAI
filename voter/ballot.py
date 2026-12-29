"""Private voter configuration and infrastructure. No owner or synthesis imports."""

import hashlib
import hmac
import io
import logging
import os
import re
import secrets
import sys
import unicodedata
import wave
from contextlib import contextmanager, nullcontext
from contextvars import ContextVar
from functools import lru_cache
from ipaddress import ip_address, ip_network
from time import perf_counter, time
from typing import Annotated, Literal
from urllib.parse import urlparse

import httpx
from fastapi import HTTPException
from itsdangerous import BadSignature, URLSafeTimedSerializer
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool
from pydantic import (
    BaseModel,
    Field,
    PrivateAttr,
    StrictBool,
    StringConstraints,
    model_serializer,
    model_validator,
)

# Vercel's development runner enables INFO logs including HTTP query strings.
logging.getLogger("httpx").setLevel(logging.WARNING)
RoundSize = Literal[12, 15]
CHECK_COUNT = 2
SELF_REPORT_LANGUAGES = frozenset({"bn", "mr", "gu", "pa", "od"})
LANGUAGES = {
    "ta": ("Tamil", "தமிழ்"),
    "en": ("English", "English"),
    "hi": ("Hindi", "हिन्दी"),
    "te": ("Telugu", "తెలుగు"),
    "ml": ("Malayalam", "മലയാളം"),
    "kn": ("Kannada", "ಕನ್ನಡ"),
    "bn": ("Bengali", "বাংলা"),
    "mr": ("Marathi", "मराठी"),
    "gu": ("Gujarati", "ગુજરાતી"),
    "pa": ("Punjabi", "ਪੰਜਾਬੀ"),
    "od": ("Odia", "ଓଡ଼ିଆ"),
}
Identifier = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{32}$")]
AnswerKind = Literal["number", "time"]


def english_question(text: str) -> str:
    """Read the English part of older bilingual sheets without changing the bank."""
    native, _, english = text.partition(" · ")
    if english.strip() and re.search(r"[\u0900-\u0dff]", native):
        return english.strip()
    return text


def normalize_answer(value: str, kind: AnswerKind) -> str:
    """Compare exact whole numbers or clock minutes across decimal scripts."""
    text = "".join(
        str(unicodedata.decimal(c)) if c.isdecimal() else c
        for c in value.strip().lower()
    )
    if kind == "number":
        if not re.fullmatch(r"[0-9]{1,9}", text):
            raise ValueError("Enter a whole number.")
        return str(int(text))
    match = re.fullmatch(r"([0-9]{1,2})[:.]([0-5][0-9])(?:\s*([ap])\.?m\.?)?", text)
    if not match:
        raise ValueError("Enter a time with hours and minutes.")
    hour, minute, suffix = match.groups()
    hour = int(hour)
    if suffix:
        if not 1 <= hour <= 12:
            raise ValueError("Invalid clock hour.")
        hour = hour % 12 + (12 if suffix == "p" else 0)
    if hour > 23:
        raise ValueError("Invalid clock hour.")
    return f"{hour:02}:{minute}"


def fleurs_locale(language: str) -> str:
    if language == "en":
        return "en_us"
    return ("or" if language == "od" else language) + "_in"


class FleursSource(BaseModel, extra="forbid"):
    """Private provenance for a converted recording from the FLEURS dev split."""

    locale: str = Field(pattern=r"^(?:[a-z]{2}_in|en_us)$")
    file: str = Field(pattern=r"^[0-9]{1,24}\.wav$")
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")


class Question(BaseModel, extra="forbid"):
    fleurs: FleursSource | None = None
    question: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)
    ]
    kind: AnswerKind
    answer: str = Field(min_length=1, max_length=32, strict=True)

    @model_validator(mode="after")
    def validate_key(self):
        self.answer = normalize_answer(self.answer, self.kind)
        return self


class ListeningCheck(Question):
    recording: Identifier


class Study(BaseModel, extra="forbid"):
    # Runtime metadata is deliberately excluded from the signed round identity.
    _managed: bool = PrivateAttr(default=False)
    clips: list[Identifier] = Field(min_length=1, max_length=100)
    checks: list[ListeningCheck] = Field(max_length=8)
    human_reviewed: StrictBool
    language: str = "ta"
    scene: Identifier | None = None
    per_listener: RoundSize = 12
    self_reported: StrictBool = False

    @model_serializer(mode="wrap")
    def serialize_round(self, handler):
        # Preserve the exact signed payload (and existing sessions) for checked studies.
        values = handler(self)
        if not self.self_reported:
            values.pop("self_reported", None)
        return values

    @model_validator(mode="after")
    def distinct_material(self):
        if self.self_reported:
            if (
                self.language not in SELF_REPORT_LANGUAGES
                or self.human_reviewed
                or self.scene
                or self.checks
            ):
                raise ValueError("Invalid self-reported round.")
        elif len(self.checks) < 4:
            raise ValueError("A checked study needs at least four listening prompts.")
        locale = fleurs_locale(self.language)
        if any(item.fleurs and item.fleurs.locale != locale for item in self.checks):
            raise ValueError("Recording does not match this language.")
        ids = self.clips + [item.recording for item in self.checks]
        if len(set(ids)) != len(ids):
            raise ValueError("Each recording must be distinct.")
        return self

    @property
    def size(self):
        if self.scene:
            return min(self.per_listener, len(self.clips))
        return self.per_listener

    def draw_checks(self):
        rng = secrets.SystemRandom()
        return [
            dict(pick=i, step=secrets.token_hex(16))
            for i in rng.sample(range(len(self.checks)), CHECK_COUNT)
        ]


def signing(purpose):
    return URLSafeTimedSerializer(os.environ["VOTER_SECRET"], salt=purpose)


def unpack(value, purpose, age):
    try:
        return signing(purpose).loads(value or "", max_age=age)
    except BadSignature:
        return None


def fingerprint(value):
    return hmac.digest(
        os.environ["VOTER_SECRET"].encode(), value.encode(), "sha256"
    ).hex()


def round_digest(study):
    return hashlib.sha256(study.model_dump_json().encode()).hexdigest()


def owner_round(study):
    """The owner authorized these exact listening rounds before a phone test.

    Bind that decision to the approved clip list, check bank and round size.
    Keep the existing manifest serialization and Tamil session keys unchanged.
    """
    if not study or study.scene:
        return False
    if not study.self_reported and (
        study.language not in ("hi", "en", "te", "kn", "ml") or not study.human_reviewed
    ):
        return False
    approved = os.getenv(f"{study.language.upper()}_OWNER_ROUND", "")
    if not re.fullmatch("[0-9a-f]{64}", approved):
        return False
    return hmac.compare_digest(approved, round_digest(study))


def releases_for(run, languages):
    """Read the requested manifests and their publication controls together."""
    marks = ",".join("?" for _ in languages)
    rows = run(
        f"""select r.language,r.manifest,p.round_digest,p.paused from study_releases r
        left join study_publications p on p.language=r.language
        where r.language in ({marks})""",
        *languages,
    ).fetchall()
    return {row["language"]: row for row in rows}


def configuration(lang="ta", *, releases=None):
    """Return private blockers only to the operator."""
    if lang not in LANGUAGES:
        return None, ["Unknown language"]
    prefix = lang.upper()
    missing = [
        key
        for key in (
            "VOTER_DATABASE_URL",
            "SUPABASE_URL",
            "SUPABASE_SERVICE_KEY",
            "TURNSTILE_SITE_KEY",
            "TURNSTILE_SECRET",
            "VOTER_HOST",
        )
        if not os.getenv(key)
    ]
    if len(os.getenv("VOTER_SECRET", "")) < 32:
        missing.append("VOTER_SECRET (32+ characters)")
    if os.getenv("VOTER_DB_ROTATED") != "yes":
        missing.append("database password rotation")
    if os.getenv(f"{prefix}_SHARING_APPROVED") != "yes":
        missing.append("audio sharing approval")
    study = None
    try:
        managed = lang in os.getenv("MANAGED_LANGUAGES", "").split(",")
        row = None
        manifest = "" if managed else os.getenv(f"{prefix}_STUDY", "")
        if (
            not manifest
            and not missing
            and os.getenv(f"{prefix}_RELEASE") in ("pilot", "public")
        ):
            if releases is None:
                with transaction() as run:
                    releases = releases_for(run, [lang])
            row = releases.get(lang)
            manifest = row["manifest"] if row else ""
        study = Study.model_validate_json(manifest)
        if study.language != lang and (
            "language" in study.model_fields_set
            or any(item.fleurs for item in study.checks)
        ):
            raise ValueError("Mismatched language.")
        study.language = lang
        if row and row["round_digest"]:
            if row["round_digest"] != round_digest(study):
                raise ValueError("Published selection changed.")
            study._managed = True
            if row["paused"]:
                missing.append("voting paused")
        elif managed:
            raise ValueError("Missing publication controls.")
        # A missing or unreviewed bank never switches a round to self-report.
        # Even a phone sign-off cannot override its exact publication pin.
        if study.self_reported and (
            not row
            or (
                os.getenv(f"{prefix}_RELEASE") == "public"
                and not (managed and study._managed and owner_round(study))
            )
        ):
            raise ValueError("Unregistered self-reported study.")
        if len(study.clips) < study.size or not (
            study.human_reviewed or study.self_reported
        ):
            missing.append("enough study clips and reviewed human checks")
    except ValueError:
        missing.append(f"valid {prefix}_STUDY")
    release = os.getenv(f"{prefix}_RELEASE")
    if release == "pilot":
        if len(os.getenv(f"{prefix}_PILOT_KEY", "")) < 24:
            missing.append("private pilot key")
    elif release == "public":
        if os.getenv(f"{prefix}_PHONE_VERIFIED") != "yes" and not owner_round(study):
            missing.append("successful phone pilot")
    else:
        missing.append("release closed")
    return study, missing


@lru_cache
def pool():
    return ConnectionPool(
        os.environ["VOTER_DATABASE_URL"],
        min_size=0,
        max_size=2,
        kwargs=dict(
            row_factory=dict_row,
            sslmode="require",
            connect_timeout=6,
            prepare_threshold=None,
        ),
        check=ConnectionPool.check_connection,
        timeout=10,
        open=True,
    )


@contextmanager
def transaction(*, pipeline=False):
    with pool().connection() as db:
        with db.pipeline() if pipeline else nullcontext():
            yield lambda sql, *args: db.execute(sql.replace("?", "%s"), args)


def network_scope(request):
    # Only enable this behind an ingress that appends the verified client address.
    addr = request.client.host
    if os.getenv("VERCEL") == "1":
        addr = request.headers.get("x-vercel-forwarded-for", "").split(",")[-1].strip()
    try:
        ip = ip_address(addr)
        network = str(ip_network((ip, 64 if ip.version == 6 else 32), strict=False))
    except ValueError:
        raise HTTPException(503, "Network verification unavailable.") from None
    return network


def failure_bucket(network, lang, now):
    return fingerprint(f"failed/{lang}/{network}/{int(now // 300)}")


def record_failure(run, request, lang):
    now = time()
    run(
        """insert into ballot_limits values(?,?,1) on conflict(bucket)
        do update set hits=ballot_limits.hits+1""",
        failure_bucket(network_scope(request), lang, now),
        now + 300,
    )


def limit(request, sid, action, lang=None):
    network = network_scope(request)
    cap, shared = {
        "join": (4, 60),
        "check": (6, 100),
        "vote": (40, 600),
        "audio": (60, 900),
        "review": (180, 1200),
        "state": (60, 900),
    }[action]
    now = time()
    with transaction() as run:
        run("delete from ballot_limits where expires<=?", now)
        # Slow bursts of failures without excluding existing shared-network sessions.
        if action == "join":
            recent = run(
                "select hits from ballot_limits where bucket=?",
                failure_bucket(network, lang, now),
            ).fetchone()
            if recent and recent["hits"] >= 6:
                raise HTTPException(
                    429, "Please wait five minutes before joining again."
                )
        keys = [
            fingerprint(f"{action}/{scope}/{int(now // 300)}")
            for scope in (network, sid)
        ]
        limits = dict(zip(keys, (shared, cap), strict=True))
        counts = run(
            """insert into ballot_limits values(?,?,1),(?,?,1) on conflict(bucket)
            do update set hits=ballot_limits.hits+1 returning bucket,hits""",
            keys[0],
            now + 300,
            keys[1],
            now + 300,
        ).fetchall()
        if any(row["hits"] > limits[row["bucket"]] for row in counts):
            raise HTTPException(429, "Please take a break and retry in five minutes.")


def verify(token):
    try:
        response = httpx.post(
            "https://challenges.cloudflare.com/turnstile/v0/siteverify",
            data={"response": token, "secret": os.environ["TURNSTILE_SECRET"]},
            timeout=7,
        )
        data = response.raise_for_status().json()
    except (httpx.HTTPError, ValueError):
        raise HTTPException(503, "Verification unavailable. Please retry.") from None
    if (
        data.get("success") is not True
        or data.get("hostname") != os.environ["VOTER_HOST"]
        or data.get("action") != "join"
    ):
        raise HTTPException(403, "Please complete a new verification.")


# A fresh dict per request, propagated to FastAPI's worker threads.
timings = ContextVar("timings", default=None)


@contextmanager
def measure(stage):
    metrics = timings.get()
    started = perf_counter()
    try:
        yield
    finally:
        if metrics is not None:
            metrics[stage] = metrics.get(stage, 0) + (perf_counter() - started) * 1000


@lru_cache(maxsize=1)
def storage_client():
    # Reuse TLS connections only. Do not cache recordings, signatures or permissions.
    return httpx.Client(
        # Fail a stalled read promptly. Inline delivery can still use its ticket.
        timeout=httpx.Timeout(4, connect=3, pool=2),
        limits=httpx.Limits(
            max_connections=24, max_keepalive_connections=8, keepalive_expiry=45
        ),
    )


def recording(identifier):
    """Repackage PCM to discard any ancillary chunks or source metadata."""
    root = "https://" + (urlparse(os.environ["SUPABASE_URL"]).hostname or "")
    if not os.environ["SUPABASE_URL"].startswith("https://"):
        raise ValueError
    if not re.fullmatch(r"https://[a-z0-9-]+\.supabase\.co", root):
        raise ValueError
    key = os.environ["SUPABASE_SERVICE_KEY"]
    headers = {"apikey": key}
    if key.startswith("eyJ"):
        headers["Authorization"] = "Bearer " + key
    path = root + "/storage/v1"
    bucket = "bhaavcheck-private"
    client = storage_client()
    if not re.fullmatch(r"[0-9a-f]{32}", identifier):
        raise ValueError
    with measure("bucket"):
        info = (
            client.get(f"{path}/bucket/{bucket}", headers=headers)
            .raise_for_status()
            .json()
        )
        if info.get("public") is not False:
            raise ValueError
    # The authenticated object endpoint keeps credentials on the server and
    # eliminates a signing request. Never follow a redirect with these headers.
    with measure("download"):
        raw = (
            client.get(
                f"{path}/object/{bucket}/{identifier}.wav",
                headers=headers,
                follow_redirects=False,
            )
            .raise_for_status()
            .content
        )
    with measure("pcm"):
        return repack(raw)


def repack(raw):
    if len(raw) > 4_000_000:
        raise ValueError
    output = io.BytesIO()
    with wave.open(io.BytesIO(raw)) as src, wave.open(output, "wb") as dst:
        frames = src.readframes(src.getnframes())
        duration = src.getnframes() / src.getframerate()
        if (
            not 0 < duration <= 30
            or len(frames) != src.getnframes() * src.getnchannels() * src.getsampwidth()
        ):
            raise ValueError
        dst.setparams(src.getparams())
        dst.writeframes(frames)
    return output.getvalue(), duration


def transport_audio(wav, prefer_flac):
    """Compress only canonical 16-bit PCM. Never resample or change the source."""
    if prefer_flac and len(wav) >= 32_768 and sys.byteorder == "little":
        try:
            import soundfile as sf

            with wave.open(io.BytesIO(wav)) as src:
                if src.getsampwidth() == 2 and src.getnchannels() in (1, 2):
                    out = io.BytesIO()
                    with sf.SoundFile(
                        out,
                        "w",
                        samplerate=src.getframerate(),
                        channels=src.getnchannels(),
                        format="FLAC",
                        subtype="PCM_16",
                        compression_level=0.25,
                    ) as dest:
                        dest.buffer_write(
                            src.readframes(src.getnframes()), dtype="int16"
                        )
                    encoded = out.getvalue()
                    if encoded.startswith(b"fLaC") and len(encoded) < len(wav):
                        return encoded, "audio/flac"
        except (ImportError, OSError, RuntimeError, ValueError, wave.Error, EOFError):
            # The original validated WAV remains usable without the native encoder.
            logging.getLogger(__name__).warning(
                "Lossless encoding unavailable; using WAV"
            )
    return wav, "audio/wav"
