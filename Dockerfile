# ─── Stage 1: Frontend build ──────────────────────────────────────
FROM node:20-alpine AS frontend-builder

WORKDIR /app/frontend

COPY frontend/package*.json ./
RUN npm ci --prefer-offline

COPY frontend/ .
# Bake backend URL at build time (override with --build-arg if needed)
ARG NEXT_PUBLIC_BACKEND_URL=http://localhost:8002
ENV NEXT_PUBLIC_BACKEND_URL=$NEXT_PUBLIC_BACKEND_URL

RUN npm run build

# ─── Stage 2: Backend + combined runtime ─────────────────────────
FROM node:20-alpine AS runtime

# Playwright deps (Chromium + Firefox)
RUN apk add --no-cache \
    chromium \
    firefox \
    nss \
    freetype \
    harfbuzz \
    ca-certificates \
    ttf-freefont \
    font-noto \
    udev \
    && rm -rf /var/cache/apk/*

# Tell Playwright to use the system-installed browsers
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
ENV PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium-browser
ENV PLAYWRIGHT_FIREFOX_EXECUTABLE_PATH=/usr/bin/firefox

WORKDIR /app

# ── Backend dependencies ──────────────────────────────────────────
COPY backend/package*.json ./backend/
RUN cd backend && npm ci --prefer-offline --omit=dev

COPY backend/ ./backend/

# ── Frontend build output ─────────────────────────────────────────
COPY --from=frontend-builder /app/frontend/.next ./frontend/.next
COPY --from=frontend-builder /app/frontend/public ./frontend/public
COPY --from=frontend-builder /app/frontend/package*.json ./frontend/
RUN cd frontend && npm ci --prefer-offline --omit=dev

# ── Directories ───────────────────────────────────────────────────
RUN mkdir -p /app/backend/data /app/backend/uploads

# ── Non-root user for security ────────────────────────────────────
RUN addgroup -S scholar && adduser -S scholar -G scholar
RUN chown -R scholar:scholar /app
USER scholar

EXPOSE 8002 3001

# ── Healthcheck ──────────────────────────────────────────────────
HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD wget -qO- http://localhost:8002/health || exit 1

# Default: start the API (use docker-compose to run worker + frontend separately)
CMD ["node", "backend/server.js"]
