"""Private, read-only launch checks. Run from the repository root with python -m voter.preflight."""

import sys

from . import ballot
from .main import candidates


def main():
    study, missing = ballot.configuration(sys.argv[1] if len(sys.argv) > 1 else "ta")
    for reason in missing:
        print("Pending:", reason)
    if missing:
        return 1
    try:
        with ballot.transaction() as run:
            clips = candidates(run, study, "", "")
        print("Clips per listener:", study.size)
        print("Eligible hosted clips:", len(clips))
        print("Emotion conditions:", len({row["intended_emotion"] for row in clips}))
        if len(clips) != len(study.clips) or (
            not study.scene and len({row["intended_emotion"] for row in clips}) < 2
        ):
            print("Review the approved set before opening.")
            return 1
        if study.self_reported:
            print("Language understanding is self-reported. No scored checks.")
        else:
            print("Human prompts:", len(study.checks))
        for check in study.checks:
            ballot.recording(check.recording)
        for row in clips:
            ballot.recording(row["id"])
    except Exception:
        print("Check the database migration, credentials and private WAV objects.")
        return 1
    print(
        "Storage and database checks passed. Verify Turnstile and playback on a phone."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
