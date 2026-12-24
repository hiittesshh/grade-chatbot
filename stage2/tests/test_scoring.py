import copy

import pytest

from hiring import metrics as M
from hiring import scoring as S
from hiring.models import FetchResult, Post, Profile

R = S.load_rubric()


def fetch(plat, followers, n_posts, likes=0, comments=0, views=None, company=False, window=90):
    prof = Profile(platform=plat, handle="h", followers=followers, is_company_account=company,
                   subscribers=followers if plat == "youtube" else None)
    posts = [Post(id=str(i), date="2026-12-01T00:00:00+00:00", text=f"post {i}", likes=likes,
                  comments=comments, views=views) for i in range(n_posts)]
    return FetchResult(platform=plat, source="fixture", profile=prof, posts=posts)


def resume(f=3, a=3, n=3):
    return {"ok": True, "scores": {k: {"score": v, "reason": "r", "quote_found": True}
                                   for k, v in (("finance", f), ("ai", a), ("numbers", n))}}


def judge(q=3, rel=3, cred=3):
    return {"content_quality": q, "finance_relevance": rel, "credibility": cred,
            "credibility_signals": [], "reason": "ok"}


def cand(notice=0, **profiles):
    base = {"linkedin": {"handle": "l", "is_company": False}, "instagram": {"handle": "i", "is_company": False}}
    base.update(profiles)
    return {"profiles": base, "notice_days": notice, "notice_raw": ""}


def perfect_fetches():
    return {"linkedin": fetch("linkedin", 20000, 52, likes=1500),
            "instagram": fetch("instagram", 30000, 52, likes=2500)}


PERFECT_J = {"linkedin": judge(5, 5, 5), "instagram": judge(5, 5, 5)}


# ---------------- rubric sanity
def test_default_rubric_is_consistent():
    assert S.rubric_warnings(R) == []


def test_rubric_roundtrip(tmp_path):
    p = tmp_path / "r.toml"
    r = copy.deepcopy(R)
    r["linkedin"]["activity"] = 7
    S.save_rubric(r, p)
    assert S.load_rubric(p)["linkedin"]["activity"] == 7
    assert any("add up" in w for w in S.rubric_warnings(S.load_rubric(p)))


# ---------------- metrics
def test_metrics_hand_calc():
    res = fetch("instagram", 1000, 18, likes=30, comments=10, views=500)
    m = M.compute(res, 90)
    assert m["posts_per_week"] == pytest.approx(18 / (90 / 7))     # 1.4
    assert m["engagement_rate"] == pytest.approx(0.04)             # (30+10)/1000
    assert m["median_views"] == 500 and m["type_mix"] == {"text": 1.0}


def test_metrics_missing_stays_none():
    res = FetchResult.failure("x", "twscrape", "boom")
    m = M.compute(res)
    assert m["followers"] is None and m["posts_per_week"] is None and m["engagement_rate"] is None
    nolikes = FetchResult(platform="x", source="s", profile=Profile("x", "h", followers=100),
                          posts=[Post("1", "2026-12-01T00:00:00+00:00")])
    assert M.compute(nolikes)["engagement_rate"] is None


def test_metrics_median_views():
    posts = [Post(str(i), "2026-12-01T00:00:00+00:00", views=v) for i, v in enumerate([100, 900, 300, None])]
    res = FetchResult(platform="youtube", source="s", profile=Profile("youtube", "h", followers=10), posts=posts)
    assert M.compute(res)["median_views"] == 300


# ---------------- bands
@pytest.mark.parametrize("val,expected", [(0.49, "weak"), (0.5, "ok"), (0.99, "ok"), (1, "good"),
                                          (2.99, "good"), (3, "excellent"), (10, "excellent")])
def test_posts_per_week_bands(val, expected):
    assert S.band_for(val, R["thresholds"]["posts_per_week"], R)[0] == expected


def test_band_fractions():
    assert S.band_for(3, R["thresholds"]["posts_per_week"], R)[1] == 1.0
    assert S.band_for(0.1, R["thresholds"]["posts_per_week"], R)[1] == 0.25
    assert S.band_for(None, [1], R) == ("missing", 0.0)


# ---------------- full hand-calculated score
def test_hand_calculated_total():
    f = {"linkedin": fetch("linkedin", 3000, 30, likes=100, comments=20),
         "instagram": fetch("instagram", 6000, 9, likes=100, comments=50)}
    j = {"linkedin": judge(4, 4, 3), "instagram": judge(3, 3)}
    r = S.score_candidate(R, cand(notice=10), resume(4, 3, 5), f, j)
    rows = {(x.section, x.key): x for x in r.rows}
    # LinkedIn: ppw 2.33 good .75*6=4.5; eng 4% good .75*8=6; reach 3000 good .75*4=3;
    #           quality avg 4 -> .75*4=3; credibility 3 -> .5*3=1.5  => 18
    assert rows[("linkedin", "activity")].points == 4.5 and rows[("linkedin", "activity")].band == "good"
    assert rows[("linkedin", "engagement")].points == 6
    assert rows[("linkedin", "reach")].points == 3
    assert rows[("linkedin", "quality")].points == 3 and rows[("linkedin", "credibility")].points == 1.5
    # Instagram: ppw .7 ok .5*5=2.5; eng 2.5% ok .5*6=3; reach 6000 good .75*4=3; quality 3 -> .5*5=2.5 => 11
    assert rows[("instagram", "activity")].band == "ok" and rows[("instagram", "activity")].points == 2.5
    assert rows[("instagram", "engagement")].points == 3
    assert rows[("instagram", "reach")].points == 3 and rows[("instagram", "quality")].points == 2.5
    # Resume: 4 -> .75*15=11.25; 3 -> .5*10=5; 5 -> 20 => 36.25 ; practical immediate? notice 10 -> up to 15 -> 8
    assert r.resume_points == 36.25 and r.social_points == 29 and r.practical_points == 8
    assert r.total == 73.25 and r.eligible and r.bonus_points == 0


def test_zero_activity_gives_zero_not_weak():
    f = {"linkedin": fetch("linkedin", 3000, 0), "instagram": fetch("instagram", 3000, 0)}
    r = S.score_candidate(R, cand(), resume(), f, {"linkedin": judge(), "instagram": judge()})
    rows = {(x.section, x.key): x for x in r.rows}
    assert rows[("linkedin", "activity")].band == "none" and rows[("linkedin", "activity")].points == 0
    assert rows[("linkedin", "engagement")].points == 0 and r.eligible


# ---------------- LinkedIn missing rule
@pytest.mark.parametrize("variant", ["not_shared", "company_only"])
def test_linkedin_missing_not_eligible(variant):
    f = perfect_fetches()
    c = cand()
    if variant == "not_shared":
        del c["profiles"]["linkedin"]
    else:
        c["profiles"]["linkedin"]["is_company"] = True
    r = S.score_candidate(R, c, resume(5, 5, 5), f, PERFECT_J)
    assert not r.eligible and S.LINKEDIN_MISSING in r.flag_texts
    assert r.social_points == 0
    assert all(x.points == 0 for x in r.rows if x.section in ("linkedin", "instagram"))


@pytest.mark.parametrize("variant", ["scrape_failed", "not_fetched"])
def test_linkedin_shared_but_unread_stays_eligible(variant):
    """A profile we could not read yet is our gap, not the candidate's: score 0 for it, say so, never block."""
    f = perfect_fetches()
    if variant == "scrape_failed":
        f["linkedin"] = FetchResult.failure("linkedin", "linkedin_api", "challenge required")
    else:
        del f["linkedin"]
    r = S.score_candidate(R, cand(), resume(5, 5, 5), f, PERFECT_J)
    assert r.eligible and S.LINKEDIN_MISSING not in r.flag_texts
    assert "LinkedIn not checked yet: scores 0/25 for now" in r.flag_texts
    assert sum(x.points for x in r.rows if x.section == "linkedin") == 0
    assert r.social_points == 20                     # Instagram still counts


def test_ineligible_ranks_below_higher_scoring_eligible():
    good = S.score_candidate(R, cand(), resume(1, 1, 1), {"linkedin": fetch("linkedin", 100, 1, likes=1),
                                                          "instagram": fetch("instagram", 100, 1, likes=1)},
                             {"linkedin": judge(), "instagram": judge()})
    c2 = cand(notice=0)
    del c2["profiles"]["linkedin"]
    bad = S.score_candidate(R, c2, resume(5, 5, 5), perfect_fetches(), PERFECT_J)
    assert bad.total > good.total and not bad.eligible
    ranks = S.rank({"good": good, "bad": bad})
    assert ranks == {"good": 1, "bad": 2}


def test_linkedin_policy_configurable():
    r2 = copy.deepcopy(R)
    r2["missing"]["linkedin"] = "zero"
    c = cand()
    del c["profiles"]["linkedin"]
    r = S.score_candidate(r2, c, resume(), perfect_fetches(), PERFECT_J)
    assert r.eligible and "LinkedIn missing: scores 0/25" in r.flag_texts


def test_instagram_missing_scores_zero_with_flag_but_not_rejected():
    c = cand()
    del c["profiles"]["instagram"]
    f = {"linkedin": perfect_fetches()["linkedin"]}
    r = S.score_candidate(R, c, resume(), f, PERFECT_J)
    assert r.eligible and r.social_points == 25
    assert "Instagram missing: scores 0/20" in r.flag_texts
    assert sum(x.points for x in r.rows if x.section == "instagram") == 0


def test_instagram_policy_can_be_ineligible():
    r2 = copy.deepcopy(R)
    r2["missing"]["instagram"] = "ineligible"
    c = cand()
    del c["profiles"]["instagram"]
    assert not S.score_candidate(r2, c, resume(), {"linkedin": perfect_fetches()["linkedin"]}, PERFECT_J).eligible


# ---------------- bonus add-ons and cap
def test_perfect_candidate_is_100():
    r = S.score_candidate(R, cand(notice=0), resume(5, 5, 5), perfect_fetches(), PERFECT_J)
    assert (r.resume_points, r.social_points, r.practical_points, r.total) == (45, 45, 10, 100)


def test_bonus_capped_at_100():
    f = perfect_fetches()
    f["x"] = fetch("x", 50000, 90, likes=5000)
    f["youtube"] = fetch("youtube", 50000, 90, likes=5000)
    c = cand(notice=0, x={"handle": "x", "is_company": False}, youtube={"handle": "y", "is_company": False})
    r = S.score_candidate(R, c, resume(5, 5, 5), f, PERFECT_J)
    assert r.bonus_points == 10          # 5 + 5, all bands excellent
    assert r.total == 100                # capped, not 110


def test_bonus_hand_calc_and_added_below_cap():
    f = {"linkedin": fetch("linkedin", 100, 1, likes=1), "instagram": fetch("instagram", 100, 1, likes=1),
         "x": fetch("x", 3000, 90, likes=100, comments=20)}   # ppw 7 excellent; 4% good; 3000 good
    c = cand(x={"handle": "x", "is_company": False})
    base = S.score_candidate(R, cand(), resume(), {k: f[k] for k in ("linkedin", "instagram")},
                             {"linkedin": judge(), "instagram": judge()})
    r = S.score_candidate(R, c, resume(), f, {"linkedin": judge(), "instagram": judge()})
    assert r.bonus_points == pytest.approx(5 * (1.0 + 0.75 + 0.75) / 3, abs=0.01)
    assert r.total == pytest.approx(base.total + r.bonus_points, abs=0.02)


def test_missing_or_failed_x_youtube_costs_nothing():
    base = S.score_candidate(R, cand(), resume(), perfect_fetches(), PERFECT_J)
    c = cand(x={"handle": "x", "is_company": False}, youtube={"handle": "y", "is_company": False})
    f = perfect_fetches()
    f["x"] = FetchResult.failure("x", "twscrape", "blocked")
    r = S.score_candidate(R, c, resume(), f, PERFECT_J)
    assert r.total == base.total and r.bonus_points == 0
    assert not any(fl.severity == "block" for fl in r.flags)


# ---------------- practical fit
@pytest.mark.parametrize("days,pts", [(0, 10), (1, 8), (15, 8), (16, 6), (30, 6), (31, 3), (60, 3), (61, 0), (180, 0)])
def test_notice_period_mapping(days, pts):
    r = S.score_candidate(R, cand(notice=days), resume(), perfect_fetches(), PERFECT_J)
    assert r.practical_points == pts


def test_notice_missing_flagged_not_silent():
    r = S.score_candidate(R, cand(notice=None), resume(), perfect_fetches(), PERFECT_J)
    assert r.practical_points == 0 and any("Notice period missing" in t for t in r.flag_texts)


def test_location_and_ctc_not_scored():
    c = cand(notice=0)
    c.update({"location": "Mars", "expected_ctc": 9999, "work_mode": "remote"})
    a = S.score_candidate(R, c, resume(), perfect_fetches(), PERFECT_J)
    b = S.score_candidate(R, cand(notice=0), resume(), perfect_fetches(), PERFECT_J)
    assert a.total == b.total
    assert "budget" not in str(R).lower()


# ---------------- lacks-finance flag
def test_lacks_finance_flag_social_and_resume():
    r = S.score_candidate(R, cand(), resume(2, 5, 5), perfect_fetches(), PERFECT_J)    # social 45 >= 31.5
    assert S.LACKS_FINANCE in r.flag_texts
    r = S.score_candidate(R, cand(), resume(3, 5, 5), perfect_fetches(), PERFECT_J)
    assert S.LACKS_FINANCE not in r.flag_texts


def test_lacks_finance_not_raised_when_social_weak():
    f = {"linkedin": fetch("linkedin", 100, 1, likes=1), "instagram": fetch("instagram", 100, 1, likes=1)}
    r = S.score_candidate(R, cand(), resume(1, 1, 1), f, {"linkedin": judge(3, 3), "instagram": judge(3, 3)})
    assert S.LACKS_FINANCE not in r.flag_texts


def test_lacks_finance_via_ai_relevance_and_threshold_config():
    j = {"linkedin": judge(5, 1, 5), "instagram": judge(5, 5, 5)}
    r = S.score_candidate(R, cand(), resume(5, 5, 5), perfect_fetches(), j)
    assert S.LACKS_FINANCE in r.flag_texts
    # configurable: raise the bar so relevance 2 no longer counts as low
    r2 = copy.deepcopy(R)
    r2["flags"]["lacks_finance"]["relevance_low_max"] = 0
    assert S.LACKS_FINANCE not in S.score_candidate(r2, cand(), resume(5, 5, 5), perfect_fetches(), j).flag_texts
    # configurable: finance_max
    r3 = copy.deepcopy(R)
    r3["flags"]["lacks_finance"]["finance_max"] = 3
    assert S.LACKS_FINANCE in S.score_candidate(r3, cand(), resume(3, 5, 5), perfect_fetches(), PERFECT_J).flag_texts


# ---------------- company accounts
def test_company_account_excluded_from_social_score():
    c = cand(notice=0)
    c["profiles"]["instagram"]["is_company"] = True
    f = perfect_fetches()    # company Instagram has perfect numbers
    r = S.score_candidate(R, c, resume(5, 5, 5), f, PERFECT_J)
    assert r.social_points == 25                     # only LinkedIn counts
    assert sum(x.points for x in r.rows if x.section == "instagram") == 0
    assert r.company_accounts and r.company_accounts[0]["platform"] == "instagram"
    assert r.company_accounts[0]["metrics"]["followers"] == 30000
    assert r.eligible and "Instagram missing: scores 0/20" in r.flag_texts


def test_company_evidence_text_for_resume_ai():
    c = cand()
    c["profiles"]["instagram"]["is_company"] = True
    f = perfect_fetches()
    f["instagram"].posts[0].text = "Campaign hit 4.2x ROAS"
    txt = S.company_evidence_text(c, f)
    assert "instagram company account" in txt and "4.2x ROAS" in txt and "30000" in txt
    assert "linkedin" not in txt                      # personal accounts are not evidence here
    assert S.company_evidence_text(cand(), perfect_fetches()) == ""


# ---------------- missing data flags
def test_resume_missing_flagged():
    r = S.score_candidate(R, cand(), {"ok": False, "error": "could not read resume: bad pdf"}, perfect_fetches(), PERFECT_J)
    assert r.resume_points == 0 and any("Resume not scored" in t for t in r.flag_texts)


def test_ai_judgement_missing_flagged():
    r = S.score_candidate(R, cand(), resume(), perfect_fetches(), {})
    assert any("AI content judgement missing" in t for t in r.flag_texts)
    assert next(x for x in r.rows if x.key == "quality" and x.section == "linkedin").band == "missing"


def test_resume_only_candidate_is_flagged_not_blocked():
    c = cand()
    c["origin"] = "resume_only"
    r = S.score_candidate(R, c, resume(), perfect_fetches(), PERFECT_J)
    assert r.eligible
    assert "Resume only: no Zoho form answers (notice, CTC, location unknown)" in r.flag_texts
    assert not any(t.startswith("Resume only") for t in S.score_candidate(R, cand(), resume(), perfect_fetches(),
                                                                           PERFECT_J).flag_texts)
