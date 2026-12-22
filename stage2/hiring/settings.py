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


# ---------------------------------------------------------------- per platform: "free" or "apify"
CHOICES = ("free", "apify")


def collector_choice(config: dict, platform: str) -> str:
    """'apify' if the platform is read through Apify, else 'free'. YouTube is always 'official_api'."""
    if platform not in FREE:
        return "official_api"
    return "apify" if config["collectors"].get(platform) == "apify" else "free"


def _save_token(token: str | None, secrets_path: Path) -> None:
    if token is not None and token.strip():
        if not secrets_path.exists():
            secrets_path.write_text("", encoding="utf-8")
        secrets_path.write_text(_set_key_in_section(secrets_path.read_text(encoding="utf-8"), "apify", "token",
                                                    token.strip()), encoding="utf-8")


def set_collector(platform: str, choice: str, config_path: Path | None = None,
                  secrets_path: Path | None = None) -> None:
    """Read one platform (linkedin / instagram / x) with the free reader or with Apify. Edits config.toml line by
    line so comments survive. Choosing Apify needs a saved token."""
    config_path = config_path or ROOT / "config.toml"
    secrets_path = secrets_path or ROOT / "secrets.toml"
    if platform not in FREE:
        raise ValueError(f"{platform!r} cannot be switched; choose one of {', '.join(FREE)}.")
    if choice not in CHOICES:
        raise ValueError(f"choice must be 'free' or 'apify', got {choice!r}")
    if choice == "apify" and not saved_token(secrets_path):
        raise ValueError("Add the Apify token before choosing Apify.")
    cfg = config_path.read_text(encoding="utf-8")
    cfg = _set_key_in_section(cfg, "collectors", platform, "apify" if choice == "apify" else FREE[platform])
    config_path.write_text(cfg, encoding="utf-8")


def set_collectors(choices: dict[str, str], token: str | None = None, config_path: Path | None = None,
                   secrets_path: Path | None = None) -> None:
    """Save the token (if given), then apply each platform's choice. Validates everything before writing config."""
    secrets_path = secrets_path or ROOT / "secrets.toml"
    _save_token(token, secrets_path)
    for platform, choice in choices.items():
        if platform not in FREE or choice not in CHOICES:
            raise ValueError(f"Unknown choice {choice!r} for {platform!r}.")
        if choice == "apify" and not saved_token(secrets_path):
            raise ValueError("Add the Apify token before choosing Apify.")
    for platform, choice in choices.items():
        set_collector(platform, choice, config_path, secrets_path)


# ---------------------------------------------------------------- email: the Google App Password lives only in secrets.toml
def saved_email_password(secrets_path: Path | None = None) -> str:
    import tomllib
    p = secrets_path or ROOT / "secrets.toml"
    if not p.exists():
        return ""
    try:
        return (tomllib.loads(p.read_text(encoding="utf-8")).get("email") or {}).get("app_password", "") or ""
    except Exception:  # noqa: BLE001
        return ""


def set_email_password(password: str, secrets_path: Path | None = None) -> None:
    """Save the App Password under [email] app_password, line by line (comments survive). Google shows it in
    groups of four with spaces; the spaces are not part of it."""
    pw = "".join(password.split())
    if not pw:
        raise ValueError("The password is empty.")
    if '"' in pw or "\\" in pw or not pw.isprintable():
        raise ValueError("The password has characters that cannot be saved. Paste the 16-letter App Password.")
    p = secrets_path or ROOT / "secrets.toml"
    if not p.exists():
        p.write_text("", encoding="utf-8")
    p.write_text(_set_key_in_section(p.read_text(encoding="utf-8"), "email", "app_password", pw), encoding="utf-8")
