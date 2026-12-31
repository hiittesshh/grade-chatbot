"""Decisions table (shortlisted / maybe / rejected; no status = to review) and the shortlist CSV."""
import csv
import io
import json

import pytest

from hiring import board, db
from hiring.location import outside_india
from tests import sample_data

CFG = {"general": {"window_days": 90}}


@pytest.fixture
def conn(tmp_path):
    sample_data.build(tmp_path / "s.db")
    return db.connect(tmp_path / "s.db")


def test_set_change_clear_decision(conn):
    k = "meera.pillai@example.com"
    assert db.get_decision(conn, k)["status"] is None                 # to review
    db.set_decision(conn, k, "maybe")
    d = db.get_decision(conn, k)
    assert d["status"] == "maybe" and d["decided_at"]
    db.set_decision(conn, k, "shortlisted")
    assert db.get_decision(conn, k)["status"] == "shortlisted"
    db.set_decision(conn, k, None)
    assert db.get_decision(conn, k) == {"status": None, "note": None, "decided_at": None, "auto": False}
    with pytest.raises(ValueError):
        db.set_decision(conn, k, "hired")
    with pytest.raises(Exception):                                    # the table itself refuses bad values too
        conn.execute("INSERT INTO decisions (candidate_key, status) VALUES ('x', 'hired')")


def test_note_survives_status_changes(conn):
    k = "tanvi.joshi@example.com"
    db.set_note(conn, k, "  Ask about the fintech app  ")
    assert db.get_decision(conn, k)["note"] == "Ask about the fintech app"
    db.set_decision(conn, k, "maybe")
    db.set_decision(conn, k, None)
    assert db.get_decision(conn, k)["note"] == "Ask about the fintech app"


def _score(conn, key, total, flags=()):
    r = db.load_score(conn, key)
    r.update(total=total, flags=[{"code": c, "text": t} for c, t in flags])
    conn.execute("UPDATE scores SET total=?, result_json=? WHERE candidate_key=?", (total, json.dumps(r), key))
    conn.commit()


def test_below_40_is_rejected_automatically(conn):
    k = "meera.pillai@example.com"
    _score(conn, k, 39.4)
    d = db.get_decision(conn, k)
    assert d["status"] == "rejected" and d["auto"] and db.all_decisions(conn)[k] == d
    assert conn.execute("SELECT COUNT(*) FROM decisions WHERE candidate_key=?", (k,)).fetchone()[0] == 0   # never stored
    db.set_note(conn, k, "Call anyway")
    assert db.get_decision(conn, k) == {"status": "rejected", "note": "Call anyway", "decided_at": None, "auto": True}
    _score(conn, k, 39.6)                                             # shown as 40, so not below 40
    assert db.get_decision(conn, k)["status"] is None
    _score(conn, k, 12, [("ai_pending", "AI has not read it yet")])   # not finished: not judged
    assert db.get_decision(conn, k)["status"] is None
    _score(conn, k, 12, [("linkedin_missing", "LinkedIn not checked yet: scores 0/25 for now")])   # our gap: to review
    assert db.get_decision(conn, k)["status"] is None
    _score(conn, k, 12, [("linkedin_missing", "No LinkedIn profile shared")])
    assert db.get_decision(conn, k)["auto"]


def test_hr_decision_beats_the_score_rule(conn):
    k = "meera.pillai@example.com"
    _score(conn, k, 20)
    db.set_decision(conn, k, "shortlisted")
    assert db.get_decision(conn, k)["status"] == "shortlisted" and not db.get_decision(conn, k)["auto"]
    db.set_decision(conn, k, None)                                    # sent back to review by a person: stays there
    assert db.get_decision(conn, k)["status"] is None
    db.clear_to_auto(conn, k)
    assert db.get_decision(conn, k)["auto"]


def test_auto_note_says_when_a_profile_was_not_read(conn):
    k = "meera.pillai@example.com"
    _score(conn, k, 20, [("instagram_missing", "Instagram not checked yet: scores 0/20 for now")])
    assert board.auto_note(db.get_decision(conn, k), db.load_score(conn, k)) == \
        "Rejected automatically, score below 40. Instagram not read yet, so it may go up"
    assert board.auto_note({"status": "rejected", "auto": False}, db.load_score(conn, k)) == ""


@pytest.mark.parametrize("place,abroad", [
    ("Jakarta, Indonesia", True), ("LAHORE", True), ("Hyderabad, Pakistan", True), ("Dubai, U.A.E.", True),
    ("Ho Chi Minh City, Vietnam (open to remote)", True), ("Coventry", True), ("south Africa", True),
    ("Hyderabad", False), ("Dubai / India", False), ("Mumbai (open to Dubai)", False), ("Pune, open to relocate to London", False),
    ("Indore", False), ("Panaji, Goa", False), ("Remote", False), ("", False), (None, False)])
def test_outside_india(place, abroad):
    assert outside_india(place) is abroad


def test_outside_india_is_rejected_automatically(conn):
    k = "meera.pillai@example.com"
    _score(conn, k, 90, [("linkedin_missing", "LinkedIn not checked yet: scores 0/25 for now")])
    assert db.get_decision(conn, k)["status"] is None
    conn.execute("UPDATE candidates SET location='Bangkok, Thailand' WHERE key=?", (k,))
    d = db.get_decision(conn, k)
    assert d["status"] == "rejected" and d["auto"] and db.all_decisions(conn)[k] == d
    assert next(c for c in board.board(conn, CFG)["cards"] if c["key"] == k)["auto_note"] == \
        "Rejected automatically, outside India"
    db.set_decision(conn, k, "shortlisted")                           # HR still has the last word
    assert db.get_decision(conn, k)["status"] == "shortlisted"


def test_board_counts_and_order(conn):
    b = board.board(conn, CFG)
    assert b["counts"] == {"all": 12, "review": 5, "shortlisted": 2, "maybe": 1, "rejected": 4}
    assert board.status_counts(conn) == b["counts"]
    totals = [c["total"] for c in b["cards"] if c["eligible"]]
    assert totals == sorted(totals, reverse=True)
    assert [c["eligible"] for c in b["cards"]][-2:] == [False, False]   # not eligible at the bottom
    for c in b["cards"]:
        assert c["verdict"] and len(c["warnings"]) <= 2 and [x["label"] for x in c["bars"]] == \
            ["Resume", "LinkedIn", "Instagram"]


def test_shortlist_csv(conn):
    db.set_decision(conn, "ishita.bose@example.com", "shortlisted")
    rows = list(csv.DictReader(io.StringIO(board.export_csv(conn, CFG, {"shortlisted"}).decode("utf-8-sig"))))
    assert {r["email"] for r in rows} == {"priya.nair@example.com", "rohan.mehta@example.com",
                                          "ishita.bose@example.com"}
    assert all(r["decision"] == "Shortlisted" and r["verdict"] for r in rows)
    assert [int(r["rank"]) for r in rows] == sorted(int(r["rank"]) for r in rows)
    priya = next(r for r in rows if r["name"] == "Priya Nair")
    assert priya["note"] == "Strong portfolio. Call this week." and priya["linkedin_url"].startswith("https://")
    everyone = list(csv.DictReader(io.StringIO(board.export_csv(conn, CFG).decode("utf-8-sig"))))
    assert len(everyone) == 12 and everyone[0]["decision"] == "Shortlisted" and everyone[-1]["decision"] == "Rejected"
    assert list(everyone[0]) == board.CSV_COLUMNS
