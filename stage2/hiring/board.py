"""View models for the web app: the shortlist board, the candidate panel and the shortlist CSV.

Plain language only in the main fields; technical words (source, fetched at, level) stay in `details`.
All numbers come from the stored score (scoring.py) - nothing is re-scored here.
"""
from __future__ import annotations

import csv
import io
from typing import Optional

from . import db, keywords, mailer, metrics as M, verdict as V
from .location import outside_india
from .models import site_label
from .scoring import AWAITING_AI, PLATFORM_NAMES, _platform_state

TABS = [("all", "All"), ("review", "To review"), ("shortlisted", "Shortlisted"), ("maybe", "Maybe"),
        ("rejected", "Rejected")]
STATUS_LABEL = {"shortlisted": "Shortlisted", "maybe": "Maybe", "rejected": "Rejected", None: "To review"}
PLATS = ("linkedin", "instagram", "x", "youtube")


def notice_text(c: dict) -> str:
    nd = c.get("notice_days")
    if nd is None:
        return "Notice not given"
    return "Joins immediately" if nd == 0 else f"{nd} days notice"


def nice_date(iso: Optional[str]) -> str:
    """'2026-12-18T10:36:00+00:00' -> '18 Dec 2026' ('' when missing)."""
    if not iso:
        return ""
    from datetime import datetime
    try:
        return datetime.fromisoformat(iso).strftime("%d %b %Y").lstrip("0")
    except ValueError:
        return iso[:10]


def lpa(x: Optional[float]) -> Optional[str]:
    return None if x is None else f"{x:g} LPA"


def _bars(sec: dict, resume_shared: bool = True) -> list[dict]:
    out = []
    for k, label in (("resume", "Resume"), ("linkedin", "LinkedIn"), ("instagram", "Instagram")):
        pts, mx = sec[k]
        out.append({"key": k, "label": label, "points": pts, "max": mx,
                    "status": "Resume not shared yet" if k == "resume" and not resume_shared else "",
                    "pct": 0 if not mx else max(0, min(100, round(pts / mx * 100)))})
    return out


def managed_accounts(c: dict, judgements: dict) -> list[dict]:
    """Accounts Claude judged to be run for someone else (they count fully toward the score)."""
    out = []
    for p in PLATS:
        j, spec = judgements.get(p) or {}, (c.get("profiles") or {}).get(p)
        if spec and not spec.get("is_company") and j.get("account") == "managed":
            out.append({"platform": p, "name": PLATFORM_NAMES[p], "handle": spec.get("handle") or "",
                        "url": spec.get("url") or "", "note": j.get("account_note") or ""})
    return out


def other_link(c: dict) -> Optional[dict]:
    """A non-social link the candidate shared instead of a profile: {"label": "Canva link", "url": ...}."""
    url = (c.get("other_link") or "").strip()
    if not url:
        return None
    site = site_label(url)
    return {"label": f"{site[:1].upper() + site[1:]} link", "site": site, "url": url}


def resume_shared(sc: dict) -> bool:
    return not V.resume_not_shared(sc)


def auto_note(d: dict, sc: dict, location: Optional[str] = None) -> str:
    """Why a rule rejected them ('' when it did not). Says so when a profile we could not read is part of it."""
    if not d.get("auto"):
        return ""
    if outside_india(location):
        return "Rejected automatically, outside India"
    unread = any(f["code"] == "instagram_missing" and "not checked yet" in f["text"] for f in sc["flags"])
    text = f"Rejected automatically, score below {db.AUTO_REJECT_BELOW}"
    return text + (". Instagram not read yet, so it may go up" if unread else "")


def card(conn, key: str, decisions: dict, window_days: int = 90, emails: Optional[dict] = None) -> Optional[dict]:
    c = db.candidate_row(conn, key)
    sc = db.load_score(conn, key)
    if c is None or sc is None:
        return None
    fetches = db.load_fetches(conn, key)
    v = V.for_candidate(conn, key, window_days)
    sec = V.section_points(sc)
    d = decisions.get(key) or {}
    em = mailer.describe((emails if emails is not None else db.email_states(conn)).get(key))
    return {
        "email": em, "key": key, "name": c["name"] or key, "location": c["location"] or "", "notice": notice_text(c),
        "total": sc["total"], "rank": sc["rank"], "eligible": bool(sc["eligible"]),
        "pending": any(f["code"] == "ai_pending" for f in sc["flags"]),
        "status": d.get("status"), "auto": bool(d.get("auto")), "auto_note": auto_note(d, sc, c["location"]), "verdict": v["verdict"], "verdict_source": v["source"],
        "bars": _bars(sec, resume_shared(sc)), "resume_shared": resume_shared(sc),
        "managed": managed_accounts(c, {p: j for p, (_, j) in db.get_judgements(conn, key).items()}),
        "warnings": [x for x in V.warnings(sc, c, fetches) if x.lower() not in v["verdict"].lower()][:2],
    }


def board(conn, config: dict) -> dict:
    """Everything the home page needs: cards best first (not eligible at the bottom) and tab counts."""
    w = config["general"]["window_days"]
    decisions = db.all_decisions(conn)
    emails = db.email_states(conn)
    cards = [x for x in (card(conn, k, decisions, w, emails) for k in db.all_candidate_keys(conn)) if x]
    cards.sort(key=lambda x: (not x["eligible"], -x["total"], x["name"].lower()))
    return {"cards": cards, "counts": counts(cards), "email_pending": sum(
        1 for x in cards if x["status"] == "shortlisted" and not x["email"]["sent"]), "applicants": len(db.all_candidate_keys(conn)),
            "awaiting": sum(1 for x in cards if x["pending"])}


def shortlisted(conn, config: dict) -> dict:
    """The Shortlisted page: shortlisted candidates best first, with contact details and email state."""
    b = board(conn, config)
    rows = []
    for x in (x for x in b["cards"] if x["status"] == "shortlisted"):
        c = db.candidate_row(conn, x["key"])
        addr = (c["email"] or "").strip()
        rows.append({**x, "address": addr, "phone": (c["phone"] or "").strip(),
                     "can_email": mailer.valid_address(addr)})
    return {"rows": rows, "pending": sum(1 for r in rows if not r["email"]["sent"] and r["can_email"]),
            "sent": sum(1 for r in rows if r["email"]["sent"])}


def counts(cards: list[dict]) -> dict:
    out = {t: 0 for t, _ in TABS}
    out["all"] = len(cards)
    for x in cards:
        out[x["status"] or "review"] += 1
    return out


def status_counts(conn) -> dict:
    """Tab counts straight from the database (after a decision changes)."""
    keys = [k for k in db.all_candidate_keys(conn) if db.load_score(conn, k) is not None]
    dec = db.all_decisions(conn)
    out = {t: 0 for t, _ in TABS}
    out["all"] = len(keys)
    for k in keys:
        out[(dec.get(k) or {}).get("status") or "review"] += 1
    return out


# ------------------------------------------------------------------ side panel
def _platform_detail(plat: str, c: dict, fetches: dict, judgements: dict, sc: dict, window_days: int) -> dict:
    name = PLATFORM_NAMES[plat]
    spec = (c.get("profiles") or {}).get(plat)
    state, why = _platform_state(c, plat, fetches)
    res = fetches.get(plat)
    rows = [r for r in sc["rows"] if r["section"] == plat or (r["section"] == "bonus" and r["key"] == plat)]
    out = {"key": plat, "name": name, "handle": (spec or {}).get("handle"), "url": (spec or {}).get("url"),
           "bonus": plat in ("x", "youtube"), "points": round(sum(r["points"] for r in rows), 2),
           "max": round(sum(r["max_points"] for r in rows), 2), "numbers": None, "judgement": None, "account": None,
           "status": {"usable": "", "not_shared": "Not shared", "company_only": "Company page, not scored",
                      "failed": "Could not be read", "not_fetched": "Not checked yet"}[state],
           "problem": why if state == "failed" else "",
           "source": res.source if res else "", "fetched_at": (res.fetched_at or "")[:16].replace("T", " ") if res else ""}
    if state == "usable":
        m = M.compute(res, window_days)
        out["numbers"] = {
            "Subscribers" if plat == "youtube" else "Followers":
                None if m["followers"] is None else f"{m['followers']:,}",
            "Posts a week": f"{m['posts_per_week']:.1f}",
            "Engagement": None if m["engagement_rate"] is None else f"{m['engagement_rate'] * 100:.1f}%",
            "Typical views": None if m["median_views"] is None else f"{m['median_views']:,.0f}"}
    j = judgements.get(plat)
    if j and j.get("pending"):
        out["judgement"] = {"pending": True}
    elif j and not j.get("error"):
        out["account"] = {"kind": j.get("account"), "note": j.get("account_note") or ""} if j.get("account") else None
        out["judgement"] = {"quality": j.get("content_quality"), "relevance": j.get("finance_relevance"),
                            "credibility": j.get("credibility"), "reason": j.get("reason", ""),
                            "signals": j.get("credibility_signals", [])}
    return out


def panel(conn, key: str, config: dict, rubric: dict) -> Optional[dict]:
    c = db.candidate_row(conn, key)
    sc = db.load_score(conn, key)
    if c is None or sc is None:
        return None
    w = config["general"]["window_days"]
    fetches = db.load_fetches(conn, key)
    judgements = {p: j for p, (_, j) in db.get_judgements(conn, key).items()}
    ev = db.get_resume_eval(conn, key)
    ev = ev[1] if ev else None
    v = V.for_candidate(conn, key, w)
    sec = V.section_points(sc)
    bonus_max = sum(rubric["bonus"].values())
    points = [("Resume", sec["resume"][0], sec["resume"][1]), ("LinkedIn", sec["linkedin"][0], sec["linkedin"][1]),
              ("Instagram", sec["instagram"][0], sec["instagram"][1]), ("Notice period", sec["notice"][0],
                                                                         sec["notice"][1])]
    profiles = []
    other = other_link(c)
    for p in PLATS:
        spec = (c.get("profiles") or {}).get(p)
        if spec and spec.get("url"):
            profiles.append({"name": PLATFORM_NAMES[p] + (" (company page)" if spec.get("is_company") else ""),
                             "url": spec["url"]})
    if other:
        profiles.append({"name": other["label"], "url": other["url"]})
    resume_rows = []
    if ev and ev.get("ok"):
        names = {"finance": "Finance experience", "ai": "AI skills", "numbers": "Proven results with numbers"}
        for k, it in ev["scores"].items():
            resume_rows.append({"name": names.get(k, k), "score": it["score"], "reason": it["reason"],
                                "quote_found": it.get("quote_found", True)})
    criteria = [{"part": {"practical": "Notice"}.get(r["section"], PLATFORM_NAMES.get(r["section"],
                                                                                      r["section"].capitalize())),
                 "label": r["label"], "value": r["value"], "level": r["band"],
                 "points": f"{r['points']:g} / {r['max_points']:g}", "source": r["source"], "note": r["note"]}
                for r in sc["rows"]]
    d = db.get_decision(conn, key)
    return {
        "email": mailer.describe(db.email_states(conn).get(key)),
        "key": key, "name": c["name"] or key, "total": sc["total"], "eligible": bool(sc["eligible"]),
        "pending": any(f["code"] == "ai_pending" for f in sc["flags"]),
        "status": d["status"], "auto": d["auto"], "auto_note": auto_note(d, sc, c["location"]), "note": d["note"] or "", "decided_at": nice_date(d["decided_at"]),
        "facts": [("Location", c["location"]), ("Notice period", c["notice_raw"] or notice_text(c)),
                  ("Expected CTC", lpa(c["expected_ctc"])), ("Current CTC", lpa(c["current_ctc"])),
                  ("Work mode", c["work_mode"]), ("Email", c["email"]), ("Phone", c["phone"])],
        "profiles": profiles, "has_resume": bool(c.get("resume")), "resume_shared": resume_shared(sc),
        "social_description": (c.get("social_description") or "").strip(), "other_link": other,
        "managed": managed_accounts(c, judgements),
        "verdict": v, "warnings": V.warnings(sc, c, fetches),
        "points": [{"label": a, "points": b, "max": m} for a, b, m in points],
        "bonus": {"points": sec["bonus"][0], "max": bonus_max},
        "platforms": [_platform_detail(p, c, fetches, judgements, sc, w) for p in PLATS],
        "resume_rows": resume_rows, "resume_pending": bool(ev and ev.get("pending")),
        # Keyword check on the resume text (empty list when there is no readable resume).
        "keywords": keywords.find(c.get("resume_text")) if (c.get("resume_text") or "").strip() else [],
        "resume_problem": "" if not ev or ev.get("ok") or ev.get("pending") or not resume_shared(sc)
        else ev.get("error", ""),
        "criteria": criteria, "flags": [f["text"] for f in sc["flags"] if f["severity"] != "info"
                                        and f["code"] != "ai_pending"],
        "company_accounts": sc.get("company_accounts", []),
        "awaiting_label": AWAITING_AI,
    }


# ------------------------------------------------------------------ shortlist CSV (Stage 3 input)
CSV_COLUMNS = ["rank", "name", "email", "phone", "decision", "note", "decided_at", "total", "resume", "linkedin",
               "instagram", "notice_points", "bonus", "eligible", "awaiting_assessment", "location", "notice_days",
               "work_mode", "current_ctc_lpa", "expected_ctc_lpa", "linkedin_url", "instagram_url", "x_url",
               "youtube_url", "verdict", "strengths", "concerns"]


def export_rows(conn, config: dict, statuses: Optional[set] = None) -> list[dict]:
    """statuses: e.g. {"shortlisted"}; None = everyone. "review" selects candidates with no decision."""
    w = config["general"]["window_days"]
    dec = db.all_decisions(conn)
    emails = db.email_states(conn)
    rows = []
    for key in db.all_candidate_keys(conn):
        c, sc = db.candidate_row(conn, key), db.load_score(conn, key)
        if sc is None:
            continue
        d = dec.get(key) or {}
        st = d.get("status") or "review"
        if statuses is not None and st not in statuses:
            continue
        sec = V.section_points(sc)
        v = V.for_candidate(conn, key, w)
        prof = c.get("profiles") or {}
        rows.append({
            "rank": sc["rank"], "name": c["name"], "email": c["email"], "phone": c["phone"],
            "decision": STATUS_LABEL[d.get("status")], "note": d.get("note") or "",
            "decided_at": d.get("decided_at") or "", "total": sc["total"], "resume": sec["resume"][0],
            "linkedin": sec["linkedin"][0], "instagram": sec["instagram"][0], "notice_points": sec["notice"][0],
            "bonus": sec["bonus"][0], "eligible": "yes" if sc["eligible"] else "no",
            "awaiting_assessment": "yes" if any(f["code"] == "ai_pending" for f in sc["flags"]) else "no",
            "location": c["location"], "notice_days": c["notice_days"], "work_mode": c["work_mode"],
            "current_ctc_lpa": c["current_ctc"], "expected_ctc_lpa": c["expected_ctc"],
            **{f"{p}_url": (prof.get(p) or {}).get("url", "") for p in PLATS},
            "verdict": v["verdict"], "strengths": "; ".join(v["strengths"]), "concerns": "; ".join(v["concerns"])})
    order = {"Shortlisted": 0, "Maybe": 1, "To review": 2, "Rejected": 3}
    rows.sort(key=lambda r: (order[r["decision"]], r["rank"]))
    return rows


def export_csv(conn, config: dict, statuses: Optional[set] = None) -> bytes:
    buf = io.StringIO()
    wr = csv.DictWriter(buf, fieldnames=CSV_COLUMNS)
    wr.writeheader()
    wr.writerows(export_rows(conn, config, statuses))
    return buf.getvalue().encode("utf-8-sig")


# ------------------------------------------------------------------ table view (one row per candidate) + its CSV
TABLE_COLUMNS = [
    ("rank", "Rank", "num"), ("name", "Name", "text"), ("decision", "Decision", "text"),
    ("email_status", "Email", "text"), ("total", "Total", "num"),
    ("resume_pts", "Resume pts", "num"), ("linkedin_pts", "LinkedIn pts", "num"),
    ("instagram_pts", "Instagram pts", "num"), ("notice_pts", "Notice pts", "num"), ("bonus_pts", "Bonus pts", "num"),
    ("li_followers", "LinkedIn followers", "num"), ("li_connections", "LinkedIn connections", "num"),
    ("li_ppw", "LinkedIn posts/week", "num"), ("li_eng", "LinkedIn engagement %", "num"),
    ("ig_account", "Instagram account", "text"), ("ig_followers", "Instagram followers", "num"),
    ("ig_ppw", "Instagram posts/week", "num"), ("ig_eng", "Instagram engagement %", "num"),
    ("ig_views", "Instagram median reel views", "num"), ("location", "Location", "text"),
    ("notice", "Notice", "num"), ("work_mode", "Setup", "text"), ("current_ctc", "Current CTC (LPA)", "num"),
    ("expected_ctc", "Expected CTC (LPA)", "num"), ("flags", "Flags", "text")]
MISSING = "–"


def _g(x: float) -> str:
    return f"{x:.1f}".rstrip("0").rstrip(".") if x != int(x) else f"{int(x)}"


def _cell(raw, text: Optional[str] = None, sort=None) -> dict:
    """raw: the value for the CSV (None = missing); text: what the table shows; sort: key for sorting."""
    if raw is None or raw == "":
        return {"raw": None, "text": MISSING, "sort": None, "missing": True}
    return {"raw": raw, "text": text if text is not None else str(raw), "sort": raw if sort is None else sort,
            "missing": False}


def _email_cell(state: Optional[dict]) -> dict:
    em = mailer.describe(state)
    if em["state"] == "sent":
        text = "Sent " + mailer.nice_time(state["sent"]["sent_at"])
    elif em["state"] == "failed":
        text = "Failed: " + (state["failed"]["error"] or "unknown error")
    else:
        text = "Not sent"
    return _cell(text, sort=em["state"] or "")


def table_rows(conn, config: dict) -> list[dict]:
    """One dict per scored candidate, best first: {"key", column key -> cell}. Missing data is a missing cell, never 0."""
    w = config["general"]["window_days"]
    dec = db.all_decisions(conn)
    emails = db.email_states(conn)
    rows = []
    for key in db.all_candidate_keys(conn):
        c, sc = db.candidate_row(conn, key), db.load_score(conn, key)
        if c is None or sc is None:
            continue
        fetches = db.load_fetches(conn, key)
        judg = {p: j for p, (_, j) in db.get_judgements(conn, key).items()}
        sec = V.section_points(sc)
        codes = {f["code"] for f in sc["flags"]}
        state = {p: _platform_state(c, p, fetches)[0] for p in PLATS}
        met = {p: M.compute(fetches[p], w) for p in PLATS if state[p] == "usable"}

        def pts(v, ok=True):
            return _cell(round(v, 2) if ok else None, _g(v) if ok else None)

        def num(p, k, scale=1.0, dec_=0):
            v = (met.get(p) or {}).get(k)
            if v is None:
                return _cell(None)
            v = v * scale
            return _cell(int(round(v)) if dec_ == 0 and k != "engagement_rate" else round(v, 2), f"{v:,.{dec_}f}")

        resume_ok = not codes & {"resume_not_shared", "resume_pending", "resume_missing"}
        bonus_ok = any(r["section"] == "bonus" for r in sc["rows"])
        ig = (c.get("profiles") or {}).get("instagram")
        ig_acc = None
        if ig:
            kind = "company page" if ig.get("is_company") else (judg.get("instagram") or {}).get("account")
            ig_acc = f"@{ig['handle']}" + (f" ({kind})" if kind else "")
        li_prof = fetches["linkedin"].profile if "linkedin" in met else None
        nd = c.get("notice_days")
        row = {
            "key": key,
            "rank": _cell(sc["rank"]), "name": _cell(c["name"] or key),
            "decision": _cell(STATUS_LABEL[(dec.get(key) or {}).get("status")]),
            "email_status": _email_cell(emails.get(key)),
            "total": _cell(sc["total"], _g(sc["total"])),
            "resume_pts": pts(sec["resume"][0], resume_ok),
            "linkedin_pts": pts(sec["linkedin"][0], state["linkedin"] == "usable" and sc["eligible"]),
            "instagram_pts": pts(sec["instagram"][0], state["instagram"] == "usable" and sc["eligible"]),
            "notice_pts": pts(sec["notice"][0], nd is not None),
            "bonus_pts": pts(sec["bonus"][0], bonus_ok),
            "li_followers": num("linkedin", "followers"),
            "li_connections": _cell(li_prof.connections, f"{li_prof.connections:,}")
            if li_prof is not None and li_prof.connections is not None else _cell(None),
            "li_ppw": num("linkedin", "posts_per_week", dec_=1), "li_eng": num("linkedin", "engagement_rate", 100, 1),
            "ig_account": _cell(ig_acc),
            "ig_followers": num("instagram", "followers"), "ig_ppw": num("instagram", "posts_per_week", dec_=1),
            "ig_eng": num("instagram", "engagement_rate", 100, 1), "ig_views": num("instagram", "median_views"),
            "location": _cell(c.get("location")),
            "notice": _cell(("Immediate" if nd == 0 else f"{nd} days") if nd is not None else None, sort=nd),
            "work_mode": _cell(c.get("work_mode")),
            "current_ctc": _cell(c.get("current_ctc"), _g(c["current_ctc"]) if c.get("current_ctc") is not None
                                 else None),
            "expected_ctc": _cell(c.get("expected_ctc"), _g(c["expected_ctc"]) if c.get("expected_ctc") is not None
                                  else None),
            "flags": _cell("; ".join(V.warnings(sc, c, fetches)[:3])),
            "_eligible": bool(sc["eligible"]),
        }
        rows.append(row)
    rows.sort(key=lambda r: (not r["_eligible"], r["rank"]["raw"]))
    return rows


def table_csv(conn, config: dict) -> bytes:
    buf = io.StringIO()
    wr = csv.writer(buf)
    wr.writerow([label for _, label, _ in TABLE_COLUMNS])
    for r in table_rows(conn, config):
        wr.writerow(["" if r[k]["raw"] is None else r[k]["raw"] for k, _, _ in TABLE_COLUMNS])
    return buf.getvalue().encode("utf-8-sig")
