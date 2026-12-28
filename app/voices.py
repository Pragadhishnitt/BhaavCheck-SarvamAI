"""Owner-only voice options. Catalogue order determines the initial pair."""

import json
import os
import re
from pathlib import Path

from app import lab


def load_catalogue():
    path = Path(
        os.getenv("BHAAVCHECK_VOICE_FILE") or lab.ROOT.parent / "BhaavCheck-Voices.json"
    )
    raw = (
        os.getenv("STUDIO_VOICE_JSON") if os.getenv("STUDIO_HOSTED") == "true" else None
    )
    if not raw and not path.is_file():
        return {}
    result = {}
    for lang, entry in json.loads(raw or path.read_text(encoding="utf-8")).items():
        names = entry["voices"]
        suggestions = entry.get("suggestions", {})
        if (
            lang not in lab.LANGUAGES
            or not isinstance(names, list)
            or len(names) != len(set(names))
            or any(
                not re.fullmatch(r"[a-z0-9]+_" + lang[:2] + r"_[a-z0-9_]+", v)
                for v in names
            )
            or any(
                style not in lab.SCENE_STYLES
                or not isinstance(pair, list)
                or len(pair) != 2
                or len(set(pair)) != 2
                or not set(pair) <= set(names)
                for style, pair in suggestions.items()
            )
        ):
            raise ValueError("Check the private voice list and language assignments.")
        result[lang] = dict(voices=names, suggestions=suggestions)
    return result


CATALOGUE = load_catalogue()


def voices(lang):
    if lang not in lab.LANGUAGES:
        return []
    names = lab.LANGUAGES[lang]["voice"].split(",")
    if lang == "ta-IN":
        names += os.getenv("STUDIO_EXTRA_VOICES", "").split(",")
    names += CATALOGUE.get(lang, {}).get("voices", [])
    return list(dict.fromkeys(v.strip() for v in names if v.strip()))


def suggestions(lang):
    return CATALOGUE.get(lang, {}).get("suggestions", {})
