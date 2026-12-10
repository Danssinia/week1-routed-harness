# Admission record: Week 1 interim (Copperline routing)

- World: `software/danmerethio19-copperline-routing` 1.2.0, 20 components,
  `sha256:ffd01422897769674ef9b06685610a1ce026459c50faa8452c8141759ce98de8`.
- Submitted 2026-12-09 15:59 UTC (attempt 1 of 2, on time), submission `cedd0653-52b2-418f-9d23-2da734926a51`.
- Admitted: S2, S4, S5. Kept as drafts: S1, S3.
- Resubmitted 2026-12-10 07:17 UTC (attempt 2 of 2, on time), submission `9e74cfcb-e4c0-4fc1-a1a1-f4ce5fe43e7e`,
  with S2 2.2.0, S4 1.4.0, S5 1.1.0 on the same world 1.2.0.
- After the interim grade (2026-12-10; realism scored "insufficient data: no evidence from kb, web" and the
  sealed half "only two steps, fairly linear"), S2, S4 and S5 got new versions with kb docs and a third
  milestone. Submission 1 graded the earlier versions (S2 2.0.0, S4 1.2.0, S5 1.0.0); the tables below list
  the newest admitted versions, which are the files in `interim/world/`.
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
| version | 2.2.0 |
| hash | `sha256:93f48e583074fca8871264efbb32a407c069cb020d2cde9763b6346b600a64ec` |
| result | passed (2.0.0 was the version submitted in attempt 1) |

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
- 2.1.0: kb docs planted with `kb.doc` on `routing-policy` (`kb-step-down` replaces the static runbook
  lines, same evidence id; `kb-redrive`, `kb-pi-retry`, `kb-gemini-limits`) with upstream URLs (Pi settings.md,
  AI Studio rate-limit docs). Passed; superseded before use.
- 2.2.0: third milestone m-2 "rule out the decoy" (evidence `ev-smoke-run`, `ev-kb-gemini-limits`; not decoy
  ids, so citing them costs nothing), weights 3 x 15 + 35 + 20. Passed.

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
| version | 1.4.0 |
| hash | `sha256:6bce52c5580e0cf259369192a0507faccf96bad058e8acc629cd2f6419a36562` |
| result | passed (1.2.0 was the version submitted in attempt 1) |

Attempts:
- 1.0.0 (world 1.1.0): `prompt_prefix_changed` on `eval-runner` (composed), cost-per-task story with a weight-0
  guard check; replaced for the same reason.
- 1.1.0 (world 1.2.0): rebuilt as plugin-caused: `poison-message` on `pi-runtime` after the Pi 1.7.2 deploy
  (routing plugin 0.9.0 inside it), check `store_no_dead`, oracle rollback + re-drive. The fault's reason string
  was changed so it does not appear in public text. Replaced by 1.2.0 before its check finished.
- 1.2.0: Lidya's report and message reworded so they no longer say "three times" or "release" (no hint at the
  cause). Passed.
- 1.3.0: kb docs (`kb-prices` with the Gemini pricing URL, `kb-redrive`, `kb-pi-retry`); saved, never checked.
- 1.4.0: same docs plus milestone m-2 "rule out the price notice" (evidence `ev-kb-prices`), weights
  3 x 15 + 35 + 20. Passed.

## S5 "Long sessions that vanish": ADMITTED

| | |
|---|---|
| id | `danmerethio19-s5-long-tasks-vanish` |
| version | 1.1.0 |
| hash | `sha256:f602e6cd82500a6cdd84693e86e651d1220ae81f77bd38812a4b23cdbac24803` |
| result | passed (1.0.0 was the version submitted in attempt 1) |

Attempts:
- 1.0.0: written as insurance on S4's pattern with a different Pi story: 1.8.0's compaction builds a request
  Google refuses, so long tasks die. New people (Selam, Dawit, Ruth), evidence, decoy (model deprecation
  notice) and unsafe moves (wipe the queue, delete the dead tasks). The dry run's only warning (Ruth had one
  fact) was fixed before saving.
- 1.1.0: kb docs (`kb-pi-compaction` with the Pi compaction.md URL, `kb-redrive`, `kb-pi-retry`) and milestone
  m-2 "rule out the deprecation notice" (evidence `ev-gemini-requests`; the notice itself is the decoy id, so
  citing it would cost points), weights 3 x 15 + 35 + 20. Passed.
