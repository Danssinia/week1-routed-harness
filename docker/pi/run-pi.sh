#!/usr/bin/env bash
# Run Pi inside Docker. Mounts ONLY ./sandbox as /workspace; keys come from ./.env.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
IMAGE="${PI_IMAGE:-trp-pi:1.7.0}"
ENTRY="${PI_ENTRYPOINT:-pi}"   # e.g. PI_ENTRYPOINT=node for the RPC driver
mkdir -p "$ROOT/sandbox"
exec docker run --rm -i $( [ -t 0 ] && echo -t ) \
  --env-file "$ROOT/.env" \
  --cap-drop ALL --security-opt no-new-privileges \
  --pids-limit 512 --memory 4g \
  -v "$ROOT/sandbox:/workspace" \
  --entrypoint "$ENTRY" \
  "$IMAGE" "$@"
