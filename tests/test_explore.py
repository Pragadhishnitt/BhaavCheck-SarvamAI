"""Exercise guest boundaries without credentials, provider calls or study writes."""

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import explore
from app import guest_research as g
from app.evidence import digest


def row(lang, target, hits, misses, sessions, side=5):
    item = dict.fromkeys(explore.research.LABELS, 0)
    item[target] = hits
    item["unsure"] = misses
    return dict(
        **item,
        admission=int(lang in explore.research.SELF_REPORT_LANGUAGES),
        lang=lang,
        target=target,
        votes=hits + misses,
        sessions=sessions,
        matched_sessions=min(hits, side),
        other_sessions=min(misses, side),
        notes="private",
        listener_id="private",
        request_id="private",
    )


def example():
    return [
        row("ta", "sad", 8, 12, 9),
        row("ta", "happy", 4, 8, 6, 4),
        row("en", "angry", 13, 12, 12),
    ]


def test_public_projection():
    first = row("pa", "fear", 0, 1, 1)
    items = example() + [first, first | {"target": None}]
    report = explore.project_counts(items)
    assert "private" not in str(report)
    assert len(report["progress"]["rows"]) == 11
    pa = next(r for r in report["results"]["rows"] if r["lang"] == "pa")
    assert pa["recognized"] == 0 and pa["breakdown"]["unsure"] == 1
    assert set(pa["breakdown"]) == set(explore.research.LABELS)
    assert not pa["research_ready"]
    assert all(r["lang"] != "kn" for r in report["results"]["rows"])
    assert not explore.project_counts([first | {"admission": 0}])["results"]["rows"]
    for bad in [
        dict(votes=2),
        dict(sessions=2),
        dict(target="private"),
        dict(unsure=True),
    ]:
        with pytest.raises(ValueError):
            explore.project_counts([first | bad])
    with pytest.raises(ValueError):
        explore.project_counts([first, first])


def test_aggregate_query_only_selects_counts():
    for method in [False, True]:
        sql, args = explore.research.eligible_query(
            self_reported=method, emotion_counts=True
        )
        projection = sql.split("from votes")[0]
        assert "v.*" not in projection and "request_id" not in projection
        assert "count(distinct v.listener_id)" in projection
        assert "quality_status='cleared'" in sql and "study_publications" in sql
        assert ("public-self-" if method else "public-study-") in args


def test_public_research(monkeypatch):
    app = FastAPI()
    app.include_router(g.router)
    data = explore.project_counts(example())["results"]
    app.dependency_overrides[explore.report] = lambda: dict(results=data)
    c = TestClient(app)
    body = dict(
        language="ta", target="sad", mode="offline", snapshot=digest(data["rows"])
    )
    path = "/api/explore/research"
    monkeypatch.setattr(
        g.h, "run_model", lambda *args: pytest.fail("Unexpected provider call")
    )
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
    result = c.post(path, json=body).json()
    assert result["calls"] == 0 and result["model"] == "Offline"
    assert result["refs"] == ["E3.1"]
    assert "private" not in str(result)


@pytest.mark.parametrize("mode", ["quick", "deep"])
def test_guest_paid_research_rejected_before_reading_study(mode, monkeypatch):
    app = FastAPI()
    app.include_router(g.router)
    app.dependency_overrides[explore.report] = lambda: pytest.fail("Unexpected query")
    monkeypatch.setattr(g.h, "run_model", lambda *args: pytest.fail("Unexpected call"))
    c = TestClient(app, headers={"x-studio-action": "investigate"})
    response = c.post(
        "/api/explore/research",
        json=dict(language="ta", target="sad", mode=mode, snapshot="a" * 20),
    )
    assert response.status_code == 401
    assert "owner" in response.json()["detail"]


def test_guest_comparison_and_cowork():
    import base64
    import io
    import json
    import zipfile

    from app.research_agent import routes

    app = FastAPI()
    app.include_router(g.router)
    payload = example()
    payload.append(row("ta", "fear", 6, 7, 6))
    data = explore.project_counts(payload)["results"]
    app.dependency_overrides[explore.report] = lambda: dict(results=data)
    c = TestClient(app, headers={"x-studio-action": "investigate"})
    body = dict(
        language="ta",
        target="sad",
        compare="fear",
        mode="offline",
        snapshot=digest(data["rows"]),
    )
    path = "/api/explore/research"
    for other in ("happy", "sad", "angry"):
        assert c.post(path, json=body | {"compare": other}).status_code == 409
    result = c.post(path, json=body).json()
    assert result["calls"] == 0 and result["model"] == "Offline"
    assert result["refs"] == ["E2.1", "E2.2"]
    redacted = result["redacted"]
    assert (
        routes.load_snapshot(routes.Snapshot(**redacted))["snapshot"]
        == body["snapshot"]
    )
    with zipfile.ZipFile(io.BytesIO(base64.b64decode(result["cowork"]))) as zip:
        assert len(zip.namelist()) == 10
        assert json.loads(zip.read("guest-findings.json")) == [redacted]
        assert "guest-findings.json" in zip.read("START-HERE.md").decode()
        assert "guest-findings.json" in zip.read("cowork/SKILL.md").decode()
        assert (
            "happy,12,6,suppressed,suppressed,suppressed"
            in zip.read("evidence-summary.csv").decode()
        )
        assert "angry" not in zip.read("guest-findings.json").decode()
        assert "private" not in zip.read("guest-findings.json").decode()
    redacted["matrix"][0]["unsure"] = 5
    with pytest.raises(g.HTTPException):
        routes.load_snapshot(routes.Snapshot(**redacted))
