import json
from pathlib import Path

import pytest

from hiring import db, pipeline
from hiring.collectors.base import Collector
from hiring.config import load_config
from hiring.models import FetchResult, Post, Profile
from hiring import scoring
from tests.test_resume import FakeClient, FakeMsg, reply

SHEET = Path(__file__).parent / "fixtures" / "stage1_sheet.csv"


class CountingCollector(Collector):
    calls = []

    def __init__(self, platform, fail=()):
        super().__init__()
        self.platform, self.name, self.fail = platform, "fake", fail

    def _fetch(self, handle):
        CountingCollector.calls.append((self.platform, handle))
        if any(f in handle for f in self.fail):
            raise RuntimeError("blocked")
        posts = [Post(str(i), "2026-12-10T00:00:00+00:00", f"finance post {i}", likes=50, comments=5)
                 for i in range(10)]
        return FetchResult(platform=self.platform, source="fake", raw={"h": handle},
                           profile=Profile(self.platform, handle, followers=1000), posts=posts)


@pytest.fixture
def env(tmp_path, monkeypatch):
    CountingCollector.calls = []
    cfg = load_config()
    cfg["general"] = {**cfg["general"], "data_dir": str(tmp_path / "data"), "db_path": str(tmp_path / "t.db")}
    # fixed 'now' so the fixture posts stay inside the 90-day window
    monkeypatch.setattr("hiring.collectors.base.utcnow", lambda: __import__("datetime").datetime(
        2026, 12, 18, tzinfo=__import__("datetime").timezone.utc))
    return cfg, tmp_path


def j_reply():
    return json.dumps({"labels": ["educational"] * 10, "content_quality": 4, "finance_relevance": 4,
                       "credibility": 3, "credibility_signals": [], "reason": "ok"})


class Router(FakeClient):
    """Resume prompts get the resume reply, content prompts get the judgement reply."""
    def __init__(self):
        super().__init__(None)
        self.n_resume = self.n_judge = 0

    def create(self, **kw):
        if "RESUME:" in kw["messages"][0]["content"]:
            self.n_resume += 1
            return FakeMsg(reply(4, 3, 3))
        self.n_judge += 1
        return FakeMsg(j_reply())


def run(cfg, client, refresh=False, factory=None):
    from hiring.sheet import import_sheet
    cands, _ = import_sheet(SHEET)
    return pipeline.run_candidates(cands, cfg, {}, refresh=refresh, client=client, use_ai=client is not None,
                                   factory=factory or (lambda p: CountingCollector(p)))


def test_rerun_no_duplicates_no_rescrape(env, tmp_path):
    cfg, _ = env
    # give Asha a real resume text file so the resume step runs
    sheet = tmp_path / "s.csv"
    sheet.write_text(SHEET.read_text(encoding="utf-8").replace("resumes/asha2.pdf", str(tmp_path / "a.txt")),
                     encoding="utf-8")
    (tmp_path / "a.txt").write_text("Finance marketer, grew AUM 40% with ChatGPT", encoding="utf-8")
    from hiring.sheet import import_sheet
    cands, _ = import_sheet(sheet)
    client = Router()
    factory = lambda p: CountingCollector(p)  # noqa: E731
    s1 = pipeline.run_candidates(cands, cfg, {}, client=client, factory=factory)
    n_calls, n_res, n_judge = len(CountingCollector.calls), client.n_resume, client.n_judge
    assert s1.candidates == 3 and n_calls > 0 and n_res == 1 and n_judge > 0
    conn = db.connect(cfg["general"]["db_path"])
    assert conn.execute("SELECT COUNT(*) FROM candidates").fetchone()[0] == 3
    assert conn.execute("SELECT COUNT(*) FROM scores").fetchone()[0] == 3
    before = [tuple(r) for r in conn.execute("SELECT candidate_key, total, rank FROM scores ORDER BY 1")]

    s2 = pipeline.run_candidates(cands, cfg, {}, client=client, factory=factory)
    assert len(CountingCollector.calls) == n_calls                   # no re-scrape
    assert client.n_resume == n_res and client.n_judge == n_judge     # no re-billing either
    assert s2.scraped == 0 and s2.skipped_cached > 0
    assert conn.execute("SELECT COUNT(*) FROM candidates").fetchone()[0] == 3
    assert conn.execute("SELECT COUNT(*) FROM fetches").fetchone()[0] == s1.scraped
    assert [tuple(r) for r in conn.execute("SELECT candidate_key, total, rank FROM scores ORDER BY 1")] == before

    pipeline.run_candidates(cands, cfg, {}, refresh=True, client=client, factory=factory)   # --refresh
    assert len(CountingCollector.calls) == n_calls * 2
    assert conn.execute("SELECT COUNT(*) FROM candidates").fetchone()[0] == 3


def test_failed_fetch_is_recorded_and_retried(env):
    cfg, _ = env
    bad = lambda p: CountingCollector(p, fail=("asha-rao",))  # noqa: E731
    s = run(cfg, None, factory=bad)
    assert s.failed_fetches == 1
    conn = db.connect(cfg["general"]["db_path"])
    row = db.get_fetch_row(conn, "asha@example.com", "linkedin")
    assert row["ok"] == 0 and "blocked" in row["error"]
    sc = db.load_score(conn, "asha@example.com")
    texts = [f["text"] for f in sc["flags"]]
    assert sc["eligible"] is True and scoring.LINKEDIN_MISSING not in texts      # unread is not the candidate's fault
    assert any(t.startswith("LinkedIn not checked yet") for t in texts)
    CountingCollector.calls.clear()
    run(cfg, None)                         # failed fetch is retried on re-run; good ones are reused
    assert any(p == "linkedin" and "asha-rao" in h for p, h in CountingCollector.calls)
    assert db.get_fetch_row(conn, "asha@example.com", "linkedin")["ok"] == 1


def test_snapshots_saved_per_fetch(env):
    cfg, tmp = env
    run(cfg, None)
    snaps = list((tmp / "data" / "snapshots").rglob("*.json"))
    assert snaps and json.loads(snaps[0].read_text())["fetch"]["source"] == "fake"
    run(cfg, None, refresh=True)
    assert len(list((tmp / "data" / "snapshots").rglob("*.json"))) > len(snaps)   # history kept


def test_rescore_without_scraping_applies_new_rubric(env):
    cfg, _ = env
    run(cfg, None)
    conn = db.connect(cfg["general"]["db_path"])
    n = len(CountingCollector.calls)
    old = db.load_score(conn, "asha@example.com")["total"]
    rub = scoring.load_rubric()
    rub["practical"]["notice_points"] = [10, 10, 10, 10]
    res = pipeline.rescore_conn(conn, cfg, rub)
    assert len(CountingCollector.calls) == n
    new = db.load_score(conn, "asha@example.com")["total"]
    assert new != old or res["asha@example.com"].practical_points == 10


def test_company_account_ai_evidence(env):
    cfg, tmp = env
    seen = []

    class C(Router):
        def create(self, **kw):
            seen.append(kw["messages"][0]["content"])
            return super().create(**kw)
    sheet = tmp / "s.csv"
    sheet.write_text(SHEET.read_text(encoding="utf-8").replace(",,,Instagram\n", ",,,Instagram\n")
                     .replace("https://drive.example.com/ben.pdf", str(tmp / "b.txt")), encoding="utf-8")
    (tmp / "b.txt").write_text("Brand manager at Bens Brand", encoding="utf-8")
    from hiring.sheet import import_sheet
    cands, _ = import_sheet(sheet)
    pipeline.run_candidates(cands, cfg, {}, client=C(), factory=lambda p: CountingCollector(p))
    ben = [s for s in seen if "Bens Brand" in s]
    assert ben and "COMPANY ACCOUNT RESULTS" in ben[0] and "bensbrand" in ben[0]


def test_one_candidate_crash_does_not_stop_run(env, monkeypatch):
    cfg, _ = env
    orig = pipeline.collect_profiles

    def boom(conn, key, *a, **k):
        if key == "ben@example.com":
            raise RuntimeError("kaboom")
        return orig(conn, key, *a, **k)
    monkeypatch.setattr(pipeline, "collect_profiles", boom)
    s = run(cfg, None)
    assert s.candidates == 3 and any("kaboom" in e for e in s.errors)
    conn = db.connect(cfg["general"]["db_path"])
    assert conn.execute("SELECT COUNT(*) FROM scores").fetchone()[0] == 3
