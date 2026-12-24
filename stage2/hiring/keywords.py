"""Which role keywords a resume mentions: SEO, GEO / AI search, AI tools and finance. Shown in the candidate panel.

A plain text search, not a judgement: it only says whether the words appear (and which ones). Claude's resume
assessment is what scores the candidate.
"""
from __future__ import annotations

import re

# (group label, [(shown term, regex)]). Short acronyms are matched as whole words and in capitals only
# (so "geo" in "geography" or "Seoul" never counts).
GROUPS: list[tuple[str, list[tuple[str, str]]]] = [
    ("SEO", [
        ("SEO", r"\bSEO\b"),
        ("search engine optimisation", r"(?i:search[- ]engine optimi[sz]ation)"),
        ("keyword research", r"(?i:keyword research)"),
    ]),
    ("GEO / AI search", [
        ("GEO", r"\bGEO\b"),
        ("AEO", r"\bAEO\b"),
        ("generative engine optimisation", r"(?i:generative[- ]engine optimi[sz]ation)"),
        ("answer engine optimisation", r"(?i:answer[- ]engine optimi[sz]ation)"),
        ("AI search", r"(?i:\bAI[- ]search\b|\bAI overviews?\b|\bLLM (?:search|visibility|optimi[sz]ation)\b)"),
    ]),
    ("AI tools", [
        ("ChatGPT", r"(?i:\bchat ?gpt\b|\bGPT-?[345](?:\.\d)?o?\b|\bOpenAI\b)"),
        ("Claude", r"\bClaude\b"),
        ("Gemini", r"\bGemini\b"),
        ("Perplexity", r"\bPerplexity\b"),
        ("Copilot", r"\bCopilot\b"),
        ("Midjourney", r"(?i:\bmid ?journey\b)"),
        ("DALL-E", r"(?i:\bdall[- ·]?e\b)"),
        ("Leonardo AI", r"(?i:\bleonardo(?:\.| )ai\b)"),
        ("Firefly", r"\bFirefly\b"),
        ("Runway", r"\bRunway(?:ML)?\b"),
        ("Sora", r"\bSora\b"),
        ("ElevenLabs", r"(?i:\beleven ?labs\b)"),
        ("HeyGen", r"(?i:\bhey ?gen\b)"),
        ("Synthesia", r"(?i:\bsynthesia\b)"),
        ("Jasper", r"\bJasper\b"),
        ("Canva AI", r"(?i:\bcanva (?:ai|magic)\b|\bmagic studio\b)"),
        ("Notion AI", r"(?i:\bnotion ai\b)"),
        ("generative AI", r"(?i:\bgenerative ai\b|\bgen ?ai\b)"),
        ("prompt writing", r"(?i:\bprompt (?:engineering|writing|design)\b)"),
        ("LLM", r"\bLLMs?\b"),
    ]),
    ("Finance", [
        ("fintech", r"(?i:\bfin ?tech\b)"),
        ("mutual funds", r"(?i:\bmutual funds?\b)"),
        ("SIP", r"\bSIPs?\b"),
        ("stock market", r"(?i:\bstock markets?\b|\bshare market\b|\bstock broking\b|\bstockbroker\b)"),
        ("equity", r"(?i:\bequit(?:y|ies)\b)"),
        ("trading", r"(?i:\btrading\b|\btraders?\b)"),
        ("investing", r"(?i:\binvest(?:ing|ment|ments|or|ors)\b)"),
        ("wealth management", r"(?i:\bwealth\b)"),
        ("personal finance", r"(?i:\bpersonal finance\b|\bfinancial literacy\b)"),
        ("banking", r"(?i:\bbank(?:ing|s)?\b|\bNBFC\b)"),
        ("insurance", r"(?i:\binsurance\b)"),
        ("IPO", r"\bIPOs?\b"),
        ("SEBI", r"\bSEBI\b"),
        ("NISM / CFA", r"\b(?:NISM|CFA)\b"),
        ("crypto", r"(?i:\bcrypto(?:currency|currencies)?\b|\bbitcoin\b|\bweb3\b)"),
        ("finance", r"(?i:\bfinanc(?:e|ial)\b)"),
    ]),
]

_COMPILED = [(label, [(shown, re.compile(rx)) for shown, rx in terms]) for label, terms in GROUPS]


def find(text: str | None) -> list[dict]:
    """-> [{"group", "found": bool, "terms": [shown terms found, in list order]}] for every group, in order."""
    t = text or ""
    return [{"group": label, "terms": (hits := [shown for shown, rx in terms if rx.search(t)]), "found": bool(hits)}
            for label, terms in _COMPILED]
