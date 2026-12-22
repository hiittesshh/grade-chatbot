"""DEPRECATED Streamlit dashboard (use the web app: python -m hiring web). Kept working: streamlit run dashboard.py
Look and feel: .streamlit/config.toml (theme) and hiring/ui.py (CSS + small components)."""
from __future__ import annotations

from pathlib import Path

import altair as alt
import pandas as pd
import streamlit as st

from hiring import db, pipeline, scoring, sheet as sheet_mod, views
from hiring import metrics as M
from hiring import ui
from hiring.config import ROOT, load_config, load_secrets
from hiring.ui import e

st.set_page_config(page_title="Social Presence Officer - Grade Capital", layout="wide",
                   initial_sidebar_state="expanded")
ui.inject_css()
config = load_config()
conn = db.connect(config["general"]["db_path"])
PAGES = ["Ranking", "Candidate", "Upload and run", "Scoring criteria", "Settings"]
PLATFORMS = {"linkedin": "LinkedIn", "instagram": "Instagram", "x": "X", "youtube": "YouTube"}


def go(page: str, candidate: str | None = None) -> None:
    """Button callback: switch page (and optionally the selected candidate)."""
    st.session_state["nav"] = page
    if candidate:
        st.session_state["cand"] = candidate


def do_rescore():
    res = pipeline.rescore_conn(conn, config)
    st.success(f"Rescored {len(res)} candidates with the current rubric. No scraping was done.")


# ------------------------------------------------------------------ sidebar
with st.sidebar:
    st.html(ui.brand())
    page = st.radio("Page", PAGES, key="nav", label_visibility="collapsed")
    st.divider()
    if st.button("Rescore candidates", use_container_width=True,
                 help="Re-applies rubric.toml to the stored data. No scraping and no AI calls."):
        do_rescore()
    st.caption(f"Database: `{Path(config['general']['db_path']).name}`", help=str(config["general"]["db_path"]))

_awaiting = views.awaiting_ai(conn)
if _awaiting:
    ui.notice(f"<b>{len(_awaiting)} candidate{'s' if len(_awaiting) != 1 else ''} awaiting AI assessment.</b> "
              "Their totals are provisional: the AI parts are not scored yet, they are not zeros. Ask Claude Code to "
              "assess them (see CLAUDE.md), then run <code>python -m hiring ingest</code>.", "warn")


def no_candidates(title: str = "No candidates yet") -> None:
    with st.container(border=True):
        ui.empty_state(title, "Upload the Stage 1 sheet to import applicants. Their profiles are scraped and scored, "
                              "and the ranking appears here.")
        _, mid, _ = st.columns([2, 1, 2])
        mid.button("Go to Upload and run", type="primary", use_container_width=True, on_click=go,
                   args=("Upload and run",))


# ------------------------------------------------------------------ Ranking
if page == "Ranking":
    ui.page_header("Social Presence Officer", kicker="Grade Capital hiring",
                   sub="Stage 2 ranking: resume, LinkedIn and Instagram, with X and YouTube as bonus points "
                       "and notice period as practical fit.")
    df = views.ranking_frame(conn)
    s = views.pipeline_summary(conn, df)
    ui.kpis([
        ("Candidates", str(s["applied"]), "in the pipeline", ""),
        ("Scored", str(s["scored"]), "fully assessed", "ok"),
        ("Awaiting AI assessment", str(s["awaiting"]), "provisional totals", "warn" if s["awaiting"] else "info"),
        ("Flagged", str(s["flagged"]), f"{s['ineligible']} not eligible", "block" if s["flagged"] else "info"),
        ("Top score", "–" if s["top"] is None else f"{s['top']:.1f}", "out of 100", ""),
    ])
    if df.empty:
        no_candidates()
        st.stop()

    left, right = st.columns([3, 2], gap="medium")
    with left.container(border=True):
        st.markdown("**Score distribution**")
        hist = (alt.Chart(df[["total"]]).mark_bar(color=ui.ACCENT, cornerRadiusTopLeft=2, cornerRadiusTopRight=2)
                .encode(x=alt.X("total:Q", bin=alt.Bin(extent=[0, 100], step=10), title="Total score",
                                axis=alt.Axis(values=list(range(0, 101, 10)), grid=False)),
                        y=alt.Y("count():Q", title="Candidates", axis=alt.Axis(tickMinStep=1, gridDash=[2, 3])),
                        tooltip=[alt.Tooltip("count():Q", title="Candidates")])
                .properties(height=190).configure_view(strokeWidth=0))
        st.altair_chart(hist, use_container_width=True)
    with right.container(border=True):
        st.markdown("**Pipeline**")
        st.html(ui.funnel([("Applied", s["applied"]), ("Scraped", s["scraped"]), ("Scored", s["scored"]),
                           ("Flagged", s["flagged"])], s["applied"]))
        st.caption("Scraped: at least one profile fetched. Scored: no AI part pending. "
                   "Flagged: any warning, failed scrape or missing platform.")

    ui.section("Candidates")
    with st.container(border=True):
        c1, c2, c3, c4 = st.columns(4)
        lo, hi = c1.slider("Total score", 0, 100, (0, 100))
        loc = c2.text_input("Location contains", placeholder="e.g. Mumbai")
        notice = c3.number_input("Max notice (days, 0 = off)", 0, 365, 0)
        ctc = c4.number_input("Max expected CTC (LPA, 0 = off)", 0.0, 1000.0, 0.0)
        hide = st.checkbox("Hide not-eligible candidates")
    f = views.filter_frame(df, lo, hi, loc, int(notice) if notice else None, float(ctc) if ctc else None, hide)
    n_fail = int(df["flags"].str.contains("Scrape failed", na=False).sum())

    show = f.copy()
    show["status"] = [("Not eligible" if not el else "Awaiting AI" if st_ == scoring.AWAITING_AI else "Complete")
                      for el, st_ in zip(show["eligible"], show["status"])]
    show["flags"] = show["flags"].fillna("").map(            # status already has its own column
        lambda x: [p.strip() for p in x.split("|") if p.strip() and not p.strip().startswith("Status:")])
    st.session_state["ranking_keys"] = list(show["key"])

    def _open_selected():
        rows = st.session_state.get("ranking_table", {}).get("selection", {}).get("rows", [])
        keys = st.session_state.get("ranking_keys", [])
        if rows and rows[0] < len(keys):
            go("Candidate", keys[rows[0]])

    w = scoring.load_rubric()["weights"]
    st.dataframe(
        show, hide_index=True, use_container_width=True, key="ranking_table", on_select=_open_selected,
        selection_mode="single-row", height=min(600, 38 + 35 * max(len(show), 1)),
        column_order=["rank", "name", "status", "total", "resume", "social", "bonus", "notice_days", "location",
                      "flags"],
        column_config={
            "rank": st.column_config.NumberColumn("Rank", width=56, format="%d"),
            "name": st.column_config.TextColumn("Candidate", width=124),
            "status": st.column_config.TextColumn("Status", width=96),
            "total": st.column_config.ProgressColumn("Total score", min_value=0, max_value=100, format="%.1f",
                                                     width=140),
            "resume": st.column_config.NumberColumn("Resume", format="%.1f", width=68, help=f"Out of {w['resume']:g}"),
            "social": st.column_config.NumberColumn("Social", format="%.1f", width=64, help=f"Out of {w['social']:g}"),
            "bonus": st.column_config.NumberColumn("Bonus", format="%.1f", width=60, help="X and YouTube add-on points"),
            "notice_days": st.column_config.NumberColumn("Notice", format="%d d", width=64, help="Notice period in days"),
            "location": st.column_config.TextColumn("Location", width=84),
            "expected_ctc_lpa": st.column_config.NumberColumn("Exp. CTC", format="%.1f L", width=84,
                                                              help="Expected CTC in lakh a year (LPA)"),
            "flags": st.column_config.ListColumn("Flags", width=230),
        })
    b1, b2 = st.columns([4, 1])
    b1.caption(f"{len(f)} of {len(df)} candidates shown. {n_fail} with a failed scrape. Blank means data missing, "
               "never zero. Not-eligible candidates sort to the bottom. Select a row to open the candidate.")
    b2.download_button("Export CSV", views.to_csv(f), "ranked_candidates.csv", "text/csv", use_container_width=True)

# ------------------------------------------------------------------ Candidate
elif page == "Candidate":
    keys = db.all_candidate_keys(conn)
    if not keys:
        ui.page_header("Candidate")
        no_candidates()
        st.stop()
    rank_of = {k: (db.load_score(conn, k) or {}).get("rank") for k in keys}
    keys = sorted(keys, key=lambda k: (rank_of[k] is None, rank_of[k] or 0))
    names = {k: (db.candidate_row(conn, k) or {}).get("name") or k for k in keys}
    if st.session_state.get("cand") not in keys:
        st.session_state["cand"] = keys[0]
    top_l, top_r = st.columns([3, 2])
    with top_l:
        ui.page_header("Candidate profile")
    key = top_r.selectbox("Candidate", keys, key="cand",
                          format_func=lambda k: f"{'#' + str(rank_of[k]) + '  ' if rank_of[k] else ''}{names[k]}  ({k})")
    d = views.candidate_detail(conn, key)
    c, sc = d["candidate"], d["score"]
    if sc is None:
        ui.notice("<b>Not scored yet.</b> Use Rescore candidates in the sidebar.", "warn")
        st.stop()
    w = scoring.load_rubric()["weights"]
    pending = any(f["code"] == "ai_pending" for f in sc["flags"])
    n_total = len(keys)

    # header card
    chips = []
    if not sc["eligible"]:
        chips.append(ui.chip("Not eligible", "block"))
    chips.append(ui.chip("Awaiting AI assessment", "warn") if pending else ui.chip("Scoring complete", "ok"))
    if any(f["code"] == "lacks_finance" for f in sc["flags"]):
        chips.append(ui.chip(scoring.LACKS_FINANCE, "warn"))

    def fact(label, value):
        v = f'<span class="missing">Not given</span>' if value in (None, "") else e(value)
        return f"<div><small>{e(label)}</small>{v}</div>"

    def lpa(x):
        return None if x is None else f"{x:g} LPA"
    facts = "".join([fact("Location", c["location"]), fact("Notice period", c["notice_raw"] or (
        f"{c['notice_days']} days" if c["notice_days"] is not None else None)), fact("Expected CTC", lpa(c["expected_ctc"])),
        fact("Work mode", c["work_mode"]), fact("Current CTC", lpa(c["current_ctc"])), fact("Email", c["email"]),
        fact("Phone", c["phone"]), fact("Resume", "Provided" if c["resume"] else None)])
    links = []
    for plat, name in PLATFORMS.items():
        spec = c["profiles"].get(plat)
        if spec and spec.get("url"):
            co = " co" if spec.get("is_company") else ""
            links.append(f'<a class="{co.strip()}" href="{e(spec["url"])}" target="_blank" rel="noopener">{e(name)}'
                         f'{" (company)" if co else ""}</a>')
    parts = [("resume", sc["resume_points"]), ("social", sc["social_points"]), ("practical", sc["practical_points"]),
             ("bonus", sc["bonus_points"])]
    st.html(f"""<div class="gc-hero"><div><h2>{e(c['name'] or key)}</h2><div class="chips">{''.join(chips)}</div>
      <div class="gc-facts">{facts}</div>
      <div class="gc-links">{''.join(links) or '<span class="gc-empty-line">No profile links shared.</span>'}</div></div>
      <div class="gc-score{' provisional' if pending else ''}"><div class="total">{sc['total']:.1f}<small>/ 100</small></div>
      <div class="rank">Rank <b>{sc['rank']}</b> of {n_total}{', provisional' if pending else ''}</div>
      {ui.composition(parts, float(w['total_cap']))}</div></div>""")

    # flags
    if not sc["eligible"]:
        ui.notice("<b>Not eligible.</b> A required platform is missing, so the social score is 0 and the candidate "
                  "is ranked below every eligible candidate.", "block")
    if pending:
        ui.notice("<b>Awaiting AI assessment.</b> The totals on this page are provisional.", "warn")
    flag_items = [f for f in sc["flags"] if f["code"] != "ai_pending"]
    extra = views.status_flags(conn, key)
    if flag_items or extra:
        sev = {"block": 0, "warn": 1, "info": 2}
        items = sorted(flag_items, key=lambda f: sev.get(f["severity"], 3))
        lis = "".join(f'<div style="display:flex;gap:9px;align-items:center;padding:3px 0">{ui.dot(f["severity"])}'
                      f'<span>{e(f["text"])}</span></div>' for f in items)
        lis += "".join(f'<div style="display:flex;gap:9px;align-items:center;padding:3px 0">{ui.dot("block")}'
                       f"<span>{e(x)}</span></div>" for x in extra)
        with st.container(border=True):
            st.markdown("**Flags**")
            st.html(f'<div style="font-size:14px">{lis}</div>')

    # breakdown + resume
    li_max = sum(r["max_points"] for r in sc["rows"] if r["section"] == "linkedin")
    ig_max = sum(r["max_points"] for r in sc["rows"] if r["section"] == "instagram")
    bonus_max = sum(r["max_points"] for r in sc["rows"] if r["section"] == "bonus") or \
        sum(scoring.load_rubric()["bonus"].values())
    col_a, col_b = st.columns([2, 3], gap="medium")
    with col_a.container(border=True):
        st.markdown("**Score breakdown**")
        st.html(ui.bars([("Resume", sc["resume_points"], w["resume"], "resume"),
                         ("Social presence", sc["social_points"], w["social"], "social"),
                         ("Notice period", sc["practical_points"], w["practical"], "practical"),
                         ("Bonus (X, YouTube)", sc["bonus_points"], bonus_max, "bonus")]))
        st.caption(f"Total is capped at {w['total_cap']:g}. Bonus points count on top of the other parts.")
    with col_b.container(border=True):
        res_rows = [r for r in sc["rows"] if r["section"] == "resume"]
        st.html(f'<div class="gc-card-h"><h4>Resume</h4><span class="pts">{ui.fmt_num(sc["resume_points"], 2)}'
                f'<small> / {w["resume"]:g}</small></span></div><div class="gc-card-sub">Scored by AI, 1 to 5 per row</div>')
        ev = d["resume_eval"]
        if not ev or not ev.get("ok"):
            if (ev or {}).get("pending"):
                ui.notice("Awaiting AI assessment.", "warn")
            else:
                ui.notice("Data missing: " + e((ev or {}).get("error") or "resume not evaluated"), "warn")
            st.html(ui.criteria_table(res_rows))
        else:
            st.html(ui.criteria_table(res_rows))
            names_ = {"finance": "Finance experience", "ai": "AI skills", "numbers": "Proven numbers"}
            q = "".join(ui.quote(it["reason"], f"{names_.get(k, k)}, {it['score']}/5"
                                 + ("" if it.get("quote_found") else ". Quote not found verbatim in the resume, check."))
                        for k, it in ev["scores"].items())
            st.html(q)
            st.caption(f"Model {ev.get('model')}.")
            with st.expander("Extracted resume text"):
                st.text(c.get("resume_text") or "")

    # platforms
    ui.section("Social presence", f"LinkedIn {ui.fmt_num(li_max)} and Instagram {ui.fmt_num(ig_max)} points; "
                                  "X and YouTube add bonus points")

    def platform_card(plat: str):
        name = PLATFORMS[plat]
        spec = c["profiles"].get(plat)
        res = d["fetches"].get(plat)
        rows = [r for r in sc["rows"] if r["section"] == plat or (r["section"] == "bonus" and r["key"] == plat)]
        is_bonus = plat in ("x", "youtube")
        got = sum(r["points"] for r in rows)
        mx = sum(r["max_points"] for r in rows) or (scoring.load_rubric()["bonus"][f"{plat}_max"] if is_bonus else 0)
        if not spec:
            status = ui.chip("Not shared", "" if is_bonus else "block")
        elif spec.get("is_company"):
            status = ui.chip("Company account, not scored", "")
        elif res is None:
            status = ui.chip("Not scraped yet", "warn")
        elif not res.ok:
            status = ui.chip("Scrape failed", "block")
        else:
            status = ui.chip("Scraped", "ok")
        handle = (f'<a href="{e(spec.get("url"))}" target="_blank" rel="noopener">@{e(spec.get("handle"))}</a>'
                  if spec and spec.get("url") else (f"@{e(spec.get('handle'))}" if spec else ""))
        kind = "Bonus" if is_bonus else ("Required" if scoring.load_rubric()["missing"].get(plat) == "ineligible"
                                         else "Core")
        head = (f'<div class="gc-card-h"><h4>{e(name)}</h4><span class="pts">{ui.fmt_num(got, 2)}'
                f'<small> / {ui.fmt_num(mx)}</small></span></div>'
                f'<div class="gc-card-sub">{status}<span>{kind}</span>{handle}</div>')
        body = ""
        if res is not None and res.ok:
            m = M.compute(res, config["general"]["window_days"])
            er = m["engagement_rate"]
            body += ('<div class="gc-mets">'
                     f'<div><small>{"Subscribers" if plat == "youtube" else "Followers"}</small>'
                     f'{ui.fmt_num(m["followers"], 0) if m["followers"] is not None else "–"}</div>'
                     f'<div><small>Posts a week</small>{ui.fmt_num(m["posts_per_week"], 2)}</div>'
                     f'<div><small>Engagement</small>{"–" if er is None else f"{er * 100:.2f}%"}</div>'
                     f'<div><small>Median views</small>{ui.fmt_num(m["median_views"], 0) if m["median_views"] is not None else "–"}</div>'
                     "</div>")
        elif res is not None and not res.ok:
            body += f'<div class="gc-empty-line">Scrape failed: {e(res.error)}</div>'
        elif not spec:
            body += f'<div class="gc-empty-line">No {e(name)} profile in the application.' + \
                    (" A missing add-on costs nothing.</div>" if is_bonus else "</div>")
        if rows and (not is_bonus or res is not None and res.ok):
            body += ui.criteria_table(rows, show_band=not is_bonus)
        j = d["judgements"].get(plat)
        if j and j.get("pending"):
            body += '<div style="margin-top:10px">' + ui.chip("AI content judgement awaiting assessment", "warn") + "</div>"
        elif j and j.get("reason"):
            body += ui.quote(j["reason"], f"AI content judgement: quality {j.get('content_quality')}/5, "
                                          f"finance relevance {j.get('finance_relevance')}/5")
        with st.container(border=True):
            st.html(head + body)
            if res is not None:
                with st.expander("Raw data"):
                    st.caption(f"Source `{res.source}`, fetched {res.fetched_at[:19].replace('T', ' ')}")
                    if res.ok:
                        st.json(M.compute(res, config["general"]["window_days"]), expanded=False)
                        if j and not j.get("pending"):
                            st.json(j, expanded=False)
                        st.dataframe(pd.DataFrame([p.__dict__ for p in res.posts]), use_container_width=True,
                                     height=220)
                    snap = d["snapshots"].get(plat, ("",))[0]
                    if snap:
                        st.caption(f"Raw snapshot file: {snap}")

    r1a, r1b = st.columns(2, gap="medium")
    with r1a:
        platform_card("linkedin")
    with r1b:
        platform_card("instagram")
    r2a, r2b = st.columns(2, gap="medium")
    with r2a:
        platform_card("x")
    with r2b:
        platform_card("youtube")

    if sc["company_accounts"]:
        ui.section("Company accounts", "Not scored as social; given to the resume AI as evidence for proven numbers")
        for ca in sc["company_accounts"]:
            with st.container(border=True):
                ok = ca["status"] == "ok"
                st.html(f'<div class="gc-card-h"><h4>{e(PLATFORMS.get(ca["platform"], ca["platform"]))} '
                        f'@{e(ca["handle"])}</h4></div><div class="gc-card-sub">'
                        f'{ui.chip("Scraped", "ok") if ok else ui.chip(str(ca["status"]), "warn")}'
                        f'<a href="{e(ca["url"])}" target="_blank" rel="noopener">{e(ca["url"])}</a></div>')
                if ca["metrics"]:
                    with st.expander("Metrics"):
                        st.json(ca["metrics"])

    ui.section("Every criterion")
    with st.expander("Value, band, points and source for each row"):
        st.dataframe(pd.DataFrame([{"Part": r["section"], "Criterion": r["label"], "Value": r["value"],
                                    "Band": r["band"], "Points": f"{r['points']:g} / {r['max_points']:g}",
                                    "Source": r["source"], "Note / AI reason": r["note"]} for r in sc["rows"]]),
                     use_container_width=True, hide_index=True)

# ------------------------------------------------------------------ Upload
elif page == "Upload and run":
    ui.page_header("Upload and run", sub="Import the Stage 1 sheet, check how its columns were read, then run "
                                         "the pipeline: scrape, prepare AI assessment, score and rank.")
    st.html('<div class="gc-steps">'
            '<div class="gc-step"><b><i>1</i>Upload the sheet</b><span>CSV or XLSX export of the Stage 1 form.</span></div>'
            '<div class="gc-step"><b><i>2</i>Check the columns</b><span>Each field shows the sheet column it was read '
            'from.</span></div>'
            '<div class="gc-step"><b><i>3</i>Run the pipeline</b><span>Scraping is paced on purpose, so a large sheet '
            'takes a while.</span></div></div>')
    with st.container(border=True):
        up = st.file_uploader("Stage 1 sheet (CSV or XLSX)", type=["csv", "xlsx"])
        o1, o2 = st.columns(2)
        refresh = o1.checkbox("Re-scrape profiles that were already fetched (--refresh)")
        use_ai = o2.checkbox("Prepare AI assessment", value=True,
                             help="Writes resume and content tasks for Claude Code, or calls the API if [ai] mode = api.")
        st.caption("Re-uploading the same sheet updates candidates; it never duplicates them.")
    if up is not None:
        dest = ROOT / config["general"]["data_dir"] / "uploads"
        dest.mkdir(parents=True, exist_ok=True)
        path = dest / Path(up.name).name
        path.write_bytes(up.getvalue())
        cands, cm = sheet_mod.import_sheet(path)
        ui.section("Preview", f"{len(cands)} candidates found in {up.name}")
        m1, m2 = st.columns([2, 3], gap="medium")
        with m1.container(border=True):
            st.markdown("**Column mapping**")
            st.dataframe(pd.DataFrame([{"Field": k, "Sheet column": v} for k, v in cm["fields"].items()]),
                         hide_index=True, use_container_width=True)
            if cm["company"]:
                st.caption("Company-account columns: " + ", ".join(map(str, cm["company"])))
            st.caption("Not matched: " + (", ".join(cm["unmapped"]) or "none"))
        with m2.container(border=True):
            st.markdown("**Candidates**")
            st.dataframe(pd.DataFrame([{**{k: v for k, v in x.to_dict().items() if k != "profiles"},
                                        "profiles": ", ".join(f"{p}:{s['handle']}{'*' if s['is_company'] else ''}"
                                                              for p, s in x.profiles.items())} for x in cands]),
                         use_container_width=True, hide_index=True)
            st.caption("* = marked as company account")
        if st.button("Run pipeline", type="primary"):
            log = st.empty()
            lines: list[str] = []

            def prog(msg):
                lines.append(msg)
                log.code("\n".join(lines[-15:]))
            stats = pipeline.run_candidates(cands, config, load_secrets(), refresh=refresh, use_ai=use_ai, progress=prog)
            st.success(stats.summary())

# ------------------------------------------------------------------ Settings
elif page == "Settings":
    from hiring import settings as S
    ui.page_header("Settings", sub="How profile data is collected.")
    on = S.apify_enabled(config)
    have_token = bool(S.saved_token())
    src = {p: config["collectors"].get(p, "") for p in PLATFORMS}
    rows = "".join(f'<tr><td>{e(PLATFORMS[p])}</td><td class="v">{e(v)}</td><td>'
                   f'{ui.chip("Apify (paid)", "ok") if v == "apify" else ui.chip("Free", "")}</td></tr>'
                   for p, v in src.items())
    a, b = st.columns([3, 2], gap="medium")
    with a.container(border=True):
        st.html(f'<div class="gc-card-h"><h4>Data collection</h4></div><div class="gc-card-sub">Now using '
                f'{"Apify" if on else "the free scrapers (dummy accounts)"} for LinkedIn, Instagram and X. '
                f'YouTube always uses the free official API.</div>'
                f'<table class="gc-t"><tr><th>Platform</th><th>Collector</th><th>Cost</th></tr>{rows}</table>')
    with b.container(border=True):
        st.html('<div class="gc-card-h"><h4>Apify token</h4></div>'
                f'<div class="gc-card-sub">{ui.dot("ok" if have_token else "info")}'
                f'{"Saved in secrets.toml" if have_token else "Not saved"}</div>')
        st.caption("Apify needs no dummy accounts and runs much faster, but it uses paid credit "
                   "(the free plan includes $5 a month).")
    with st.form("apify_form"):
        want = st.toggle("Use Apify instead of the free scrapers", value=on)
        token = st.text_input("Apify API token", type="password",
                              placeholder="saved (leave blank to keep it)" if have_token else "apify_api_...",
                              help="apify.com > Settings > API & Integrations > Personal API token. "
                                   "Stored only in secrets.toml on this computer.")
        if st.form_submit_button("Save settings", type="primary"):
            try:
                S.set_apify(want, token or None)
                st.success("Saved. Apify is on." if want else "Saved. Using the free scrapers.")
                st.rerun()
            except ValueError as ex:
                st.error(str(ex))

# ------------------------------------------------------------------ Scoring criteria
else:
    ui.page_header("Scoring criteria", sub="How every candidate is scored. All weights and bands come from "
                                           "rubric.toml and can be edited at the bottom of this page.")
    rubric = scoring.load_rubric()
    for wmsg in scoring.rubric_warnings(rubric):
        ui.notice(e(wmsg), "warn")
    w, t, bands = rubric["weights"], rubric["thresholds"], rubric["bands"]
    li = {k: v for k, v in rubric["linkedin"].items() if isinstance(v, (int, float))}
    ig = {k: v for k, v in rubric["instagram"].items() if isinstance(v, (int, float))}
    bo = rubric["bonus"]

    with st.container(border=True):
        st.markdown(f"**Where the {w['total_cap']:g} points come from**")
        st.html(ui.composition([("resume", w["resume"]), ("social", w["social"]), ("practical", w["practical"])],
                               float(w["resume"] + w["social"] + w["practical"]))
                + f'<div class="gc-card-sub" style="margin:10px 0 0">Social is LinkedIn {sum(li.values()):g} + '
                  f'Instagram {sum(ig.values()):g}. X (up to {bo["x_max"]:g}) and YouTube (up to '
                  f'{bo["youtube_max"]:g}) add bonus points on top; the total never goes above {w["total_cap"]:g}.</div>')

    LBL = {"activity": "Activity (posts a week)", "engagement": "Engagement rate", "reach": "Reach",
           "quality": "Content quality and finance relevance", "credibility": "Credibility (best effort)",
           "finance": "Finance experience", "ai": "AI skills", "numbers": "Proven numbers (ROAS, revenue, growth)"}

    def pts_table(d: dict) -> str:
        body = "".join(f'<tr><td>{e(LBL.get(k, k))}</td><td class="r"><b>{v:g}</b></td></tr>' for k, v in d.items())
        return (f'<table class="gc-t"><tr><th>Criterion</th><th class="r">Points</th></tr>{body}'
                f'<tr><td class="strong">Total</td><td class="r"><b>{sum(d.values()):g}</b></td></tr></table>')

    ui.section("Points by criterion")
    p1, p2, p3 = st.columns(3, gap="medium")
    res = {k: rubric["resume"][k] for k in ("finance", "ai", "numbers")}
    for col, title, sub, dd in ((p1, "Resume", "AI rates each row 1 to 5", res),
                                (p2, "LinkedIn", "Required", li), (p3, "Instagram", "Core", ig)):
        with col.container(border=True):
            st.html(f'<div class="gc-card-h"><h4>{title}</h4></div><div class="gc-card-sub">{sub}</div>{pts_table(dd)}')

    ui.section("Bands", "each social row earns a share of its points by band")
    labels, fr = bands["labels"], bands["fractions"]

    def band_row(name, edges, unit=""):
        ed = [f"{x:,g}{unit}" for x in edges]
        cells = [f"below {ed[0]}"] + [f"{ed[i - 1]} to {ed[i]}" for i in range(1, len(ed))] + [f"{ed[-1]} or more"]
        return f"<tr><td>{e(name)}</td>" + "".join(f'<td class="v">{e(x)}</td>' for x in cells) + "</tr>"
    head = "<tr><th>Measure</th>" + "".join(f"<th>{ui.band_chip(lb)}</th>" for lb in labels) + "</tr>"
    share = '<tr><td class="strong">Share of the row\'s points</td>' + "".join(
        f'<td class="strong">{x * 100:g}%</td>' for x in fr) + "</tr>"
    with st.container(border=True):
        st.html(f'<table class="gc-t">{head}{share}'
                + band_row("Posts a week", t["posts_per_week"]) + band_row("Engagement rate", t["engagement_pct"], "%")
                + band_row("LinkedIn followers", t["linkedin_followers"])
                + band_row("Instagram followers", t["instagram_followers"])
                + band_row("LinkedIn median views", t["linkedin_views"])
                + band_row("Instagram median views", t["instagram_views"])
                + band_row("X followers (bonus)", t["x_followers"])
                + band_row("YouTube subscribers (bonus)", t["youtube_subscribers"]) + "</table>")
        st.caption(f"No activity or no data at all earns {bands['none_fraction'] * 100:g}%. AI-rated rows (1 to 5) "
                   "earn " + ", ".join(f"{x * 100:g}%" for x in rubric["resume"]["scale"]) + " of their points.")

    n1, n2 = st.columns(2, gap="medium")
    pr = rubric["practical"]
    with n1.container(border=True):
        steps = "".join(f'<tr><td>{"Immediate" if lim == 0 else f"Up to {lim} days"}</td><td class="r"><b>{p:g}</b></td></tr>'
                        for lim, p in zip(pr["notice_max_days"], pr["notice_points"]))
        steps += (f'<tr><td>More than {pr["notice_max_days"][-1]} days</td><td class="r"><b>{pr["notice_over"]:g}</b>'
                  "</td></tr>")
        st.html('<div class="gc-card-h"><h4>Notice period</h4></div><div class="gc-card-sub">Location, work mode and '
                f'CTC are shown but not scored</div><table class="gc-t"><tr><th>Notice</th><th class="r">Points</th></tr>'
                f"{steps}</table>")
    with n2.container(border=True):
        mi, lf = rubric["missing"], rubric["flags"]["lacks_finance"]

        def pol(p):
            return ui.chip("Not eligible", "block") if mi.get(p) == "ineligible" else ui.chip("Scores 0, flagged", "warn")
        st.html('<div class="gc-card-h"><h4>Rules and flags</h4></div><table class="gc-t">'
                f'<tr><td class="k">LinkedIn missing</td><td>{pol("linkedin")}</td></tr>'
                f'<tr><td class="k">Instagram missing</td><td>{pol("instagram")}</td></tr>'
                f'<tr><td class="k">X or YouTube missing</td><td>{ui.chip("No effect", "")}</td></tr>'
                f'<tr><td class="k">{e(scoring.LACKS_FINANCE)}</td><td class="v">Social at least {lf["social_min_share"] * 100:.0f}% '
                f'and resume finance {lf["finance_max"]}/5 or lower, or AI finance relevance '
                f'{lf["relevance_low_max"]}/5 or lower. Does not change the score.</td></tr></table>')

    ui.section("Full rules in plain English")
    for title, lines in views.describe_rubric(rubric):
        with st.expander(title, expanded=False):
            for ln in lines:
                st.markdown("- " + ln)

    ui.section("Edit the rubric", "saved to rubric.toml; then rescore to apply (no re-scraping)")
    with st.form("rubric_form"):
        new = {}

        def widget(path, k, v):
            wk = f"{path}.{k}"
            lbl = k.replace("_", " ").capitalize()
            if isinstance(v, bool):
                return st.checkbox(lbl, v, key=wk)
            if isinstance(v, (int, float)):
                return st.number_input(lbl, value=v, key=wk, step=1 if isinstance(v, int) else 0.05, format=None)
            if isinstance(v, list):
                txt = st.text_input(f"{lbl} (comma-separated)", ", ".join(str(x) for x in v), key=wk)
                parts = [x.strip() for x in txt.split(",") if x.strip()]
                if v and isinstance(v[0], str):
                    return parts
                return [float(x) if "." in x else int(x) for x in parts]
            if isinstance(v, str) and path == "missing":
                return st.selectbox(lbl, ["ineligible", "zero"], index=0 if v == "ineligible" else 1, key=wk)
            return st.text_input(lbl, v, key=wk)

        def grid(path, items: dict) -> dict:
            out, cols = {}, st.columns(3)
            for i, (k, v) in enumerate(items.items()):
                with cols[i % 3]:
                    out[k] = widget(path, k, v)
            return out

        for sect, vals in rubric.items():
            st.markdown(f"**{views.PRETTY.get(sect, sect)}**")
            new[sect] = grid(sect, {k: v for k, v in vals.items() if not isinstance(v, dict)})
            for k, v in vals.items():
                if isinstance(v, dict):
                    st.caption(k.replace("_", " ").capitalize())
                    new[sect][k] = grid(f"{sect}.{k}", v)
            new[sect] = {k: new[sect][k] for k in vals}          # keep rubric.toml key order
        saved = st.form_submit_button("Save to rubric.toml", type="primary")
    if saved:
        try:
            scoring.save_rubric(new)
            st.success("Saved. Rescore to apply the new rubric.")
        except Exception as ex:  # noqa: BLE001
            st.error(f"Could not save: {ex}")
    if st.button("Rescore now", key="rescore_criteria"):
        do_rescore()
