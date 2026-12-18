"""Optional content-type labelling of captions with Claude (mocked in tests)."""
from __future__ import annotations

from .llm import DEFAULT_MODEL, ask, parse_json
from .models import Post

LABELS = ("educational", "promotional", "personal", "news_commentary", "entertainment", "other")
SYSTEM = f"""You label social posts by a finance-marketing candidate. For the numbered posts given, return JSON only:
{{"labels":[one of {list(LABELS)} per post, in order],
 "content_quality":int 1-5 (clarity, originality, consistency),
 "finance_relevance":int 1-5 (how much is relevant to finance/investing/fintech; 1 = none),
 "credibility":int 1-5 (reposts/mentions/collabs with large or notable accounts you can SEE in the text; 1 = none seen),
 "credibility_signals":[short strings naming those reposts/mentions; empty if none],
 "reason":"one sentence"}}"""


def label_posts(posts: list[Post], client, model: str = DEFAULT_MODEL) -> dict:
    """-> {"mix", "content_quality", "finance_relevance", "credibility" (1-5), "credibility_signals",
    "reason"} or {"error": msg}. Best-effort AI judgement."""
    if not posts:
        return {"error": "no posts to judge"}
    body = "\n".join(f"{i + 1}. {(p.text or '')[:300]}" for i, p in enumerate(posts[:60]))
    try:
        data = parse_json(ask(client, SYSTEM, body, model=model))
        labels = [l if l in LABELS else "other" for l in data.get("labels", [])]
        if not labels:
            raise ValueError("no labels returned")
        mix = {l: round(labels.count(l) / len(labels), 4) for l in sorted(set(labels))}
        ratings = {}
        for k in ("content_quality", "finance_relevance", "credibility"):
            v = data.get(k)
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not 1 <= v <= 5:
                raise ValueError(f"{k} must be 1-5, got {v!r}")
            ratings[k] = int(v)
        return {"mix": mix, **ratings, "reason": str(data.get("reason", "")),
                "credibility_signals": [str(s) for s in data.get("credibility_signals", [])][:10]}
    except Exception as e:  # noqa: BLE001
        return {"error": f"{type(e).__name__}: {e}"}
