# Results: final held-out runs

**This is the result.** Five held-out SWE-rebench tasks (`HELDOUT.md`), three configurations, one trial each, run on
2026-12-11 with tag **`final-runs-v1`** (commit `552cf6d`, policy 1.3.0), turn cap 75, Best on the rules engine.

- **B**: pinned to Nemotron 3.5 Lightning (`ROUTER_PIN=B`). **A**: pinned to Nemotron 3 Ultra (`ROUTER_PIN=A`).
  **Best**: routed (`router/auto`, B ↔ A).
- Sources: `runs/final/LEDGER.tsv` (one row per trial), `runs/final/<config>/*/*/result.json` (Harbor),
  `traces/final/<config>/*/*.jsonl` (one routing record per LLM call, receipt in `task_end`). The config table is the
  output of `python3 scripts/results.py runs/final/<config>`, run once per config. Per-task figures come from the
  same files (receipt `cost_list_usd`, `switches`; `result.json` phase timestamps).
- Costs are **list-price estimates** in USD. What we paid is **$0** (free tiers). NVIDIA list prices are **borrowed**
  from Fireworks (NVIDIA publishes none); see Disclosures.

## Per configuration

| | B | A | Best |
|---|---|---|---|
| Passed / total | **0 / 5** | **1 / 5** | **1 / 5** |
| Total list cost (5 tasks) | $0.1753 | $2.0577 | $0.5790 |
| … uncached input / cached input / output | $0.0291 / $0.1216 / $0.0246 | $0.4958 / $1.3494 / $0.2124 | $0.2423 / $0.2815 / $0.0553 |
| Cost per passed task = total / passed | n/a (0 passed) | $2.0577 | $0.5790 |
| Paid (free tiers), split the same way | $0 / $0 / $0 | $0 / $0 / $0 | $0 / $0 / $0 |
| Cache hit rate | 95.4% | 93.2% | 91.1% |
| Median latency per LLM call | 3.2 s (n=305) | 5.0 s (n=258) | 3.7 s (n=285) |
| Wall-clock per task, median / mean (setup + agent + verifier) | 617 s / 892 s | 1,206 s / 1,094 s | 646 s / 590 s |
| Agent time per task, median | 476 s | 935 s | 438 s |
| Model switches (5 tasks) | 0 | 0 | 29 (15 B→A, 14 A→B) |

Best costs 28% of A's list price ($0.5790 vs $2.0577) for the same number of passes. A's total is
low on ytmusicapi because both A attempts were cut short by rate limits (below); without that task A spent $2.0310
and Best $0.3878 (19%).

## Per task

Reward (0/1) · list cost · LLM calls (incl. failed ones) · switches. Setup = Harbor environment setup + agent setup,
agent = agent execution, from `result.json`.

| Task | B | A | Best | Setup B / A / Best | Agent B / A / Best |
|---|---|---|---|---|---|
| `nesquena__hermes-webui-330_interface` | 0 · $0.0451 · 51 | 0 · $0.4383 · 43 | 0 · $0.1133 · 32 · 4 sw | 1,707 / 275 / 254 s | 615 / 935 / 438 s |
| `pyinfra-dev__pyinfra-1679_interface` | 0 · $0.0075 · 31 | 0 · $0.3748 · 59 | 0 · $0.0648 · 58 · 4 sw | 157 / 98 / 60 s | 181 / 1,095 / 396 s |
| `copier-org__copier-2646` | 0 · $0.0352 · 76 (cap) | 0 · $0.7258 · 76 (cap) | 0 · $0.1268 · 76 (cap) · 6 sw | 107 / 71 / 119 s | 476 / 2,015 / 548 s |
| `olofk__fusesoc-776_interface` | 0 · $0.0357 · 76 (cap) | **1** · $0.4921 · 74 | **1** · $0.0829 · 55 · 6 sw | 139 / 62 / 57 s | 494 / 627 / 351 s |
| `sigma67__ytmusicapi-909_interface` | 0 · $0.0517 · 76 (cap) | 0 (rate-limited) · $0.0267 · 16 | 0 · $0.1912 · 76 (cap) · 9 sw | 116 / 106 / 124 s | 383 / 97 / 510 s |

"(cap)": the run reached the 75-turn cap; the 76th request was aborted before it was sent.

## Pass rates, and two tasks no model could pass

| | B | A | Best |
|---|---|---|---|
| Over all 5 tasks | 0 / 5 | 1 / 5 | 1 / 5 |
| Over the 3 tasks a correct change can pass (pyinfra, copier, fusesoc) | 0 / 3 | 1 / 3 | 1 / 3 |

Two held-out tasks score 0 for every model, for reasons in the task, not in our harness. Evidence for each task is in
`traces/final/task-checks/<task>.txt` (the task's own reference solution run against its own verifier in the task
image on 2026-12-12, plus the instruction compared with the required tests):

- **hermes-webui-330: the instruction is missing its Interface text.** 3 of its 4 required (FAIL_TO_PASS) tests set
  the environment variable `HERMES_WEBUI_SKIP_ONBOARDING`. The task's `tests/config.json` has a 726-character
  interface text naming it, but `instruction.md` (508 bytes) ends with an empty `## Interface` heading. The agents
  received those 507 characters without the name (session files under `runs/final/*/nesquena__*/*/agent/pi/sessions/`).
- **ytmusicapi-909: a required test depends on live YouTube data that has changed.** 18 of its 25 required tests call
  the live YouTube Music API. One of them, `test_get_playlist_author`, now fails with `KeyError: Unable to find
  'contents'`, because YouTube returns that playlist without its contents. The reference solution scores **0**
  ("3 failed, 22 passed, 14 errors").
- **pyinfra, copier, fusesoc:** the reference solution scores 1, and the instruction states what the tests check.

## Where Best did worse than A

- **Reward:** nowhere. Best and A tied on all 5 tasks (both passed fusesoc only).
- **Cost on ytmusicapi:** Best spent $0.1912 against A's $0.0267, because A's counted attempt stopped on rate limits
  after 16 calls while Best worked to the 75-turn cap (neither could pass).
- **Rate limits:** Best hit 6 HTTP 429s on Ultra (fusesoc calls 42 and 45; ytmusicapi calls 57, 60, 70, 74). Pi
  retried each on the same model and all 6 recovered (`FAILURES.md`).

## Disclosures

- **A's ytmusicapi result is a rate-limit, not a model failure.** Attempt 1 (17 calls, 7 HTTP 429) and the single
  allowed retry (16 calls, 8 HTTP 429) both ended after four 429s in a row from NVIDIA (`runs/final/LEDGER.tsv`,
  class `rate_limited`). The retry counts; attempt 1 is kept in `runs/final/A/` but not counted.
- **Free tiers:** NVIDIA build (A, B) and Google AI Studio; paid cost $0 everywhere. Pacing (R-PACE) applied the same
  gaps in all configs.
- **Borrowed prices:** NVIDIA list prices are Fireworks' listing on OpenRouter (`plugin/routed/policy.yaml`,
  `traces/experiments/nvidia-load/openrouter-prices-2026-12-10.txt`). All costs above are estimates on those prices.
- **Turn cap 75** for all three configs; 6 of 15 counted runs reached it.
- **First-use setup:** B ran first on each task and paid any first-use image cost. On task 1 (hermes) B's environment
  setup took 1,515 s, against 4–5 s for A and Best. The base images for tasks 2–5 were pulled in a separate,
  low-priority process during the batch, so later setups were short for all configs. Agent time is reported apart
  from setup for this reason.
- **Aborted attempt, not counted:** one B attempt on pyinfra was stopped by hand during environment setup (before any
  LLM call) because the user was travelling; it is in `runs/final/aborted/B/` and has no ledger row
  (`runs/final/README.md`).
- **Tool list differs:** Best's system prompt and tool list include `delegate_subtask`; A and B (routing off) do not
  (`plugin/routed/index.ts`, `pi.registerTool`). Best never called it.
- **One trial per task and config.** n = 5; one pass each for A and Best. These figures cannot separate A from Best on
  quality.

## Post-run changes (not a result)

The held-out runs used tag `final-runs-v1` (commit `552cf6d`, policy 1.3.0). After the runs, tag `final-code-v2`
(policy 1.4.0) added rule `R-COLD` (step down while the current model's cache is cold) and an explicit `cache_write`
price per model (equal to the input price for both providers). Best was **not** re-run. A replay of all 297
decisions recorded in `traces/final/Best` through the v2 code (`plugin/routed/test/replay.test.ts`) gives identical
estimates (largest relative difference 4.3e-16, floating-point rounding) and identical models and rules
(0 differences): the current model's cache was never cold mid-task, and every call reported 0 cache-write tokens.
The changes have no effect on the original decisions or results. (The Groq LLM engine's price summary now also
lists `cache_write`; that engine was not used in the final runs.)
