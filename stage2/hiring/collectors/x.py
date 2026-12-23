"""X (Twitter) via twscrape with dummy accounts. UNVERIFIED against the live site."""
from __future__ import annotations

import asyncio
from datetime import timedelta
from pathlib import Path

from ..config import data_path
from ..models import FetchResult, Post, Profile, parse_dt, to_int, utcnow
from .base import Collector, handle_from_url


def normalise(user: dict, tweets: list[dict]) -> tuple[Profile, list[Post]]:
    uname = user.get("username", "")
    prof = Profile(platform="x", handle=uname, url=f"https://x.com/{uname}",
                   followers=to_int(user.get("followersCount")),
                   bio=user.get("rawDescription") or user.get("description") or "")
    out = []
    for t in tweets:
        is_rt = bool(t.get("retweetedTweet"))
        media = t.get("media") or {}
        if media.get("videos") or media.get("animated"):
            ty = "video"
        elif media.get("photos"):
            ty = "image"
        else:
            ty = "text"
        dt = parse_dt(t.get("date"))
        rts, qts = to_int(t.get("retweetCount")), to_int(t.get("quoteCount"))
        shares = None if rts is None and qts is None else (rts or 0) + (qts or 0)
        out.append(Post(id=str(t.get("id")), date=dt.isoformat() if dt else "",
                        text=("RT: " if is_rt else "") + (t.get("rawContent") or t.get("text") or ""),
                        type=ty, likes=to_int(t.get("likeCount")), comments=to_int(t.get("replyCount")),
                        shares=shares, views=to_int(t.get("viewCount"))))
    return prof, out


class XCollector(Collector):
    platform, name = "x", "twscrape"

    async def _run(self, handle: str):
        from twscrape import API

        db = data_path("sessions/accounts.db")
        db.parent.mkdir(parents=True, exist_ok=True)
        api = API(str(db))
        for a in self.secrets.get("x_accounts", []):
            if a.get("username"):
                await api.pool.add_account(a["username"], a.get("password", ""), a.get("email", ""),
                                           a.get("email_password", ""))
        await api.pool.login_all()
        self.pacer.wait()
        u = await api.user_by_login(handle)
        if u is None:
            return None, []
        cutoff = utcnow() - timedelta(days=self.window_days)
        tweets = []
        async for t in api.user_tweets(u.id, limit=400):
            self.pacer.wait()
            d = t.dict()
            dt = parse_dt(d.get("date"))
            if dt and dt < cutoff:
                continue  # tweets arrive newest-first except pinned; keep scanning briefly
            tweets.append(d)
            if len(tweets) >= 400:
                break
        return u.dict(), tweets

    def _fetch(self, handle: str) -> FetchResult:
        h = handle_from_url(handle)
        user, tweets = asyncio.run(self._run(h))
        if user is None:
            return FetchResult.failure("x", self.name, f"user not found: {h}")
        profile, posts = normalise(user, tweets)
        return FetchResult(platform="x", source=self.name, profile=profile, posts=posts,
                           raw={"user": user, "tweets": tweets}, )
