# Stage 2: Social Presence Officer candidate scoring

Hiring funnel for the Social Presence Officer role. Stage 1 (the LinkedIn Easy Apply form) produces a sheet of
candidates. Stage 2 collects each candidate's resume and social data, scores them, and ranks them on a dashboard
for HR and the team to review in Stage 3.

This is a new, standalone tool. It does not reuse the existing interview app in this repo.

## Goal and acceptance criteria

- [ ] **Scraper pilot passes.** On 5 test profiles (we know their real numbers), the self-hosted scrapers return
      follower counts, posts in the last 90 days, and likes/comments/views per post that are within 2% of what the
      platforms show. Check each of LinkedIn, Instagram, X and YouTube. If a platform fails, it switches to Apify
      (free credit) and the pilot is re-run for it.
- [ ] **Input in two ways:** upload the Stage 1 sheet (CSV or XLSX) on the dashboard, or hand the sheet to Claude
      in chat. Both run the same pipeline.
- [ ] **For every candidate the tool stores:** form fields, resume text, raw scraped data per platform (saved
      untouched, with date), calculated metrics, scores per criterion, total score and rank.
- [ ] **Resume evaluated by AI** on finance experience, AI skills, and hard numbers achieved (ROAS, revenue, growth).
      Each score comes with a one-line reason quoting the resume.
- [ ] **Social profiles scored** on activity, engagement rate, reach, content type and credibility (mentions or
      reposts by big accounts). Profiles the candidate marked as company accounts are scored separately from personal ones.
- [ ] **Dashboard shows:**
  - a ranked table, filterable by score, location, notice period and expected CTC;
  - a page per candidate with every number, its source and the AI's reasons;
  - "data missing" or "scrape failed" flags, never a silent zero;
  - export to CSV.
- [ ] **Re-running is safe:** re-uploading the same sheet updates candidates rather than duplicating them, and an
      already-scraped profile is not scraped again unless asked.
- [ ] **No real company accounts are used.** Only dummy accounts, whose logins live in a local secrets file that is
      never committed.

## Approach

A **Python project in its own folder (`d:\social-hiring\`)** that runs on a local machine. Python because the
free scrapers are Python libraries. Local because the scrapers use dummy-account logins, and cloud server IPs
(Railway) get blocked much faster than a home or office connection.

The pipeline runs in five steps per candidate:
1. **Import:** read the Stage 1 sheet and normalise links and handles.
2. **Resume:** extract text from the PDF or DOCX, then Claude scores it against the rubric.
3. **Collect:** fetch each platform with its collector:
   - LinkedIn: unofficial `linkedin-api` library, or browser automation (Playwright) with a logged-in dummy account;
   - Instagram: Instaloader, logged in as a dummy account;
   - X: twscrape, with dummy accounts;
   - YouTube: official YouTube Data API, free key;
   - Apify (free credit) as the fallback for any platform that fails the pilot.
4. **Metrics:** posts per week, average engagement rate (likes + comments, divided by followers), median views,
   and a content-type mix that Claude labels from captions.
5. **Score and rank:** apply the rubric weights. Missing platforms are handled by scoring only the platforms present,
   with at least 2 required.

Data is stored in one SQLite file plus raw JSON snapshots.

The dashboard is a **Streamlit** app. It handles upload, the ranked table, candidate pages and export. A
command-line entry point (`python -m hiring run <sheet>`) is what Claude runs when you hand over the sheet in chat.

**Rubric (agreed 18 Dec 2026).** All values live in `rubric.toml`. HR can see and edit them on the dashboard's
"Scoring criteria" page, then click Rescore (no new scraping needed).

| Part | Weight | Breakdown |
|---|---|---|
| Resume | 45 | finance 15, AI 10, proven numbers 20 (includes results from company accounts the candidate manages) |
| Social presence | 45 | LinkedIn 25 (required), Instagram 20 |
| Add-ons | bonus | X up to +5, YouTube up to +5; total capped at 100 |
| Practical fit | 10 | notice period only: immediate 10, ≤15 days 8, ≤30 days 6, ≤60 days 3, longer 0 |

LinkedIn (25): activity 6, engagement rate 8, reach 4, content quality and finance relevance 4, credibility 3.
Instagram (20): activity 5, engagement rate 6, reach 4, content quality and finance relevance 5.

Bands (weak / ok / good / excellent, giving 25 / 50 / 75 / 100% of the sub-weight; no activity at all = 0):

| Measure | Weak | OK | Good | Excellent |
|---|---|---|---|---|
| Posts per week | under 0.5 | 0.5–1 | 1–3 | 3+ |
| Engagement rate | under 1% | 1–3% | 3–6% | 6%+ |
| LinkedIn followers | under 500 | 500–2k | 2k–10k | 10k+ |
| Instagram followers | under 1k | 1k–5k | 5k–25k | 25k+ |

Rules:
- **No LinkedIn:** flagged "not eligible" and placed at the bottom, but still visible.
- **No Instagram:** scores 0 out of 20 and is flagged, but the candidate is not rejected.
- **Company accounts:** don't count toward the social score; their results go into "proven numbers".
- **Location and work mode:** office (Gurgaon) or remote are both fine, so they're shown but not scored.
- **Expected CTC:** shown but not scored, since there's no budget range.
- **"Strong social skills, lacks finance" flag:** raised when the social score is at least 70% of its maximum and
  resume finance experience is 2/5 or lower, or when the AI rates the content's finance relevance as low. The flag
  appears in the ranked table and on the candidate page.

## Rejected alternatives

- **Build it inside the existing grade-screening web app.** The app is hosted on Railway, where scraper traffic from
  a cloud IP gets dummy accounts blocked quickly. It's also TypeScript, while the free scrapers are Python. It can
  be connected later for Stage 3 if wanted.
- **Apify for everything from day one.** Simpler and more reliable, but the free $5 credit covers only about 30–80
  candidates. You chose to prove the free route first, so Apify stays as the fallback.
- **Google Sheet as the dashboard.** Free and familiar, but it can't show raw data, AI reasons and failure flags per
  candidate cleanly. Export to CSV covers the sheet use case.

## Tasks

Each task is one commit and testable on its own.

1. **Project setup.** Folder, Python virtual environment, dependencies, `secrets.example.toml`, and a `.gitignore`
   that excludes secrets, sessions, data and resumes. Test: `pytest` runs (empty).
2. **Dummy accounts (you, by hand).** Create 1 LinkedIn account, 1–2 Instagram accounts and 2–3 X accounts on fresh
   emails. Use them like normal people would for a few days (profile photo, follow some accounts) before scraping,
   to lower the chance of bans. Create a free YouTube Data API key in Google Cloud. Put the logins in `secrets.toml`.
3. **Collectors: pilot.** One collector per platform that returns the same normalised data shape (profile plus the
   last 90 days of posts), with slow, randomised request pacing. Run against the 5 test profiles and produce a pilot
   report comparing scraped numbers with hand-checked numbers. **Decision gate:** you review the report; each
   platform is kept or moved to Apify.
4. **Apify fallback collector** for any platform that failed the gate. It uses the same data shape, so nothing
   downstream changes.
5. **Sheet import.** Map the Stage 1 columns, normalise profile URLs and handles, and read the "company profile"
   indications. Test: the fixture sheet imports with the correct handles and flags.
6. **Resume evaluation.** PDF/DOCX text extraction, then the Claude rubric prompt returns structured scores and
   reasons. Test: 3 fixture resumes (strong, weak, no numbers) score in the expected order.
7. **Metrics and scoring.** Engagement rate, posting frequency, content mix, the weights, and the missing-platform
   rule. Test: unit tests on fixture data with hand-calculated expected scores.
8. **Pipeline runner and storage.** SQLite, raw snapshots, re-run safety and the CLI entry point. Test: running the
   same sheet twice gives no duplicates and no re-scrapes.
9. **Dashboard.** Upload, ranked table with filters, candidate page, failure flags and CSV export. Test: manual
   walk-through with the fixture sheet, with screenshots.
10. **First real run** on the actual Stage 1 sheet. Spot-check the top 10 and bottom 5 by hand before HR sees it.

## Test plan

This repo's commands (`npm test`, etc.) don't apply. The new project will define:
- `pytest`: unit tests for sheet import, metric maths, scoring weights, missing-platform handling and resume-score
  parsing, all using saved fixtures. No live scraping in tests.
- `python -m hiring pilot <profiles.csv>`: live accuracy check of the collectors (Task 3), run by hand.
- `streamlit run dashboard.py`: manual dashboard check.

## Risks

- **Dummy account bans.** This is the biggest risk. LinkedIn is the strictest: new accounts often get a phone or
  ID check, or are restricted after a few dozen profile views. Mitigations:
  - age the accounts first;
  - scrape slowly (spread over hours);
  - keep 2+ accounts per platform;
  - fall back to Apify.
- **Unofficial libraries break** when platforms change. LinkedIn's unofficial library and Instaloader break often.
  UNVERIFIED: whether each currently works, and whether each supports Python 3.14 (this machine's version). We may
  need a Python 3.12 environment. The pilot (Task 3) answers both.
- **Views are often hidden.** Instagram shows view counts mainly on reels; LinkedIn hides impressions from
  outsiders. Scoring will rely on likes, comments and followers where views are missing. Candidate screenshots in
  the form would fill this gap.
- **Terms and law.** Scraping breaks LinkedIn's and Instagram's terms. India's DPDP Act needs candidate consent:
  the Stage 1 form must add a consent checkbox (Harshita's form) before real candidates are scraped.
- **"Mentions by big accounts"** is hard to detect reliably for free. First version: Claude flags reposts and
  mentions it can see in the scraped posts. Marked as best-effort on the dashboard.
- **The bands are starting estimates.** Adjust them on the Scoring criteria page after the first real run. Changing
  them only means re-scoring, not re-scraping.
- **No `docs/ARCHITECTURE.md`** applies, as this is a new project with no existing conventions.
