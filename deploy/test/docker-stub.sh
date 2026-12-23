#!/usr/bin/env bash
# docker-stub — rehearses diga-deploy without real Docker.
#
# Simulates the docker CLI surface the script uses, driven by fixture files
# in $STUB_STATE:
#   containers/<name>         one line: image_ref|status|restarting|health
#   images-present            refs that 'pull' has accepted
#   db/<key>                  canned psql answers (media_key, product_count,
#                             account_count, migrations_count, posture,
#                             applied_migrations)
#   fail/<flag>               fault injection flags
#   empty/                    empty dir used to build real tar archives
#   invocations.log           argv of every call
#
# $STUB_BACKUP_DIR must point at the script's real backup dir so tar
# archives land where the script verifies them.
#
# Flags: pgdump, restore, pull:<fragment>, migrate, destructive, rls, ops,
# up:<svc>, ready, search, media, storefront, quote, volume, logs
set -u
STATE="${STUB_STATE:?required}"
BACKUP="${STUB_BACKUP_DIR:-/opt/marketplace/backups/secure}"
printf '%s\n' "docker $*" >> "$STATE/invocations.log"

has_flag() { [ -f "$STATE/fail/$1" ]; }

# Single source of truth for migration file bytes: the cat and sha256sum
# surfaces both emit/hash exactly this content, so approval checksums in
# tests bind real byte content.
migration_sql() {
  local mname="$1"
  if has_flag sqltamper; then
    printf 'ALTER TABLE x DROP COLUMN tampered;\n'
  elif has_flag destructive-split; then
    printf 'ALTER TABLE x DROP\n  COLUMN y;\n'
  elif has_flag destructive || { [ -f "$STATE/db/destructive" ] && grep -qx "$mname" "$STATE/db/destructive"; }; then
    printf 'ALTER TABLE x DROP COLUMN y;\n'
  else
    printf 'CREATE TABLE t(id int);\n'
  fi
}

answer_query() {
  local q="$1"
  has_flag dbdown && exit 1
  case "$q" in
    *to_regclass*_prisma_migrations*)
      has_flag nofp && printf 'absent\n' || printf 'present\n' ;;
    *'select 1 from _prisma_migrations'*)
      has_flag nofp && exit 1; printf '1\n' ;;
    *media_assets*)    cat "$STATE/db/media_key" 2>/dev/null || true ;;
    *'"Product"'*)     cat "$STATE/db/product_count" ;;
    *'"Account"'*)     cat "$STATE/db/account_count" ;;
    *_prisma_migrations*migration_name*|*migration_name*_prisma*)
      has_flag dbfail && exit 1; cat "$STATE/db/applied_migrations" ;;
    *_prisma_migrations*) cat "$STATE/db/migrations_count" ;;
    *'rolname from pg_roles'*) cat "$STATE/db/roles" 2>/dev/null || printf 'spareparts_app\nspareparts_app_login\napp_supervisory_role\n' ;;
    *pg_roles*|*pg_has_role*) cat "$STATE/db/posture" ;;
    *) printf '0\n' ;;
  esac
}

# --- docker compose ... ----------------------------------------------------
if [ "$1" = "compose" ]; then
  shift
  while [ $# -gt 0 ]; do
    case "$1" in
      -p|--env-file|-f) shift 2 ;;
      up|exec|ps|logs) break ;;
      *) shift ;;
    esac
  done
  sub="${1:-}"; shift || true
  case "$sub" in
    exec)
      envs=""
      svc=""
      while [ $# -gt 0 ]; do
        case "$1" in
          -T|-i) shift ;;
          -e) envs="$envs $2"; shift 2 ;;
          *) svc="$1"; shift; break ;;
        esac
      done
      cmd="$*"
      case "$svc" in
        db)
          case "$cmd" in
            *pg_dump*) has_flag pgdump && exit 1; printf 'FAKE-PG-DUMP-CONTENTS\n' ;;
            *psql*|*pg_isready*) answer_query "$cmd" ;;
            *) exit 0 ;;
          esac ;;
        redis)
          case "$cmd" in
            *'tar -C'*) tar -czf- --files-from /dev/null 2>/dev/null || printf 'x' ;;
            *) printf 'OK\n' ;;
          esac ;;
        api)
          case "$cmd" in
            *'tar -C'*) tar -czf- --files-from /dev/null 2>/dev/null || printf 'x'; exit 0 ;;
          esac
          url=""
          for kv in $envs; do case "$kv" in CHECK_URL=*) url="${kv#CHECK_URL=}" ;; esac; done
          case "$url" in
            *health/ready*) has_flag ready && exit 1 || exit 0 ;;
            *search*)       has_flag search && { echo 503; exit 0; } || { echo 200; exit 0; } ;;
            *storefront*)
              has_flag storefront && { echo 502; exit 0; }
              echo 200; exit 0 ;;
            *merchant-dashboard*|*platform-admin*) echo 200; exit 0 ;;
            *media-files*)  has_flag media && { echo 404; exit 0; } || { echo 200; exit 0; } ;;
            *checkout/quote*) has_flag quote && { echo 405; exit 0; } || { echo 401; exit 0; } ;;
            *)
              # calls without CHECK_URL: the readiness probe and the
              # storefront asset-resolution check embed context in the code
              case "$cmd" in
                *health/ready*) has_flag ready && exit 1 || exit 0 ;;
                *'(?:js|css)'*) has_flag asset && { echo 'bad:404:text/html'; exit 0; } || { echo ok; exit 0; } ;;
                *'process.env.CHECKOUT_'*)
                  if has_flag policy; then echo WRONG; exit 0; fi
                  var=$(printf '%s' "$cmd" | grep -oE 'CHECKOUT_[A-Z_]+' | head -1)
                  cat "$STATE/db/policy_${var}" 2>/dev/null || true
                  exit 0 ;;
                *) exit 0 ;;
              esac ;;
          esac ;;
        *) exit 0 ;;
      esac ;;
    ps)
      for c in "$STATE/containers"/*; do
        [ -f "$c" ] || continue
        name=$(basename "$c"); IFS='|' read -r _ st re he < "$c"
        [ "$re" = "true" ] && st='restarting'
        [ "$he" = "unhealthy" ] && st="$st (unhealthy)"
        printf '%s   %s\n' "$name" "$st"
      done ;;
    logs) has_flag logs && printf 'permission denied for table widgets\n' || printf 'normal api log line\n' ;;
    up)
      rc=0
      for svc in api storefront merchant-dashboard platform-admin; do
        case " $* " in *" $svc "*) ;; *) continue ;; esac
        ctr="deploy-$svc-1"
        if has_flag "up:$svc"; then
          rc=1
          printf '%s|running|true|unhealthy\n' "old-ref" > "$STATE/containers/$ctr"
        else
          key=API_IMAGE
          [ "$svc" = "storefront" ] && key=STOREFRONT_IMAGE
          [ "$svc" = "merchant-dashboard" ] && key=MERCHANT_IMAGE
          [ "$svc" = "platform-admin" ] && key=ADMIN_IMAGE
          eval "img=\${$key:-missing}"
          printf '%s|running|false|none\n' "$img" > "$STATE/containers/$ctr"
        fi
      done
      [ "$rc" = "0" ] && has_flag dataloss && printf '16\n' > "$STATE/db/product_count"
      exit "$rc" ;;
    *) exit 0 ;;
  esac
  exit 0
fi

# --- docker <subcmd> -------------------------------------------------------
case "$1" in
  pull)
    ref="${2:-}"
    for f in "$STATE/fail"/pull:*; do
      [ -f "$f" ] || continue
      flagpat=$(basename "$f"); flagpat="${flagpat#pull:}"
      case "$ref" in *"$flagpat"*) exit 1 ;; esac
    done
    if has_flag pull-alias; then
      printf '%s\n' "ghcr.io/digarepo/spareparts-api@sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff" >> "$STATE/images-present"
    else
      printf '%s\n' "$ref" >> "$STATE/images-present"
    fi
    exit 0 ;;
  inspect)
    shift
    fmt=""
    if [ "${1:-}" = "--format" ]; then fmt="$2"; shift 2; fi
    target="${1:-}"
    if [ -f "$STATE/containers/$target" ]; then
      IFS='|' read -r img st re he < "$STATE/containers/$target"
      if [ "$he" = "starting" ]; then
        mkdir -p "$STATE/counters"
        n=$(cat "$STATE/counters/$target" 2>/dev/null || echo 0)
        if [ "$n" -le 0 ]; then
          printf '%s|%s|%s|healthy\n' "$img" "$st" "$re" > "$STATE/containers/$target"
          he=healthy
        else
          echo $((n - 1)) > "$STATE/counters/$target"
        fi
      fi
      case "$fmt" in
        *'.State.Status'*'.State.Restarting'*) printf '%s %s\n' "$st" "$re" ;;
        *'.State.Health.Status'*) [ "$he" = "none" ] && printf 'none\n' || printf '%s\n' "$he" ;;
        *'.Config.Image'*) printf '%s\n' "$img" ;;
        *'.Mounts'*) printf 'deploy_mediadata\n' ;;
        *'.Image'*) printf 'imgid|%s\n' "$img" ;;
        *) printf 'x\n' ;;
      esac
      exit 0
    fi
    case "$target" in
      imgid|*)
        if printf '%s' "$target" | grep -q '^imgid'; then
          img="${target#imgid|}"
          case "$fmt" in
            *RepoDigests*) printf '%s\n' "$img" ;;
            *) printf 'x\n' ;;
          esac
          exit 0
        fi
        case "$target" in
          *@sha256:*)
            case "$fmt" in
              *RepoDigests*) grep -qx "$target" "$STATE/images-present" 2>/dev/null && { printf '%s\n' "$target"; exit 0; } || exit 1 ;;
              *) grep -qx "$target" "$STATE/images-present" 2>/dev/null && exit 0 || exit 1 ;;
            esac ;;
          *) exit 1 ;;
        esac ;;
    esac ;;
  volume)
    if [ "${2:-}" = "inspect" ]; then has_flag volume && exit 1 || exit 0; fi
    exit 0 ;;
  run)
    args="$*"
    # Fidelity: a real 'docker run' with attached stdin forwards — and
    # therefore consumes — the caller's input stream even when the
    # container never reads it. Drain what is already available (bounded,
    # so a terminal stdin does not stall the harness) so regression tests
    # reproduce the while-read truncation a real client causes. Corrected
    # invocations pin stdin to /dev/null, so nothing is available to drain.
    timeout 0.2 cat >/dev/null 2>/dev/null || true
    case "$args" in
      *diga-restore-verify*) has_flag restore && exit 1 || exit 0 ;;
      *'tar -C /media'*)
        out=$(printf '%s' "$args" | grep -oE '/backup/media-[0-9TZ]+\.tar\.gz' | head -1)
        [ -n "$out" ] && tar -C "$STATE/empty" -czf "${BACKUP}${out#/backup}" . 2>/dev/null
        exit 0 ;;
      *'tar -C /redis'*) exit 0 ;;
      *' -c '*)
        cmd="${args##* -c }"
        case "$cmd" in
          *'migrate status'*)
            has_flag migrate-status && exit 1
            printf 'Following migration(s) have not yet been applied:\n'
            cat "$STATE/db/pending" 2>/dev/null || true
            exit 0 ;;
          *'migrate deploy'*) has_flag migrate && exit 1 || { echo 'migrations applied'; exit 0; } ;;
          *'rls/'*) has_flag rls && exit 1 || { echo 'RLS-OK'; exit 0; } ;;
          *'runtime-login-role'*) exit 0 ;;
          *'ops/reference-data'*) has_flag ops && exit 1 || { echo 'OPS-OK'; exit 0; } ;;
          *'ls -1 prisma/migrations'*|*'ls prisma/migrations'*)
            has_flag lsfail && exit 1
            has_flag lsempty && exit 0
            cat "$STATE/db/image_migrations" 2>/dev/null || cat "$STATE/db/applied_migrations"
            exit 0 ;;
          *sha256sum*migration.sql*)
            has_flag sqlfail && exit 1
            mname=$(printf '%s' "$cmd" | grep -oE '[0-9]{14}_[a-zA-Z0-9_]+' | head -1)
            # empty file: valid hash of zero bytes, no content — the script
            # must detect the empty SQL itself, not a missing hash.
            if has_flag sqlempty; then
              printf 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  prisma/migrations/%s/migration.sql\n' "$mname"
              exit 0
            fi
            h=$(migration_sql "$mname" | sha256sum | cut -d' ' -f1)
            printf '%s  prisma/migrations/%s/migration.sql\n' "$h" "$mname"
            # combined extraction: sha256sum && cat in one invocation
            case "$cmd" in *cat*) migration_sql "$mname" ;; esac
            exit 0 ;;
          *migration.sql*)
            has_flag sqlfail && exit 1
            has_flag sqlempty && exit 0
            mname=$(printf '%s' "$cmd" | grep -oE '[0-9]{14}_[a-zA-Z0-9_]+' | head -1)
            migration_sql "$mname"
            exit 0 ;;
          *) exit 0 ;;
        esac ;;
      *) exit 0 ;;
    esac ;;
  exec)
    case "$*" in
      *pg_isready*) exit 0 ;;
      *pg_restore*) has_flag restore && exit 1 || exit 0 ;;
      *psql*)
        if has_flag restorepartial && printf '%s' "$*" | grep -q 'order_items'; then
          exit 1
        fi
        answer_query "$*" ;;
      *) exit 0 ;;
    esac ;;
  rm|stop|kill) exit 0 ;;
  *) exit 0 ;;
esac
exit 0
