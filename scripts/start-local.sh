#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PG_BIN="${PG_BIN:-/opt/homebrew/opt/postgresql@16/bin}"
PG_DATA="${PG_DATA:-${ROOT_DIR}/.local/pgdata}"
PG_LOG="${PG_LOG:-${ROOT_DIR}/.local/postgres.log}"
PG_PORT="${PG_PORT:-55439}"
PG_USER="${PG_USER:-neigong}"
PG_DB="${PG_DB:-neigong_oss_base}"
PORT="${NEIGONG_PORT:-8094}"
HOST="${NEIGONG_HOST:-127.0.0.1}"

mkdir -p "${ROOT_DIR}/.local"

if ! "${PG_BIN}/pg_isready" -h 127.0.0.1 -p "${PG_PORT}" >/dev/null 2>&1; then
  if [ ! -d "${PG_DATA}/base" ]; then
    "${PG_BIN}/initdb" -D "${PG_DATA}" -U "${PG_USER}" --encoding=UTF8 --locale=C >/dev/null
  fi
  "${PG_BIN}/pg_ctl" -D "${PG_DATA}" -l "${PG_LOG}" -o "-p ${PG_PORT} -k /tmp" start >/dev/null
fi

if ! "${PG_BIN}/psql" -h 127.0.0.1 -p "${PG_PORT}" -U "${PG_USER}" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='${PG_DB}'" | grep -q 1; then
  "${PG_BIN}/createdb" -h 127.0.0.1 -p "${PG_PORT}" -U "${PG_USER}" "${PG_DB}"
fi

export NEIGONG_DATABASE_URL="${NEIGONG_DATABASE_URL:-postgres://${PG_USER}@127.0.0.1:${PG_PORT}/${PG_DB}}"
export NEIGONG_HOST="${HOST}"
export NEIGONG_PORT="${PORT}"

node "${ROOT_DIR}/scripts/seed-demo.js"

if [ ! -f "${ROOT_DIR}/webui/dist/index.html" ]; then
  echo "[NeiGong-Data] Building clean-room WebUI..."
  (cd "${ROOT_DIR}" && npm run build:web)
fi

exec node "${ROOT_DIR}/src/server/cli.js" --host "${HOST}" --port "${PORT}"
