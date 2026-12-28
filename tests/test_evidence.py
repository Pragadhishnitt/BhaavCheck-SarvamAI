import json
from app import evidence as e


def events():
    return [
        dict(
            study_language="ta",
            sentence="private wording",
            intended_emotion=t,
            heard_emotion=(
                t if n < 6 else "neutral" if n < 12 else "happy" if n < 18 else "unsure"
            ),
            listener_id=f"private-{n}",
            clip_id=t + str(n % 2),
            flag_robotic=n % 2,
            flag_wrong_word=False,
            experiment_id=t,
            cohort="public-study-a",
            choices='[{"protocol":2}]',
            voice="a_ta_style",
            take_no=n % 2 + 1,
            duration=2,
            model="private",
            settings="{}",
            reviewed=True,
            prediction=None,
            request_id="private-request",
            translation=None,
            pair_group=None,
            sentence_count=1,
            native=n % 2,
            completed_at=20000,
            protocol="2",
        )
        for t in e.EMOTIONS
        for n in range(24)
    ]


def sample(rows=None):
    return e.build(
        events() if rows is None else rows,
        {"ta": dict(clips=["sad0", "sad1", "unheard"], paused=False)},
        dict(
            language="ta",
            method="listening_checks",
            protocol="all",
            cohort="all",
            audience="all",
        ),
        [],
        "2026-12-21T00:00:00Z",
    )


def test_snapshot_and_matching():
    w = sample()
    assert len(w["names"]) == 17
    assert sample(events()[::-1])["snapshot"] == w["snapshot"]
    assert w["coverage"][0]["gap"] == 10
    assert sum(r["votes"] for r in w["matrix"]) == w["total"]["votes"] == 120
    for r in w["matrix"]:
        assert (
            r["votes"]
            == sum(r["heard"].values())
            == r["confused"] + r["correct"] + r["unsure"]
        )
    assert len(w["tools"]["sad"]["check_take_consistency"]) == 2
    rows = events()
    for row in rows[::2]:
        row["protocol"] = "legacy"
    assert not sample(rows)["tools"]["sad"]["check_take_consistency"]
    assert sample(rows)["snapshot"] != w["snapshot"]
    assert not sample([])["total"]["supported"]


def test_low_support_and_disclosure():
    rows = events()[24:48]
    full = e.stats("sad", rows)
    assert e.disclosure(full)["confused"] == 12
    for row in rows[-4:]:
        row["heard_emotion"] = "sad"
    redacted = e.disclosure(e.stats("sad", rows))
    assert "unsure" not in redacted and "correct" not in redacted
    for row in rows:
        row["listener_id"] = "only"
    assert e.disclosure(e.stats("sad", rows)) is None
    assert e.protocol({"choices": "invalid"}) == "legacy"
    assert e.protocol(rows[0]) == "2"


def test_exploratory_minimum_changes_scope_and_keeps_cells_suppressed():
    from app.research_agent.harness import Investigation, analyze

    rows = events()[24:30]
    scope = dict(
        language="ta",
        audience="all",
        method="listening_checks",
        protocol="all",
        cohort="all",
        min_votes=3,
        min_sessions=2,
    )

    def build(**settings):
        return e.build(rows, {}, scope | settings, [], "now")

    w = build()
    strict = build(min_votes=10, min_sessions=5)
    assert w["snapshot"] != strict["snapshot"]
    assert all(r["supported"] for r in w["tools"]["sad"]["check_take_consistency"])
    assert not strict["total"]["supported"]

    def preview(w):
        q = Investigation(
            scope=w["scope"],
            snapshot=w["snapshot"],
            target="sad",
            tool="check_take_consistency",
            mode="quick",
        )
        return analyze(w, q)

    assert preview(strict)["barriers"]
    data = preview(w)
    assert not data["barriers"]
    assert all("correct" not in g for g in data["safe"]["check_take_consistency"])
    for row in rows:
        row["listener_id"] = "one_session"
    assert preview(build())["barriers"]
