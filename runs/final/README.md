# Final runs (held-out ids)

Configs B, A and Best on every held-out id, interleaved per task (B, then A, then Best for task 1, then task 2, ...),
turn cap 75 for all three, Best engine rules, one trial at a time (see DESIGN.md at tag final-runs-v1, Friday budget).

## Procedure

1. Put the held-out ids in `config/heldout_ids.txt` (or `HELDOUT.md`) and commit them.
2. `scripts/preflight.sh` must end with `0 failed` (keys present, Docker, disk and RAM, one tiny request each to
   NVIDIA A and B, Gemini and Groq, the policy loads, the held-out file parses).
3. Tag the commit the runs use and push the tag:
   `git tag final-runs-v1 && git push origin final-runs-v1`
4. Start, with sleep blocked for the length of the batch, plugged in:
   `systemd-inhibit --what=sleep:idle:handle-lid-switch --mode=block --why="final runs" scripts/run_all.sh`
   Progress at any time: `scripts/run_all.sh --status`. Interrupted? Run the same command again: finished trials are
   skipped.

## Code freeze

No code is edited while the runs go. `run_all.sh` enforces it: it refuses to start unless HEAD carries a
`final-runs-vN` tag and no tracked file outside `runs/` and `traces/` is modified, and it stops before the next trial
if HEAD or any tracked code changes. A fix found after the runs start is a new commit with a new tag
(`final-runs-v2`, ...), disclosed below with the trials it affects.

Fixes after the start: none.

## Post-run changes (code, after the batch)

The held-out runs used tag `final-runs-v1` (commit `552cf6d`, policy 1.3.0). After the runs, tag `final-code-v2`
(policy 1.4.0) added rule `R-COLD` (step down while the current model's cache is cold) and an explicit `cache_write`
price per model (equal to the input price for both providers). Best was **not** re-run. A replay of all 297
decisions recorded in `traces/final/Best` through the v2 code (`plugin/routed/test/replay.test.ts`) gives identical
estimates (largest relative difference 4.3e-16, floating-point rounding) and identical models and rules
(0 differences): the current model's cache was never cold mid-task, and every call reported 0 cache-write tokens.
The changes have no effect on the original decisions or results. (The Groq LLM engine's price summary now also
lists `cache_write`; that engine was not used in the final runs.)

## Aborted attempts (not counted)

| Config | Task | Started (UTC) | Stopped (UTC) | Moved to | Reason |
|---|---|---|---|---|---|
| B | pyinfra-dev__pyinfra-1679_interface | 2026-12-11T13:46:55Z | 2026-12-11T13:54:21Z | `runs/final/aborted/B/` | aborted before agent start, user travelling |

The batch was stopped by hand during the environment build of this trial (no LLM call, no ledger row). Its files
are outside `runs/final/<config>/`, so `run_all.sh` resume treats the attempt as never started and `results.py
runs/final/<config>` does not count it. On resume the task runs again from scratch under the same tag.

## Batches

Each start is appended here by `scripts/run_all.sh`.

| Started (UTC) | Tag | Commit | Turn cap | Best engine | Ids |
|---|---|---|---|---|---|
| 2026-12-11T12:31:45Z | final-runs-v1 | 552cf6d5dd2c | 75 | rules | 5 |
| 2026-12-11T15:50:01Z | final-runs-v1 | 552cf6d5dd2c | 75 | rules | 5 |
