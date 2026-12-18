"""YouTube via the official Data API v3 (API key). Fully documented, stable API."""
from __future__ import annotations

import re
from datetime import timedelta

import requests

from ..models import FetchResult, Post, Profile, parse_dt, to_int, utcnow
from .base import Collector, handle_from_url

API = "https://www.googleapis.com/youtube/v3"
SHORT_MAX_SECONDS = 180


def parse_duration(iso: str) -> int:
    m = re.fullmatch(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", iso or "")
    if not m:
        return 0
    d, h, mi, s = (int(x or 0) for x in m.groups())
    return d * 86400 + h * 3600 + mi * 60 + s


def normalise(channel: dict, videos: list[dict], handle: str = "") -> tuple[Profile, list[Post]]:
    """channel: channels.list item; videos: videos.list items (snippet,statistics,contentDetails)."""
    sn, st = channel.get("snippet", {}), channel.get("statistics", {})
    custom = sn.get("customUrl") or handle
    subs = None if st.get("hiddenSubscriberCount") else to_int(st.get("subscriberCount"))
    profile = Profile(platform="youtube", handle=(custom or handle).lstrip("@"),
                      url=f"https://www.youtube.com/channel/{channel.get('id', '')}",
                      followers=subs, subscribers=subs, bio=sn.get("description", ""))
    posts = []
    for v in videos:
        vs, vst = v.get("snippet", {}), v.get("statistics", {})
        secs = parse_duration(v.get("contentDetails", {}).get("duration", ""))
        posts.append(Post(
            id=v.get("id", ""), date=(parse_dt(vs.get("publishedAt")) or utcnow()).isoformat(),
            text=(vs.get("title", "") + "\n" + vs.get("description", "")).strip(),
            type="short" if 0 < secs <= SHORT_MAX_SECONDS else "video",
            likes=to_int(vst.get("likeCount")), comments=to_int(vst.get("commentCount")),
            shares=None, views=to_int(vst.get("viewCount"))))
    return profile, posts


class YouTubeCollector(Collector):
    platform, name = "youtube", "youtube_api"

    def _get(self, path: str, **params):
        key = self.secrets.get("youtube", {}).get("api_key")
        if not key:
            raise RuntimeError("youtube.api_key missing in secrets.toml")
        r = requests.get(f"{API}/{path}", params={**params, "key": key}, timeout=30)
        if r.status_code != 200:
            raise RuntimeError(f"YouTube API {r.status_code}: {r.text[:200]}")
        return r.json()

    def _fetch(self, handle: str) -> FetchResult:
        h = handle_from_url(handle, ("channel", "c", "user"))
        parts = "snippet,statistics,contentDetails"
        if h.startswith("UC") and len(h) == 24:
            data = self._get("channels", part=parts, id=h)
        else:
            data = self._get("channels", part=parts, forHandle=h if h.startswith("@") else "@" + h)
        items = data.get("items", [])
        if not items:
            return FetchResult.failure("youtube", self.name, f"channel not found: {handle}", data)
        ch = items[0]
        uploads = ch["contentDetails"]["relatedPlaylists"]["uploads"]
        cutoff = utcnow() - timedelta(days=self.window_days)
        ids, token, done = [], None, False
        # Official API with a key: no pacing needed (quota, not bot detection, is the limit).
        while not done and len(ids) < 500:
            kw = {"pageToken": token} if token else {}
            try:
                page = self._get("playlistItems", part="contentDetails", playlistId=uploads, maxResults=50, **kw)
            except RuntimeError as e:
                if "404" in str(e) and not ids:
                    break   # channel exists but has no public uploads
                raise
            for it in page.get("items", []):
                dt = parse_dt(it["contentDetails"].get("videoPublishedAt"))
                if dt and dt < cutoff:
                    done = True
                    break
                ids.append(it["contentDetails"]["videoId"])
            token = page.get("nextPageToken")
            if not token:
                break
        videos = []
        for i in range(0, len(ids), 50):
            videos += self._get("videos", part=parts, id=",".join(ids[i:i + 50])).get("items", [])
        profile, posts = normalise(ch, videos, h)
        return FetchResult(platform="youtube", source=self.name, profile=profile, posts=posts,
                           raw={"channel": ch, "videos": videos})
