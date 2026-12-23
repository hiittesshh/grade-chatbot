"""Config (config.toml) and secrets (secrets.toml) loading."""
from __future__ import annotations

import copy
import os
import tomllib
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent


def home() -> Path:
    """Folder holding everything that lives on disk (tomls, secrets, resumes, sessions, assess, data).
    HIRING_HOME moves it onto a persistent volume; unset means the project folder, as before."""
    return Path(os.environ["HIRING_HOME"]) if os.environ.get("HIRING_HOME") else ROOT


def read_path(name: str) -> Path:
    """A toml file to read: HIRING_HOME's copy, else the repo's shipped default."""
    p = home() / name
    return p if p.exists() else ROOT / name


def write_path(name: str) -> Path:
    """A toml file to write: always in HIRING_HOME. If it is not there yet, the repo's copy is copied first."""
    p = home() / name
    if not p.exists() and (ROOT / name).exists() and p != ROOT / name:
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes((ROOT / name).read_bytes())
    return p


def secrets_path() -> Path:
    return home() / "secrets.toml"


def data_path(name: str) -> Path:
    """A relative data folder/file (sessions/...). Relative to the working folder as before, unless HIRING_HOME is set."""
    return home() / name if os.environ.get("HIRING_HOME") else Path(name)


# Secrets that can come from environment variables; these win over secrets.toml.
ENV_SECRETS = {("anthropic", "api_key"): "ANTHROPIC_API_KEY", ("apify", "token"): "APIFY_TOKEN",
               ("youtube", "api_key"): "YOUTUBE_API_KEY", ("email", "app_password"): "GMAIL_APP_PASSWORD"}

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
    out = copy.deepcopy(base)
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
    p = Path(path) if path else read_path("config.toml")
    cfg = _merge(DEFAULT_CONFIG, load_toml(p))
    if os.environ.get("HIRING_DB"):          # lets the dashboard/demo point at another database
        cfg["general"]["db_path"] = os.environ["HIRING_DB"]
    if os.environ.get("HIRING_DATA_DIR"):
        cfg["general"]["data_dir"] = os.environ["HIRING_DATA_DIR"]
    return cfg


def load_secrets(path: str | Path | None = None) -> dict:
    p = Path(path) if path else secrets_path()
    s = load_toml(p)
    for (section, key), var in ENV_SECRETS.items():      # environment variables win
        if os.environ.get(var):
            s.setdefault(section, {})[key] = os.environ[var]
    return s


def secret(section: str, key: str, path: str | Path | None = None) -> str:
    """One secret: the environment variable if set, else secrets.toml ('' when neither has it)."""
    try:
        return str((load_secrets(path).get(section) or {}).get(key) or "")
    except Exception:  # noqa: BLE001
        return ""
