#!/usr/bin/env bash
# One SWE-rebench task through Harbor with Pi + a free Gemini model, concurrency 1.
# Pi runs inside Harbor's per-task Docker container (no host mounts).
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:$PATH"
DATASET="${DATASET:-swe-rebench/swe-rebench-leaderboard@sha256:ebe7444e313a0d8db94fa541139826eaebe2b0abcd4900c6f73e750494910dca}"
MODEL="${MODEL:-google/gemini-3.5-flash-lite}"
JOB="${JOB:-smoke-$(date +%Y%m%d-%H%M%S)}"
mkdir -p "runs/$JOB"
# --skip-model-parsing-and-provider-mapping: Harbor would otherwise pass `--provider gemini`, which Pi 1.7.0 rejects
#   (Pi calls it `google`). The key is forwarded via an ${VAR} template so its value never appears in argv.
/usr/bin/time -v -o "runs/$JOB/time.txt" \
harbor run -d "$DATASET" -a pi -m "$MODEL" \
  --skip-model-parsing-and-provider-mapping \
  --ae 'GEMINI_API_KEY=${GEMINI_API_KEY}' \
  --ak version=1.7.0 \
  -n 1 -l "${N_TASKS:-1}" -y --env-file .env \
  -o runs --job-name "$JOB" "$@"
