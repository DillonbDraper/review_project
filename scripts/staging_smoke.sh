#!/usr/bin/env bash
# Disposable production smoke. No host/cloud environment files are read.
set -euo pipefail
image=${1:?usage: staging_smoke.sh IMAGE}
name="staging-smoke-${GITHUB_RUN_ID:-$$}-${GITHUB_RUN_ATTEMPT:-0}"
network="$name-net"
db="$name-db"
app="$name-app"
# Generated public dummy only; directory stays private, file is readable by nobody
# inside the container through a single-file read-only bind mount.
dummy_dir=$(mktemp -d)
printf '%s' 'staging-smoke-dummy-only-0123456789abcdef' > "$dummy_dir/secret"
chmod 0444 "$dummy_dir/secret"
cleanup() {
  rm -rf "$dummy_dir"
  docker rm -fv "$app" "$db" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
}
trap cleanup EXIT
# Internal network has no route to Supabase or any external service.
docker network create --internal "$network" >/dev/null
docker run -d --name "$db" --network "$network" --network-alias db \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=smoke postgres:17-bookworm >/dev/null
ready=false
for _ in {1..60}; do
  if docker exec "$db" pg_isready -U postgres >/dev/null 2>&1; then ready=true; break; fi
  sleep 1
done
[[ "$ready" == true ]] || { echo 'Disposable PostgreSQL did not start'; exit 1; }
env_args=(-e DATABASE_URL=ecto://postgres:postgres@db/smoke
  -e DATABASE_SSL=false -e ECTO_IPV6=false -e PHX_HOST=localhost -e PORT=8080
  -e POOL_SIZE=3 -e SECRET_KEY_BASE=ci-only-disposable-secret-key-base-not-used-outside-smoke-0123456789abcdef
  -e RESEND_API_KEY=ci-only-not-a-real-api-key
  -e CONFERENCE_ICE_CONFIG=/app/conference/staging-ice.json
  --mount "type=bind,source=$dummy_dir/secret,target=/app/secrets/conference-turn-secret,readonly")
for _ in 1 2; do
  docker run --rm --network "$network" "${env_args[@]}" "$image" \
    /app/bin/review_project eval 'ReviewProject.Release.migrate()'
done
# Local credential derivation only: no TURN/DNS contact and no credential output.
docker run --rm --network "$network" "${env_args[@]}" "$image" \
  /app/bin/review_project eval 'config = Application.fetch_env!(:review_project, :conference_ice); {:ok, %{servers: [_, relay], expires_at: 4600, refresh_after: 1800}} = ReviewProject.Rooms.ICE.issue("smoke-seat", config, 1000); expected = :crypto.mac(:hmac, :sha, "staging-smoke-dummy-only-0123456789abcdef", "4600:smoke-seat") |> Base.encode64(); if relay.credential != expected, do: raise("ICE credential derivation failed")'
# Check the compiled socket registry, not a misleading ordinary GET /signaling.
docker run --rm --network "$network" "${env_args[@]}" "$image" \
  /app/bin/review_project eval 'if Enum.any?(ReviewProjectWeb.Endpoint.__sockets__(), fn {path, _, _} -> path == "/signaling" end), do: raise("production signaling socket exposed")'
docker run -d --name "$app" --network "$network" --cpus=1 --memory=1g \
  "${env_args[@]}" "$image" >/dev/null
# Internal bridges do not publish ports on Docker 29. The Linux Docker host can
# reach the bridge address directly, without giving the release external egress.
address=$(docker inspect --format "{{(index .NetworkSettings.Networks \"$network\").IPAddress}}" "$app")
[[ -n "$address" ]] || { echo 'Release has no internal bridge address'; exit 1; }
base="http://$address:8080"
ready=false
for _ in {1..90}; do
  if curl -fsS -H 'X-Forwarded-Proto: https' "$base/healthz" >/dev/null; then ready=true; break; fi
  sleep 1
done
[[ "$ready" == true ]] || { echo 'Release health check failed'; docker logs "$app"; exit 1; }
html=$(mktemp)
trap 'rm -f "$html"; cleanup' EXIT
for page in / /watch; do
  curl -fsS -H 'X-Forwarded-Proto: https' "$base$page" >> "$html"
done
node scripts/staging_assets.mjs "$html" | while IFS= read -r path; do
  curl -fsS -H 'X-Forwarded-Proto: https' "$base$path" >/dev/null
done
for path in /dev/dashboard /dev/mailbox /tidewave/mcp /spikes/webrtc-echo; do
  status=$(curl -sS -o /dev/null -w '%{http_code}' -H 'X-Forwarded-Proto: https' "$base$path")
  [[ "$status" == 404 ]] || { echo "Production-only exclusion failed: $path ($status)"; exit 1; }
done

# Old bodies must be rejected even when malformed; they must never reach parsers.
status=$(curl -sS -o /dev/null -w '%{http_code}' -H 'X-Forwarded-Proto: https' -H 'Content-Type: application/json' --data-binary 'invalid retired upload body' "$base/room-media/retired")
[[ "$status" == 410 ]] || { echo "Retired media rejection failed ($status)"; exit 1; }
