"""Streamlit dashboard:  streamlit run dashboard.py   (HIRING_DB=path to point at another database)."""
from __future__ import annotations

import json
import tempfile
from pathlib import Path

import pandas as pd
import streamlit as st

from hiring import db, pipeline, scoring, sheet as sheet_mod, views
from hiring.config import ROOT, load_config, load_secrets
from hiring import metrics as M

st.set_page_config(page_title="Social Presence Officer - candidate scoring", layout="wide")
config = load_config()
conn = db.connect(config["general"]["db_path"])
LABELS = {"activity": "Activity (posts/week)", "engagement": "Engagement rate", "reach": "Reach",
          "quality": "Content quality + finance relevance", "credibility": "Credibility"}


def do_rescore():
    res = pipeline.rescore_conn(conn, config)
    st.success(f"Rescored {len(res)} candidates using the current rubric. No scraping was done.")


page = st.sidebar.radio("Page", ["Ranking", "Candidate", "Upload and run", "Scoring criteria", "Settings"])
st.sidebar.divider()
if st.sidebar.button("Rescore (apply rubric.toml, no scraping)"):
    do_rescore()
st.sidebar.caption(f"Database: {config['general']['db_path']}")

_awaiting = views.awaiting_ai(conn)
if _awaiting:
    st.warning(f"{len(_awaiting)} candidate(s) awaiting AI assessment. Their totals are provisional (the AI parts are "
               "not scored yet, they are not zeros). Ask Claude Code to assess them (see CLAUDE.md), then run "
               "`python -m hiring ingest`.")

# ------------------------------------------------------------------ Ranking
if page == "Ranking":
    st.title("Ranked candidates")
    df = views.ranking_frame(conn)
    if df.empty:
        st.info("No candidates yet. Use 'Upload and run' to import a Stage 1 sheet.")
    else:
        c1, c2, c3, c4 = st.columns(4)
        lo, hi = c1.slider("Total score", 0, 100, (0, 100))
        loc = c2.text_input("Location contains")
        notice = c3.number_input("Max notice (days, 0 = off)", 0, 365, 0)
        ctc = c4.number_input("Max expected CTC (LPA, 0 = off)", 0.0, 1000.0, 0.0)
        hide = st.checkbox("Hide not-eligible candidates")
        f = views.filter_frame(df, lo, hi, loc, int(notice) if notice else None, float(ctc) if ctc else None, hide)
        n_fail = int(df["flags"].str.contains("Scrape failed", na=False).sum())
        st.caption(f"{len(f)} of {len(df)} candidates shown. {n_fail} have a failed scrape. Blank = data missing, "
                   "never zero. Not-eligible candidates sort to the bottom.")
        show = f.drop(columns=["key", "phone", "current_ctc_lpa"]).rename(columns={"notice_days": "notice (days)"})
        st.dataframe(show, use_container_width=True, hide_index=True)
        st.download_button("Export CSV", views.to_csv(f), "ranked_candidates.csv", "text/csv")

# ------------------------------------------------------------------ Candidate
elif page == "Candidate":
    st.title("Candidate")
    keys = db.all_candidate_keys(conn)
    if not keys:
        st.info("No candidates yet.")
        st.stop()
    names = {k: f"{(db.candidate_row(conn, k) or {}).get('name') or k}  ({k})" for k in keys}
    key = st.selectbox("Candidate", keys, format_func=lambda k: names[k])
    d = views.candidate_detail(conn, key)
    c, sc = d["candidate"], d["score"]
    if sc is None:
        st.warning("Not scored yet. Click Rescore.")
        st.stop()
    st.header(c["name"] or key)
    if any(f["code"] == "ai_pending" for f in sc["flags"]):
        st.info("Status: awaiting AI assessment. Totals below are provisional.")
    m1, m2, m3, m4, m5 = st.columns(5)
    m1.metric("Total", f"{sc['total']:.1f} / 100")
    m2.metric("Rank", sc["rank"])
    m3.metric("Resume", f"{sc['resume_points']:.1f}")
    m4.metric("Social", f"{sc['social_points']:.1f}")
    m5.metric("Practical + bonus", f"{sc['practical_points'] + sc['bonus_points']:.1f}")
    if not sc["eligible"]:
        st.error("NOT ELIGIBLE: a required platform is missing. Social score is 0 and the candidate is ranked last.")
    for fl in sc["flags"]:
        (st.error if fl["severity"] == "block" else st.warning if fl["severity"] == "warn" else st.info)(fl["text"])
    for s in views.status_flags(conn, key):
        st.warning(s)

    st.subheader("Application details (display only, not scored except notice period)")
    st.table(pd.DataFrame([{"Email": c["email"], "Phone": c["phone"], "Location": c["location"],
                            "Notice": c["notice_raw"], "Remote/office": c["work_mode"],
                            "Current CTC (LPA)": c["current_ctc"], "Expected CTC (LPA)": c["expected_ctc"],
                            "Resume": c["resume"]}]).fillna("data missing").astype(str))

    st.subheader("Every criterion: value, band and points")
    st.dataframe(pd.DataFrame([{"Part": r["section"], "Criterion": r["label"], "Value": r["value"], "Band": r["band"],
                                "Points": f"{r['points']:g} / {r['max_points']:g}", "Source": r["source"],
                                "Note / AI reason": r["note"]} for r in sc["rows"]]),
                 use_container_width=True, hide_index=True)

    st.subheader("Resume (AI)")
    ev = d["resume_eval"]
    if not ev or not ev.get("ok"):
        if (ev or {}).get("pending"):
            st.info("Awaiting AI assessment.")
        else:
            st.warning("Data missing: " + ((ev or {}).get("error") or "resume not evaluated"))
    else:
        for k, it in ev["scores"].items():
            st.markdown(f"**{k}**: {it['score']}/5 - {it['reason']}"
                        + ("" if it.get("quote_found") else "  _(quote not found verbatim in resume, check)_"))
        st.caption(f"Model {ev.get('model')}. Resume text is stored; see below.")
        with st.expander("Extracted resume text"):
            st.text(c.get("resume_text") or "")

    st.subheader("Company accounts (not scored as social; used as evidence for 'proven numbers')")
    if not sc["company_accounts"]:
        st.caption("None marked.")
    for ca in sc["company_accounts"]:
        st.write(f"**{ca['platform']}** @{ca['handle']} - {ca['url']} - status: {ca['status']}")
        if ca["metrics"]:
            st.json(ca["metrics"])

    st.subheader("Platform data, source and raw snapshots")
    for plat in ("linkedin", "instagram", "x", "youtube"):
        spec = c["profiles"].get(plat)
        if not spec:
            st.markdown(f"**{plat}**: data missing (no profile shared)")
            continue
        res = d["fetches"].get(plat)
        tag = " (company account)" if spec.get("is_company") else ""
        if res is None:
            st.markdown(f"**{plat}**{tag}: @{spec['handle']} - not scraped yet")
            continue
        status = "OK" if res.ok else f"SCRAPE FAILED: {res.error}"
        st.markdown(f"**{plat}**{tag}: @{spec['handle']} - {status} - source `{res.source}`, "
                    f"fetched {res.fetched_at[:19]}")
        if res.ok:
            met = M.compute(res, config["general"]["window_days"])
            st.json(met)
            j = d["judgements"].get(plat)
            if j and j.get("pending"):
                st.info("AI content judgement: awaiting AI assessment")
            elif j:
                st.write("AI content judgement:", j)
            with st.expander(f"{plat}: posts ({len(res.posts)})"):
                st.dataframe(pd.DataFrame([p.__dict__ for p in res.posts]), use_container_width=True)
            snap = d["snapshots"].get(plat, ("",))[0]
            if snap:
                st.caption(f"Raw snapshot file: {snap}")

# ------------------------------------------------------------------ Upload
elif page == "Upload and run":
    st.title("Upload the Stage 1 sheet")
    up = st.file_uploader("CSV or XLSX", type=["csv", "xlsx"])
    refresh = st.checkbox("Re-scrape profiles that were already fetched (--refresh)")
    use_ai = st.checkbox("Prepare AI assessment (resume + content tasks for Claude Code, or API calls if mode = api)",
                         value=True)
    st.caption("Re-uploading the same sheet updates candidates; it never duplicates them. Scraping is slow by design "
               "(randomised pauses), so a large sheet takes a while.")
    if up is not None:
        dest = ROOT / config["general"]["data_dir"] / "uploads"
        dest.mkdir(parents=True, exist_ok=True)
        path = dest / Path(up.name).name
        path.write_bytes(up.getvalue())
        cands, cm = sheet_mod.import_sheet(path)
        st.write(f"Found **{len(cands)}** candidates.")
        st.write("Column mapping used:", {k: v for k, v in cm["fields"].items()})
        if cm["company"]:
            st.write("Company-account columns:", cm["company"])
        st.caption("Not matched: " + (", ".join(cm["unmapped"]) or "none"))
        st.dataframe(pd.DataFrame([{**{k: v for k, v in x.to_dict().items() if k != "profiles"},
                                    "profiles": ", ".join(f"{p}:{s['handle']}{'*' if s['is_company'] else ''}"
                                                          for p, s in x.profiles.items())} for x in cands]),
                     use_container_width=True)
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
    st.title("Settings")
    st.subheader("Data collection")
    on = S.apify_enabled(config)
    have_token = bool(S.saved_token())
    st.markdown(f"**Now using:** {'Apify' if on else 'free scrapers (dummy accounts)'} for LinkedIn, Instagram and X. "
                "YouTube always uses the free official API.")
    with st.form("apify_form"):
        want = st.toggle("Use Apify instead of the free scrapers", value=on)
        token = st.text_input("Apify API token", type="password",
                              placeholder="saved (leave blank to keep it)" if have_token else "apify_api_...",
                              help="apify.com > Settings > API & Integrations > Personal API token. "
                                   "Stored only in secrets.toml on this computer.")
        st.caption("Apify needs no dummy accounts and runs much faster, but it uses paid credit "
                   "(the free plan includes $5 a month).")
        if st.form_submit_button("Save", type="primary"):
            try:
                S.set_apify(want, token or None)
                st.success("Saved. Apify is ON." if want else "Saved. Using the free scrapers.")
                st.rerun()
            except ValueError as e:
                st.error(str(e))
    st.caption("Token saved: " + ("yes" if have_token else "no"))

# ------------------------------------------------------------------ Scoring criteria
else:
    st.title("Scoring criteria")
    rubric = scoring.load_rubric()
    for w in scoring.rubric_warnings(rubric):
        st.warning(w)
    st.subheader("How candidates are scored")
    for title, lines in views.describe_rubric(rubric):
        with st.expander(title, expanded=title == "Overview"):
            for ln in lines:
                st.markdown("- " + ln)

    st.subheader("Edit the rubric")
    st.caption("Changes are saved to rubric.toml. After saving, click Rescore to apply them (no re-scraping).")
    with st.form("rubric_form"):
        new = {}
        for sect, vals in rubric.items():
            st.markdown(f"**{views.PRETTY.get(sect, sect)}**")
            new[sect] = {}

            def widget(path, k, v):
                wk = f"{path}.{k}"
                if isinstance(v, bool):
                    return st.checkbox(k, v, key=wk)
                if isinstance(v, (int, float)):
                    return st.number_input(k, value=v, key=wk, step=1 if isinstance(v, int) else 0.05, format=None)
                if isinstance(v, list):
                    txt = st.text_input(f"{k} (comma-separated)", ", ".join(str(x) for x in v), key=wk)
                    parts = [x.strip() for x in txt.split(",") if x.strip()]
                    if v and isinstance(v[0], str):
                        return parts
                    return [float(x) if "." in x else int(x) for x in parts]
                if isinstance(v, str) and path == "missing":
                    return st.selectbox(k, ["ineligible", "zero"], index=0 if v == "ineligible" else 1, key=wk)
                return st.text_input(k, v, key=wk)
            for k, v in vals.items():
                if isinstance(v, dict):
                    new[sect][k] = {kk: widget(f"{sect}.{k}", kk, vv) for kk, vv in v.items()}
                else:
                    new[sect][k] = widget(sect, k, v)
        saved = st.form_submit_button("Save to rubric.toml")
    if saved:
        try:
            scoring.save_rubric(new)
            st.success("Saved. Click 'Rescore' (below or in the sidebar) to apply.")
        except Exception as e:  # noqa: BLE001
            st.error(f"Could not save: {e}")
    if st.button("Rescore now"):
        do_rescore()
