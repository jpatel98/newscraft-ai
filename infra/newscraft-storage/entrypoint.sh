#!/bin/sh
# Container hosts mount new volumes owned by root. Hand the storage root to the
# service user, then always run the server unprivileged.
set -eu
if [ "$(id -u)" = 0 ]; then
  root=${NEWSCRAFT_STORAGE_ROOT:-/srv/newscraft-storage}
  chown newscraft:newscraft "$root"
  exec su newscraft -s /bin/sh -c 'exec node /app/server.mjs'
fi
exec node /app/server.mjs
