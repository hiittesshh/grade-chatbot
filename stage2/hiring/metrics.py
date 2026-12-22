"""Per-profile metrics from normalised posts."""
from __future__ import annotations

from collections import Counter
from statistics import median
from typing import Optional

from .models import FetchResult


def compute(res: Optional[FetchResult], window_days: int = 90) -> dict:
    """Missing inputs stay None (never a silent zero). posts_per_week is 0 only when a good fetch had no posts."""
    m = {"followers": None, "posts": None, "posts_per_week": None, "engagement_rate": None,
         "median_views": None, "type_mix": {}, "engagement_posts": 0}
    if res is None or not res.ok or res.profile is None:
        return m
    p = res.profile
    followers = p.subscribers if p.platform == "youtube" and p.subscribers is not None else p.followers
    m["followers"] = followers
    n = len(res.posts)
    m["posts"] = n
    m["posts_per_week"] = n / (window_days / 7.0)
    rates = []
    if followers:
        for post in res.posts:
            if post.likes is None:   # hidden or unknown likes: leave the post out rather than count zero
                continue
            rates.append(((post.likes or 0) + (post.comments or 0)) / followers)
    m["engagement_posts"] = len(rates)
    m["engagement_rate"] = sum(rates) / len(rates) if rates else None
    views = [x.views for x in res.posts if x.views is not None]
    m["median_views"] = float(median(views)) if views else None
    c = Counter(x.type for x in res.posts)
    m["type_mix"] = {k: round(v / n, 4) for k, v in sorted(c.items())} if n else {}
    return m
