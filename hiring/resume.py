"""Resume text extraction (PDF/DOCX) and AI evaluation against the rubric."""
from __future__ import annotations

import re
import tempfile
from dataclasses import dataclass, field, asdict
from pathlib import Path
from typing import Optional

from .llm import DEFAULT_MODEL, ask, parse_json

CRITERIA = ("finance", "ai", "numbers")

SYSTEM = """You are screening resumes for a Social Presence Officer at a finance company.
Score the resume 1-5 (integers; 1 = no evidence, 3 = some evidence, 5 = outstanding) on:
- finance: finance / fintech / investing / banking domain experience
- ai: practical use of AI tools or AI-driven workflows in marketing/content/analytics
- numbers: proven, quantified results (ROAS, revenue, growth %, follower growth, leads, conversions)
If a COMPANY ACCOUNT RESULTS section is present, those are accounts the candidate ran for a company: treat
their growth/campaign numbers as evidence for "numbers" (and for finance/ai where relevant), and you may quote them.
Rules: judge only what the resume says. If there is no evidence give 1. Each reason must be ONE sentence
and MUST contain a short verbatim quote from the resume in double quotes; if there is nothing to quote,
say "no evidence in resume" instead. Reply with JSON only, exactly:
{"finance":{"score":int,"reason":str},"ai":{"score":int,"reason":str},"numbers":{"score":int,"reason":str}}"""


NOT_SHARED = "no resume provided"      # the stored error for a candidate who has not shared a resume (yet)


def find_in_folder(email: str, folder: str | Path) -> Optional[Path]:
    """resumes/<email>.pdf or .docx (the email in any letter case), or None."""
    email = (email or "").strip().lower()
    folder = Path(folder)
    if not email or not folder.is_dir():
        return None
    for ext in (".pdf", ".docx"):
        want = email + ext
        for f in folder.iterdir():
            if f.is_file() and f.name.lower() == want:
                return f
    return None


class ResumeError(Exception):
    pass


def _extract_pdf(path: Path) -> str:
    from pypdf import PdfReader
    return "\n".join((pg.extract_text() or "") for pg in PdfReader(str(path)).pages)


def _extract_docx(path: Path) -> str:
    import docx
    d = docx.Document(str(path))
    parts = [p.text for p in d.paragraphs]
    for t in d.tables:
        for row in t.rows:
            parts.append(" | ".join(c.text for c in row.cells))
    return "\n".join(parts)


def extract_text(source: str | Path) -> str:
    """source: local path or http(s) URL. Raises ResumeError when unreadable/empty."""
    s = str(source).strip()
    tmp = None
    try:
        if re.match(r"https?://", s):
            import requests
            r = requests.get(s, timeout=60)
            r.raise_for_status()
            ctype = r.headers.get("content-type", "")
            suffix = ".pdf" if "pdf" in ctype or s.lower().endswith(".pdf") else \
                ".docx" if "word" in ctype or s.lower().endswith(".docx") else ""
            if not suffix:
                raise ResumeError(f"unsupported resume URL type ({ctype or 'unknown'}); download and use a file path")
            tmp = Path(tempfile.mkdtemp()) / ("resume" + suffix)
            tmp.write_bytes(r.content)
            path = tmp
        else:
            path = Path(s)
        if not path.exists():
            raise ResumeError(f"resume file not found: {s}")
        ext = path.suffix.lower()
        if ext == ".pdf":
            text = _extract_pdf(path)
        elif ext == ".docx":
            text = _extract_docx(path)
        elif ext in (".txt", ".md"):
            text = path.read_text(encoding="utf-8", errors="replace")
        else:
            raise ResumeError(f"unsupported resume format: {ext}")
    except ResumeError:
        raise
    except Exception as e:  # noqa: BLE001
        raise ResumeError(f"could not read resume: {type(e).__name__}: {e}") from e
    text = re.sub(r"[ \t]+", " ", text).strip()
    if not text:
        raise ResumeError("resume has no extractable text (scanned image PDF?)")
    return text


@dataclass
class ResumeEval:
    ok: bool = True
    error: str = ""
    scores: dict = field(default_factory=dict)   # criterion -> {"score": int, "reason": str, "quote_found": bool}
    model: str = ""

    def to_dict(self) -> dict:
        return asdict(self)


def validate(data: dict, resume_text: str = "") -> dict:
    """Return cleaned scores or raise ValueError. Scores must be ints 1-5 with a non-empty reason."""
    out = {}
    low = re.sub(r"\s+", " ", resume_text).lower()
    for c in CRITERIA:
        item = data.get(c)
        if not isinstance(item, dict):
            raise ValueError(f"missing criterion {c}")
        sc = item.get("score")
        if isinstance(sc, bool) or not isinstance(sc, (int, float)) or int(sc) != sc or not 1 <= int(sc) <= 5:
            raise ValueError(f"{c}: score must be an integer 1-5, got {sc!r}")
        reason = str(item.get("reason", "")).strip()
        if not reason:
            raise ValueError(f"{c}: empty reason")
        quotes = re.findall(r"[\"“]([^\"”]{3,})[\"”]", reason)
        found = any(re.sub(r"\s+", " ", q).lower().strip(" .") in low for q in quotes) if low else False
        out[c] = {"score": int(sc), "reason": reason, "quote_found": found}
    return out


def evaluate(text: str, client, model: str = DEFAULT_MODEL, max_chars: int = 15000, retries: int = 1,
             company_evidence: str = "") -> ResumeEval:
    """Never raises: API/JSON failures come back as ok=False."""
    last = ""
    for _ in range(retries + 1):
        try:
            prompt = "RESUME:\n" + text[:max_chars]
            if company_evidence:
                prompt += "\n\nCOMPANY ACCOUNT RESULTS:\n" + company_evidence
            reply = ask(client, SYSTEM, prompt, model=model)
            return ResumeEval(ok=True, scores=validate(parse_json(reply), text + "\n" + company_evidence),
                              model=model)
        except Exception as e:  # noqa: BLE001
            last = f"{type(e).__name__}: {e}"
    return ResumeEval(ok=False, error="resume evaluation failed: " + last, model=model)


def evaluate_file(source: Optional[str], client, model: str = DEFAULT_MODEL,
                  company_evidence: str = "") -> tuple[str, ResumeEval]:
    """-> (resume_text, eval). Missing/unreadable resume gives ok=False (not a zero score)."""
    if not source:
        return "", ResumeEval(ok=False, error=NOT_SHARED)
    try:
        text = extract_text(source)
    except ResumeError as e:
        return "", ResumeEval(ok=False, error=str(e))
    return text, evaluate(text, client, model, company_evidence=company_evidence)
