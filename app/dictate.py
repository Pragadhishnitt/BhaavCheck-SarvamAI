"""Ephemeral owner dictation. There is no path or clip identifier input."""

import base64
import io
import struct
import wave

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from app import lab, preparation

router = APIRouter()


class Dictation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    wav: str = Field(max_length=1280060)
    confirmed: StrictBool
    # Absent for review notes. Wording starts with "auto" and allows a manual retry.
    language: str | None = None


def validate_note(encoded):
    try:
        data = base64.b64decode(encoded, validate=True)
        with wave.open(io.BytesIO(data)) as wav:
            frames = wav.getnframes()
            if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) != (
                1,
                2,
                16000,
            ) or not 8000 <= frames <= 480000:
                raise ValueError
            pcm = wav.readframes(frames)
            if len(pcm) != frames * 2 or not any(
                abs(x) > 100 for (x,) in struct.iter_unpack("<h", pcm)
            ):
                raise ValueError
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wav:
            wav.setparams((1, 2, 16000, 0, "NONE", ""))
            wav.writeframes(pcm)
        if data != buf.getvalue():
            raise ValueError
        return data
    except (wave.Error, EOFError, ValueError, struct.error):
        raise HTTPException(
            422, "Record clear speech between half a second and 30 seconds."
        ) from None


@router.post("/dictate")
def transcribe(data: Dictation):
    if not data.confirmed:
        raise HTTPException(422, "Confirm one Dictate request.")
    if data.language not in (None, "auto") and data.language not in lab.LANGUAGES:
        raise HTTPException(422, "Select a supported Studio language.")
    # Dictate uses or-IN, while Studio, TTS and Mayura use od-IN.
    code = "or-IN" if data.language == "od-IN" else data.language or "auto"
    raw = validate_note(data.wav)
    options = {}
    if data.language:
        language = (
            "the spoken language"
            if code == "auto"
            else preparation.LANGUAGES[data.language[:2]][0]
        )
        options["style"] = {
            "preset": "light",
            "rules": (
                f"Write one plain line in {language}, using its native script for "
                "every word and name. Preserve the wording. Do not translate or romanize."
            ),
        }
    result = preparation.call(
        "DICTATE",
        "wording" if data.language else "review",
        lambda client: client.dictate.transcribe(
            file=("note.wav", raw, "audio/wav"),
            language_code=code,
            mode="transcribe" if data.language else "codemix",
            request_options={"max_retries": 0},
            **options,
        ),
    )
    response = dict(
        raw=result.transcript,
        text=result.text or result.transcript,
        degraded=bool(result.degraded),
    )
    if data.language:
        detected = result.language_code if code == "auto" else code
        if detected == "or-IN":
            detected = "od-IN"
        response["language"] = detected if detected in lab.LANGUAGES else None
    return response
