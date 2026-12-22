"""LinkedIn via the unofficial `linkedin-api` library (dummy account), Playwright fallback stub.

UNVERIFIED: linkedin-api's response structure changes often; normalise() is tolerant, and the
pilot decides whether this collector is kept or replaced by Apify.
"""
from __future__ import annotations

from ..models import FetchResult, Post, Profile, parse_dt, to_int
from datetime import datetime, timezone
from .base import Collector, handle_from_url


def urn_to_datetime(urn: str):
    """LinkedIn activity/ugcPost ids embed a ms timestamp in the top bits (id >> 22)."""
    import re
    m = re.search(r"(\d{15,})", urn or "")
    if not m:
        return None
    return datetime.fromtimestamp((int(m.group(1)) >> 22) / 1000, tz=timezone.utc)


def _dig(d, *path):
    for k in path:
        if not isinstance(d, dict):
            return None
        d = d.get(k)
    return d


def normalise(profile: dict, network: dict, posts: list[dict], handle: str,
              is_company: bool = False) -> tuple[Profile, list[Post]]:
    name = " ".join(x for x in (profile.get("firstName"), profile.get("lastName")) if x) or profile.get("name", "")
    bio = profile.get("headline") or profile.get("tagline") or ""
    if profile.get("summary"):
        bio = (bio + "\n" + profile["summary"]).strip()
    prof = Profile(platform="linkedin", handle=handle,
                   url=f"https://www.linkedin.com/{'company' if is_company else 'in'}/{handle}/",
                   followers=to_int(network.get("followersCount") or profile.get("followersCount")),
                   connections=to_int(network.get("connectionsCount")),
                   bio=bio or name, is_company_account=is_company)
    out = []
    for p in posts:
        # Company updates wrap the post as {"urn": ..., "value": {"com.linkedin.voyager.feed.render.UpdateV2": {...}}}
        inner = next((v for k, v in (p.get("value") or {}).items() if k.endswith("UpdateV2")), None) \
            if isinstance(p.get("value"), dict) else None
        if isinstance(inner, dict):
            p = {**inner, "urn": p.get("urn") or _dig(inner, "updateMetadata", "urn")}
        urn = p.get("urn") or _dig(p, "updateMetadata", "urn") or ""
        counts = _dig(p, "socialDetail", "totalSocialActivityCounts") or p.get("counts") or {}
        text = (_dig(p, "commentary", "text", "text") or p.get("text") or "")
        dt = parse_dt(p.get("date")) or urn_to_datetime(urn)
        media = p.get("media_type") or ""
        if not media and isinstance(p.get("content"), dict):
            keys = " ".join(p["content"].keys()).lower()
            media = "video" if "video" in keys else "image" if ("image" in keys or "document" in keys) else ""
        ty = "video" if "video" in media else "image" if media else "text"
        out.append(Post(id=urn or str(len(out)), date=dt.isoformat() if dt else "", text=text, type=ty,
                        likes=to_int(counts.get("numLikes")), comments=to_int(counts.get("numComments")),
                        shares=to_int(counts.get("numShares")), views=to_int(counts.get("numImpressions"))))
    return prof, out


class LinkedInCollector(Collector):
    platform, name = "linkedin", "linkedin_api"

    def _fetch(self, handle: str) -> FetchResult:
        from linkedin_api import Linkedin

        pid = handle_from_url(handle, ("in", "company"))
        is_company = "/company/" in handle
        creds = self.secrets.get("linkedin", {})
        if creds.get("li_at"):
            # Reuse a logged-in browser session instead of a password login.
            from requests.cookies import RequestsCookieJar
            jar = RequestsCookieJar()
            jar.set("li_at", creds["li_at"], domain=".linkedin.com", path="/")
            jsession = creds.get("jsessionid", "").strip().strip('"')
            if jsession:
                jar.set("JSESSIONID", f'"{jsession}"', domain=".www.linkedin.com", path="/")
            api = Linkedin(creds.get("username") or "cookie-session", "", cookies=jar)
        elif creds.get("username"):
            api = Linkedin(creds["username"], creds.get("password", ""))
        else:
            return FetchResult.failure("linkedin", self.name,
                                       "linkedin credentials missing in secrets.toml (li_at cookie or username/password)")
        self.pacer.wait()
        if is_company:
            prof = api.get_company(pid)
            network = {"followersCount": _dig(prof, "followingInfo", "followerCount")}
        else:
            prof = api.get_profile(pid)
            self.pacer.wait()
            network = api.get_profile_network_info(pid) or {}
        self.pacer.wait()
        posts = api.get_company_updates(public_id=pid, max_results=50) if is_company else \
            api.get_profile_posts(public_id=pid, post_count=50)
        profile, norm = normalise(prof, network, posts, pid, is_company)
        return FetchResult(platform="linkedin", source=self.name, profile=profile, posts=norm,
                           raw={"profile": prof, "network": network, "posts": posts})


class LinkedInPlaywrightCollector(Collector):
    """Stub: browser automation fallback, not implemented. Use `apify` for LinkedIn instead."""
    platform, name = "linkedin", "linkedin_playwright"

    def _fetch(self, handle: str) -> FetchResult:
        return FetchResult.failure("linkedin", self.name,
                                   "linkedin_playwright is a stub (not implemented); set collectors.linkedin = \"apify\"")
