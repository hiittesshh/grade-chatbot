"""Scoring. Every weight, band and rule is read from rubric.toml - nothing is hard-coded here."""
from __future__ import annotations

import tomllib
from dataclasses import dataclass, field, asdict
from pathlib import Path
from typing import Optional

from . import metrics as M
from .config import read_path, write_path
from .models import FetchResult, site_label

LINKEDIN_MISSING = "LinkedIn missing: not eligible"
AWAITING_AI = "awaiting AI assessment"
LACKS_FINANCE = "Strong social skills, lacks finance"
RESUME_NOT_SHARED = "Resume not shared yet"
PLATFORM_NAMES = {"linkedin": "LinkedIn", "instagram": "Instagram", "x": "X", "youtube": "YouTube"}


def load_rubric(path: str | Path | None = None) -> dict:
    with open(path or read_path("rubric.toml"), "rb") as f:
        return tomllib.load(f)


def save_rubric(rubric: dict, path: str | Path | None = None) -> None:
    import tomli_w
    with open(path or write_path("rubric.toml"), "wb") as f:
        tomli_w.dump(rubric, f)


def rubric_warnings(r: dict) -> list[str]:
    """Consistency checks shown on the criteria page (never block saving)."""
    w = []
    res = r["resume"]
    resume_sum = res["finance"] + res["ai"] + res["numbers"]
    if resume_sum != r["weights"]["resume"]:
        w.append(f"Resume rows add up to {resume_sum}, but the Resume weight is {r['weights']['resume']}.")
    soc = sum(v for k, v in r["linkedin"].items() if isinstance(v, (int, float))) + \
        sum(v for k, v in r["instagram"].items() if isinstance(v, (int, float)))
    if soc != r["weights"]["social"]:
        w.append(f"LinkedIn + Instagram rows add up to {soc}, but the Social weight is {r['weights']['social']}.")
    if r["practical"]["notice_points"] and max(r["practical"]["notice_points"]) != r["weights"]["practical"]:
        w.append("Best notice-period points differ from the Practical fit weight.")
    for k in ("posts_per_week", "engagement_pct", "linkedin_followers", "instagram_followers"):
        t = r["thresholds"][k]
        if list(t) != sorted(t):
            w.append(f"Thresholds for {k} must be increasing.")
    return w


# ---------------------------------------------------------------- bands

def band_for(value: Optional[float], thresholds: list[float], rubric: dict) -> tuple[str, float]:
    """-> (band label, fraction). None -> ('missing', 0). 0 activity is handled by callers ('none')."""
    if value is None:
        return "missing", 0.0
    b = rubric["bands"]
    i = sum(1 for t in thresholds if value >= t)
    return b["labels"][i], float(b["fractions"][i])


def scale_for(score: float, rubric: dict) -> tuple[str, float]:
    """AI 1-5 rating -> (label, fraction) using [resume].scale."""
    sc = rubric["resume"]["scale"]
    i = min(max(int(round(score)), 1), len(sc)) - 1
    frac = float(sc[i])
    labels = ["none"] + rubric["bands"]["labels"]
    return (labels[i] if len(labels) == len(sc) else f"{score:g}/5"), frac


@dataclass
class Row:
    section: str          # resume / linkedin / instagram / practical / bonus
    key: str
    label: str
    max_points: float
    points: float
    band: str = ""
    value: str = ""       # human-readable measured value
    source: str = ""      # where the number came from
    note: str = ""


@dataclass
class Flag:
    code: str
    text: str
    severity: str = "warn"   # info / warn / block


@dataclass
class ScoreResult:
    total: float = 0.0
    eligible: bool = True
    resume_points: float = 0.0
    social_points: float = 0.0
    practical_points: float = 0.0
    bonus_points: float = 0.0
    rows: list[Row] = field(default_factory=list)
    flags: list[Flag] = field(default_factory=list)
    company_accounts: list[dict] = field(default_factory=list)

    def to_dict(self) -> dict:
        return asdict(self)

    @property
    def flag_texts(self) -> list[str]:
        return [f.text for f in self.flags]


def _pct(x: Optional[float]) -> str:
    return "n/a" if x is None else f"{x * 100:.2f}%"


def _usable(res: Optional[FetchResult]) -> bool:
    return res is not None and res.ok and res.profile is not None


def _platform_state(cand: dict, plat: str, fetches: dict) -> tuple[str, str]:
    """-> (state, detail): usable / not_shared / company_only / not_fetched / failed."""
    spec = (cand.get("profiles") or {}).get(plat)
    if not spec:
        return "not_shared", f"no {plat} profile in the application"
    if spec.get("is_company"):
        return "company_only", f"only a company {plat} account was shared"
    res = fetches.get(plat)
    if res is None:
        return "not_fetched", "not scraped yet"
    if not res.ok:
        return "failed", f"scrape failed: {res.error}"
    if res.profile is None:
        return "failed", "scrape returned no profile"
    return "usable", ""


# ---------------------------------------------------------------- social platforms

def _score_social_platform(plat: str, rubric: dict, met: dict, judge: Optional[dict], rows: list[Row],
                           flags: list[Flag]) -> float:
    spec, th = rubric[plat], rubric["thresholds"]
    label = PLATFORM_NAMES[plat]
    total = 0.0

    def add(key, name, value, band, frac, source, note=""):
        nonlocal total
        pts = round(spec[key] * frac, 4)
        total += pts
        rows.append(Row(plat, key, name, spec[key], pts, band, value, source, note))

    ppw = met["posts_per_week"]
    if ppw == 0:
        add("activity", "Activity (posts/week)", "0.00 posts/week (no posts in window)", "none",
            rubric["bands"]["none_fraction"], "scraped posts, last 90 days")
    else:
        b, f = band_for(ppw, th["posts_per_week"], rubric)
        add("activity", "Activity (posts/week)", f"{ppw:.2f} posts/week", b, f, "scraped posts, last 90 days")

    er = met["engagement_rate"]
    if ppw == 0:
        add("engagement", "Engagement rate", "no posts", "none", rubric["bands"]["none_fraction"], "scraped posts")
    elif er is None:
        add("engagement", "Engagement rate", "data missing (no followers or likes/comments)", "missing", 0.0,
            "scraped posts")
        flags.append(Flag(f"{plat}_engagement_missing", f"{label}: engagement data missing", "warn"))
    else:
        b, f = band_for(er * 100, th["engagement_pct"], rubric)
        add("engagement", "Engagement rate", _pct(er) + f" over {met['engagement_posts']} posts", b, f,
            "(likes+comments)/followers per post, averaged")

    fol, mv = met["followers"], met["median_views"]
    cands = []
    if fol is not None:
        cands.append(band_for(fol, th[f"{plat}_followers"], rubric) + (f"{fol:,} followers",))
    if mv is not None:
        cands.append(band_for(mv, th[f"{plat}_views"], rubric) + (f"median views {mv:,.0f}",))
    if cands:
        b, f, v = max(cands, key=lambda c: c[1])
        shown = f"{fol:,} followers" + (f"; median views {mv:,.0f}" if mv is not None else "; views not visible")
        add("reach", "Reach", shown if fol is not None else v, b, f, "profile followers + post views")
    else:
        add("reach", "Reach", "data missing", "missing", 0.0, "profile")
        flags.append(Flag(f"{plat}_reach_missing", f"{label}: follower data missing", "warn"))

    # AI-judged rows
    rated = judge and not judge.get("error")
    if judge and judge.get("pending"):
        add("quality", "Content quality + finance relevance", AWAITING_AI, AWAITING_AI, 0.0,
            "AI judgement of captions")
        if "credibility" in spec:
            add("credibility", "Credibility (best effort)", AWAITING_AI, AWAITING_AI, 0.0, "AI judgement")
        flags.append(Flag(f"{plat}_ai_pending", f"{label}: {AWAITING_AI}", "warn"))
    elif rated:
        q = (judge["content_quality"] + judge["finance_relevance"]) / 2
        b, f = scale_for(q, rubric)
        add("quality", "Content quality + finance relevance",
            f"quality {judge['content_quality']}/5, finance relevance {judge['finance_relevance']}/5", b, f,
            "AI judgement of captions", judge.get("reason", ""))
        if "credibility" in spec:
            b, f = scale_for(judge["credibility"], rubric)
            sig = "; ".join(judge.get("credibility_signals", [])) or "none seen"
            add("credibility", "Credibility (best effort)", f"{judge['credibility']}/5 - {sig}", b, f,
                "AI judgement of reposts/mentions visible in posts")
    else:
        why = (judge or {}).get("error", "content judgement not run")
        add("quality", "Content quality + finance relevance", f"AI judgement missing ({why})", "missing", 0.0,
            "AI judgement of captions")
        if "credibility" in spec:
            add("credibility", "Credibility (best effort)", "AI judgement missing", "missing", 0.0, "AI judgement")
        flags.append(Flag(f"{plat}_ai_missing", f"{label}: AI content judgement missing", "warn"))
    return total


def _score_bonus(plat: str, key_max: str, th_key: str, rubric: dict, met: dict, rows: list[Row]) -> float:
    mx = rubric["bonus"][key_max]
    th = rubric["thresholds"]
    fr = []
    ppw = met["posts_per_week"]
    fr.append(rubric["bands"]["none_fraction"] if ppw == 0 else band_for(ppw, th["posts_per_week"], rubric)[1])
    er = met["engagement_rate"]
    fr.append(0.0 if er is None else band_for(er * 100, th["engagement_pct"], rubric)[1])
    fr.append(0.0 if met["followers"] is None else band_for(met["followers"], th[th_key], rubric)[1])
    frac = sum(fr) / len(fr)
    pts = round(mx * frac, 4)
    rows.append(Row("bonus", plat, f"{PLATFORM_NAMES[plat]} bonus (add-on)", mx, pts,
                    "", f"{met['followers'] if met['followers'] is not None else 'n/a'} followers, "
                        f"{ppw:.2f} posts/week, engagement {_pct(er)}",
                    "average of activity / engagement / reach bands"))
    return pts


# ---------------------------------------------------------------- main entry

def score_candidate(rubric: dict, cand: dict, resume_eval: Optional[dict], fetches: dict[str, Optional[FetchResult]],
                    judgements: Optional[dict] = None, window_days: int = 90) -> ScoreResult:
    """cand: candidate dict (profiles, notice_days). resume_eval: ResumeEval.to_dict() or None.
    fetches: platform -> FetchResult|None. judgements: platform -> content.label_posts() output."""
    judgements = judgements or {}
    out = ScoreResult()
    rows, flags = out.rows, out.flags

    # ---- resume
    res = rubric["resume"]
    if resume_eval and resume_eval.get("ok"):
        for key, name in (("finance", "Finance experience"), ("ai", "AI skills"), ("numbers", "Proven numbers")):
            it = resume_eval["scores"][key]
            b, f = scale_for(it["score"], rubric)
            pts = round(res[key] * f, 4)
            out.resume_points += pts
            rows.append(Row("resume", key, name, res[key], pts, b, f"{it['score']}/5", "AI resume evaluation",
                            it["reason"]))
    elif resume_eval and resume_eval.get("pending"):
        for key, name in (("finance", "Finance experience"), ("ai", "AI skills"), ("numbers", "Proven numbers")):
            rows.append(Row("resume", key, name, res[key], 0.0, AWAITING_AI, AWAITING_AI, "AI resume evaluation"))
        flags.append(Flag("resume_pending", f"Resume: {AWAITING_AI}", "warn"))
    elif (resume_eval is None and not cand.get("resume")) or (resume_eval or {}).get("not_shared") or \
            (resume_eval or {}).get("error") == "no resume provided":
        # no resume yet (they come later): a plain status, not a failure. Points stay 0 for now.
        for key, name in (("finance", "Finance experience"), ("ai", "AI skills"), ("numbers", "Proven numbers")):
            rows.append(Row("resume", key, name, res[key], 0.0, "not shared yet", RESUME_NOT_SHARED,
                            "AI resume evaluation"))
        flags.append(Flag("resume_not_shared", RESUME_NOT_SHARED, "info"))
    else:
        err = (resume_eval or {}).get("error", "resume not evaluated")
        for key, name in (("finance", "Finance experience"), ("ai", "AI skills"), ("numbers", "Proven numbers")):
            rows.append(Row("resume", key, name, res[key], 0.0, "missing", "data missing", "AI resume evaluation", err))
        flags.append(Flag("resume_missing", f"Resume not scored: {err}", "warn"))

    # ---- core social platforms
    mets = {}
    for plat in ("linkedin", "instagram"):
        state, detail = _platform_state(cand, plat, fetches)
        spec = rubric[plat]
        pmax = sum(v for v in spec.values() if isinstance(v, (int, float)))
        if state != "usable":
            policy = rubric["missing"].get(plat, "zero")
            for key, v in spec.items():
                if isinstance(v, (int, float)):
                    rows.append(Row(plat, key, key.capitalize(), v, 0.0, "missing", "data missing", "", detail))
            name = PLATFORM_NAMES[plat]
            if state in ("not_fetched", "failed"):
                # Shared but not read (yet): our gap, not the candidate's. Never block them for it.
                flags.append(Flag(f"{plat}_missing", f"{name} not checked yet: scores 0/{pmax:g} for now", "warn"))
            elif policy == "ineligible":
                out.eligible = False
                flags.append(Flag(f"{plat}_missing",
                                  LINKEDIN_MISSING if plat == "linkedin" else f"{name} missing: not eligible",
                                  "block"))
            else:
                flags.append(Flag(f"{plat}_missing", f"{name} missing: scores 0/{pmax:g}", "warn"))
            flags.append(Flag(f"{plat}_detail", f"{name}: {detail}", "info"))
            continue
        met = M.compute(fetches[plat], window_days)
        mets[plat] = met
        out.social_points += _score_social_platform(plat, rubric, met, judgements.get(plat), rows, flags)

    if cand.get("origin") == "resume_only":
        flags.append(Flag("resume_only", "Resume only: no Zoho form answers (notice, CTC, location unknown)", "warn"))
    if cand.get("other_link"):
        flags.append(Flag("other_link", f"Shared a {site_label(cand['other_link'])} link, not a social profile",
                          "warn"))

    if not out.eligible:
        out.social_points = 0.0
        for r in rows:
            if r.section in ("linkedin", "instagram"):
                r.points = 0.0
                r.note = r.note or "social score is 0 because a required platform is missing"

    # ---- bonus add-ons (a missing one costs nothing)
    for plat, key_max, th_key in (("x", "x_max", "x_followers"), ("youtube", "youtube_max", "youtube_subscribers")):
        state, detail = _platform_state(cand, plat, fetches)
        if state == "usable":
            out.bonus_points += _score_bonus(plat, key_max, th_key, rubric, M.compute(fetches[plat], window_days), rows)
        elif state in ("failed", "not_fetched"):
            flags.append(Flag(f"{plat}_detail", f"{PLATFORM_NAMES[plat]} add-on: {detail}",
                              "info"))

    # ---- practical fit: notice period only
    pr = rubric["practical"]
    nd = cand.get("notice_days")
    if nd is None:
        pts, band = 0.0, "missing"
        flags.append(Flag("notice_missing", "Notice period missing: practical fit scores 0", "warn"))
        val = "data missing"
    else:
        pts, band = float(pr["notice_over"]), f"over {pr['notice_max_days'][-1]} days"
        for limit, p in zip(pr["notice_max_days"], pr["notice_points"]):
            if nd <= limit:
                pts, band = float(p), "immediate" if limit == 0 else f"up to {limit} days"
                break
        val = f"{nd} days ({cand.get('notice_raw', '')})".replace(" ()", "")
    out.practical_points = pts
    rows.append(Row("practical", "notice", "Notice period", max(pr["notice_points"]), pts, band, val, "application sheet"))

    # ---- company accounts: shown + fed to the resume AI, never scored as social
    for plat, spec in (cand.get("profiles") or {}).items():
        if spec.get("is_company"):
            res_ = fetches.get(plat)
            out.company_accounts.append({"platform": plat, "handle": spec.get("handle"), "url": spec.get("url"),
                                         "metrics": M.compute(res_, window_days) if _usable(res_) else None,
                                         "status": "ok" if _usable(res_) else
                                         (res_.error if res_ is not None else "not scraped")})

    # ---- flag: strong social, lacks finance
    fl = rubric["flags"]["lacks_finance"]
    social_max = rubric["weights"]["social"]
    strong = out.eligible and social_max > 0 and out.social_points >= fl["social_min_share"] * social_max
    fin = (resume_eval or {}).get("scores", {}).get("finance", {}).get("score") if resume_eval and resume_eval.get("ok") else None
    rel = [j["finance_relevance"] for j in judgements.values() if j and not j.get("error")]
    rel_low = bool(rel) and min(rel) <= fl["relevance_low_max"]
    trig_a = strong and fin is not None and fin <= fl["finance_max"]
    trig_b = rel_low and (fl["relevance_alone_triggers"] or strong)
    if trig_a or trig_b:
        why = []
        if trig_a:
            why.append(f"social {out.social_points:.1f}/{social_max} and resume finance {fin}/5")
        if trig_b:
            why.append(f"AI finance relevance {min(rel)}/5")
        flags.append(Flag("lacks_finance", LACKS_FINANCE, "warn"))
        flags.append(Flag("lacks_finance_detail", "Why: " + "; ".join(why), "info"))

    if any(f.code.endswith("_pending") for f in flags):
        flags.insert(0, Flag("ai_pending", f"Status: {AWAITING_AI} (total is provisional, not a zero score)", "warn"))

    out.total = round(min(out.resume_points + out.social_points + out.practical_points + out.bonus_points,
                          rubric["weights"]["total_cap"]), 2)
    for k in ("resume_points", "social_points", "practical_points", "bonus_points"):
        setattr(out, k, round(getattr(out, k), 2))
    return out


def rank(results: dict[str, ScoreResult]) -> dict[str, int]:
    """key -> rank (1 = best). Ineligible candidates sort below every eligible one."""
    order = sorted(results, key=lambda k: (not results[k].eligible, -results[k].total))
    return {k: i + 1 for i, k in enumerate(order)}


def company_evidence_text(cand: dict, fetches: dict[str, Optional[FetchResult]], max_posts: int = 12) -> str:
    """Text for the resume AI: results of accounts the candidate marked as company accounts."""
    parts = []
    for plat, spec in (cand.get("profiles") or {}).items():
        res = fetches.get(plat)
        if not spec.get("is_company") or not _usable(res):
            continue
        m = M.compute(res)
        p = res.profile
        parts.append(f"[{plat} company account @{spec.get('handle')}] followers={m['followers']}, "
                     f"posts in last 90 days={m['posts']}, engagement rate={_pct(m['engagement_rate'])}, bio: {p.bio[:300]}")
        for post in res.posts[:max_posts]:
            parts.append(f"  - {post.date[:10]} likes={post.likes} comments={post.comments} views={post.views}: "
                         f"{post.text[:200]}")
    return "\n".join(parts)
