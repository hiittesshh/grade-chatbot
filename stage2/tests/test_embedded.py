"""Stage 2 served behind the Next.js app: URL prefix, embedded header, /api/summary and HIRING_HOME."""
import html
import re
import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from hiring import board, db, mailer, scoring, settings as S
from hiring.config import ROOT, load_config, load_secrets
from hiring.web import create_app
from tests import sample_data

APP_JS = ROOT / "hiring" / "web" / "static" / "app.js"
ADMIN_LINKS = {"/admin/pipeline", "/admin", "/admin/stage4", "/admin/logout"}


@pytest.fixture
def files(tmp_path):
    sample_data.build(tmp_path / "s.db")
    shutil.copy(ROOT / "rubric.toml", tmp_path / "rubric.toml")
    (tmp_path / "config.toml").write_text('[collectors]\nlinkedin = "apify"\ninstagram = "instaloader"\n'
                                          'x = "twscrape"\nyoutube = "youtube_api"\n', encoding="utf-8")
    (tmp_path / "secrets.toml").write_text("", encoding="utf-8")
    return tmp_path


def make(tmp, prefix=None, monkeypatch=None):
    if monkeypatch is not None:
        if prefix is None:
            monkeypatch.delenv("HIRING_BASE_PATH", raising=False)
        else:
            monkeypatch.setenv("HIRING_BASE_PATH", prefix)
    return TestClient(create_app(db_path=str(tmp / "s.db"), data_dir=str(tmp / "data"),
                                 rubric_path=str(tmp / "rubric.toml"), config_file=tmp / "config.toml",
                                 secrets_file=tmp / "secrets.toml"))


def urls(html: str) -> list:
    return re.findall(r'\b(?:href|src|action)="(/[^"]*)"', html)


PAGES = ["/", "/shortlisted", "/table", "/add", "/scoring", "/settings", "/panel?key=priya.nair@example.com"]


# ---------------------------------------------------------------- prefix
def test_every_url_carries_the_prefix(files, monkeypatch):
    cl = make(files, "/s2", monkeypatch)
    for path in PAGES:
        r = cl.get(path)
        assert r.status_code == 200, path
        for u in urls(r.text):
            assert u.startswith("/s2/") or u in ADMIN_LINKS, (path, u)
        if path != PAGES[-1]:
            assert 'window.S2_BASE = "/s2"' in r.text, path
    assert "/s2/static/app.js" in cl.get("/").text


def test_app_js_prefixes_every_request():
    js = APP_JS.read_text(encoding="utf-8")
    assert "window.S2_BASE" in js
    assert not re.findall(r'fetch\(\s*["\'`]/', js)                      # no unprefixed literal fetch
    assert not re.findall(r'(?:href|location(?:\.href)?)\s*[:=]\s*["\'`]/', js)
    assert "BASE + url" in js                                           # post() prefixes its callers' paths


def test_redirects_carry_the_prefix(files, monkeypatch):
    cl = make(files, "/s2", monkeypatch)
    r = cl.post("/settings", data={"linkedin": "free"}, follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"].startswith("/s2/settings?msg=")
    r = cl.post("/scoring", data={"weights.resume": "not a number"}, follow_redirects=False)
    assert r.headers["location"].startswith("/s2/scoring?")
    r = cl.post("/settings/email", data={"subject": "", "body": ""}, follow_redirects=False)
    assert r.headers["location"].startswith("/s2/settings?")


def test_email_logo_url_is_prefixed(files, monkeypatch):
    cl = make(files, "/s2", monkeypatch)
    assert 'src="/s2/email/logo.png"' in html.unescape(cl.get("/settings").text)
    cl = make(files, None, monkeypatch)
    assert 'src="/email/logo.png"' in html.unescape(cl.get("/settings").text)


def test_standalone_is_unchanged(files, monkeypatch):
    cl = make(files, None, monkeypatch)
    for path in PAGES[:-1]:
        t = cl.get(path).text
        assert 'window.S2_BASE = ""' in t
        assert "/admin" not in t and "Sign out" not in t and "subnav" not in t.replace(".subnav", "")
        for u in urls(t):
            assert not u.startswith("/s2")
    t = cl.get("/").text
    assert re.findall(r'<nav class="nav" aria-label="Main">(.*?)</nav>', t, re.S)[0].count("<a ") == 6
    assert 'href="/shortlisted"' in t and 'href="/table"' in t


# ---------------------------------------------------------------- embedded header
def test_embedded_header(files, monkeypatch):
    cl = make(files, "/s2", monkeypatch)
    t = cl.get("/").text
    main = re.findall(r'<nav class="nav" aria-label="Main">(.*?)</nav>', t, re.S)[0]
    hrefs = re.findall(r'href="([^"]+)"', main)
    assert hrefs == ["/admin/pipeline", "/admin", "/s2/", "/s2/shortlisted", "/admin/stage4", "/s2/settings"]
    assert re.search(r'href="/s2/" aria-current="page">Stage 2', t)
    assert 'class="mark" href="/admin/pipeline"' in t and "Grade Capital" in t
    assert '<form method="post" action="/admin/logout">' in t and "Sign out" in t
    sub = re.findall(r'<nav class="subnav" aria-label="Stage 2">(.*?)</nav>', t, re.S)[0]
    assert re.findall(r'href="([^"]+)"', sub) == ["/s2/", "/s2/table", "/s2/add", "/s2/scoring"]
    assert "subnav" not in cl.get("/settings").text.replace(".subnav", "")      # not on Settings
    assert re.search(r'href="/s2/settings" aria-current="page"', cl.get("/settings").text)
    assert re.search(r'href="/s2/shortlisted" aria-current="page"', cl.get("/shortlisted").text)


def test_reviewer_header_only_trusted_from_localhost(files, monkeypatch):
    app = create_app(db_path=str(files / "s.db"), data_dir=str(files / "data"), rubric_path=str(files / "rubric.toml"),
                     config_file=files / "config.toml", secrets_file=files / "secrets.toml")
    monkeypatch.setenv("HIRING_BASE_PATH", "/s2")
    app = create_app(db_path=str(files / "s.db"), data_dir=str(files / "data"), rubric_path=str(files / "rubric.toml"),
                     config_file=files / "config.toml", secrets_file=files / "secrets.toml")
    hdr = {"X-HR-Reviewer": "Harshita"}
    local = TestClient(app, client=("127.0.0.1", 5000))
    assert "Signed in as Harshita" in local.get("/", headers=hdr).text
    assert "Signed in as Harshita" in TestClient(app, client=("::1", 5000)).get("/", headers=hdr).text
    assert "Signed in as" not in local.get("/").text
    remote = TestClient(app, client=("10.1.2.3", 5000))
    assert "Signed in as" not in remote.get("/", headers=hdr).text
    assert "Harshita" not in remote.get("/", headers=hdr).text


# ---------------------------------------------------------------- /api/summary
def test_summary_matches_the_board(files, monkeypatch):
    cl = make(files, "/s2", monkeypatch)
    d = cl.get("/api/summary", params={"email": "  Priya.Nair@EXAMPLE.com "}).json()
    assert d["found"] and d["key"] == "priya.nair@example.com" and d["email"] == "priya.nair@example.com"
    c = db.connect(files / "s.db")
    cfg = load_config(files / "config.toml")
    card = board.card(c, d["key"], db.all_decisions(c), cfg["general"]["window_days"])
    assert d["total"] == card["total"] and d["max"] == 100 and d["name"] == card["name"]
    assert d["parts"] == [{"label": b["label"], "score": b["points"], "max": b["max"]} for b in card["bars"]]
    assert [p["label"] for p in d["parts"]][:3] == ["Resume", "LinkedIn", "Instagram"]
    assert d["summary"] == card["verdict"] and d["flags"] == card["warnings"]
    assert d["decision"] == card["status"]
    assert d["link"] == "/s2/?c=priya.nair%40example.com"
    # the numbers on the page the link opens are the same
    assert f"{card['total']:.0f}" in cl.get("/").text


def test_summary_unknown_and_empty(files, monkeypatch):
    cl = make(files, "/s2", monkeypatch)
    for q in ("nobody@example.com", ""):
        r = cl.get("/api/summary", params={"email": q})
        assert r.status_code == 200
        d = r.json()
        assert d["found"] is False and d["key"] is None and d["total"] is None and d["link"] is None
        assert d["parts"] == [] and d["flags"] == [] and d["max"] == 100


def test_summary_email_status_and_standalone_link(files, monkeypatch):
    c = db.connect(files / "s.db")
    c.execute("INSERT INTO emails (candidate_key, to_addr, subject, status, error, sent_at) VALUES (?,?,?,?,?,?)",
              ("priya.nair@example.com", "priya.nair@example.com", "s", "sent", None, "2026-12-01T10:00:00+00:00"))
    c.commit()
    d = make(files, None, monkeypatch).get("/api/summary", params={"email": "priya.nair@example.com"}).json()
    assert d["emailed_at"] == "2026-12-01T10:00:00+00:00" and d["link"].startswith("/?c=")


# ---------------------------------------------------------------- HIRING_HOME and secrets
def test_home_writes_and_toml_fallback(tmp_path, monkeypatch):
    home = tmp_path / "vol"
    home.mkdir()
    monkeypatch.setenv("HIRING_HOME", str(home))
    for v in ("HIRING_DB", "HIRING_DATA_DIR"):
        monkeypatch.delenv(v, raising=False)
    # nothing in HIRING_HOME yet: reads fall back to the repo's shipped files
    assert scoring.load_rubric() == scoring.load_rubric(ROOT / "rubric.toml")
    assert mailer.load_template()["subject"] == mailer.load_template(ROOT / "email_template.toml")["subject"]
    assert load_config()["collectors"] == load_config(ROOT / "config.toml")["collectors"]
    assert not (home / "rubric.toml").exists()
    # relative paths resolve inside HIRING_HOME
    assert db.resolve("data/hiring.db") == home / "data" / "hiring.db"
    assert db.resolve("resumes") == home / "resumes"
    # writes land in HIRING_HOME, never in the repo
    before = (ROOT / "config.toml").read_bytes(), (ROOT / "rubric.toml").read_bytes()
    S.set_collector("linkedin", "free")
    assert (home / "config.toml").exists() and 'linkedin' in (home / "config.toml").read_text(encoding="utf-8")
    r = scoring.load_rubric()
    scoring.save_rubric(r)
    assert (home / "rubric.toml").exists()
    mailer.save_template(mailer.load_template())
    assert (home / "email_template.toml").exists()
    S.set_email_password("abcd efgh ijkl mnop")
    assert (home / "secrets.toml").exists() and S.saved_email_password() == "abcdefghijklmnop"
    assert before == ((ROOT / "config.toml").read_bytes(), (ROOT / "rubric.toml").read_bytes())
    # and now reads come from HIRING_HOME's copy
    assert load_config()["general"]["db_path"]


def test_settings_page_save_lands_in_home(tmp_path, monkeypatch):
    home = tmp_path / "vol"
    home.mkdir()
    monkeypatch.setenv("HIRING_HOME", str(home))
    monkeypatch.setenv("HIRING_BASE_PATH", "/s2")
    sample_data.build(home / "data" / "hiring.db")
    cl = TestClient(create_app())
    assert cl.get("/settings").status_code == 200 and cl.get("/scoring").status_code == 200
    r = cl.post("/settings", data={"linkedin": "free", "instagram": "free", "x": "free"}, follow_redirects=False)
    assert r.headers["location"].startswith("/s2/settings?msg=")
    assert (home / "config.toml").exists()
    cl.post("/settings/email", data={"subject": "Hello", "body": "Hi {first_name}", "sender_name": "A",
                                     "sender_address": "a@example.com", "app_password": "abcdefghijklmnop"})
    assert (home / "email_template.toml").exists() and "abcdefghijklmnop" in (home / "secrets.toml").read_text()


def test_env_secrets_win(tmp_path, monkeypatch):
    sec = tmp_path / "secrets.toml"
    sec.write_text('[anthropic]\napi_key = "file-a"\n[apify]\ntoken = "file-t"\n[youtube]\napi_key = "file-y"\n'
                   '[email]\napp_password = "filepw"\n', encoding="utf-8")
    assert load_secrets(sec)["apify"]["token"] == "file-t"
    assert S.saved_email_password(sec) == "filepw"
    for var, val in (("ANTHROPIC_API_KEY", "env-a"), ("APIFY_TOKEN", "env-t"), ("YOUTUBE_API_KEY", "env-y"),
                     ("GMAIL_APP_PASSWORD", "envpw")):
        monkeypatch.setenv(var, val)
    s = load_secrets(sec)
    assert s["anthropic"]["api_key"] == "env-a" and s["apify"]["token"] == "env-t"
    assert s["youtube"]["api_key"] == "env-y" and s["email"]["app_password"] == "envpw"
    assert S.saved_token(sec) == "env-t" and S.saved_email_password(sec) == "envpw"
    assert "api_key" in load_secrets(tmp_path / "missing.toml")["anthropic"]      # env alone is enough


def test_unset_env_changes_nothing(monkeypatch):
    monkeypatch.delenv("HIRING_HOME", raising=False)
    from hiring import config
    assert config.home() == ROOT and config.read_path("rubric.toml") == ROOT / "rubric.toml"
    assert config.write_path("rubric.toml") == ROOT / "rubric.toml"
    assert config.secrets_path() == ROOT / "secrets.toml" and config.data_path("sessions/x") == Path("sessions/x")
    assert db.resolve("data/hiring.db") == ROOT / "data" / "hiring.db"
