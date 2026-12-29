#!/usr/bin/env bash
# Rebuild @spareparts/merchant-dashboard and refresh the production preview on
# port 3401 for the Cloudflare-tunnel UI review.
#
# The vite build wipes build/client on every run, so the review-only artifacts
# (/__review harness, build-info.json) are re-injected here after EVERY build
# as part of the same atomic flow — a clean rebuild cannot silently remove
# them, and the post-restart verification fails loudly if anything is missing.
#
# Keeps: tunnel hostname allowlist (env var only), the same-origin /api proxy
# to the local API, and vite host checking.
# Leaves alone: the API, the independent dev server on 3411, the tunnel.
#
# Usage: bash tools/review-preview/preview-refresh.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

APP="apps/merchant-dashboard"
OUT="$APP/build/client"
CONFIG="tools/review-preview/preview.config.mjs"
LOG=/tmp/merchant-preview.log
PORT=3401
REVIEW_HOST="${REVIEW_HOST:-review-merchant.lemekina.et}"
export REVIEW_HOST

echo "== building @spareparts/merchant-dashboard =="
npx nx run @spareparts/merchant-dashboard:build

echo "== injecting review artifacts into the fresh build =="
COMMIT="$(git rev-parse HEAD)"
SHORT="$(git rev-parse --short HEAD)"
STAMP="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
DIRTY="$(git status --porcelain | { grep -v '^??' || true; } | wc -l | tr -d ' ')"

mkdir -p "$OUT/__review"
COMMIT="$COMMIT" SHORT="$SHORT" STAMP="$STAMP" DIRTY="$DIRTY" node -e '
  const fs = require("node:fs");
  const info = {
    app: "merchant-dashboard",
    commit: process.env.COMMIT,
    shortCommit: process.env.SHORT,
    builtAt: process.env.STAMP,
    dirty: Number(process.env.DIRTY),
  };
  fs.writeFileSync("'"$OUT"'/build-info.json", JSON.stringify(info, null, 2) + "\n");
'
cp tools/review-preview/review-harness.html "$OUT/__review/index.html"

for artifact in "$OUT/build-info.json" "$OUT/__review/index.html"; do
  if [ ! -s "$artifact" ]; then
    echo "FATAL: review artifact missing after injection: $artifact" >&2
    exit 1
  fi
done

echo "== restarting preview on :$PORT =="
lsof -ti :"$PORT" | xargs kill 2>/dev/null || true
sleep 1
cd "$APP"
VITE_API_PROXY_TARGET="${VITE_API_PROXY_TARGET:-http://localhost:3400}" \
  nohup npx vite preview --config "$ROOT/$CONFIG" --outDir build/client --port "$PORT" --strictPort \
  >> "$LOG" 2>&1 &
cd "$ROOT"

for i in $(seq 1 15); do
  code=$(curl -s -o /dev/null -w "%{http_code}" -m 2 \
    -H "Host: $REVIEW_HOST" "http://localhost:$PORT/" || true)
  [ "$code" = "200" ] && break
  sleep 2
done

echo "== verifying served content (HTTP 200 alone is insufficient) =="
node tools/review-preview/verify-preview.mjs

echo
echo "preview serving $SHORT built $STAMP"
