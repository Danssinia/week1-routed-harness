# Tuning runs (Phase 2 smoke test). NOT results: keep out of RESULTS.md

Task used for tuning (from `swe-rebench/swe-rebench-leaderboard@sha256:ebe7444e…`, the pinned dataset):

| Task id | Why chosen | Picked |
|---|---|---|
| `macbre__sql-metadata-553` | smallest gold patch in the dataset (1 changed line, 1 file), 1 FAIL_TO_PASS + 1 PASS_TO_PASS test, 346-char issue, small library | 2026-12-10 |

Held-out check: on 2026-12-10 the repo has **no `HELDOUT.md` and no `config/heldout_ids.txt`**, so this id could not be
checked against a held-out list. **If `macbre__sql-metadata-553` later appears in HELDOUT.md, exclude every run in this
folder (and `traces/tuning/`) and say so.**

Ids file: `runs/tuning/ids-smoke.txt`. Runs: `RUNS_ROOT=runs/tuning scripts/run_config.sh {Best|A|B} runs/tuning/ids-smoke.txt`.

## Smoke test, 2026-12-10 (tuning only: these figures are NOT results)

All four runs: Harbor 0.28.0, Pi 1.7.0, adapter `plugin.harbor_agent:RoutedPi`, model `router/auto`, turn cap 50, one task.
Figures from `scripts/results.py` (`runs/tuning/results-smoke.json`), each re-derived by hand with
`scripts/handcheck_run.py` from Pi's session log and Harbor's `result.json`: all match (see the note on switches).

| Run | Config | Plugin commit | Reward | LLM calls | Trial wall clock | Model mix | Switches | Cache hit | Median call latency | List-price cost |
|---|---|---|---|---|---|---|---|---|---|---|
| `Best-20261210-114033` | Best, rules | `98af517` | 0 (**provider_error**) | 22 | 218.6 s (3.6 min) | 21 B, 1 M | 1 (B→M-low, HTTP 400) | 88.5% | 2.9 s | $0.0064 |
| `Best-20261210-114717` | Best, groq | `cabcb1d` | **1** | 51 (cap) | 532.6 s (8.9 min) | 39 B, 12 A | 5 (+1 never sent) | 89.2% | 4.4 s | $0.0855 |
| `A-20261210-115811` | A (Ultra pinned) | `96f162c` | **1** | 51 (cap) | 699.9 s (11.7 min) | 51 A | 0 | 89.0% | 8.9 s | $0.2679 |
| `B-20261210-121105` | B (Lightning pinned) | `5b69fd7` | 0 (failed) | 51 (cap) | 290.3 s (4.8 min) | 51 B | 0 | 93.4% | 3.4 s | $0.0181 |

Paid cost: $0 in every run (free tiers). LLM calls = assistant messages in Pi's session, including the request aborted by
the 50-turn cap (Harbor's max_turns extension) in the three capped runs.

- **Plugin loaded in Harbor:** the first record of every trace is `plugin_loaded` (Pi 1.7.0, `router/auto`), written to
  `/logs/agent/routing/` in the task container and copied to `agent/routing/`.
- **No 429 and no 503 in any run.** The only HTTP error: run 1, call 22, **400 from Gemini** ("Function call is missing a
  thought_signature"), after the router switched B → M-low. Fixed in `cabcb1d` (`R-COMPAT`: no Flash-Lite after other
  models' tool calls; such runs now class `provider_error`, not a model failure).
- **Groq engine live:** run 2 made 50 live Groq decisions, median 485 ms (249–1,586 ms), **0 fallbacks**. The fallback
  was proven live separately: `traces/tuning/groq-engine-check.txt` (1 ms timeout → rules engine).
- **NVIDIA caching: yes.** Lightning reports cached input in blocks of 2,112 tokens (first hit at call 3 or 4), Ultra in
  blocks of 2,192. Returning to a model within minutes re-used its earlier prefix (run 2: 23,232 and 21,920 cached on
  the first call back), so the "switch = whole prefix uncached" estimate was 188% and 276% too high there. Fixed in `96f162c`.
- **Estimates:** prompt size is right (median estimate/actual 0.998–0.999). List cost runs low at the median
  (-11% to -22%) because the cache is block-granular.
- **Switch count note:** Pi's session counts 6 model changes in run 2; `results.py` counts 5, because the 6th (call 51)
  was aborted by the turn cap before it was sent (`96f162c`).

## Phase 2b, 2026-12-10 (tuning only)

| Run | Config | Policy | Reward | LLM calls | Trial wall clock | Model mix | Switches | Cache hit | List cost |
|---|---|---|---|---|---|---|---|---|---|
| `Best-20261210-123928` | Best, rules | 1.3.0 | **1** | 51 (cap) | 447.7 s | B + A | 5 (+1 never sent) | 90.9% | $0.0800 |
| `Best-20261210-124808` | Best, Groq (decision points, margin 1) | 1.3.0 | **1** | 51 (cap) | 414.3 s | B + A | 2 (+1 never sent) | 90.9% | $0.0455 |
| `Best-20261210-125615` | Best, rules, **starts on Flash-Lite** | 1.3.0-tuning-start-flash-lite | **1** | 49 (42 ok, 7 × 503) | 926.5 s | M only (M-low, M-high) | 2 effort switches | 88.1% | $0.1838 |

Every figure was hand-checked against Pi's session log and `result.json` (`scripts/handcheck_run.py`); all match.
- **`Best-20261210-123928`:** its trace join and results step did not run at the end, because `run_config.sh` was
  edited while that run was executing it. Both were run by hand afterwards (same scripts). The Harbor run itself was
  unaffected.
- **Groq run:** 31 Groq consultations, 832 tokens each (801–928), 25,781 tokens for the task, median 474 ms. 0
  fallbacks, 0 HTTP errors. This run used `near_margin: 1`; the policy now ships `near_margin: 0` (DESIGN.md, engine
  choice).
- **Flash-Lite run:** effort routing on Gemini shown (DESIGN.md finding 4). 7 × HTTP 503 (Pi retried each), 0 × 429.
- **Estimator replay** over every tuning call: `runs/tuning/reestimate-2026-12-10.jsonl` (DESIGN.md finding 2).
- **Budget:** `runs/tuning/friday-budget-rules.md`, `runs/tuning/friday-budget-groq.md`.
