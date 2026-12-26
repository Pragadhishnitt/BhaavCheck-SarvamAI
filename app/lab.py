import base64
import io
import json
import math
import os
import re
import struct
import time
import unicodedata
import wave
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from hashlib import sha256
from importlib.metadata import version
from pathlib import Path
from uuid import uuid4

from dotenv import load_dotenv
from sarvamai import SarvamAI

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")
DATA = ROOT / "experiments"
LANGUAGES = {
    "ta-IN": {
        "voice": os.getenv("TAMIL_VOICE", "gokul_ta_narration"),
        "range": ("\u0b80", "\u0bff"),
    }
}
for code, start in {
    "hi": 0x900,
    "mr": 0x900,
    "bn": 0x980,
    "pa": 0xA00,
    "gu": 0xA80,
    "od": 0xB00,
    "te": 0xC00,
    "kn": 0xC80,
    "ml": 0xD00,
}.items():
    LANGUAGES[code + "-IN"] = {
        "range": (chr(start), chr(start + 127)),
        "voice": os.getenv("VOICE_" + code.upper(), ""),
    }
LANGUAGES["en-IN"] = {"range": ("A", "z"), "voice": os.getenv("VOICE_EN", "")}
EMOTIONS = ("happy", "sad", "angry", "fear", "neutral")
SCENE_STYLES = (*EMOTIONS, "confused", "lust", "whisper", "shout")
SOUNDS = ("[LAUGH]", "[CRY]", "[SIGH]", "[COUGH]")
SENTENCE_BREAK = re.compile(r"(?<=[.!?।॥…])(\s+)(?=\S)")
MODEL = os.getenv("TTS_MODEL", "")
PUBLIC_MODEL = "Sarvam's latest TTS model"


def prompt(sentence, emotion, language="ta-IN", *, scene=False, per_sentence=False):
    sentence = unicodedata.normalize("NFC", sentence.strip())
    if language not in LANGUAGES:
        raise ValueError("Unknown language.")
    if emotion not in (SCENE_STYLES if scene else EMOTIONS):
        raise ValueError("Choose an available emotion.")
    prefix = "" if emotion == "neutral" else f"<{emotion}>"
    plain = sentence
    close = f"</{emotion}>"
    if scene:
        for sound in SOUNDS:
            plain = plain.replace(sound, " ")
        if prefix and close in plain:
            before, _, after = plain.partition(close)
            if not all(any(c.isalpha() for c in part) for part in (before, after)):
                raise ValueError("Put spoken words before and after a closing tag.")
            plain = before + after
    if any(c in plain for c in "<>[]\r\n"):
        raise ValueError(
            "Use one line. Only Scenes accepts supported sounds and a matching closing tag."
        )
    lo, hi = LANGUAGES[language]["range"]
    if any(
        c.isalpha()
        and not lo <= c <= hi
        and (
            language == "en-IN"
            and "LATIN" not in unicodedata.name(c, "")
            or 0x900 <= ord(c) < 0xE00
        )
        for c in plain
    ):
        raise ValueError("Check the script of each word.")
    if not any(lo <= c <= hi and c.isalpha() for c in plain):
        raise ValueError("Provide a reviewed sentence in the target script.")
    tagged = prefix + sentence
    if per_sentence:
        before, separator, after = sentence.partition(close)
        if len(SENTENCE_BREAK.findall(plain.strip())) > 1:
            raise ValueError(
                "Use one or two sentences per request, or choose the passage control."
            )
        tagged = (
            prefix
            + SENTENCE_BREAK.sub(lambda m: m[0] + prefix, before)
            + separator
            + after
        )
    if len(tagged) > 500:
        raise ValueError("Tagged text exceeds 500 characters.")
    return sentence, tagged


def placeholder(number):
    # Non-speech calibration pulses, deliberately distinct for playback testing.
    out = io.BytesIO()
    with wave.open(out, "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", ""))
        for i in range(32000 + number * 4000):
            t = i / 16000
            envelope = math.sin(math.pi * (t * (number + 1) % 1)) ** 4
            sample = envelope * math.sin(math.tau * 330 * t)
            wav.writeframesraw(struct.pack("<h", int(3600 * sample)))
    return out.getvalue()


def inspect_audio(raw):
    with wave.open(io.BytesIO(raw), "rb") as wav:
        n = wav.getnframes()
        if (
            not n
            or not wav.getframerate()
            or len(wav.readframes(n)) != (n * wav.getnchannels() * wav.getsampwidth())
        ):
            raise ValueError("Incomplete WAV")
        return round(n / wav.getframerate(), 3)


def retry_delay(headers, attempt):
    value = headers.get("retry-after") or headers.get("Retry-After")
    if value:
        try:
            return max(0, int(value))
        except ValueError:
            try:
                return max(0, parsedate_to_datetime(value).timestamp() - time.time())
            except (ValueError, TypeError, OverflowError):
                pass
    return 2 ** min(6, attempt)


def convert(client, params, row, first):
    limit = 1 if first else 3
    for attempt in range(limit):
        row["attempts"] += 1
        try:
            return client.text_to_speech.convert(
                **params, request_options={"max_retries": 0}
            )
        except Exception as exc:
            if (
                getattr(exc, "status_code", None) not in (429, 503, 504)
                or attempt + 1 == limit
            ):
                raise
            time.sleep(retry_delay(getattr(exc, "headers", None) or {}, attempt))


def save(path, obj):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf8")
    tmp.replace(path)


def generate(mock, resume=False, emotion="happy"):
    key = os.getenv("SARVAM_API_KEY", "").strip()
    if not mock and (not key or os.getenv("MOCK_SARVAM", "true").lower() != "false"):
        raise ValueError("Set SARVAM_API_KEY and MOCK_SARVAM=false in .env first.")
    if not mock and not MODEL:
        raise ValueError("Set TTS_MODEL privately.")
    language = "ta-IN"
    sentence = (
        "இது ஒரு சோதனை." if mock else (ROOT / "sentence.txt").read_text(encoding="utf8")
    )
    text, tagged = prompt(sentence, emotion, language)
    settings = dict(
        text=tagged,
        language_code=language,
        model="mock" if mock else MODEL,
        speaker=LANGUAGES[language]["voice"],
        output_audio_codec="wav",
    )
    if not settings["speaker"].strip():
        raise ValueError("Set TAMIL_VOICE.")
    group = DATA / ("mock" if mock else "live")
    pointer = group / "latest.json"
    if resume:
        if mock or not pointer.exists():
            raise ValueError("Run --live --first-only first.")
        folder = group / json.loads(pointer.read_text())
        batch = json.loads((folder / "manifest.json").read_text())
        if batch["settings"] != settings or batch["sdk_version"] != version("sarvamai"):
            raise ValueError("Settings changed. Restore the original configuration.")
    else:
        folder = group / uuid4().hex
        folder.mkdir(parents=True)
        batch = dict(
            is_mock=mock,
            settings=settings,
            text=text,
            intended_emotion=emotion,
            char_count=len(tagged),
            sdk_version=version("sarvamai"),
            takes=[],
        )
    rows = batch["takes"]
    completed = [r for r in rows if not r["error"]]
    count = (3 if mock or resume else 1) - len(completed)
    if resume and not completed:
        raise ValueError("No successful first take. Run --first-only again.")
    print(
        f"{count} planned generations. "
        + (
            "Offline."
            if mock
            else (
                "Up to 3 requests per take with retries."
                if resume
                else "One request, no retries."
            )
        ),
        flush=True,
    )
    if not count:
        return
    client = None if mock else SarvamAI(api_subscription_key=key, timeout=90)
    for index in range(len(completed) + 1, len(completed) + count + 1):
        row = dict(
            id=uuid4().hex,
            take_no=index,
            attempts=0,
            error=None,
            request_id=None,
            warnings=[],
            created_at=datetime.now(timezone.utc).isoformat(),
        )
        start = time.monotonic()
        try:
            if mock:
                raw = placeholder(index)
                row["transcript"] = text
            else:
                response = convert(client, settings, row, first=not resume)
                row.update(
                    request_id=response.request_id, warnings=response.warnings or []
                )
                if len(response.audios) != 1:
                    raise ValueError("Expected one audio response.")
                raw = base64.b64decode(response.audios[0], validate=True)
            row["duration"] = inspect_audio(raw)
            digest = sha256(raw).hexdigest()
            row.update(
                sha256=digest,
                duplicate=any(r.get("sha256") == digest for r in completed),
            )
            (folder / (row["id"] + ".wav")).write_bytes(raw)
            completed.append(row)
        except Exception as exc:
            status = getattr(exc, "status_code", None)
            hint = {
                401: "Check key.",
                402: "Check credits.",
                403: "Check access.",
                422: "Check access, speaker and input.",
            }.get(status, "")
            detail = "Generation failed. Check input and provider access."
            if key:
                detail = detail.replace(key, "[redacted]")
            row["error"] = f"{status or type(exc).__name__} {hint} {detail[:400]}"
        row["latency_ms"] = round((time.monotonic() - start) * 1000)
        rows.append(row)
        save(folder / "manifest.json", batch)
        save(pointer, folder.name)
        save(DATA / "current.json", [group.name, folder.name])
        if row["error"]:
            raise ValueError(row["error"])
        print(
            f"Take {index} saved in {folder}",
            "Identical audio detected." if row["duplicate"] else "",
        )
    if not mock and not resume:
        print("Pause here. Check your credits before --resume.")
