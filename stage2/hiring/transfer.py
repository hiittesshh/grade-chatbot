"""Move Stage 2 data between machines: `python -m hiring bundle` makes a zip, the Settings page imports it.

The zip holds hiring.db (a consistent sqlite snapshot), resumes/*.pdf|.docx, the three tomls and manifest.json
(created_at, counts, sha256 of every file). Secrets, sessions, assess files, backups and uploads are never included.
"""
from __future__ import annotations

import gc
import hashlib
import json
import re
import shutil
import sqlite3
import stat
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from . import db
from .config import home, load_config

TOMLS = ("config.toml", "rubric.toml", "email_template.toml")
RESUME_EXTS = (".pdf", ".docx")
ALLOWED = re.compile(r"^(hiring\.db|manifest\.json|config\.toml|rubric\.toml|email_template\.toml"
                     r"|resumes/[^/\\:\x00]+\.(?:pdf|docx))$", re.IGNORECASE)
MAX_UPLOAD = 300 * 1024 * 1024
MAX_UNPACKED = 1024 * 1024 * 1024


class ImportError_(Exception):
    """A problem with the uploaded bundle; the message is shown to the user as is."""


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def resumes_dir(config: dict) -> Path:
    return db.resolve(config.get("general", {}).get("resumes_dir", "resumes"))


# ---------------------------------------------------------------- bundle
def make_bundle(out: str | Path, config: Optional[dict] = None, root: Optional[Path] = None) -> dict:
    """Write the zip to `out` and return the manifest. Reads only; the database is copied with sqlite's backup API."""
    config = config or load_config()
    root = Path(root) if root else home()
    out = Path(out)
    src_db = db.resolve(config["general"]["db_path"])
    if not src_db.is_file():
        raise FileNotFoundError(f"No database at {src_db}")
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="bundle-") as tmp:
        snap = Path(tmp) / "hiring.db"
        src = sqlite3.connect(f"file:{src_db.as_posix()}?mode=ro", uri=True, timeout=30)
        dst = sqlite3.connect(snap)
        try:
            src.backup(dst)
            candidates = dst.execute("SELECT count(*) FROM candidates").fetchone()[0]
        finally:
            dst.close()
            src.close()
        files = {"hiring.db": snap}
        rdir = resumes_dir(config)
        resumes = sorted(f for f in rdir.iterdir() if f.is_file() and f.suffix.lower() in RESUME_EXTS) \
            if rdir.is_dir() else []
        for f in resumes:
            files[f"resumes/{f.name}"] = f
        for name in TOMLS:
            if (root / name).is_file():
                files[name] = root / name
        manifest = {"created_at": datetime.now(timezone.utc).isoformat(), "candidates": candidates,
                    "resumes": len(resumes), "files": {k: sha256_file(v) for k, v in files.items()}}
        tmp_out = out.with_name(out.name + ".part")
        with zipfile.ZipFile(tmp_out, "w", zipfile.ZIP_DEFLATED) as z:
            for name, path in files.items():
                z.write(path, name)
            z.writestr("manifest.json", json.dumps(manifest, indent=1))
        tmp_out.replace(out)
    return manifest


PART_MAX = 25 * 1024 * 1024


def make_parts(out_dir: str | Path, stem: str = "stage2-data", part_max: int = PART_MAX,
               config: Optional[dict] = None, root: Optional[Path] = None) -> list[tuple[Path, dict]]:
    """Like make_bundle, but split into small zips that upload quickly: part 1 holds the database and settings files,
    the next parts hold the resumes, each about `part_max` bytes at most (a single bigger resume gets a part to itself).
    Importing part 1 replaces the data and keeps the resumes already on the server; a resumes part only adds resumes.
    -> [(path, manifest)] in upload order."""
    config = config or load_config()
    root = Path(root) if root else home()
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    rdir = resumes_dir(config)
    resumes = sorted(f for f in rdir.iterdir() if f.is_file() and f.suffix.lower() in RESUME_EXTS) \
        if rdir.is_dir() else []
    groups: list[list[Path]] = []
    size = 0
    for f in resumes:
        n = f.stat().st_size
        if not groups or size + n > part_max:
            groups.append([])
            size = 0
        groups[-1].append(f)
        size += n
    total = 1 + len(groups)
    made = []
    with tempfile.TemporaryDirectory(prefix="parts-") as tmp:
        # Part 1: the database and settings files only (an empty resumes folder means "no resumes in this zip").
        data_root = Path(tmp) / "data"
        (data_root / "resumes").mkdir(parents=True)
        cfg = {**config, "general": {**config["general"], "resumes_dir": str(data_root / "resumes")}}
        out = out_dir / f"{stem}-part1of{total}-data.zip"
        m = make_bundle(out, cfg, root)
        made.append((out, m))
        for i, group in enumerate(groups, start=2):
            out = out_dir / f"{stem}-part{i}of{total}-resumes.zip"
            files = {f"resumes/{f.name}": f for f in group}
            m = {"created_at": datetime.now(timezone.utc).isoformat(), "kind": "resumes", "resumes": len(group),
                 "files": {k: sha256_file(v) for k, v in files.items()}}
            tmp_out = out.with_name(out.name + ".part")
            with zipfile.ZipFile(tmp_out, "w", zipfile.ZIP_DEFLATED) as z:
                for name, path in files.items():
                    z.write(path, name)
                z.writestr("manifest.json", json.dumps(m, indent=1))
            tmp_out.replace(out)
            made.append((out, m))
    return made


def add_resumes(src: Path, resumes_target: Path) -> int:
    """Copy every resume in `src` into the server's resumes folder (same name: replaced). Nothing else changes."""
    resumes_target.mkdir(parents=True, exist_ok=True)
    n = 0
    for f in sorted(Path(src).iterdir()) if Path(src).is_dir() else []:
        if f.is_file() and f.suffix.lower() in RESUME_EXTS:
            part = resumes_target / (f.name + ".importing")
            shutil.copyfile(f, part)
            part.replace(resumes_target / f.name)
            n += 1
    return n


# ---------------------------------------------------------------- import
def extract_bundle(zip_file, dest: Path, max_unpacked: int = MAX_UNPACKED) -> dict:
    """Check every entry, extract into `dest`, verify sha256 against manifest.json. Returns the manifest.
    Any problem raises ImportError_ and nothing outside `dest` is touched."""
    try:
        z = zipfile.ZipFile(zip_file)
    except zipfile.BadZipFile:
        raise ImportError_("This file is not a zip made by 'python -m hiring bundle'.")
    with z:
        infos = [i for i in z.infolist() if not (i.is_dir() and i.filename == "resumes/")]
        names = [i.filename for i in infos]
        if len(set(names)) != len(names):
            raise ImportError_("The zip lists the same file twice.")
        for i in infos:
            n = i.filename
            if n.startswith(("/", "\\")) or re.match(r"^[A-Za-z]:", n) or ".." in n.replace("\\", "/").split("/"):
                raise ImportError_(f"The zip has an unsafe path ({n!r}); nothing was imported.")
            if stat.S_ISLNK(i.external_attr >> 16) or i.is_dir() or not ALLOWED.match(n):
                raise ImportError_(f"The zip has an unexpected file ({n!r}); nothing was imported.")
        if sum(i.file_size for i in infos) > max_unpacked:
            raise ImportError_("The zip unpacks to more than the allowed size; nothing was imported.")
        resumes_only = "hiring.db" not in names and names and all(
            n == "manifest.json" or n.lower().startswith("resumes/") for n in names) and len(names) > 1
        if "manifest.json" not in names or ("hiring.db" not in names and not resumes_only):
            raise ImportError_("The zip is missing hiring.db or manifest.json.")
        dest.mkdir(parents=True, exist_ok=True)
        total = 0
        for i in infos:
            target = dest / i.filename
            target.parent.mkdir(parents=True, exist_ok=True)
            with z.open(i) as r, open(target, "wb") as w:
                while chunk := r.read(1 << 20):
                    total += len(chunk)
                    if total > max_unpacked:
                        raise ImportError_("The zip unpacks to more than the allowed size; nothing was imported.")
                    w.write(chunk)
    try:
        manifest = json.loads((dest / "manifest.json").read_text(encoding="utf-8"))
        listed = dict(manifest["files"])
    except (ValueError, KeyError, TypeError):
        raise ImportError_("manifest.json is not readable.")
    want = {n for n in names if n != "manifest.json"}
    if set(listed) != want:
        raise ImportError_("manifest.json does not match the files in the zip.")
    for n in sorted(want):
        if sha256_file(dest / n) != listed[n]:
            raise ImportError_(f"{n} does not match its checksum; the zip is damaged or was changed.")
    return manifest


def validate_db(path: Path) -> int:
    """Return the candidate count, or raise ImportError_."""
    try:
        c = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True)
        try:
            ok = c.execute("PRAGMA integrity_check").fetchone()[0]
            if ok != "ok":
                raise ImportError_("hiring.db in the zip is damaged (integrity check failed).")
            if not c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='candidates'").fetchone():
                raise ImportError_("hiring.db in the zip has no candidates table.")
            return c.execute("SELECT count(*) FROM candidates").fetchone()[0]
        finally:
            c.close()
    except sqlite3.DatabaseError:
        raise ImportError_("hiring.db in the zip is not a readable database.")


def keep_hr_work(server_db: Path, new_db: Path) -> dict:
    """Copy HR's work on this server into the incoming database before it is swapped in, so an import never undoes it.
    HR decides on the server, not on the computer that made the bundle, so for every candidate that is in both:
    - the server's decision row (status, note, date) replaces the bundle's;
    - emails the server logged are added to the bundle's log (each email once).
    Candidates only in the server's copy are dropped with the rest of the old data, as before.
    -> {"decisions": n kept, "emails": n added}."""
    kept = {"decisions": 0, "emails": 0}
    if not Path(server_db).exists():
        return kept
    src = sqlite3.connect(f"file:{Path(server_db).as_posix()}?mode=ro", uri=True)
    dst = sqlite3.connect(str(new_db))
    try:
        def has(c, t):
            return c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (t,)).fetchone() is not None
        if not (has(dst, "candidates") and has(dst, "decisions") and has(dst, "emails")):
            return kept
        present = {r[0] for r in dst.execute("SELECT key FROM candidates")}
        if has(src, "decisions"):
            db.add_by_hr(dst)
            # Older databases have no by_hr: there, a status means HR decided. by_hr without a status means HR sent an
            # auto-rejected candidate back to review, which has to survive the import too.
            old = "by_hr" not in {r[1] for r in src.execute("PRAGMA table_info(decisions)")}
            by = "status IS NOT NULL" if old else "by_hr"
            for key, status, note, at, by_hr in src.execute(
                    f"SELECT candidate_key, status, note, decided_at, {by} FROM decisions"):
                if key in present and (status is not None or by_hr or (note or "").strip()):
                    dst.execute("""INSERT INTO decisions (candidate_key, status, note, decided_at, by_hr) VALUES (?,?,?,?,?)
                                   ON CONFLICT(candidate_key) DO UPDATE SET status=excluded.status, note=excluded.note,
                                   decided_at=excluded.decided_at, by_hr=excluded.by_hr""", (key, status, note, at, by_hr))
                    kept["decisions"] += 1
        if has(src, "emails"):
            seen = set(dst.execute("SELECT candidate_key, to_addr, subject, sent_at FROM emails"))
            for row in src.execute("SELECT candidate_key, to_addr, subject, status, error, sent_at FROM emails ORDER BY id"):
                if row[0] in present and (row[0], row[1], row[2], row[5]) not in seen:
                    dst.execute("INSERT INTO emails (candidate_key, to_addr, subject, status, error, sent_at) "
                                "VALUES (?,?,?,?,?,?)", row)
                    kept["emails"] += 1
        dst.commit()
        return kept
    finally:
        src.close()
        dst.close()


def _install(src: Path, dst: Path) -> None:
    """Move one file or folder into place (tests replace this to simulate a failure midway)."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(src), str(dst))


def swap_in(new_root: Path, db_target: Path, resumes_target: Path, toml_targets: dict, backup_dir: Path) -> None:
    """Back up what is being replaced, then move the new files in. On any failure put everything back."""
    plan = [(new_root / "hiring.db", db_target)]
    if (new_root / "resumes").is_dir():
        plan.append((new_root / "resumes", resumes_target))
    for name, target in toml_targets.items():
        if (new_root / name).is_file():
            plan.append((new_root / name, target))
    backup_dir.mkdir(parents=True, exist_ok=True)
    moved_out: list[tuple[Path, Path]] = []      # (original place, place in the backup)
    gc.collect()                                  # close any connection a finished request left behind
    try:
        for i, (_, target) in enumerate(plan):
            for victim in ([target] + ([target.with_name(target.name + s) for s in ("-wal", "-shm", "-journal")]
                                       if target == db_target else [])):
                if victim.exists():
                    kept = backup_dir / f"{i}-{victim.name}"
                    shutil.move(str(victim), str(kept))
                    moved_out.append((victim, kept))
        for src, target in plan:
            _install(src, target)
    except BaseException:
        for _, p in plan:           # whatever was (partly) placed; the originals are all in the backup
            shutil.rmtree(p, ignore_errors=True) if p.is_dir() else p.unlink(missing_ok=True)
        for orig, kept in reversed(moved_out):
            if orig.exists():
                shutil.rmtree(orig, ignore_errors=True) if orig.is_dir() else orig.unlink(missing_ok=True)
            shutil.move(str(kept), str(orig))
        raise
