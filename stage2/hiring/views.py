"""Data helpers for the dashboard (kept out of dashboard.py so they can be unit tested)."""
from __future__ import annotations

import io
import json
from typing import Optional

import pandas as pd

from . import db
from .scoring import AWAITING_AI

PRETTY = {
    "weights": "Part weights (points)", "bands": "Bands", "thresholds": "Band thresholds",
    "resume": "Resume rows (points)", "linkedin": "LinkedIn rows (points)", "instagram": "Instagram rows (points)",
    "bonus": "Add-on bonus (X, YouTube)", "missing": "If a core platform is missing",
    "practical": "Practical fit (notice period)", "flags": "Flags",
}


def status_flags(conn, key: str) -> list[str]:
    """Scrape-failure flags straight from the stored fetches (never silent)."""
    out = []
    for r in conn.execute("SELECT platform, ok, error FROM fetches WHERE candidate_key=?", (key,)):
        if not r["ok"]:
            out.append(f"Scrape failed: {r['platform']} ({r['error'][:80]})")
    return out


def awaiting_ai(conn) -> list[str]:
    """Candidate keys whose score still has AI parts awaiting assessment."""
    out = []
    for key in db.all_candidate_keys(conn):
        sc = db.load_score(conn, key)
        if sc and any(f["code"] == "ai_pending" for f in sc["flags"]):
            out.append(key)
    return out


def ranking_frame(conn) -> pd.DataFrame:
    rows = []
    for key in db.all_candidate_keys(conn):
        c = db.candidate_row(conn, key)
        sc = db.load_score(conn, key)
        if sc is None:
            continue
        flags = [f["text"] for f in sc["flags"] if f["severity"] != "info"]
        rows.append({
            "rank": sc["rank"], "key": key, "name": c["name"], "email": c["email"], "phone": c["phone"],
            "total": sc["total"], "status": AWAITING_AI if any(f["code"] == "ai_pending" for f in sc["flags"])
            else "complete", "eligible": sc["eligible"], "resume": sc["resume_points"],
            "social": sc["social_points"], "bonus": sc["bonus_points"], "practical": sc["practical_points"],
            "location": c["location"], "work_mode": c["work_mode"], "notice_days": c["notice_days"],
            "expected_ctc_lpa": c["expected_ctc"], "current_ctc_lpa": c["current_ctc"],
            "flags": " | ".join(flags + status_flags(conn, key)),
            "lacks_finance": any(f["code"] == "lacks_finance" for f in sc["flags"]),
        })
    df = pd.DataFrame(rows, columns=["rank", "key", "name", "email", "phone", "total", "status", "eligible", "resume", "social",
                                     "bonus", "practical", "location", "work_mode", "notice_days",
                                     "expected_ctc_lpa", "current_ctc_lpa", "flags", "lacks_finance"])
    return df.sort_values("rank").reset_index(drop=True) if len(df) else df


def pipeline_summary(conn, df: Optional[pd.DataFrame] = None) -> dict:
    """Counts for the dashboard header and funnel. 'scored' = scored with no AI part still awaiting assessment;
    'flagged' = any warning or blocking flag, including a failed scrape."""
    df = ranking_frame(conn) if df is None else df
    applied = len(db.all_candidate_keys(conn))
    scraped = conn.execute("SELECT COUNT(DISTINCT candidate_key) FROM fetches WHERE ok=1").fetchone()[0]
    awaiting = int((df["status"] == AWAITING_AI).sum()) if len(df) else 0
    return {"applied": applied, "scraped": int(scraped), "with_score": len(df),
            "scored": len(df) - awaiting, "awaiting": awaiting,
            "flagged": int((df["flags"].fillna("") != "").sum()) if len(df) else 0,
            "ineligible": int((~df["eligible"].astype(bool)).sum()) if len(df) else 0,
            "top": float(df["total"].max()) if len(df) else None}


def filter_frame(df: pd.DataFrame, min_score: float = 0, max_score: float = 100, location: str = "",
                 max_notice_days: Optional[int] = None, max_expected_ctc: Optional[float] = None,
                 hide_ineligible: bool = False) -> pd.DataFrame:
    if df.empty:
        return df
    m = (df["total"] >= min_score) & (df["total"] <= max_score)
    if location.strip():
        m &= df["location"].fillna("").str.contains(location.strip(), case=False, regex=False)
    if max_notice_days is not None:        # unknown notice stays visible (never silently dropped)
        m &= df["notice_days"].isna() | (df["notice_days"] <= max_notice_days)
    if max_expected_ctc is not None:
        m &= df["expected_ctc_lpa"].isna() | (df["expected_ctc_lpa"] <= max_expected_ctc)
    if hide_ineligible:
        m &= df["eligible"]
    return df[m]


def to_csv(df: pd.DataFrame) -> bytes:
    buf = io.StringIO()
    df.drop(columns=["key"], errors="ignore").to_csv(buf, index=False)
    return buf.getvalue().encode("utf-8-sig")


def describe_rubric(r: dict) -> list[tuple[str, list[str]]]:
    """Every weight, band, bonus rule, required-platform rule and flag rule in plain English."""
    w, b, t = r["weights"], r["bands"], r["thresholds"]
    labels, fr = b["labels"], b["fractions"]
    band_txt = ", ".join(f"{l} = {f:g} of the points" for l, f in zip(labels, fr))

    def ranges(name: str, edges: list, unit: str = "", pct: bool = False) -> str:
        e = [f"{x:g}{unit}" for x in edges]
        parts = [f"{labels[0]}: below {e[0]}"]
        for i in range(1, len(edges)):
            parts.append(f"{labels[i]}: {e[i - 1]} to {e[i]}")
        parts.append(f"{labels[-1]}: {e[-1]} or more")
        return f"{name} - " + "; ".join(parts)

    sec = [("Overview", [
        f"Maximum score {w['total_cap']:g}. Resume {w['resume']:g} + Social presence {w['social']:g} + Practical fit "
        f"{w['practical']:g} = {w['resume'] + w['social'] + w['practical']:g}. Add-on bonus points are added on top, "
        f"but the total is never more than {w['total_cap']:g}.",
        "Candidates are ranked by total score. Candidates who are not eligible are listed below everyone else."])]
    rs = r["resume"]
    sec.append(("Resume (AI scores each row 1-5)", [
        f"Finance experience: up to {rs['finance']:g} points. AI skills: up to {rs['ai']:g}. Proven numbers (ROAS, revenue, "
        f"growth): up to {rs['numbers']:g}.",
        "An AI score of 1 to 5 earns " + ", ".join(f"{f:g}" for f in rs["scale"]) + " of the row's points.",
        "Results from accounts the candidate marked as company accounts are given to the AI as evidence for "
        "'proven numbers'."]))
    li, ig = r["linkedin"], r["instagram"]
    sec.append((f"LinkedIn (required) - {sum(v for v in li.values() if isinstance(v, (int, float))):g} points", [
        f"Activity {li['activity']:g}: posts per week over the last 90 days.",
        f"Engagement rate {li['engagement']:g}: average of (likes + comments) / followers per post.",
        f"Reach {li['reach']:g}: followers, and median views where visible (the better of the two counts).",
        f"Content quality and finance relevance {li['quality']:g}: judged by AI from the posts. Content with no finance "
        f"relevance earns little here.",
        f"Credibility {li['credibility']:g}: AI-judged endorsements, reposts or mentions by big accounts (best effort).",
    ]))
    sec.append((f"Instagram - {sum(v for v in ig.values() if isinstance(v, (int, float))):g} points", [
        f"Activity {ig['activity']:g}, Engagement rate {ig['engagement']:g}, Reach {ig['reach']:g}, "
        f"Content quality and finance relevance {ig['quality']:g}. Same definitions as LinkedIn."]))
    sec.append(("Bands (how each social row is graded)", [
        f"Each row is placed in a band that earns a fraction of its points: {band_txt}.",
        f"No activity or no data at all earns {b['none_fraction']:g}.",
        ranges("Posts per week", t["posts_per_week"]),
        ranges("Engagement rate", t["engagement_pct"], "%"),
        ranges("LinkedIn followers", t["linkedin_followers"]),
        ranges("Instagram followers", t["instagram_followers"]),
        ranges("LinkedIn median views (where visible)", t["linkedin_views"]),
        ranges("Instagram median views (where visible)", t["instagram_views"])]))
    bo = r["bonus"]
    sec.append(("Add-ons: X and YouTube (optional bonus)", [
        f"X can add up to {bo['x_max']:g} points and YouTube up to {bo['youtube_max']:g}. The bonus is the average of "
        f"the activity, engagement and reach bands (same bands as above).",
        ranges("X followers", t["x_followers"]), ranges("YouTube subscribers", t["youtube_subscribers"]),
        "A missing or failed X / YouTube account costs nothing."]))
    mi = r["missing"]

    def pol(p, name, pts):
        return (f"{name} missing: not eligible - social score is 0, a flag is shown and the candidate is sorted to the "
                f"bottom (still visible)." if p == "ineligible"
                else f"{name} missing: it scores 0/{pts:g} and a flag is shown; the candidate is not rejected.")
    sec.append(("Required platforms", [
        pol(mi["linkedin"], "LinkedIn", sum(v for v in li.values() if isinstance(v, (int, float)))),
        pol(mi["instagram"], "Instagram", sum(v for v in ig.values() if isinstance(v, (int, float)))),
        "'Missing' means no profile shared, only a company account shared, or the scrape returned no usable data.",
        "Accounts marked as company accounts never count toward the social score; they are shown on the candidate page."]))
    pr = r["practical"]
    steps = [("immediate" if lim == 0 else f"up to {lim} days") + f" = {pts:g}"
             for lim, pts in zip(pr["notice_max_days"], pr["notice_points"])]
    sec.append(("Practical fit - notice period only", [
        "Notice period: " + ", ".join(steps) + f", more than {pr['notice_max_days'][-1]} days = {pr['notice_over']:g}.",
        "Location, remote/office and CTC are shown for information but are not scored."]))
    lf = r["flags"]["lacks_finance"]
    sec.append(("Flag: Strong social skills, lacks finance", [
        f"Raised when the social score is at least {lf['social_min_share'] * 100:.0f}% of its maximum "
        f"({lf['social_min_share'] * w['social']:g} of {w['social']:g}) and the resume finance score is "
        f"{lf['finance_max']}/5 or lower;",
        f"or when the AI rates the content's finance relevance {lf['relevance_low_max']}/5 or lower"
        + ("." if lf["relevance_alone_triggers"] else " (only when social is also strong)."),
        "The flag is shown in the ranking table and on the candidate page; it does not change the score."]))
    return sec


def candidate_detail(conn, key: str) -> Optional[dict]:
    c = db.candidate_row(conn, key)
    if c is None:
        return None
    fetches = db.load_fetches(conn, key)
    snaps = {r["platform"]: (r["snapshot_path"], r["fetched_at"], r["source"]) for r in
             conn.execute("SELECT platform, snapshot_path, fetched_at, source FROM fetches WHERE candidate_key=?",
                          (key,))}
    ev = db.get_resume_eval(conn, key)
    return {"candidate": c, "score": db.load_score(conn, key), "fetches": fetches, "snapshots": snaps,
            "resume_eval": ev[1] if ev else None,
            "judgements": {p: j for p, (_, j) in db.get_judgements(conn, key).items()}}
