#!/bin/sh
# Fix ownership of mounted volumes, then drop privileges.
#
# Named volumes keep the ownership they were created with. Switching the image's
# runtime user (node:alpine `scholar` → Playwright image `pwuser`) leaves the
# existing db_data/uploads volumes owned by the old UID, and SQLite then fails
# with "attempt to write a readonly database".
#
# A build-time `chown` cannot fix this: it applies to the image layer, which the
# volume mount hides. It has to happen at container start, as root, before
# handing control to the unprivileged user.
set -e

DATA_DIR="${DB_DIR:-/app/backend/data}"
UPLOAD_DIR="${UPLOADS_DIR:-/app/backend/uploads}"

if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR" "$UPLOAD_DIR"
  chown -R pwuser:pwuser "$DATA_DIR" "$UPLOAD_DIR" 2>/dev/null || true
  # setpriv ships with util-linux on the Ubuntu-based Playwright image.
  exec setpriv --reuid=pwuser --regid=pwuser --init-groups "$@"
fi

# Already unprivileged (e.g. `user:` overridden in compose) — just run.
exec "$@"
