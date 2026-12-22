#!/usr/bin/env bash
# run-real-rehearsal — executes diga-deploy against REAL Docker, real
# Compose, a real PostgreSQL instance and the real published release images
# (previous release -> target release -> rollback). Runs entirely on
# disposable resources on the local Docker daemon: project name, network,
# volumes and containers are all namespaced 'deploy' inside a throwaway
# root filesystem in the runner container — nothing touches a server.
#
# Prerequisites: a running Docker daemon with enough disk for the images
# and a docker-credential session able to pull ghcr.io/digarepo/* (the
# host's ~/.docker/config.json is mounted read-only).
#
# Usage: deploy/test/run-real-rehearsal.sh   (run from the repository root)
set -euo pipefail
cd "$(dirname "$0")/../.."

COMPOSE_VER=v2.32.4
case "$(uname -m)" in
  arm64|aarch64) COMPOSE_ARCH=aarch64; COMPOSE_SHA256=0c4591cf3b1ed039adcd803dbbeddf757375fc08c11245b0154135f838495a2f ;;
  x86_64)        COMPOSE_ARCH=x86_64;  COMPOSE_SHA256=ed1917fb54db184192ea9d0717bcd59e3662ea79db48bff36d3475516c480a6b ;;
  *) echo "unsupported host arch" >&2; exit 1 ;;
esac

# Download the pinned compose plugin on the host (the build network cannot
# reach github release storage from inside the builder).
CTX=$(mktemp -d "$HOME/rehearsal-buildctx.XXXXXX")
CTX=$(cd "$CTX" && pwd -P)
trap 'rm -rf "$CTX"' EXIT
curl -fsSL -o "$CTX/docker-compose" \
  "https://github.com/docker/compose/releases/download/${COMPOSE_VER}/docker-compose-linux-${COMPOSE_ARCH}"
echo "${COMPOSE_SHA256}  ${CTX}/docker-compose" | shasum -a 256 -c -

IMAGE="diga-deploy-real-rehearsal:local"
docker build -q -t "$IMAGE" -f - "$CTX" <<'EOF' >/dev/null
FROM docker:27-dind
RUN apk add --no-cache bash util-linux tar coreutils >/dev/null
COPY docker-compose /usr/local/libexec/docker/cli-plugins/docker-compose
RUN chmod +x /usr/local/libexec/docker/cli-plugins/docker-compose
EOF

# The host config delegates to the 'desktop' credential helper, which does
# not exist inside the runner container. Resolve it once here into a
# throwaway static-auth config mounted read-only, then removed on exit.
TMP_DIR=$(mktemp -d "$HOME/rehearsal-docker.XXXXXX")
TMP_DIR=$(cd "$TMP_DIR" && pwd -P)
trap 'rm -rf "$TMP_DIR"' EXIT
CRED=$(printf 'ghcr.io' | docker-credential-desktop get)
USER_FIELD=$(printf '%s' "$CRED" | sed -n 's/.*"Username":"\([^"]*\)".*/\1/p')
PASS_FIELD=$(printf '%s' "$CRED" | sed -n 's/.*"Secret":"\([^"]*\)".*/\1/p')
[ -n "$USER_FIELD" ] && [ -n "$PASS_FIELD" ] || { echo 'cannot resolve ghcr.io credential' >&2; exit 1; }
python3 - "$TMP_DIR/config.json" "$USER_FIELD" "$PASS_FIELD" <<'PY'
import base64, json, sys
cfg = {"auths": {"ghcr.io": {"auth": base64.b64encode(f"{sys.argv[2]}:{sys.argv[3]}".encode()).decode()}}}
open(sys.argv[1], "w").write(json.dumps(cfg))
PY
chmod 600 "$TMP_DIR/config.json"

# docker-in-docker: the runner carries its own daemon, so the paths the
# script passes to `docker run -v` resolve on the same filesystem the
# script sees — identical to real DIGA execution. No host socket is
# mounted; --privileged is required for the inner dockerd.
# rehearsal-dind-data persists the inner daemon's image store across runs
# so the multi-hundred-MB amd64 pulls are cached between iterations.
docker run --rm --privileged --cgroupns=host \
  -v rehearsal-dind-data:/var/lib/docker \
  -v "$TMP_DIR:/root/.docker:ro" \
  -v "$PWD/deploy/diga-deploy:/src/diga-deploy:ro" \
  -v "$PWD/deploy/docker-compose.deploy.yml:/src/docker-compose.deploy.yml:ro" \
  -v "$PWD/deploy/test/real-rehearsal-entry.sh:/src/entry:ro" \
  "$IMAGE" bash /src/entry
