import json
from datetime import datetime, timezone
from pathlib import Path

from hiring.collectors import Pacer, get_collector
from hiring.collectors import apify, instagram, linkedin, x, youtube
from hiring.collectors.base import Collector, handle_from_url
from hiring.config import load_config
from hiring.models import FetchResult, Profile, within_window
from hiring.pilot import compare, format_report, pct_diff, read_pilot_csv, scraped_metrics

FIX = Path(__file__).parent / "fixtures" / "collectors"
NOW = datetime(2026, 12, 18, tzinfo=timezone.utc)


def load(name):
    return json.loads((FIX / name).read_text())


def test_youtube_normalise():
    d = load("youtube_channel.json")
    prof, posts = youtube.normalise(d["channel"], d["videos"])
    assert prof.subscribers == 12500 and prof.followers == 12500 and prof.handle == "finwise"
    types = {p.id: p.type for p in posts}
    assert types == {"v1": "video", "v2": "short", "v3": "video"}
    recent = within_window(posts, 90, NOW)
    assert [p.id for p in recent] == ["v1", "v2"]
    v1 = posts[0]
    assert (v1.views, v1.likes, v1.comments, v1.shares) == (1000, 100, 10, None)
    assert posts[2].comments is None  # missing stays None, not 0


def test_youtube_hidden_subscribers():
    prof, _ = youtube.normalise({"id": "x", "snippet": {}, "statistics": {"hiddenSubscriberCount": True,
                                                                        "subscriberCount": "5"}}, [])
    assert prof.subscribers is None


def test_duration():
    assert youtube.parse_duration("PT1H2M3S") == 3723
    assert youtube.parse_duration("PT45S") == 45


def test_instagram_normalise():
    d = load("instagram_profile.json")
    prof, posts = instagram.normalise(d["profile"], d["posts"])
    assert prof.followers == 5000 and prof.handle == "fin.creator"
    assert [p.type for p in posts] == ["reel", "image", "image"]
    assert posts[0].views == 9000 and posts[1].views is None


def test_x_normalise():
    d = load("x_user.json")
    prof, posts = x.normalise(d["user"], d["tweets"])
    assert prof.followers == 2000
    assert posts[0].shares == 10 and posts[0].views == 4000
    assert posts[1].type == "image" and posts[1].views is None
    assert posts[2].text.startswith("RT:")


def test_linkedin_normalise_and_urn_date():
    d = load("linkedin_profile.json")
    prof, posts = linkedin.normalise(d["profile"], d["network"], d["posts"], "asha-rao")
    assert prof.followers == 3200 and prof.connections == 500 and not prof.is_company_account
    assert posts[0].likes == 120 and posts[0].comments == 12 and posts[0].shares == 4
    assert posts[1].likes == 3
    dt = linkedin.urn_to_datetime("urn:li:activity:7270000000000000000")
    assert dt is not None and dt.year >= 2024


def test_linkedin_company_flag():
    prof, _ = linkedin.normalise({"name": "Acme"}, {}, [], "acme", is_company=True)
    assert prof.is_company_account and "/company/" in prof.url


def test_apify_normalise():
    d = load("apify_instagram.json")
    prof, posts = apify.normalise("instagram", d, "fin.creator")
    assert prof.followers == 5000
    assert [p.type for p in posts] == ["reel", "image"]
    assert posts[0].views == 9000 and posts[0].likes == 400


def test_apify_missing_token_is_failure_not_crash():
    c = get_collector("instagram", {**load_config(), "collectors": {"instagram": "apify"}}, {})
    res = c.collect("x")
    assert not res.ok and "token" in res.error


def test_collect_wraps_exceptions():
    class Boom(Collector):
        platform, name = "x", "boom"

        def _fetch(self, handle):
            raise RuntimeError("blocked")

    res = Boom(pacer=Pacer(0, 0, sleep=lambda s: None)).collect("h")
    assert not res.ok and "blocked" in res.error and res.profile is None


def test_collect_filters_window_and_requires_profile():
    d = load("instagram_profile.json")

    class Fake(Collector):
        platform, name = "instagram", "fake"

        def _fetch(self, handle):
            prof, posts = instagram.normalise(d["profile"], d["posts"])
            return FetchResult(platform="instagram", source="fake", profile=prof, posts=posts)

    c = Fake()
    c.now = lambda: NOW
    res = c.collect("fin.creator")
    assert res.ok and len(res.posts) == 2


def test_pacer_randomised_and_injectable():
    slept = []
    p = Pacer(2, 5, sleep=slept.append)
    for _ in range(20):
        p.wait()
    assert all(2 <= s <= 5 for s in slept) and len(set(slept)) > 1


def test_handle_from_url():
    assert handle_from_url("https://www.linkedin.com/in/asha-rao/?x=1", ("in",)) == "asha-rao"
    assert handle_from_url("@fin") == "fin"


def test_registry_rejects_wrong_platform():
    cfg = load_config()
    cfg["collectors"]["x"] = "instaloader"
    try:
        get_collector("x", cfg, {})
        assert False
    except ValueError:
        pass


def test_fetchresult_roundtrip():
    d = load("instagram_profile.json")
    prof, posts = instagram.normalise(d["profile"], d["posts"])
    r = FetchResult(platform="instagram", source="s", profile=prof, posts=posts)
    r2 = FetchResult.from_dict(r.to_dict())
    assert r2.profile == prof and r2.posts == posts and r2.ok


def _result():
    d = load("instagram_profile.json")
    prof, posts = instagram.normalise(d["profile"], d["posts"])
    return FetchResult(platform="instagram", source="instaloader", profile=prof, posts=posts[:2])


def test_pilot_compare_pass_and_fail():
    res = _result()
    m = scraped_metrics(res)
    assert m["followers"] == 5000 and m["posts_90d"] == 2 and m["avg_likes"] == 300 and m["avg_views"] == 9000
    rows = compare(res, {"followers": 5000, "avg_likes": 300, "avg_comments": 20, "avg_views": None})
    st = {r["metric"]: r["status"] for r in rows}
    assert st == {"followers": "PASS", "avg_likes": "PASS", "avg_comments": "FAIL"}  # 15 vs 20
    assert pct_diff(5090, 5000) < 2 and pct_diff(5110, 5000) > 2


def test_pilot_no_data_and_report():
    fail = FetchResult.failure("x", "twscrape", "login failed")
    rows = compare(fail, {"followers": 100})
    assert rows[0]["status"] == "NO DATA"
    spec = {"platform": "x", "handle": "h", "expected": {}}
    rep = format_report([(spec, fail, rows)])
    assert "NO DATA" in rep and "FAIL" in rep and "login failed" in rep


def test_read_pilot_csv():
    rows = read_pilot_csv(str(FIX / "pilot_ok.csv"))
    assert rows[0]["platform"] == "instagram" and rows[0]["expected"]["followers"] == 5000

def test_linkedin_company_updates_v2_shape():
    """Real company-update shape (Dec 2026): post wrapped under value.UpdateV2."""
    import json
    from pathlib import Path
    from hiring.collectors.linkedin import normalise
    ups = json.loads((Path(__file__).parent / "fixtures/collectors/linkedin_company_updates_v2.json").read_text())
    _, posts = normalise({"name": "Zerodha"}, {"followersCount": 1}, ups, "zerodha", True)
    assert [p.likes for p in posts] == [4, 15]
    assert posts[0].comments == 0 and posts[0].type == "video"
    assert posts[0].text.startswith("We've made several improvements")

def test_apify_linkedin_posts_shape():
    """Real apimaestro~linkedin-profile-posts output (Dec 2026)."""
    import json
    from pathlib import Path
    from hiring.collectors.apify import normalise
    items = json.loads((Path(__file__).parent / "fixtures/collectors/apify_linkedin_posts.json").read_text())
    _, posts = normalise("linkedin", items, "arvindverse")
    assert posts[0].date.startswith("2026-11-25")
    assert (posts[0].likes, posts[0].comments, posts[0].shares) == (3, 0, 0)
    assert posts[1].likes == 14 and posts[1].comments == 2

def test_apify_instagram_posts_and_profile_shape():
    """Real apify~instagram-scraper + apify~instagram-profile-scraper output (Dec 2026)."""
    import json
    from pathlib import Path
    from hiring.collectors.apify import apply_profile, normalise
    fx = Path(__file__).parent / "fixtures/collectors"
    items = json.loads((fx / "apify_instagram_posts.json").read_text())
    prof_item = json.loads((fx / "apify_instagram_profile.json").read_text())[0]
    profile, posts = normalise("instagram", items, "coinswitch_co")
    apply_profile("instagram", profile, prof_item)
    assert profile.followers == 159908
    assert len(posts) == 26 and all(p.date for p in posts)
    reels = [p for p in posts if p.views is not None]
    assert len(reels) == 13 and all(p.type in ("reel", "video") for p in reels)

def test_apify_linkedin_reposts_are_not_the_candidates_posts():
    """A repost carries the original author's likes (Dec 2026: 9,788 likes credited to a 2.3K-follower profile)."""
    from hiring.collectors.apify import own_linkedin_posts
    def item(i, kind, username):
        return {"url": str(i), "post_type": kind, "author": {"username": username}}
    items = [item(1, "regular", "asha-rao"), item(2, "repost", "swiggy-instamart"), item(3, "quote", "asha-rao"),
             item(4, "regular", None), item(5, "regular", "someone-else"), item(6, "regular", "Asha-New"),
             item(7, "repost", "asha-rao")]
    kept = own_linkedin_posts(items, {"asha-rao", "asha-new", None})
    assert [p["url"] for p in kept] == ["1", "3", "4", "6"]


def test_apify_linkedin_fetch_drops_reposts_and_keeps_profile(monkeypatch):
    from hiring.collectors import apify
    posts = [{"url": "r", "post_type": "repost", "author": {"username": "big-brand"}, "text": "viral",
              "posted_at": {"date": "2026-12-01 10:00:00"}, "stats": {"total_reactions": 9788, "comments": 184}}]
    profile = [{"basic_info": {"public_identifier": "asha-rao", "follower_count": 2342, "headline": "Writer"}}]

    class R:
        status_code = 200
        def __init__(self, d): self.d = d
        def json(self): return self.d
    answers = iter([R(posts), R(profile)])
    monkeypatch.setattr(apify.requests, "post", lambda *a, **k: next(answers))
    cfg = {"apify": {"actors": {"linkedin": "a", "linkedin_profile": "b"}}}
    res = apify.ApifyCollector("linkedin", secrets={"apify": {"token": "t"}}, config=cfg)._fetch("asha-rao")
    assert res.ok and res.posts == [] and res.profile.followers == 2342
    assert res.raw["posts"] == posts   # the untouched data is still saved


def test_apify_hidden_instagram_likes_are_unknown_not_negative():
    from hiring.collectors.apify import normalise
    from hiring import metrics
    from hiring.models import FetchResult
    items = [{"timestamp": "2026-12-10T10:00:00Z", "likesCount": -1, "commentsCount": 7, "videoPlayCount": 790},
             {"timestamp": "2026-12-11T10:00:00Z", "likesCount": 40, "commentsCount": 10}]
    prof, posts = normalise("instagram", items, "x")
    assert posts[0].likes is None and posts[0].comments == 7 and posts[0].views == 790
    prof.followers = 1000
    m = metrics.compute(FetchResult("instagram", "apify", profile=prof, posts=posts), 90)
    assert m["engagement_posts"] == 1 and m["engagement_rate"] == 0.05


def test_apify_linkedin_profile_limit_message_is_a_failure(monkeypatch):
    from hiring.collectors import apify
    posts = [{"url": "a", "post_type": "regular", "author": {"username": "asha-rao"},
              "posted_at": {"date": "2026-12-01 10:00:00"}, "stats": {"total_reactions": 5}}]
    limit = [{"profile_input": "asha-rao", "message": "Daily free-tier limit of 20 profiles reached."}]

    class R:
        status_code = 200
        def __init__(self, d): self.d = d
        def json(self): return self.d
    answers = iter([R(posts), R(limit)])
    monkeypatch.setattr(apify.requests, "post", lambda *a, **k: next(answers))
    cfg = {"apify": {"actors": {"linkedin": "a", "linkedin_profile": "b"}}}
    res = apify.ApifyCollector("linkedin", secrets={"apify": {"token": "t"}}, config=cfg)._fetch("asha-rao")
    assert not res.ok and "Daily free-tier limit" in res.error

