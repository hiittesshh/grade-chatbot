"""File-based AI assessment: write task files for Claude Code, ingest its answers.

assess/pending/<key>.json   written by `run`: one file per candidate, a list of tasks
assess/done/<key>.json      written by the assessor: {"tasks":[{"task","input_hash","answer"}]}
assess/archive/             processed answer files
Answers go through the same validation as API replies (resume.validate, content.parse_judgement).
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path

from . import content, db, resume as resume_mod, scoring, verdict as verdict_mod

MODEL_NAME = "claude-code"
JUDGED_PLATFORMS = ("linkedin", "instagram")
PENDING_MARKER = {"pending": True, "error": scoring.AWAITING_AI}

RESUME_SCHEMA = {c: {"score": "int 1-5", "reason": "one sentence with a verbatim quote from the resume in double quotes"}
                 for c in resume_mod.CRITERIA}


def assess_dir(config: dict) -> Path:
    return db.resolve(config.get("ai", {}).get("assess_dir", "assess"))


def safe_name(key: str) -> str:
    return re.sub(r"[^A-Za-z0-9._@+-]", "_", key)


def _dirs(config: dict) -> tuple[Path, Path, Path]:
    base = assess_dir(config)
    return base / "pending", base / "done", base / "archive"


# ------------------------------------------------------------------ building tasks
def resume_task(text: str, evidence: str, input_hash: str, max_chars: int = 15000) -> dict:
    return {"task": "resume", "input_hash": input_hash, "instructions": resume_mod.SYSTEM,
            "inputs": {"resume_text": text[:max_chars], "company_account_evidence": evidence},
            "answer_schema": RESUME_SCHEMA}


def content_task(platform: str, posts: list, input_hash: str, name: str = "", description: str = "",
                 handle: str = "", bio: str = "") -> dict:
    shown = posts[:content.MAX_POSTS]
    return {"task": f"content:{platform}", "input_hash": input_hash, "instructions": content.SYSTEM,
            "inputs": {"platform": platform, "candidate_name": name, "account_handle": handle,
                       "social_description": description, "account_bio": bio,
                       "post_count": len(shown), "posts": content.posts_body(posts)},
            "answer_schema": content.ANSWER_SCHEMA}


def verdict_task(summary: dict, input_hash: str) -> dict:
    return {"task": "verdict", "input_hash": input_hash, "instructions": verdict_mod.SYSTEM,
            "inputs": {"score_summary": summary}, "answer_schema": verdict_mod.ANSWER_SCHEMA}


def _window(config: dict) -> int:
    return config.get("general", {}).get("window_days", 90)


def pending_tasks(config: dict, key: str) -> list[dict]:
    """Tasks currently in assess/pending/<key>.json (empty if none or unreadable)."""
    pend, _, _ = _dirs(config)
    path = pend / (safe_name(key) + ".json")
    try:
        return list(json.loads(path.read_text(encoding="utf-8")).get("tasks", []))
    except (OSError, ValueError, AttributeError):
        return []


def sync_verdict_tasks(conn, config: dict) -> int:
    """Give every scored candidate with no other AI task outstanding a "verdict" task, unless Claude's stored
    verdict already matches the current score summary. Returns the number of verdict tasks now pending."""
    n = 0
    for key in db.all_candidate_keys(conn):
        sc = db.load_score(conn, key)
        if sc is None or any(f["code"] == "ai_pending" for f in sc["flags"]):
            continue
        others = [t for t in pending_tasks(config, key) if t.get("task") != "verdict"]
        if others:
            continue
        v = verdict_mod.for_candidate(conn, key, _window(config))
        cand = db.candidate_row(conn, key)
        if v["source"] == "claude":
            sync_pending(config, key, cand.get("name") or "", [])
            continue
        sync_pending(config, key, cand.get("name") or "", [verdict_task(v["summary"], v["input_hash"])])
        n += 1
    return n


def sync_pending(config: dict, key: str, name: str, tasks: list[dict]) -> bool:
    """Make assess/pending/<key>.json hold exactly `tasks`. Unchanged hashes -> file untouched.
    Returns True if the file exists afterwards."""
    pend, _, _ = _dirs(config)
    path = pend / (safe_name(key) + ".json")
    if not tasks:
        path.unlink(missing_ok=True)
        return False
    sig = sorted((t["task"], t["input_hash"]) for t in tasks)
    if path.exists():
        try:
            old = json.loads(path.read_text(encoding="utf-8"))
            if sorted((t["task"], t["input_hash"]) for t in old.get("tasks", [])) == sig:
                return True
        except (ValueError, KeyError, TypeError):
            pass
    pend.mkdir(parents=True, exist_ok=True)
    doc = {"candidate_key": key, "candidate_name": name,
           "how_to_answer": f"Write assess/done/{path.name} as "
                            '{"tasks":[{"task": <task>, "input_hash": <input_hash, copied unchanged>, "answer": {...}}]}'
                            " with one entry per task, each answer matching that task's answer_schema.",
           "tasks": tasks}
    path.write_text(json.dumps(doc, indent=2, ensure_ascii=False), encoding="utf-8")
    return True


def list_pending(config: dict) -> list[dict]:
    pend, _, _ = _dirs(config)
    out = []
    for p in sorted(pend.glob("*.json")) if pend.exists() else []:
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
            out.append({"key": d.get("candidate_key", p.stem), "name": d.get("candidate_name", ""),
                        "tasks": [t["task"] for t in d.get("tasks", [])], "path": str(p)})
        except (ValueError, KeyError, TypeError):
            out.append({"key": p.stem, "name": "", "tasks": ["UNREADABLE"], "path": str(p)})
    return out


def pending_report(config: dict) -> str:
    items = list_pending(config)
    if not items:
        return "Nothing awaiting AI assessment."
    lines = [f"{len(items)} candidate(s) awaiting AI assessment:"]
    for i in items:
        lines.append(f"  {i['name'] or i['key']} ({i['key']}): {', '.join(i['tasks'])}\n    {i['path']}")
    lines.append("Write answers to " + str(_dirs(config)[1]) + ", then run: python -m hiring ingest")
    return "\n".join(lines)


# ------------------------------------------------------------------ ingest
@dataclass
class IngestReport:
    accepted: list[tuple[str, str]] = field(default_factory=list)          # (key, task)
    rejected: list[tuple[str, str, str]] = field(default_factory=list)     # (file, task, reason)
    still_pending: list[dict] = field(default_factory=list)
    rescored: int = 0
    verdict_tasks: int = 0

    def summary(self) -> str:
        L = [f"Accepted: {len(self.accepted)}"]
        L += [f"  + {k}  {t}" for k, t in self.accepted]
        L.append(f"Rejected: {len(self.rejected)}")
        L += [f"  - {f}  {t}: {r}" for f, t, r in self.rejected]
        L.append(f"Still pending: {len(self.still_pending)} candidate(s)")
        L += [f"  . {p['key']}: {', '.join(p['tasks'])}  ({p['path']})" for p in self.still_pending]
        L.append(f"Rescored {self.rescored} candidates.")
        if self.verdict_tasks:
            L.append(f"{self.verdict_tasks} verdict task(s) now pending (written once a candidate's other AI tasks "
                     "are answered): assess them, then run ingest again.")
        if self.rejected:
            L.append("Rejected answers stay in assess/done/ with a .error.txt beside them: fix and run ingest again.")
        return "\n".join(L)


def _resolve_key(conn, doc: dict, stem: str) -> str | None:
    keys = db.all_candidate_keys(conn)
    k = doc.get("candidate_key")
    if k in keys:
        return k
    return next((x for x in keys if safe_name(x) == stem), None)


def _apply(conn, config: dict, key: str, task: str, input_hash: str, answer) -> None:
    """Validate and store one answer; raises ValueError with the reason."""
    if not isinstance(answer, dict):
        raise ValueError("answer must be a JSON object")
    if task == "resume":
        stored = db.get_resume_eval(conn, key)
        if not stored:
            raise ValueError("no assessment is awaited for this task (run the pipeline first)")
        if stored[0] != input_hash:
            raise ValueError("stale: the inputs changed since this task was written (input_hash mismatch); "
                             "use the current pending file")
        cand = db.candidate_row(conn, key)
        evidence = scoring.company_evidence_text(cand, db.load_fetches(conn, key))
        scores = resume_mod.validate(answer, (cand.get("resume_text") or "") + "\n" + evidence)
        db.save_resume_eval(conn, key, stored[0],
                            resume_mod.ResumeEval(ok=True, scores=scores, model=MODEL_NAME).to_dict())
    elif task.startswith("content:"):
        plat = task.split(":", 1)[1]
        if plat not in JUDGED_PLATFORMS:
            raise ValueError(f"unknown platform in task {task!r}")
        stored = db.get_judgements(conn, key).get(plat)
        if not stored:
            raise ValueError("no assessment is awaited for this task (run the pipeline first)")
        if stored[0] != input_hash:
            raise ValueError("stale: the inputs changed since this task was written (input_hash mismatch); "
                             "use the current pending file")
        res = db.load_fetches(conn, key).get(plat)
        n = min(len(res.posts), content.MAX_POSTS) if res and res.posts else None
        j = content.parse_judgement(answer, n, require_account=True)
        db.save_judgement(conn, key, plat, stored[0], {**j, "model": MODEL_NAME})
    elif task == "verdict":
        sc = db.load_score(conn, key)
        if sc is None:
            raise ValueError("candidate is not scored yet (run the pipeline first)")
        if any(f["code"] == "ai_pending" for f in sc["flags"]):
            raise ValueError("the candidate's other AI tasks are not answered yet; answer those first")
        current = verdict_mod.for_candidate(conn, key, _window(config))
        if current["input_hash"] != input_hash:
            raise ValueError("stale: the score changed since this task was written (input_hash mismatch); "
                             "use the current pending file")
        db.save_verdict(conn, key, input_hash, {**verdict_mod.validate(answer), "model": MODEL_NAME})
    else:
        raise ValueError(f"unknown task {task!r}")


def _archive(src: Path, arch: Path, doc: dict) -> None:
    arch.mkdir(parents=True, exist_ok=True)
    dest = arch / src.name
    n = 1
    while dest.exists():
        dest = arch / f"{src.stem}.{n}{src.suffix}"
        n += 1
    dest.write_text(json.dumps(doc, indent=2, ensure_ascii=False), encoding="utf-8")


def ingest(conn, config: dict, rubric: dict | None = None) -> IngestReport:
    from . import pipeline
    pend, done, arch = _dirs(config)
    rep = IngestReport()
    files = sorted(done.glob("*.json")) if done.exists() else []
    for f in files:
        err = f.with_name(f.stem + ".error.txt")
        errors: list[tuple[str, str]] = []
        try:
            doc = json.loads(f.read_text(encoding="utf-8"))
            tasks = doc["tasks"]
            if not isinstance(tasks, list):
                raise ValueError("'tasks' must be a list")
        except (ValueError, KeyError, TypeError) as e:
            rep.rejected.append((f.name, "(file)", f"unreadable answer file: {type(e).__name__}: {e}"))
            err.write_text(f"(file): unreadable answer file: {e}\n", encoding="utf-8")
            continue
        key = _resolve_key(conn, doc, f.stem)
        if key is None:
            rep.rejected.append((f.name, "(file)", "no candidate matches this file name / candidate_key"))
            err.write_text("(file): no candidate matches this file name / candidate_key\n", encoding="utf-8")
            continue
        ok_tasks, bad_tasks = [], []
        for t in tasks:
            name = str(t.get("task", "?")) if isinstance(t, dict) else "?"
            try:
                if not isinstance(t, dict):
                    raise ValueError("task entry must be an object")
                _apply(conn, config, key, name, str(t.get("input_hash", "")), t.get("answer"))
                ok_tasks.append(t)
                rep.accepted.append((key, name))
            except Exception as e:  # noqa: BLE001
                bad_tasks.append(t)
                errors.append((name, f"{type(e).__name__}: {e}" if not isinstance(e, ValueError) else str(e)))
                rep.rejected.append((f.name, name, errors[-1][1]))
        if ok_tasks:
            _archive(f, arch, {**doc, "tasks": ok_tasks})
        if bad_tasks:
            f.write_text(json.dumps({**doc, "tasks": bad_tasks}, indent=2, ensure_ascii=False), encoding="utf-8")
            err.write_text("".join(f"{n}: {r}\n" for n, r in errors), encoding="utf-8")
        else:
            f.unlink()
            err.unlink(missing_ok=True)
        _drop_answered(config, key, ok_tasks)
    rep.rescored = len(pipeline.rescore_conn(conn, config, rubric))
    rep.verdict_tasks = sync_verdict_tasks(conn, config)
    rep.still_pending = list_pending(config)
    return rep


def _drop_answered(config: dict, key: str, answered: list[dict]) -> None:
    pend, _, _ = _dirs(config)
    path = pend / (safe_name(key) + ".json")
    if not answered or not path.exists():
        return
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except ValueError:
        return
    gone = {(t.get("task"), t.get("input_hash")) for t in answered}
    left = [t for t in doc.get("tasks", []) if (t["task"], t["input_hash"]) not in gone]
    if left:
        path.write_text(json.dumps({**doc, "tasks": left}, indent=2, ensure_ascii=False), encoding="utf-8")
    else:
        path.unlink()
