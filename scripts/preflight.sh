#!/usr/bin/env bash
# Pre-flight before the final runs. Nothing here runs a task.
#
#   scripts/preflight.sh [ids-file]        exit 0 = all checks pass (warnings allowed), 1 = something failed
#
# Checks: keys present in .env (names only; values never printed, never put in argv: curl reads the auth header from
# stdin), Docker up and both images present, Harbor version, free disk and RAM, one tiny request each to NVIDIA (A and
# B), Gemini (M) and Groq (engine + fallback model), the policy loads (in the trp-pi container, no network), the
# held-out file exists and parses, no tuning task is in it, and (info) the git tag / code freeze and sleep inhibitors.
# The tiny requests use max 8 output tokens: 4 calls in total, well inside every free-tier limit.
set -uo pipefail
cd "$(dirname "$0")/.."
FAILS=0; WARNS=0
ok()   { printf '  ok    %s\n' "$*"; }
warn() { printf '  WARN  %s\n' "$*"; WARNS=$((WARNS + 1)); }
fail() { printf '  FAIL  %s\n' "$*"; FAILS=$((FAILS + 1)); }

echo "== keys (.env) =="
if [ -f .env ]; then
  set -a; . ./.env; set +a
  for k in NVIDIA_API_KEY GEMINI_API_KEY GROQ_API_KEY; do
    v="${!k:-}"; if [ -n "$v" ]; then ok "$k present (${#v} chars)"; else fail "$k missing or empty"; fi
  done
  git check-ignore -q .env && ok ".env is git-ignored" || fail ".env is NOT git-ignored"
else
  fail ".env missing"
fi

echo "== docker, harbor =="
if docker info >/dev/null 2>&1; then
  ok "docker daemon up ($(docker version --format '{{.Server.Version}}' 2>/dev/null))"
  for img in trp-pi:1.7.0 trp-pi-routed:1.7.0; do
    docker image inspect "$img" >/dev/null 2>&1 && ok "image $img" || fail "image $img missing (scripts/install_plugin.sh)"
  done
else
  fail "docker daemon not reachable"
fi
hv="$(PATH="$HOME/.local/bin:$PATH" harbor --version 2>/dev/null | grep -Eo '[0-9]+\.[0-9]+\.[0-9]+' | head -1)"
[ "$hv" = 0.28.0 ] && ok "harbor $hv" || fail "harbor 0.28.0 needed, found '${hv}'"

echo "== disk, RAM =="
for d in . "$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || echo /var/lib/docker)"; do
  avail_g=$(df -BG --output=avail "$d" 2>/dev/null | tail -1 | tr -dc 0-9)
  [ -n "$avail_g" ] || { warn "cannot read free disk for $d"; continue; }
  if [ "$avail_g" -lt 20 ]; then fail "disk $d: ${avail_g} GB free (< 20 GB)"
  elif [ "$avail_g" -lt 50 ]; then warn "disk $d: ${avail_g} GB free (< 50 GB; task images are several GB each)"
  else ok "disk $d: ${avail_g} GB free"; fi
done
mem_total_g=$(awk '/^MemTotal/ {printf "%d", $2/1048576}' /proc/meminfo)
mem_avail_g=$(awk '/^MemAvailable/ {printf "%.1f", $2/1048576}' /proc/meminfo)
mem_avail_i=${mem_avail_g%.*}
if [ "$mem_avail_i" -lt 2 ]; then fail "RAM: ${mem_avail_g} GB available of ${mem_total_g} GB (< 2 GB: close other apps)"
elif [ "$mem_avail_i" -lt 4 ]; then warn "RAM: ${mem_avail_g} GB available of ${mem_total_g} GB (< 4 GB)"
else ok "RAM: ${mem_avail_g} GB available of ${mem_total_g} GB"; fi

echo "== providers (one tiny request each) =="
# probe NAME URL HEADER-NAME HEADER-PREFIX KEY-VAR BODY: the header line goes to curl on stdin (-H @-), not argv.
probe() {
  local name="$1" url="$2" hname="$3" hpre="$4" kvar="$5" body="$6" out code t
  [ -n "${!kvar:-}" ] || { fail "$name: skipped, $kvar missing"; return; }
  out="$(mktemp)"
  read -r code t < <(printf '%s: %s%s\n' "$hname" "$hpre" "${!kvar}" | curl -sS -o "$out" -w '%{http_code} %{time_total}\n' \
      --max-time 60 -H @- -H 'Content-Type: application/json' -d "$body" "$url" 2>/dev/null || echo "000 0")
  if [ "$code" = 200 ]; then ok "$name: HTTP 200 in ${t}s"
  else fail "$name: HTTP $code ($(python3 -c 'import json,sys
try:
  d=json.load(open(sys.argv[1])); e=d[0] if isinstance(d,list) else d; e=e.get("error",e)
  print(str(e.get("message",e) if isinstance(e,dict) else e)[:160])
except Exception: print("no JSON body")' "$out"))"; fi
  rm -f "$out"
}
chat() { printf '{"model":"%s","messages":[{"role":"user","content":"Reply with OK."}],"max_tokens":8}' "$1"; }
probe "NVIDIA B (nemotron-3.5-lightning)" https://integrate.api.nvidia.com/v1/chat/completions Authorization "Bearer " NVIDIA_API_KEY "$(chat nvidia/nemotron-3.5-lightning-30b-a3b)"
probe "NVIDIA A (nemotron-3-ultra)" https://integrate.api.nvidia.com/v1/chat/completions Authorization "Bearer " NVIDIA_API_KEY "$(chat nvidia/nemotron-3-ultra-550b-a55b)"
probe "Gemini M (gemini-3.5-flash-lite)" https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent x-goog-api-key "" GEMINI_API_KEY \
  '{"contents":[{"parts":[{"text":"Reply with OK."}]}],"generationConfig":{"maxOutputTokens":8}}'
probe "Groq (gpt-oss-20b, LLM engine)" https://api.groq.com/openai/v1/chat/completions Authorization "Bearer " GROQ_API_KEY "$(chat openai/gpt-oss-20b)"

echo "== policy =="
if out="$(docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges -v "$PWD:/repo:ro" \
     --entrypoint node trp-pi:1.7.0 --input-type=module -e \
     'import { loadPolicy } from "/repo/plugin/routed/src/policy.ts"; const p = loadPolicy();
      console.log(`version ${p.version}, ladder ${p.ladder.map((r) => r.rung).join(" > ")}, start ${p.start_rung ?? "?"}`);' 2>&1)"; then
  ok "policy.yaml loads: $(echo "$out" | tail -1)  sha256 $(sha256sum plugin/routed/policy.yaml | cut -c1-12)"
else
  fail "policy.yaml does not load: $(echo "$out" | tail -3 | tr '\n' ' ')"
fi

echo "== held-out ids =="
IDS_FILE="${1:-}"
if [ -z "$IDS_FILE" ]; then
  if [ -f config/heldout_ids.txt ]; then IDS_FILE=config/heldout_ids.txt; elif [ -f HELDOUT.md ]; then IDS_FILE=HELDOUT.md; fi
fi
if [ -z "$IDS_FILE" ] || [ ! -f "$IDS_FILE" ]; then
  fail "no held-out file (config/heldout_ids.txt or HELDOUT.md)"
else
  if [ "$IDS_FILE" = HELDOUT.md ]; then
    mapfile -t IDS < <(grep -oE '[A-Za-z0-9_.-]+__[A-Za-z0-9_.-]+-[0-9]+(_[A-Za-z]+)?' HELDOUT.md | awk '!s[$0]++')
  else
    mapfile -t IDS < <(sed -e 's/#.*//' -e 's/[[:space:]]//g' "$IDS_FILE" | grep -v '^$' | sed 's#.*/##' | awk '!s[$0]++')
  fi
  [ "${#IDS[@]}" -gt 0 ] && ok "$IDS_FILE: ${#IDS[@]} ids" || fail "$IDS_FILE: no ids found"
  bad=$(printf '%s\n' "${IDS[@]}" | grep -vE '^[A-Za-z0-9_.-]+__[A-Za-z0-9_.-]+-[0-9]+(_[A-Za-z]+)?$' || true)
  [ -z "$bad" ] || fail "ids that do not look like owner__repo-N[_suffix]: $(echo $bad)"
  tuning=$(ls runs/tuning 2>/dev/null | xargs -I{} ls runs/tuning/{} 2>/dev/null | grep -E '__.*-[0-9]+$' | sed 's/__[A-Za-z0-9]*$//' | sort -u)
  overlap=$(comm -12 <(printf '%s\n' "${IDS[@]}" | sort -u) <(printf '%s\n' $tuning macbre__sql-metadata-553 | sort -u))
  [ -z "$overlap" ] && ok "no tuning task among the held-out ids" || warn "tuning task(s) in the held-out set: $overlap (disclose; tuning runs must be excluded)"
fi

echo "== code freeze, sleep (info) =="
tag="$(git tag --points-at HEAD | grep -E '^final-runs-v[0-9]+$' | sort -V | tail -1 || true)"
dirty="$(git status --porcelain --untracked-files=no -- . ':!runs' ':!traces')"
[ -n "$tag" ] && ok "HEAD $(git rev-parse --short=12 HEAD) tagged $tag" || warn "HEAD $(git rev-parse --short=12 HEAD) has no final-runs-vN tag yet (run_all.sh will refuse)"
[ -z "$dirty" ] && ok "no modified tracked code" || warn "modified tracked files (run_all.sh will refuse): $(echo "$dirty" | tr '\n' ' ')"
# Only a "block"-mode inhibitor on sleep counts ("delay" ones, e.g. NetworkManager's, only postpone suspend).
blockers=$(systemd-inhibit --list --no-pager 2>/dev/null | awk '$NF == "block" && /sleep/' | wc -l)
if [ "$blockers" -gt 0 ]; then ok "sleep blocked by $blockers inhibitor(s)"
else warn "nothing blocks sleep: start the runs under systemd-inhibit (runs/final/README.md)"; fi
if command -v gsettings >/dev/null 2>&1; then
  ac=$(gsettings get org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type 2>/dev/null || echo '?')
  [ "$ac" = "'nothing'" ] && ok "GNOME: no automatic suspend on AC power" || warn "GNOME automatic suspend on AC: $ac"
fi

echo
echo "preflight: $FAILS failed, $WARNS warnings"
[ "$FAILS" -eq 0 ]
