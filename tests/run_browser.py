"""Run the offline Chromium suites from the same environment as pytest."""

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    failures = []
    env = dict(os.environ, TEST_PYTHON=sys.executable)
    for suite in sorted((ROOT / "tests").glob("*.cjs")):
        # The workbench needs a seeded loopback API and a one-use owner session.
        command = (
            [sys.executable, "tests/run_workbench.py"]
            if suite.stem == "workbench"
            else ["node", str(suite)]
        )
        print(f"Running {suite.name}", flush=True)
        if subprocess.run(command, cwd=ROOT, env=env).returncode:
            failures.append(suite.name)
    if failures:
        sys.exit("Browser failures in " + ", ".join(failures))


if __name__ == "__main__":
    main()
