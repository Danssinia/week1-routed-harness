#!/usr/bin/env bash
# One command: install the routing plugin into the pinned Pi (local Docker image trp-pi-routed:1.7.0) and verify it.
# Pi runs only inside the container. Harbor runs do not use this image: plugin/harbor_agent.py uploads the plugin into
# each task container instead.
set -euo pipefail
cd "$(dirname "$0")/.."
PI_VERSION=1.7.0
BASE="trp-pi:${PI_VERSION}"
IMAGE="trp-pi-routed:${PI_VERSION}"
if ! docker image inspect "$BASE" >/dev/null 2>&1; then
  docker build --build-arg PI_VERSION="$PI_VERSION" -t "$BASE" docker/pi
fi
# Context is plugin/routed only, so nothing else from the repo (e.g. .env) reaches the Docker daemon.
docker build --build-arg BASE="$BASE" -t "$IMAGE" -f docker/pi-routed/Dockerfile plugin/routed
got="$(docker run --rm --network none "$IMAGE" --version | tail -1)"
[ "$got" = "$PI_VERSION" ] || { echo "expected Pi $PI_VERSION, image has $got" >&2; exit 1; }
docker run --rm --network none "$IMAGE" --list-models router | grep -q '^router *auto' \
  || { echo "plugin did not register router/auto" >&2; exit 1; }
echo "installed: $IMAGE (Pi $got) with the routing plugin; run with: PI_IMAGE=$IMAGE docker/pi/run-pi.sh --model router/auto ..."
