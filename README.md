# Social Presence Officer: Stage 2 candidate scoring

Scores candidates from a Stage 1 sheet: AI resume scoring + LinkedIn / Instagram metrics (X and YouTube as bonus
add-ons) + notice period, ranked on a web app where HR and seniors shortlist candidates. Standalone project; plan:
`d:\grade-screening\docs\plans\stage2-social-presence-scoring.md`.

## Setup

Tested on **Python 3.14.2** (the only interpreter on this machine; `py -3.12/-3.13` are not installed).
Every library below installed and imports cleanly on 3.14:
instaloader 4.16.1, twscrape 0.21.1, linkedin-api 2.4.0, playwright 1.66.0, streamlit 1.68.0, anthropic 2.22.0,
pandas 3.1.2, pypdf 7.4.1, python-docx 1.2.0, pytest 9.2.0. If any of them breaks on a newer release, create the venv with
`py -3.12 -m venv .venv` instead.

```
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
copy secrets.example.toml secrets.toml     # then fill it in (see below); no Anthropic key needed
.venv\Scripts\python -m pytest             # no network needed
```

## secrets.toml (never committed)

| Section | What | Where to get it |
|---|---|---|
| `[anthropic] api_key` | OPTIONAL: only for `[ai] mode = "api"` (or env `ANTHROPIC_API_KEY`) | console.anthropic.com |
| `[youtube] api_key` | YouTube Data API v3 key | Google Cloud > APIs > YouTube Data API v3 > Credentials |
| `[email] app_password` | Google App Password used to send the congratulations emails | see "Congratulations emails" below |
| `[apify] token` | fallback scraper (or env `APIFY_TOKEN`) | Apify console > Settings > Integrations |
| `[linkedin] username/password` | DUMMY account only | you create it (plan Task 2) |
| `[instagram] username/password` | DUMMY account only; session saved in `sessions/` | you create it |
| `[[x_accounts]]` | DUMMY accounts, repeat the block per account | you create them |

Use dummy accounts only. `secrets.toml`, `sessions/`, `data/`, `resumes/` and `*.db` are git-ignored.

## The web app

```
.venv\Scripts\python -m hiring web                      # http://127.0.0.1:8600
.venv\Scripts\python -m hiring web --port 8601 --db data/demo.db
set HIRING_DB=data/demo.db && .venv\Scripts\python -m hiring web     # same, via the environment
.venv\Scripts\uvicorn "hiring.web:create_app" --factory --port 8600   # or run uvicorn directly
```

FastAPI + Jinja2 pages with a little vanilla JavaScript; no Node build step. Code: `hiring/web/` (app, templates,
static), view models in `hiring/board.py`, verdicts in `hiring/verdict.py`.

- **Candidates** (home): one card per candidate, best score first, with a one-line verdict, Resume / LinkedIn /
  Instagram bars and at most two plain-English warnings. Tabs: All / To review / Shortlisted / Maybe / Rejected.
  Shortlist, Maybe and Reject save instantly (press the active one again to undo, or use Undo in the message).
  Not-eligible candidates are greyed at the bottom. Clicking a card opens a side panel: key facts, "Why this score"
  (verdict, strengths, concerns), the points breakdown, a note field, and a collapsed **Details** section with the
  profile numbers, Claude's resume reasons with quotes and every scoring criterion.
- **Table** (between Candidates and Add candidates): one row per candidate with every score and number side by
  side (rank, decision, total, points per part, LinkedIn and Instagram followers, posts a week, engagement,
  Instagram account and median reel views, location, notice, setup, CTC, short flags). Click a column header to
  sort (again to reverse; blanks always last), click a name to open the same side panel as the board, and use
  **Download as CSV** (`/table.csv`) for the same columns. A dash means "not available", never zero.
- **Export shortlist** (top right of the board) downloads `shortlisted.csv` with decisions, notes and verdicts: the
  input to Stage 3. `/export.csv?status=all` exports everyone; `?status=shortlisted,maybe` combines tabs.
- **Add candidates**: upload the CSV/XLSX, check the names, press Run. The run happens in the background with
  progress; at the end you get e.g. "5 candidates added. 3 are waiting for Claude's assessment."
- **How we score**: the rubric in one card, with **Edit scoring** below it (saves `rubric.toml`, then rescores).
- **Settings**: per platform, read LinkedIn, Instagram and X with the free reader or with Apify; YouTube always
  uses the official API. The Apify token is stored in `secrets.toml`.

### Congratulations emails

Shortlisted candidates can be sent a congratulations email from **harshita@grade.capital** (display name "Harshita
Raikwar"), through Google Workspace SMTP (`smtp.gmail.com`, port 587, STARTTLS). No CC or BCC.

**One-time setup: create the Google App Password**
1. Sign in to the Google account harshita@grade.capital and turn on **2-Step Verification**
   (myaccount.google.com, Security).
2. Open **myaccount.google.com/apppasswords**, name it e.g. "Hiring app" and create it. Google shows 16 letters.
3. If the page is missing or says the setting is not available, a Workspace admin has to allow it (Admin console,
   Security, Authentication, 2-Step Verification must be on for the user; and App Passwords must not be blocked).
4. In the web app open **Settings, Email**, paste the App Password and press **Save email settings**. It is stored only
   in `secrets.toml` under `[email] app_password` and is never shown again (the page only says "Password saved: yes").
5. Type your own address under "Send test email to" and press **Send test email to myself** to check it works.

**Signature**: every email ends with the Grade Capital signature (logo, red rule, company, tagline, LinkedIn and
Website links, name, title, phone). The lines are edited under Settings, Email, Signature; an empty line is left out.
The logo is `assets/signature_logo.png` and travels inside the email, so it shows without loading images from the web.

**Using it**
- The message (subject and body, with `{first_name}`, `{name}`, `{role}`) is edited on the Settings page and saved in
  `email_template.toml`, which is committed with the defaults. The first name is the first word of the candidate's
  name, title-cased. Edit the "next steps" sentence before the first real send.
- On the Candidates board, open the **Shortlisted** tab and press **Email shortlisted (N)**, where N is the number of
  shortlisted candidates not yet emailed. A dialog shows the exact email (to, subject, body) for one candidate and the
  full recipient list; nothing is sent until you press **Send**.
- In a shortlisted candidate's side panel, **Send congratulations email** emails just that person. If they were already
  emailed it says **Send again**, which asks for its own confirmation.
- Emails go out one by one, about a second apart. One failure does not stop the rest; the result shows how many were
  sent and how many failed, with the reasons. Candidates without an email address are skipped and listed.
- Every attempt is logged in the `emails` table (`candidate_key`, `to_addr`, `subject`, `status` sent/failed,
  `error`, `sent_at`). Nobody is emailed twice by accident: bulk send skips anyone already sent, and failed ones are
  retried next time. Cards, the side panel and the Table view (Email column) show "Congratulations email sent · 18 Dec,
  4:30 PM" or "Email failed: reason".
- Without a saved App Password the buttons say "Add the email password in Settings first".

Decisions live in the `decisions` table (`candidate_key`, `status` = shortlisted / maybe / rejected or empty for
"to review", `note`, `decided_at`). Candidates are never deleted by the app.

**Verdicts.** Every candidate has a verdict, strengths and concerns generated from the scores (`hiring/verdict.py`:
strengths are parts at 75% or more of their points, concerns are flags and parts under 40%). In files mode, once a
candidate's resume and content tasks are answered, their pending file gets a `verdict` task for Claude; `ingest`
validates it and the app shows Claude's version instead ("Written by Claude from the scores"). A Claude verdict is
tied to the score summary it was written from: if the score changes (new rubric, new data) the generated one is shown
again and a fresh verdict task is written on the next `run` or `ingest`.

Screenshots (fake data): `docs/screenshots/web-*.png`. Regenerate them with
`.venv\Scripts\python scripts\web_screenshots.py` (builds a throwaway sample database, never touches
`data/hiring.db`). A realistic sample database for trying the app: `.venv\Scripts\python -m tests.sample_data
data/sample.db`, then `python -m hiring web --db data/sample.db`.

### Old Streamlit dashboard (deprecated)

`streamlit run dashboard.py` still works but is deprecated and will not get new features (no decisions, no
verdicts). Use the web app.

## Run the scraper pilot (Task 3 gate)

1. Fill `secrets.toml`.
2. Make a CSV of your 5 test profiles with numbers you checked by hand (see `tests/fixtures/collectors/pilot_ok.csv`):
   `platform,handle,expected_followers,expected_posts_90d,expected_avg_likes,expected_avg_comments,expected_avg_views`
   (leave a cell blank to skip that check; `platform` is linkedin / instagram / x / youtube).
3. `.venv\Scripts\python -m hiring pilot profiles.csv`
4. The report shows scraped vs expected, % difference and PASS/FAIL at 2% per metric, then a verdict per platform.
5. A platform that fails: set it to Apify in `config.toml` (`[collectors] instagram = "apify"`) and re-run the pilot, or
   test without editing: `python -m hiring pilot profiles.csv --collector instagram=apify`.

Requests are paced with random pauses (`[pacing]` in `config.toml`, default 4-12 s). A failure is reported as
`ok=false` with the error. It is never turned into a zero.

## Run the pipeline

```
python -m hiring run stage1.xlsx            # import, scrape, AI, score, rank
python -m hiring run stage1.csv --refresh   # re-scrape profiles already fetched
python -m hiring run stage1.csv --no-ai     # skip all AI work (no task files, no API calls)
python -m hiring pending                    # who is awaiting AI assessment, and the task file paths
python -m hiring ingest                     # validate + store answers from assess/done, then re-score
python -m hiring rescore                    # re-apply rubric.toml, no scraping, no AI
python -m hiring web                        # the web app, http://127.0.0.1:8600
python -m hiring.demo                       # fake-data demo DB (data/demo.db); then: python -m hiring web --db data/demo.db
```

**Resumes** are not in the Stage 1 sheet yet. A candidate with no resume shows the plain status "Resume not
shared yet" (cards, panel, table); no resume task is created, resume points stay 0, and the verdict says the
resume is still to come instead of calling the candidate weak. To add resumes later, either way, then run
`python -m hiring run <sheet>` again (or use Add candidates):
- put a path or URL in a sheet column called Resume (or CV), or
- drop files named by the candidate's email into the `resumes/` folder (`resumes/asha@example.com.pdf` or `.docx`,
  any letter case). At run time a candidate with no resume in the sheet is matched to that file automatically.
  The folder can be changed with `resumes_dir` under `[general]` in `config.toml`.

**Profile description and managed accounts.** The "Add Description of your social profile" column (also matched as
"profile description" or "description") is stored as the candidate's `social_description` and shown on the panel.
The single social link is often an account the candidate runs for someone else (a brand, client or creator).
Claude decides, in the content assessment task and from the description, bio and captions, whether each
Instagram/LinkedIn account is `personal` or `managed` (with a short `account_note`). Managed accounts count
fully toward the social score, exactly like personal ones; the card and panel show "Account they manage: ...".
Answers without `account` are rejected at ingest; older stored judgements without it still load.

**Links that are not a social profile.** If the social link column holds a URL that is not LinkedIn, Instagram, X
or YouTube (Canva, Google Drive, a website), it is stored as `other_link`, shown in the panel so HR can open it,
and flagged "Shared a Canva / Google Drive / website link, not a social profile". Instagram still scores 0.

Databases made before these fields were added are upgraded automatically (`social_description` and `other_link`
columns). Re-run the sheet once so descriptions are imported and the content tasks are rewritten with them.

Re-running is safe: candidates are upserted by email (fallback phone). A profile that was already fetched
successfully is not scraped again unless `--refresh`; failed fetches are retried. Resume and content AI calls are
skipped when their input is unchanged. Raw payloads are kept per fetch in `data/snapshots/`.

Sheet columns are matched fuzzily (`hiring/sheet.py` `DEFAULT_COLUMNS`); the dashboard shows the mapping used. Notice
period, CTC (to LPA) and profile URLs are normalised. A profile is a company account if the URL is `linkedin.com/company/...`
or the "company account" column says so (Yes = all shared profiles, or name the platforms).

## AI assessment without an API key (default)

`config.toml` has `[ai] mode = "files"`. The AI judgement (resume scoring, content labelling) is done by Claude Code
reading files, so no Anthropic key is needed.

1. `python -m hiring run <sheet>` does everything except the AI. For each candidate that needs a judgement it writes
   `assess/pending/<candidate>.json` with the rubric (`instructions`), the inputs (resume text, company-account evidence,
   numbered captions), the `answer_schema` and an `input_hash`. A file whose inputs did not change is not rewritten.
   Until answered, those scores show **awaiting AI assessment** (a distinct flag: not zero, not "failed"; the total is
   provisional) and the dashboard shows a banner with the count.
   Once a candidate's resume and content tasks are answered, `ingest` writes one more task, `verdict`: a one-line
   verdict with up to 3 strengths and 3 concerns, written from the candidate's score summary.
2. `python -m hiring pending` lists them. In Claude Code, open this folder and ask it to do the assessment (it follows
   `CLAUDE.md`). It writes `assess/done/<candidate>.json` as `{"tasks":[{"task","input_hash","answer"}]}`.
3. `python -m hiring ingest` validates each answer with the same checks as API replies (scores 1-5, reasons, label
   values, rating ranges), stores valid ones with model `claude-code`, moves processed files to `assess/archive/`,
   re-scores everyone and prints accepted / rejected / still pending. Rejected answers (invalid, or stale because the
   inputs changed, so the `input_hash` no longer matches) stay in `assess/done/` with a `.error.txt` beside them.

To use the Anthropic API instead set `[ai] mode = "api"` and add the key in `secrets.toml`; `run` then calls the model
directly as before. `assess/` is git-ignored (candidate data).

## Rubric

All weights, bands, bonus rules, required-platform rules and flag rules are in `rubric.toml`. The web app's
**How we score** page explains them in plain English and lets you edit them (saves to `rubric.toml` and rescores). Notes: bands/thresholds for views, X and YouTube, and the reach-via-views rule are my DRAFT numbers, not
decided ones. Comments in `rubric.toml` are lost when the app saves it.

Interpretation choices to confirm:
- "Strong social skills, lacks finance" is raised if (social >= 70% AND resume finance <= 2) **OR** AI finance
  relevance <= 2, exactly as written. So a weak-social candidate with off-topic content gets it too. Set
  `relevance_alone_triggers = false` to require strong social for both.
- Not-eligible candidates (LinkedIn missing) keep their resume + practical points in the total but social is 0, and they
  sort below every eligible candidate.
- Content quality / finance relevance / credibility need the AI content judgement (`[content_labels] enabled`). While it
  is awaiting assessment those rows show "awaiting AI assessment"; if it failed or did not run they score 0 with an
  "AI content judgement missing" flag.

## UNVERIFIED (nothing here has touched a live platform)

- **LinkedIn collector** (`linkedin-api`): response field names and `get_profile_network_info` / `get_profile_posts`
  structure are written from memory of the library; the normaliser is tolerant but unproven. Post dates are decoded from the
  activity URN. `linkedin_playwright` is a stub that returns a clear failure.
- **Instagram (Instaloader)**, **X (twscrape)**: written to the documented APIs, tested on saved fixtures only. Login
  flows, session reuse and rate-limit behaviour are untested. X views/reply counts and pinned-tweet handling untested.
- **YouTube Data API**: standard documented endpoints; only the normaliser is tested (quota use and Shorts detection
  by duration <= 180 s are assumptions).
- **Apify**: actor ids in `config.toml` and their input/output field names are guesses. Check each actor's page
  and adjust `[apify.actors]` / `[apify.inputs.<platform>]`.
- **Anthropic calls** (mode `api` only) use model id `claude-sonnet-5-5`; only mocked in tests. The files workflow is tested
  end to end with hand-written answers, not with a live Claude Code session.
- Resume URLs: only direct PDF/DOCX links download. Google Drive "view" links need a local file.
- Screenshots: web app `docs/screenshots/web-*.png`; the older Streamlit pages are the other files there.
  Web look and feel: `hiring/web/static/app.css`. Fonts (Instrument Sans, Newsreader) load from Google Fonts;
  offline the app falls back to system fonts.
- DPDP consent for real candidates must be handled in the Stage 1 form before any real run (plan Risks).
