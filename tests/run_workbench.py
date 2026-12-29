"""Launch a one-use loopback server with disposable SQLite and Playwright's microphone."""

import os
import secrets
import socket
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from types import SimpleNamespace
from uuid import NAMESPACE_URL, uuid5

import uvicorn

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
# The app reads its session key and storage settings at import time.
os.environ.update(
    PYTHON_DOTENV_DISABLED="1",
    SESSION_SECRET=secrets.token_urlsafe(32),
    STUDIO_BACKEND="local",
    STUDIO_HOSTED="false",
    COOKIE_SECURE="false",
    BHAAVCHECK_VOICE_FILE=os.devnull,
    STUDIO_EXTRA_VOICES="second_ta_voice",
)
from test_evidence import events
from test_explore import example
from test_explore import row as guest_row

from app import dictate, explore, guest_research, lab, store, studio
from app.main import app


def seed():
    audio = lab.placeholder(0)
    duration = lab.inspect_audio(audio)
    ready = {}
    with store.connection() as db:
        for n in range(24):
            db.execute(
                """insert into listeners(id,study_language,cohort,nickname,first_language,device,voice_professional,
               created_at,challenge_hash,passed_check,quality_status,completed_at,step,choices)
               values(?,'ta','public-study-a','test','ta','speaker',0,1,?,1,'cleared',42,?,'[]')""",
                (f"private-{n}", str(n), str(n)),
            )
        for row in events():
            k = uuid5(NAMESPACE_URL, "fixture/" + row["clip_id"]).hex
            t = row["intended_emotion"]
            if k not in ready:
                ready[k] = store.put(k, audio)
            db.execute(
                """insert or ignore into experiments values(?,'2026-01-01','சோதனை','ta-IN',?,'[]',2,0,'studio')""",
                (t, studio.voices("ta-IN")[0]),
            )
            db.execute(
                """insert or ignore into clips(id,experiment_id,intended_emotion,take_no,tagged_text,char_count,model,sdk_version,status,active,duration,audio_path)
               values(?,?,?,?,'x',1,'test','0','ready',1,?,?)""",
                (k, t, t, row["take_no"], duration, ready[k]),
            )
            db.execute(
                "insert or ignore into clip_reviews values(?,'[]','',1,'0')", (k,)
            )
            db.execute(
                "insert into votes values(?,?,?,0,0,1)",
                (row["listener_id"], k, row["heard_emotion"]),
            )


def run():
    with tempfile.TemporaryDirectory() as tmp, socket.socket() as sock:
        store.REMOTE = False
        lab.DATA = Path(tmp)
        store.HOME = lab.DATA / "db"
        secret = secrets.token_urlsafe(32)
        os.environ.update(
            ADMIN_PASSWORD=secret,
            BHAAVCHECK_RESEARCH_HOME=tmp,
            MOCK_SARVAM="false",
            SARVAM_API_KEY="test",
            STUDIO_LIVE_TTS="false",
            STUDIO_LIVE_STT="false",
            STUDIO_LIVE_CHAT="true",
            STUDIO_LIVE_RESEARCH="true",
            STUDIO_LIVE_PRISM="false",
            STUDIO_LIVE_MAYURA="true",  # Exercise the cost dialog before cancelling.
            STUDIO_LIVE_DICTATE="true",
        )
        lab.SarvamAI = None

        def call(product, target, invoke):
            assert product == "DICTATE"

            def transcribe(**params):
                if target == "review":
                    return SimpleNamespace(
                        text="Edited test note",
                        transcript="raw test note",
                        degraded=None,
                    )
                assert target == "wording" and params["mode"] == "transcribe"
                return SimpleNamespace(
                    text="ഇന്ന് മഴ പെയ്യും.",
                    transcript="ഇന്ന് മഴ പെയ്യും",
                    language_code="ml-IN",
                    degraded=None,
                )

            return invoke(
                SimpleNamespace(dictate=SimpleNamespace(transcribe=transcribe))
            )

        dictate.preparation.call = call
        # Exercise the real owner login and guest routes on disposable data only.
        explore.aggregate_rows = lambda: [*example(), guest_row("ta", "fear", 6, 7, 6)]
        app.include_router(explore.router)
        app.include_router(guest_research.router)
        seed()
        sock.bind(("127.0.0.1", 0))
        server = uvicorn.Server(uvicorn.Config(app, log_level="error"))
        thread = threading.Thread(
            target=server.run, kwargs=dict(sockets=[sock]), daemon=True
        )
        thread.start()
        for _ in range(100):
            if server.started:
                break
            time.sleep(0.05)
        try:
            subprocess.run(
                ["node", "tests/workbench.cjs"],
                check=True,
                env=dict(
                    os.environ, TEST_OWNER=secret, TEST_PORT=str(sock.getsockname()[1])
                ),
            )
        finally:
            server.should_exit = True
            thread.join(timeout=3)


if __name__ == "__main__":
    run()
