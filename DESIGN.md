# Routing plugin: design and findings

## Design in one page

- **Where routing happens.** A Pi 1.7.0 extension (`plugin/routed/index.ts`) registers a virtual model `router/auto`.
  Pi calls its `route()` before every LLM request (level 1). `route()` returns only which physical model and effort
  receive the request, which is otherwise unchanged. A sub-task tool (`delegate_subtask`) starts a fresh Pi process
  with a written spec (level 2).
- **How a decision is made.** An engine proposes a rung: the rules engine, or the Groq LLM engine at decision points.
  Hard guards then apply (allow-list, model compatibility, cost ceiling, no-switch rules), and floors come last.
  Policy: `plugin/routed/policy.yaml`, explained in `POLICY.md`.
- **Economics.** Before each call: cache state per model, then stay and switch estimates at list prices. After each
  call: the provider's reported usage and the estimate's error.
- **Evidence.** One JSONL trace record per decision (`traces/SCHEMA.md`), a receipt per task, and `/route`
  explanations. `scripts/results.py` computes results from `runs/` and `traces/` only. `scripts/handcheck_run.py`
  re-derives them from Pi's session log.
- **Ladder in use.** B (Lightning) ↔ A (Ultra). Flash-Lite stays in the policy but is skipped once another model has
  made tool calls (finding 1).

## FINDINGS

Each finding gives the evidence (file, run, call) and what we changed. "Measured" means our own runs. "Documented"
means a vendor page, with what it says.

### 1. Gemini rejects a conversation whose earlier tool calls came from another model (HTTP 400)

- **Measured.** In tuning run `runs/tuning/Best-20261210-114033` (task `macbre__sql-metadata-553`), the router stepped
  up from Lightning to Flash-Lite at call 22 (rule R-UP-STALL). Google answered **HTTP 400**: *"Function call is
  missing a thought_signature in functionCall parts. This is required for tools to work correctly … function call
  `default_api:bash`, position 2"* (status `INVALID_ARGUMENT`). Pi does not retry a 400, so the task ended there.
  Trace: `traces/tuning/Best-20261210-114033/…/macbre__sql-metadata-553__96HAjVx.jsonl`, call 22. Fixture:
  `plugin/routed/test/fixtures/tuning-best-rules-call22.json`.
- **Why.** On a model switch, Pi (`pi-ai transformMessages`) strips signatures and thinking that another model
  produced (`interim/OBSERVATIONS.md` Exp. 1c). The 21 earlier tool calls were Lightning's, so they reached Gemini
  without the `thought_signature` that Gemini 3.5 requires on function calls.
- **Documented.** Google's thought-signature pages (`aistudio.google.com/docs/thought-signatures` → `/docs/thinking`,
  read 2026-12-10) say signatures are needed "to maintain reasoning continuity" and that thought blocks must be resent
  unchanged. They do **not** describe this 400 or any placeholder signature for history from another model.
- **Changed.**
  - `R-COMPAT` (policy 1.1.0): Flash-Lite is skipped once another model has made a tool call, and the step goes to the
    next compatible rung (B → A).
  - Runs that end on a non-429 provider error are classed `provider_error`, not a model failure.
  - A regression test replays the real call 22, which now routes to A.
  - We do **not** fake signatures, because that would rewrite the request.
  - Consequence: the routed ladder is effectively B ↔ A (KNOWN_GAPS #24).

### 2. NVIDIA caches prompts, in fixed blocks, including the previous answer

- **Measured** over every call in the four Phase 2 tuning runs (`traces/tuning/*`, 166 calls with an earlier call on
  the same model):
  - **Lightning** reports cached input only in multiples of **2,112** tokens: 2,112, 10,560, 16,896, …, 38,016.
  - **Ultra** reports only multiples of **4,384** (2 × 2,192): 4,384, 13,152, 17,536, 21,920, …, 39,456. It shows no
    hit while the earlier prompt is under 4,384 tokens (run A, calls 3–4: 3,914 and 3,972 tokens → 0 cached).
  - The cached part is the **previous request plus its answer**, rounded down to whole blocks. Example: run 1, call 6.
    The previous prompt was 16,655 tokens and its answer 466; 17,121 rounds down to 8 × 2,112 = 16,896, the reported
    figure. The rule predicts **162 of 166** cached counts exactly. The 4 misses are all early in a task: the first
    time a prefix is long enough, the provider sometimes has not cached it yet.
  - **Going back to a model keeps its cache.** In run `Best-20261210-114717` the first call back on Lightning (call
    24, after 4 Ultra calls) read 23,232 cached tokens, and the first call back on Ultra (call 32) read 21,920. Both
    equal that model's own last prompt plus answer, in whole blocks.
- **Before Phase 2 we had never seen an NVIDIA cache hit.** The single-prompt tests in `SETUP_NOTES.md` never repeated
  a long enough prefix.
- **Changed (policy 1.3.0).**
  - Per-model `cache_block_tokens`.
  - The estimate caches prompt + answer in whole blocks.
  - A returning model keeps its earlier prefix.
  - The prefix is computed per target model, because each model sees its own thinking and not others'. Run 2, call 32:
    Lightning's view of 29,512 tokens − 4,614 tokens of Lightning thinking ≈ 24,898, against 24,911 reported by Ultra.
- **Effect.** Replaying the estimator over all 171 tuning calls (`scripts/reestimate.mjs`, output
  `runs/tuning/reestimate-2026-12-10.jsonl`):

  | Estimator | Median error | Median \|error\| | Cached tokens exact | Switch calls |
  |---|---|---|---|---|
  | before (whole prefix, no blocks) | −19.7% | 20.3% | 5 / 171 | −46% … +60% |
  | blocks | −0.2% | 5.9% | 165 / 171 | −43% … +61% |
  | blocks + per-model thinking | −0.2% | 5.8% | 167 / 171 | −20% … +7% |

### 3. Google's pricing page says free-tier context caching is "Not available", yet the free key gets cache hits

- **Documented.** `aistudio.google.com/docs/pricing`, Gemini 3.5 Flash-Lite, read 2026-12-10:
  - Free tier: "Context caching price: Not available".
  - Paid tier: $0.03 per 1M cached tokens plus $1.00 per 1M tokens per hour of storage.
- **Measured on our free AI Studio key.** Reported cached input (`cacheRead` > 0):
  - Smoke run (`runs/smoke-pi-gemini/SUMMARY.md`): 200,858 of 297,701 input tokens cached.
  - Model-switch experiment (`interim/OBSERVATIONS.md` Exp. 1 and the thinking-level run): 1,994, 2,003, 2,008,
    2,017, 3,975 and 3,984 cached tokens on same-model, same-effort follow-ups (5/5 hits above ~4.1k prompt tokens).
- **Reading.** The free-tier "Not available" most likely refers to **explicit** context caching (the paid caching
  API), while the hits we see are **implicit** caching, which Google applies automatically. The page does not say this,
  so it is our interpretation.
- **Measured in Phase 2b** (tuning run `Best-20261210-125615`, 38 cache hits on Flash-Lite):
  - Gemini does **not** cache in fixed blocks: 38 distinct counts, no common block size.
  - It caches 86–99.6% of the previous request plus answer (median 95.9%).
  - The estimator keeps the exact count (`cache_block_tokens: null`), so it slightly overstates Gemini's cached part.
- **Why it matters.** Implicit cache hits on Gemini's free tier do not save free-tier quota: cached tokens count 1:1
  toward the 250K tokens/min limit (Gemini rate-limits docs, `interim/SOURCES.md`). List-price estimates for Flash-Lite
  use the paid cached price.

### 4. Effort routing works on Gemini, and an effort change can cost a cache miss

- **Measured.** Tuning run `Best-20261210-125615` started on Flash-Lite (tuning-only policy
  `plugin/routed/policies/tuning-start-flash-lite.yaml`).
  - Call 39: R-UP-EDITS moved M-low → M-high (same model, more effort).
  - Call 45: R-DOWN moved it back.
- **The effort reached Google.** In the request payload, `generationConfig.thinkingConfig.thinkingLevel` was `LOW`
  on M-low calls and `HIGH` from call 39 to 44 (trace `payload_observed.thinking_config`).
- **The cost.** The first call at the new effort had **0 cached** tokens out of 81,707, while the next ones were
  cached again. The way back to `LOW` (call 45) kept the cache (79,921 cached). This matches the interim experiment
  (`interim/OBSERVATIONS.md` (d): at most one miss per effort change). The estimator still counts an effort change as
  "staying", which made call 39 its worst estimate (−87%).
- **Also seen in that run:** 7 Gemini HTTP 503s, each retried by Pi on the same model (R-NS-RETRY); no 429s.
  Pacing waits of up to 43 s, from Gemini's 250K tokens/min free limit with 60–85K-token prompts (R-PACE).
- **Not used for held-out runs:** Flash-Lite is unreachable from the B ↔ A ladder (finding 1).

### 5. Smaller findings

- **Harbor reports a run killed by a provider 429 as an ordinary failure** (`exception_info: None`; smoke run,
  `SETUP_NOTES.md`). Our outcome join classes such runs `rate_limited` (and other provider errors `provider_error`),
  never a model failure.
- **Groq free limits, read from response headers** (2026-12-10): `gpt-oss-20b` and `gpt-oss-120b` each 1,000
  requests/day and 8,000 tokens/min, with separate quotas (`traces/tuning/groq-budget-probe-*.json*`). The 200K
  tokens/day figure is not in the headers.
  - One engine consultation costs ~815 Groq tokens (6 real decision contexts).
  - A compact summary cost ~444 tokens but answered wrongly in 5 of 6 cases ("good turns, step up"), so it is not
    used.
- **Pi's `after_provider_response` fires for every NVIDIA/OpenRouter response but only for error responses on Gemini**
  (`interim/OBSERVATIONS.md`), so on Gemini a status comes from the error text.

## Engine choice: rules (recommended) vs Groq

All tuning runs used the same task, `macbre__sql-metadata-553` (`runs/tuning/README.md`):

| Run | Engine | Code | Reward | Switches | List cost | Wall clock |
|---|---|---|---|---|---|---|
| `Best-20261210-114033` | rules | before R-COMPAT | 0 (provider_error, finding 1) | 1 | $0.0064 | 219 s |
| `Best-20261210-123928` | rules | policy 1.3.0 | **1** | 5 | $0.0800 | 448 s |
| `Best-20261210-114717` | Groq, every call | policy 1.1.0 | **1** | 5 | $0.0855 | 533 s |
| `Best-20261210-124808` | Groq, decision points | policy 1.3.0 | **1** | 2 | $0.0455 | 414 s |

**Recommendation: the rules engine is the Best default** (`ROUTER_ENGINE=rules` in `run_config.sh` and
`run_all.sh`). The reasons:

1. **Pass rate is the same.** All three post-fix Best runs passed, on rules and on Groq. One task and one or two runs
   per engine cannot separate them.
2. **The cost difference is within run-to-run noise.** The two Groq runs differ by almost 2× ($0.0855 vs $0.0455) on
   the same task, more than the gap between engines.
3. **Groq would make the engine change mid-batch.** Groq's free tier is 200K tokens/day (your figure) and 8K
   tokens/min (from the response headers). Consulting on 61% of calls (margin 1) cost 25.8K tokens per task, which
   runs out after about 7 tasks. After that the fallback (120b, then rules) would take over partway through the batch,
   so tasks would not be run under the same condition. Margin 0 fits (below), but it consults Groq only where the
   rules engine already sees a reason to move, so Groq adds little.
4. **Rules are deterministic and free.** They are reproducible from the trace, need no extra quota, and add no
   latency (Groq: median 474 ms per consultation).

Groq stays available (`ROUTER_ENGINE=groq`), with `near_margin: 0`. Over all Best tuning traces that consults it on
19% of calls, at 832 tokens per consultation (measured: 31 consultations, 801–928 tokens). That is about 120K tokens
for 10 tasks at cap 75, inside 200K/day. Every decision record says which engine and model actually decided
(`decision.engine_actual`, `decision.engine_usage`).

## Friday budget: 10 held-out tasks × 3 configs

`scripts/friday_budget.py` (outputs `runs/tuning/friday-budget-rules.md` and `-groq.md`) works from the measured
tuning runs:
- seconds per LLM call: A 12.07, B 4.60, Best 7.40;
- per-trial overhead (setup and verifier): 55–87 s;
- Best's model mix: 81% Lightning, 19% Ultra.

It assumes the worst case, where every task uses its whole turn budget. Five of the seven tuning runs hit the cap
of 50; one ended early on the Gemini 400 (finding 1), and the Flash-Lite run finished by itself after 49 calls.

| Turn cap | Hours, concurrency 1 | Concurrency 2, ideal | NVIDIA calls (Ultra / Lightning) | Groq tokens (rules / Groq engine) |
|---|---|---|---|---|
| 50 | 4.5 | 2.2 | 1,530 (607 / 923) | 0 / 81K |
| 75 | 6.2 | 3.1 | 2,280 (904 / 1,376) | 0 / 120K |
| 100 | 7.8 | 3.9 | 3,030 (1,201 / 1,829) | 0 / 160K |

- **Range.** The tuning task sets up fast. The Tuesday litellm task took ~271 s of overhead instead of ~85 s, which
  would add up to ~1.6 h over 30 trials.
- **Recommendation: cap 75, concurrency 1.** That is about 6.2 h, up to ~7.8 h with heavy setups.
  - **Cap.** Cap 50 bound in five of the seven tuning runs: B ran out of turns, and A and three Best runs ended at
    the cap (all passed). 75 gives headroom at +1.7 h. 100 costs another +1.7 h, and with retries it would not leave margin within a
    day.
  - **Concurrency 1:**
    - **Memory.** This host has 10 GB of RAM, and each SWE-rebench task container is configured for 8 GB.
    - **Pacing.** It is per Pi process, so two concurrent tasks would double the request rate per NVIDIA model, past
      what we tested without errors (15/min on Lightning). NVIDIA publishes no limits.
  - The same cap holds for all configs: `run_all.sh` passes one `TURN_CAP` to all three.
  - **Order: interleaved per task.** `run_all.sh` runs B, then A, then Best on each held-out id before the next id,
    so a config-specific problem shows up on the first task rather than hours in. It also lets time-of-day effects
    (provider load) hit the three configs alike.
  - **Before and during the runs:** `scripts/preflight.sh` (keys, Docker, disk and RAM, one tiny request per
    provider, policy, held-out file), a `final-runs-vN` tag with a code freeze that `run_all.sh` enforces, and sleep
    blocked with `systemd-inhibit`. Procedure: `runs/final/README.md`.
