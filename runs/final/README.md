# Final runs (held-out ids)

Configs B, A and Best on every held-out id, interleaved per task (B, then A, then Best for task 1, then task 2, ...),
turn cap 75 for all three, Best engine rules, one trial at a time (see DESIGN.md, Friday budget).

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

## Batches

Each start is appended here by `scripts/run_all.sh`.

| Started (UTC) | Tag | Commit | Turn cap | Best engine | Ids |
|---|---|---|---|---|---|
