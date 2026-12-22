# Merge the Stage 2 dashboard into this app

Today the Stage 2 scoring dashboard (`d:\social-hiring`, Python FastAPI + Jinja on :8600, no login) and this
Next.js app (Pipeline, Candidates, Stage 4 chats) are two separate apps. Goal: one app, one URL, one login, one
deploy on Railway, with each candidate's Stage 2 and Stage 4 results visible together.

## Goal and acceptance criteria

- [ ] One URL serves everything. The Stage 2 pages work under `/s2/...` (board, shortlisted, table, add candidates,
      how we score, settings, CSV exports, resume view, email preview/send, background jobs).
- [ ] One login. Every `/s2/...` page and API needs the existing HR session (`grade_hr_session`, signature checked);
      signed out → redirect to `/admin/login` (pages) or 401 (APIs). The Python server is not reachable directly
      from the internet.
- [ ] One top menu everywhere: Pipeline · Candidates · Stage 2 · Shortlisted · Stage 4 chats · Settings, same look on
      the Python pages and the Next pages, active item highlighted.
- [ ] One candidate page (`/admin/people/[email]`, matched by lower-cased email) shows: Stage 1 details if any,
      the Stage 2 score with its breakdown and decision, the Stage 4 chat summary and scorecard, with links to the full
      pages.
- [ ] One deploy: a single Railway service builds both and starts both; all data (Stage 1, Stage 2, Stage 4, resumes,
      uploads, scraper sessions) lives on the one Railway volume and survives a redeploy.
- [ ] Stage 2 secrets (Anthropic, Apify, YouTube, Gmail app password, scraper logins) come from Railway variables
      or a file on the volume, never from the repo.
- [ ] Local development still works with one command each, and the existing tests in both apps still pass.
- [ ] Scraping has a clear path when the server's IP is blocked: run it on the PC and push results up, or Apify.

## Approach

Keep the Python app as it is and run it **behind** Next.js, in the same container. The Stage 2 code moves into this
repo as `stage2/` (via `git subtree`, so its history is kept), and Railway builds one image with Node and Python.
Next.js gets a catch-all route handler `src/app/s2/[...path]/route.ts` that checks the HR session with
`verifySessionToken` from `src/lib/auth.ts`, then forwards the request (method, query, headers, streamed body,
including file uploads) to `http://127.0.0.1:8600` and streams the reply back, rewriting `Location` headers.
Python listens only on 127.0.0.1, so the only way in is through the login. Because every Stage 2 URL is hard-coded
as absolute (`/static/...`, `fetch("/api/...")`, `action="/scoring"`, redirects), the Python app gets a path-prefix
setting (`HIRING_BASE_PATH=/s2`): a `P` template global used in every link, a `window.S2_BASE` used by `app.js`, and
prefixed redirects. Its `base.html` header switches to the shared menu when the prefix is set (standalone :8600 keeps
today's menu). A small Python JSON endpoint, `GET /api/summary?email=`, gives Next the Stage 2 data for the combined
candidate page, so Next never reads Python's database directly. A `Dockerfile` plus `scripts/start.sh` start uvicorn
and `next start`, and stop the container if either dies. Files touched: `src/app/s2/[...path]/route.ts`, `src/proxy.ts`,
`src/components/admin/nav.tsx`, `src/app/admin/(app)/people/[email]/page.tsx`, `src/lib/stage2-client.ts`,
`src/lib/stage4/*` (DATA_DIR fix), `railway.json`, `Dockerfile`, `scripts/start.sh`, and in `stage2/`:
`hiring/web/app.py`, `hiring/web/templates/*.html`, `hiring/web/static/app.js`, `hiring/config.py`,
`hiring/settings.py`, plus a new `hiring/sync.py`.

## Rejected alternatives

- **Rewrite Stage 2 in TypeScript inside Next.js.** One codebase, but the scrapers (Instaloader, twscrape,
  linkedin-api) are Python-only, and the scoring, ranking, email and rubric code would all need rebuilding and
  re-testing. Weeks of work and real risk to working features, just to change languages.
- **Two Railway services, linked by the menu (or an iframe).** Least code, but still two deploys and two URLs, Stage 2
  stays without a login on the public internet, the iframe fights `X-Frame-Options: DENY` and feels clunky, and
  there's no shared volume, so no combined candidate page.

## Tasks

Each task is one commit and can be tested on its own.

1. **Fix Stage 4 data location.** `src/lib/stage4/store.ts`, `score-store.ts`, `images.ts`, `studio.ts` use
   `process.env.DATA_DIR ?? "data"`; switch them to `DATA_DIR` from `src/lib/db.ts` (which also falls back to the
   Railway volume). Without this, Stage 4 chats are lost on redeploy. Test: `tests/stage4*.test.ts` still pass, plus
   one new test that the Stage 4 path follows `RAILWAY_VOLUME_MOUNT_PATH`.
2. **Bring Stage 2 into the repo.** `git subtree add --prefix=stage2` from `d:\social-hiring` (history kept). Extend
   `.gitignore` for `stage2/secrets.toml`, `stage2/data/`, `stage2/resumes/`, `stage2/sessions/`, `stage2/assess/`,
   `stage2/.venv/`. No code changes. Test: `stage2/.venv/Scripts/python -m pytest` passes from `stage2/`; `git status`
   shows no secret or data files.
3. **Path prefix in Stage 2.** `hiring/web/app.py` reads `HIRING_BASE_PATH` (default empty), exposes `P` to
   templates, prefixes every redirect and the logo URL; all templates use `{{ P }}` in links, forms and assets;
   `app.js` uses `window.S2_BASE`. Test: new pytest renders every page with `HIRING_BASE_PATH=/s2` and checks no
   `href`/`src`/`action`/`fetch` path starts with `/` without the prefix; existing web tests pass with the prefix
   empty.
4. **Data and secrets paths from the environment.** `hiring/config.py` / `hiring/settings.py`: let `HIRING_DATA_DIR`
   also move `resumes/`, `sessions/`, `assess/`, `uploads/`, and `secrets.toml` / `email_template.toml` /
   `rubric.toml` / `config.toml` overrides onto the volume (`HIRING_HOME`); secrets can also come from environment
   variables (`ANTHROPIC_API_KEY`, `APIFY_TOKEN`, `YOUTUBE_API_KEY`, `GMAIL_APP_PASSWORD`), which win over the file.
   Test: pytest with a temp `HIRING_HOME` proves reads and writes (Settings save) land there and env vars win.
5. **Login-protected proxy in Next.** `src/app/s2/[...path]/route.ts` (GET, POST, HEAD): verify session, forward
   to `STAGE2_URL` (default `http://127.0.0.1:8600`), stream request and response bodies, pass `content-type` /
   `content-disposition`, rewrite `Location`, 502 page if Stage 2 is down. Add `/s2/:path*` to `src/proxy.ts`
   matcher. Check `node_modules/next/dist/docs/` for route-handler streaming in this Next version first. Test: new
   `tests/stage2-proxy.test.ts` with a fake upstream: no cookie → redirect/401, bad signature → 401, good cookie →
   method, query, body and upload bytes arrive intact, Location rewritten, CSV download headers kept.
6. **One menu.** `src/components/admin/nav.tsx` adds Stage 2 (`/s2/`), Shortlisted (`/s2/shortlisted`) and Settings
   (`/s2/settings`); Stage 2's `base.html` shows the same menu, "Signed in as" and Sign out when the prefix is set
   (the proxy passes the reviewer name in a header, `X-HR-Reviewer`, which Python only trusts from 127.0.0.1).
   Test: pytest checks the embedded header renders all six links; manual screenshot check of both sides.
7. **Combined candidate page.** Python `GET /api/summary?email=` (score, parts, verdict, decision, email status,
   flags). `src/lib/stage2-client.ts` calls it via the proxy target; `src/app/admin/(app)/people/[email]/page.tsx`
   shows Stage 1 + Stage 2 + Stage 4 (latest scorecard) for one email, with links. Link names on the Stage 4 list,
   the Candidates list and the Stage 2 board to this page. Test: pytest for `/api/summary` (known, unknown,
   mixed-case email); vitest for the page's data merge with Stage 2 down (shows "Stage 2 unavailable", no crash).
8. **One container.** `Dockerfile` (Node 22 + Python + Chromium libraries for the post studio), `scripts/start.sh`
   (uvicorn on 127.0.0.1:8600 with `HIRING_BASE_PATH=/s2`, then `next start` on `$PORT`, exit if either exits),
   `railway.json` switches from Railpack to the Dockerfile, keeps `/api/health`, which now also checks Stage 2. Test:
   `docker build` and `docker run` locally, then click through every page; health returns 200 only when both are up.
9. **Move the data up.** A one-time, admin-only import on the Settings page (or a `railway` CLI copy, see Risks)
   that uploads the local `hiring.db`, `resumes/`, `email_template.toml`, `rubric.toml` onto the volume. Secrets go
   in as Railway variables by hand. Test: after import, the live board matches local counts (47 applicants,
   2 shortlisted) and a resume opens.
10. **Scrape on the PC, push to the server.** `hiring/sync.py` + `python -m hiring sync --to <url>`: after a local
    scraping run, sends the new fetches, scores and verdicts to an admin-protected `/s2/api/import` (token from a
    Railway variable). On the server, Settings can still switch any platform to Apify. Test: pytest round-trip
    between two temp databases; manual push to the deployed app.

## Test plan

- `npm test` (vitest): existing suites, plus `tests/stage2-proxy.test.ts` (auth, streaming, uploads, redirects,
  downloads, upstream down), a people-page merge test, and the Stage 4 data-path test.
- `npm run typecheck` and `npm run lint` after every Next task.
- `stage2/.venv/Scripts/python -m pytest` (run from `stage2/`): existing suites with no prefix, plus the prefix
  scan, settings/secrets location, `/api/summary`, embedded menu, and sync round-trip tests.
- Manual, locally then on Railway: log in once, then use every Stage 2 page through `/s2` (decision buttons, notes,
  add candidates with a small sheet, background job progress, CSV exports, resume open, email preview and a test
  email to hitesh@grade.capital), the Stage 4 pages, and the combined candidate page; signed out, every `/s2` URL
  sends you to login.

## Risks

- **No `docs/ARCHITECTURE.md`** exists in either repo, so conventions above are taken from the code itself.
- **Scraping from Railway is likely blocked** (Instagram and LinkedIn block data-centre IPs and flag new logins).
  UNVERIFIED until tried; task 10 is the fallback. Apify credit is nearly used up (~$0.08).
- **Outbound email from Railway.** Gmail SMTP on port 587 may be blocked on some Railway plans. UNVERIFIED; test
  with the "send test email" button right after the first deploy. Fallback: an email API (e.g. Resend) later.
- **Python 3.14** is what Stage 2 uses locally; the container must match or the code must be checked on the image's
  version. UNVERIFIED which image versions exist and whether all requirements (twscrape, linkedin-api, playwright)
  install there.
- **Bigger image, two processes.** Node + Python + Chromium makes a large image and slower builds; if one process
  crashes the container restarts, which also restarts the other. A Stage 2 background job (thread) is lost on
  restart, as it is today.
- **Moving off Railpack** changes how this app is built on Railway; the first deploy needs watching. The existing
  `X-Frame-Options`, health check and volume warning must keep working.
- **Hard-coded URLs** in Stage 2: a missed one breaks only under `/s2`. The prefix-scan test (task 3) is meant to
  catch them; check `app.js` by hand too.
- **Trusting the reviewer header** in Python is safe only because Python listens on 127.0.0.1; if that ever changes,
  it must be removed.
- **Email matching.** Stage 2 keys some candidates by phone or name when email is empty, and doesn't lower-case;
  those won't join the combined page. Stage 4 email isn't unique (test chats share emails); the page shows all
  chats for that email, newest first.
- **Uncommitted work.** This repo has uncommitted edits (yours, plus Stage 4 and the restyle). They should be
  committed or set aside before task 2, so the subtree commit is clean. `d:\social-hiring` keeps working on its own
  until the merged app is live; after that, change Stage 2 only in `stage2/`.
- **Moving data up (task 9):** copying files onto a Railway volume via the CLI is UNVERIFIED; the in-app import is
  the fallback.
