# Deploying (one container, both apps)

One Docker image runs Next.js (public, on `$PORT`) and the Stage 2 Python app (`127.0.0.1:8600`, reachable only
through Next at `/s2` after login). `scripts/start.sh` starts both, forwards SIGTERM, and exits non-zero if either
dies so Railway restarts the container. Railway builds it from `railway.json` (`DOCKERFILE`, health check
`/api/health`, 120 s timeout).

## Railway setup

1. Attach a **volume** to the service, mount path `/data`. `DATA_DIR` can stay unset: Railway sets
   `RAILWAY_VOLUME_MOUNT_PATH` and everything uses it. Layout on the volume: Stage 1 and Stage 4 databases and uploads
   in `/data`, Stage 2 (database, resumes, sessions, settings files) in `/data/stage2`.
2. Set these variables:

| Variable | Needed | Notes |
| --- | --- | --- |
| `ADMIN_PASSWORD` | yes | HR login password |
| `SESSION_SECRET` | yes | 32+ random characters; signs the login cookie |
| `S4_AI_PROVIDER` | yes | `anthropic` (the `claude-cli` default does not exist in the container) |
| `ANTHROPIC_API_KEY` | yes | used by Stage 4 chats and Stage 2 scoring |
| `APIFY_TOKEN` | optional | Stage 2 scraping through Apify |
| `YOUTUBE_API_KEY` | optional | Stage 2 |
| `GMAIL_APP_PASSWORD` | optional | Stage 2 email sending |

   Any other Stage 4 AI variables (model names, etc.) you use locally go here too. Never set `PORT` (Railway does).
   Defaults already set by `scripts/start.sh`: `HIRING_BASE_PATH=/s2`, `HIRING_HOME=<volume>/stage2`,
   `STAGE2_URL=http://127.0.0.1:8600`, `S4_CHROME_NO_SANDBOX=1`, `HEALTH_REQUIRE_STAGE2=1`.
3. Outbound Gmail SMTP and scraping from Railway IPs are unverified; test the "send test email" button after the first deploy.

## Health check

`/api/health` returns 200 only when the storage is persistent, the database opens, and (when
`HEALTH_REQUIRE_STAGE2=1`, the container default) Stage 2 answers within 2 s. In local dev the variable is unset, so
Stage 2 is not required.

## Run the image locally

```sh
docker build -t grade-hiring .
docker run --rm -p 3500:3000 -v grade-data:/data \
  -e ADMIN_PASSWORD=choose-one -e SESSION_SECRET=at-least-32-random-characters-here \
  -e S4_AI_PROVIDER=fake grade-hiring
```

Open http://localhost:3500/admin/login. `S4_AI_PROVIDER=fake` needs no API key. The Stage 2 test suite runs inside
the image: `docker run --rm -w /app/stage2 grade-hiring python -m pytest -q`.

## Notes

- Python 3.14 and Node 22; Chromium comes from Debian (`PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium`) for the post studio.
- The Dockerfile uses `npm install` rather than `npm ci`: the committed `package-lock.json` was written on Windows and
  is missing the Linux `lightningcss` builds, so `npm ci` refuses it on Linux.
- Nothing secret or any data is baked into the image (`.dockerignore`).

## Still to come

Task 9: a one-time import of the local Stage 2 data (`hiring.db`, `resumes/`, `email_template.toml`, `rubric.toml`)
onto the volume. Until then a fresh deploy starts with an empty Stage 2 board.
