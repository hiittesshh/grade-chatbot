"""Collector base class: pacing, 90-day window, and failure-to-ok=false handling."""
from __future__ import annotations

import random
import time
from typing import Callable, Optional
from urllib.parse import urlparse

from ..models import FetchResult, utcnow, within_window


class Pacer:
    """Slow, randomised pause between requests. `sleep` is injectable for tests."""

    def __init__(self, min_seconds: float = 4.0, max_seconds: float = 12.0,
                 sleep: Callable[[float], None] = time.sleep,
                 rng: Optional[random.Random] = None):
        self.min, self.max = float(min_seconds), float(max(max_seconds, min_seconds))
        self._sleep = sleep
        self._rng = rng or random.Random()
        self.waits: list[float] = []

    def wait(self) -> float:
        d = self._rng.uniform(self.min, self.max)
        self.waits.append(d)
        self._sleep(d)
        return d


class Collector:
    platform = ""
    name = ""

    def __init__(self, secrets: dict | None = None, config: dict | None = None,
                 pacer: Pacer | None = None):
        self.secrets = secrets or {}
        self.config = config or {}
        pc = self.config.get("pacing", {})
        self.pacer = pacer or Pacer(pc.get("min_seconds", 4), pc.get("max_seconds", 12))
        self.now = utcnow
        self.window_days = int(self.config.get("general", {}).get("window_days", 90))

    def _fetch(self, handle: str) -> FetchResult:  # pragma: no cover - implemented per collector
        raise NotImplementedError

    def collect(self, handle: str) -> FetchResult:
        """Never raises. Any error becomes ok=False with a message (never a silent zero)."""
        try:
            res = self._fetch(handle)
            if res.ok and res.profile is None:
                return FetchResult.failure(self.platform, self.name, "collector returned no profile", res.raw)
            res.posts = within_window(res.posts, self.window_days, self.now())
            return res
        except Exception as e:  # noqa: BLE001
            return FetchResult.failure(self.platform, self.name, f"{type(e).__name__}: {e}")


def handle_from_url(value: str, markers: tuple[str, ...] = ()) -> str:
    """Return the handle given a bare handle or URL (strips @, query, trailing slash)."""
    v = (value or "").strip()
    if "://" in v or "/" in v:
        path = urlparse(v if "://" in v else "https://" + v).path.strip("/")
        parts = [p for p in path.split("/") if p]
        for i, p in enumerate(parts):
            if p in markers and i + 1 < len(parts):
                return parts[i + 1].lstrip("@")
        return (parts[0] if parts else "").lstrip("@")
    return v.lstrip("@")
