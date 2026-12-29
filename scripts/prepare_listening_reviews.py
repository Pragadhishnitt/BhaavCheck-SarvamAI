"""Stage approved corpus materials privately. Run with python -m scripts.prepare_listening_reviews DIRECTORY."""

import argparse
from pathlib import Path

from app import listening, store


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    if not store.REMOTE:
        parser.error("Requires the private Supabase project.")
    store.ensure_private()
    files = sorted(args.directory.glob("BhaavCheck-??-private-draft.json"))
    if not files:
        parser.error("No private listening drafts found.")
    for p in files:
        listening.stage(p)
    print(f"{len(files)} drafts staged. Create links in Studio.")


if __name__ == "__main__":
    main()
