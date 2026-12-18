"""The FastAPI web app, against a temporary sample database and temporary rubric/config/secrets files."""
import re
import shutil
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from hiring import db, scoring
from hiring.config import ROOT
from hiring.pipeline import RunStats
from hiring.web import create_app
from hiring.web import forms
from hiring.web.app import run_message
from tests import sample_data

BANNED = re.compile(r"\b(band|bands|provisional|ingest|fetch|fetched|snapshot|scrape|scraped)\b", re.I)


@pytest.fixture
def files(tmp_path):
    sample_data.build(tmp_path / "s.db")
    shutil.copy(ROOT / "rubric.toml", tmp_path / "rubric.toml")
    (tmp_path / "config.toml").write_text('[collectors]\nlinkedin = "apify"\ninstagram = "instaloader"\n'
                                          'x = "twscrape"\nyoutube = "youtube_api"\n', encoding="utf-8")
    (tmp_path / "secrets.toml").write_text("", encoding="utf-8")
    return tmp_path


def client(tmp, db_name="s.db", runner=None):
    return TestClient(create_app(db_path=str(tmp / db_name), data_dir=str(tmp / "data"),
                                 rubric_path=str(tmp / "rubric.toml"), config_file=tmp / "config.toml",
                                 secrets_file=tmp / "secrets.toml", runner=runner))


def visible_text(html: str) -> str:
    html = re.sub(r"<details.*?</details>", "", html, flags=re.S)           # Details may be technical
    html = re.sub(r"<(script|style)[^>]*>.*?</\1>", "", html, flags=re.S)
    html = re.sub(r"<[^>]+>", " ", html)
    return html


def test_home_board(files):
    r = client(files).get("/")
    assert r.status_code == 200
    t = r.text
    assert "Social Presence Officer" in t and "11 applicants" in t and ">2</span> shortlisted" in t
    for tab in ("All", "To review", "Shortlisted", "Maybe", "Rejected"):
        assert f">{tab} <span" in t
    assert t.index("Priya Nair") < t.index("Meera Pillai") < t.index("Dev Kapoor")    # best first, ineligible last
    assert "card card-muted" in t and "Best all-rounder" in t and "Lacks finance background" in t
    assert not BANNED.search(visible_text(t)), BANNED.search(visible_text(t))


def test_empty_state(files):
    t = client(files, "empty.db").get("/").text
    assert "No candidates yet" in t and 'href="/add"' in t and "Add candidates" in t


def test_decision_api_persists_and_counts(files):
    c = client(files)
    r = c.post("/api/decision", json={"key": "meera.pillai@example.com", "status": "shortlisted"})
    assert r.json()["ok"] and r.json()["counts"]["shortlisted"] == 3
    conn = db.connect(files / "s.db")
    assert db.get_decision(conn, "meera.pillai@example.com")["status"] == "shortlisted"
    assert c.post("/api/decision", json={"key": "meera.pillai@example.com", "status": None}).json()["counts"][
        "review"] == 7
    assert c.post("/api/decision", json={"key": "nobody", "status": "maybe"}).status_code == 404
    assert c.post("/api/decision", json={"key": "meera.pillai@example.com", "status": "hired"}).status_code == 400
    assert c.post("/api/note", json={"key": "meera.pillai@example.com", "note": "call"}).json()["ok"]
    assert db.get_decision(conn, "meera.pillai@example.com")["note"] == "call"


def test_panel(files):
    c = client(files)
    t = c.get("/panel", params={"key": "priya.nair@example.com"}).text
    for must in ("Priya Nair", "Why this score", "Strengths", "Concerns", "Resume", "LinkedIn", "Instagram",
                 "Notice period", "Bonus", "Expected CTC", "Open resume", "Written by Claude", "Details",
                 "Followers", "Posts a week", "Every criterion", "Strong portfolio"):
        assert must in t, must
    assert not BANNED.search(visible_text(t)), BANNED.search(visible_text(t))
    assert "Summary generated from the scores" in c.get("/panel", params={"key": "rohan.mehta@example.com"}).text
    assert c.get("/panel", params={"key": "nobody"}).status_code == 404
    assert c.get("/resume", params={"key": "priya.nair@example.com"}).text.startswith("Content lead")


def test_export_csv(files):
    r = client(files).get("/export.csv")
    assert r.status_code == 200 and "attachment" in r.headers["content-disposition"]
    lines = r.content.decode("utf-8-sig").splitlines()
    assert lines[0].startswith("rank,name,email,phone,decision") and len(lines) == 3


def test_scoring_page_and_save_rescores(files):
    c = client(files)
    t = c.get("/scoring").text
    assert "How we score" in t and "LinkedIn is required" in t and "Lacks finance background" in t
    assert "Edit scoring" in t
    form = {f["name"]: ("on" if f["value"] else "") if f["kind"] == "bool" else str(f["value"])
            for sec in forms.fields(scoring.load_rubric(files / "rubric.toml")) for f in sec["fields"]}
    form["practical.notice_points"] = "10, 7, 5, 2"
    before = db.load_score(db.connect(files / "s.db"), "priya.nair@example.com")["total"]
    r = c.post("/scoring", data=form, follow_redirects=False)
    assert r.status_code == 303 and "saved=11" in r.headers["location"]
    new = scoring.load_rubric(files / "rubric.toml")
    assert new["practical"]["notice_points"] == [10, 7, 5, 2] and new["flags"]["lacks_finance"]["relevance_alone_triggers"]
    assert db.load_score(db.connect(files / "s.db"), "priya.nair@example.com")["total"] == before - 1
    r = c.post("/scoring", data={**form, "weights.resume": "lots"}, follow_redirects=False)
    assert "error=" in r.headers["location"]
    assert scoring.load_rubric(files / "rubric.toml")["weights"]["resume"] == 45     # unchanged on error


def test_rubric_form_round_trip():
    r = scoring.load_rubric()
    form = {f["name"]: ("on" if f["value"] else "") if f["kind"] == "bool" else str(f["value"])
            for sec in forms.fields(r) for f in sec["fields"]}
    assert forms.from_form(r, form) == r


def test_settings_per_platform(files):
    c = client(files)
    t = c.get("/settings").text
    assert 'name="linkedin" value="apify" checked' in t and 'name="instagram" value="free" checked' in t
    assert "Official API" in t and 'name="youtube"' not in t and 'name="token"' in t
    r = c.post("/settings", data={"linkedin": "free", "instagram": "apify", "x": "free"}, follow_redirects=False)
    assert "error=" in r.headers["location"]                               # Apify needs a token first
    r = c.post("/settings", data={"linkedin": "free", "instagram": "apify", "x": "free", "token": "apify_api_t"},
               follow_redirects=False)
    assert "msg=" in r.headers["location"]
    cfg = (files / "config.toml").read_text(encoding="utf-8")
    assert 'linkedin = "linkedin_api"' in cfg and 'instagram = "apify"' in cfg and 'youtube = "youtube_api"' in cfg
    assert "apify_api_t" in (files / "secrets.toml").read_text(encoding="utf-8")


def test_add_candidates_preview_and_background_run(files):
    seen = {}

    def fake_runner(cands, config, refresh, use_ai, progress):
        conn = db.connect(config["general"]["db_path"])
        for x in cands:
            progress(x.name)
            progress(f"  scraping linkedin: {x.name} via apify")
            d = {**x.to_dict(), "key": x.key}
            db.upsert_candidate(conn, d)
        seen.update(refresh=refresh, use_ai=use_ai)
        return RunStats(candidates=len(cands))

    c = client(files, runner=fake_runner)
    assert "Choose a CSV or Excel file" in c.get("/add").text
    sheet = Path(__file__).parent / "fixtures" / "stage1_sheet.csv"
    p = c.post("/api/preview", files={"file": ("stage1.csv", sheet.read_bytes(), "text/csv")}).json()
    assert p["ok"] and p["count"] == 3 and p["new"] == 3 and [x["name"] for x in p["people"]][:2] == ["Asha R",
                                                                                                       "Ben Cole"]
    assert c.post("/api/preview", files={"file": ("x.pdf", b"%PDF", "application/pdf")}).status_code == 400
    j = c.post("/api/run", data={"file": p["file"], "use_ai": "false", "refresh": "true"}).json()["job"]
    for _ in range(100):
        j = c.get(f"/api/jobs/{j['id']}").json()
        if j["state"] != "running":
            break
        time.sleep(0.05)
    assert j["state"] == "finished" and j["done"] == 3
    assert j["message"].startswith("3 candidates added.")
    assert seen == {"refresh": True, "use_ai": False}
    assert any("Reading LinkedIn profile" in x for x in j["lines"])


def test_run_message_is_plain():
    assert run_message(5, 0, 3) == "5 candidates added. 3 are waiting for Claude's assessment."
    assert run_message(1, 2, 1, 1) == ("1 candidate added. 2 candidates were already here and updated. "
                                       "1 is waiting for Claude's assessment. 1 profile could not be read.")
