"""Thin Anthropic helper shared by resume evaluation and content labelling."""
from __future__ import annotations

import json
import re
from typing import Any

DEFAULT_MODEL = "claude-sonnet-5-5"


def make_client(secrets: dict):
    import anthropic
    key = secrets.get("anthropic", {}).get("api_key") or None   # falls back to ANTHROPIC_API_KEY env
    return anthropic.Anthropic(api_key=key)


def ask(client, system: str, user: str, model: str = DEFAULT_MODEL, max_tokens: int = 1500) -> str:
    msg = client.messages.create(model=model, max_tokens=max_tokens, system=system,
                                 messages=[{"role": "user", "content": user}])
    return "".join(getattr(b, "text", "") for b in msg.content)


def parse_json(text: str) -> Any:
    """Extract a JSON object from a model reply (tolerates code fences and preamble)."""
    t = text.strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t)
    try:
        return json.loads(t)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", t, flags=re.S)
        if not m:
            raise ValueError("no JSON object in model reply")
        return json.loads(m.group(0))
