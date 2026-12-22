"""Verdict / strengths / concerns: the deterministic generator and the AI "verdict" task in the assess workflow."""
import json

import pytest

from hiring import assess, db, pipeline, scoring, verdict as V
from tests import sample_data
from tests.test_assess import answers, env, good_content, good_resume, pending_file, run, write_done  # noqa: F401


@pytest.fixture
def sample(tmp_path):
    sample_data.build(tmp_path / "s.db")
    return db.connect(tmp_path / "s.db")


def gen(conn, key):
    sc, c = db.load_score(conn, key), db.candidate_row(conn, key)
    return V.generate(sc, c, db.load_fetches(conn, key)), V.warnings(sc, c, db.load_fetches(conn, key))


# ------------------------------------------------------------------ generator
def test_every_candidate_gets_a_plain_verdict(sample):
    banned = ("band", "provisional", "ingest", "fetch", "snapshot", "scrape")
    for key in db.all_candidate_keys(sample):
        g, w = gen(sample, key)
        assert g["verdict"].strip() and len(g["strengths"]) <= 3 and len(g["concerns"]) <= 3
        text = " ".join([g["verdict"], *g["strengths"], *g["concerns"], *w]).lower()
        assert not any(b in text for b in banned), (key, text)


def test_strong_candidate_strengths_from_parts_at_75_percent(sample):
    g, w = gen(sample, "rohan.mehta@example.com")
    assert g["verdict"].startswith("Strong fit:")
    assert "Clear finance background" in g["strengths"] and "Strong Instagram presence" in g["strengths"]
    assert not w


def test_not_eligible_and_company_page(sample):
    g, w = gen(sample, "dev.kapoor@example.com")
    assert g["verdict"] == "Not eligible: no LinkedIn profile shared."
    assert w[0] == "No LinkedIn profile shared" and g["concerns"][0] == "No LinkedIn profile shared"
    g, w = gen(sample, "arjun.rao@example.com")
    assert "company LinkedIn page" in g["verdict"] and "Notice period not given" in w


def test_flags_and_weak_parts_become_concerns(sample):
    g, w = gen(sample, "karan.malhotra@example.com")
    assert w == ["Instagram could not be read"]
    assert "Long notice period (60 days)" in g["concerns"]
    g, w = gen(sample, "ananya.desai@example.com")
    assert "Lacks finance background" in w and "Lacks finance background" in g["concerns"]


def test_awaiting_assessment_is_an_early_read_not_a_concern(sample):
    g, w = gen(sample, "sana.sheikh@example.com")
    assert w[0] == "Awaiting Claude's assessment"
    assert g["verdict"].startswith("Early read") and "Awaiting Claude's assessment" not in g["concerns"]


def test_section_points_match_the_score(sample):
    sc = db.load_score(sample, "priya.nair@example.com")
    sec = V.section_points(sc)
    assert sec["resume"][1] == 45 and sec["linkedin"][1] == 25 and sec["instagram"][1] == 20 and sec["notice"][1] == 10
    assert round(sum(p for p, _ in sec.values()), 2) == pytest.approx(min(sc["total"], 100), abs=0.05)


def test_ui_prefers_claude_verdict_only_while_it_matches(sample):
    v = V.for_candidate(sample, "priya.nair@example.com")
    assert v["source"] == "claude" and v["verdict"].startswith("Best all-rounder")
    assert V.for_candidate(sample, "rohan.mehta@example.com")["source"] == "generated"
    # a scoring change alters the summary, so the old AI verdict is no longer shown
    r = scoring.load_rubric()
    r["practical"]["notice_points"] = [10, 5, 4, 2]
    cfg = {"general": {"window_days": 90}}
    pipeline.rescore_conn(sample, cfg, r)
    assert V.for_candidate(sample, "priya.nair@example.com")["source"] == "generated"


# ------------------------------------------------------------------ validation
def test_validate_answer():
    ok = V.validate({"verdict": ' "Solid fit, finance first." ', "strengths": ["Finance  background"],
                     "concerns": []})
    assert ok == {"verdict": "Solid fit, finance first.", "strengths": ["Finance background"], "concerns": []}
    for bad in ({"verdict": "", "strengths": [], "concerns": []},
                {"verdict": "x", "strengths": ["a", "b", "c", "d"], "concerns": []},
                {"verdict": "x" * 200, "strengths": [], "concerns": []},
                {"verdict": "x", "strengths": "a", "concerns": []},
                {"verdict": "x", "strengths": [""], "concerns": []}, ["not", "a", "dict"]):
        with pytest.raises(ValueError):
            V.validate(bad)


# ------------------------------------------------------------------ the verdict task in assess/
def verdict_answer():
    return {"verdict": "Finance marketer with real results; social is average.",
            "strengths": ["Finance marketing background", "Quantified results"], "concerns": ["Average reach"]}


def test_verdict_task_written_after_other_tasks_and_ingested(env):  # noqa: F811
    cfg, tmp, cands = env
    run(cfg, cands)
    conn = db.connect(cfg["general"]["db_path"])
    tasks = json.loads(pending_file(tmp).read_text(encoding="utf-8"))["tasks"]
    assert "verdict" not in [t["task"] for t in tasks]                 # not while resume/content are pending
    write_done(tmp, answers(tmp, good_resume(), good_content()))
    rep = assess.ingest(conn, cfg)
    assert rep.verdict_tasks >= 1
    [t] = json.loads(pending_file(tmp).read_text(encoding="utf-8"))["tasks"]
    assert t["task"] == "verdict" and t["instructions"] == V.SYSTEM and t["answer_schema"] == V.ANSWER_SCHEMA
    s = t["inputs"]["score_summary"]
    assert s["points"]["Resume"].endswith("/45") and s["resume_assessment"]["finance"]["score"] == 4
    assert t["input_hash"] == V.for_candidate(conn, "asha@example.com")["input_hash"]

    # re-running the pipeline with unchanged inputs keeps the verdict task as it is
    before = pending_file(tmp).read_bytes()
    run(cfg, cands)
    assert pending_file(tmp).read_bytes() == before

    write_done(tmp, {"tasks": [{"task": "verdict", "input_hash": t["input_hash"], "answer": verdict_answer()}]})
    rep = assess.ingest(conn, cfg)
    assert ("asha@example.com", "verdict") in rep.accepted and not rep.rejected
    assert not pending_file(tmp).exists()                              # nothing left for asha
    v = V.for_candidate(conn, "asha@example.com")
    assert v["source"] == "claude" and v["verdict"] == verdict_answer()["verdict"]
    assert db.get_verdict(conn, "asha@example.com")[1]["model"] == "claude-code"


def test_verdict_rejected_when_stale_invalid_or_early(env):  # noqa: F811
    cfg, tmp, cands = env
    run(cfg, cands)
    conn = db.connect(cfg["general"]["db_path"])
    # too early: resume and content are still awaiting assessment
    write_done(tmp, {"tasks": [{"task": "verdict", "input_hash": "x", "answer": verdict_answer()}]})
    rep = assess.ingest(conn, cfg)
    assert "not answered yet" in rep.rejected[0][2]
    (tmp / "assess" / "done" / (assess.safe_name("asha@example.com") + ".json")).unlink()
    write_done(tmp, answers(tmp, good_resume(), good_content()))
    assess.ingest(conn, cfg)
    [t] = json.loads(pending_file(tmp).read_text(encoding="utf-8"))["tasks"]
    write_done(tmp, {"tasks": [{"task": "verdict", "input_hash": "0000", "answer": verdict_answer()}]})
    assert "stale" in assess.ingest(conn, cfg).rejected[0][2]
    bad = {**verdict_answer(), "strengths": ["a", "b", "c", "d"]}
    write_done(tmp, {"tasks": [{"task": "verdict", "input_hash": t["input_hash"], "answer": bad}]})
    rep = assess.ingest(conn, cfg)
    assert "at most 3" in rep.rejected[0][2] and db.get_verdict(conn, "asha@example.com") is None
    assert V.for_candidate(conn, "asha@example.com")["source"] == "generated"


def test_no_verdict_tasks_without_ai(env):  # noqa: F811
    cfg, tmp, cands = env
    s = run(cfg, cands, use_ai=False)
    assert s.verdict_tasks == 0 and not (tmp / "assess" / "pending").exists()
