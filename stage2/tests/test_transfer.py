"""Bundle (python -m hiring bundle), the import on the Settings page, and GET /api/candidates."""
import hashlib
import io
import json
import sqlite3
import zipfile
from pathlib import Path
from urllib.parse import quote

import pytest
from fastapi.testclient import TestClient

from hiring import __main__ as cli, board, db, transfer
from hiring.config import ROOT, load_config
from hiring.web import create_app
from tests import sample_data


def cfg_for(home: Path) -> dict:
    c = load_config(ROOT / "config.toml")
    c["general"]["db_path"] = str(home / "data" / "hiring.db")
    c["general"]["resumes_dir"] = str(home / "resumes")
    return c


@pytest.fixture
def source(tmp_path):
    """A 'PC' home: sample database, two resumes, three tomls and things that must never travel."""
    h = tmp_path / "pc"
    (h / "data").mkdir(parents=True)
    sample_data.build(h / "data" / "hiring.db")
    (h / "resumes").mkdir()
    (h / "resumes" / "a@example.com.pdf").write_bytes(b"%PDF-1.4 a")
    (h / "resumes" / "b@example.com.docx").write_bytes(b"docx b")
    (h / "resumes" / "notes.txt").write_text("not a resume")
    for n in transfer.TOMLS:
        (h / n).write_bytes((ROOT / n).read_bytes())
    (h / "secrets.toml").write_text('[apify]\ntoken = "SECRET"\n')
    for d in ("sessions", "assess", "backups", "data/uploads"):
        (h / d).mkdir(parents=True, exist_ok=True)
        (h / d / "x.json").write_text("{}")
    return h


def names(path) -> set:
    with zipfile.ZipFile(path) as z:
        return set(z.namelist())


# ---------------------------------------------------------------- bundle
def test_bundle_contents_and_manifest(source, tmp_path):
    out = tmp_path / "b.zip"
    m = transfer.make_bundle(out, cfg_for(source), source)
    assert names(out) == {"hiring.db", "manifest.json", "resumes/a@example.com.pdf", "resumes/b@example.com.docx",
                          *transfer.TOMLS}
    with zipfile.ZipFile(out) as z:
        man = json.loads(z.read("manifest.json"))
        assert man == m
        assert man["candidates"] == 12 and man["resumes"] == 2 and man["created_at"]
        for n, sha in man["files"].items():
            assert hashlib.sha256(z.read(n)).hexdigest() == sha
        assert "manifest.json" not in man["files"]


def test_bundle_excludes_secrets_and_private_folders(source, tmp_path):
    out = tmp_path / "b.zip"
    transfer.make_bundle(out, cfg_for(source), source)
    for n in names(out):
        assert not n.startswith(("sessions", "assess", "backups", "data/")) and "secrets" not in n
        assert n != "resumes/notes.txt"
    assert b"SECRET" not in out.read_bytes()


def test_bundle_snapshot_is_consistent_with_open_connection(source, tmp_path):
    live = sqlite3.connect(source / "data" / "hiring.db")
    live.execute("BEGIN IMMEDIATE")          # an open writer holding uncommitted work
    live.execute("DELETE FROM candidates")
    out = tmp_path / "b.zip"
    try:
        # the uncommitted delete must not leak in; and the snapshot must be a valid database
        transfer.make_bundle(out, cfg_for(source), source)
    finally:
        live.rollback()
        live.close()
    with zipfile.ZipFile(out) as z:
        (tmp_path / "snap.db").write_bytes(z.read("hiring.db"))
    c = sqlite3.connect(tmp_path / "snap.db")
    assert c.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    assert c.execute("SELECT count(*) FROM candidates").fetchone()[0] == 12


def test_bundle_cli_prints_summary(source, tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("HIRING_HOME", str(source))
    out = tmp_path / "cli.zip"
    assert cli.main(["bundle", "--out", str(out)]) == 0
    line = capsys.readouterr().out.strip()
    assert "12 candidates" in line and "2 resumes" in line and out.is_file()


# ---------------------------------------------------------------- import
@pytest.fixture
def server(tmp_path, monkeypatch):
    """The 'server' home with a small old database, an old resume and an old rubric."""
    h = tmp_path / "srv"
    (h / "data").mkdir(parents=True)
    (h / "resumes").mkdir()
    (h / "resumes" / "old@example.com.pdf").write_bytes(b"old resume")
    (h / "rubric.toml").write_bytes((ROOT / "rubric.toml").read_bytes() + b"\n# old rubric\n")
    (h / "secrets.toml").write_text("# keep me\n")
    c = db.connect(h / "data" / "hiring.db")
    c.execute("INSERT INTO candidates (key, email, name) VALUES ('old@example.com','old@example.com','Old One')")
    c.commit()
    c.close()
    monkeypatch.setenv("HIRING_HOME", str(h))
    monkeypatch.delenv("HIRING_BASE_PATH", raising=False)
    monkeypatch.delenv("HIRING_DB", raising=False)
    return h


def client(**kw) -> TestClient:
    return TestClient(create_app(**kw))


def old_state(h: Path) -> tuple:
    c = sqlite3.connect(h / "data" / "hiring.db")
    keys = [r[0] for r in c.execute("SELECT key FROM candidates")]
    c.close()
    return keys, sorted(p.name for p in (h / "resumes").iterdir()), (h / "rubric.toml").read_text()


@pytest.fixture
def bundle(source, tmp_path):
    out = tmp_path / "good.zip"
    transfer.make_bundle(out, cfg_for(source), source)
    return out


def post(cl, zpath, confirm=True, **kw):
    data = {"confirm": "yes"} if confirm else {}
    with open(zpath, "rb") as f:
        return cl.post("/api/import", data=data, files={"file": ("b.zip", f, "application/zip")},
                       follow_redirects=False, **kw)


def custom_zip(path: Path, entries: dict, manifest_files: dict | None = None, symlink: str | None = None) -> Path:
    """Build a zip from {name: bytes} with a correct manifest unless manifest_files overrides it."""
    files = manifest_files if manifest_files is not None else {n: hashlib.sha256(b).hexdigest()
                                                              for n, b in entries.items()}
    with zipfile.ZipFile(path, "w") as z:
        for n, b in entries.items():
            z.writestr(n, b)
        if symlink:
            zi = zipfile.ZipInfo(symlink)
            zi.external_attr = (0o120777 << 16)
            z.writestr(zi, "/etc/passwd")
        z.writestr("manifest.json", json.dumps({"files": files, "candidates": 0, "resumes": 0}))
    return path


def good_db_bytes(tmp_path) -> bytes:
    p = tmp_path / "g.db"
    p.unlink(missing_ok=True)
    c = db.connect(p)
    c.execute("INSERT INTO candidates (key, email, name) VALUES ('n@example.com','n@example.com','New')")
    c.commit()
    c.close()
    return p.read_bytes()


def test_import_happy_path_swaps_data_and_keeps_backup(server, bundle):
    cl = client()
    before = cl.get("/api/candidates").json()["candidates"]
    assert [c["key"] for c in before] == []          # old candidate has no score yet
    r = post(cl, bundle)
    assert r.status_code == 303 and r.headers["location"] == "/settings?imported=12&resumes=2&kept=0#move-data"
    assert sorted(p.name for p in (server / "resumes").iterdir()) == ["a@example.com.pdf", "b@example.com.docx"]
    assert (server / "rubric.toml").read_bytes() == (ROOT / "rubric.toml").read_bytes()
    assert (server / "secrets.toml").read_text() == "# keep me\n"           # secrets untouched
    backups = list((server / "backups").glob("import-*"))
    assert len(backups) == 1
    kept = {p.name for p in backups[0].iterdir()}
    assert any(n.endswith("hiring.db") for n in kept) and any(n.endswith("resumes") for n in kept)
    old = sqlite3.connect(next(backups[0].glob("*-hiring.db")))
    assert old.execute("SELECT key FROM candidates").fetchall() == [("old@example.com",)]
    old.close()
    assert not list(server.glob(".import-tmp-*"))
    s = cl.get("/settings?imported=12&resumes=2")
    assert "12 candidates and 2 resumes" in s.text


def test_parts_split_data_and_resumes_by_size(source, tmp_path):
    (source / "resumes" / "big@example.com.pdf").write_bytes(b"x" * 300)
    made = transfer.make_parts(tmp_path / "out", "d", part_max=100, config=cfg_for(source), root=source)
    paths = [p.name for p, _ in made]
    assert paths == ["d-part1of3-data.zip", "d-part2of3-resumes.zip", "d-part3of3-resumes.zip"]
    assert names(made[0][0]) == {"hiring.db", "manifest.json", *transfer.TOMLS}      # no resumes in part 1
    assert made[0][1]["candidates"] == 12 and made[0][1]["resumes"] == 0
    resumes = names(made[1][0]) | names(made[2][0])
    assert resumes - {"manifest.json"} == {"resumes/a@example.com.pdf", "resumes/b@example.com.docx",
                                           "resumes/big@example.com.pdf"}
    assert all("hiring.db" not in names(p) for p, _ in made[1:])


def test_parts_import_replaces_data_and_adds_resumes(server, source, tmp_path):
    made = transfer.make_parts(tmp_path / "out", "d", part_max=5, config=cfg_for(source), root=source)
    cl = client()
    r = post(cl, made[0][0])
    assert r.status_code == 303 and "imported=12&resumes=0" in r.headers["location"]
    # the data part keeps the resumes already on the server
    assert [p.name for p in (server / "resumes").iterdir()] == ["old@example.com.pdf"]
    for p, _ in made[1:]:
        r = post(cl, p)
        assert r.status_code == 303 and r.headers["location"] == "/settings?added_resumes=1#move-data"
    assert sorted(p.name for p in (server / "resumes").iterdir()) == [
        "a@example.com.pdf", "b@example.com.docx", "old@example.com.pdf"]
    assert (server / "resumes" / "a@example.com.pdf").read_bytes() == b"%PDF-1.4 a"
    assert old_state(server)[0] != ["old@example.com"]          # database came from part 1, untouched since
    assert "Resumes added: 1 resume." in cl.get("/settings?added_resumes=1").text


def test_resumes_part_json_and_rejects_other_files(server, tmp_path):
    z = custom_zip(tmp_path / "r.zip", {"resumes/n@example.com.pdf": b"pdf"})
    r = post(client(), z, headers={"accept": "application/json"})
    assert r.json() == {"ok": True, "added_resumes": 1}
    z = custom_zip(tmp_path / "r2.zip", {"resumes/n@example.com.pdf": b"pdf", "rubric.toml": b"x"})
    rejected(server, client(), z, "missing hiring.db")


def test_bundle_cli_parts(source, tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("HIRING_HOME", str(source))
    assert cli.main(["bundle", "--parts", "--out", str(tmp_path / "x" / "s.zip")]) == 0
    out = capsys.readouterr().out
    assert "s-part1of2-data.zip: 12 candidates" in out and "s-part2of2-resumes.zip: 2 resumes" in out


def test_import_keeps_hr_decisions_notes_and_emails_made_on_the_server(server, bundle):
    """HR works on the server: an upload from the PC must not undo their shortlist, notes or email log."""
    c = db.connect(server / "data" / "hiring.db")
    c.execute("INSERT INTO candidates (key, email, name) VALUES ('priya.nair@example.com','priya.nair@example.com','Priya')")
    db.set_decision(c, "priya.nair@example.com", "shortlisted")
    db.set_note(c, "priya.nair@example.com", "Call on Monday")
    db.set_decision(c, "old@example.com", "rejected")               # not in the bundle: goes with the old data
    c.execute("INSERT INTO emails (candidate_key, to_addr, subject, status, error, sent_at) VALUES "
              "('priya.nair@example.com','priya.nair@example.com','Congrats','sent',NULL,'2026-12-24T10:00:00Z')")
    c.commit()
    c.close()
    cl = client()
    r = post(cl, bundle)
    assert r.status_code == 303 and "&kept=1" in r.headers["location"]
    c = db.connect(server / "data" / "hiring.db")
    d = db.get_decision(c, "priya.nair@example.com")
    assert d["status"] == "shortlisted" and d["note"] == "Call on Monday"
    assert db.get_decision(c, "old@example.com")["status"] is None
    assert [tuple(r) for r in c.execute("SELECT subject FROM emails WHERE candidate_key='priya.nair@example.com'")] == [("Congrats",)]
    c.close()
    assert "1 HR decision and note already on this server was kept" in cl.get("/settings?imported=12&resumes=2&kept=1").text
    # Importing the same bundle again does not log the email twice.
    assert post(cl, bundle).status_code == 303
    c = db.connect(server / "data" / "hiring.db")
    assert c.execute("SELECT count(*) FROM emails WHERE candidate_key='priya.nair@example.com'").fetchone()[0] == 1
    c.close()


def test_import_keeps_someone_hr_sent_back_to_review(server, bundle):
    """HR overruled the score rule: the import must not reject that person again."""
    c = db.connect(server / "data" / "hiring.db")
    c.execute("INSERT INTO candidates (key, email, name) VALUES ('meera.pillai@example.com','meera.pillai@example.com','Meera')")
    db.set_decision(c, "meera.pillai@example.com", None)
    c.close()
    assert post(client(), bundle).status_code == 303
    c = db.connect(server / "data" / "hiring.db")
    assert c.execute("SELECT by_hr FROM decisions WHERE candidate_key='meera.pillai@example.com'").fetchone()[0] == 1
    c.close()


def test_keep_hr_work_without_a_server_db_is_a_no_op(tmp_path, bundle):
    assert transfer.keep_hr_work(tmp_path / "missing.db", tmp_path / "x.db") == {"decisions": 0, "emails": 0}


def test_next_request_after_import_reads_the_new_db(server, bundle):
    cl = client()
    assert cl.get("/api/summary?email=priya.nair@example.com").json()["found"] is False
    assert post(cl, bundle).status_code == 303
    assert cl.get("/api/summary?email=priya.nair@example.com").json()["found"] is True
    assert len(cl.get("/api/candidates").json()["candidates"]) == 12


def test_import_json_response(server, bundle):
    r = post(client(), bundle, headers={"accept": "application/json"})
    assert r.status_code == 200 and r.json() == {"ok": True, "candidates": 12, "resumes": 2, "kept_decisions": 0}


def test_resume_found_by_file_name_after_move(server, bundle):
    cl = client()
    post(cl, bundle)
    c = db.connect(server / "data" / "hiring.db")
    c.execute("UPDATE candidates SET resume_src=? WHERE key=?",
              (r"D:\social-hiring\resumes\a@example.com.pdf", "priya.nair@example.com"))
    c.commit()
    c.close()
    r = cl.get("/resume?key=priya.nair@example.com")
    assert r.status_code == 200 and r.content == b"%PDF-1.4 a"


def rejected(server, cl, zpath, expect: str, status=400, **kw):
    """`status` is what a JSON caller gets; a browser form always gets a redirect back to Settings with the error."""
    state = old_state(server)
    r = post(cl, zpath, **kw)
    assert r.status_code == 303 and "error=" in r.headers["location"] and "imported=" not in r.headers["location"]
    jr = post(cl, zpath, headers={"accept": "application/json"}, **kw)
    assert jr.status_code == status
    js = jr.json()
    assert js["ok"] is False and expect.lower() in js["error"].lower(), js
    assert old_state(server) == state
    assert not (server / "backups").exists()
    assert not list(server.glob(".import-tmp-*"))


def test_rejects_zip_slip(server, tmp_path):
    z = custom_zip(tmp_path / "z.zip", {"hiring.db": good_db_bytes(tmp_path), "../x": b"evil"})
    rejected(server, client(), z, "unsafe path")
    assert not (server.parent / "x").exists()


def test_rejects_absolute_path(server, tmp_path):
    z = custom_zip(tmp_path / "z.zip", {"hiring.db": good_db_bytes(tmp_path), "/etc/x.pdf": b"evil"})
    rejected(server, client(), z, "unsafe path")


def test_rejects_unexpected_file_type(server, tmp_path):
    z = custom_zip(tmp_path / "z.zip", {"hiring.db": good_db_bytes(tmp_path), "resumes/run.exe": b"MZ"})
    rejected(server, client(), z, "unexpected file")
    z = custom_zip(tmp_path / "z2.zip", {"hiring.db": good_db_bytes(tmp_path), "secrets.toml": b"x"})
    rejected(server, client(), z, "unexpected file")


def test_rejects_symlink_entry(server, tmp_path):
    z = custom_zip(tmp_path / "z.zip", {"hiring.db": good_db_bytes(tmp_path)}, symlink="resumes/link.pdf")
    rejected(server, client(), z, "unexpected file")


def test_rejects_sha_mismatch(server, tmp_path):
    db_bytes = good_db_bytes(tmp_path)
    z = custom_zip(tmp_path / "z.zip", {"hiring.db": db_bytes, "resumes/a@example.com.pdf": b"changed"},
                   manifest_files={"hiring.db": hashlib.sha256(db_bytes).hexdigest(),
                                   "resumes/a@example.com.pdf": hashlib.sha256(b"original").hexdigest()})
    rejected(server, client(), z, "checksum")


def test_rejects_corrupt_db(server, tmp_path):
    z = custom_zip(tmp_path / "z.zip", {"hiring.db": b"this is not a database at all" * 50})
    rejected(server, client(), z, "database")


def test_rejects_db_without_candidates_table(server, tmp_path):
    p = tmp_path / "other.db"
    c = sqlite3.connect(p)
    c.execute("CREATE TABLE something (x)")
    c.commit()
    c.close()
    z = custom_zip(tmp_path / "z.zip", {"hiring.db": p.read_bytes()})
    rejected(server, client(), z, "no candidates table")


def test_rejects_missing_checkbox(server, bundle):
    rejected(server, client(), bundle, "tick the box", confirm=False)


def test_rejects_missing_file(server):
    r = client().post("/api/import", data={"confirm": "yes"}, follow_redirects=False)
    assert r.status_code == 303 and "error=" in r.headers["location"]


def test_rejects_over_the_size_limit(server, bundle):
    cl = client(import_max_bytes=1000)
    rejected(server, cl, bundle, "larger than", status=413)


def test_rejects_zip_bomb_cap(server, bundle):
    rejected(server, client(import_max_unpacked=1000), bundle, "unpacks to more")


def test_rejects_not_a_zip(server, tmp_path):
    p = tmp_path / "x.zip"
    p.write_bytes(b"hello")
    rejected(server, client(), p, "not a zip")


def test_failure_midway_restores_the_backup(server, bundle, monkeypatch):
    real, calls = transfer._install, []

    def flaky(src, dst):
        calls.append(dst.name)
        if len(calls) == 2:                       # database placed, then the resumes fail
            raise OSError("disk full")
        real(src, dst)

    monkeypatch.setattr(transfer, "_install", flaky)
    state = old_state(server)
    r = post(client(), bundle, headers={"accept": "application/json"})
    assert r.status_code == 500 and "disk full" in r.json()["error"] and "put back" in r.json()["error"]
    assert len(calls) == 2
    assert old_state(server) == state
    assert (server / "secrets.toml").read_text() == "# keep me\n"
    assert not list(server.glob(".import-tmp-*"))


def test_refused_while_a_job_runs(server, bundle):
    import threading
    gate = threading.Event()
    app2 = create_app(runner=lambda cands, config, refresh, use_ai, progress: gate.wait(5))
    cl2 = TestClient(app2)
    up = server / "data" / "uploads"
    up.mkdir(parents=True, exist_ok=True)
    (up / "s.csv").write_text("Email Address,Full Name\nz@example.com,Zed\n")
    assert cl2.post("/api/run", data={"file": "s.csv"}).status_code == 200
    try:
        state = old_state(server)
        r = post(cl2, bundle, headers={"accept": "application/json"})
        assert r.status_code == 409 and "background run" in r.json()["error"]
        assert old_state(server) == state
    finally:
        gate.set()


def test_second_import_at_once_is_refused(server, bundle, monkeypatch):
    import threading
    cl = client()
    inside, release = threading.Event(), threading.Event()
    real = transfer.validate_db

    def slow(path):
        inside.set()
        release.wait(5)
        return real(path)

    monkeypatch.setattr(transfer, "validate_db", slow)
    out = {}
    t = threading.Thread(target=lambda: out.update(r=post(cl, bundle)))
    t.start()
    assert inside.wait(5)
    try:
        r = post(cl, bundle, headers={"accept": "application/json"})
        assert r.status_code == 409 and "already running" in r.json()["error"]
    finally:
        release.set()
        t.join()
    assert out["r"].status_code == 303


# ---------------------------------------------------------------- settings page
def test_settings_page_has_the_section(server):
    html = client().get("/settings").text
    assert "Move data to this server" in html
    assert 'action="/api/import"' in html and 'enctype="multipart/form-data"' in html
    assert 'type="file"' in html and "Replace the Stage 2 data on this server (a backup is kept)" in html
    assert 'name="confirm"' in html and "required" in html


def test_settings_page_urls_are_prefixed(server, monkeypatch):
    monkeypatch.setenv("HIRING_BASE_PATH", "/s2")
    cl = client()
    html = cl.get("/settings").text
    assert 'action="/s2/api/import"' in html
    r = post(cl, Path(__file__))                       # not a zip: the redirect must carry the prefix
    assert r.headers["location"].startswith("/s2/settings?error=")


def test_import_success_redirect_is_prefixed(server, bundle, monkeypatch):
    monkeypatch.setenv("HIRING_BASE_PATH", "/s2")
    r = post(client(), bundle)
    assert r.headers["location"] == "/s2/settings?imported=12&resumes=2&kept=0#move-data"


# ---------------------------------------------------------------- /api/candidates
@pytest.fixture
def sample(tmp_path, monkeypatch):
    h = tmp_path / "home"
    (h / "data").mkdir(parents=True)
    sample_data.build(h / "data" / "hiring.db")
    monkeypatch.setenv("HIRING_HOME", str(h))
    monkeypatch.delenv("HIRING_BASE_PATH", raising=False)
    monkeypatch.delenv("HIRING_DB", raising=False)
    return h


def test_candidates_match_the_board(sample):
    cl = client()
    got = cl.get("/api/candidates").json()["candidates"]
    c = db.connect(sample / "data" / "hiring.db")
    cards = board.board(c, load_config())["cards"]
    assert [x["key"] for x in got] == [x["key"] for x in cards] and len(got) == 12
    for g, k in zip(got, cards):
        assert (g["rank"], g["total"], g["eligible"], g["decision"], g["summary"], g["flags"], g["max"]) == \
               (k["rank"], k["total"], k["eligible"], k["status"], k["verdict"] or None, k["warnings"], 100)
        assert g["name"] and "@" in g["email"]
    s = cl.get("/api/summary", params={"email": got[0]["email"]}).json()
    assert s["total"] == got[0]["total"] and s["decision"] == got[0]["decision"]


def test_candidates_q_filter(sample):
    cl = client()
    allc = cl.get("/api/candidates").json()["candidates"]
    one = cl.get("/api/candidates?q=PRIYA").json()["candidates"]
    assert [x["email"] for x in one] == ["priya.nair@example.com"]
    assert [x["key"] for x in cl.get("/api/candidates?q=EXAMPLE.COM").json()["candidates"]] == [x["key"] for x in allc]
    assert cl.get("/api/candidates?q=zzzznobody").json() == {"candidates": []}
    assert cl.get("/api/candidates?q=%20").json()["candidates"] == allc


def test_candidates_link_is_prefixed(sample, monkeypatch):
    monkeypatch.setenv("HIRING_BASE_PATH", "/s2")
    got = client().get("/api/candidates").json()["candidates"]
    assert all(g["link"] == f"/s2/?c={quote(g['key'], safe='')}" for g in got)
    monkeypatch.delenv("HIRING_BASE_PATH")
    assert client().get("/api/candidates").json()["candidates"][0]["link"].startswith("/?c=")
