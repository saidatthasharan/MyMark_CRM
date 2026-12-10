#!/usr/bin/env bash
# Starts a throwaway local PostgreSQL for integration tests, runs `vitest`, then removes it.
# Usage: npm run test:integration      (requires PostgreSQL server binaries, e.g. /usr/lib/postgresql/16/bin)
# Never point integration tests at a shared or production database: the suite drops and recreates the schema.
set -euo pipefail
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
if [ -z "$PGBIN" ] || [ ! -x "$PGBIN/initdb" ]; then echo "PostgreSQL server binaries not found (set PGBIN)"; exit 1; fi
PORT="${TEST_PGPORT:-55432}"
DIR="$(mktemp -d)"
RUN_AS=()
if [ "$(id -u)" = "0" ]; then chown postgres "$DIR"; RUN_AS=(runuser -u postgres --); fi
cleanup() { "${RUN_AS[@]}" "$PGBIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"; }
trap cleanup EXIT
"${RUN_AS[@]}" "$PGBIN/initdb" -D "$DIR/data" -U crm_test --auth=trust >/dev/null
"${RUN_AS[@]}" "$PGBIN/pg_ctl" -D "$DIR/data" -o "-p $PORT -k $DIR -c listen_addresses=localhost" -l "$DIR/log" -w start >/dev/null
"$PGBIN/createdb" -h localhost -p "$PORT" -U crm_test mymark_crm_test
export SQL_HOST=localhost PGPORT="$PORT" SQL_USER=crm_test SQL_PASSWORD="" SQL_DB_NAME=mymark_crm_test MYMARK_INTEGRATION_DB=1
npx vitest run "$@"
