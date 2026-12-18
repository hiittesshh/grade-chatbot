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
 "account":"personal" or "managed",
 "account_note":"short phrase",
 "reason":"one sentence"}}
Also decide whether this account is the candidate's own ("personal") or one they run for someone else
("managed": a brand, client, company, creator or page). Use the candidate's own description of the profile,
the account bio and the captions. A managed account counts fully, so this is only a label for the hiring team.
When "managed", account_note says who it is run for, e.g. "Runs this page for Little Heights Media"; when
"personal", account_note is "Own account". Judge only what the inputs say; if unclear, choose "personal"."""
ACCOUNT_KINDS = ("personal", "managed")


MAX_POSTS = 60
ANSWER_SCHEMA = {
    "labels": [f"one of {list(LABELS)}, one per numbered post, in order"],
    "content_quality": "int 1-5", "finance_relevance": "int 1-5", "credibility": "int 1-5",
    "credibility_signals": ["short strings; empty list if none"], "reason": "one sentence",
    "account": "\"personal\" (their own) or \"managed\" (run for a brand, client or creator)",
    "account_note": "short phrase, e.g. \"Runs this page for Little Heights Media\"; \"Own account\" if personal"}


def posts_body(posts: list[Post]) -> str:
    """The numbered captions the judge sees (shared by the API prompt and the task file)."""
    return "\n".join(f"{i + 1}. {(p.text or '')[:300]}" for i, p in enumerate(posts[:MAX_POSTS]))


def parse_judgement(data, n_posts: int | None = None, require_account: bool = False) -> dict:
    """Validate a parsed answer and return {"mix", ratings, "reason", "credibility_signals"} plus "account" and
    "account_note" when given. Raises ValueError. n_posts (optional) requires exactly one label per post;
    require_account (new answers via ingest) makes "account" and "account_note" mandatory. Older stored
    judgements without them still load: read them with .get()."""
    if not isinstance(data, dict):
        raise ValueError("answer must be a JSON object")
    raw = data.get("labels", [])
    if not isinstance(raw, list):
        raise ValueError("labels must be a list")
    labels = [l if l in LABELS else "other" for l in raw]
    if not labels:
        raise ValueError("no labels returned")
    if n_posts is not None and len(labels) != n_posts:
        raise ValueError(f"expected {n_posts} labels (one per post), got {len(labels)}")
    mix = {l: round(labels.count(l) / len(labels), 4) for l in sorted(set(labels))}
    ratings = {}
    for k in ("content_quality", "finance_relevance", "credibility"):
        v = data.get(k)
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not 1 <= v <= 5:
            raise ValueError(f"{k} must be 1-5, got {v!r}")
        ratings[k] = int(v)
    sigs = data.get("credibility_signals", [])
    if not isinstance(sigs, list):
        raise ValueError("credibility_signals must be a list")
    out = {"mix": mix, **ratings, "reason": str(data.get("reason", "")),
           "credibility_signals": [str(s) for s in sigs][:10]}
    account = data.get("account")
    if require_account or account is not None:
        if account not in ACCOUNT_KINDS:
            raise ValueError(f'account must be "personal" or "managed", got {account!r}')
        note = data.get("account_note") or ""
        if not isinstance(note, str):
            raise ValueError("account_note must be a string")
        note = " ".join(note.split())
        if len(note) > 200:
            raise ValueError("account_note must be short (at most 200 characters)")
        if account == "managed" and not note:
            raise ValueError("account_note is required for a managed account (say who it is run for)")
        out["account"], out["account_note"] = account, note
    return out


def label_posts(posts: list[Post], client, model: str = DEFAULT_MODEL, context: str = "") -> dict:
    """-> {"mix", "content_quality", "finance_relevance", "credibility" (1-5), "credibility_signals",
    "reason"} or {"error": msg}. Best-effort AI judgement."""
    if not posts:
        return {"error": "no posts to judge"}
    try:
        return parse_judgement(parse_json(ask(client, SYSTEM, (context + "\n\n" if context else "") + posts_body(posts),
                                              model=model)))
    except Exception as e:  # noqa: BLE001
        return {"error": f"{type(e).__name__}: {e}"}
