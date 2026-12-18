"""A realistic sample database: 12 fake candidates with varied scores, failures and states. No network.

Used by the web tests and for screenshots:
    .venv\\Scripts\\python -m tests.sample_data data/sample.db
    set HIRING_DB=data/sample.db && .venv\\Scripts\\python -m hiring web
Everything here is invented. It never touches data/hiring.db unless you pass that path (don't).
"""
from __future__ import annotations

import sys
import zlib
from datetime import timedelta
from pathlib import Path

from hiring import assess, db, pipeline, verdict
from hiring.config import load_config
from hiring.models import FetchResult, Post, Profile, utcnow
from hiring.resume import ResumeEval

# name, email, location, notice (raw, days), work mode, current/expected CTC, resume text,
# resume scores (finance, ai, numbers) or "pending", platforms {plat: (followers, posts/week, avg likes, avg comments,
# median views or None) | "fail" | "company"}, content (quality, relevance) or "pending", decision
PEOPLE = [
    ("Priya Nair", "priya.nair@example.com", "Mumbai", ("15 days", 15), "Hybrid", 11, 15,
     "Content lead at Kotak Securities. Grew the investor newsletter to 120k subscribers. "
     "Built an AI-assisted content calendar with ChatGPT and Canva. Ran campaigns with ROAS 5.2x.",
     (5, 4, 5), {"linkedin": (8400, 4.2, 310, 28, 6200), "instagram": (14200, 3.1, 820, 41, 9800),
                 "youtube": (3100, 0.6, 140, 12, 2400)}, (5, 5), "shortlisted"),
    ("Rohan Mehta", "rohan.mehta@example.com", "Bengaluru", ("Immediate", 0), "Remote", 9, 13,
     "Social media manager at a mutual fund distributor. Increased leads 38% in two quarters. "
     "Uses Midjourney and ChatGPT for creative drafts.",
     (4, 4, 4), {"linkedin": (3300, 2.4, 120, 14, None), "instagram": (6100, 2.2, 260, 18, 4100)}, (4, 4),
     "shortlisted"),
    ("Ananya Desai", "ananya.desai@example.com", "Pune", ("1 month", 30), "In office", 8, 12,
     "Lifestyle creator and brand partnerships manager for fashion labels. 40k followers on Instagram.",
     (2, 3, 3), {"linkedin": (15200, 5.0, 520, 61, 11000), "instagram": (40500, 4.4, 2600, 120, 31000)}, (4, 2),
     "maybe"),
    ("Karan Malhotra", "karan.malhotra@example.com", "Delhi", ("2 months", 60), "Hybrid", 12, 18,
     "Marketing associate at HDFC Bank. Launched a credit card campaign that reached 2 million users.",
     (4, 2, 3), {"linkedin": (2100, 1.4, 60, 6, None), "instagram": "fail"}, (3, 4), None),
    ("Sana Sheikh", "sana.sheikh@example.com", "Hyderabad", ("15 days", 15), "Remote", 7, 10,
     "Personal finance educator. Writes threads on SIPs, tax saving and budgeting.",
     "pending", {"linkedin": (4800, 3.0, 190, 22, None), "instagram": (9300, 2.6, 410, 33, 5200)}, "pending", None),
    ("Vikram Iyer", "vikram.iyer@example.com", "Mumbai", ("3 months", 90), "In office", 14, 22,
     "Equity research analyst. Prepared sector reports for institutional clients.",
     (5, 1, 2), {"linkedin": (420, 0.3, 8, 1, None)}, (3, 5), "rejected"),
    ("Meera Pillai", "meera.pillai@example.com", "Chennai", ("Immediate", 0), "Hybrid", 10, 14,
     "Digital marketing at an NBFC. Cut cost per lead by 27%. Manages the brand's Instagram and LinkedIn.",
     (5, 2, 4), {"linkedin": (2900, 1.8, 95, 9, None), "instagram": (3800, 1.2, 150, 10, 2100),
                 "x": (2600, 3.5, 40, 6, None)}, (4, 4), None),
    ("Dev Kapoor", "dev.kapoor@example.com", "Gurugram", ("1 month", 30), "Remote", 9, 12,
     "Freelance video editor for finance YouTubers. Edited 200+ explainers on stocks and crypto.",
     (3, 3, 3), {"instagram": (22000, 3.8, 1500, 70, 18000)}, (4, 4), None),
    ("Tanvi Joshi", "tanvi.joshi@example.com", "Mumbai", ("45 days", 45), "Hybrid", 8, 11,
     "Community manager at a fintech app. Uses Notion AI and ChatGPT daily for content ops.",
     (3, 4, 2), {"linkedin": (1800, 1.1, 48, 5, None), "instagram": (7400, 2.0, 330, 21, 3900)}, (3, 3), None),
    ("Arjun Rao", "arjun.rao@example.com", "Bengaluru", ("", None), "Remote", 6, 9,
     "Runs the LinkedIn page of a wealth-tech startup.",
     (3, 2, 2), {"linkedin": "company", "instagram": (900, 0.4, 20, 2, None)}, (2, 3), None),
    ("Nisha Verma", "nisha.verma@example.com", "Jaipur", ("30 days", 30), "Remote", 7, 10, "",
     "none", {"linkedin": (2300, 1.6, 70, 7, None)}, (3, 4), None),
    ("Ishita Bose", "ishita.bose@example.com", "Kolkata", ("15 days", 15), "Hybrid", 10, 14,
     "Brand marketing at Zerodha partner firm. Grew webinar sign-ups 3x using AI-written email sequences.",
     (4, 4, 4), {"linkedin": (6100, 3.2, 230, 19, None), "instagram": (9100, 2.4, 380, 25, 6400)}, (4, 4), None),
]

# Extra facts about a few candidates (all invented).
DESCRIPTIONS = {
    "meera.pillai@example.com": "I run the Instagram page for Little Heights Media, a children's books brand, and "
                                "share money habits for parents on my own LinkedIn.",
    "priya.nair@example.com": "My personal Instagram, where I explain investing basics in 60-second reels.",
    "nisha.verma@example.com": "Portfolio of my work as a designer for fintech decks.",
}
# (email, platform) -> note: the AI judged this account to be run for someone else; it counts fully
MANAGED = {("meera.pillai@example.com", "instagram"): "Runs this page for Little Heights Media"}
# a non-social link shared instead of a profile
OTHER_LINKS = {"nisha.verma@example.com": "https://www.canva.com/design/DAFsample/view"}

REASONS = {
    "finance": "Finance experience shown: \"{q}\".",
    "ai": "AI use mentioned: \"{q}\".",
    "numbers": "Quantified result: \"{q}\".",
}


def _posts(n: int, likes: int, comments: int, views, start) -> list[Post]:
    return [Post(str(i), (start - timedelta(days=i * 90 / max(n, 1))).isoformat(), f"Post {i} on SIPs and markets",
                 likes=likes + (i % 5) * 3, comments=comments, views=views) for i in range(n)]


def build(db_path: str | Path, data_dir: str | Path | None = None) -> str:
    db_path = Path(db_path)
    data_dir = Path(data_dir or db_path.parent / (db_path.stem + "_files"))
    data_dir.mkdir(parents=True, exist_ok=True)
    if db_path.exists():
        db_path.unlink()
    cfg = load_config()
    cfg["general"] = {**cfg["general"], "db_path": str(db_path), "data_dir": str(data_dir)}
    conn = db.connect(db_path)
    now = utcnow()
    for (name, email, loc, (nraw, nd), mode, cur, exp, text, rs, plats, content, decision) in PEOPLE:
        rfile = data_dir / (email.split("@")[0] + ".txt")
        rfile.write_text(text, encoding="utf-8")
        profiles = {}
        for p, v in plats.items():
            handle = email.split("@")[0].replace(".", "_") + ("_co" if v == "company" else "")
            url = (f"https://www.linkedin.com/{'company' if v == 'company' else 'in'}/{handle}/" if p == "linkedin"
                   else f"https://www.{ {'instagram': 'instagram.com', 'x': 'x.com', 'youtube': 'youtube.com'}[p] }/{handle}")
            profiles[p] = {"handle": handle, "url": url, "is_company": v == "company"}
        cand = {"key": email, "email": email, "phone": "+91 98" + str(zlib.crc32(email.encode()) % 10 ** 8).zfill(8),
                "name": name, "location": loc, "notice_raw": nraw, "notice_days": nd, "work_mode": mode,
                "current_ctc": float(cur), "expected_ctc": float(exp), "resume": "" if rs == "none" else str(rfile), "profiles": profiles,
                "social_description": DESCRIPTIONS.get(email, ""), "other_link": OTHER_LINKS.get(email, "")}
        db.upsert_candidate(conn, cand, resume_text=None if rs == "none" else text)
        for p, v in plats.items():
            if v == "company":
                continue
            if v == "fail":
                res = FetchResult.failure(p, "instaloader", "login required: the profile could not be opened")
            else:
                fol, ppw, lk, cm, views = v
                n = round(ppw * 90 / 7)
                res = FetchResult(platform=p, source="sample", raw={"sample": True},
                                  profile=Profile(p, profiles[p]["handle"], followers=fol, bio="sample",
                                                  connections=int(fol * 0.6) if p == "linkedin" else None),
                                  posts=_posts(n, lk, cm, views, now))
            db.save_fetch(conn, email, res, profiles[p]["handle"], data_dir / "snapshots")
        if rs == "none":
            db.save_resume_eval(conn, email, "none", ResumeEval(ok=False, error="no resume provided").to_dict())
        elif rs == "pending":
            db.save_resume_eval(conn, email, "sample", {"ok": False, **assess.PENDING_MARKER})
        else:
            sentences = [x.strip().rstrip(".") for x in text.split(". ") if x.strip()]

            def quote_for(k):
                hit = {"ai": lambda x: any(w in x for w in ("AI", "ChatGPT", "Midjourney", "Notion")),
                       "numbers": lambda x: any(ch.isdigit() for ch in x)}.get(k, lambda x: True)
                return next((x for x in sentences if hit(x)), sentences[0])
            scores = {k: {"score": sc, "reason": REASONS[k].format(q=quote_for(k)) if sc > 1
                          else "No evidence in resume.", "quote_found": sc > 1}
                      for k, sc in zip(("finance", "ai", "numbers"), rs)}
            db.save_resume_eval(conn, email, "sample", ResumeEval(ok=True, scores=scores, model="claude-code").to_dict())
        for p, v in plats.items():
            if p not in ("linkedin", "instagram") or v in ("company", "fail"):
                continue
            if content == "pending":
                db.save_judgement(conn, email, p, "sample", dict(assess.PENDING_MARKER))
            else:
                q, r = content
                db.save_judgement(conn, email, p, "sample", {
                    "mix": {"educational": 0.6, "promotional": 0.4}, "content_quality": q, "finance_relevance": r,
                    "credibility": max(1, q - 1), "credibility_signals": [],
                    "account": "managed" if (email, p) in MANAGED else "personal",
                    "account_note": MANAGED.get((email, p), "Own account"),
                    "reason": ("Clear, regular explainers on personal finance." if r >= 4 else
                               "Polished posts, mostly lifestyle with little finance." if r <= 2 else
                               "Mixed topics; some market commentary."), "model": "claude-code"})
        if decision:
            db.set_decision(conn, email, decision)
        if name.startswith("Priya"):
            db.set_note(conn, email, "Strong portfolio. Call this week.")
    pipeline.rescore_conn(conn, cfg)
    # Claude-written verdicts for two candidates (the rest use the generated summary)
    for key, v in (("priya.nair@example.com", {
            "verdict": "Best all-rounder: finance content lead with large, engaged audiences.",
            "strengths": ["Finance content lead at a brokerage", "Large, engaged LinkedIn and Instagram",
                          "Quantified campaign results (ROAS 5.2x)"],
            "concerns": ["Expected CTC at the top of the range"]}),
            ("ananya.desai@example.com", {
            "verdict": "Big social reach, but her content and resume are lifestyle, not finance.",
            "strengths": ["Largest following in the pool", "Posts almost daily"],
            "concerns": ["Little finance experience", "Content rarely touches money topics"]})):
        cur = verdict.for_candidate(conn, key)
        db.save_verdict(conn, key, cur["input_hash"], {**v, "model": "claude-code"})
    return f"Sample database with {len(PEOPLE)} candidates at {db_path}"


if __name__ == "__main__":
    print(build(sys.argv[1] if len(sys.argv) > 1 else "data/sample.db"))
