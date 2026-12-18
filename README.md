# Social Presence Officer: Stage 2 candidate scoring

Scores candidates from a Stage 1 sheet: AI resume scoring + LinkedIn / Instagram metrics (X and YouTube as bonus
add-ons) + notice period, ranked on a Streamlit dashboard. Standalone project; plan:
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
copy secrets.example.toml secrets.toml     # then fill it in (see below)
.venv\Scripts\python -m pytest             # no network needed
```

## secrets.toml (never committed)

| Section | What | Where to get it |
|---|---|---|
| `[anthropic] api_key` | resume + content AI (or env `ANTHROPIC_API_KEY`) | console.anthropic.com |
| `[youtube] api_key` | YouTube Data API v3 key | Google Cloud > APIs > YouTube Data API v3 > Credentials |
| `[apify] token` | fallback scraper (or env `APIFY_TOKEN`) | Apify console > Settings > Integrations |
| `[linkedin] username/password` | DUMMY account only | you create it (plan Task 2) |
| `[instagram] username/password` | DUMMY account only; session saved in `sessions/` | you create it |
| `[[x_accounts]]` | DUMMY accounts, repeat the block per account | you create them |

Use dummy accounts only. `secrets.toml`, `sessions/`, `data/`, `resumes/` and `*.db` are git-ignored.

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
python -m hiring run stage1.csv --no-ai     # no Anthropic calls
python -m hiring rescore                    # re-apply rubric.toml, no scraping, no AI
streamlit run dashboard.py
python -m hiring.demo                       # fake-data demo DB (data/demo.db); set HIRING_DB=data/demo.db to view it
```

Re-running is safe: candidates are upserted by email (fallback phone). A profile that was already fetched
successfully is not scraped again unless `--refresh`; failed fetches are retried. Resume and content AI calls are
skipped when their input is unchanged. Raw payloads are kept per fetch in `data/snapshots/`.

Sheet columns are matched fuzzily (`hiring/sheet.py` `DEFAULT_COLUMNS`); the dashboard shows the mapping used. Notice
period, CTC (to LPA) and profile URLs are normalised. A profile is a company account if the URL is `linkedin.com/company/...`
or the "company account" column says so (Yes = all shared profiles, or name the platforms).

## Rubric

All weights, bands, bonus rules, required-platform rules and flag rules are in `rubric.toml`. The dashboard's
**Scoring criteria** page explains them in plain English and lets you edit them (saves to `rubric.toml`; then press
Rescore). Notes: bands/thresholds for views, X and YouTube, and the reach-via-views rule are my DRAFT numbers, not
decided ones. Comments in `rubric.toml` are lost when the dashboard saves it.

Interpretation choices to confirm:
- "Strong social skills, lacks finance" is raised if (social >= 70% AND resume finance <= 2) **OR** AI finance
  relevance <= 2, exactly as written. So a weak-social candidate with off-topic content gets it too. Set
  `relevance_alone_triggers = false` to require strong social for both.
- Not-eligible candidates (LinkedIn missing) keep their resume + practical points in the total but social is 0, and they
  sort below every eligible candidate.
- Content quality / finance relevance / credibility need the AI content judgement (`[content_labels] enabled`). If it
  did not run those rows score 0 with a "AI content judgement missing" flag.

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
- **Anthropic calls** use model id `claude-sonnet-5-5`; only mocked in tests.
- Resume URLs: only direct PDF/DOCX links download. Google Drive "view" links need a local file.
- Dashboard screenshots (plan Task 9) were not taken. Headless `AppTest` and a live server start were used instead.
- DPDP consent for real candidates must be handled in the Stage 1 form before any real run (plan Risks).
