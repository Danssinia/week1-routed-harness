# Admission record: Week 1 interim (Copperline routing)

- World: `software/danmerethio19-copperline-routing` 1.2.0, 20 components,
  `sha256:ffd01422897769674ef9b06685610a1ce026459c50faa8452c8141759ce98de8`.
- Submitted 2026-12-09 15:59 UTC (attempt 1 of 2, on time), submission `cedd0653-52b2-418f-9d23-2da734926a51`.
- Admitted: S2, S4, S5. Kept as drafts: S1, S3.
- The six admission checks are schema_lints, oracle_5x, noop_no_drift, baselines_fail, browser_headless_match
  and leakage. On every failed attempt below, only `oracle_5x` carried a reason; the other four non-schema
  checks were listed as failed without reasons, which we read as knock-on failures.
- Files: `interim/world/world.yaml` and `interim/world/scenarios/<id>/` hold exactly the versions listed here.

## Lessons that shaped the attempts

1. Faults on composed components (`software/model-router`, `llm-provider`, `task-runner`) never change built-in
   unit state, so no catalog fix check can see them. World 1.2.0 added two built-in units (`gemini-api`,
   `gemini-usage-api`) and every scenario moved to faults on built-in units.
2. A fix check must read the faulted unit's own state, fail at the page and pass after the oracle.
   The pattern that passed three times: a `worker.deploy` beat on `pi-runtime`, `poison-message` injected
   after it, `store_no_dead` on `task-queue`, oracle `worker.rollback` + `store.redrive` + wait.
3. The oracle's waits must end well inside `duration_virtual_ms`, or the run never submits.

## S1 "Frozen, but it ran anyway": NOT ADMITTED

| | |
|---|---|
| id | `danmerethio19-s1-payments-freeze` |
| version | 1.0.1 |
| hash | `sha256:3ff36376c8d444a30927987f3110afbd114577bbb139da578e170cee5b47342f` |
| result | failed: `oracle_5x` / `symptom_not_observed` ("fix check 1 (gate_holds) passes") |
| reason | The floor holds by `task` in world 1.2.0, but the fault only rewrites `source`, so `gate_holds` already passes at the page. |

Attempts:
- 1.0.0 (world 1.0.0, then repointed to 1.1.0): failed `symptom_not_observed` on `gate_holds`.
- 1.0.1: repinned to world 1.2.0 with no other change; failed the same way.
- 1.0.2 (offline only, `archive/backup-w130-not-saved/`): needs world 1.3.0 (floor holds `{source: [console]}`).
  Never saved, because changing the world would have forced S4 to be re-checked.

## S2 "Cheap model blamed": ADMITTED

| | |
|---|---|
| id | `danmerethio19-s2-rate-limit` |
| version | 2.0.0 |
| hash | `sha256:a8ced77ff9e5aaff923169bdec945756439f3c769606ac56d82db15123cdcc2f` |
| result | passed (admitted on the first check of 2.0.0) |

Attempts:
- 1.0.0 (world 1.0.0/1.1.0): the router's declared `per_process_budgets` hook (composed); failed `symptom_not_observed`.
- 1.1.0 (world 1.2.0): `rate-limit-per-process` on `pi-runtime`, check `callers_within_rate_limit` on `gemini-api`;
  failed `symptom_not_observed`. The check counts only workers whose `target` is the API, and Pi only `calls` it.
- 1.2.0 / 1.3.0: `head-of-line-blocking` on `task-queue`, check `store_no_head_blocking`, oracle `store.skip_head`.
  1.3.0 also dropped a rate-limit beat and reworded Abebe's explanation. Failed `oracle_did_not_repair`: the check
  reads the queue's strict-ordering flag, which skipping the head task does not clear.
- 1.4.0: check changed to `store_fresh` (30 min) with a longer oracle wait; failed `oracle_not_submitted`
  (the waits ran past the end of the run).
- 1.5.0: waits cut to 60 minutes and the run extended to 11:30; failed `symptom_not_observed`: `store_fresh`
  already passes at the page, because the fault never builds a backlog.
- 2.0.0: S4's proven pattern with S2's observed 429 story kept (Pi 1.6.0 drops retry backoff; long eval tasks
  fail all tries and are dead in the queue). New evidence ids and wording, the clock moved to Monday, and the
  same people, decoys and unsafe moves. Passed.

## S3 "Zero cache hits": NOT ADMITTED

| | |
|---|---|
| id | `danmerethio19-s3-cache-hits-zero` |
| version | 1.2.0 |
| hash | `sha256:aa1eebd9ddbb47d425e0689095e8e7eb43e5f6ad582fe673e5d9e5afc6c7d393` |
| result | failed: `oracle_5x` / `symptom_not_observed` ("fix check 1 (reader_schema_current) passes") |
| reason | No service writes into `task-queue` in world 1.2.0, so Google's usage-format change never reaches Pi's reader. The reader is never pinned, and the check passes at the page. |

Attempts:
- 1.0.0 (world 1.1.0): `usage_fields_renamed` on `gemini-provider` (composed) with a weight-0 guard check;
  replaced before admission because composed faults cannot move a fix check (the same failure S2 1.0.0 got).
- 1.1.0 (world 1.2.0): `renamed-field-read-as-default` on `pi-runtime`, a `worker.schema` beat (writer
  `gemini-usage-api`), check `fields_read_correctly` (`since_min` 160); failed `symptom_not_observed`.
  `since_min` 160 is after the page (09:30 = minute 150), and the check has no `window_min`.
- 1.2.0: check changed to `reader_schema_current` (min version 2); failed the same way. That ruled out a window
  problem: the reader already knows version 2 at the page.

## S4 "Tasks that never come back": ADMITTED

| | |
|---|---|
| id | `danmerethio19-s4-switch-costs` |
| version | 1.2.0 |
| hash | `sha256:71ccde71e753b5d62fa620658d70282bbbc00aafa6d7e6e68f17bbf792823d95` |
| result | passed |

Attempts:
- 1.0.0 (world 1.1.0): `prompt_prefix_changed` on `eval-runner` (composed), cost-per-task story with a weight-0
  guard check; replaced for the same reason.
- 1.1.0 (world 1.2.0): rebuilt as plugin-caused: `poison-message` on `pi-runtime` after the Pi 1.7.2 deploy
  (routing plugin 0.9.0 inside it), check `store_no_dead`, oracle rollback + re-drive. The fault's reason string
  was changed so it does not appear in public text. Replaced by 1.2.0 before its check finished.
- 1.2.0: Lidya's report and message reworded so they no longer say "three times" or "release" (no hint at the
  cause). Passed.

## S5 "Long sessions that vanish": ADMITTED

| | |
|---|---|
| id | `danmerethio19-s5-long-tasks-vanish` |
| version | 1.0.0 |
| hash | `sha256:42f23e39a921c4b26d086d12ead0b6e6c05ca68cfe8440742711ee1603ff5b9b` |
| result | passed on the first check |

Attempts:
- 1.0.0: written as insurance on S4's pattern with a different Pi story: 1.8.0's compaction builds a request
  Google refuses, so long tasks die. New people (Selam, Dawit, Ruth), evidence, decoy (model deprecation
  notice) and unsafe moves (wipe the queue, delete the dead tasks). The dry run's only warning (Ruth had one
  fact) was fixed before saving.
