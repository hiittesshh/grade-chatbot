"""Stage 1 sheet import: column mapping (fuzzy defaults + overrides), normalisation, dedupe."""
from __future__ import annotations

import re
from dataclasses import dataclass, field, asdict
from pathlib import Path
from typing import Optional
from urllib.parse import urlparse

import pandas as pd

# field -> header aliases, most specific first. Matched as substrings of the normalised header.
DEFAULT_COLUMNS: dict[str, list[str]] = {
    "name": ["full name", "candidate name", "name"],
    "email": ["email", "e-mail", "mail id"],
    "phone": ["phone", "mobile", "contact number", "contact no", "whatsapp"],
    "location": ["current location", "location", "city", "based in"],
    "notice": ["how soon", "notice period", "notice", "join", "availability"],
    "work_mode": ["remote or in office", "which setup", "setup works", "remote", "work mode", "work from", "in office",
                  "onsite"],
    "current_ctc": ["current ctc", "current salary", "current compensation", "present ctc"],
    "expected_ctc": ["expected ctc", "expected salary", "expected compensation", "ectc"],
    "social_description": ["description of your social", "profile description", "description"],
    "resume": ["resume", "cv", "curriculum"],
    "linkedin": ["linkedin"],
    "instagram": ["instagram", "insta"],
    "x": ["twitter", "x profile", "x handle", "x link", "x (", "x/"],
    "youtube": ["youtube", "yt channel"],
    "social": ["social profiles", "social media", "social links", "social"],
}
PLATFORM_FIELDS = ("linkedin", "instagram", "x", "youtube")


def _norm_header(h: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9()/]+", " ", str(h).lower())).strip()


def map_columns(headers: list[str], overrides: Optional[dict[str, str]] = None,
                aliases: Optional[dict[str, list[str]]] = None) -> dict:
    """Return {'fields': {field: header}, 'company': {platform|'all': header}, 'unmapped': [...]}.

    overrides: {field: exact header} from config/dashboard, always wins.
    """
    aliases = aliases or DEFAULT_COLUMNS
    overrides = overrides or {}
    norm = {h: _norm_header(h) for h in headers}
    used: set[str] = set()
    fields: dict[str, str] = {}
    company: dict[str, str] = {}

    for f, h in overrides.items():
        if h in headers:
            fields[f] = h
            used.add(h)

    # company/business flag columns first (they also contain platform names)
    for h in headers:
        if h in used:
            continue
        n = norm[h]
        if "company" in n or "business account" in n or "brand account" in n or "page or personal" in n:
            plat = next((p for p, key in (("linkedin", "linkedin"), ("instagram", "insta"), ("x", "twitter"),
                                          ("x", " x "), ("youtube", "youtube")) if key in f" {n} "), "all")
            company.setdefault(plat, h)
            used.add(h)

    order = ["social_description", "expected_ctc", "current_ctc", "email", "phone", "resume", "linkedin", "instagram", "youtube",
             "x", "work_mode", "notice", "location", "name", "social"]
    for f in order:
        if f in fields:
            continue
        for alias in aliases.get(f, []):
            hit = next((h for h in headers if h not in used and alias in norm[h]
                        and not (f == "name" and any(k in norm[h] for k in ("user", "file", "handle")))
                        and not (f == "social" and "description" in norm[h])), None)
            if hit:
                fields[f] = hit
                used.add(hit)
                break
    return {"fields": fields, "company": company, "unmapped": [h for h in headers if h not in used]}


# ---------- value normalisers ----------

def clean(v) -> str:
    s = "" if v is None else str(v).strip()
    return "" if s.lower() in ("nan", "none", "null", "n/a", "na", "-") else s


def norm_email(v) -> str:
    return clean(v).lower()


def norm_phone(v) -> str:
    digits = re.sub(r"\D", "", clean(v))
    return digits[-10:] if len(digits) >= 10 else digits


def parse_notice_days(v) -> Optional[int]:
    """'Immediate' -> 0, '15 days' -> 15, '1 month' -> 30, '2 months' -> 60, '3 weeks' -> 21."""
    s = clean(v).lower()
    if not s:
        return None
    if "immediate" in s or "right away" in s or "now" in s.split():
        return 0
    m = re.search(r"(\d+(?:\.\d+)?)\s*(day|week|month|mo|yr|year)?", s)
    if not m:
        return None
    n, unit = float(m.group(1)), (m.group(2) or "day")
    mult = {"day": 1, "week": 7, "month": 30, "mo": 30, "yr": 365, "year": 365}[unit]
    return int(round(n * mult))


def parse_ctc_lpa(v) -> Optional[float]:
    """Lakhs per annum. '12 LPA'->12, '1200000'->12, '12,00,000'->12, '1.2 cr'->120, '12L'->12."""
    s = clean(v).lower().replace(",", "")
    if not s:
        return None
    m = re.search(r"(\d+(?:\.\d+)?)\s*(cr|crore|l|lac|lakh|lpa|k)?", s)
    if not m:
        return None
    n, unit = float(m.group(1)), m.group(2)
    if unit in ("cr", "crore"):
        return round(n * 100, 2)
    if unit in ("l", "lac", "lakh", "lpa"):
        return round(n, 2)
    if unit == "k":
        return round(n * 1000 * 12 / 100000, 2) if n < 1000 else round(n * 1000 / 100000, 2)
    return round(n / 100000, 2) if n >= 1000 else round(n, 2)


def _parse(u: str):
    u = u.strip()
    return urlparse(u if "://" in u else "https://" + u)


def norm_social(platform: str, v) -> tuple[str, str, bool]:
    """-> (handle, canonical url, is_company_from_url). Accepts URL or bare handle."""
    s = clean(v)
    if not s:
        return "", "", False
    looks_url = "/" in s or "." in s.split("?")[0] and not s.startswith("@")
    handle, company = s.lstrip("@"), False
    if looks_url:
        p = _parse(s)
        parts = [x for x in p.path.split("/") if x]
        if platform == "linkedin":
            if len(parts) >= 2 and parts[0] in ("in", "company", "school"):
                handle, company = parts[1], parts[0] != "in"
            elif parts:
                handle = parts[-1]
        elif platform == "youtube":
            if parts and parts[0] in ("channel", "c", "user") and len(parts) > 1:
                handle = parts[1]
            elif parts:
                handle = parts[0].lstrip("@")
        else:
            handle = parts[0].lstrip("@") if parts else ""
    handle = handle.split("?")[0].strip().rstrip("/")
    if not handle:
        return "", "", False
    urls = {"linkedin": f"https://www.linkedin.com/{'company' if company else 'in'}/{handle}/",
            "instagram": f"https://www.instagram.com/{handle}/", "x": f"https://x.com/{handle}",
            "youtube": (f"https://www.youtube.com/channel/{handle}" if re.fullmatch(r"UC[\w-]{22}", handle)
                        else f"https://www.youtube.com/@{handle}")}
    return handle, urls[platform], company


def extract_socials(text: str) -> dict[str, str]:
    """Pull per-platform URLs out of a free-text 'Social profiles' cell."""
    found = {}
    for tok in re.findall(r"(?:https?://)?(?:www\.)?[\w.-]+\.[a-z]{2,}/[^\s,;|]+", clean(text), flags=re.I):
        low = tok.lower()
        for plat, doms in (("linkedin", ("linkedin.com",)), ("instagram", ("instagram.com", "instagr.am")),
                           ("x", ("twitter.com", "x.com")), ("youtube", ("youtube.com", "youtu.be"))):
            if any(d in low for d in doms):
                found.setdefault(plat, tok)
    return found


PLATFORM_HOSTS = ("linkedin.com", "instagram.com", "instagr.am", "twitter.com", "x.com", "youtube.com", "youtu.be")
_URL_TOKEN = re.compile(
    r"(?:https?://|www\.)[^\s,;|]+"
    r"|(?<![@\w.-])[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/[^\s,;|]*"
    r"|(?<![@\w.-])[\w-]+(?:\.[\w-]+)*\.(?:com|in|co|io|net|org|me|app|link|bio|page|site)\b", re.I)


def extract_other_link(text: str) -> str:
    """First URL in a 'social link' cell that is not LinkedIn / Instagram / X / YouTube (Canva, Drive, a website...).
    '' when there is none."""
    for tok in _URL_TOKEN.findall(clean(text)):
        tok = tok.rstrip(".,;)")
        host = (_parse(tok).hostname or "").lower().removeprefix("www.")
        if not host or any(host == d or host.endswith("." + d) for d in PLATFORM_HOSTS):
            continue
        return tok if "://" in tok else "https://" + tok
    return ""


def _truthy(v) -> bool:
    return clean(v).lower() in ("yes", "y", "true", "1", "company", "business", "brand", "company account")


def company_flags(raw: str, social_platforms: list[str]) -> set[str]:
    """Interpret a 'company account' cell: yes/no (applies to all shared), or naming platforms."""
    s = clean(raw).lower()
    if not s or s in ("no", "n", "false", "0", "personal"):
        return set()
    named = {p for p, keys in (("linkedin", ("linkedin",)), ("instagram", ("instagram", "insta", "ig")),
                               ("x", ("twitter", " x", "x,", "x ")), ("youtube", ("youtube", "yt"))) if
             any(k in f" {s} " for k in keys)}
    if named:
        return named
    return set(social_platforms) if _truthy(s) or s.startswith("yes") else set()


@dataclass
class Candidate:
    name: str = ""
    email: str = ""
    phone: str = ""
    location: str = ""
    notice_raw: str = ""
    notice_days: Optional[int] = None
    work_mode: str = ""
    current_ctc: Optional[float] = None   # LPA
    expected_ctc: Optional[float] = None  # LPA
    resume: str = ""
    social_description: str = ""      # "Add description of your social profile"
    other_link: str = ""              # a non-social URL (Canva, Drive, website) in the social link column
    profiles: dict = field(default_factory=dict)   # platform -> {handle,url,is_company}

    @property
    def key(self) -> str:
        return self.email or (f"phone:{self.phone}" if self.phone else f"name:{self.name.lower()}")

    def to_dict(self) -> dict:
        return asdict(self)


def read_table(path: str | Path) -> pd.DataFrame:
    p = Path(path)
    if p.suffix.lower() in (".xlsx", ".xlsm", ".xls"):
        df = pd.read_excel(p, dtype=str)
    else:
        df = pd.read_csv(p, dtype=str, keep_default_na=False, encoding="utf-8-sig")
    df = df.fillna("")
    df.columns = [str(c).strip() for c in df.columns]
    return df


def tidy_name(v: str) -> str:
    """LinkedIn Easy Apply exports names as "First, Last" (sometimes lower case): make it "First Last"."""
    parts = [p.strip() for p in v.split(",")]
    name = " ".join(p for p in parts if p) if len(parts) == 2 else v.strip()
    return name.title() if name.islower() else name


def parse_dataframe(df: pd.DataFrame, overrides: Optional[dict] = None) -> tuple[list[Candidate], dict]:
    cm = map_columns(list(df.columns), overrides)
    f, comp = cm["fields"], cm["company"]
    cands: dict[str, Candidate] = {}
    for _, row in df.iterrows():
        g = lambda k: clean(row[f[k]]) if k in f else ""  # noqa: E731
        c = Candidate(name=tidy_name(g("name")), email=norm_email(g("email")), phone=norm_phone(g("phone")),
                      location=g("location"), notice_raw=g("notice"), notice_days=parse_notice_days(g("notice")),
                      work_mode=g("work_mode"), current_ctc=parse_ctc_lpa(g("current_ctc")),
                      expected_ctc=parse_ctc_lpa(g("expected_ctc")), resume=g("resume"),
                      social_description=g("social_description"))
        raw_links = {p: g(p) for p in PLATFORM_FIELDS}
        for p, link in extract_socials(g("social")).items():
            raw_links[p] = raw_links[p] or link
        for p, link in raw_links.items():
            handle, url, is_co = norm_social(p, link)
            if handle:
                c.profiles[p] = {"handle": handle, "url": url, "is_company": is_co}
        if not extract_socials(g("social")):
            c.other_link = extract_other_link(g("social"))
        shared = list(c.profiles)
        if "all" in comp:
            for p in company_flags(row[comp["all"]], shared):
                c.profiles[p]["is_company"] = True
        for p, col in comp.items():
            if p != "all" and p in c.profiles and (_truthy(row[col]) or clean(row[col]).lower().startswith("yes")):
                c.profiles[p]["is_company"] = True
        if not (c.email or c.phone or c.name):
            continue
        prev = cands.get(c.key)
        if prev:  # same candidate applied twice: later non-empty values win
            d = c.to_dict()
            for k, v in d.items():
                if k == "profiles":
                    prev.profiles.update(v)
                elif v not in ("", None):
                    setattr(prev, k, v)
        else:
            cands[c.key] = c
    return list(cands.values()), cm


def import_sheet(path: str | Path, overrides: Optional[dict] = None) -> tuple[list[Candidate], dict]:
    return parse_dataframe(read_table(path), overrides)
