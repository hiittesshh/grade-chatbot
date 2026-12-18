"""Normalised data shape shared by every collector (and Apify fallback)."""
from __future__ import annotations

from dataclasses import dataclass, field, asdict
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

PLATFORMS = ("linkedin", "instagram", "x", "youtube")
POST_TYPES = ("text", "image", "video", "reel", "short")


def site_label(url: str) -> str:
    """Name a shared link's site for HR: Canva and Google Drive by name, anything else is "website"."""
    from urllib.parse import urlparse
    u = (url or "").strip()
    host = (urlparse(u if "://" in u else "https://" + u).hostname or "").lower().removeprefix("www.")
    if host == "canva.com" or host.endswith(".canva.com") or host == "canva.link":
        return "Canva"
    if host in ("drive.google.com", "docs.google.com"):
        return "Google Drive"
    return "website"


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def parse_dt(value: Any) -> Optional[datetime]:
    """Parse ISO strings / epoch seconds / datetimes into aware UTC datetimes."""
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        dt = value
    elif isinstance(value, (int, float)):
        dt = datetime.fromtimestamp(float(value), tz=timezone.utc)
    else:
        s = str(value).strip().replace("Z", "+00:00")
        try:
            dt = datetime.fromisoformat(s)
        except ValueError:
            for fmt in ("%a %b %d %H:%M:%S %z %Y", "%Y-%m-%d %H:%M:%S"):
                try:
                    dt = datetime.strptime(s, fmt)
                    break
                except ValueError:
                    dt = None
            if dt is None:
                return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def to_int(value: Any) -> Optional[int]:
    """Convert to int; None stays None (never silently zero)."""
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        return int(value)
    try:
        return int(float(str(value).replace(",", "")))
    except ValueError:
        return None


@dataclass
class Profile:
    platform: str
    handle: str
    url: str = ""
    followers: Optional[int] = None
    connections: Optional[int] = None   # LinkedIn
    subscribers: Optional[int] = None   # YouTube
    bio: str = ""
    is_company_account: bool = False


@dataclass
class Post:
    id: str
    date: str                  # ISO-8601 UTC
    text: str = ""
    type: str = "text"
    likes: Optional[int] = None
    comments: Optional[int] = None
    shares: Optional[int] = None
    views: Optional[int] = None


@dataclass
class FetchResult:
    platform: str
    source: str                # collector name, e.g. "instaloader"
    ok: bool = True
    error: str = ""
    fetched_at: str = field(default_factory=lambda: utcnow().isoformat())
    profile: Optional[Profile] = None
    posts: list[Post] = field(default_factory=list)
    raw: Any = None            # untouched payload, saved as a snapshot

    def to_dict(self) -> dict:
        return {
            "platform": self.platform,
            "profile": asdict(self.profile) if self.profile else None,
            "posts": [asdict(p) for p in self.posts],
            "fetch": {"source": self.source, "fetched_at": self.fetched_at,
                      "ok": self.ok, "error": self.error},
        }

    @classmethod
    def from_dict(cls, d: dict) -> "FetchResult":
        f = d.get("fetch", {})
        prof = Profile(**d["profile"]) if d.get("profile") else None
        return cls(platform=d["platform"], source=f.get("source", ""), ok=f.get("ok", False),
                   error=f.get("error", ""), fetched_at=f.get("fetched_at", ""),
                   profile=prof, posts=[Post(**p) for p in d.get("posts", [])])

    @classmethod
    def failure(cls, platform: str, source: str, error: str, raw: Any = None) -> "FetchResult":
        return cls(platform=platform, source=source, ok=False, error=error, raw=raw)


def within_window(posts: list[Post], days: int, now: Optional[datetime] = None) -> list[Post]:
    now = now or utcnow()
    cutoff = now - timedelta(days=days)
    out = []
    for p in posts:
        dt = parse_dt(p.date)
        if dt is not None and cutoff <= dt <= now + timedelta(days=1):
            out.append(p)
    return out
