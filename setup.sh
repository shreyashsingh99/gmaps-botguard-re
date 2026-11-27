#!/usr/bin/env bash
# One-time setup: node deps + a local python venv with curl_cffi. Safe to re-run.
set -e
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Node 22+ is required"; exit 1; }
node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' || { echo "Node 22+ is required (have $(node -v))"; exit 1; }
PY=${PYTHON:-python3}
command -v "$PY" >/dev/null || { echo "python3 is required"; exit 1; }
npm install --no-audit --no-fund
[ -d .venv ] || "$PY" -m venv .venv
.venv/bin/pip install --quiet --upgrade pip
.venv/bin/pip install --quiet -r requirements.txt
chmod +x gbot bin/gbot.mjs
mkdir -p data/session data/input data/out data/logs
echo "Setup done. Next: ./gbot doctor"
