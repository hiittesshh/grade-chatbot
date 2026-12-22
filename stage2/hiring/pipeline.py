"""Pipeline: import -> collect -> resume -> judge -> score -> rank. Re-runs upsert and skip finished work."""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Optional

from . import assess, content, db, resume as resume_mod, scoring
from .collectors import get_collector
from .models import PLATFORMS
from .sheet import import_sheet

Progress = Callable[[str], None]


@dataclass
class RunStats:
    candidates: int = 0
    scraped: int = 0
    skipped_cached: int = 0
    failed_fetches: int = 0
    resume_calls: int = 0
    judge_calls: int = 0
    pending_tasks: int = 0
    verdict_tasks: int = 0
    errors: list[str] = field(default_factory=list)

    def summary(self) -> str:
        s = (f"{self.candidates} candidates | profiles scraped {self.scraped}, reused from earlier runs "
             f"{self.skipped_cached}, failed {self.failed_fetches} | AI calls: resume {self.resume_calls}, "
             f"content {self.judge_calls}")
        if self.pending_tasks:
            s += (f"\n{self.pending_tasks} AI task(s) awaiting assessment in assess/pending "
                  f"(see: python -m hiring pending). After they are answered: python -m hiring ingest")
        if self.verdict_tasks:
            s += (f"\n{self.verdict_tasks} verdict task(s) awaiting assessment (a short summary for candidates whose "
                  f"other AI work is done).")
        if self.errors:
            s += "\nERRORS:\n  " + "\n  ".join(self.errors)
        return s


def _h(*parts: str) -> str:
    return hashlib.sha256("\x1f".join(parts).encode("utf-8")).hexdigest()[:16]


def _data_cfg(config: dict) -> tuple[str, str]:
    g = config["general"]
    return g["db_path"], str(Path(g["data_dir"]) / "snapshots")


def collect_profiles(conn, key: str, cand: dict, config: dict, secrets: dict, refresh: bool, stats: RunStats,
                     factory: Optional[Callable] = None, progress: Progress = lambda m: None) -> None:
    """Scrape each shared profile unless a successful fetch for the same handle already exists."""
    _, snap_dir = _data_cfg(config)
    for plat in PLATFORMS:
        spec = cand["profiles"].get(plat)
        if not spec:
            continue
        row = db.get_fetch_row(conn, key, plat)
        if row and row["ok"] and row["handle"] == spec["handle"] and not refresh:
            stats.skipped_cached += 1
            continue
        collector = factory(plat) if factory else get_collector(plat, config, secrets)
        progress(f"  scraping {plat}: {spec['handle']} via {collector.name}")
        res = collector.collect(spec["url"] or spec["handle"])
        db.save_fetch(conn, key, res, spec["handle"], snap_dir)
        if res.ok:
            stats.scraped += 1
        else:
            stats.failed_fetches += 1
            progress(f"  ! {plat} failed: {res.error}")


def _resume_step(conn, key: str, cand: dict, fetches: dict, client, config: dict, stats: RunStats,
                 files: bool = False) -> Optional[dict]:
    """API mode: calls the model. Files mode: returns a task dict to write to assess/pending."""
    evidence = scoring.company_evidence_text(cand, fetches)
    src = cand.get("resume") or ""
    if not src:  # nothing in the sheet: look for resumes/<email>.pdf|.docx (resumes may arrive later)
        found = resume_mod.find_in_folder(cand.get("email") or "", db.resolve(
            config.get("general", {}).get("resumes_dir", "resumes")))
        if found:
            src = cand["resume"] = str(found)
            db.upsert_candidate(conn, cand)
    if not src:
        db.save_resume_eval(conn, key, "none", resume_mod.ResumeEval(ok=False, error=resume_mod.NOT_SHARED).to_dict())
        return None
    try:
        text = resume_mod.extract_text(src)
    except resume_mod.ResumeError as e:
        db.save_resume_eval(conn, key, "err:" + str(e), resume_mod.ResumeEval(ok=False, error=str(e)).to_dict())
        return None
    db.upsert_candidate(conn, cand, resume_text=text)
    model = config["resume"]["model"]
    ih = _h(text, evidence, assess.MODEL_NAME if files else model)
    prev = db.get_resume_eval(conn, key)
    if prev and prev[0] == ih and prev[1].get("ok"):
        return None
    if files:
        if not (prev and prev[0] == ih):
            db.save_resume_eval(conn, key, ih, {"ok": False, **assess.PENDING_MARKER})
        return assess.resume_task(text, evidence, ih, config["resume"].get("max_chars", 15000))
    if client is None:
        return None
    stats.resume_calls += 1
    ev = resume_mod.evaluate(text, client, model, config["resume"].get("max_chars", 15000), company_evidence=evidence)
    db.save_resume_eval(conn, key, ih, ev.to_dict())
    return None


def _judge_step(conn, key: str, cand: dict, fetches: dict, client, config: dict, stats: RunStats,
                files: bool = False) -> list[dict]:
    cl = config["content_labels"]
    tasks: list[dict] = []
    if (client is None and not files) or not cl.get("enabled"):
        return tasks
    prev = db.get_judgements(conn, key)
    for plat in ("linkedin", "instagram"):
        spec, res = cand["profiles"].get(plat), fetches.get(plat)
        if not spec or spec.get("is_company") or res is None or not res.ok or not res.posts:
            continue
        desc, name = cand.get("social_description") or "", cand.get("name") or ""
        bio = res.profile.bio if res.profile and res.profile.bio else ""
        ih = _h(plat, name, desc, bio, *[p.text for p in res.posts], assess.MODEL_NAME if files else cl["model"])
        if plat in prev and prev[plat][0] == ih and "error" not in prev[plat][1]:
            continue
        if files:
            if not (plat in prev and prev[plat][0] == ih):
                db.save_judgement(conn, key, plat, ih, dict(assess.PENDING_MARKER))
            tasks.append(assess.content_task(plat, res.posts, ih, name, desc, spec.get("handle", ""), bio))
            continue
        stats.judge_calls += 1
        db.save_judgement(conn, key, plat, ih, content.label_posts(
            res.posts, client, cl["model"],
            context=f"CANDIDATE: {name}\nTHEIR DESCRIPTION OF THE PROFILE: {desc or 'none given'}\nACCOUNT BIO: {bio or 'none'}"))
    return tasks


def score_stored(conn, key: str, rubric: dict, config: dict) -> Optional[scoring.ScoreResult]:
    cand = db.candidate_row(conn, key)
    if cand is None:
        return None
    ev = db.get_resume_eval(conn, key)
    judgements = {p: j for p, (_, j) in db.get_judgements(conn, key).items()}
    return scoring.score_candidate(rubric, cand, ev[1] if ev else None, db.load_fetches(conn, key), judgements,
                                   config["general"]["window_days"])


def rescore_conn(conn, config: dict, rubric: Optional[dict] = None) -> dict[str, scoring.ScoreResult]:
    """Re-apply rubric.toml to stored data. No scraping, no AI calls."""
    rubric = rubric or scoring.load_rubric()
    results = {}
    for key in db.all_candidate_keys(conn):
        r = score_stored(conn, key, rubric, config)
        if r:
            results[key] = r
    ranks = scoring.rank(results)
    for key, r in results.items():
        db.save_score(conn, key, r.to_dict(), ranks[key])
    return results


def run_candidates(cands: list, config: dict, secrets: dict, refresh: bool = False, use_ai: bool = True,
                   client=None, factory: Optional[Callable] = None, progress: Progress = lambda m: None,
                   conn=None, rubric: Optional[dict] = None) -> RunStats:
    stats = RunStats()
    db_path, _ = _data_cfg(config)
    conn = conn or db.connect(db_path)
    files = False
    if not use_ai:
        client = None
    elif client is None:
        mode = config.get("ai", {}).get("mode", "files")
        if mode == "files":
            files = True
        else:
            try:
                from .llm import make_client
                client = make_client(secrets)
            except Exception as e:  # noqa: BLE001
                stats.errors.append(f"AI disabled: {e}")
    for c in cands:
        d = c.to_dict() if hasattr(c, "to_dict") else dict(c)
        d["key"] = c.key if hasattr(c, "key") else d["key"]
        stats.candidates += 1
        progress(f"{d['name'] or d['key']}")
        try:
            db.upsert_candidate(conn, d)
            collect_profiles(conn, d["key"], d, config, secrets, refresh, stats, factory, progress)
            fetches = db.load_fetches(conn, d["key"])
            tasks = []
            t = _resume_step(conn, d["key"], d, fetches, client, config, stats, files)
            if t:
                tasks.append(t)
            tasks += _judge_step(conn, d["key"], d, fetches, client, config, stats, files)
            if files:
                # keep an outstanding verdict task while nothing else is due; it is refreshed after scoring
                keep = tasks or [t for t in assess.pending_tasks(config, d["key"]) if t.get("task") == "verdict"]
                assess.sync_pending(config, d["key"], d.get("name") or "", keep)
                stats.pending_tasks += len(tasks)
        except Exception as e:  # noqa: BLE001  one bad candidate must not stop the run
            stats.errors.append(f"{d['key']}: {type(e).__name__}: {e}")
    rescore_conn(conn, config, rubric)
    if files:
        stats.verdict_tasks = assess.sync_verdict_tasks(conn, config)
    return stats


def run_sheet(path: str, config: dict, secrets: dict, refresh: bool = False, use_ai: bool = True, **kw) -> str:
    cands, cm = import_sheet(path)
    unmapped = [k for k in ("email", "name", "linkedin", "notice") if k not in cm["fields"]]
    head = f"Imported {len(cands)} candidates from {path}."
    if unmapped:
        head += f" WARNING: columns not found for: {', '.join(unmapped)}."
    stats = run_candidates(cands, config, secrets, refresh=refresh, use_ai=use_ai,
                           progress=kw.pop("progress", print), **kw)
    return head + "\n" + stats.summary()


def rescore_all(config: dict) -> str:
    conn = db.connect(config["general"]["db_path"])
    results = rescore_conn(conn, config)
    return f"Rescored {len(results)} candidates from stored data (no scraping, no AI calls)."
