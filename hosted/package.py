"""Prepare a clean, standalone Studio project from an explicit source list."""

import hashlib
import json
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def bundle_page(static, page):
    """Combine classic deferred scripts and styles in the template's load order."""
    path = static / f"{page}.html"
    html = path.read_text(encoding="utf-8")
    for ext, tag, separator in (
        ("js", '<script defer src="/static/{}"></script>', "\n;\n"),
        ("css", '<link rel="stylesheet" href="/static/{}" />', "\n"),
    ):
        pattern = re.compile(tag.format(r"([\w-]+\." + ext + ")"))
        names = pattern.findall(html)
        if not names:
            raise ValueError(f"Missing {ext} entry points for {page}")
        content = separator.join(
            (static / name).read_text(encoding="utf-8") for name in names
        ).encode()
        digest = hashlib.sha256(content).hexdigest()[:16]
        filename = f"{page}.{digest}.{ext}"
        (static / filename).write_bytes(content)
        # Keep the first tag in place. Other tags (including preload hints) stay intact.
        tags = iter([tag.format(filename)])
        html = pattern.sub(lambda _, tags=tags: next(tags, ""), html)
    path.write_text(html, encoding="utf-8")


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
    for page in ("studio", "explore"):
        bundle_page(dest / "app/static", page)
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
