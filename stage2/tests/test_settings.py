import pytest

from hiring import settings as S

CONFIG = """# top comment
[collectors]        # which scraper
linkedin  = "linkedin_api"
instagram = "instaloader"
x         = "twscrape"
youtube   = "youtube_api"

[ai]
mode = "files"
"""

SECRETS = """[youtube]
api_key = ""            # key

[apify]
token = ""              # or env APIFY_TOKEN
"""


def _files(tmp_path, secrets=SECRETS):
    c, s = tmp_path / "config.toml", tmp_path / "secrets.toml"
    c.write_text(CONFIG, encoding="utf-8")
    s.write_text(secrets, encoding="utf-8")
    return c, s


def test_turning_on_needs_a_token(tmp_path):
    c, s = _files(tmp_path)
    with pytest.raises(ValueError):
        S.set_apify(True, None, c, s)
    assert 'linkedin  = "linkedin_api"' in c.read_text()


def test_on_then_off_keeps_comments_and_youtube(tmp_path):
    import tomllib
    c, s = _files(tmp_path)
    S.set_apify(True, "apify_api_abc", c, s)
    cfg = tomllib.loads(c.read_text())
    assert cfg["collectors"] == {"linkedin": "apify", "instagram": "apify", "x": "apify", "youtube": "youtube_api"}
    assert S.apify_enabled(cfg)
    assert S.saved_token(s) == "apify_api_abc"
    assert "# which scraper" in c.read_text() and "# or env APIFY_TOKEN" in s.read_text()
    S.set_apify(False, None, c, s)
    cfg = tomllib.loads(c.read_text())
    assert cfg["collectors"]["linkedin"] == "linkedin_api" and cfg["collectors"]["instagram"] == "instaloader"
    assert S.saved_token(s) == "apify_api_abc"   # turning off keeps the token


def test_adds_apify_section_when_missing(tmp_path):
    c, s = _files(tmp_path, secrets="[youtube]\napi_key = \"\"\n")
    S.set_apify(True, "tok", c, s)
    assert S.saved_token(s) == "tok"


def test_set_collector_per_platform_keeps_comments(tmp_path):
    import tomllib
    c, s = _files(tmp_path, secrets='[apify]\ntoken = "tok"\n')
    S.set_collector("linkedin", "apify", c, s)
    cfg = tomllib.loads(c.read_text())
    assert cfg["collectors"] == {"linkedin": "apify", "instagram": "instaloader", "x": "twscrape",
                                 "youtube": "youtube_api"}
    assert S.collector_choice(cfg, "linkedin") == "apify" and S.collector_choice(cfg, "instagram") == "free"
    assert S.collector_choice(cfg, "youtube") == "official_api" and not S.apify_enabled(cfg)
    assert "# which scraper" in c.read_text() and "# top comment" in c.read_text()
    S.set_collector("linkedin", "free", c, s)
    assert tomllib.loads(c.read_text())["collectors"]["linkedin"] == "linkedin_api"


def test_set_collector_rejects_bad_input_and_needs_token(tmp_path):
    c, s = _files(tmp_path)
    for args in (("youtube", "apify"), ("linkedin", "paid")):
        with pytest.raises(ValueError):
            S.set_collector(*args, c, s)
    with pytest.raises(ValueError, match="token"):
        S.set_collector("instagram", "apify", c, s)
    assert c.read_text() == CONFIG                                  # nothing written


def test_set_collectors_saves_token_then_applies_all(tmp_path):
    import tomllib
    c, s = _files(tmp_path)
    with pytest.raises(ValueError):                                 # no token: config untouched
        S.set_collectors({"linkedin": "free", "x": "apify"}, None, c, s)
    assert c.read_text() == CONFIG
    S.set_collectors({"linkedin": "apify", "instagram": "free", "x": "apify"}, "apify_api_new", c, s)
    cfg = tomllib.loads(c.read_text())["collectors"]
    assert (cfg["linkedin"], cfg["instagram"], cfg["x"]) == ("apify", "instaloader", "apify")
    assert S.saved_token(s) == "apify_api_new"
