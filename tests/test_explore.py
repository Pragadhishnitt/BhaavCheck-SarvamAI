"""Exercise guest boundaries without credentials, provider calls or study writes."""

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import explore, guest_research as g
from app.evidence import digest


def example():
    return dict(
        mode="public_results",
        captured="2026-12-28T00:00:00+00:00",
        rows=[
            dict(
                lang="ta",
                target="sad",
                votes=20,
                sessions=9,
                recognized=8,
                notes="private",
            ),
            dict(lang="ta", target="happy", votes=12, sessions=6, recognized=None),
            dict(lang="en", target="angry", votes=25, sessions=12, recognized=13),
        ],
        approved=["private"],
    )


def test_public_projection():
    source = example()
    out = explore.project(source, "public_results")
    assert "private" not in str(out) and out["rows"][1]["recognized"] is None
    for bad in [
        dict(mode="judge"),
        dict(rows=source["rows"] * 2),
        dict(captured="private"),
    ]:
        with pytest.raises(ValueError):
            explore.project(source | bad, "public_results")
    for bad in [
        dict(votes=9),
        dict(sessions=4),
        dict(target="private"),
        dict(recognized=True),
        dict(recognized=2),
        dict(breakdown={"sad": 8, "private": 12}),
    ]:
        with pytest.raises(ValueError):
            explore.project(
                source | dict(rows=[source["rows"][0] | bad]), "public_results"
            )


def test_public_research(monkeypatch):
    app = FastAPI()
    app.include_router(g.router)
    data = explore.project(example(), "public_results")
    app.dependency_overrides[explore.report] = lambda: dict(results=data)
    c = TestClient(app)
    body = dict(
        language="ta", target="sad", mode="quick", snapshot=digest(data["rows"])
    )
    path = "/api/explore/research"
    monkeypatch.setattr(g, "enabled", lambda: True)
    assert c.post(path, json=body).status_code == 403
    c.headers["x-studio-action"] = "investigate"
    for bad, code in [
        (dict(target="happy"), 409),
        (dict(language="ml"), 409),
        (dict(snapshot="a" * 20), 409),
        (dict(prompt="do something"), 422),
        (dict(mode="admin"), 422),
    ]:
        assert c.post(path, json=body | bad).status_code == code
    monkeypatch.setattr(g, "throttle", lambda request: None)
    monkeypatch.setattr(g.GuestJob, "checkpoint", lambda self: self.update(total=51))

    def answer(q, a, budget, job):
        assert "private" not in str(a) and "angry" not in str(a)
        assert "happy" not in str(a)
        assert budget == 1
        job.checkpoint()
        job["calls"] += 1
        return (
            g.h.Decision(refs=["E3.1"], hypothesis="mix", experiment="voice"),
            a["safe"],
        )

    monkeypatch.setattr(g.h, "run_model", answer)
    result = c.post(path, json=body).json()
    assert result["total"] == 51 and result["calls"] == 1
    assert result["refs"] == ["E3.1"]
    monkeypatch.setattr(g, "enabled", lambda: False)
    assert c.post(path, json=body).status_code == 503
