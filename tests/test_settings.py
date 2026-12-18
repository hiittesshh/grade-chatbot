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
