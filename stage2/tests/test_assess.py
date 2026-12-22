"""File-based AI assessment (mode = files). No network."""
import json
from pathlib import Path

import pytest

from hiring import assess, db, pipeline, scoring, views
from hiring.config import load_config
from hiring.sheet import import_sheet
from tests.test_pipeline import CountingCollector, SHEET

RESUME_TXT = "Finance marketer who delivered ROAS 4x. Grew AUM 40% with ChatGPT."


@pytest.fixture
def env(tmp_path, monkeypatch):
    CountingCollector.calls = []
    cfg = load_config()
    assert cfg["ai"]["mode"] == "files"                       # default
    cfg["general"] = {**cfg["general"], "data_dir": str(tmp_path / "data"), "db_path": str(tmp_path / "t.db")}
    cfg["ai"] = {**cfg["ai"], "assess_dir": str(tmp_path / "assess")}
    monkeypatch.setattr("hiring.collectors.base.utcnow", lambda: __import__("datetime").datetime(
        2026, 12, 18, tzinfo=__import__("datetime").timezone.utc))
    (tmp_path / "a.txt").write_text(RESUME_TXT, encoding="utf-8")
    sheet = tmp_path / "s.csv"
    sheet.write_text(SHEET.read_text(encoding="utf-8").replace("resumes/asha2.pdf", str(tmp_path / "a.txt")),
                     encoding="utf-8")
    cands, _ = import_sheet(sheet)
    return cfg, tmp_path, cands


def run(cfg, cands, **kw):
    return pipeline.run_candidates(cands, cfg, {}, factory=lambda p: CountingCollector(p), **kw)


def pending_file(tmp, key="asha@example.com"):
    return tmp / "assess" / "pending" / (assess.safe_name(key) + ".json")


def good_resume():
    return {"finance": {"score": 4, "reason": 'Mentions "Finance marketer" explicitly.'},
            "ai": {"score": 3, "reason": 'Uses "ChatGPT" for growth.'},
            "numbers": {"score": 5, "reason": 'States "ROAS 4x" and "AUM 40%".'}}


def good_content(n=10):
    return {"labels": ["educational"] * n, "content_quality": 4, "finance_relevance": 4, "credibility": 3,
            "credibility_signals": [], "reason": "ok",
            "account": "personal", "account_note": "Own account"}


def write_done(tmp, doc, key="asha@example.com"):
    d = tmp / "assess" / "done"
    d.mkdir(parents=True, exist_ok=True)
    p = d / (assess.safe_name(key) + ".json")
    p.write_text(json.dumps(doc), encoding="utf-8")
    return p


def answers(tmp, resume=None, content=None, key="asha@example.com"):
    pf = json.loads(pending_file(tmp, key).read_text(encoding="utf-8"))
    out = []
    for t in pf["tasks"]:
        a = resume if t["task"] == "resume" else content
        if a is not None:
            out.append({"task": t["task"], "input_hash": t["input_hash"], "answer": a})
    return {"tasks": out}


def test_pending_file_written_with_content(env):
    cfg, tmp, cands = env
    s = run(cfg, cands)
    assert s.pending_tasks > 0 and not s.errors
    pf = json.loads(pending_file(tmp).read_text(encoding="utf-8"))
    by = {t["task"]: t for t in pf["tasks"]}
    assert pf["candidate_key"] == "asha@example.com"
    assert set(by) == {"resume", "content:linkedin", "content:instagram"}
    r = by["resume"]
    from hiring import resume as R, content as C
    assert r["instructions"] == R.SYSTEM and r["inputs"]["resume_text"] == RESUME_TXT
    assert set(r["answer_schema"]) == {"finance", "ai", "numbers"} and len(r["input_hash"]) == 16
    c = by["content:linkedin"]
    assert c["instructions"] == C.SYSTEM and c["inputs"]["post_count"] == 10
    assert c["inputs"]["posts"].startswith("1. finance post 0") and "10. finance post 9" in c["inputs"]["posts"]
    assert "labels" in c["answer_schema"]
    # candidate without a resume file gets no resume task but still content tasks
    assert (tmp / "assess" / "pending").exists()


def test_pending_not_rewritten_when_unchanged(env):
    cfg, tmp, cands = env
    run(cfg, cands)
    p = pending_file(tmp)
    p.write_text(p.read_text(encoding="utf-8") + "\n", encoding="utf-8")   # sentinel: trailing newline survives
    before = p.read_bytes()
    mt = p.stat().st_mtime_ns
    run(cfg, cands)
    assert p.read_bytes() == before and p.stat().st_mtime_ns == mt
    (tmp / "a.txt").write_text(RESUME_TXT + " Added a new role.", encoding="utf-8")   # input changed -> rewritten
    run(cfg, cands)
    assert "Added a new role" in p.read_text(encoding="utf-8")


def test_awaiting_is_flagged_not_zero_or_failed(env):
    cfg, tmp, cands = env
    run(cfg, cands)
    conn = db.connect(cfg["general"]["db_path"])
    sc = db.load_score(conn, "asha@example.com")
    codes = [f["code"] for f in sc["flags"]]
    assert "ai_pending" in codes and "resume_pending" in codes
    assert "resume_missing" not in codes and not any(c.endswith("_ai_missing") for c in codes)
    ai_rows = [r for r in sc["rows"] if r["source"].startswith("AI")]
    assert ai_rows and all(r["value"] == scoring.AWAITING_AI and r["band"] == scoring.AWAITING_AI for r in ai_rows)
    assert not any("failed" in t.lower() for t in [f["text"] for f in sc["flags"]])
    df = views.ranking_frame(conn)
    assert (df[df["key"] == "asha@example.com"]["status"] == scoring.AWAITING_AI).all()
    assert "asha@example.com" in views.awaiting_ai(conn)


def test_ingest_accepts_valid_and_scores_update(env):
    cfg, tmp, cands = env
    run(cfg, cands)
    conn = db.connect(cfg["general"]["db_path"])
    before = db.load_score(conn, "asha@example.com")
    write_done(tmp, answers(tmp, good_resume(), good_content()))
    rep = assess.ingest(conn, cfg)
    assert len(rep.accepted) == 3 and not rep.rejected and rep.rescored == 3
    after = db.load_score(conn, "asha@example.com")
    assert after["total"] > before["total"] and after["resume_points"] > 0
    assert "ai_pending" not in [f["code"] for f in after["flags"]]
    assert db.get_resume_eval(conn, "asha@example.com")[1]["model"] == "claude-code"
    assert db.get_judgements(conn, "asha@example.com")["linkedin"][1]["model"] == "claude-code"
    done = tmp / "assess" / "done"
    assert not list(done.glob("*.json")) and list((tmp / "assess" / "archive").glob("*.json"))
    # the resume and content tasks are gone; only the follow-up verdict task is pending now
    left = json.loads(pending_file(tmp).read_text(encoding="utf-8"))["tasks"]
    assert [t["task"] for t in left] == ["verdict"]
    assert "Accepted: 3" in rep.summary() and "verdict task" in rep.summary()


def test_invalid_answer_rejected_with_error_file(env):
    cfg, tmp, cands = env
    run(cfg, cands)
    conn = db.connect(cfg["general"]["db_path"])
    bad = good_resume()
    bad["finance"]["score"] = 9
    p = write_done(tmp, answers(tmp, bad, good_content()))
    rep = assess.ingest(conn, cfg)
    assert [t for _, t, _ in rep.rejected] == ["resume"] and "1-5" in rep.rejected[0][2]
    assert len(rep.accepted) == 2                                  # the good content answers still land
    assert p.exists() and p.with_name(p.stem + ".error.txt").exists()
    assert "resume" in p.with_name(p.stem + ".error.txt").read_text(encoding="utf-8")
    assert db.get_resume_eval(conn, "asha@example.com")[1].get("pending")
    assert any(i["key"] == "asha@example.com" for i in rep.still_pending)
    # fix and re-ingest
    p.write_text(json.dumps(answers(tmp, good_resume(), None)), encoding="utf-8")
    rep2 = assess.ingest(conn, cfg)
    assert len(rep2.accepted) == 1 and not rep2.rejected
    assert not p.exists() and not p.with_name(p.stem + ".error.txt").exists()


def test_wrong_label_count_rejected(env):
    cfg, tmp, cands = env
    run(cfg, cands)
    conn = db.connect(cfg["general"]["db_path"])
    write_done(tmp, answers(tmp, None, good_content(n=3)))
    rep = assess.ingest(conn, cfg)
    assert len(rep.rejected) == 2 and "expected 10 labels" in rep.rejected[0][2]


def test_stale_hash_rejected(env):
    cfg, tmp, cands = env
    run(cfg, cands)
    conn = db.connect(cfg["general"]["db_path"])
    doc = answers(tmp, good_resume(), None)
    (tmp / "a.txt").write_text(RESUME_TXT + " Changed afterwards.", encoding="utf-8")
    run(cfg, cands)                                                # new inputs -> new hash
    write_done(tmp, doc)
    rep = assess.ingest(conn, cfg)
    assert not rep.accepted and "stale" in rep.rejected[0][2]
    assert db.get_resume_eval(conn, "asha@example.com")[1].get("pending")


def test_pending_command_lists_files(env, capsys):
    cfg, tmp, cands = env
    run(cfg, cands)
    out = assess.pending_report(cfg)
    assert "asha@example.com" in out and str(pending_file(tmp)) in out and "resume" in out
    assert "Nothing awaiting" in assess.pending_report({**cfg, "ai": {"assess_dir": str(tmp / "none")}})


def test_no_ai_still_works(env):
    cfg, tmp, cands = env
    s = run(cfg, cands, use_ai=False)
    assert s.pending_tasks == 0 and not (tmp / "assess" / "pending").exists()
    sc = db.load_score(db.connect(cfg["general"]["db_path"]), "asha@example.com")
    assert "ai_pending" not in [f["code"] for f in sc["flags"]]
    assert "resume_missing" in [f["code"] for f in sc["flags"]]
