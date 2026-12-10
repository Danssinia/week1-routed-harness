#!/usr/bin/env bash
# Run one configuration through Harbor, one task at a time, paced for free tiers.
#
#   scripts/run_config.sh {A|B|Best} <ids-file>
#
#   A     routing off, every call pinned to A (nvidia/nemotron-3-ultra-550b-a55b)     ROUTER_PIN=A
#   B     routing off, every call pinned to B (nvidia/nemotron-3.5-lightning-30b-a3b) ROUTER_PIN=B
#   Best  routed by plugin/routed/policy.yaml (engine: $ROUTER_ENGINE, default rules)
#
# All three run the SAME harness: Harbor 0.28.0, Pi 1.7.0, the RoutedPi adapter, virtual model router/auto, the same
# turn cap and the same pacing; only ROUTER_PIN differs. <ids-file>: one task id per line (# comments allowed), e.g.
# BerriAI__litellm-14715 or swe-rebench/BerriAI__litellm-14715.
#
# RUNS_ROOT (default runs): where the job folder goes, e.g. RUNS_ROOT=runs/tuning for tuning runs.
# Pacing: inside each task the plugin waits between requests per model (R-PACE: min interval, Gemini TPM); between
# tasks this script sleeps TASK_GAP_S (default 60). Tasks run one at a time (-n 1).
# Safety: refuses ids listed in config/heldout_ids.txt (if that file exists). Pi runs only in Harbor's task container.
# Keys: read by Harbor from .env and forwarded as ${VAR} templates, so values never appear in argv or logs.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:$PATH"

usage() { echo "usage: $0 {A|B|Best} <ids-file>" >&2; exit 2; }
[ $# -eq 2 ] || usage
CONFIG="$1"
IDS_FILE="$2"

readonly PI_VERSION=1.7.0
readonly HARBOR_VERSION=0.28.0
TURN_CAP="${TURN_CAP:-50}"      # same for every config in a batch (run_all.sh passes one value to all three)
readonly DATASET="swe-rebench/swe-rebench-leaderboard@sha256:ebe7444e313a0d8db94fa541139826eaebe2b0abcd4900c6f73e750494910dca"
readonly GEMINI_RPD=500         # gemini-3.5-flash-lite free tier (SETUP_NOTES.md)
TASK_GAP_S="${TASK_GAP_S:-60}"
RUNS_ROOT="${RUNS_ROOT:-runs}"   # e.g. runs/tuning; joined traces go to the mirror path under traces/
POLICY_FILE="${POLICY_FILE:-}"  # tuning only: a policy file under plugin/routed/ (e.g. policies/tuning-start-flash-lite.yaml)
ENGINE="${ROUTER_ENGINE:-rules}"

[[ "$TURN_CAP" =~ ^[0-9]+$ ]] || { echo "TURN_CAP must be an integer" >&2; exit 2; }
case "$CONFIG" in
  A) PIN=A ;;
  B) PIN=B ;;
  Best) PIN="" ;;
  *) usage ;;
esac
[ -f "$IDS_FILE" ] || { echo "ids file not found: $IDS_FILE" >&2; exit 2; }
[ -f .env ] || { echo ".env missing (keys)" >&2; exit 2; }
case "$ENGINE" in rules|llm|groq) ;; *) echo "ROUTER_ENGINE must be rules, llm or groq (alias of llm)" >&2; exit 2 ;; esac

got_harbor="$(harbor --version 2>/dev/null | grep -Eo '[0-9]+\.[0-9]+\.[0-9]+' | head -1)"
[ "$got_harbor" = "$HARBOR_VERSION" ] || { echo "need Harbor $HARBOR_VERSION, found '${got_harbor}'" >&2; exit 1; }

mapfile -t IDS < <(sed -e 's/#.*//' -e 's/[[:space:]]//g' "$IDS_FILE" | grep -v '^$' | awk '!seen[$0]++')
[ "${#IDS[@]}" -gt 0 ] || { echo "no task ids in $IDS_FILE" >&2; exit 2; }

# Held-out ids: refused everywhere EXCEPT a final run (ALLOW_HELDOUT=1 with RUNS_ROOT=runs/final, set by run_all.sh).
ALLOW_HELDOUT="${ALLOW_HELDOUT:-0}"
if [ "$ALLOW_HELDOUT" = 1 ] && [ "$RUNS_ROOT" != runs/final ]; then echo "ALLOW_HELDOUT=1 only with RUNS_ROOT=runs/final" >&2; exit 2; fi
if [ "$ALLOW_HELDOUT" != 1 ] && [ -f config/heldout_ids.txt ]; then
  bad="$(sed -e 's/#.*//' -e 's/[[:space:]]//g' config/heldout_ids.txt | grep -v '^$' | sed 's#.*/##' | sort -u \
        | comm -12 - <(printf '%s\n' "${IDS[@]}" | sed 's#.*/##' | sort -u) || true)"
  if [ -n "$bad" ]; then echo "refusing: held-out ids in $IDS_FILE:" >&2; echo "$bad" >&2; exit 3; fi
fi

if [ "$CONFIG" = Best ] && [ $(( ${#IDS[@]} * TURN_CAP )) -gt "$GEMINI_RPD" ]; then
  echo "warning: ${#IDS[@]} tasks x ${TURN_CAP} turns could exceed Gemini's ${GEMINI_RPD} requests/day if routing used M on every call" >&2
fi

JOB="${JOB:-${CONFIG}-$(date -u +%Y%m%d-%H%M%S)}"   # run_all.sh passes a fixed JOB (resume)
ATTEMPT_SUFFIX="${ATTEMPT_SUFFIX:-}"                 # run_all.sh: "__retry1" for the one retry
OUT="$RUNS_ROOT/$JOB"
TRACES_OUT="traces/${OUT#runs/}"
mkdir -p "$OUT"
INFO="$OUT/RUN_INFO.txt"
[ -n "$ATTEMPT_SUFFIX" ] || [ ! -f "$INFO" ] || INFO="$OUT/RUN_INFO-$(date -u +%Y%m%d-%H%M%S).txt"
[ -z "$ATTEMPT_SUFFIX" ] || INFO="$OUT/RUN_INFO${ATTEMPT_SUFFIX}-$(date -u +%Y%m%d-%H%M%S).txt"
{
  echo "config=$CONFIG pin=${PIN:-none} engine=$ENGINE turn_cap=$TURN_CAP pi=$PI_VERSION harbor=$HARBOR_VERSION"
  echo "dataset=$DATASET"
  echo "policy=${POLICY_FILE:-policy.yaml} policy_sha256=$(sha256sum "plugin/routed/${POLICY_FILE:-policy.yaml}" | cut -d' ' -f1)"
  echo "plugin_commit=$(git rev-parse HEAD)$(git diff --quiet -- plugin || echo '-dirty')"
  echo "started=$(date -u +%FT%TZ) tasks=${#IDS[@]}"
} > "$INFO"
cat "$INFO"

AE=(--ae 'NVIDIA_API_KEY=${NVIDIA_API_KEY}' --ae 'GEMINI_API_KEY=${GEMINI_API_KEY}' --ae "ROUTER_ENGINE=$ENGINE")
if [ "$ENGINE" != rules ]; then AE+=(--ae 'GROQ_API_KEY=${GROQ_API_KEY}'); fi
if [ -n "$PIN" ]; then AE+=(--ae "ROUTER_PIN=$PIN"); fi
if [ -n "$POLICY_FILE" ]; then
  case "$RUNS_ROOT" in runs/tuning*) ;; *) echo "POLICY_FILE is for tuning runs only (RUNS_ROOT=runs/tuning...)" >&2; exit 2 ;; esac
  [ -f "plugin/routed/$POLICY_FILE" ] || { echo "no such policy: plugin/routed/$POLICY_FILE" >&2; exit 2; }
  AE+=(--ae "ROUTER_POLICY=/installed-agent/routed-plugin/$POLICY_FILE")
fi

i=0
for id in "${IDS[@]}"; do
  i=$((i + 1))
  INC=(-i "$id")
  [[ "$id" == */* ]] || INC+=(-i "*/$id")
  echo "[$i/${#IDS[@]}] $id"
  PYTHONPATH="$PWD" /usr/bin/time -v -o "$OUT/time-${id//\//_}.txt" \
  harbor run -d "$DATASET" -a plugin.harbor_agent:RoutedPi -m router/auto \
    --skip-model-parsing-and-provider-mapping \
    --ak version="$PI_VERSION" --ak max_turns="$TURN_CAP" \
    "${AE[@]}" "${INC[@]}" \
    -n 1 -y --env-file .env -o "$OUT" --job-name "${id//\//_}${ATTEMPT_SUFFIX}" || echo "harbor exited non-zero for $id (see $OUT)" >&2
  if [ "$i" -lt "${#IDS[@]}" ]; then sleep "$TASK_GAP_S"; fi
done

echo "finished=$(date -u +%FT%TZ)" >> "$INFO"
for sub in "$OUT"/*/; do python3 scripts/trace_join.py "$sub" --out "$TRACES_OUT/$(basename "$sub")" >/dev/null || true; done
[ "${SKIP_RESULTS:-0}" = 1 ] || python3 scripts/results.py "$OUT"
