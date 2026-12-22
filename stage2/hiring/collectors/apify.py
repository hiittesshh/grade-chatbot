"""Apify fallback via its HTTP API (APIFY_TOKEN). UNVERIFIED: actor ids/inputs/output keys.

Actor ids and extra inputs are configurable in config.toml ([apify.actors], [apify.inputs.<platform>]).
Output normalisation is deliberately tolerant of different key names between actors.
"""
from __future__ import annotations

import requests

from ..models import FetchResult, Post, Profile, parse_dt, to_int
from .base import Collector, handle_from_url

BASE = "https://api.apify.com/v2"


def pick(d: dict, *keys, default=None):
    for k in keys:
        cur, ok = d, True
        for part in k.split("."):
            if isinstance(cur, dict) and part in cur and cur[part] is not None:
                cur = cur[part]
            else:
                ok = False
                break
        if ok:
            return cur
    return default


def _type(item: dict, default: str) -> str:
    pt = str(pick(item, "productType", "product_type", default="")).lower()
    if "clip" in pt or "reel" in pt:
        return "reel"
    t = str(pick(item, "type", "mediaType", default="")).lower()
    if "reel" in t:
        return "reel"
    if "video" in t:
        return "video"
    if "image" in t or "photo" in t or "sidecar" in t:
        return "image"
    return default


def normalise(platform: str, items: list[dict], handle: str) -> tuple[Profile | None, list[Post]]:
    """items: dataset items from the actor. Items may be profile+posts nested or flat posts."""
    if not items:
        return None, []
    first = items[0]
    nested = pick(first, "latestPosts", "posts", "videos", default=None)
    posts_raw = nested if isinstance(nested, list) else items
    src = first
    if platform == "x":
        author = pick(first, "author", "user", default={}) or {}
        src = author if author else first
        followers = pick(src, "followers", "followersCount", "followers_count")
        bio = pick(src, "description", "bio", default="")
    elif platform == "youtube":
        followers = pick(src, "numberOfSubscribers", "subscribers", "channelSubscribers", "subscriberCount")
        bio = pick(src, "channelDescription", "description", default="")
    elif platform == "linkedin":
        followers = pick(src, "followers", "followersCount", "author.followers", "profile.followers")
        bio = pick(src, "headline", "author.headline", "about", default="")
    else:
        followers = pick(src, "followersCount", "followers")
        bio = pick(src, "biography", "bio", default="")
    prof = Profile(platform=platform, handle=handle, url=pick(src, "url", "profileUrl", default=""),
                   followers=to_int(followers), connections=to_int(pick(src, "connections", "connectionsCount")),
                   subscribers=to_int(followers) if platform == "youtube" else None, bio=bio or "")
    out = []
    for p in posts_raw:
        if not isinstance(p, dict):
            continue
        dt = parse_dt(pick(p, "timestamp", "createdAt", "date", "postedAt.date", "posted_at.date", "postedAtISO",
                           "publishedAt", "uploadDate", "date_utc"))
        default_t = {"x": "text", "youtube": "video", "linkedin": "text"}.get(platform, "image")
        likes = pick(p, "likesCount", "likeCount", "likes", "numLikes", "stats.total_reactions", "stats.likes",
                     "stats.reactions")
        comments = pick(p, "commentsCount", "replyCount", "commentCount", "comments", "numComments", "stats.comments")
        shares = pick(p, "retweetCount", "shares", "numShares", "reposts", "stats.reposts")
        out.append(Post(
            id=str(pick(p, "id", "shortCode", "url", "postUrl", "urn", default=len(out))),
            date=dt.isoformat() if dt else "",
            text=str(pick(p, "caption", "text", "fullText", "title", default="") or ""),
            type=_type(p, default_t), likes=count(likes), comments=count(comments), shares=count(shares),
            views=count(pick(p, "videoPlayCount", "videoViewCount", "viewCount", "views", "playCount", "numViews"))))
    return prof, out


def count(value):
    """A count from Apify; negative means hidden (Instagram reports hidden likes as -1), which is unknown, not zero."""
    n = to_int(value)
    return None if n is None or n < 0 else n


def own_linkedin_posts(items: list[dict], own_ids: set[str]) -> list[dict]:
    """Drop reposts and posts written by someone else: their likes belong to the original author.
    A post shared into a group has no author username (the author is the group) and is kept."""
    own = {i.lower() for i in own_ids if i}
    out = []
    for p in items:
        author = str(pick(p, "author.username", default="") or "").lower()
        if p.get("post_type") == "repost" or (author and author not in own):
            continue
        out.append(p)
    return out


def build_input(platform: str, handle: str, url: str, days: int, extra: dict) -> dict:
    """Inputs are capped so we only pay for what the 90-day window can use (Apify bills per result)."""
    from datetime import datetime, timedelta, timezone
    since = (datetime.now(timezone.utc) - timedelta(days=days)).strftime("%Y-%m-%d")
    base = {
        # onlyPostsNewerThan: Apify skips (and does not bill) older posts. Pinned old posts may still come back.
        "instagram": {"directUrls": [url], "resultsType": "posts", "resultsLimit": 100, "onlyPostsNewerThan": since},
        "x": {"twitterHandles": [handle], "maxItems": 50, "sort": "Latest"},
        "youtube": {"startUrls": [{"url": url}], "maxResults": 30, "maxResultsShorts": 30},
        "linkedin": {"username": handle, "limit": 20},
    }[platform]
    base.update(extra or {})
    return base


# Second scraper for platforms whose posts scraper has no follower count: input builder and field reader.
PROFILE_INPUT = {
    "linkedin": lambda h: {"username": h},
    "instagram": lambda h: {"usernames": [h]},
}


def profile_error(platform: str, item: dict) -> str:
    """The profile scraper answers some failures (e.g. its daily free-tier limit) with a message and no profile."""
    if platform == "linkedin" and not item.get("basic_info") and item.get("message"):
        return str(item["message"])
    return ""


def apply_profile(platform: str, profile: Profile, item: dict) -> None:
    if platform == "linkedin":
        basic = item.get("basic_info") or {}
        followers, connections = basic.get("follower_count"), basic.get("connection_count")
        bio = basic.get("headline") or basic.get("about")
    else:  # instagram
        followers, connections = item.get("followersCount"), None
        bio = item.get("biography")
    if followers is not None:
        profile.followers = to_int(followers)
    if connections is not None:
        profile.connections = to_int(connections)
    profile.bio = bio or profile.bio


class ApifyCollector(Collector):
    name = "apify"

    def __init__(self, platform: str, **kw):
        super().__init__(**kw)
        self.platform = platform

    def _fetch(self, handle: str) -> FetchResult:
        token = self.secrets.get("apify", {}).get("token")
        if not token:
            return FetchResult.failure(self.platform, self.name, "APIFY_TOKEN / apify.token missing")
        ap = self.config.get("apify", {})
        actor = ap.get("actors", {}).get(self.platform)
        if not actor:
            return FetchResult.failure(self.platform, self.name, f"no apify actor configured for {self.platform}")
        h = handle_from_url(handle, ("in", "company", "channel"))
        url = handle if "://" in handle else {
            "instagram": f"https://www.instagram.com/{h}/", "x": f"https://x.com/{h}",
            "youtube": f"https://www.youtube.com/@{h}", "linkedin": f"https://www.linkedin.com/in/{h}/"}[self.platform]
        payload = build_input(self.platform, h, url, self.window_days, ap.get("inputs", {}).get(self.platform, {}))
        timeout = int(ap.get("timeout_seconds", 300))
        # No pacing: Apify runs on its own infrastructure, not our accounts.
        r = requests.post(f"{BASE}/acts/{actor}/run-sync-get-dataset-items", params={"token": token},
                          json=payload, timeout=timeout)
        if r.status_code >= 300:
            return FetchResult.failure(self.platform, self.name, f"Apify HTTP {r.status_code}: {r.text[:200]}")
        items = r.json()
        raw: dict | list = items
        profile_actor = ap.get("actors", {}).get(f"{self.platform}_profile")
        if self.platform in PROFILE_INPUT and profile_actor:
            # The posts scraper has no follower count; a second scraper reads the profile itself.
            rp = requests.post(f"{BASE}/acts/{profile_actor}/run-sync-get-dataset-items", params={"token": token},
                               json=PROFILE_INPUT[self.platform](h), timeout=timeout)
            if rp.status_code >= 300:
                return FetchResult.failure(self.platform, self.name,
                                           f"Apify profile HTTP {rp.status_code}: {rp.text[:200]}")
            prof_items = rp.json()
            raw = {"posts": items, "profile": prof_items}
            if self.platform == "linkedin":
                # public_identifier: the current profile name, which can differ from the one in the shared link
                basic = (prof_items[0] or {}).get("basic_info") or {} if prof_items else {}
                items = own_linkedin_posts(items, {h, basic.get("public_identifier")})
            if not items and prof_items:
                items = [{}]   # profile exists but has no posts
        profile, posts = normalise(self.platform, items, h)
        if profile is None:
            return FetchResult.failure(self.platform, self.name, "Apify returned no data", raw)
        if isinstance(raw, dict) and raw.get("profile"):
            err = profile_error(self.platform, raw["profile"][0] or {})
            if err:
                return FetchResult.failure(self.platform, self.name, f"profile could not be read: {err}", raw)
            apply_profile(self.platform, profile, raw["profile"][0] or {})
            profile.url = profile.url or url
            posts = [p for p in posts if p.date or p.likes is not None]
        return FetchResult(platform=self.platform, source=self.name, profile=profile, posts=posts, raw=raw)
