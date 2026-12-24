"""Plain-English summary of a candidate's score: a one-line verdict, strengths and concerns.

Two sources, the UI prefers the first:
- written by Claude through the assess/ file workflow (task "verdict", once the other AI tasks are answered);
- generated here deterministically from the stored score, flags and profile numbers, so every candidate has one.

Nothing here changes a score.
"""
from __future__ import annotations

import hashlib
import json
from typing import Optional

from . import metrics as M
from .scoring import PLATFORM_NAMES, _platform_state

STRONG = 0.75        # a part at or above this share of its points is a strength
WEAK = 0.40          # below this share (with data present) it is a concern
MAX_ITEMS = 3

SYSTEM = """You write the short summary a senior hiring manager at a finance company reads first about one
candidate for the Social Presence Officer role. Use only the score summary given; never invent facts, numbers,
employers or results. Plain English for a busy reader, no jargon (do not say band, provisional, scrape, ingest).
Judge this candidate on their own; do not compare them with anyone else.
If "eligible" is false the verdict must say the candidate is not eligible and why.
If "warnings" mention something that could not be read, treat it as unknown, not as weak.
If "resume_status" is present the resume has not been shared yet: say the resume is still to come, and do not call
the candidate weak because of it (their total has no resume points yet).
Reply with JSON only, exactly:
{"verdict": "one short line, at most 15 words",
 "strengths": ["short phrase, at most 8 words", ... at most 3],
 "concerns": ["short phrase, at most 8 words", ... at most 3]}"""

ANSWER_SCHEMA = {"verdict": "one short line (at most 15 words)",
                 "strengths": ["short phrase; at most 3 items; empty list if none"],
                 "concerns": ["short phrase; at most 3 items; empty list if none"]}


# ------------------------------------------------------------------ parts of the score
def section_points(score: dict) -> dict[str, tuple[float, float]]:
    """-> {"resume"|"linkedin"|"instagram"|"notice"|"bonus": (points, max points)} from the score rows."""
    out = {k: [0.0, 0.0] for k in ("resume", "linkedin", "instagram", "notice", "bonus")}
    for r in score.get("rows", []):
        sec = "notice" if r["section"] == "practical" else r["section"]
        if sec in out:
            out[sec][0] += r["points"]
            out[sec][1] += r["max_points"]
    return {k: (round(v[0], 2), round(v[1], 2)) for k, v in out.items()}


def resume_not_shared(score: dict) -> bool:
    """True when the candidate has not shared a resume yet (it is still to come, not a weakness)."""
    return any(f["code"] == "resume_not_shared" for f in score.get("flags", []))


def _share(pts: float, mx: float) -> Optional[float]:
    return pts / mx if mx else None


PROPER = ("LinkedIn", "Instagram", "X ", "YouTube", "Claude")


def _lower_first(s: str) -> str:
    """Lower-case the first letter to continue a sentence, but keep names (LinkedIn, Instagram...) as they are."""
    if s.startswith(PROPER) or not (len(s) > 1 and s[1:2].islower()):
        return s
    return s[:1].lower() + s[1:]


def warnings(score: dict, cand: dict, fetches: dict) -> list[str]:
    """Plain-English warnings, most important first. Never mentions scraping or bands."""
    codes = [f["code"] for f in score.get("flags", [])]
    out: list[str] = []
    for plat in ("linkedin", "instagram"):
        if f"{plat}_missing" in codes:
            name = PLATFORM_NAMES[plat]
            state, _ = _platform_state(cand, plat, fetches)
            out.append({"not_shared": f"No {name} profile shared",
                        "company_only": f"Only a company {name} page shared",
                        "failed": f"{name} could not be read",
                        "not_fetched": f"{name} not checked yet"}.get(state, f"{name} missing"))
    if "resume_only" in codes:
        out.append("Resume only, no Zoho form answers")
    if "ai_pending" in codes:
        out.append("Awaiting Claude's assessment")
    if "lacks_finance" in codes:
        out.append("Lacks finance background")
    if "resume_missing" in codes:
        out.append("Resume could not be read" if cand.get("resume") else "No resume provided")
    if "other_link" in codes:
        out.append(next(f["text"] for f in score["flags"] if f["code"] == "other_link"))
    if "notice_missing" in codes:
        out.append("Notice period not given")
    for plat in ("linkedin", "instagram"):
        name = PLATFORM_NAMES[plat]
        if f"{plat}_ai_missing" in codes:
            res = fetches.get(plat)
            posts = res.get("posts") if isinstance(res, dict) else getattr(res, "posts", None)
            out.append(f"No {name} posts in the last 90 days" if res is not None and not posts
                       else f"{name} posts not assessed")
        if f"{plat}_engagement_missing" in codes:
            out.append(f"{name} likes and comments not visible")
        if f"{plat}_reach_missing" in codes:
            out.append(f"{name} follower count not visible")
    return out


def _usable(plat: str, cand: dict, fetches: dict) -> bool:
    return _platform_state(cand, plat, fetches)[0] == "usable"


def generate(score: dict, cand: dict, fetches: dict) -> dict:
    """Deterministic {verdict, strengths, concerns} from the stored score. Always returns something."""
    sec = section_points(score)
    codes = [f["code"] for f in score.get("flags", [])]
    pending = "ai_pending" in codes
    rows = {(r["section"], r["key"]): r for r in score.get("rows", [])}

    def row_share(section: str, key: str) -> Optional[float]:
        r = rows.get((section, key))
        if not r or r["band"] in ("missing", "awaiting AI assessment", "not shared yet"):
            return None
        return _share(r["points"], r["max_points"])

    nd = cand.get("notice_days")
    strengths: list[str] = []
    s = row_share("resume", "finance")
    if s is not None and s >= STRONG:
        strengths.append("Clear finance background")
    s = row_share("resume", "numbers")
    if s is not None and s >= STRONG:
        strengths.append("Proven results with numbers")
    li, ig = _share(*sec["linkedin"]), _share(*sec["instagram"])
    if score.get("eligible", True) and li is not None and li >= STRONG and _usable("linkedin", cand, fetches):
        strengths.append("Strong, active LinkedIn presence")
    if score.get("eligible", True) and ig is not None and ig >= STRONG and _usable("instagram", cand, fetches):
        strengths.append("Strong Instagram presence")
    s = row_share("resume", "ai")
    if s is not None and s >= STRONG:
        strengths.append("Uses AI tools in their work")
    no = _share(*sec["notice"])
    if nd is not None and no is not None and no >= STRONG:
        strengths.append("Can join immediately" if nd == 0 else f"Short notice period ({nd} days)")
    bonus = [PLATFORM_NAMES.get(r["key"], r["key"]) for r in score.get("rows", [])
             if r["section"] == "bonus" and r["points"] >= r["max_points"] / 2 > 0]
    if bonus:
        strengths.append("Extra reach on " + " and ".join(bonus))

    concerns = [w for w in warnings(score, cand, fetches) if w != "Awaiting Claude's assessment"]
    s = row_share("resume", "finance")
    if s is not None and s < WEAK and "Lacks finance background" not in concerns:
        concerns.append("Little finance experience on the resume")
    s = row_share("resume", "numbers")
    if s is not None and s < WEAK:
        concerns.append("Few measurable results on the resume")
    if score.get("eligible", True) and li is not None and li < WEAK and _usable("linkedin", cand, fetches):
        concerns.append("Weak LinkedIn activity")
    if ig is not None and ig < WEAK and _usable("instagram", cand, fetches):
        concerns.append("Weak Instagram activity")
    if nd is not None and no is not None and no < WEAK:
        concerns.append(f"Long notice period ({nd} days)")
    strengths, concerns = strengths[:MAX_ITEMS], list(dict.fromkeys(concerns))[:MAX_ITEMS]

    # the verdict line leads with what the candidate is like; data gaps only when nothing else stands out
    gaps = set(warnings(score, cand, fetches)) - {"Lacks finance background"}
    about = [c for c in concerns if c not in gaps] or concerns
    s0 = _lower_first(strengths[0]) if strengths else ""
    c0 = _lower_first(about[0]) if about else ""
    total = score.get("total", 0)
    no_resume = resume_not_shared(score)
    if no_resume and sec["resume"][1] < 100:   # judge what could be scored: the resume points are still to come
        total = total / (100 - sec["resume"][1]) * 100
    if not score.get("eligible", True):
        why = next((c for c in concerns if "LinkedIn" in c), "a required profile is missing")
        verdict = f"Not eligible: {_lower_first(why)}."
    elif pending:
        verdict = (f"Early read: {s0}. Full picture after Claude's assessment." if s0
                   else "Early read only. Full picture after Claude's assessment.")
    elif total >= 70:
        social = [x for x in strengths if any(n in x for n in ("LinkedIn", "Instagram", "X", "YouTube"))]
        lead = [strengths[0]] + ([social[0]] if social and social[0] != strengths[0] else strengths[1:2])
        verdict = "Strong fit: " + (" and ".join(_lower_first(x) for x in lead) or "high scores throughout") + "."
    elif total >= 50:
        practical_only = not strengths or strengths[0].startswith(("Can join", "Short notice", "Extra reach"))
        verdict = "Promising: " + (("solid scores across social" if no_resume else "solid scores across resume and social")
                                  if practical_only else s0) \
            + (f", but {c0}." if c0 else ".")
    elif total >= 30:
        verdict = "Mixed fit: " + (f"{s0}, but {c0}." if s0 and c0 else f"{s0 or c0 or 'average across the board'}.")
    else:
        verdict = "Weak fit: " + (c0 or ("low scores on social" if no_resume else "low scores across resume and social")) \
            + "."
    if no_resume and score.get("eligible", True):
        verdict += " Resume still to come."
    return {"verdict": verdict, "strengths": strengths, "concerns": concerns}


# ------------------------------------------------------------------ the AI task
def summary(score: dict, cand: dict, fetches: dict, resume_eval: Optional[dict], judgements: dict,
            window_days: int = 90) -> dict:
    """The score summary Claude writes the verdict from (the task's inputs)."""
    sec = section_points(score)
    pts = {"Resume": f"{sec['resume'][0]:g}/{sec['resume'][1]:g}",
           "LinkedIn": f"{sec['linkedin'][0]:g}/{sec['linkedin'][1]:g}",
           "Instagram": f"{sec['instagram'][0]:g}/{sec['instagram'][1]:g}",
           "Notice period": f"{sec['notice'][0]:g}/{sec['notice'][1]:g}",
           "Bonus (X, YouTube)": f"{sec['bonus'][0]:g}"}
    numbers = {}
    for plat in ("linkedin", "instagram", "x", "youtube"):
        if _usable(plat, cand, fetches):
            m = M.compute(fetches[plat], window_days)
            numbers[PLATFORM_NAMES[plat]] = {
                "followers": m["followers"], "posts_per_week": round(m["posts_per_week"] or 0, 2),
                "engagement_pct": None if m["engagement_rate"] is None else round(m["engagement_rate"] * 100, 2),
                "median_views": m["median_views"]}
    res = None
    if resume_eval and resume_eval.get("ok"):
        res = {k: {"score": v["score"], "reason": v["reason"]} for k, v in resume_eval["scores"].items()}
    content = {PLATFORM_NAMES.get(p, p): {"quality": j["content_quality"], "finance_relevance": j["finance_relevance"],
                                          "reason": j.get("reason", "")}
               for p, j in sorted(judgements.items()) if j and not j.get("error") and not j.get("pending")}
    return {"total": score.get("total"), "out_of": 100, "eligible": bool(score.get("eligible", True)),
            "points": pts, "resume_assessment": res, "content_assessment": content, "profile_numbers": numbers,
            "notice_days": cand.get("notice_days"), "location": cand.get("location") or None,
            "warnings": warnings(score, cand, fetches),
            **({"resume_status": "Resume not shared yet; it will be added later. Resume points are 0 for now."}
               if resume_not_shared(score) else {})}


def summary_hash(s: dict) -> str:
    return hashlib.sha256(json.dumps(s, sort_keys=True, default=str).encode("utf-8")).hexdigest()[:16]


def validate(answer) -> dict:
    """Clean an AI verdict answer or raise ValueError."""
    if not isinstance(answer, dict):
        raise ValueError("answer must be a JSON object")
    v = answer.get("verdict")
    if not isinstance(v, str) or not v.strip():
        raise ValueError("verdict must be a non-empty string")
    v = " ".join(v.split()).strip().strip('"“”').strip()
    if len(v) > 160:
        raise ValueError(f"verdict must be one short line (at most 160 characters), got {len(v)}")
    out = {"verdict": v}
    for k in ("strengths", "concerns"):
        items = answer.get(k, [])
        if not isinstance(items, list):
            raise ValueError(f"{k} must be a list")
        if len(items) > MAX_ITEMS:
            raise ValueError(f"{k}: at most {MAX_ITEMS} items, got {len(items)}")
        clean = []
        for it in items:
            if not isinstance(it, str) or not it.strip():
                raise ValueError(f"{k}: every item must be a non-empty string")
            it = " ".join(it.split())
            if len(it) > 120:
                raise ValueError(f"{k}: items must be short (at most 120 characters)")
            clean.append(it)
        out[k] = clean
    return out


def for_candidate(conn, key: str, window_days: int = 90) -> Optional[dict]:
    """The verdict the UI shows: Claude's when it matches the current score, else the generated one.
    -> {verdict, strengths, concerns, source: "claude"|"generated", summary, input_hash} or None if not scored."""
    from . import db
    score = db.load_score(conn, key)
    cand = db.candidate_row(conn, key)
    if score is None or cand is None:
        return None
    fetches = db.load_fetches(conn, key)
    ev = db.get_resume_eval(conn, key)
    judg = {p: j for p, (_, j) in db.get_judgements(conn, key).items()}
    s = summary(score, cand, fetches, ev[1] if ev else None, judg, window_days)
    ih = summary_hash(s)
    stored = db.get_verdict(conn, key)
    if stored and stored[0] == ih:
        return {**{k: stored[1][k] for k in ("verdict", "strengths", "concerns")}, "source": "claude",
                "summary": s, "input_hash": ih}
    return {**generate(score, cand, fetches), "source": "generated", "summary": s, "input_hash": ih}
