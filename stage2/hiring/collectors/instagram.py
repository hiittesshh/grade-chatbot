"""Instagram via Instaloader (logged-in dummy account). UNVERIFIED against the live site."""
from __future__ import annotations

from datetime import timedelta
from pathlib import Path

from ..config import data_path
from ..models import FetchResult, Post, Profile, parse_dt, to_int, utcnow
from .base import Collector, handle_from_url


def post_to_dict(p) -> dict:
    """Pull plain values from an instaloader.Post (kept separate so normalise() is testable)."""
    return {"shortcode": p.shortcode, "date_utc": p.date_utc.isoformat(), "caption": p.caption or "",
            "likes": p.likes, "comments": p.comments, "is_video": p.is_video,
            "typename": p.typename, "product_type": getattr(p, "product_type", None),
            "video_view_count": p.video_view_count if p.is_video else None}


def normalise(profile: dict, posts: list[dict]) -> tuple[Profile, list[Post]]:
    prof = Profile(platform="instagram", handle=profile.get("username", ""),
                   url=f"https://www.instagram.com/{profile.get('username', '')}/",
                   followers=to_int(profile.get("followers")), bio=profile.get("biography", "") or "",
                   is_company_account=False)
    out = []
    for p in posts:
        if p.get("product_type") == "clips":
            t = "reel"
        elif p.get("is_video"):
            t = "video"
        else:
            t = "image"
        dt = parse_dt(p.get("date_utc"))
        out.append(Post(id=p.get("shortcode", ""), date=dt.isoformat() if dt else "",
                        text=p.get("caption", "") or "", type=t, likes=to_int(p.get("likes")),
                        comments=to_int(p.get("comments")), shares=None,
                        views=to_int(p.get("video_view_count"))))
    return prof, out


class InstagramCollector(Collector):
    platform, name = "instagram", "instaloader"

    def _fetch(self, handle: str) -> FetchResult:
        import instaloader

        user = handle_from_url(handle)
        creds = self.secrets.get("instagram", {})
        L = instaloader.Instaloader(quiet=True, download_pictures=False, download_videos=False,
                                    download_video_thumbnails=False, save_metadata=False,
                                    compress_json=False, max_connection_attempts=1)
        sess = Path(creds.get("session_file") or data_path("sessions/instagram.session"))
        if creds.get("sessionid") and creds.get("csrftoken"):
            # Reuse a logged-in browser session instead of a password login.
            cookies = {"sessionid": creds["sessionid"], "csrftoken": creds["csrftoken"]}
            if creds.get("ds_user_id"):
                cookies["ds_user_id"] = str(creds["ds_user_id"])
            L.load_session(creds.get("username") or "cookie-session", cookies)
        elif creds.get("username"):
            if sess.exists():
                L.load_session_from_file(creds["username"], str(sess))
            else:
                L.login(creds["username"], creds.get("password", ""))
                sess.parent.mkdir(parents=True, exist_ok=True)
                L.save_session_to_file(str(sess))
        self.pacer.wait()
        prof = instaloader.Profile.from_username(L.context, user)
        pdict = {"username": prof.username, "followers": prof.followers, "biography": prof.biography,
                 "is_business_account": prof.is_business_account}
        cutoff = utcnow() - timedelta(days=self.window_days)
        posts = []
        old_seen = 0
        for i, p in enumerate(prof.get_posts()):
            # Instagram returns posts 12 per request: pause per page, not per post.
            if i and i % 12 == 0:
                self.pacer.wait()
            if p.date_utc.replace(tzinfo=cutoff.tzinfo) < cutoff:
                # Up to 3 pinned posts come first whatever their date, and Instaloader does not always
                # mark them as pinned. Only stop after more old posts than a profile can pin.
                old_seen += 1
                if old_seen > 3:
                    break
                continue
            posts.append(post_to_dict(p))
        profile, norm = normalise(pdict, posts)
        return FetchResult(platform="instagram", source=self.name, profile=profile, posts=norm,
                           raw={"profile": pdict, "posts": posts})
