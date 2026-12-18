"""The "Edit scoring" form: rubric.toml <-> flat HTML form fields, keeping every value's type."""
from __future__ import annotations

SECTION_TITLES = {
    "weights": "Points per part", "bands": "Score levels", "thresholds": "Level thresholds (lower edge of each level)",
    "resume": "Resume", "linkedin": "LinkedIn", "instagram": "Instagram", "bonus": "Bonus (X and YouTube)",
    "missing": "If a profile is missing", "practical": "Notice period", "flags": "Flags",
}
LABELS = {
    "weights.resume": "Resume", "weights.social": "Social (LinkedIn + Instagram)", "weights.practical": "Notice period",
    "weights.total_cap": "Highest possible total",
    "bands.labels": "Level names", "bands.fractions": "Share of points per level",
    "bands.none_fraction": "Share when there is no activity",
    "thresholds.posts_per_week": "Posts a week", "thresholds.engagement_pct": "Engagement %",
    "thresholds.linkedin_followers": "LinkedIn followers", "thresholds.instagram_followers": "Instagram followers",
    "thresholds.linkedin_views": "LinkedIn typical views", "thresholds.instagram_views": "Instagram typical views",
    "thresholds.x_followers": "X followers", "thresholds.youtube_subscribers": "YouTube subscribers",
    "missing.linkedin": "LinkedIn", "missing.instagram": "Instagram",
    "resume.finance": "Finance experience", "resume.ai": "AI skills", "resume.numbers": "Proven results with numbers",
    "resume.scale": "Share of points for Claude's rating 1 to 5",
    "bonus.x_max": "X, up to", "bonus.youtube_max": "YouTube, up to",
    "practical.notice_max_days": "Notice limits (days)", "practical.notice_points": "Points for each limit",
    "practical.notice_over": "Points above the last limit",
    "flags.lacks_finance.social_min_share": "Strong social means at least this share of social points",
    "flags.lacks_finance.finance_max": "Resume finance rating at or below",
    "flags.lacks_finance.relevance_low_max": "Or content finance relevance at or below",
    "flags.lacks_finance.relevance_alone_triggers": "Low finance relevance alone raises the flag",
}
PLAIN_KEYS = {"activity": "Activity (posts a week)", "engagement": "Engagement", "reach": "Reach",
              "quality": "Content quality and finance relevance", "credibility": "Credibility"}


def _label(path: str) -> str:
    if path in LABELS:
        return LABELS[path]
    last = path.rsplit(".", 1)[-1]
    return PLAIN_KEYS.get(last, last.replace("_", " ").capitalize())


def _kind(path: str, v) -> str:
    if isinstance(v, bool):
        return "bool"
    if isinstance(v, (int, float)):
        return "number"
    if isinstance(v, list):
        return "list"
    if path.startswith("missing."):
        return "choice"
    return "text"


def fields(rubric: dict) -> list[dict]:
    """-> [{"title", "fields": [{"name", "label", "kind", "value", "choices"}]}] in rubric.toml order."""
    out = []
    for sect, vals in rubric.items():
        items = []

        def walk(prefix: str, d: dict):
            for k, v in d.items():
                path = f"{prefix}.{k}"
                if isinstance(v, dict):
                    walk(path, v)
                    continue
                kind = _kind(path, v)
                value = ", ".join(f"{x:g}" if isinstance(x, (int, float)) else str(x) for x in v) \
                    if kind == "list" else v
                items.append({"name": path, "label": _label(path), "kind": kind, "value": value,
                              "choices": [("ineligible", "Not eligible"), ("zero", "Scores 0, still eligible")]
                              if kind == "choice" else None})
        walk(sect, vals)
        out.append({"title": SECTION_TITLES.get(sect, sect.capitalize()), "fields": items})
    return out


def _num(txt: str, like, label: str):
    txt = str(txt).strip()
    try:
        if isinstance(like, int) and not isinstance(like, bool) and "." not in txt:
            return int(txt)
        return float(txt)
    except ValueError:
        raise ValueError(f"{label}: '{txt}' is not a number") from None


def from_form(rubric: dict, form) -> dict:
    """Rebuild the rubric from submitted fields, keeping types and key order. Raises ValueError (plain message)."""
    def build(prefix: str, d: dict) -> dict:
        out = {}
        for k, v in d.items():
            path = f"{prefix}.{k}"
            label = _label(path)
            if isinstance(v, dict):
                out[k] = build(path, v)
            elif isinstance(v, bool):
                out[k] = form.get(path) in ("on", "true", "1", "yes")
            elif isinstance(v, (int, float)):
                if form.get(path) in (None, ""):
                    raise ValueError(f"{label}: a number is required")
                out[k] = _num(form.get(path), v, label)
            elif isinstance(v, list):
                parts = [x.strip() for x in str(form.get(path, "")).split(",") if x.strip()]
                if not parts:
                    raise ValueError(f"{label}: enter at least one value, separated by commas")
                if v and isinstance(v[0], str):
                    out[k] = parts
                else:
                    out[k] = [_num(x, v[0] if v else 0.0, label) for x in parts]
            else:
                val = str(form.get(path, v)).strip()
                if path.startswith("missing.") and val not in ("ineligible", "zero"):
                    raise ValueError(f"{label}: choose 'ineligible' or 'zero'")
                out[k] = val
        return out
    return {sect: build(sect, vals) for sect, vals in rubric.items()}
