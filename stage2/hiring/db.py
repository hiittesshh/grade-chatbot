"""SQLite storage (one file) + raw JSON snapshots per fetch."""
from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from .config import home
from .location import outside_india
from .models import FetchResult

SCHEMA = """
CREATE TABLE IF NOT EXISTS candidates (
  key TEXT PRIMARY KEY, email TEXT, phone TEXT, name TEXT, location TEXT, notice_raw TEXT, notice_days INTEGER,
  work_mode TEXT, current_ctc REAL, expected_ctc REAL, resume_src TEXT, resume_text TEXT,
  profiles_json TEXT, created_at TEXT, updated_at TEXT,
  social_description TEXT, other_link TEXT, origin TEXT);
CREATE TABLE IF NOT EXISTS fetches (
  candidate_key TEXT, platform TEXT, handle TEXT, source TEXT, fetched_at TEXT, ok INTEGER, error TEXT,
  data_json TEXT, snapshot_path TEXT, PRIMARY KEY (candidate_key, platform));
CREATE TABLE IF NOT EXISTS resume_evals (
  candidate_key TEXT PRIMARY KEY, input_hash TEXT, eval_json TEXT, evaluated_at TEXT);
CREATE TABLE IF NOT EXISTS judgements (
  candidate_key TEXT, platform TEXT, input_hash TEXT, judgement_json TEXT, judged_at TEXT,
  PRIMARY KEY (candidate_key, platform));
CREATE TABLE IF NOT EXISTS scores (
  candidate_key TEXT PRIMARY KEY, total REAL, eligible INTEGER, rank INTEGER, result_json TEXT, scored_at TEXT);
CREATE TABLE IF NOT EXISTS decisions (
  candidate_key TEXT PRIMARY KEY, status TEXT CHECK (status IS NULL OR status IN ('shortlisted','maybe','rejected')),
  note TEXT, decided_at TEXT, by_hr INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS verdicts (
  candidate_key TEXT PRIMARY KEY, input_hash TEXT, verdict_json TEXT, written_at TEXT);
CREATE TABLE IF NOT EXISTS emails (
  id INTEGER PRIMARY KEY AUTOINCREMENT, candidate_key TEXT NOT NULL, to_addr TEXT NOT NULL, subject TEXT,
  status TEXT NOT NULL CHECK (status IN ('sent','failed')), error TEXT, sent_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS emails_by_candidate ON emails (candidate_key);
"""

DECISIONS = ("shortlisted", "maybe", "rejected")
# Candidates HR has not decided on are shown as rejected while their score (as shown, out of 100) is below this.
AUTO_REJECT_BELOW = 40


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def resolve(path: str | Path) -> Path:
    p = Path(path)
    return p if p.is_absolute() else home() / p


def connect(db_path: str | Path) -> sqlite3.Connection:
    p = resolve(db_path)
    p.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(p, timeout=30, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.executescript(SCHEMA)
    migrate(conn)
    return conn


def migrate(conn) -> None:
    """Add columns that older databases lack (safe to run every time)."""
    have = {r[1] for r in conn.execute("PRAGMA table_info(candidates)")}
    for col in ("social_description", "other_link", "origin"):
        if col not in have:
            conn.execute(f"ALTER TABLE candidates ADD COLUMN {col} TEXT")
            conn.commit()
    add_by_hr(conn)


def add_by_hr(conn) -> None:
    """decisions.by_hr: 1 once a person has set or cleared the decision, so the automatic rule leaves it alone."""
    if "by_hr" not in {r[1] for r in conn.execute("PRAGMA table_info(decisions)")}:
        conn.execute("ALTER TABLE decisions ADD COLUMN by_hr INTEGER NOT NULL DEFAULT 0")
        conn.execute("UPDATE decisions SET by_hr=1 WHERE status IS NOT NULL")
        conn.commit()


def upsert_candidate(conn, c: dict, resume_text: Optional[str] = None) -> None:
    t = now_iso()
    old = conn.execute("SELECT created_at, resume_text FROM candidates WHERE key=?", (c["key"],)).fetchone()
    conn.execute(
        """INSERT INTO candidates (key,email,phone,name,location,notice_raw,notice_days,work_mode,current_ctc,
           expected_ctc,resume_src,resume_text,profiles_json,created_at,updated_at,social_description,other_link,origin)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(key) DO UPDATE SET email=excluded.email, phone=excluded.phone, name=excluded.name,
             location=excluded.location, notice_raw=excluded.notice_raw, notice_days=excluded.notice_days,
             work_mode=excluded.work_mode, current_ctc=excluded.current_ctc, expected_ctc=excluded.expected_ctc,
             resume_src=excluded.resume_src, resume_text=excluded.resume_text,
             profiles_json=excluded.profiles_json, updated_at=excluded.updated_at,
             social_description=COALESCE(NULLIF(excluded.social_description, ''), candidates.social_description),
             other_link=COALESCE(NULLIF(excluded.other_link, ''), candidates.other_link),
             origin=COALESCE(NULLIF(excluded.origin, ''), candidates.origin)""",
        (c["key"], c["email"], c["phone"], c["name"], c["location"], c["notice_raw"], c["notice_days"],
         c["work_mode"], c["current_ctc"], c["expected_ctc"], c["resume"],
         resume_text if resume_text is not None else (old["resume_text"] if old else None),
         json.dumps(c["profiles"]), old["created_at"] if old else t, t,
         c.get("social_description") or "", c.get("other_link") or "",
         # None = applied through the Zoho form; "resume_only" = only a resume reached us, no form answers.
         c.get("origin") or ""))
    conn.commit()


def candidate_row(conn, key: str) -> Optional[dict]:
    r = conn.execute("SELECT * FROM candidates WHERE key=?", (key,)).fetchone()
    if not r:
        return None
    d = dict(r)
    d["profiles"] = json.loads(d.pop("profiles_json") or "{}")
    d["resume"] = d.pop("resume_src")
    return d


def all_candidate_keys(conn) -> list[str]:
    return [r["key"] for r in conn.execute("SELECT key FROM candidates ORDER BY created_at, key")]


def save_fetch(conn, key: str, res: FetchResult, handle: str, snapshot_dir: str | Path) -> None:
    snap = resolve(snapshot_dir) / key.replace(":", "_").replace("@", "_at_") / res.platform
    snap.mkdir(parents=True, exist_ok=True)
    stamp = res.fetched_at.replace(":", "-")
    path = snap / f"{stamp}.json"
    path.write_text(json.dumps({"fetch": res.to_dict()["fetch"], "raw": res.raw}, default=str, indent=1),
                    encoding="utf-8")
    conn.execute(
        """INSERT INTO fetches VALUES (?,?,?,?,?,?,?,?,?)
           ON CONFLICT(candidate_key, platform) DO UPDATE SET handle=excluded.handle, source=excluded.source,
             fetched_at=excluded.fetched_at, ok=excluded.ok, error=excluded.error, data_json=excluded.data_json,
             snapshot_path=excluded.snapshot_path""",
        (key, res.platform, handle, res.source, res.fetched_at, int(res.ok), res.error,
         json.dumps(res.to_dict()), str(path)))
    conn.commit()


def get_fetch_row(conn, key: str, platform: str) -> Optional[sqlite3.Row]:
    return conn.execute("SELECT * FROM fetches WHERE candidate_key=? AND platform=?", (key, platform)).fetchone()


def load_fetches(conn, key: str) -> dict[str, FetchResult]:
    out = {}
    for r in conn.execute("SELECT * FROM fetches WHERE candidate_key=?", (key,)):
        out[r["platform"]] = FetchResult.from_dict(json.loads(r["data_json"]))
    return out


def save_resume_eval(conn, key: str, input_hash: str, ev: dict) -> None:
    conn.execute("INSERT OR REPLACE INTO resume_evals VALUES (?,?,?,?)", (key, input_hash, json.dumps(ev), now_iso()))
    conn.commit()


def get_resume_eval(conn, key: str) -> Optional[tuple[str, dict]]:
    r = conn.execute("SELECT * FROM resume_evals WHERE candidate_key=?", (key,)).fetchone()
    return (r["input_hash"], json.loads(r["eval_json"])) if r else None


def save_judgement(conn, key: str, platform: str, input_hash: str, j: dict) -> None:
    conn.execute("INSERT OR REPLACE INTO judgements VALUES (?,?,?,?,?)",
                 (key, platform, input_hash, json.dumps(j), now_iso()))
    conn.commit()


def get_judgements(conn, key: str) -> dict[str, tuple[str, dict]]:
    return {r["platform"]: (r["input_hash"], json.loads(r["judgement_json"]))
            for r in conn.execute("SELECT * FROM judgements WHERE candidate_key=?", (key,))}


def save_score(conn, key: str, result: dict, rank: int) -> None:
    conn.execute("INSERT OR REPLACE INTO scores VALUES (?,?,?,?,?,?)",
                 (key, result["total"], int(result["eligible"]), rank, json.dumps(result), now_iso()))
    conn.commit()


def load_score(conn, key: str) -> Optional[dict]:
    r = conn.execute("SELECT * FROM scores WHERE candidate_key=?", (key,)).fetchone()
    if not r:
        return None
    d = json.loads(r["result_json"])
    d["rank"] = r["rank"]
    d["scored_at"] = r["scored_at"]
    return d


# ---------------------------------------------------------------- decisions (no status = "to review")
def set_decision(conn, key: str, status: Optional[str]) -> None:
    """Set shortlisted / maybe / rejected, or None to send the candidate back to "to review". Keeps any note."""
    if status is not None and status not in DECISIONS:
        raise ValueError(f"status must be one of {DECISIONS} or None, got {status!r}")
    conn.execute("""INSERT INTO decisions (candidate_key, status, note, decided_at, by_hr) VALUES (?,?,NULL,?,1)
                    ON CONFLICT(candidate_key) DO UPDATE SET status=excluded.status, decided_at=excluded.decided_at,
                    by_hr=1""",
                 (key, status, now_iso() if status else None))
    conn.commit()


def clear_to_auto(conn, key: str) -> None:
    """Forget HR's decision, so the automatic rule applies again (undo of a decision on an auto-rejected candidate)."""
    conn.execute("UPDATE decisions SET status=NULL, decided_at=NULL, by_hr=0 WHERE candidate_key=?", (key,))
    conn.commit()


def auto_rejected(total: Optional[float], result_json: str) -> bool:
    """Worked out from the current score each time, never stored: it lifts by itself when the score goes up.
    A score still waiting for the AI, or for us to read their LinkedIn, is not judged yet."""
    if total is None or float(f"{total:.0f}") >= AUTO_REJECT_BELOW:
        return False
    return not any(f["code"] == "ai_pending" or (f["code"] == "linkedin_missing" and "not checked yet" in f["text"])
                   for f in json.loads(result_json)["flags"])


def set_note(conn, key: str, note: str) -> None:
    """Free-text note about the candidate; works with or without a decision."""
    conn.execute("""INSERT INTO decisions (candidate_key, status, note, decided_at) VALUES (?,NULL,?,NULL)
                    ON CONFLICT(candidate_key) DO UPDATE SET note=excluded.note""", (key, note.strip() or None))
    conn.commit()


def get_decision(conn, key: str) -> dict:
    """-> {"status": str|None, "note": str|None, "decided_at": str|None, "auto": bool}. auto = rejected by a rule: outside India, or the score."""
    return _decisions(conn, key).get(key) or {"status": None, "note": None, "decided_at": None, "auto": False}


def all_decisions(conn) -> dict[str, dict]:
    return _decisions(conn)


def _decisions(conn, key: Optional[str] = None) -> dict[str, dict]:
    """HR's decisions, plus the automatic rejections for everyone HR has not decided on."""
    where, args = (" WHERE candidate_key=?", (key,)) if key is not None else ("", ())
    out, by_hr = {}, set()
    for r in conn.execute("SELECT * FROM decisions" + where, args):
        out[r["candidate_key"]] = {"status": r["status"], "note": r["note"], "decided_at": r["decided_at"], "auto": False}
        if r["by_hr"] or r["status"]:
            by_hr.add(r["candidate_key"])
    for r in conn.execute("SELECT s.candidate_key, s.total, s.result_json, c.location FROM scores s "
                          "LEFT JOIN candidates c ON c.key = s.candidate_key" + where, args):
        k = r["candidate_key"]
        if k not in by_hr and (outside_india(r["location"]) or auto_rejected(r["total"], r["result_json"])):
            out[k] = {"note": None, "decided_at": None, **out.get(k, {}), "status": "rejected", "auto": True}
    return out


# ---------------------------------------------------------------- AI-written verdicts
def save_verdict(conn, key: str, input_hash: str, v: dict) -> None:
    conn.execute("INSERT OR REPLACE INTO verdicts VALUES (?,?,?,?)", (key, input_hash, json.dumps(v), now_iso()))
    conn.commit()


def get_verdict(conn, key: str) -> Optional[tuple[str, dict]]:
    r = conn.execute("SELECT * FROM verdicts WHERE candidate_key=?", (key,)).fetchone()
    return (r["input_hash"], json.loads(r["verdict_json"])) if r else None


# ---------------------------------------------------------------- congratulations emails (a log; rows are never edited)
def record_email(conn, key: str, to_addr: str, subject: str, status: str, error: Optional[str] = None) -> None:
    if status not in ("sent", "failed"):
        raise ValueError("status must be 'sent' or 'failed'")
    conn.execute("INSERT INTO emails (candidate_key, to_addr, subject, status, error, sent_at) VALUES (?,?,?,?,?,?)",
                 (key, to_addr, subject, status, error, now_iso()))
    conn.commit()


def email_states(conn) -> dict[str, dict]:
    """candidate_key -> {"sent": latest sent row or None, "failed": latest failed row or None}."""
    out: dict[str, dict] = {}
    for r in conn.execute("SELECT * FROM emails ORDER BY id"):
        out.setdefault(r["candidate_key"], {"sent": None, "failed": None})[r["status"]] = dict(r)
    return out


def email_sent(conn, key: str) -> bool:
    return conn.execute("SELECT 1 FROM emails WHERE candidate_key=? AND status='sent' LIMIT 1", (key,)).fetchone() is not None
