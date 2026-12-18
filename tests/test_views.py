from hiring import db, pipeline, scoring, views
from tests.test_pipeline import CountingCollector, env, run  # noqa: F401  (fixtures)


def test_ranking_frame_filters_and_csv(env):  # noqa: F811
    cfg, _ = env
    run(cfg, None, factory=lambda p: CountingCollector(p, fail=("bensbrand", "company/bens-brand")))
    conn = db.connect(cfg["general"]["db_path"])
    df = views.ranking_frame(conn)
    assert len(df) == 3 and list(df["rank"]) == [1, 2, 3]
    # not-eligible (no LinkedIn / company-only) always at the bottom
    assert df["eligible"].tolist() == sorted(df["eligible"].tolist(), reverse=True)
    assert df["flags"].str.contains("Scrape failed").any()          # failure is visible, not a silent zero
    assert len(views.filter_frame(df, min_score=1000)) == 0
    assert len(views.filter_frame(df, location="mumbai")) == 1
    n = views.filter_frame(df, max_notice_days=20)
    assert set(n["notice_days"].dropna()) <= {0, 15}
    assert len(views.filter_frame(df, hide_ineligible=True)) == int(df["eligible"].sum())
    csv = views.to_csv(df).decode("utf-8-sig")
    assert csv.splitlines()[0].startswith("rank,name,email") and "key" not in csv.splitlines()[0].split(",")


def test_describe_rubric_plain_english_covers_everything():
    text = "\n".join(t + "\n" + "\n".join(ls) for t, ls in views.describe_rubric(scoring.load_rubric()))
    for must in ("Maximum score 100", "Activity 6", "Engagement rate 8", "immediate = 10",
                 "up to 60 days = 3", "more than 60 days = 0", "Strong social skills", "company accounts",
                 "X can add up to 5", "LinkedIn missing: not eligible", "excellent: 3 or more", "weak: below 0.5"):
        assert must in text, must


def test_candidate_detail(env):  # noqa: F811
    cfg, _ = env
    run(cfg, None)
    conn = db.connect(cfg["general"]["db_path"])
    d = views.candidate_detail(conn, "asha@example.com")
    assert d["score"]["rows"] and d["fetches"]["linkedin"].ok and d["snapshots"]["linkedin"][0]


def test_dashboard_loads_with_demo_data(tmp_path, monkeypatch):
    """Runs the real Streamlit script headlessly against a demo database (no network)."""
    from streamlit.testing.v1 import AppTest
    from hiring import demo
    monkeypatch.setenv("HIRING_DB", str(tmp_path / "demo.db"))
    monkeypatch.setenv("HIRING_DATA_DIR", str(tmp_path / "d"))
    demo.build(str(tmp_path / "demo.db"))
    at = AppTest.from_file(str(__import__("pathlib").Path(__file__).parent.parent / "dashboard.py"), default_timeout=60).run()
    assert not at.exception, at.exception
    assert len(at.dataframe) == 1 and len(at.dataframe[0].value) == 3
    for page in ("Candidate", "Upload and run", "Scoring criteria"):
        at.sidebar.radio[0].set_value(page).run()
        assert not at.exception, (page, at.exception)
    assert at.expander                       # plain-English criteria shown
