"""Render the real ballot templates without opening a study or a database."""

import json
import os
import sys
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from voter import main


def pages():
    os.environ["VOTER_HOST"] = "listener.invalid"
    with (
        patch.object(main, "public_languages", return_value=[]),
        TestClient(main.app, base_url="https://listener.invalid") as client,
    ):
        routes = ["/languages"]
        for lang, code in main.PUBLIC_CODES.items():
            routes.extend(
                [f"/vote?lang={lang}", f"/vote?lang={code}", f"/languages?after={code}"]
            )
        return {url: client.get(url).raise_for_status().text for url in routes}


if __name__ == "__main__":
    print(json.dumps({"codes": main.PUBLIC_CODES, "pages": pages()}))
