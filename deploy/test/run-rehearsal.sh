#!/usr/bin/env bash
# run-rehearsal — executes the diga-deploy rehearsal suite inside a
# disposable debian container where /opt/marketplace and
# /usr/local/libexec exist and the stub docker CLI replaces the real one.
#
# Usage: deploy/test/run-rehearsal.sh   (run from the repository root)
set -euo pipefail
cd "$(dirname "$0")/../.."

IMAGE="diga-deploy-rehearsal:local"
docker build -q -t "$IMAGE" -f - . <<'EOF' >/dev/null
FROM debian:bookworm-slim
RUN apt-get update -qq && apt-get install -y -qq util-linux >/dev/null 2>&1
WORKDIR /work
EOF

docker run --rm \
  -v "$PWD/deploy/diga-deploy:/src/diga-deploy:ro" \
  -v "$PWD/deploy/test/docker-stub.sh:/src/docker-stub:ro" \
  -v "$PWD/deploy/test/rehearsal-entry.sh:/src/entry:ro" \
  "$IMAGE" bash /src/entry
