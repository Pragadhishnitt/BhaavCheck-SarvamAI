"""Owner-only reports. No respondent identifiers, profile text or owner notes in exports."""

import csv
import io
import json
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone
from html import escape
from statistics import mean
from typing import Literal

from fastapi import APIRouter, HTTPException, Response

from app import evidence as analysis
from app import lab, store, studio
from app.insights import confusion_brief
from voter.ballot import SELF_REPORT_LANGUAGES

router = APIRouter()
LABELS = (*lab.EMOTIONS, "unsure")
NATIVE = dict(
    ta="tamil தமிழ்",
    en="english",
    hi="hindi हिन्दी हिंदी",
    te="telugu తెలుగు",
    ml="malayalam മലയാളം",
    kn="kannada ಕನ್ನಡ",
    bn="bengali bangla বাংলা",
    mr="marathi मराठी",
    gu="gujarati ગુજરાતી",
    pa="punjabi ਪੰਜਾਬੀ",
    od="odia oriya ଓଡ଼ିଆ",
)


def sentences(text):
    return max(1, len([s for s in re.split(r"[.!?।॥…]+", text) if s.strip()]))


def score(votes, minimum=(10, 5)):
    n = len(votes)
    sessions = len({v["listener_id"] for v in votes})
    correct = sum(v["heard_emotion"] == v["intended_emotion"] for v in votes)
    counts = Counter(v["heard_emotion"] for v in votes)
    return dict(
        listeners=sessions,
        votes=n,
        recognition=round(100 * correct / n, 1) if n else None,
        caution="preliminary" if n < minimum[0] or sessions < minimum[1] else "",
        robotic=sum(bool(v["flag_robotic"]) for v in votes),
        wrong_word=sum(bool(v["flag_wrong_word"]) for v in votes),
        **{k: counts[k] for k in LABELS},
    )


def eligible(scene=None, *, self_reported=False):
    sql, args = eligible_query(scene, self_reported=self_reported)
    return store.rows(sql, *args)


def eligible_query(
    scene=None,
    *,
    self_reported=False,
    extended=False,
    language="all",
    counts=False,
    emotion_counts=False,
):
    prefix = (
        "public-self-"
        if self_reported
        else "public-scene-"
        if scene
        else "public-study-"
    )
    # Only completed, cleared public cohorts. Scene clips are never part of a study.
    extra = (
        """
        l.cohort,case when row_number() over (partition by v.listener_id)=1 then l.choices end as choices,
        l.completed_at,c.take_no,c.duration,c.experiment_id,c.model,c.request_id,
        d.settings,review.reviewed,case when substr(review.notes,1,31)='Owner-authorized bulk selection' then 1 else 0 end as bulk,
        source.group_id as translation,cue.prediction,
    """
        if extended
        else ""
    )
    joins = (
        """
        left join clip_reviews review on review.clip_id=c.id
        left join study_drafts source on source.id=d.draft_id and source.revision=d.revision
        left join text_cues cue on cue.language=e.language and cue.sentence=e.sentence
    """
        if extended
        else ""
    )
    columns = (
        "l.study_language, count(*) as total"
        if counts
        else f"""{extra} v.*,l.first_language,l.device,l.voice_professional,l.study_language,
        c.intended_emotion,e.language,e.voice,e.sentence,d.pair_group,d.sentence_count"""
    )
    if emotion_counts:
        # Same cohort as the owner report. Only aggregate fields leave PostgreSQL.
        columns = """
        l.study_language as lang, c.intended_emotion as target,
        count(*) as votes, count(distinct v.listener_id) as sessions,
        count(distinct case when v.heard_emotion=c.intended_emotion then v.listener_id end) as matched_sessions,
        count(distinct case when v.heard_emotion<>c.intended_emotion then v.listener_id end) as other_sessions,
        """ + ", ".join(
            f"count(*) filter (where v.heard_emotion='{key}') as {key}"
            for key in LABELS
        )
        joins = (
            "join study_publications published on published.language=l.study_language"
        )
    sql = f"""select {columns} from votes v join listeners l on l.id=v.listener_id join clips c on c.id=v.clip_id
        join experiments e on e.id=c.experiment_id
        left join experiment_details d on d.experiment_id=e.id
        {joins}
        where l.completed_at is not null and l.passed_check=? and l.quality_status='cleared'
        and substr(l.cohort,1,?)=? and l.study_language || '-IN'=e.language
        and coalesce(d.scene_id,'')=? and not e.is_mock and e.source in ('studio','audition')
        and c.active and c.status='ready'"""
    args = (not self_reported, len(prefix), prefix, scene or "")
    if language != "all":
        sql += " and l.study_language=?"
        args += (language,)
    if emotion_counts:
        sql += """ group by grouping sets (
            (l.study_language, c.intended_emotion), (l.study_language)
        )"""
    elif counts:
        sql += " group by l.study_language"
    return sql, args


def summarize(rows, key, minimum=(10, 5)):
    groups = defaultdict(list)
    for v in rows:
        groups[key(v)].append(v)
    return [
        {"group": k, **score(group, minimum)} for k, group in sorted(groups.items())
    ]


def report(
    language="all",
    audience="all",
    *,
    protocol="all",
    cohort="all",
    workbench=False,
    min_votes=3,
    min_sessions=2,
):
    from functools import partial

    minimum = (min_votes, min_sessions)
    grouped = partial(summarize, minimum=minimum)
    selection = language
    captured_at = datetime.now(timezone.utc).isoformat()
    # Both aggregate choices deliberately select exactly one admission method.
    self_reported = language == "self" or language in SELF_REPORT_LANGUAGES
    if language == "self":
        language = "all"
    method = "self_reported" if self_reported else "listening_checks"
    prefix = "public-self-" if self_reported else "public-study-"
    clips_sql = """select c.id,c.request_id,c.status,c.latency_ms,c.duration,c.take_no,
        c.intended_emotion,c.error,c.warnings,c.missing_words_flag,c.stt_error,
        e.language,e.voice,e.id as experiment,e.source,e.sentence,t.prediction,t.probabilities,d.pair_group
        from clips c join experiments e on e.id=c.experiment_id
        left join experiment_details d on d.experiment_id=e.id
        left join text_cues t on t.language=e.language and t.sentence=e.sentence
        where not e.is_mock and e.source in ('studio','audition') and d.scene_id is null"""
    clip_args = ()
    if language != "all":
        clips_sql += " and e.language=?"
        clip_args = (language + "-IN",)
    clips_sql += " order by e.created_at desc,c.intended_emotion,c.take_no"
    queries = dict(
        votes=eligible_query(
            self_reported=self_reported, extended=True, language=language
        ),
        clips=(clips_sql, clip_args),
        inventory="select r.language,r.manifest,p.paused from study_releases r join study_publications p on p.language=r.language order by r.language",
        quality=(
            """select study_language,quality_status,
        case when quality_status<>'pending' then reason end as reason,count(*) as sessions
        from listeners where substr(cohort,1,?)=? group by 1,2,3""",
            (len(prefix), prefix),
        ),
        held=(
            """select id,study_language,early_attempts,reason from listeners
        where quality_status='review' and completed_at is not null and passed_check=?
        and substr(cohort,1,?)=?""",
            (not self_reported, len(prefix), prefix),
        ),
    )
    if workbench:
        queries["checked"] = eligible_query(counts=True)
        queries["self"] = eligible_query(counts=True, self_reported=True)
    batches = store.snapshot(**queries)
    votes = batches["votes"]
    # Transfer the full ballot descriptor once per session, restoring identical
    # evidence tuples before filtering or hashing. All rows share one snapshot.
    ballots = {
        v["listener_id"]: v["choices"] for v in votes if v["choices"] is not None
    }
    for v in votes:
        v["choices"] = ballots[v["listener_id"]]

    def keep(v):
        lang = v["study_language"]
        if self_reported and lang not in SELF_REPORT_LANGUAGES:
            return False
        first = v["first_language"].strip().casefold()
        native = first in [lang, lang + "-in", *NATIVE.get(lang, "").split()]
        v["native"] = native
        v["protocol"] = analysis.protocol(v)
        return (language == "all" or lang == language) and {
            "all": True,
            "native": native,
            "other": not native,
            "professional": v["voice_professional"],
        }[audience]

    if workbench:
        # Overall language index is independent of filters. Never pool the two methods.
        index = Counter(
            {
                v["study_language"]: v["total"]
                for key in ("self", "checked")
                for v in batches[key]
                if (v["study_language"] in SELF_REPORT_LANGUAGES) == (key == "self")
            }
        )
    votes = [
        v
        for v in votes
        if (v["study_language"] in SELF_REPORT_LANGUAGES) == self_reported and keep(v)
    ]
    rounds = sorted({analysis.cohort(v) for v in votes})
    votes = [
        v
        for v in votes
        if (cohort == "all" or analysis.cohort(v) == cohort)
        and protocol in ("all", v["protocol"])
    ]
    by_clip = defaultdict(list)
    for v in votes:
        by_clip[v["clip_id"]].append(v)
    clips = batches["clips"]
    inventory = {
        row["language"]: dict(
            clips=json.loads(row["manifest"])["clips"], paused=row["paused"]
        )
        for row in batches["inventory"]
    }
    published = {cid for r in inventory.values() for cid in r["clips"]}
    takes = []
    for c in clips:
        if c.pop("source") == "audition" and c["id"] not in published:
            continue
        if (c["language"].split("-")[0] in SELF_REPORT_LANGUAGES) != self_reported:
            continue
        if language != "all" and c["language"] != language + "-IN":
            continue
        cid = c.pop("id")
        c["sentence_count"] = sentences(c["sentence"])
        takes.append({**c, "method": method, **score(by_clip[cid], minimum)})
    delays = [c["latency_ms"] for c in takes if c["latency_ms"] is not None]
    quality = batches["quality"]
    held = batches["held"]
    # Surface only supported comparisons, with counts beside the estimate.
    evidence = []
    for take in takes:
        if take["caution"]:
            continue
        alternatives = [k for k in LABELS if k != take["intended_emotion"]]
        other = max(alternatives, key=take.get)
        if take[other] or take["robotic"] or take["wrong_word"]:
            evidence.append(
                dict(take, alternative=other if take[other] else "—", heard=take[other])
            )
    evidence.sort(key=lambda r: (r["recognition"], -r["votes"]))
    result = dict(
        evidence=evidence[:10],
        total=score(votes, minimum),
        min_votes=min_votes,
        min_sessions=min_sessions,
        confusion=grouped(votes, lambda v: v["intended_emotion"]),
        voices=grouped(votes, lambda v: v["language"] + " · " + v["voice"]),
        devices=grouped(votes, lambda v: v["device"]),
        fading=grouped(
            [
                v
                for v in votes
                if v["pair_group"] and v["sentence_count"] in (1, 2, 4, 6)
            ],
            lambda v: (
                f"{v['pair_group']} · {v['language']} · {v['voice']} · {v['intended_emotion']} · {v['sentence_count']} sentences"
            ),
        ),
        takes=takes,
        quality=[q for q in quality if language in ("all", q["study_language"])],
        held=[h for h in held if language in ("all", h["study_language"])],
        method=method,
        generation=dict(
            total=len(takes),
            errors=sum(c["status"] == "failed" for c in takes),
            warnings=sum(bool(json.loads(c["warnings"] or "[]")) for c in takes),
            missing=sum(bool(c["missing_words_flag"]) for c in takes),
            latency=round(mean(delays)) if delays else None,
        ),
    )
    result["brief"] = confusion_brief(
        result["confusion"], language, audience, captured_at, minimum
    )
    if workbench:
        scoped = {
            k: r
            for k, r in inventory.items()
            if (k in SELF_REPORT_LANGUAGES) == self_reported and language in ("all", k)
        }
        scope = dict(
            min_votes=min_votes,
            min_sessions=min_sessions,
            language=selection,
            audience=audience,
            protocol=protocol,
            cohort=cohort,
            method=method,
        )
        result["workbench"] = analysis.build(votes, scoped, scope, rounds, captured_at)
        result["workbench"]["index"] = [
            dict(
                language=k,
                votes=index[k],
                checked=k not in SELF_REPORT_LANGUAGES,
                published=k in inventory,
            )
            for k in NATIVE
        ]
    return json.loads(studio.clean(json.dumps(result, ensure_ascii=False)))


@router.post("/quality/{sid}")
def decide(sid: str, decision: Literal["cleared", "excluded"]):
    if not store.write(
        """update listeners set quality_status=?,reason=? where id=? and
        quality_status='review' and completed_at is not null and
        ((passed_check and substr(cohort,1,13)='public-study-') or
         (not passed_check and substr(cohort,1,12)='public-self-'))""",
        decision,
        "manual_" + decision + "_after_timing_review",
        sid,
    ):
        raise HTTPException(409, "Session is no longer held.")
    return {}


@router.get("/results")
def results(
    language: str = "all",
    audience: Literal["all", "professional", "native", "other"] = "all",
    download: Literal["csv", "md", ""] = "",
    protocol: Literal["all", "legacy", "2"] = "all",
    cohort: str = "all",
    workbench: bool = False,
    min_votes: int = 3,
    min_sessions: int = 2,
):
    if not (3 <= min_votes <= 10000 and 2 <= min_sessions <= min_votes):
        raise HTTPException(
            422, "Choose 3–10,000 votes and 2 or more sessions, up to the vote minimum."
        )
    if language not in ("all", "self") and language not in NATIVE:
        raise HTTPException(422, "Unknown language.")
    if not re.fullmatch("all|[a-f0-9]{20}", cohort):
        raise HTTPException(422, "Invalid round.")
    r = report(
        language,
        audience,
        protocol=protocol,
        cohort=cohort,
        workbench=workbench and not download,
        min_votes=min_votes,
        min_sessions=min_sessions,
    )
    if not download:
        return r
    description = (
        "Language understanding was self-reported. No scored listening test was used."
        if r["method"] == "self_reported"
        else "Listeners passed two comprehension questions."
    )
    buf = io.StringIO()
    if download == "csv":
        writer = csv.writer(buf)
        for take in r["takes"]:
            take.update(
                protocol=protocol,
                cohort=cohort,
                audience=audience,
                min_votes=min_votes,
                min_sessions=min_sessions,
            )

        def safe(x):
            return (
                "'" + x
                if isinstance(x, str) and x.lstrip().startswith(("=", "+", "-", "@"))
                else x
            )

        if r["takes"]:
            writer.writerow(r["takes"][0])
        for row in r["takes"]:
            writer.writerow([safe(x) for x in row.values()])
    else:
        buf.write(
            f"# BhaavCheck · {language} · {audience} · protocol {protocol} · round {cohort}\n\n{description} Self-selected listeners. Identity and attention are unverified. Only cleared, completed public studies are included. Uncertain responses count in the denominator. Exploratory minimum per group · {min_votes} votes from {min_sessions} sessions.\n"
        )
        for key, rows in [
            ("Overall", [r["total"]]),
            ("Review candidates", r["evidence"]),
            ("Confusion", r["confusion"]),
            ("Voices", r["voices"]),
            ("Matched lengths", r["fading"]),
            ("Takes", r["takes"]),
        ]:
            buf.write("\n## " + key + "\n")
            for row in rows:
                rate = (
                    "—" if row["recognition"] is None else str(row["recognition"]) + "%"
                )
                name = escape(row.get("group") or row.get("request_id") or key).replace(
                    "\n", " "
                )
                if "take_no" in row:
                    name += f" · {row['language']} · take {row['take_no']} · {row['latency_ms']} ms · {row['status']}"
                buf.write(
                    f"\n- {name} · {row.get('intended_emotion', '')} · {rate} · {row['listeners']} listeners · {row['votes']} votes · {row['caution']} · "
                    + ", ".join(
                        f"{k} {row[k]}" for k in (*LABELS, "robotic", "wrong_word")
                    )
                    + "\n"
                )
    return Response(
        buf.getvalue(),
        media_type="text/csv" if download == "csv" else "text/markdown",
        headers={
            "Content-Disposition": f'attachment; filename="bhaavcheck-{r["method"]}.{download}"'
        },
    )
