"""Prepare a clean, standalone Studio project from an explicit source list."""

import json
from pathlib import Path
import shutil
import sys

ROOT = Path(__file__).resolve().parents[1]


def package(dest):
    dest = dest.resolve()
    if dest.is_relative_to(ROOT) or (dest.exists() and any(dest.iterdir())):
        raise ValueError("Choose an empty directory outside the checkout")
    dest.mkdir(parents=True, exist_ok=True)
    for pattern in [
        "app/*.py",
        "app/research_agent/*.py",
        "app/static/*.js",
        "app/static/*.css",
        "app/static/studio.html",
        "app/static/explore.html",
        "app/static/icon.svg",
        "voter/main.py",
        "voter/ballot.py",
        "migrations/*.sql",
    ]:
        for src in ROOT.glob(pattern):
            name = src.relative_to(ROOT)
            if str(name) in ("app/main.py", "app/static/lab.js"):
                continue
            if src.is_symlink():
                raise ValueError("No symlinks allowed")
            (dest / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, dest / name)
    (dest / "main.py").write_text("from app.hosted import app\n")
    deps = (ROOT / "requirements.txt").read_text().splitlines()
    (dest / "requirements.txt").write_text(
        "".join(x + "\n" for x in deps if not x.startswith("pytest"))
    )
    (dest / ".python-version").write_text("3.12\n")
    (dest / ".vercelignore").write_text(".env*\n**/__pycache__/\n")
    (dest / "vercel.json").write_text(
        json.dumps({"framework": "fastapi", "regions": ["lhr1"]})
    )


if __name__ == "__main__":
    package(Path(sys.argv[1]))
