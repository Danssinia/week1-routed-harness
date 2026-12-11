#!/usr/bin/env bash
# Final runs over the held-out ids, interleaved per task: for each id run B, then A, then Best (so a problem with any
# config shows up on the first task, not hours later). One trial at a time, with resume.
#
#   scripts/run_all.sh [ids-file]          run (or resume) everything
#   scripts/run_all.sh --status            short progress summary (also written to runs/final/PROGRESS.md)
#   scripts/run_all.sh --ids [ids-file]    print the ids that would run, one per line, and exit
#
# ids-file: default config/heldout_ids.txt; if missing, ids are read from HELDOUT.md (task ids like owner__repo-123 or
#           owner__repo-123_interface).
# Resume:   a (config, id) whose last attempt ended passed or failed is skipped. Its trials live in
#           runs/final/<config>/<id>/ (first attempt) and runs/final/<config>/<id>__retry1/ (the one retry).
# Retry:    an attempt that ended rate_limited, provider_error, error or no_trace is retried ONCE; every attempt is
#           recorded in runs/final/LEDGER.tsv. results.py counts only the latest attempt per task.
# Same for all configs: TURN_CAP (default below), Pi 1.7.0, Harbor 0.28.0, pacing; Best uses ROUTER_ENGINE (default
# below). Env: TURN_CAP, ROUTER_ENGINE, TASK_GAP_S, CONFIGS ("B A Best"), RUN_CONFIG (for tests: a stand-in script).
# Code freeze (runs/final only): refuses to start unless HEAD carries a final-runs-v* tag and no tracked file outside
# runs/ and traces/ is modified; records the tag in runs/final/README.md; stops before the next trial if HEAD or the
# code changes mid-batch. A fix after the runs start = a new commit + a new tag (final-runs-v2, ...), disclosed there.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT_OUT="${FINAL_ROOT:-runs/final}"   # FINAL_ROOT: tests only
LEDGER="$ROOT_OUT/LEDGER.tsv"
PROGRESS="$ROOT_OUT/PROGRESS.md"
TURN_CAP="${TURN_CAP:-75}"          # recommendation from scripts/friday_budget.py (DESIGN.md); same for every config
ENGINE="${ROUTER_ENGINE:-rules}"    # recommendation (DESIGN.md)
TASK_GAP_S="${TASK_GAP_S:-60}"
CONFIGS="${CONFIGS:-B A Best}"
RUN_CONFIG="${RUN_CONFIG:-scripts/run_config.sh}"
mkdir -p "$ROOT_OUT"
FREEZE=0; [ "$ROOT_OUT" = runs/final ] && FREEZE=1
code_dirty() { [ -n "$(git status --porcelain --untracked-files=no -- . ':!runs' ':!traces')" ]; }
final_tag() { git tag --points-at HEAD | { grep -E '^final-runs-v[0-9]+$' || true; } | sort -V | tail -1; }
[ -f "$LEDGER" ] || printf 'time_utc\tconfig\tid\tattempt\tclass\treward\tturn_cap\tengine\ttrial\tnote\n' > "$LEDGER"

load_ids() {
  local f="${1:-}"
  if [ -z "$f" ]; then
    if [ -f config/heldout_ids.txt ]; then f=config/heldout_ids.txt
    elif [ -f HELDOUT.md ]; then grep -oE '[A-Za-z0-9_.-]+__[A-Za-z0-9_.-]+-[0-9]+(_[A-Za-z]+)?' HELDOUT.md | awk '!s[$0]++'; return
    else echo "no ids: pass an ids file, or add config/heldout_ids.txt or HELDOUT.md" >&2; exit 2; fi
  fi
  sed -e 's/#.*//' -e 's/[[:space:]]//g' "$f" | grep -v '^$' | sed 's#.*/##' | awk '!s[$0]++'
}

status_of() { python3 scripts/trial_status.py "$ROOT_OUT/$1/$2$3"; }   # config id suffix -> "class reward trial"

summary() {
  local ids=("$@") cfg id c1 c2 c   # local: summary() runs inside the main loop and must not clobber its cfg/id
  {
    echo "# Final runs: progress ($(date -u +%FT%TZ))"
    echo
    echo "turn cap $TURN_CAP, Best engine $ENGINE, ids ${#ids[@]}"
    echo
    echo "| Config | Done | Passed | Failed | Rate-limited | Provider error | Error/no trace | Retried | Pending |"
    echo "|---|---|---|---|---|---|---|---|---|"
    for cfg in $CONFIGS; do
      local done=0 pass=0 fail=0 rl=0 pe=0 er=0 rt=0 pend=0
      for id in "${ids[@]}"; do
        read -r c1 _ _ <<<"$(status_of "$cfg" "$id" "")"
        read -r c2 _ _ <<<"$(status_of "$cfg" "$id" "__retry1")"
        local c="$c1"; [ "$c2" != missing ] && { c="$c2"; rt=$((rt + 1)); }
        case "$c" in
          missing) pend=$((pend + 1)); continue ;;
          passed) pass=$((pass + 1)) ;;
          failed) fail=$((fail + 1)) ;;
          rate_limited) rl=$((rl + 1)) ;;
          provider_error) pe=$((pe + 1)) ;;
          *) er=$((er + 1)) ;;
        esac
        done=$((done + 1))
      done
      echo "| $cfg | $done/${#ids[@]} | $pass | $fail | $rl | $pe | $er | $rt | $pend |"
    done
    echo
    [ -f "$ROOT_OUT/CURRENT" ] && echo "running now: $(cat "$ROOT_OUT/CURRENT")" && echo
    echo "last ledger lines:"
    echo '```'
    tail -n 5 "$LEDGER"
    echo '```'
  } > "$PROGRESS"
  cat "$PROGRESS"
}

if [ "${1:-}" = "--ids" ]; then load_ids "${2:-}"; exit 0; fi
if [ "${1:-}" = "--status" ]; then
  mapfile -t IDS < <(load_ids "${2:-}")
  summary "${IDS[@]}"
  exit 0
fi

mapfile -t IDS < <(load_ids "${1:-}")
[ "${#IDS[@]}" -gt 0 ] || { echo "no ids" >&2; exit 2; }
echo "final runs: configs [$CONFIGS] per task, ${#IDS[@]} ids, turn cap $TURN_CAP, Best engine $ENGINE"

if [ "$FREEZE" = 1 ]; then
  TAG="$(final_tag)"; HEAD0="$(git rev-parse HEAD)"
  [ -n "$TAG" ] || { echo "refusing: HEAD is not tagged final-runs-vN (git tag final-runs-v1 && git push origin final-runs-v1)" >&2; exit 4; }
  ! code_dirty || { echo "refusing: tracked files modified outside runs/ and traces/ (code freeze)" >&2; git status --short --untracked-files=no >&2; exit 4; }
  RM="$ROOT_OUT/README.md"
  [ -f "$RM" ] || printf '# Final runs\n\nEach batch start is logged below (appended by scripts/run_all.sh). Code is frozen while runs go;\na fix after runs start means a new commit and a new tag, disclosed here.\n\n| Started (UTC) | Tag | Commit | Turn cap | Best engine | Ids |\n|---|---|---|---|---|---|\n' > "$RM"
  echo "| $(date -u +%FT%TZ) | $TAG | ${HEAD0:0:12} | $TURN_CAP | $ENGINE | ${#IDS[@]} |" >> "$RM"
  echo "code freeze: $TAG at ${HEAD0:0:12}"
fi
freeze_check() {
  [ "$FREEZE" = 1 ] || return 0
  if [ "$(git rev-parse HEAD)" != "$HEAD0" ] || code_dirty; then
    echo "STOP: code changed during the final runs (HEAD or tracked files differ from $TAG). Nothing more is run." >&2
    summary "${IDS[@]}" > /dev/null; exit 5
  fi
}

run_one() {   # config id suffix
  local cfg="$1" id="$2" suf="$3" f
  f="$(mktemp)"; echo "$id" > "$f"
  echo "$cfg $id$suf since $(date -u +%FT%TZ)" > "$ROOT_OUT/CURRENT"
  RUNS_ROOT="$ROOT_OUT" JOB="$cfg" ATTEMPT_SUFFIX="$suf" ALLOW_HELDOUT=1 TURN_CAP="$TURN_CAP" ROUTER_ENGINE="$ENGINE" \
    TASK_GAP_S=0 SKIP_RESULTS=1 "$RUN_CONFIG" "$cfg" "$f" || echo "run_config exited non-zero for $cfg $id$suf" >&2
  rm -f "$f" "$ROOT_OUT/CURRENT"
}
record() {    # config id attempt note
  local c r t
  read -r c r t <<<"$(status_of "$1" "$2" "$([ "$3" = 2 ] && echo __retry1)")"
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$(date -u +%FT%TZ)" "$1" "$2" "$3" "$c" "$r" "$TURN_CAP" "$ENGINE" "$t" "$4" >> "$LEDGER"
  echo "$c"
}

first=1
for id in "${IDS[@]}"; do          # interleaved: each task runs under every config before the next task starts
  for cfg in $CONFIGS; do
    read -r c1 _ _ <<<"$(status_of "$cfg" "$id" "")"
    read -r c2 _ _ <<<"$(status_of "$cfg" "$id" "__retry1")"
    if [ "$c2" != missing ] || [ "$c1" = passed ] || [ "$c1" = failed ]; then
      echo "skip $cfg $id (done: ${c2/missing/$c1})"; continue
    fi
    [ "$first" = 1 ] || sleep "$TASK_GAP_S"
    first=0
    if [ "$c1" = missing ]; then
      freeze_check
      run_one "$cfg" "$id" ""
      c1="$(record "$cfg" "$id" 1 "")"
      echo "$cfg $id attempt 1: $c1"
    fi
    case "$c1" in
      passed|failed) ;;
      *)
        echo "$cfg $id: $c1 -> retrying once"
        sleep "$TASK_GAP_S"
        freeze_check
        run_one "$cfg" "$id" "__retry1"
        c2="$(record "$cfg" "$id" 2 "retry after $c1")"
        echo "$cfg $id attempt 2: $c2"
        ;;
    esac
    summary "${IDS[@]}" > /dev/null
  done
done
summary "${IDS[@]}"
for cfg in $CONFIGS; do [ -d "$ROOT_OUT/$cfg" ] && python3 scripts/results.py "$ROOT_OUT/$cfg"; done
