#!/usr/bin/env bash
# Exercise the 17 volume guard, dump/restore to 18, restart, and rollback.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
dir=$(mktemp -d)
export COMPOSE_PROJECT_NAME="sniptide-pg-upgrade-$$"
export TELEMETRY=off
export BETTER_AUTH_SECRET="postgres-upgrade-test-secret-at-least-32-characters"
export POSTGRES_PORT=0
cleanup() {
  status=$?
  docker compose -f "$dir/old.yml" -f "$dir/new.yml" down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$dir"
  exit "$status"
}
trap cleanup EXIT
cat > "$dir/old.yml" <<'YAML'
services:
  db:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: sniptide
      POSTGRES_PASSWORD: sniptide
      POSTGRES_DB: sniptide
    volumes:
      - postgres:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U sniptide -d sniptide"]
      interval: 1s
      timeout: 3s
      retries: 30
volumes:
  postgres:
YAML
cp "$root/docker-compose.yml" "$dir/new.yml"
old=(docker compose -f "$dir/old.yml")
new=(docker compose -f "$dir/new.yml")
# On a fresh volume the image's entrypoint runs a temporary server on the Unix socket while it
# initializes the cluster. The socket healthcheck can pass against that server, which then stops
# before the real one starts, so wait until the real server accepts TCP connections, which the
# temporary one never does.
ready() {
  for attempt in {1..30}; do
    if "$@" exec -T db pg_isready -h 127.0.0.1 -U sniptide -d sniptide >/dev/null 2>&1; then return; fi
    sleep 1
  done
  "$@" exec -T db pg_isready -h 127.0.0.1 -U sniptide -d sniptide
}
"${old[@]}" up -d --wait db
ready "${old[@]}"
"${old[@]}" exec -T db psql -U sniptide -d sniptide -v ON_ERROR_STOP=1 -c "CREATE TABLE probe (value text); INSERT INTO probe VALUES ('retained');"
"${old[@]}" exec -T db pg_dump -U sniptide -d sniptide --format=custom --no-owner --no-privileges > "$dir/backup.dump"
"${old[@]}" down
# The new template must reject the old volume, not initialize an empty cluster.
"${new[@]}" up -d db
container=$("${new[@]}" ps -aq db)
# grep reads the whole log instead of stopping at the first match with -q. The container restarts
# and logs the refusal again each time, so with -q docker logs can be killed by SIGPIPE while it
# still writes, and pipefail turns that into a failure even though the line was found.
refused() {
  docker logs "$container" 2>&1 | grep 'PostgreSQL 17 data detected' >/dev/null
}
for attempt in {1..30}; do
  if refused; then break; fi
  sleep 1
done
refused
"${new[@]}" down
# Match the documented switch to a new volume.
export POSTGRES_VOLUME=postgres18
"${new[@]}" up -d --wait db
ready "${new[@]}"
"${new[@]}" exec -T db pg_restore -U sniptide -d sniptide --no-owner --no-privileges --exit-on-error < "$dir/backup.dump"
"${new[@]}" restart db
"${new[@]}" up -d --wait db
ready "${new[@]}"
[ "$("${new[@]}" exec -T db psql -U sniptide -d sniptide -Atc 'SELECT value FROM probe')" = retained ]
"${new[@]}" down
"${old[@]}" up -d --wait db
ready "${old[@]}"
[ "$("${old[@]}" exec -T db psql -U sniptide -d sniptide -Atc 'SELECT value FROM probe')" = retained ]
echo 'Postgres 17 guard, 18 restore, restart and rollback passed.'
