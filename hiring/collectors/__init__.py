"""Collector registry. Which collector a platform uses comes from config.toml."""
from __future__ import annotations

from .apify import ApifyCollector
from .base import Collector, Pacer
from .instagram import InstagramCollector
from .linkedin import LinkedInCollector, LinkedInPlaywrightCollector
from .x import XCollector
from .youtube import YouTubeCollector

_BY_NAME = {"linkedin_api": LinkedInCollector, "linkedin_playwright": LinkedInPlaywrightCollector,
            "instaloader": InstagramCollector, "twscrape": XCollector, "youtube_api": YouTubeCollector}


def get_collector(platform: str, config: dict, secrets: dict, pacer: Pacer | None = None) -> Collector:
    name = config.get("collectors", {}).get(platform)
    if name is None:
        raise ValueError(f"no collector configured for {platform}")
    if name == "apify":
        return ApifyCollector(platform, secrets=secrets, config=config, pacer=pacer)
    cls = _BY_NAME.get(name)
    if cls is None or cls.platform != platform:
        raise ValueError(f"collector {name!r} is not valid for platform {platform!r}")
    return cls(secrets=secrets, config=config, pacer=pacer)
