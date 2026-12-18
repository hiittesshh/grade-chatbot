"""View models for the web app: the shortlist board, the candidate panel and the shortlist CSV.

Plain language only in the main fields; technical words (source, fetched at, level) stay in `details`.
All numbers come from the stored score (scoring.py) - nothing is re-scored here.
"""
from __future__ import annotations

import csv
import io
from typing import Optional

from . import db, metrics as M, verdict as V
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


def _bars(sec: dict) -> list[dict]:
    out = []
    for k, label in (("resume", "Resume"), ("linkedin", "LinkedIn"), ("instagram", "Instagram")):
        pts, mx = sec[k]
        out.append({"key": k, "label": label, "points": pts, "max": mx,
                    "pct": 0 if not mx else max(0, min(100, round(pts / mx * 100)))})
    return out


def card(conn, key: str, decisions: dict, window_days: int = 90) -> Optional[dict]:
    c = db.candidate_row(conn, key)
    sc = db.load_score(conn, key)
    if c is None or sc is None:
        return None
    fetches = db.load_fetches(conn, key)
    v = V.for_candidate(conn, key, window_days)
    sec = V.section_points(sc)
    d = decisions.get(key) or {}
    return {
        "key": key, "name": c["name"] or key, "location": c["location"] or "", "notice": notice_text(c),
        "total": sc["total"], "rank": sc["rank"], "eligible": bool(sc["eligible"]),
        "pending": any(f["code"] == "ai_pending" for f in sc["flags"]),
        "status": d.get("status"), "verdict": v["verdict"], "verdict_source": v["source"],
        "bars": _bars(sec),
        "warnings": [x for x in V.warnings(sc, c, fetches) if x.lower() not in v["verdict"].lower()][:2],
    }


def board(conn, config: dict) -> dict:
    """Everything the home page needs: cards best first (not eligible at the bottom) and tab counts."""
    w = config["general"]["window_days"]
    decisions = db.all_decisions(conn)
    cards = [x for x in (card(conn, k, decisions, w) for k in db.all_candidate_keys(conn)) if x]
    cards.sort(key=lambda x: (not x["eligible"], -x["total"], x["name"].lower()))
    return {"cards": cards, "counts": counts(cards), "applicants": len(db.all_candidate_keys(conn)),
            "awaiting": sum(1 for x in cards if x["pending"])}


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
           "max": round(sum(r["max_points"] for r in rows), 2), "numbers": None, "judgement": None,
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
    for p in PLATS:
        spec = (c.get("profiles") or {}).get(p)
        if spec and spec.get("url"):
            profiles.append({"name": PLATFORM_NAMES[p] + (" (company page)" if spec.get("is_company") else ""),
                             "url": spec["url"]})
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
        "key": key, "name": c["name"] or key, "total": sc["total"], "eligible": bool(sc["eligible"]),
        "pending": any(f["code"] == "ai_pending" for f in sc["flags"]),
        "status": d["status"], "note": d["note"] or "", "decided_at": nice_date(d["decided_at"]),
        "facts": [("Location", c["location"]), ("Notice period", c["notice_raw"] or notice_text(c)),
                  ("Expected CTC", lpa(c["expected_ctc"])), ("Current CTC", lpa(c["current_ctc"])),
                  ("Work mode", c["work_mode"]), ("Email", c["email"]), ("Phone", c["phone"])],
        "profiles": profiles, "has_resume": bool(c.get("resume")),
        "verdict": v, "warnings": V.warnings(sc, c, fetches),
        "points": [{"label": a, "points": b, "max": m} for a, b, m in points],
        "bonus": {"points": sec["bonus"][0], "max": bonus_max},
        "platforms": [_platform_detail(p, c, fetches, judgements, sc, w) for p in PLATS],
        "resume_rows": resume_rows, "resume_pending": bool(ev and ev.get("pending")),
        "resume_problem": "" if not ev or ev.get("ok") or ev.get("pending") else ev.get("error", ""),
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
