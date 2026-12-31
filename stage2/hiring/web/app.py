"""FastAPI web app: shortlist board, candidate panel, add candidates, how we score, settings.

Run:  python -m hiring web            (http://127.0.0.1:8600)
      HIRING_DB=data/demo.db python -m hiring web --port 8601
Server-rendered Jinja2 pages plus a little vanilla JS (static/app.js) for decisions, the panel and progress.
All data, scoring, pipeline, rubric and settings come from the existing hiring modules.
"""
from __future__ import annotations

import os
import re
import shutil
import threading
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional
from urllib.parse import quote

from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

from .. import board, db, mailer, pipeline, scoring, settings as S, sheet as sheet_mod, transfer
from ..config import home as hiring_home, load_config, load_secrets
from . import forms

HERE = Path(__file__).parent
PLATFORM_NAMES = scoring.PLATFORM_NAMES
FREE_TEXT = {"linkedin": "uses a spare LinkedIn account", "instagram": "uses a spare Instagram account",
             "x": "uses spare X accounts", "youtube": "Free: Google's official API, always used"}


@dataclass
class Job:
    id: str
    total: int
    done: int = 0
    state: str = "running"            # running / finished / failed
    lines: list = field(default_factory=list)
    message: str = ""

    def to_dict(self) -> dict:
        return {"id": self.id, "total": self.total, "done": self.done, "state": self.state,
                "lines": self.lines[-6:], "message": self.message}


def create_app(db_path: Optional[str] = None, data_dir: Optional[str] = None, config_path: Optional[str] = None,
               rubric_path: Optional[str] = None, config_file: Optional[Path] = None,
               secrets_file: Optional[Path] = None, runner=None, email_template_file: Optional[Path] = None,
               email_delay: float = 1.0, import_max_bytes: int = transfer.MAX_UPLOAD,
               import_max_unpacked: int = transfer.MAX_UNPACKED) -> FastAPI:
    """db_path / data_dir / rubric_path / config_file / secrets_file let tests point at temporary files.
    runner(cands, config, refresh, use_ai, progress) replaces pipeline.run_candidates (tests).
    email_template_file is the congratulations template; email_delay the pause between emails in seconds."""
    app = FastAPI(title="Grade Capital hiring", docs_url=None, redoc_url=None)
    # Behind the Next.js app every URL carries a prefix ("/s2"); the proxy strips it before forwarding, so routes
    # stay unprefixed and only the URLs we hand out (links, forms, redirects, fetches) get it. "" = standalone.
    base = os.environ.get("HIRING_BASE_PATH", "").strip().strip("/")
    P = f"/{base}" if base else ""
    app.mount("/static", StaticFiles(directory=HERE / "static"), name="static")
    tpl = Jinja2Templates(directory=HERE / "templates")
    tpl.env.filters["pts"] = lambda x: f"{x:.1f}".rstrip("0").rstrip(".") if x is not None else "–"
    tpl.env.filters["score"] = lambda x: f"{x:.0f}" if x is not None else "–"
    tpl.env.filters["urlq"] = lambda s: quote(str(s), safe="")
    tpl.env.globals["P"] = P
    jobs: dict[str, Job] = {}
    lock = threading.Lock()

    def cfg() -> dict:
        c = load_config(config_file or config_path)
        if db_path:
            c["general"]["db_path"] = db_path
        if data_dir:
            c["general"]["data_dir"] = data_dir
        return c

    def conn():
        return db.connect(cfg()["general"]["db_path"])

    def rubric() -> dict:
        return scoring.load_rubric(rubric_path)

    def reviewer_of(request: Request) -> str:
        """The signed-in HR person, from the proxy's X-HR-Reviewer header, trusted only from the same machine."""
        host = request.client.host if request.client else ""
        return (request.headers.get("x-hr-reviewer") or "").strip() if host in ("127.0.0.1", "::1") else ""

    def page(request: Request, name: str, nav: str, **ctx) -> HTMLResponse:
        return tpl.TemplateResponse(request, name, {"nav": nav, "embedded": bool(P), "reviewer": reviewer_of(request),
                                                    **ctx})

    # ---------------------------------------------------------------- board + panel
    @app.get("/", response_class=HTMLResponse)
    def home(request: Request, tab: str = "all"):
        c = conn()
        b = board.board(c, cfg())
        tab = tab if tab in dict(board.TABS) else "all"
        return page(request, "board.html", "candidates", b=b, tabs=board.TABS, tab=tab,
                    running=any(j.state == "running" for j in jobs.values()))

    @app.get("/shortlisted", response_class=HTMLResponse)
    def shortlisted_page(request: Request):
        s = board.shortlisted(conn(), cfg())
        return page(request, "shortlisted.html", "shortlisted", s=s, password_ok=bool(password()),
                    sender=f"{template()['sender_name']} <{template()['sender_address']}>")

    @app.get("/panel", response_class=HTMLResponse)
    def panel(request: Request, key: str):
        p = board.panel(conn(), key, cfg(), rubric())
        if p is None:
            return HTMLResponse("<p class='panel-missing'>This candidate is no longer in the list.</p>", 404)
        return tpl.TemplateResponse(request, "_panel.html", {"p": p, "labels": board.STATUS_LABEL})

    @app.post("/api/decision")
    async def decision(request: Request):
        body = await request.json()
        key, status = body.get("key"), body.get("status") or None
        c = conn()
        if db.candidate_row(c, key or "") is None:
            return JSONResponse({"ok": False, "error": "Unknown candidate."}, 404)
        try:
            if body.get("auto"):               # undo on a candidate the score rule had rejected
                db.clear_to_auto(c, key)
            else:
                db.set_decision(c, key, status)
        except ValueError as e:
            return JSONResponse({"ok": False, "error": str(e)}, 400)
        now = db.get_decision(c, key)
        return {"ok": True, "status": now["status"], "auto": now["auto"], "counts": board.status_counts(c)}

    @app.post("/api/note")
    async def note(request: Request):
        body = await request.json()
        c = conn()
        if db.candidate_row(c, body.get("key") or "") is None:
            return JSONResponse({"ok": False, "error": "Unknown candidate."}, 404)
        db.set_note(c, body["key"], str(body.get("note") or "")[:2000])
        return {"ok": True}

    @app.get("/export.csv")
    def export(status: str = "shortlisted"):
        wanted = None if status == "all" else {s for s in status.split(",") if s}
        data = board.export_csv(conn(), cfg(), wanted)
        name = "candidates.csv" if wanted is None else f"{'_'.join(sorted(wanted))}.csv"
        return Response(data, media_type="text/csv",
                        headers={"Content-Disposition": f'attachment; filename="{name}"'})

    @app.get("/table", response_class=HTMLResponse)
    def table(request: Request):
        rows = board.table_rows(conn(), cfg())
        return page(request, "table.html", "table", rows=rows, cols=board.TABLE_COLUMNS,
                    shortlisted=sum(1 for r in rows if r["decision"]["raw"] == "Shortlisted"))

    @app.get("/table.csv")
    def table_csv():
        return Response(board.table_csv(conn(), cfg()), media_type="text/csv",
                        headers={"Content-Disposition": 'attachment; filename="candidates_table.csv"'})

    @app.get("/resume")
    def resume(key: str):
        c = db.candidate_row(conn(), key)
        src = (c or {}).get("resume") or ""
        if re.match(r"https?://", src):
            return RedirectResponse(src)
        p = Path(src)
        p = db.resolve(p)
        if src and not p.is_file():
            # After a move to another machine the stored path (e.g. D:\social-hiring\resumes\x.pdf) is gone:
            # look for the same file name in this server's resumes folder.
            name = re.split(r"[\\/]", src)[-1]
            alt = transfer.resumes_dir(cfg()) / name
            if name and alt.is_file():
                p = alt
        if src and p.is_file():
            return FileResponse(p, filename=p.name)
        text = (c or {}).get("resume_text")
        if text:
            return Response(text, media_type="text/plain; charset=utf-8")
        return HTMLResponse("No resume file is available for this candidate.", 404)

    @app.get("/api/summary")
    def summary(email: str = ""):
        """Stage 2 numbers for one candidate (matched by e-mail, any letter case), for the combined candidate page.
        Same functions and numbers as the board card."""
        want = email.strip().lower()
        out = {"found": False, "key": None, "name": None, "email": None, "total": None, "max": 100, "parts": [],
               "summary": None, "flags": [], "decision": None, "emailed_at": None, "link": None}
        c = conn()
        row = c.execute("SELECT key FROM candidates WHERE lower(trim(email)) = ? ORDER BY created_at LIMIT 1",
                        (want,)).fetchone() if want else None
        card = board.card(c, row["key"], db.all_decisions(c), cfg()["general"]["window_days"]) if row else None
        if card is None:
            return out
        sent = (db.email_states(c).get(card["key"]) or {}).get("sent")
        cand = db.candidate_row(c, card["key"])
        return {**out, "found": True, "key": card["key"], "name": card["name"], "email": (cand["email"] or "").strip(),
                "total": card["total"],
                "parts": [{"label": b["label"], "score": b["points"], "max": b["max"]} for b in card["bars"]],
                "summary": card["verdict"], "flags": card["warnings"], "decision": card["status"],
                "emailed_at": sent["sent_at"] if sent else None, "link": f"{P}/?c={quote(card['key'], safe='')}"}

    @app.get("/api/candidates")
    def candidates(q: str = ""):
        """Every candidate in board order (same cards as the board and /api/summary), optionally filtered by
        name or e-mail (?q=, any letter case)."""
        c = conn()
        want = q.strip().lower()
        who = {r["key"]: r for r in c.execute("SELECT key, name, email FROM candidates")}
        out = []
        for card in board.board(c, cfg())["cards"]:
            r = who.get(card["key"])
            name = ((r["name"] if r else None) or "").strip() or None
            email = ((r["email"] if r else None) or "").strip() or None
            if want and want not in (name or "").lower() and want not in (email or "").lower():
                continue
            out.append({"key": card["key"], "name": name, "email": email, "rank": card["rank"],
                        "total": card["total"], "max": 100, "eligible": card["eligible"], "decision": card["status"],
                        "summary": card["verdict"] or None, "flags": card["warnings"],
                        "link": f"{P}/?c={quote(card['key'], safe='')}"})
        return {"candidates": out}

    # ---------------------------------------------------------------- move data to this server
    import_lock = threading.Lock()

    def import_result(request: Request, ok: bool, status: int, **data):
        """Browsers get a redirect back to Settings; API callers asking for JSON get JSON."""
        if "application/json" in request.headers.get("accept", ""):
            return JSONResponse({"ok": ok, **data}, status)
        if ok:
            return RedirectResponse(f"{P}/settings?imported={data['candidates']}&resumes={data['resumes']}"
                                    f"&kept={data.get('kept_decisions', 0)}"
                                    "#move-data", 303)
        return RedirectResponse(f"{P}/settings?error={quote(data['error'])}#move-data", 303)

    # No auth of its own, like the rest of Stage 2: when merged, the Next.js proxy only lets a signed-in HR user in
    # and Python listens on 127.0.0.1. Standalone (port 8600) it is as open as the other pages.
    @app.post("/api/import")
    def import_data(request: Request, file: Optional[UploadFile] = File(None), confirm: str = Form("")):
        def fail(msg: str, status: int = 400):
            return import_result(request, False, status, error=msg)

        if not import_lock.acquire(blocking=False):
            return fail("Another import is already running.", 409)
        try:
            if not confirm:
                return fail("Tick the box to confirm that the Stage 2 data on this server is replaced.")
            if file is None or not file.filename:
                return fail("Choose the zip file made by 'python -m hiring bundle'.")
            try:
                declared = int(request.headers.get("content-length") or 0)
            except ValueError:
                declared = 0
            file.file.seek(0, 2)
            size = file.file.tell()
            file.file.seek(0)
            if max(size, declared) > import_max_bytes:
                return fail(f"The file is larger than the {import_max_bytes // (1024 * 1024)} MB limit.", 413)
            if any(j.state == "running" for j in jobs.values()):
                return fail("A background run is in progress. Wait for it to finish, then import.", 409)
            config = cfg()
            tmp = hiring_home() / f".import-tmp-{uuid.uuid4().hex[:8]}"
            try:
                manifest = transfer.extract_bundle(file.file, tmp, import_max_unpacked)
                if not (tmp / "hiring.db").exists():
                    # A resumes part ('bundle --parts'): add the resumes, leave every other file as it is.
                    with lock:
                        added = transfer.add_resumes(tmp / "resumes", transfer.resumes_dir(config))
                    if "application/json" in request.headers.get("accept", ""):
                        return JSONResponse({"ok": True, "added_resumes": added}, 200)
                    return RedirectResponse(f"{P}/settings?added_resumes={added}#move-data", 303)
                n = transfer.validate_db(tmp / "hiring.db")
                tomls = {"config.toml": config_file or hiring_home() / "config.toml",
                         "rubric.toml": Path(rubric_path) if rubric_path else hiring_home() / "rubric.toml",
                         "email_template.toml": email_template_file or hiring_home() / "email_template.toml"}
                stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
                with lock:      # no pipeline run can start while the files are swapped
                    if any(j.state == "running" for j in jobs.values()):
                        return fail("A background run is in progress. Wait for it to finish, then import.", 409)
                    # HR's decisions, notes and email log on this server win over the bundle's (see keep_hr_work).
                    kept = transfer.keep_hr_work(db.resolve(config["general"]["db_path"]), tmp / "hiring.db")
                    # Every request opens its own sqlite connection (conn() above) and drops it when done, so after
                    # the swap the next request simply opens the new file; swap_in also runs gc to close strays.
                    transfer.swap_in(tmp, db.resolve(config["general"]["db_path"]), transfer.resumes_dir(config),
                                     tomls, hiring_home() / "backups" / f"import-{stamp}")
            except transfer.ImportError_ as e:
                return fail(str(e))
            except Exception as e:  # noqa: BLE001
                return fail(f"The import failed and the old data was put back: {e}", 500)
            finally:
                shutil.rmtree(tmp, ignore_errors=True)
            return import_result(request, True, 200, candidates=n, resumes=int(manifest.get("resumes") or 0),
                                 kept_decisions=kept["decisions"])
        finally:
            import_lock.release()

    # ---------------------------------------------------------------- add candidates
    @app.get("/add", response_class=HTMLResponse)
    def add(request: Request):
        running = next((j for j in jobs.values() if j.state == "running"), None)
        return page(request, "add.html", "add", running=running.to_dict() if running else None,
                    ai_mode=cfg().get("ai", {}).get("mode", "files"))

    @app.post("/api/preview")
    async def preview(file: UploadFile = File(...)):
        name = Path(file.filename or "sheet.csv").name
        if not name.lower().endswith((".csv", ".xlsx")):
            return JSONResponse({"ok": False, "error": "Choose a CSV or XLSX file."}, 400)
        dest = db.resolve(cfg()["general"]["data_dir"]) / "uploads"
        dest.mkdir(parents=True, exist_ok=True)
        path = dest / name
        path.write_bytes(await file.read())
        try:
            cands, cm = sheet_mod.import_sheet(path)
        except Exception as e:  # noqa: BLE001
            return JSONResponse({"ok": False, "error": f"This file could not be read: {e}"}, 400)
        known = set(db.all_candidate_keys(conn()))
        missing = [{"email": "email", "name": "name", "linkedin": "LinkedIn link",
                    "notice": "notice period"}[k] for k in ("email", "name", "linkedin", "notice")
                   if k not in cm["fields"]]
        return {"ok": True, "file": name, "count": len(cands),
                "new": sum(1 for x in cands if x.key not in known),
                "people": [{"name": x.name or x.email or x.phone, "location": x.location,
                            "existing": x.key in known} for x in cands],
                "missing_columns": missing}

    @app.post("/api/run")
    async def run(file: str = Form(...), refresh: bool = Form(False), use_ai: bool = Form(True)):
        with lock:
            if any(j.state == "running" for j in jobs.values()):
                return JSONResponse({"ok": False, "error": "A run is already in progress."}, 409)
            config = cfg()
            path = db.resolve(config["general"]["data_dir"]) / "uploads" / Path(file).name
            if not path.is_file():
                return JSONResponse({"ok": False, "error": "Upload the file again."}, 400)
            cands, _ = sheet_mod.import_sheet(path)
            job = Job(id=uuid.uuid4().hex[:10], total=len(cands))
            jobs[job.id] = job
        threading.Thread(target=_run_job, args=(job, cands, config, refresh, use_ai, runner), daemon=True).start()
        return {"ok": True, "job": job.to_dict()}

    @app.get("/api/jobs/{job_id}")
    def job_status(job_id: str):
        j = jobs.get(job_id)
        return j.to_dict() if j else JSONResponse({"error": "unknown job"}, 404)

    # ---------------------------------------------------------------- how we score
    @app.get("/scoring", response_class=HTMLResponse)
    def how(request: Request, saved: Optional[int] = None, error: str = ""):
        r = rubric()
        return page(request, "scoring.html", "scoring", r=r, overview=_overview(r), form=forms.fields(r),
                    saved=saved, error=error, warnings=scoring.rubric_warnings(r),
                    auto_reject=db.AUTO_REJECT_BELOW)

    @app.post("/scoring")
    async def save_scoring(request: Request):
        form = await request.form()
        try:
            new = forms.from_form(rubric(), form)
            scoring.save_rubric(new, rubric_path)
        except ValueError as e:
            return RedirectResponse(f"{P}/scoring?error={quote(str(e))}#edit", 303)
        n = len(pipeline.rescore_conn(conn(), cfg(), new))
        return RedirectResponse(f"{P}/scoring?saved={n}", 303)

    # ---------------------------------------------------------------- congratulations emails
    def template() -> dict:
        return mailer.load_template(email_template_file)

    def password() -> str:
        return S.saved_email_password(secrets_file)

    def preview_payload(c, keys: list, again: bool) -> dict:
        if not keys:
            keys = mailer.shortlisted_keys(c)
        p = mailer.plan(c, keys, again)
        out = {"ok": True, "password_ok": bool(password()), "again": again,
               "recipients": p["recipients"], "skipped": p["skipped"],
               "sender": f"{template()['sender_name']} <{template()['sender_address']}>"}
        if not out["password_ok"]:
            out["message"] = mailer.NO_PASSWORD
        if p["recipients"]:
            r = mailer.render(template(), p["recipients"][0]["name"])
            web = mailer.render(template(), p["recipients"][0]["name"], logo_src=P + LOGO_URL)
            out["example"] = {"to": p["recipients"][0]["email"], "name": p["recipients"][0]["name"],
                              "subject": r.subject, "body": r.text, "html": web.html}
        return out

    @app.post("/api/email/preview")
    async def email_preview(request: Request):
        body = await request.json()
        keys = [str(k) for k in (body.get("keys") or [])]
        return preview_payload(conn(), keys, bool(body.get("again")))

    @app.post("/api/email/send")
    def email_send(body: dict):
        if not password():
            return JSONResponse({"ok": False, "error": mailer.NO_PASSWORD}, 400)
        keys = [str(k) for k in (body.get("keys") or [])]
        if not keys:
            return JSONResponse({"ok": False, "error": "No one was chosen."}, 400)
        res = mailer.send_to_candidates(conn(), keys, template(), password(), bool(body.get("again")),
                                        delay=email_delay)
        return {"ok": True, **res}

    @app.post("/api/email/test")
    def email_test(body: dict):
        tpl = {**template(), **{k: str(body[k]) for k in ("subject", "body", "sender_name", "sender_address",
                                                          *mailer.SIG_FIELDS) if k in body}}
        pw = "".join(str(body.get("password") or "").split()) or password()
        try:
            r = mailer.send_test(str(body.get("to") or ""), tpl, pw)
        except ValueError as e:
            return JSONResponse({"ok": False, "error": str(e)}, 400)
        except Exception as e:  # noqa: BLE001
            return JSONResponse({"ok": False, "error": mailer.friendly_error(e)}, 502)
        return {"ok": True, "message": f"Test email sent to {str(body.get('to')).strip()}.", "subject": r.subject}

    @app.post("/settings/email")
    async def save_email_settings(request: Request):
        form = await request.form()
        try:
            mailer.save_template({"subject": str(form.get("subject") or ""), "body": str(form.get("body") or ""),
                                  "sender_name": str(form.get("sender_name") or ""),
                                  "sender_address": str(form.get("sender_address") or ""),
                                  "role": template()["role"],
                                  **{k: str(form.get(k) or "") for k in mailer.SIG_FIELDS}}, email_template_file)
            if str(form.get("app_password") or "").strip():
                S.set_email_password(str(form["app_password"]), secrets_file)
        except ValueError as e:
            return RedirectResponse(f"{P}/settings?error={quote(str(e))}#email", 303)
        return RedirectResponse(f"{P}/settings?msg={quote('Email settings saved.')}#email", 303)

    # ---------------------------------------------------------------- settings
    @app.get("/settings", response_class=HTMLResponse)
    def settings_page(request: Request, msg: str = "", error: str = "", imported: Optional[int] = None,
                      resumes: Optional[int] = None, kept: Optional[int] = None,
                      added_resumes: Optional[int] = None):
        c = cfg()
        rows = []
        for p in ("linkedin", "instagram", "x", "youtube"):
            choice = S.collector_choice(c, p)
            rows.append({"key": p, "name": PLATFORM_NAMES[p], "choice": choice,
                         "free": FREE_TEXT.get(p, ""), "current": c["collectors"].get(p, "")})
        return page(request, "settings.html", "settings", rows=rows,
                    have_token=bool(S.saved_token(secrets_file)), msg=msg, error=error,
                    imported=imported, imported_resumes=resumes, imported_kept=kept, added_resumes=added_resumes, max_mb=import_max_bytes // (1024 * 1024),
                    email=template(), have_email_password=bool(password()),
                    email_sample=mailer.render(template(), mailer.SAMPLE["name"], logo_src=P + LOGO_URL))

    @app.get(LOGO_URL)
    def signature_logo():
        if not mailer.LOGO_PATH.exists():
            return Response(status_code=404)
        return FileResponse(mailer.LOGO_PATH, media_type="image/png")

    @app.post("/settings")
    async def save_settings(request: Request):
        form = await request.form()
        choices = {p: form.get(p) for p in S.FREE if form.get(p) in S.CHOICES}
        try:
            S.set_collectors(choices, str(form.get("token") or "") or None, config_path=config_file,
                             secrets_path=secrets_file)
        except ValueError as e:
            return RedirectResponse(f"{P}/settings?error={quote(str(e))}", 303)
        paid = [PLATFORM_NAMES[p] for p, ch in choices.items() if ch == "apify"]
        msg = "Saved. " + (f"Apify reads {' and '.join(paid)}." if paid else "Every platform uses the free readers.")
        return RedirectResponse(f"{P}/settings?msg={quote(msg)}", 303)

    return app


LOGO_URL = "/email/logo.png"


def _overview(r: dict) -> dict:
    """Numbers for the 'How we score' card."""
    li = sum(v for v in r["linkedin"].values() if isinstance(v, (int, float)))
    ig = sum(v for v in r["instagram"].values() if isinstance(v, (int, float)))
    w, res, pr = r["weights"], r["resume"], r["practical"]
    notice = [("Immediate" if d == 0 else f"Up to {d} days", p) for d, p in zip(pr["notice_max_days"],
                                                                                 pr["notice_points"])]
    notice.append((f"More than {pr['notice_max_days'][-1]} days", pr["notice_over"]))
    lf = r["flags"]["lacks_finance"]
    return {
        "parts": [
            {"key": "resume", "name": "Resume", "points": w["resume"],
             "what": f"Finance experience {res['finance']:g}, proven results with numbers {res['numbers']:g}, "
                     f"AI skills {res['ai']:g}. Claude reads the resume and rates each from 1 to 5."},
            {"key": "linkedin", "name": "LinkedIn", "points": li,
             "what": "How often they post, how much people engage, their reach, and whether the content is "
                     "good and about finance."},
            {"key": "instagram", "name": "Instagram", "points": ig,
             "what": "The same measures as LinkedIn, on Instagram."},
            {"key": "notice", "name": "Notice period", "points": w["practical"],
             "what": "The sooner they can join, the more points."}],
        "total": w["resume"] + li + ig + w["practical"], "cap": w["total_cap"],
        "bonus_x": r["bonus"]["x_max"], "bonus_yt": r["bonus"]["youtube_max"],
        "linkedin_required": r["missing"].get("linkedin") == "ineligible",
        "instagram_required": r["missing"].get("instagram") == "ineligible",
        "notice": notice,
        "lacks_finance": {"share": round(lf["social_min_share"] * 100), "finance_max": lf["finance_max"],
                          "relevance_max": lf["relevance_low_max"]},
    }


def _run_job(job: Job, cands: list, config: dict, refresh: bool, use_ai: bool, runner) -> None:
    def progress(msg: str) -> None:
        if not msg.startswith(" "):
            job.done = min(job.done + 1, job.total)
            job.lines.append(f"Checking {msg} ({job.done} of {job.total})")
            return
        m = re.match(r"\s+scraping (\w+): (\S+)", msg)
        if m:
            job.lines.append(f"Reading {PLATFORM_NAMES.get(m.group(1), m.group(1))} profile @{m.group(2)}")
        elif "failed" in msg:
            plat = msg.strip(" !").split(" ", 1)[0]
            job.lines.append(f"{PLATFORM_NAMES.get(plat, plat)} could not be read")

    try:
        c = db.connect(config["general"]["db_path"])
        before = set(db.all_candidate_keys(c))
        if runner:
            stats = runner(cands, config, refresh, use_ai, progress)
        else:
            stats = pipeline.run_candidates(cands, config, load_secrets(), refresh=refresh, use_ai=use_ai,
                                            progress=progress)
        keys = [x.key for x in cands]
        added = sum(1 for k in keys if k not in before)
        waiting = 0
        for k in keys:
            sc = db.load_score(c, k)
            if sc and any(f["code"] == "ai_pending" for f in sc["flags"]):
                waiting += 1
        job.done = job.total
        job.message = run_message(added, len(keys) - added, waiting, getattr(stats, "failed_fetches", 0),
                                  len(getattr(stats, "errors", []) or []))
        job.state = "finished"
    except Exception as e:  # noqa: BLE001
        job.state = "failed"
        job.message = f"The run stopped: {e}"


def run_message(added: int, updated: int, waiting: int, failed_profiles: int = 0, problems: int = 0) -> str:
    def n(x, one, many):
        return f"{x} {one if x == 1 else many}"
    parts = [f"{n(added, 'candidate', 'candidates')} added."]
    if updated:
        parts.append(f"{n(updated, 'candidate was', 'candidates were')} already here and updated.")
    if waiting:
        parts.append(f"{waiting} {'is' if waiting == 1 else 'are'} waiting for Claude's assessment.")
    if failed_profiles:
        parts.append(f"{n(failed_profiles, 'profile', 'profiles')} could not be read.")
    if problems:
        parts.append(f"{n(problems, 'candidate', 'candidates')} had a problem; see the terminal for details.")
    return " ".join(parts)
