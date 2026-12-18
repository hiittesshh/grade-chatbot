"""Dashboard settings: switch scraping between the free collectors and Apify, and store the Apify token.

Edits config.toml and secrets.toml line by line so their comments survive.
"""
from __future__ import annotations

import re
from pathlib import Path

from .config import ROOT

# Platforms Apify takes over when switched on. YouTube always uses the free official API.
FREE = {"linkedin": "linkedin_api", "instagram": "instaloader", "x": "twscrape"}


def _set_key_in_section(text: str, section: str, key: str, value: str) -> str:
    """Set `key = "value"` inside [section]; add the key (or the section) if it is missing."""
    lines = text.splitlines()
    start = next((i for i, ln in enumerate(lines) if ln.strip().split("#")[0].strip() == f"[{section}]"), None)
    if start is None:
        lines += ["", f"[{section}]", f'{key} = "{value}"']
        return "\n".join(lines) + "\n"
    end = next((i for i in range(start + 1, len(lines)) if lines[i].lstrip().startswith("[")), len(lines))
    pat = re.compile(rf"^(\s*{re.escape(key)}\s*=\s*)\"[^\"]*\"(.*)$")
    for i in range(start + 1, end):
        m = pat.match(lines[i])
        if m:
            lines[i] = f'{m.group(1)}"{value}"{m.group(2)}'
            return "\n".join(lines) + "\n"
    lines.insert(start + 1, f'{key} = "{value}"')
    return "\n".join(lines) + "\n"


def apify_enabled(config: dict) -> bool:
    return all(config["collectors"].get(p) == "apify" for p in FREE)


def set_apify(enabled: bool, token: str | None = None, config_path: Path | None = None,
              secrets_path: Path | None = None) -> None:
    """Switch LinkedIn, Instagram and X to Apify (or back to the free scrapers). Turning it on needs a token,
    either passed here or already saved in secrets.toml."""
    config_path = config_path or ROOT / "config.toml"
    secrets_path = secrets_path or ROOT / "secrets.toml"
    if not secrets_path.exists():
        secrets_path.write_text("", encoding="utf-8")
    sec = secrets_path.read_text(encoding="utf-8")
    if token is not None and token.strip():
        sec = _set_key_in_section(sec, "apify", "token", token.strip())
        secrets_path.write_text(sec, encoding="utf-8")
    if enabled and not saved_token(secrets_path):
        raise ValueError("Add the Apify token before turning Apify on.")
    cfg = config_path.read_text(encoding="utf-8")
    for platform, free in FREE.items():
        cfg = _set_key_in_section(cfg, "collectors", platform, "apify" if enabled else free)
    config_path.write_text(cfg, encoding="utf-8")


def saved_token(secrets_path: Path | None = None) -> str:
    import tomllib
    p = secrets_path or ROOT / "secrets.toml"
    if not p.exists():
        return ""
    try:
        return (tomllib.loads(p.read_text(encoding="utf-8")).get("apify") or {}).get("token", "") or ""
    except Exception:  # noqa: BLE001
        return ""
