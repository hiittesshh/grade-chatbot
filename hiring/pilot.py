"""Scraper pilot: compare scraped numbers with hand-entered expected numbers (PASS/FAIL at 2%)."""
from __future__ import annotations

import csv
from statistics import mean
from typing import Optional

from .models import FetchResult

THRESHOLD_PCT = 2.0
# CSV column -> metric name
EXPECTED_COLS = {"expected_followers": "followers", "expected_posts_90d": "posts_90d",
                 "expected_avg_likes": "avg_likes", "expected_avg_comments": "avg_comments",
                 "expected_avg_views": "avg_views"}


def scraped_metrics(res: FetchResult) -> dict[str, Optional[float]]:
    p = res.profile
    posts = res.posts

    def avg(attr):
        vals = [getattr(x, attr) for x in posts if getattr(x, attr) is not None]
        return mean(vals) if vals else None

    return {"followers": (p.subscribers if p and p.platform == "youtube" and p.subscribers is not None
                          else (p.followers if p else None)),
            "posts_90d": float(len(posts)) if res.ok else None,
            "avg_likes": avg("likes"), "avg_comments": avg("comments"), "avg_views": avg("views")}


def pct_diff(scraped: Optional[float], expected: float) -> Optional[float]:
    if scraped is None:
        return None
    if expected == 0:
        return 0.0 if scraped == 0 else 100.0
    return abs(scraped - expected) / abs(expected) * 100.0


def compare(res: FetchResult, expected: dict[str, Optional[float]]) -> list[dict]:
    """One row per expected metric: status is PASS, FAIL, NO DATA (scraped nothing) or SKIP."""
    got = scraped_metrics(res)
    rows = []
    for metric, exp in expected.items():
        if exp is None:
            continue
        s = got.get(metric)
        d = pct_diff(s, exp)
        status = "NO DATA" if d is None else ("PASS" if d <= THRESHOLD_PCT else "FAIL")
        rows.append({"metric": metric, "expected": exp, "scraped": s, "diff_pct": d, "status": status})
    return rows


def read_pilot_csv(path: str) -> list[dict]:
    out = []
    with open(path, newline="", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            r = {(k or "").strip().lower(): (v or "").strip() for k, v in r.items()}
            if not r.get("platform") or not (r.get("handle") or r.get("url")):
                continue
            exp = {}
            for col, metric in EXPECTED_COLS.items():
                v = r.get(col, "").replace(",", "")
                exp[metric] = float(v) if v else None
            out.append({"platform": r["platform"].lower(), "handle": r.get("handle") or r.get("url"), "expected": exp})
    return out


def format_report(entries: list[tuple[dict, FetchResult, list[dict]]]) -> str:
    lines = ["PILOT REPORT (pass = within %.0f%% of hand-entered number)" % THRESHOLD_PCT, ""]
    per_platform: dict[str, list[str]] = {}
    for spec, res, rows in entries:
        lines.append(f"[{spec['platform']}] {spec['handle']}  via {res.source}  ok={res.ok}"
                     + (f"  ERROR: {res.error}" if not res.ok else ""))
        for r in rows:
            sc = "-" if r["scraped"] is None else f"{r['scraped']:.1f}"
            df = "-" if r["diff_pct"] is None else f"{r['diff_pct']:.2f}%"
            lines.append(f"    {r['metric']:<13} expected {r['expected']:>10.1f}  scraped {sc:>10}  diff {df:>8}  {r['status']}")
            per_platform.setdefault(spec["platform"], []).append(r["status"])
        if not rows:
            per_platform.setdefault(spec["platform"], []).append("NO DATA")
        lines.append("")
    lines.append("PLATFORM VERDICT")
    for plat, sts in per_platform.items():
        ok = all(s == "PASS" for s in sts)
        lines.append(f"  {plat:<10} {'PASS' if ok else 'FAIL'}  ({sts.count('PASS')}/{len(sts)} checks pass)"
                     + ("" if ok else "  -> consider switching to apify in config.toml"))
    return "\n".join(lines)


def run_pilot(csv_path: str, config: dict, secrets: dict) -> str:
    from .collectors import get_collector
    entries = []
    for spec in read_pilot_csv(csv_path):
        res = get_collector(spec["platform"], config, secrets).collect(spec["handle"])
        entries.append((spec, res, compare(res, spec["expected"])))
    return format_report(entries)
