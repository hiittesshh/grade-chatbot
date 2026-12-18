"""Optional content-type labelling of captions with Claude (mocked in tests)."""
from __future__ import annotations

from .llm import DEFAULT_MODEL, ask, parse_json
from .models import Post

LABELS = ("educational", "promotional", "personal", "news_commentary", "entertainment", "other")
SYSTEM = f"""You label social posts by a finance-marketing candidate. For the numbered posts given, return JSON only:
{{"labels":[one of {list(LABELS)} per post, in order],
 "credibility_signals":[short strings: reposts/mentions/collabs involving large or notable accounts you can SEE in the text; empty if none]}}"""


def label_posts(posts: list[Post], client, model: str = DEFAULT_MODEL) -> dict:
    """-> {"mix": {label: share}, "credibility_signals": [...]} or {"error": msg}. Best-effort."""
    if not posts:
        return {"mix": {}, "credibility_signals": []}
    body = "\n".join(f"{i + 1}. {(p.text or '')[:300]}" for i, p in enumerate(posts[:60]))
    try:
        data = parse_json(ask(client, SYSTEM, body, model=model))
        labels = [l if l in LABELS else "other" for l in data.get("labels", [])]
        if not labels:
            raise ValueError("no labels returned")
        mix = {l: round(labels.count(l) / len(labels), 4) for l in sorted(set(labels))}
        return {"mix": mix, "credibility_signals": [str(s) for s in data.get("credibility_signals", [])][:10]}
    except Exception as e:  # noqa: BLE001
        return {"error": f"{type(e).__name__}: {e}"}
