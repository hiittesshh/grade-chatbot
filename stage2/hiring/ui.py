"""Presentational helpers for the dashboard: one CSS block and small HTML components.

Colours and fonts come from .streamlit/config.toml; this file only adds layout and component styling.
Every value that comes from candidate data is escaped before it is put into HTML.
"""
from __future__ import annotations

from html import escape
from typing import Iterable, Optional

import streamlit as st

ACCENT = "#0F5C4C"
# Score parts, darkest to lightest. Used by the composition bars and the legend.
PART_COLOURS = {"resume": "#0F5C4C", "social": "#3F8F7B", "practical": "#9CCBBE", "bonus": "#8A96A3"}
PART_NAMES = {"resume": "Resume", "social": "Social", "practical": "Notice period", "bonus": "Bonus"}

CSS = """
<style>
:root {
  --ink: #15202B; --muted: #5F6B78; --faint: #8A949F; --line: #E1E5EA; --canvas: #F3F5F7;
  --surface: #FFFFFF; --accent: #0F5C4C; --accent-soft: #E4F0EC;
  --amber: #A15C07; --amber-soft: #FDF3E3; --red: #B42318; --red-soft: #FDECEA;
}
/* Streamlit chrome */
#MainMenu, footer, [data-testid="stToolbar"], [data-testid="stDecoration"], [data-testid="stStatusWidget"],
.stDeployButton, [data-testid="stAppDeployButton"] { display: none !important; }
header[data-testid="stHeader"] { background: transparent; height: 0; }
.block-container { padding-top: 2.25rem; padding-bottom: 4rem; max-width: 1320px; }
h1, h2, h3, h4 { letter-spacing: -0.01em; }
[data-testid="stMetricValue"], .num { font-variant-numeric: tabular-nums; }

/* Sidebar */
[data-testid="stSidebar"] { border-right: 1px solid var(--line); }
[data-testid="stSidebar"] [role="radiogroup"] { gap: 2px; }
[data-testid="stSidebar"] [data-testid="stRadioOption"] {
  width: 100%; padding: 7px 10px; border-radius: 6px; margin: 0; cursor: pointer;
}
[data-testid="stSidebar"] [data-testid="stRadioOption"] > div > div:not([data-testid]) { display: none !important; }
[data-testid="stSidebar"] [data-testid="stRadioOption"]:hover { background: #E9EDF0; }
[data-testid="stSidebar"] [data-testid="stRadioOption"][data-selected="true"] { background: var(--accent-soft); }
[data-testid="stSidebar"] [data-testid="stRadioOption"][data-selected="true"] p { color: var(--accent); font-weight: 600; }
[data-testid="stSidebar"] [data-testid="stRadioOption"] p { font-size: 0.95rem; }

/* Bordered containers read as panels */
[data-testid="stVerticalBlockBorderWrapper"]:has(> div > [data-testid="stVerticalBlock"]) { background: var(--surface); }

/* Components */
.gc-brand { display: flex; align-items: center; gap: 10px; padding: 2px 0 14px; }
.gc-mark { width: 30px; height: 30px; border-radius: 7px; background: var(--accent); color: #fff;
  font-weight: 700; font-size: 13px; display: flex; align-items: center; justify-content: center; letter-spacing: .02em; }
.gc-brand b { display: block; font-size: 15px; color: var(--ink); line-height: 1.2; }
.gc-brand span { font-size: 12.5px; color: var(--muted); }

.gc-head { margin: 0 0 18px; }
.gc-head .kicker { color: var(--muted); font-size: 14px; margin-bottom: 2px; }
.gc-head h1 { font-size: 28px; font-weight: 600; margin: 0; padding: 0; color: var(--ink); line-height: 1.25; }
.gc-head p { color: var(--muted); margin: 4px 0 0; font-size: 14.5px; max-width: 72ch; }

.gc-kpis { display: grid; grid-template-columns: repeat(5, 1fr); background: var(--surface);
  border: 1px solid var(--line); border-radius: 10px; overflow: hidden; margin-bottom: 18px; }
.gc-kpi { padding: 14px 18px 15px; border-left: 1px solid var(--line); }
.gc-kpi:first-child { border-left: 0; }
.gc-kpi .label { font-size: 13px; color: var(--muted); display: flex; align-items: center; gap: 6px; }
.gc-kpi .value { font-size: 28px; font-weight: 600; color: var(--ink); font-variant-numeric: tabular-nums;
  line-height: 1.2; margin-top: 4px; }
.gc-kpi .sub { font-size: 12.5px; color: var(--faint); }

.gc-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; flex: none; }
.gc-dot.ok { background: var(--accent); } .gc-dot.warn { background: #D68A1C; }
.gc-dot.block { background: var(--red); } .gc-dot.info { background: #A5AEB8; }

.gc-chip { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; padding: 2px 9px;
  border-radius: 999px; background: #EEF1F4; color: #3D4853; white-space: nowrap; line-height: 1.6; }
.gc-chip.ok { background: var(--accent-soft); color: var(--accent); }
.gc-chip.warn { background: var(--amber-soft); color: var(--amber); }
.gc-chip.block { background: var(--red-soft); color: var(--red); }

.gc-notice { display: flex; gap: 10px; align-items: flex-start; padding: 11px 14px; border-radius: 8px;
  font-size: 14px; color: var(--ink); background: var(--surface); border: 1px solid var(--line);
  border-left: 3px solid #A5AEB8; margin-bottom: 14px; }
.gc-notice .gc-dot { margin-top: 6px; }
.gc-notice.warn { border-left-color: #D68A1C; background: #FFFCF6; }
.gc-notice.block { border-left-color: var(--red); background: #FFF9F8; }
.gc-notice.ok { border-left-color: var(--accent); }
.gc-notice b { font-weight: 600; }

.gc-section { font-size: 17px; font-weight: 600; color: var(--ink); margin: 26px 0 10px; }
.gc-section small { font-weight: 400; color: var(--muted); font-size: 13.5px; margin-left: 8px; }

/* Funnel */
.gc-funnel { display: flex; flex-direction: column; gap: 9px; padding-top: 4px; }
.gc-frow { display: grid; grid-template-columns: 92px 1fr 34px; align-items: center; gap: 10px; font-size: 13.5px; }
.gc-frow .lbl { color: var(--muted); }
.gc-frow .track { height: 22px; background: #EEF1F4; border-radius: 4px; overflow: hidden; }
.gc-frow .fill { height: 100%; background: var(--accent); border-radius: 4px; }
.gc-frow .fill.flag { background: #D68A1C; }
.gc-frow .n { text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; }

/* Composition bar */
.gc-comp { display: flex; height: 12px; border-radius: 3px; overflow: hidden; background: #EEF1F4; }
.gc-comp > div { height: 100%; }
.gc-comp > div + div { box-shadow: inset 1px 0 0 #fff; }
.gc-legend { display: flex; flex-wrap: wrap; gap: 6px 18px; margin-top: 10px; font-size: 13px; color: var(--muted); }
.gc-legend span { display: inline-flex; align-items: center; gap: 6px; }
.gc-legend i { width: 10px; height: 10px; border-radius: 2px; display: inline-block; }
.gc-legend b { color: var(--ink); font-weight: 600; font-variant-numeric: tabular-nums; }

/* Candidate header */
.gc-hero { display: grid; grid-template-columns: minmax(0, 1fr) 260px; gap: 28px; background: var(--surface);
  border: 1px solid var(--line); border-radius: 12px; padding: 22px 24px; margin-bottom: 14px; }
.gc-hero h2 { font-size: 26px; font-weight: 600; margin: 0 0 6px; padding: 0; color: var(--ink); }
.gc-hero .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 16px; }
.gc-facts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px 20px; }
.gc-facts div { font-size: 14px; color: var(--ink); overflow-wrap: anywhere; }
.gc-facts small { display: block; color: var(--muted); font-size: 12.5px; margin-bottom: 1px; }
.gc-facts .missing { color: var(--faint); }
.gc-links { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
.gc-links a { font-size: 13px; color: var(--accent); text-decoration: none; border: 1px solid var(--line);
  border-radius: 6px; padding: 4px 10px; }
.gc-links a:hover { border-color: var(--accent); }
.gc-links .co { color: var(--muted); }
.gc-score { border-left: 1px solid var(--line); padding-left: 26px; }
.gc-score .total { font-size: 52px; font-weight: 600; line-height: 1; color: var(--ink); font-variant-numeric: tabular-nums;
  letter-spacing: -0.02em; }
.gc-score .total small { font-size: 17px; color: var(--faint); font-weight: 500; letter-spacing: 0; margin-left: 4px; }
.gc-score .rank { font-size: 14px; color: var(--muted); margin: 8px 0 14px; }
.gc-score .rank b { color: var(--ink); }
.gc-score.provisional .total { color: var(--muted); }

/* Breakdown bars */
.gc-bars { display: flex; flex-direction: column; gap: 14px; }
.gc-bar .top { display: flex; justify-content: space-between; font-size: 14px; margin-bottom: 6px; }
.gc-bar .top span:last-child { font-variant-numeric: tabular-nums; color: var(--muted); }
.gc-bar .top b { color: var(--ink); font-weight: 600; }
.gc-bar .track { height: 8px; background: #EEF1F4; border-radius: 4px; overflow: hidden; }
.gc-bar .fill { height: 100%; border-radius: 4px; }

/* Platform / criteria cards */
.gc-card-h { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; margin-bottom: 4px; }
.gc-card-h h4 { font-size: 16px; font-weight: 600; margin: 0; padding: 0; color: var(--ink); }
.gc-card-h .pts { font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--ink); }
.gc-card-h .pts small { color: var(--faint); font-weight: 400; }
.gc-card-sub { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 13px; color: var(--muted);
  margin-bottom: 12px; }
.gc-card-sub a { color: var(--accent); text-decoration: none; }
.gc-mets { display: grid; grid-template-columns: repeat(4, 1fr); border: 1px solid var(--line); border-radius: 8px;
  margin-bottom: 12px; }
.gc-mets div { padding: 8px 12px; border-left: 1px solid var(--line); font-size: 16px; font-weight: 600;
  font-variant-numeric: tabular-nums; color: var(--ink); }
.gc-mets div:first-child { border-left: 0; }
.gc-mets small { display: block; font-size: 12px; font-weight: 400; color: var(--muted); }
table.gc-t { width: 100%; border-collapse: collapse; font-size: 13.5px; }
table.gc-t th { text-align: left; font-weight: 500; color: var(--muted); font-size: 12.5px; padding: 6px 8px;
  border-bottom: 1px solid var(--line); }
table.gc-t td { padding: 8px 8px; border-bottom: 1px solid #EEF1F4; vertical-align: top; color: var(--ink); }
table.gc-t tr:last-child td { border-bottom: 0; }
table.gc-t td.r, table.gc-t th.r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
table.gc-t td.v { color: var(--muted); }
table.gc-t td.k { width: 34%; }
table.gc-t td.strong { font-weight: 600; }
.gc-quote { border-left: 2px solid var(--accent); padding: 4px 0 4px 12px; margin: 10px 0 2px; color: #33404C;
  font-size: 14px; line-height: 1.55; }
.gc-quote cite { display: block; font-style: normal; font-size: 12.5px; color: var(--muted); margin-top: 3px; }
.gc-empty-line { color: var(--muted); font-size: 14px; padding: 6px 0 2px; }

/* Empty state */
.gc-empty { text-align: center; padding: 56px 24px 22px; }
.gc-empty .ring { width: 54px; height: 54px; border-radius: 50%; border: 2px dashed #C3CBD3; margin: 0 auto 16px; }
.gc-empty h3 { font-size: 20px; font-weight: 600; margin: 0 0 6px; padding: 0; color: var(--ink); }
.gc-empty p { color: var(--muted); max-width: 52ch; margin: 0 auto; font-size: 14.5px; }

/* Steps on the upload page */
.gc-steps { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-bottom: 18px; }
.gc-step { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; }
.gc-step b { display: flex; align-items: center; gap: 8px; font-size: 14.5px; color: var(--ink); margin-bottom: 4px; }
.gc-step b i { font-style: normal; width: 22px; height: 22px; border-radius: 50%; background: var(--accent-soft);
  color: var(--accent); font-size: 12.5px; display: inline-flex; align-items: center; justify-content: center; }
.gc-step span { font-size: 13.5px; color: var(--muted); }

@media (max-width: 900px) {
  .gc-kpis { grid-template-columns: repeat(2, 1fr); }
  .gc-kpi { border-left: 0; border-top: 1px solid var(--line); }
  .gc-hero { grid-template-columns: 1fr; }
  .gc-score { border-left: 0; padding-left: 0; }
  .gc-facts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .gc-steps { grid-template-columns: 1fr; }
}
</style>
"""


def e(x) -> str:
    """Escape anything for HTML; None becomes an empty string."""
    return "" if x is None else escape(str(x))


def inject_css() -> None:
    st.html(CSS)


def fmt_num(x: Optional[float], digits: int = 1) -> str:
    if x is None:
        return "–"
    return f"{x:,.{digits}f}".rstrip("0").rstrip(".") if digits else f"{x:,.0f}"


# ------------------------------------------------------------------ building blocks

def brand() -> str:
    return ('<div class="gc-brand"><div class="gc-mark">GC</div><div><b>Grade Capital</b>'
            '<span>Hiring: Social Presence Officer</span></div></div>')


def page_header(title: str, kicker: str = "Social Presence Officer", sub: str = "") -> None:
    st.html(f'<div class="gc-head"><div class="kicker">{e(kicker)}</div><h1>{e(title)}</h1>'
            + (f"<p>{e(sub)}</p>" if sub else "") + "</div>")


def section(title: str, note: str = "") -> None:
    st.html(f'<div class="gc-section">{e(title)}' + (f"<small>{e(note)}</small>" if note else "") + "</div>")


def dot(kind: str) -> str:
    return f'<span class="gc-dot {e(kind)}"></span>'


def chip(text: str, kind: str = "") -> str:
    return f'<span class="gc-chip {e(kind)}">{e(text)}</span>'


def notice(html_body: str, kind: str = "info") -> None:
    """html_body must already be escaped by the caller."""
    st.html(f'<div class="gc-notice {e(kind)}">{dot(kind)}<div>{html_body}</div></div>')


def kpis(items: Iterable[tuple[str, str, str, str]]) -> None:
    """items: (label, value, sub, dot kind or '')."""
    cells = "".join(
        f'<div class="gc-kpi"><div class="label">{dot(k) if k else ""}{e(lbl)}</div>'
        f'<div class="value">{e(val)}</div><div class="sub">{e(sub)}</div></div>'
        for lbl, val, sub, k in items)
    st.html(f'<div class="gc-kpis">{cells}</div>')


def funnel(steps: list[tuple[str, int]], total: int) -> str:
    rows = []
    for lbl, n in steps:
        w = 0 if not total else max(2.0, 100.0 * n / total) if n else 0
        cls = "fill flag" if lbl == "Flagged" else "fill"
        rows.append(f'<div class="gc-frow"><span class="lbl">{e(lbl)}</span><div class="track">'
                    f'<div class="{cls}" style="width:{w:.1f}%"></div></div><span class="n">{n}</span></div>')
    return f'<div class="gc-funnel">{"".join(rows)}</div>'


def composition(parts: list[tuple[str, float]], scale: float, legend_max: Optional[dict] = None) -> str:
    """Stacked bar of score parts. parts: (part key, value). scale: value that fills the bar."""
    segs = "".join(f'<div title="{e(PART_NAMES[k])}" style="width:{100 * v / scale:.2f}%;'
                   f'background:{PART_COLOURS[k]}"></div>' for k, v in parts if v > 0 and scale)
    leg = []
    for k, v in parts:
        tail = f" / {fmt_num(legend_max[k])}" if legend_max and k in legend_max else ""
        leg.append(f'<span><i style="background:{PART_COLOURS[k]}"></i>{e(PART_NAMES[k])} '
                   f'<b>{fmt_num(v)}{tail}</b></span>')
    return f'<div class="gc-comp">{segs}</div><div class="gc-legend">{"".join(leg)}</div>'


def bars(items: list[tuple[str, float, float, str]]) -> str:
    """items: (label, points, max, part key) -> labelled progress bars."""
    out = []
    for lbl, v, mx, k in items:
        w = 0 if not mx else min(100.0, 100.0 * v / mx)
        out.append(f'<div class="gc-bar"><div class="top"><b>{e(lbl)}</b><span>{fmt_num(v)} of {fmt_num(mx)}</span></div>'
                   f'<div class="track"><div class="fill" style="width:{w:.1f}%;background:{PART_COLOURS[k]}"></div>'
                   f"</div></div>")
    return f'<div class="gc-bars">{"".join(out)}</div>'


BAND_KIND = {"excellent": "ok", "good": "ok", "ok": "", "weak": "warn", "none": "warn", "missing": "block"}


def band_chip(band: str) -> str:
    if not band:
        return ""
    if band.startswith("awaiting"):
        return chip("Awaiting AI", "warn")
    return chip(band, BAND_KIND.get(band, ""))


def criteria_table(rows: list[dict], show_band: bool = True) -> str:
    if not rows:
        return '<div class="gc-empty-line">No criteria scored.</div>'
    head = ("<tr><th>Criterion</th><th>Measured</th>" + ("<th>Band</th>" if show_band else "")
            + '<th class="r">Points</th></tr>')
    body = "".join(
        f'<tr><td>{e(r["label"])}</td><td class="v">{e(r["value"])}</td>'
        + (f"<td>{band_chip(r['band'])}</td>" if show_band else "")
        + f'<td class="r"><b>{fmt_num(r["points"], 2)}</b> / {fmt_num(r["max_points"])}</td></tr>' for r in rows)
    return f'<table class="gc-t">{head}{body}</table>'


def quote(text: str, cite: str = "") -> str:
    return f'<div class="gc-quote">{e(text)}' + (f"<cite>{e(cite)}</cite>" if cite else "") + "</div>"


def empty_state(title: str, body: str) -> None:
    st.html(f'<div class="gc-empty"><div class="ring"></div><h3>{e(title)}</h3><p>{e(body)}</p></div>')
