#!/usr/bin/env bash
# Run an RPC-driver plan inside the trp-pi container. Usage: run-experiment.sh <plan.json> <name>
# Copies fixture repo + probe extension + driver into ./sandbox/exp (the only mount), runs, then copies
# results to traces/experiments/<name>/.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PLAN="$1"; NAME="$2"
EXP="$ROOT/sandbox/exp"
rm -rf "$EXP" && mkdir -p "$EXP"
cp -r "$ROOT/interim/world/inventory-repo" "$EXP/repo"
cp "$ROOT/plugin/probe/payload-probe.ts" "$ROOT/scripts/experiments/rpc-driver.mjs" "$EXP/"
cp "$PLAN" "$EXP/plan.json"
PI_ENTRYPOINT=node "$ROOT/docker/pi/run-pi.sh" /workspace/exp/rpc-driver.mjs /workspace/exp/plan.json /workspace/exp/out \
  | tee "$EXP/console.log"
DEST="$ROOT/traces/experiments/$NAME"
rm -rf "$DEST" && mkdir -p "$DEST"
cp -r "$EXP/out/." "$DEST/" && cp "$EXP/console.log" "$EXP/plan.json" "$DEST/"
(cd "$EXP/repo" && git diff --no-index "$ROOT/interim/world/inventory-repo" . > "$DEST/repo-changes.diff" || true)
echo "saved to $DEST"
