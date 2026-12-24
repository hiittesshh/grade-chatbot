

def test_origin_is_stored_and_kept_by_a_later_upsert(tmp_path):
    from hiring import db as D
    conn = D.connect(tmp_path / "o.db")
    base = {"key": "r@x.com", "email": "r@x.com", "phone": "", "name": "R", "location": "", "notice_raw": "",
            "notice_days": None, "work_mode": "", "current_ctc": None, "expected_ctc": None, "resume": "",
            "profiles": {}}
    D.upsert_candidate(conn, {**base, "origin": "resume_only"})
    assert D.candidate_row(conn, "r@x.com")["origin"] == "resume_only"
    D.upsert_candidate(conn, base)                       # e.g. a later re-import without the field
    assert D.candidate_row(conn, "r@x.com")["origin"] == "resume_only"
