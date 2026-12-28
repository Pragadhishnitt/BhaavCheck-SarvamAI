"""Ephemeral owner notes. There is no path or clip identifier input."""

import base64
import io
import wave
import struct
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from app import preparation

router = APIRouter()


class Note(BaseModel):
    model_config = ConfigDict(extra="forbid")
    wav: str = Field(max_length=1280060)
    confirmed: StrictBool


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
            422, "Record a clear note between half a second and 30 seconds."
        ) from None


@router.post("/dictate")
def transcribe(data: Note):
    if not data.confirmed:
        raise HTTPException(422, "Confirm one Dictate request.")
    raw = validate_note(data.wav)
    result = preparation.call(
        "DICTATE",
        "review",
        lambda client: client.dictate.transcribe(
            file=("note.wav", raw, "audio/wav"),
            mode="codemix",
            request_options={"max_retries": 0},
        ),
    )
    return dict(
        raw=result.transcript,
        text=result.text or result.transcript,
        degraded=bool(result.degraded),
    )
