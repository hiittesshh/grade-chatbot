"""Decisions table (shortlisted / maybe / rejected; no status = to review) and the shortlist CSV."""
import csv
import io

import pytest

from hiring import board, db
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
    assert db.get_decision(conn, k) == {"status": None, "note": None, "decided_at": None}
    with pytest.raises(ValueError):
        db.set_decision(conn, k, "hired")
    with pytest.raises(Exception):                                    # the table itself refuses bad values too
        conn.execute("INSERT INTO decisions VALUES ('x', 'hired', NULL, NULL)")


def test_note_survives_status_changes(conn):
    k = "tanvi.joshi@example.com"
    db.set_note(conn, k, "  Ask about the fintech app  ")
    assert db.get_decision(conn, k) == {"status": None, "note": "Ask about the fintech app", "decided_at": None}
    db.set_decision(conn, k, "maybe")
    db.set_decision(conn, k, None)
    assert db.get_decision(conn, k)["note"] == "Ask about the fintech app"


def test_board_counts_and_order(conn):
    b = board.board(conn, CFG)
    assert b["counts"] == {"all": 11, "review": 7, "shortlisted": 2, "maybe": 1, "rejected": 1}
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
    assert len(everyone) == 11 and everyone[0]["decision"] == "Shortlisted" and everyone[-1]["decision"] == "Rejected"
    assert list(everyone[0]) == board.CSV_COLUMNS
