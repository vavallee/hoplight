#!/usr/bin/env bash
# Start a HopLight image against the simulated mesh and wait for /healthz to
# answer 200. On failure, print the container logs and exit non-zero.
# Usage: smoke.sh <image> [platform]   (platform such as linux/arm64)
set -euo pipefail

image=${1:?usage: smoke.sh <image> [platform]}
platform=${2:-}
port=${SMOKE_PORT:-18080}
timeout_seconds=${SMOKE_TIMEOUT:-90}

platform_args=()
if [ -n "$platform" ]; then
  platform_args=(--platform "$platform")
fi

container=$(docker run -d "${platform_args[@]}" -p "127.0.0.1:$port:8080" \
  -e HOPLIGHT_RADIO_TRANSPORT=sim \
  -e HOPLIGHT_BOOTSTRAP_ADMIN_PASSWORD=smoke-test-only \
  "$image")
trap 'docker rm -f "$container" > /dev/null' EXIT

for _ in $(seq "$timeout_seconds"); do
  if [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/healthz" || true)" = 200 ]; then
    echo "$image ${platform:-native} answered /healthz with 200"
    exit 0
  fi
  if [ "$(docker inspect -f '{{.State.Running}}' "$container")" != true ]; then
    break
  fi
  sleep 1
done

echo "$image ${platform:-native} did not answer /healthz with 200; container logs:" >&2
docker logs "$container" >&2
exit 1
