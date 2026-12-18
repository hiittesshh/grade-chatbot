"""SQLite storage (one file) + raw JSON snapshots per fetch."""
from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from .config import ROOT
from .models import FetchResult

SCHEMA = """
CREATE TABLE IF NOT EXISTS candidates (
  key TEXT PRIMARY KEY, email TEXT, phone TEXT, name TEXT, location TEXT, notice_raw TEXT, notice_days INTEGER,
  work_mode TEXT, current_ctc REAL, expected_ctc REAL, resume_src TEXT, resume_text TEXT,
  profiles_json TEXT, created_at TEXT, updated_at TEXT);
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
"""


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def resolve(path: str | Path) -> Path:
    p = Path(path)
    return p if p.is_absolute() else ROOT / p


def connect(db_path: str | Path) -> sqlite3.Connection:
    p = resolve(db_path)
    p.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(p)
    conn.row_factory = sqlite3.Row
    conn.executescript(SCHEMA)
    return conn


def upsert_candidate(conn, c: dict, resume_text: Optional[str] = None) -> None:
    t = now_iso()
    old = conn.execute("SELECT created_at, resume_text FROM candidates WHERE key=?", (c["key"],)).fetchone()
    conn.execute(
        """INSERT INTO candidates (key,email,phone,name,location,notice_raw,notice_days,work_mode,current_ctc,
           expected_ctc,resume_src,resume_text,profiles_json,created_at,updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(key) DO UPDATE SET email=excluded.email, phone=excluded.phone, name=excluded.name,
             location=excluded.location, notice_raw=excluded.notice_raw, notice_days=excluded.notice_days,
             work_mode=excluded.work_mode, current_ctc=excluded.current_ctc, expected_ctc=excluded.expected_ctc,
             resume_src=excluded.resume_src, resume_text=excluded.resume_text,
             profiles_json=excluded.profiles_json, updated_at=excluded.updated_at""",
        (c["key"], c["email"], c["phone"], c["name"], c["location"], c["notice_raw"], c["notice_days"],
         c["work_mode"], c["current_ctc"], c["expected_ctc"], c["resume"],
         resume_text if resume_text is not None else (old["resume_text"] if old else None),
         json.dumps(c["profiles"]), old["created_at"] if old else t, t))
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
