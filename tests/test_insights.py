import json

import pytest

from app.insights import confusion_brief
from app.lab import EMOTIONS


def test_scope_and_coverage():
    assert not confusion_brief([], "ta", "all", "now")["leaders"]
    rows = [dict(group=e, votes=10, unsure=10) for e in EMOTIONS]
    assert not confusion_brief(rows, "ta", "all", "now")["leaders"]
    rows[0].update(unsure=0, sad=10)
    assert not confusion_brief(rows, "all", "all", "now")["leaders"]
    rows[-1].update(votes=9, unsure=9)
    assert not confusion_brief(rows, "ta", "all", "now")["leaders"]
    rows[-1]["votes"] = 10
    with pytest.raises(ValueError):
        confusion_brief(rows, "ta", "all", "now")


def test_rates_ties_and_evidence():
    rows = [dict(group=e, votes=10, listeners=3, **{e: 10}) for e in EMOTIONS]
    rows[0].update(happy=1, unsure=7, sad=2, request_id="secret")
    rows[1].update(sad=16, happy=4, votes=20)
    rows[2].update(angry=27, happy=3, votes=30)
    b = confusion_brief(rows, "ta", "all", "now")
    assert b["leaders"] == [r["ref"] for r in b["evidence"][:2]]
    assert "secret" not in json.dumps(b)
    assert b["leaders"] == confusion_brief(rows[::-1], "ta", "all", "later")["leaders"]
    assert b["leaders"] != confusion_brief(rows, "ta", "native", "now")["leaders"]
