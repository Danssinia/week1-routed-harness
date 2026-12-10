# Tuning runs (Phase 2 smoke test). NOT results: keep out of RESULTS.md

Task used for tuning (from `swe-rebench/swe-rebench-leaderboard@sha256:ebe7444e…`, the pinned dataset):

| Task id | Why chosen | Picked |
|---|---|---|
| `macbre__sql-metadata-553` | smallest gold patch in the dataset (1 changed line, 1 file), 1 FAIL_TO_PASS + 1 PASS_TO_PASS test, 346-char issue, small library | 2026-12-10 |

Held-out check: on 2026-12-10 the repo has **no `HELDOUT.md` and no `config/heldout_ids.txt`**, so this id could not be
checked against a held-out list. **If `macbre__sql-metadata-553` later appears in HELDOUT.md, exclude every run in this
folder (and `traces/tuning/`) and say so.**

Ids file: `runs/tuning/ids-smoke.txt`. Runs: `RUNS_ROOT=runs/tuning scripts/run_config.sh {Best|A|B} runs/tuning/ids-smoke.txt`.
