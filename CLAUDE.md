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
.venv\Scripts\streamlit run dashboard.py
```

## Doing the AI assessment

1. Run `.venv\Scripts\python -m hiring pending`.
2. For each pending file, read it fully. Each file is one candidate with a list of `tasks`
   (`resume` or `content:<platform>`). Each task has `instructions` (the rubric, follow it strictly), `inputs`,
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
5. Run `.venv\Scripts\python -m hiring ingest`. Report accepted, rejected (with reasons) and still pending.
   Rejected answers stay in `assess/done/` with a `.error.txt` beside them: fix the answer and ingest again
   until nothing is rejected.

Candidate data in `assess/`, `data/`, `resumes/` and `secrets.toml` is private and git-ignored. Never commit it.
