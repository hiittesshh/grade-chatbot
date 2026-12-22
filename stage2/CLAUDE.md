# Social Presence Officer: candidate scoring

Python project. The AI judgement (resume scoring, content labelling) is done by Claude Code through files in
`assess/`, not through an API key (`[ai] mode = "files"` in `config.toml`).

## Commands (run from this folder)

```
.venv\Scripts\python -m hiring run stage1.xlsx     # import, scrape, write assess/pending tasks, score
.venv\Scripts\python -m hiring run stage1.csv --no-ai
.venv\Scripts\python -m hiring pending             # list candidates awaiting AI assessment + file paths
.venv\Scripts\python -m hiring ingest              # validate assess/done answers, store, re-score
.venv\Scripts\python -m hiring rescore             # re-apply rubric.toml, no scraping, no AI
.venv\Scripts\python -m pytest -q                  # tests, no network
.venv\Scripts\python -m hiring web                 # web app on http://127.0.0.1:8600 (dashboard.py is deprecated)
```

## Doing the AI assessment

1. Run `.venv\Scripts\python -m hiring pending`.
2. For each pending file, read it fully. Each file is one candidate with a list of `tasks`
   (`resume` (only when a resume exists), `content:<platform>` or `verdict`). Each task has `instructions` (the rubric, follow it strictly), `inputs`,
   `answer_schema` and `input_hash`.
3. Write `assess/done/<same file name>` as:
   `{"tasks":[{"task":"resume","input_hash":"<copied unchanged>","answer":{...}}, ...]}`
   with one entry per task and each `answer` matching that task's `answer_schema` exactly (JSON, no prose).
4. Rules:
   - Judge only what the inputs say. Quotes in reasons must be verbatim from the resume (or the supplied evidence).
     If there is nothing to quote, write "no evidence in resume".
   - Never invent numbers, followers, results or credibility signals.
   - Judge each candidate independently; do not compare candidates or calibrate against each other.
   - Scores are integers 1-5. `labels` must have exactly one entry per numbered post.
   - Do not edit `assess/pending` files, and copy `input_hash` as is (a changed hash is rejected as stale).
   - `content:<platform>` answers also need `"account": "personal" | "managed"` and `"account_note"`. Decide it from
     `inputs.social_description` (what the candidate wrote about the profile), `inputs.account_bio`, `candidate_name`
     and the captions: "managed" when they run the account for someone else (a brand, client, company or creator),
     "personal" when it is their own. For managed, `account_note` is a short phrase saying for whom, e.g.
     "Runs this page for Little Heights Media" (only what the inputs support); for personal use "Own account". If
     unclear choose personal. This is a label for the hiring team: managed accounts count fully toward the score.
   - `verdict` tasks appear only after a candidate's other tasks are ingested. Write them from
     `inputs.score_summary` alone: `verdict` is one short plain-English line (at most 15 words), `strengths` and
     `concerns` are lists of at most 3 short phrases. No jargon (band, provisional, scrape), no invented facts; if
     `eligible` is false the verdict says so. What could not be read is unknown, not weak.
     If `inputs.score_summary.resume_status` is present the resume has not been shared yet: say the resume is still to
     come and never call the candidate weak because of it.
5. Run `.venv\Scripts\python -m hiring ingest`. Report accepted, rejected (with reasons) and still pending.
   If it says verdict tasks are now pending, answer those too and ingest again.
   Rejected answers stay in `assess/done/` with a `.error.txt` beside them: fix the answer and ingest again
   until nothing is rejected.

Candidate data in `assess/`, `data/`, `resumes/` and `secrets.toml` is private and git-ignored. Never commit it.
