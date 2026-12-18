"""Config (config.toml) and secrets (secrets.toml) loading."""
from __future__ import annotations

import os
import tomllib
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent

DEFAULT_CONFIG: dict[str, Any] = {
    "general": {"window_days": 90, "data_dir": "data", "db_path": "data/hiring.db"},
    "pacing": {"min_seconds": 4.0, "max_seconds": 12.0},
    # Which collector each platform uses. Switch a platform to "apify" after the pilot - no code change.
    "collectors": {"linkedin": "linkedin_api", "instagram": "instaloader",
                   "x": "twscrape", "youtube": "youtube_api"},
    "apify": {
        "timeout_seconds": 300,
        "actors": {
            "linkedin": "apimaestro~linkedin-profile-posts",
            "instagram": "apify~instagram-scraper",
            "x": "apidojo~tweet-scraper",
            "youtube": "streamers~youtube-scraper",
        },
    },
    # mode "files": Claude Code does the AI judgement via assess/ files (no API key). "api": Anthropic API.
    "ai": {"mode": "files", "assess_dir": "assess"},
    "resume": {"model": "claude-sonnet-5-5", "max_chars": 15000},
    "content_labels": {"enabled": True, "model": "claude-sonnet-5-5"},
}


def _merge(base: dict, over: dict) -> dict:
    out = dict(base)
    for k, v in over.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _merge(out[k], v)
        else:
            out[k] = v
    return out


def load_toml(path: Path) -> dict:
    if not path.exists():
        return {}
    with open(path, "rb") as f:
        return tomllib.load(f)


def load_config(path: str | Path | None = None) -> dict:
    p = Path(path) if path else ROOT / "config.toml"
    cfg = _merge(DEFAULT_CONFIG, load_toml(p))
    if os.environ.get("HIRING_DB"):          # lets the dashboard/demo point at another database
        cfg["general"]["db_path"] = os.environ["HIRING_DB"]
    if os.environ.get("HIRING_DATA_DIR"):
        cfg["general"]["data_dir"] = os.environ["HIRING_DATA_DIR"]
    return cfg


def load_secrets(path: str | Path | None = None) -> dict:
    p = Path(path) if path else ROOT / "secrets.toml"
    s = load_toml(p)
    # environment variables win
    if os.environ.get("ANTHROPIC_API_KEY"):
        s.setdefault("anthropic", {})["api_key"] = os.environ["ANTHROPIC_API_KEY"]
    if os.environ.get("APIFY_TOKEN"):
        s.setdefault("apify", {})["token"] = os.environ["APIFY_TOKEN"]
    if os.environ.get("YOUTUBE_API_KEY"):
        s.setdefault("youtube", {})["api_key"] = os.environ["YOUTUBE_API_KEY"]
    return s
