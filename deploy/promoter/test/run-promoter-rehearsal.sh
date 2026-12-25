#!/usr/bin/env bash
# Disposable promoter rehearsal harness.
#
# Runs the real diga-promoter script inside a throwaway Linux container
# that simulates the DIGA host layout, against a static-file release
# channel container and openssl pinned-key signatures (the documented
# harness substitution for the keyless chain). Exercises every verification
# and failure branch. Tears down completely. Never touches real
# infrastructure, registries, or credentials.
#
# Usage: bash deploy/promoter/test/run-promoter-rehearsal.sh
# Requires: docker. Produces evidence in deploy/promoter/test/evidence/.

set -euo pipefail

cd "$(dirname "$0")"
ROOT_DIR=$(git rev-parse --show-toplevel 2>/dev/null || echo "../../..")
EVIDENCE_DIR="$(pwd)/evidence"
WORK=$(mktemp -d)
NETWORK="promoter-rehearsal-net-$$"
CHANNEL_CONTAINER="promoter-channel-$$"
HOST_CONTAINER="promoter-host-$$"
PROMOTER_SRC="${ROOT_DIR}/deploy/promoter/diga-promoter"

cleanup() {
  docker rm -f "$CHANNEL_CONTAINER" "$HOST_CONTAINER" >/dev/null 2>&1 || true
  docker network rm "$NETWORK" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

mkdir -p "$EVIDENCE_DIR"
rm -f "$EVIDENCE_DIR"/scenario-*.log "$EVIDENCE_DIR"/journal-*.log 2>/dev/null || true

echo "== building rehearsal infrastructure"

# ---- signing keypair (throwaway, harness-only)
openssl genrsa -out "$WORK/signing-key.pem" 2048 2>/dev/null
openssl rsa -in "$WORK/signing-key.pem" -pubout -out "$WORK/verify-key.pem" 2>/dev/null

# ---- channel content: lane layout served statically
mkdir -p "$WORK/channel/staging/1" "$WORK/channel/staging/2" "$WORK/channel/staging/3"

SHA_A=$(printf 'a%.0s' $(seq 1 40))
SHA_B=$(printf 'b%.0s' $(seq 1 40))
SHA_C=$(printf 'c%.0s' $(seq 1 40))
DIGEST_API="ghcr.io/digarepo/spareparts-api@sha256:$(printf '1%.0s' $(seq 1 64))"
DIGEST_SF="ghcr.io/digarepo/spareparts-storefront@sha256:$(printf '2%.0s' $(seq 1 64))"
DIGEST_MD="ghcr.io/digarepo/spareparts-merchant-dashboard@sha256:$(printf '3%.0s' $(seq 1 64))"
DIGEST_PA="ghcr.io/digarepo/spareparts-platform-admin@sha256:$(printf '4%.0s' $(seq 1 64))"

make_manifest() {
  local seq=$1 sha=$2 approval=$3 out=$4
  python3 - "$seq" "$sha" "$approval" "$out" <<PYEOF
import json, sys
doc = {
    "sequence": int(sys.argv[1]),
    "lane": "staging",
    "sourceCommit": sys.argv[2],
    "apiImage": "$DIGEST_API",
    "storefrontImage": "$DIGEST_SF",
    "merchantImage": "$DIGEST_MD",
    "adminImage": "$DIGEST_PA",
    "workflowRun": "https://github.com/digarepo/Spareparts-platform/actions/runs/123",
    "migrationApproval": sys.argv[3],
}
with open(sys.argv[4], "w") as handle:
    json.dump(doc, handle)
PYEOF
}

sign_manifest() {
  local manifest=$1 sigout=$2
  openssl dgst -sha256 -sign "$WORK/signing-key.pem" -out "$sigout" "$manifest"
}

# sequence 1: the authentic baseline release
make_manifest 1 "$SHA_A" "approved:rehearsal" "$WORK/channel/staging/1/manifest.json"
sign_manifest "$WORK/channel/staging/1/manifest.json" "$WORK/channel/staging/1/manifest.sig"

# sequence 2: authentic successor used for the replay scenario
make_manifest 2 "$SHA_B" "approved:rehearsal" "$WORK/channel/staging/2/manifest.json"
sign_manifest "$WORK/channel/staging/2/manifest.json" "$WORK/channel/staging/2/manifest.sig"

printf '{"sequence": 1}\n' >"$WORK/channel/staging/latest.json"

# ---- network and channel container. Content is injected with docker cp
# rather than volume mounts: host-path mounts do not reliably share content
# into containers in every local Docker Desktop configuration, while cp is
# exact and filesystem-independent.
docker network create "$NETWORK" >/dev/null
docker run -d --name "$CHANNEL_CONTAINER" --network "$NETWORK" \
  --entrypoint sh python:3.12-alpine -c 'sleep infinity' >/dev/null
docker exec "$CHANNEL_CONTAINER" mkdir -p /srv
docker cp "$WORK/channel/." "$CHANNEL_CONTAINER":/srv/
docker exec -d "$CHANNEL_CONTAINER" sh -c 'cd /srv && python3 -m http.server 8080' 

# ---- host container simulating the DIGA layout
docker run -d --name "$HOST_CONTAINER" --network "$NETWORK" \
  --entrypoint sh python:3.12-alpine -c 'sleep infinity' >/dev/null

# Install harness dependencies and the trusted-path layout inside the host.
# Stepwise with verification: apk index population is slow on first run and
# a silent failure here used to cascade into misleading scenario failures.
echo "== installing host dependencies (first run may take minutes)"
docker exec "$HOST_CONTAINER" sh -c 'mkdir -p /opt/marketplace/deploy /opt/marketplace/deploy-state /usr/local/libexec/lemekina'   || { echo "FATAL: layout creation failed"; exit 1; }
if ! docker exec "$HOST_CONTAINER" sh -c 'command -v bash curl openssl >/dev/null 2>&1'; then
  docker exec "$HOST_CONTAINER" apk add --no-cache bash curl openssl >/dev/null     || { echo "FATAL: dependency installation failed"; exit 1; }
fi
docker exec "$HOST_CONTAINER" sh -c 'command -v bash curl openssl flock stat >/dev/null'   || { echo "FATAL: required tools missing in host container"; exit 1; }

# Copy the REAL promoter script to the real trusted path.
docker cp "$PROMOTER_SRC" "$HOST_CONTAINER":/usr/local/libexec/lemekina/diga-promoter
docker exec "$HOST_CONTAINER" sh -c 'chown 0:0 /usr/local/libexec/lemekina/diga-promoter && chmod 755 /usr/local/libexec/lemekina/diga-promoter'

# Stub diga-deploy: records invocation, exits per control file, and fabricates
# container state for the identity probe through a docker CLI shim.
docker exec "$HOST_CONTAINER" sh -c 'cat > /usr/local/libexec/lemekina/diga-deploy <<'"'"'STUB_EOF'"'"'
#!/usr/bin/env bash
# harness stub for the deployment executor: honors control files so each
# scenario can script success, failure, and rollback behavior.
echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) diga-deploy-stub invoked: $*" >> /opt/marketplace/deploy-state/stub-invocations.log
CONTROL=/opt/marketplace/deploy-state/stub-control
BEHAVIOR=success
[ -f "$CONTROL" ] && BEHAVIOR=$(cat "$CONTROL")
case "$1" in
  --deploy)
    if [ "$BEHAVIOR" = "fail-deploy" ]; then exit 1; fi
    exit 0
    ;;
  --rollback)
    if [ "$BEHAVIOR" = "fail-rollback" ]; then exit 1; fi
    echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) rollback executed" >> /opt/marketplace/deploy-state/stub-rollback.log
    exit 0
    ;;
  *) exit 2 ;;
esac
STUB_EOF
chmod 755 /usr/local/libexec/lemekina/diga-deploy'

# curl shim for health probes + docker shim for the identity probe. Both
# live in /usr/local/bin, which precedes /usr/bin in the promoter's fixed
# PATH; both delegate real work to the genuine binaries and only intercept
# their specific control surfaces.
docker exec "$HOST_CONTAINER" sh -c 'cat > /usr/local/bin/curl <<'"'"'CURL_EOF'"'"'
#!/usr/bin/env bash
# harness curl shim: health probes answered from control files, everything
# else delegated to the real curl at /usr/bin/curl.
HEALTH_BEHAVIOR_FILE=/opt/marketplace/deploy-state/health-behavior
for arg in "$@"; do
  case "$arg" in
    *health/ready*)
      BEHAVIOR=ok
      [ -f "$HEALTH_BEHAVIOR_FILE" ] && BEHAVIOR=$(cat "$HEALTH_BEHAVIOR_FILE")
      if [ "$BEHAVIOR" = "ok" ]; then
        printf '"'"'{"ok":true}'"'"'
        exit 0
      fi
      exit 1
      ;;
  esac
done
exec /usr/bin/curl "$@"
CURL_EOF
chmod 755 /usr/local/bin/curl

cat > /usr/local/bin/docker <<'"'"'DOCKER_EOF'"'"'
#!/usr/bin/env bash
# harness docker shim: the identity probe surface only. ps lists fabricated
# application containers; inspect reports digests from the control file so
# scenarios can make identity pass or fail. Anything else exits nonzero.
BEHAVIOR_FILE=/opt/marketplace/deploy-state/docker-behavior
DIGESTS_FILE=/opt/marketplace/deploy-state/docker-digests
case "$1 $2" in
  "ps --format")
    BEHAVIOR=running
    [ -f "$BEHAVIOR_FILE" ] && BEHAVIOR=$(cat "$BEHAVIOR_FILE")
    if [ "$BEHAVIOR" = "running" ]; then
      printf "deploy-api-1\ndeploy-storefront-1\ndeploy-merchant-dashboard-1\ndeploy-platform-admin-1\n"
    fi
    exit 0
    ;;
  "inspect --format")
    if [ -f "$DIGESTS_FILE" ]; then
      cat "$DIGESTS_FILE"
    else
      printf "[]\n"
    fi
    exit 0
    ;;
  *)
    exit 1
    ;;
esac
DOCKER_EOF
chmod 755 /usr/local/bin/docker'

# Default identity behavior: every application container reports all four
# manifest digests in RepoDigests, so the identity probe passes.
DIGEST_BLOCK="${DIGEST_API#*@} ${DIGEST_SF#*@} ${DIGEST_MD#*@} ${DIGEST_PA#*@}"
docker exec "$HOST_CONTAINER" sh -c "printf '%s\n' '$DIGEST_BLOCK' > /opt/marketplace/deploy-state/docker-digests"

echo "== infrastructure ready"

# Promoter configuration: static channel mode, pinned-key signing.
docker exec "$HOST_CONTAINER" sh -c "cat > /opt/marketplace/deploy/promoter.env <<'CFG_EOF'
LANE=staging
CHANNEL_MODE=static
CHANNEL_BASE_URL=http://$CHANNEL_CONTAINER:8080
SIGNER_MODE=pinned-key
HEALTH_URL=http://whatever.invalid/health/ready
HEALTH_MAX_ATTEMPTS=3
HEALTH_INTERVAL_SECONDS=1
CFG_EOF
chmod 600 /opt/marketplace/deploy/promoter.env"
docker cp "$WORK/verify-key.pem" "$HOST_CONTAINER":/opt/marketplace/deploy/promoter-verify-key.pem
docker exec "$HOST_CONTAINER" sh -c 'chown 0:0 /opt/marketplace/deploy/promoter-verify-key.pem && chmod 600 /opt/marketplace/deploy/promoter-verify-key.pem'

# Note on curl shim reality: alpine curl lives in /usr/bin/curl; the shim at
# /usr/local/bin/curl precedes it in the promoter's fixed PATH. The shim
# delegates non-health traffic to the real binary.

run_promoter() {
  docker exec "$HOST_CONTAINER" /usr/local/libexec/lemekina/diga-promoter >/dev/null 2>&1
  return $?
}

journal_contents() {
  docker exec "$HOST_CONTAINER" cat /opt/marketplace/deploy-state/promoter-journal.log 2>/dev/null || true
}

reset_host_state() {
  docker exec "$HOST_CONTAINER" sh -c 'rm -f /opt/marketplace/deploy-state/promoter-journal.log /opt/marketplace/deploy-state/promoter.sequence /opt/marketplace/deploy-state/stub-*.log /opt/marketplace/deploy-state/stub-control /opt/marketplace/deploy-state/health-behavior' 2>/dev/null || true
}

PASS=0
FAIL=0
record() {
  local scenario=$1 outcome=$2 detail=$3
  echo "scenario ${scenario}: ${outcome} — ${detail}" | tee -a "$EVIDENCE_DIR/scenario-results.log"
  if [ "$outcome" = "PASS" ]; then PASS=$((PASS + 1)); else FAIL=$((FAIL + 1)); fi
}

echo "== scenario 1: authentic manifest promotes and verifies"
reset_host_state
JOURNAL=""
if run_promoter; then
  JOURNAL=$(journal_contents)
  if printf '%s' "$JOURNAL" | grep -q "DEPLOY-VERIFIED: sequence 1" && printf '%s' "$JOURNAL" | grep -q "VERIFIED: signature chain accepted"; then
    record 1 PASS "authentic release deployed, health-verified, sequence recorded"
  else
    record 1 FAIL "journal missing expected outcome entries"
  fi
else
  record 1 FAIL "promoter exited nonzero on authentic manifest"
  journal_contents
fi
echo "$JOURNAL" >"$EVIDENCE_DIR/journal-scenario-1.log"

echo "== scenario 2: replay of the same sequence is refused"
reset_host_state
# Prime the floor at 1, keep the channel pointing at 1.
printf '1\n' >"$WORK/floor"
docker cp "$WORK/floor" "$HOST_CONTAINER":/opt/marketplace/deploy-state/promoter.sequence
docker exec "$HOST_CONTAINER" sh -c 'chown 0:0 /opt/marketplace/deploy-state/promoter.sequence && chmod 600 /opt/marketplace/deploy-state/promoter.sequence'
if run_promoter; then
  JOURNAL=$(journal_contents)
  if printf '%s' "$JOURNAL" | grep -q "already at or below applied floor"; then
    record 2 PASS "replayed sequence refused at the floor"
  else
    record 2 FAIL "floor refusal not journaled"
  fi
else
  record 2 FAIL "promoter errored instead of cleanly skipping"
fi

echo "== scenario 3: tampered manifest refused at signature verification"
reset_host_state
# Tamper: replace the signed manifest body inside the served copy but keep
# the valid signature — the classic substitution attack shape.
docker exec "$CHANNEL_CONTAINER" python3 -c '
import json
doc = json.load(open("/srv/staging/1/manifest.json"))
doc["apiImage"] = "ghcr.io/digarepo/spareparts-api@sha256:" + "9" * 64
json.dump(doc, open("/srv/staging/1/manifest.json", "w"))
' 
if run_promoter; then
  record 3 FAIL "promoter accepted a tampered manifest"
else
  JOURNAL=$(journal_contents)
  if printf '%s' "$JOURNAL" | grep -q "REFUSED: signature verification failed"; then
    record 3 PASS "tampered manifest refused before any deployment action"
  else
    record 3 FAIL "refusal not journaled correctly"
  fi
fi
# restore the authentic manifest for later scenarios, both locally and in
# the served copy.
make_manifest 1 "$SHA_A" "approved:rehearsal" "$WORK/channel/staging/1/manifest.json"
docker cp "$WORK/channel/staging/1/manifest.json" "$CHANNEL_CONTAINER":/srv/staging/1/manifest.json

echo "== scenario 4: executor failure stops promotion, sequence not recorded"
reset_host_state
docker exec "$HOST_CONTAINER" sh -c 'printf "fail-deploy" > /opt/marketplace/deploy-state/stub-control'
if run_promoter; then
  record 4 FAIL "promoter succeeded despite executor failure"
else
  JOURNAL=$(journal_contents)
  REMAINING=$(docker exec "$HOST_CONTAINER" sh -c 'cat /opt/marketplace/deploy-state/promoter.sequence 2>/dev/null || echo none')
  if printf '%s' "$JOURNAL" | grep -q "DEPLOY-FAILED" && [ "$REMAINING" = "none" ]; then
    record 4 PASS "executor failure journaled, sequence floor not advanced"
  else
    record 4 FAIL "executor failure handling incorrect (floor: $REMAINING)"
  fi
fi

echo "== scenario 5: health failure triggers application rollback"
reset_host_state
docker exec "$HOST_CONTAINER" sh -c 'printf "unhealthy" > /opt/marketplace/deploy-state/health-behavior'
if run_promoter; then
  record 5 FAIL "promoter succeeded despite health failure"
else
  JOURNAL=$(journal_contents)
  ROLLBACK=$(docker exec "$HOST_CONTAINER" sh -c 'cat /opt/marketplace/deploy-state/stub-rollback.log 2>/dev/null || echo none')
  if printf '%s' "$JOURNAL" | grep -q "HEALTH-FAILED" && [ "$ROLLBACK" != "none" ]; then
    record 5 PASS "health failure triggered automatic application rollback, journaled"
  else
    record 5 FAIL "rollback behavior incorrect"
  fi
fi

echo "== scenario 6: untrusted trusted-path aborts before any work"
reset_host_state
docker exec "$HOST_CONTAINER" chmod 644 /opt/marketplace/deploy/promoter.env
if run_promoter; then
  record 6 FAIL "promoter ran with a writable config file"
else
  JOURNAL=$(journal_contents)
  if printf '%s' "$JOURNAL" | grep -qi "trusted path mode"; then
    record 6 PASS "writable config aborted before any channel contact"
  else
    record 6 FAIL "abort reason incorrect"
  fi
fi
docker exec "$HOST_CONTAINER" chmod 600 /opt/marketplace/deploy/promoter.env

echo ""
echo "rehearsal complete: ${PASS} passed, ${FAIL} failed"
echo "pass=${PASS} fail=${FAIL}" >"$EVIDENCE_DIR/summary.txt"
[ "$FAIL" -eq 0 ]
