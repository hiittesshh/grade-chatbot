"""Profile description, managed accounts, non-social links, resume not shared yet. Made-up data, temp DBs only."""
import json
import sqlite3

import pandas as pd
import pytest

from hiring import assess, content, db, pipeline, resume as R, scoring, sheet as S, verdict as V
from hiring.models import site_label
from tests import sample_data
from tests.test_assess import (answers, env, good_content, good_resume, pending_file, run,  # noqa: F401
                               write_done)
from tests.test_scoring import PERFECT_J, cand, perfect_fetches, resume as good_resume_eval

DESC = "Add Description of your social profile"
SOCIAL = "Social profile link (personal account or one you manage professionally)"


def frame(**cols):
    return pd.DataFrame([{"Name": "Test, Person", "Email": "t@example.com", **cols}])


# ------------------------------------------------------------------ 1. profile description
def test_description_column_is_mapped_and_not_taken_for_the_social_link():
    df = frame(**{SOCIAL: "https://www.instagram.com/someone/", DESC: "I run a page about money for my college."})
    cands, cm = S.parse_dataframe(df)
    assert cm["fields"]["social_description"] == DESC and cm["fields"]["social"] == SOCIAL
    assert cands[0].social_description == "I run a page about money for my college."
    assert cands[0].profiles["instagram"]["handle"] == "someone"
    # description column listed before the link column must not hijack "social"
    df2 = df[["Name", "Email", DESC, SOCIAL]]
    assert S.map_columns(list(df2.columns))["fields"]["social"] == SOCIAL
    assert S.map_columns(["Name", "Profile description"])["fields"]["social_description"] == "Profile description"


def test_description_is_stored_and_old_databases_are_migrated(tmp_path):
    old = tmp_path / "old.db"
    c = sqlite3.connect(old)
    c.executescript("""CREATE TABLE candidates (key TEXT PRIMARY KEY, email TEXT, phone TEXT, name TEXT, location TEXT,
        notice_raw TEXT, notice_days INTEGER, work_mode TEXT, current_ctc REAL, expected_ctc REAL, resume_src TEXT,
        resume_text TEXT, profiles_json TEXT, created_at TEXT, updated_at TEXT);
        INSERT INTO candidates (key, name, profiles_json) VALUES ('a@x.com', 'Old Row', '{}');""")
    c.commit()
    c.close()
    conn = db.connect(old)                                  # adds the columns, keeps the row
    cols = {r[1] for r in conn.execute("PRAGMA table_info(candidates)")}
    assert {"social_description", "other_link"} <= cols
    row = db.candidate_row(conn, "a@x.com")
    assert row["name"] == "Old Row" and not row["social_description"]
    db.connect(old)                                         # idempotent
    cands, _ = S.parse_dataframe(frame(**{DESC: "About me"}))
    db.upsert_candidate(conn, {**cands[0].to_dict(), "key": "t@example.com"})
    assert db.candidate_row(conn, "t@example.com")["social_description"] == "About me"
    # a later import without a description keeps the one already stored
    db.upsert_candidate(conn, {**cands[0].to_dict(), "key": "t@example.com", "social_description": ""})
    assert db.candidate_row(conn, "t@example.com")["social_description"] == "About me"


def test_panel_shows_the_description(tmp_path):
    from hiring import board
    sample_data.build(tmp_path / "s.db")
    conn = db.connect(tmp_path / "s.db")
    from hiring.config import load_config
    p = board.panel(conn, "priya.nair@example.com", load_config(), scoring.load_rubric())
    assert "explain investing basics" in p["social_description"]


# ------------------------------------------------------------------ 2. managed accounts
def test_content_task_carries_description_name_and_the_account_schema(env):
    cfg, tmp, cands = env
    cands[0].social_description = "I run the page for Little Heights Media."
    run(cfg, cands[:1])
    pf = json.loads(pending_file(tmp).read_text(encoding="utf-8"))
    t = next(x for x in pf["tasks"] if x["task"] == "content:instagram")
    assert t["inputs"]["social_description"] == "I run the page for Little Heights Media."
    assert t["inputs"]["candidate_name"] == cands[0].name and t["inputs"]["account_handle"] == "asha.fin"
    assert set(t["answer_schema"]) >= {"account", "account_note"}
    assert "personal" in t["instructions"] and "managed" in t["instructions"]
    # a changed description writes a new task (new hash)
    h1 = t["input_hash"]
    cands[0].social_description = "Something else"
    run(cfg, cands[:1])
    t2 = next(x for x in json.loads(pending_file(tmp).read_text(encoding="utf-8"))["tasks"]
              if x["task"] == "content:instagram")
    assert t2["input_hash"] != h1


def managed(n=10):
    return {**good_content(n), "account": "managed", "account_note": "Runs this page for Little Heights Media"}


def test_ingest_requires_account_and_stores_managed(env):
    cfg, tmp, cands = env
    run(cfg, cands)
    conn = db.connect(cfg["general"]["db_path"])
    no_account = {k: v for k, v in good_content().items() if not k.startswith("account")}
    write_done(tmp, answers(tmp, good_resume(), no_account))
    rep = assess.ingest(conn, cfg)
    assert [t for _, t, _ in rep.rejected] == ["content:linkedin", "content:instagram"]
    assert "account" in rep.rejected[0][2]
    for bad in ({"account": "company", "account_note": "x"}, {"account": "managed", "account_note": ""},
                {"account": "managed", "account_note": 5}):
        write_done(tmp, answers(tmp, None, {**good_content(), **bad}))
        assert assess.ingest(conn, cfg).rejected
    write_done(tmp, answers(tmp, None, managed()))
    rep = assess.ingest(conn, cfg)
    assert not rep.rejected
    j = db.get_judgements(conn, "asha@example.com")["instagram"][1]
    assert j["account"] == "managed" and j["account_note"] == "Runs this page for Little Heights Media"


def test_parse_judgement_keeps_older_answers_loading():
    old = {k: v for k, v in good_content(3).items() if not k.startswith("account")}
    out = content.parse_judgement(old, 3)
    assert "account" not in out
    with pytest.raises(ValueError):
        content.parse_judgement(old, 3, require_account=True)
    assert content.parse_judgement(managed(3), 3, require_account=True)["account"] == "managed"


def test_managed_accounts_count_fully_in_the_score():
    base = {p: dict(j) for p, j in PERFECT_J.items()}
    a = scoring.score_candidate(scoring.load_rubric(), cand(), good_resume_eval(), perfect_fetches(),
                                {**base, "instagram": {**base["instagram"], **{"account": "personal",
                                                                              "account_note": "Own"}}})
    b = scoring.score_candidate(scoring.load_rubric(), cand(), good_resume_eval(), perfect_fetches(),
                                {**base, "instagram": {**base["instagram"], **{"account": "managed",
                                                                              "account_note": "Runs it"}}})
    old = scoring.score_candidate(scoring.load_rubric(), cand(), good_resume_eval(), perfect_fetches(), base)
    assert a.total == b.total == old.total and a.social_points == b.social_points
    assert [r.points for r in a.rows] == [r.points for r in b.rows]


def test_card_and_panel_show_the_managed_account(tmp_path):
    from hiring import board
    from hiring.config import load_config
    sample_data.build(tmp_path / "s.db")
    conn = db.connect(tmp_path / "s.db")
    cfg = load_config()
    card = board.card(conn, "meera.pillai@example.com", {}, 90)
    assert card["managed"] == [{"platform": "instagram", "name": "Instagram", "handle": "meera_pillai",
                                "url": "https://www.instagram.com/meera_pillai",
                                "note": "Runs this page for Little Heights Media"}]
    assert board.card(conn, "priya.nair@example.com", {}, 90)["managed"] == []
    p = board.panel(conn, "meera.pillai@example.com", cfg, scoring.load_rubric())
    assert p["managed"][0]["note"] == "Runs this page for Little Heights Media"
    # scored exactly as a personal account would be
    sc = db.load_score(conn, "meera.pillai@example.com")
    assert sc["social_points"] > 0 and not any("manag" in f["text"].lower() for f in sc["flags"])


# ------------------------------------------------------------------ 3. non-social links
@pytest.mark.parametrize("url,label", [("https://www.canva.com/design/DAHKwp/view?utm=1", "Canva"),
                                       ("https://drive.google.com/file/d/1EJ/view", "Google Drive"),
                                       ("https://docs.google.com/document/d/1", "Google Drive"),
                                       ("https://www.mysite.in/portfolio", "website")])
def test_site_label(url, label):
    assert site_label(url) == label


def test_other_link_is_stored_for_non_social_urls():
    for text, expect in (("https://www.canva.com/design/DAHK/view?utm_content=1", "https://www.canva.com/design/DAHK/view?utm_content=1"),
                         ("drive.google.com/file/d/1EJ/view", "https://drive.google.com/file/d/1EJ/view"),
                         ("www.jane.dev", "https://www.jane.dev"), ("jane.com", "https://jane.com")):
        c = S.parse_dataframe(frame(**{SOCIAL: text}))[0][0]
        assert c.other_link == expect and "instagram" not in c.profiles
    for text in ("https://www.instagram.com/x/", "youtube.com/@x", "https://x.com/foo", "", "just words",
                 "jane@example.com"):
        assert S.parse_dataframe(frame(**{SOCIAL: text}))[0][0].other_link == ""
    # a real profile next to a stray link: the profile wins, no "shared a link" flag
    c = S.parse_dataframe(frame(**{SOCIAL: "https://instagram.com/x/ https://canva.com/a/b"}))[0][0]
    assert c.other_link == "" and "instagram" in c.profiles


def test_other_link_flag_and_instagram_still_scores_zero():
    for url, text in (("https://www.canva.com/design/D/view", "Shared a Canva link, not a social profile"),
                      ("https://drive.google.com/file/d/1/view", "Shared a Google Drive link, not a social profile"),
                      ("https://jane.dev/work", "Shared a website link, not a social profile")):
        c = {**cand(), "other_link": url}
        c["profiles"] = {"linkedin": c["profiles"]["linkedin"]}
        r = scoring.score_candidate(scoring.load_rubric(), c, good_resume_eval(), {"linkedin": perfect_fetches()["linkedin"]},
                                    PERFECT_J)
        assert text in r.flag_texts
        assert any(t.startswith("Instagram missing: scores 0/") for t in r.flag_texts)
        assert sum(x.points for x in r.rows if x.section == "instagram") == 0
    plain = scoring.score_candidate(scoring.load_rubric(), cand(), good_resume_eval(), perfect_fetches(), PERFECT_J)
    assert not any("not a social profile" in t for t in plain.flag_texts)


def test_panel_links_to_the_shared_link(tmp_path):
    from hiring import board
    from hiring.config import load_config
    sample_data.build(tmp_path / "s.db")
    conn = db.connect(tmp_path / "s.db")
    p = board.panel(conn, "nisha.verma@example.com", load_config(), scoring.load_rubric())
    assert p["other_link"] == {"label": "Canva link", "site": "Canva", "url": "https://www.canva.com/design/DAFsample/view"}
    assert {"name": "Canva link", "url": "https://www.canva.com/design/DAFsample/view"} in p["profiles"]
    card = board.card(conn, "nisha.verma@example.com", {}, 90)
    assert "Shared a Canva link, not a social profile" in card["warnings"]


# ------------------------------------------------------------------ 4. resume not shared yet
def test_no_resume_is_a_plain_status_not_a_failure():
    r = scoring.score_candidate(scoring.load_rubric(), cand(), {"ok": False, "error": "no resume provided"},
                                perfect_fetches(), PERFECT_J)
    assert r.resume_points == 0
    codes = [f.code for f in r.flags]
    assert "resume_not_shared" in codes and "resume_missing" not in codes
    assert not any("not scored" in t.lower() or "missing" in t.lower() for t in r.flag_texts if "esume" in t)
    assert all(x.value == "Resume not shared yet" for x in r.rows if x.section == "resume")
    assert "Resume not shared yet" in r.flag_texts


def test_no_resume_creates_no_task_and_shows_status(env, tmp_path):
    cfg, tmp, cands = env
    cands[0].resume = ""
    cands = cands[:1]
    cfg["general"]["resumes_dir"] = str(tmp / "no_resumes")
    s = run(cfg, cands)
    tasks = [t["task"] for t in json.loads(pending_file(tmp).read_text(encoding="utf-8"))["tasks"]]
    assert "resume" not in tasks and not s.errors
    conn = db.connect(cfg["general"]["db_path"])
    sc = db.load_score(conn, cands[0].key)
    codes = [f["code"] for f in sc["flags"]]
    assert "resume_not_shared" in codes and "resume_pending" not in codes and "resume_missing" not in codes
    from hiring import board
    card = board.card(conn, cands[0].key, {}, 90)
    assert card["bars"][0]["status"] == "Resume not shared yet" and not card["resume_shared"]
    p = board.panel(conn, cands[0].key, cfg, scoring.load_rubric())
    assert not p["resume_shared"] and p["resume_problem"] == ""


def test_verdict_says_resume_still_to_come(tmp_path):
    sample_data.build(tmp_path / "s.db")
    conn = db.connect(tmp_path / "s.db")
    key = "nisha.verma@example.com"
    v = V.for_candidate(conn, key)
    assert "Resume still to come" in v["verdict"]
    text = " ".join([v["verdict"], *v["strengths"], *v["concerns"]]).lower()
    assert "no resume" not in text and "resume could not" not in text and "weak fit" not in text
    assert "resume_status" in v["summary"] and "not shared yet" in v["summary"]["resume_status"]
    assert "Resume not shared yet" not in V.warnings(db.load_score(conn, key), db.candidate_row(conn, key),
                                                     db.load_fetches(conn, key))
    assert "still to come" in V.SYSTEM
    # a candidate with a resume has neither
    other = V.for_candidate(conn, "priya.nair@example.com")
    assert "still to come" not in other["verdict"] and "resume_status" not in other["summary"]
    assert not any("resume" in c.lower() and "shared" in c.lower() for c in v["concerns"])


def test_resume_folder_is_matched_by_email(env, tmp_path):
    cfg, tmp, cands = env
    folder = tmp / "resumes"
    folder.mkdir()
    (folder / "ASHA@example.com.docx").write_bytes(b"not a real docx")      # unreadable, but it was found
    cands[0].resume = ""
    cfg["general"]["resumes_dir"] = str(folder)
    assert R.find_in_folder("asha@example.com", folder).name == "ASHA@example.com.docx"
    assert R.find_in_folder("nobody@example.com", folder) is None and R.find_in_folder("", folder) is None
    (folder / "asha@example.com.txt").write_text("x", encoding="utf-8")          # only pdf / docx count
    (folder / "ASHA@example.com.docx").unlink()
    assert R.find_in_folder("asha@example.com", folder) is None
    # a readable text resume named by email is picked up and a resume task is written
    pdf_like = folder / "asha@example.com.pdf"
    pdf_like.write_text("x", encoding="utf-8")
    monkey_text = {"called": 0}

    def fake_extract(src):
        monkey_text["called"] += 1
        assert str(src) == str(pdf_like)
        return "Finance marketer who delivered ROAS 4x."
    old = R.extract_text
    R.extract_text = fake_extract
    try:
        run(cfg, cands[:1])
    finally:
        R.extract_text = old
    assert monkey_text["called"] == 1
    tasks = [t["task"] for t in json.loads(pending_file(tmp).read_text(encoding="utf-8"))["tasks"]]
    assert "resume" in tasks
    conn = db.connect(cfg["general"]["db_path"])
    assert db.candidate_row(conn, "asha@example.com")["resume"] == str(pdf_like)


def test_resume_column_still_scores_when_it_arrives(env):
    cfg, tmp, cands = env
    cands[0].resume = ""
    cfg["general"]["resumes_dir"] = str(tmp / "none")
    run(cfg, cands[:1])
    conn = db.connect(cfg["general"]["db_path"])
    assert db.get_resume_eval(conn, "asha@example.com")[1]["error"] == "no resume provided"
    cands[0].resume = str(tmp / "a.txt")                       # the sheet now has a resume
    run(cfg, cands[:1])
    assert "resume" in [t["task"] for t in json.loads(pending_file(tmp).read_text(encoding="utf-8"))["tasks"]]
