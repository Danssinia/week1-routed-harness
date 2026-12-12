# Failures in the final held-out runs, and the predictions scored

Every failure below comes from the final runs (tag `final-runs-v1`, 2026-12-11): `traces/final/<config>/*/*.jsonl`
(each decision record's `failure_class`, `http_statuses`, `error`, and whether the next call succeeded),
`runs/final/LEDGER.tsv` and `runs/final/<config>/*/*/result.json`. The predictions are in `PREDICTIONS.md`, committed
in `5d3f367` (2026-12-09) and unchanged since (its pointer to `interim/ADMISSION.md`, a Sim Hours file removed at
the final cleanup, resolves in git history at that commit).

## What failed

| # | Failure | Where (config, task, call) | Effect | Scenario |
|---|---|---|---|---|
| 1 | **HTTP 429 ended a run.** NVIDIA "Too Many Requests" on Ultra | A, ytmusicapi. Attempt 1: calls 6, 8, 9, 14–17 (7 × 429). Retry: calls 5, 6, 9, 11, 13–16 (8 × 429) | Each attempt ended after four 429s in a row (Pi gave up). Harbor: `exception_info: None`, reward 0, as for a model failure; our ledger classes it `rate_limited` | **S2** |
| 2 | **HTTP 429, recovered.** NVIDIA, Ultra | Best, fusesoc calls 42, 45; Best, ytmusicapi calls 57, 60, 70, 74 | Pi retried each on the same model; all 6 next calls succeeded. Fusesoc still passed | S2 (did not end the run) |
| 3 | Connect timeout to the provider, recovered | A pyinfra 41; B ytmusicapi 47; Best fusesoc 53–54; Best ytmusicapi 53 | Retried on the same model; succeeded | none |
| 4 | HTTP 502 Bad Gateway, recovered | B fusesoc 4; Best pyinfra 44 | Retried on the same model; succeeded | none |
| 5 | Turn cap (75) reached | B copier, fusesoc, ytmusicapi; A copier; Best copier, ytmusicapi | The 76th request was aborted before it was sent; the verifier ran on the code as it was | none |
| 6 | Task cannot be passed: instruction lacks its Interface text | hermes, all configs | Required tests use a variable the agents were never told (`traces/final/task-checks/nesquena__hermes-webui-330_interface.txt`) | none |
| 7 | Task cannot be passed: live YouTube data changed | ytmusicapi, all configs | The reference solution scores 0 (`traces/final/task-checks/sigma67__ytmusicapi-909_interface.txt`) | none |
| 8 | Wrong or incomplete change (model failure) | every other reward-0 run | Verifier assertion failures, no environment error | none |
| 9 | Attempt stopped by hand, not counted | B pyinfra, during environment setup | Moved to `runs/final/aborted/B/`; rerun from scratch (`runs/final/README.md`) | none |

No run lost its trace: all 16 trace files end with a `task_end` receipt and an outcome. No floor fired, no compaction
happened, and every model reported cached tokens.

## Predictions: outcome and Brier score

Outcome 1 = the scenario happened in the final runs. Brier score = mean over the 5 scenarios of (P − outcome)².

| Scenario (`PREDICTIONS.md`) | P | Outcome | Evidence | (P − outcome)² |
|---|---|---|---|---|
| S1 payments work bypasses the floor | 0.10 | 0 | No call touched `payments/` or `auth/`: `floor_applied` 0 and `sensitive_hits` empty in every decision record | (0.10 − 0)² = 0.0100 |
| S2 a provider 429 ends a run quietly and looks like a model failure | 0.70 | **1** | Failure 1: A on ytmusicapi, both attempts; `result.json` `exception_info: None`, reward 0 | (0.70 − 1)² = 0.0900 |
| S3 zero cache hits (cached tokens read under the wrong field) | 0.35 | 0 | Cache hit rates 95.4% (B), 93.2% (A), 91.1% (Best) (`scripts/results.py`) | (0.35 − 0)² = 0.1225 |
| S4 new plugin code throws and tasks die | 0.40 | 0 | 16 of 16 traces end with `task_end`; no plugin error in the agent logs; "Error/no trace" 0 in `runs/final/PROGRESS.md` | (0.40 − 0)² = 0.1600 |
| S5 compaction builds a request the provider refuses | 0.15 | 0 | 0 `compaction` records in `traces/final` | (0.15 − 0)² = 0.0225 |

Sum = 0.0100 + 0.0900 + 0.1225 + 0.1600 + 0.0225 = 0.4050. **Brier score = 0.4050 / 5 = 0.081.**

## Why each prediction was off

- **S2 (0.70, happened).** Right outcome, wrong source: the prediction expected Gemini's free-tier limits, but the
  final ladder never used Gemini (R-COMPAT). The 429s came from NVIDIA's undocumented limits on Ultra. Pacing (6 s
  between Ultra requests) did not prevent them. Our join kept the run from counting as a model failure; Harbor alone
  would not have.
- **S4 (0.40, did not happen).** The largest miss. I expected untested switch-bookkeeping paths to break at scale.
  The seven tuning runs (`runs/tuning/`) exercised those paths before the tag, and the unit tests covered them; in the final runs the
  plugin wrote a complete trace for every task.
- **S3 (0.35, did not happen).** Pi normalises usage across providers, and NVIDIA did cache (in fixed blocks) once
  prompts repeated a long prefix; the earlier zeros came from single-prompt tests.
- **S5 (0.15, did not happen).** With a 75-turn cap and large context windows, no session grew long enough to
  compact.
- **S1 (0.10, did not happen).** None of the five tasks touched a payments or auth path, as expected.
