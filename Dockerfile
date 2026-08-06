# ─── Stage 1: Frontend build ──────────────────────────────────────
FROM node:20-alpine AS frontend-builder

WORKDIR /app/frontend

COPY frontend/package*.json ./
RUN npm ci --prefer-offline

COPY frontend/ .
# Browser-facing URL, inlined into the client bundle.
ARG NEXT_PUBLIC_BACKEND_URL=http://localhost:8002
ENV NEXT_PUBLIC_BACKEND_URL=$NEXT_PUBLIC_BACKEND_URL

# Server-side rewrite destination. This MUST be a build arg: Next evaluates
# rewrites() during `next build` and freezes the result into
# .next/routes-manifest.json, so setting it only at runtime has no effect.
ARG BACKEND_INTERNAL_URL=http://localhost:8002
ENV BACKEND_INTERNAL_URL=$BACKEND_INTERNAL_URL

RUN npm run build

# ─── Stage 2: Backend + combined runtime ─────────────────────────
# Official Playwright image: ships Playwright's OWN patched browser builds at
# /ms-playwright plus every system library they need.
#
# The previous Alpine base installed distro chromium/firefox and pointed at them
# with PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH / PLAYWRIGHT_FIREFOX_EXECUTABLE_PATH —
# variables Playwright does not read. It looked in ~/.cache/ms-playwright, found
# nothing, and every LMS job failed at step 1 with "Executable doesn't exist".
#
# Distro Firefox cannot substitute either: Playwright drives Firefox over its
# own `juggler` protocol, which only its patched build implements. oracleScraper
# needs Firefox specifically (Akamai fingerprinting), so a chromium-only
# workaround would not do.
#
# Keep this tag in lockstep with the `playwright` version in backend/package.json.
FROM mcr.microsoft.com/playwright:v1.58.2-noble AS runtime

WORKDIR /app

# ── Backend dependencies ──────────────────────────────────────────
# better-sqlite3 is native; ensure a toolchain exists if no prebuild matches.
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 make g++ wget \
    && rm -rf /var/lib/apt/lists/*

COPY backend/package*.json ./backend/
RUN cd backend && npm ci --prefer-offline --omit=dev

COPY backend/ ./backend/

# ── Frontend build output ─────────────────────────────────────────
COPY --from=frontend-builder /app/frontend/.next ./frontend/.next
COPY --from=frontend-builder /app/frontend/public ./frontend/public
COPY --from=frontend-builder /app/frontend/package*.json ./frontend/
# next.config.js was previously omitted, so `next start` ran with no config at
# all — losing the security headers defined there.
COPY --from=frontend-builder /app/frontend/next.config.js ./frontend/next.config.js
RUN cd frontend && npm ci --prefer-offline --omit=dev

# ── Directories ───────────────────────────────────────────────────
RUN mkdir -p /app/backend/data /app/backend/uploads

# ── Non-root user ─────────────────────────────────────────────────
# The Playwright image already provides `pwuser`, which owns /ms-playwright.
# Only the writable paths need chown; recursing over /app (three node_modules
# trees) added minutes to every build for no benefit — application code is
# read-only at runtime.
#
# The container starts as root so the entrypoint can chown the *mounted volumes*
# (a build-time chown is hidden by the mount), then drops to pwuser via setpriv.
RUN chown -R pwuser:pwuser /app/backend/data /app/backend/uploads
# The Playwright base image declares `USER pwuser`. Start as root so the
# entrypoint can chown the mounted volumes (which may carry a previous image's
# UIDs), then it drops back to pwuser via setpriv.
USER root
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]

EXPOSE 8002 3001

# ── Healthcheck ──────────────────────────────────────────────────
HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD wget -qO- http://localhost:8002/health || exit 1

# Default: start the API (use docker-compose to run worker + frontend separately)
CMD ["node", "backend/server.js"]
