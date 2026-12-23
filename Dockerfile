# One image for both apps: Next.js (public, $PORT) and the Stage 2 Python app (127.0.0.1:8600).
# Started by scripts/start.sh. No secrets or data are baked in; data lives on the mounted volume.

ARG PYTHON_VERSION=3.14
ARG NODE_VERSION=22

# ---- Next.js build
FROM node:${NODE_VERSION}-bookworm-slim AS web
WORKDIR /app
ENV PUPPETEER_SKIP_DOWNLOAD=1 NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
# npm ci fails on Linux: the lockfile was written on Windows and lacks the Linux lightningcss builds.
RUN npm install --no-audit --no-fund
COPY next.config.ts tsconfig.json eslint.config.mjs next-env.d.ts ./
COPY src ./src
RUN npm run build

# ---- Python dependencies (kept in a venv so build tools never reach the final image)
FROM python:${PYTHON_VERSION}-slim-bookworm AS py
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /opt/venv
COPY stage2/requirements.txt /tmp/requirements.txt
RUN /opt/venv/bin/pip install -r /tmp/requirements.txt

# ---- Runtime
FROM python:${PYTHON_VERSION}-slim-bookworm
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 \
    PATH="/opt/venv/bin:$PATH" PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    PUPPETEER_SKIP_DOWNLOAD=1 PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    S4_CHROME_NO_SANDBOX=1
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-color-emoji ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY --from=node:22-bookworm-slim /usr/local/bin/node /usr/local/bin/node
COPY --from=py /opt/venv /opt/venv
WORKDIR /app
COPY --from=web /app/node_modules ./node_modules
COPY --from=web /app/.next ./.next
COPY package.json next.config.ts ./
COPY src ./src
COPY stage2 ./stage2
COPY scripts/start.sh ./scripts/start.sh
EXPOSE 3000
CMD ["sh", "scripts/start.sh"]
