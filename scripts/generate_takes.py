import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.lab import EMOTIONS, generate

parser = argparse.ArgumentParser()
mode = parser.add_mutually_exclusive_group(required=True)
mode.add_argument("--mock", action="store_true")
mode.add_argument("--live", action="store_true")
stage = parser.add_mutually_exclusive_group()
stage.add_argument("--first-only", action="store_true")
stage.add_argument("--resume", action="store_true")
parser.add_argument("--emotion", choices=EMOTIONS, default="happy")
args = parser.parse_args()
if args.live != (args.first_only or args.resume):
    parser.error("Use --mock, --live --first-only or --live --resume.")
try:
    generate(args.mock, args.resume, args.emotion)
except (ValueError, OSError) as exc:
    parser.exit(1, f"{exc}\n")
