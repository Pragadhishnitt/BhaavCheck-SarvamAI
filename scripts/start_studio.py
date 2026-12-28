"""One-command local bootstrap. Never overwrite an existing setup or start a public server."""

import argparse
from hashlib import sha256
import os
from pathlib import Path
import secrets
import subprocess
import sys
import venv

ROOT = Path(__file__).resolve().parents[1]


def configure(root):
    path = root / ".env"
    if path.exists():
        return False
    config = (root / ".env.example").read_text(encoding="utf-8")
    for key in ("ADMIN_PASSWORD", "SESSION_SECRET"):
        config = config.replace(
            key + "=\n", key + "=" + secrets.token_urlsafe(32) + "\n"
        )
    with os.fdopen(
        os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600),
        "w",
        encoding="utf-8",
    ) as f:
        f.write(config)
    return True


def run():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--check", action="store_true", help="Check setup without starting Studio"
    )
    parser.add_argument("--port", default=8765, type=int)
    args = parser.parse_args()
    if sys.version_info < (3, 11):
        sys.exit("Use Python 3.11 or newer.")
    if os.getenv("VERCEL"):
        sys.exit("Run Studio locally.")
    os.chdir(ROOT)
    env = ROOT / ".venv"
    python = env / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if not python.exists():
        venv.create(env, with_pip=True)
    marker = env / ".studio-requirements"
    digest = sha256((ROOT / "requirements.txt").read_bytes()).hexdigest()
    if not marker.exists() or marker.read_text() != digest:
        subprocess.run(
            [python, "-m", "pip", "install", "-r", "requirements.txt"], check=True
        )
        marker.write_text(digest)
    if configure(ROOT):
        print(
            "Created a private .env. Find ADMIN_PASSWORD there. Paid features are disabled."
        )
    check = """from app.main import app
from app import studio, store
import os
if not all(os.getenv(x) for x in ('SESSION_SECRET','ADMIN_PASSWORD')):
    raise SystemExit('Set ADMIN_PASSWORD and SESSION_SECRET in .env.')
print('Storage', 'remote' if store.REMOTE else 'local')
print('Enabled products',', '.join(x for x in ('TTS','STT','CHAT','RESEARCH','DICTATE','PRISM','MAYURA') if studio.enabled(x)) or 'none')
"""
    subprocess.run([python, "-c", check], check=True)
    if not args.check:
        print(f"Open http://127.0.0.1:{args.port}/admin", flush=True)
        subprocess.run(
            [
                python,
                "-m",
                "uvicorn",
                "app.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                str(args.port),
            ],
            check=True,
        )


if __name__ == "__main__":
    run()
