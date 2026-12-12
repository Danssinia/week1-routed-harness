# Routing plugin: design and findings

A Pi 1.7.0 extension that picks the model for every LLM call of a coding task. Paths below are under
`plugin/routed/` unless they start with another folder. Results: `RESULTS.md`. Rules: `POLICY.md`.

## Engines and the interface

- **Interface.** `Engine` (`src/types.ts`): `decide(ctx: DecisionContext) → Decision` (rung, model, effort,
  confidence, reason, rule). The context holds signals, cache state, stay/switch estimates, spend, latency and the
  tool-call history, never the conversation itself.
- **Engines.** `rulesEngine` (`src/engines/rules.ts`) uses **no LLM**. `makeLlmEngine()` (`src/engines/llm.ts`) asks
  Groq `gpt-oss-20b` at decision points (`isDecisionPoint()`), sending `summarize(ctx)`, and falls back to the rules.
  One setting picks the engine: `ROUTER_ENGINE` (`src/engines/index.ts`: `makeEngine()`). The final runs used rules:
  same tuning pass rate as Groq, deterministic, no quota (tuning table and turn-cap budget: `DESIGN.md` at tag
  `final-runs-v1`).
- **Pipeline.** `src/router.ts`: `decide()` = engine → `applyGuards()` (`src/guards.ts`) → `applyFloors()`
  (`src/floors.ts`), so floors are applied last, in code, for every engine.

## Two routing levels, and what context each gets

- **Level 1, each call.** `index.ts` registers the virtual model `router/auto` (`pi.registerVirtualModel`); Pi calls
  its `route()` before every request. `route()` returns only `{ model, thinkingLevel }`. The request keeps Pi's full
  conversation, unchanged by the plugin. Pi itself (`transformMessages` in pi-ai) drops the other model's thinking on
  a switch (below).
- **Level 2, sub-task.** The tool `delegate_subtask` (`index.ts`, `pi.registerTool`) starts a new Pi process
  (`src/subtask.ts`: `runSubtask()`, flags from `subtaskArgs()`: `--no-session --no-extensions`, read-only tools). Its
  only context is the **written spec** the working model passes; it runs on rung B (floors may raise it) and returns
  a summary. **It was never called in the final runs** (0 `subtask` records in `traces/final`).

## Switch-cost model (R-ECON, `src/economics.ts`)

Before each call `route()` computes, for every rung, the cost of the next call and of the next 5 calls
(`estimateAll()`; horizon `economics.payback_horizon_calls`):

- **Prefix:** the last response's reported prompt + output tokens, adjusted per target model for the thinking each
  model does or does not see (`splitRequest()`, `prefixFor()`); new tokens by chars/4.
- **Cache state:** `CacheTracker.info()`: warm if the model served the last call within its TTL (300 s, assumed);
  cold if never used, idle past the TTL, after a compaction, or if another model served the latest turns (a model's
  own earlier prefix still counts on a return within its TTL). Providers cache whole blocks (Lightning 2,112 tokens,
  Ultra 4,384).
- **Prices:** cached part at `cached_input`; the uncached part of the prefix, which this call writes into the model's
  cache, at the explicit **`cache_write`** price (policy 1.4.0, added after the runs; equal to the input price for
  both providers, sources in `policy.yaml`); new tokens at `input`; expected output at `output`.
- **Use:** `switchPays()` and `R-NS-WARM` (`src/guards.ts`) keep a warm cache unless the switch pays over the horizon.
  **`R-COLD`** (`src/engines/rules.ts`, policy 1.4.0, after the runs) takes an eligible step-down after 2 good turns
  instead of 4 when the current cache is cold (idle or compaction), since leaving costs no extra miss then; a sub-task
  always starts cold. After each call `actualVsEstimate()` records the provider's usage and the error.

### Estimate vs provider-reported usage, final Best runs

Computed from `traces/final/Best/*/*.jsonl` (`actual_vs_estimate` of each decision; 285 successful calls; dollars at
list price):

| Calls | n | Median $ error | Mean \|error\| | Within ±10% | Prompt-token error (median) | Cached tokens exact | Estimate vs actual |
|---|---|---|---|---|---|---|---|
| All | 285 | +2.0% | 11.5% | 170 | −0.1% | 273 / 285 | $0.5910 vs $0.5790 |
| Stay | 252 | +2.6% | 11.3% | 152 | −0.1% | 241 / 252 | $0.4498 vs $0.4240 |
| Switch | 28 | +1.4% | 10.6% | 18 | −0.3% | 27 / 28 | $0.1407 vs $0.1543 |
| First call of a task | 5 | −31.7% | 30.0% | 0 | −11.2% | 5 / 5 | $0.0005 vs $0.0007 |

Token counts are nearly exact; the dollar error comes from guessing the output length (the mean output so far),
which is why first calls, with no history, are about 30% low. Every call reported 0 cache-write tokens.

## What a switch loses

- **The prompt cache.** The new model has none of this conversation cached. Interim experiment: 0 cached tokens on
  all 5 calls after a switch, then a hit on the second call back (`interim/OBSERVATIONS.md`, Experiment 1 (b)). Final
  Best runs: a switch to Ultra read 0 cached tokens unless Ultra had served the task within its TTL, as estimated
  (cached tokens exact on 27 of 28 switch calls, table above).
- **The other model's reasoning.** Pi's `transformMessages()` drops thinking blocks and thought signatures that
  another model produced; text, tool calls and tool results are kept. Interim: 5 → 0 signatures, request
  18,225 → 14,602 bytes. Final Best: the 29 switch calls left out 462 thinking blocks (counted per request;
  `switch_loss` in each decision record, from `src/signals.ts`: `switchLoss()`). The quality cost is not measured.
- **Access to Gemini.** Gemini answers HTTP 400 when the history holds another model's tool calls without
  signatures, so `R-COMPAT` skips Flash-Lite once another model has called a tool; the routed ladder is B ↔ A.

## Compaction

`index.ts`: the `session_compact` handler calls `CacheTracker.markCompaction()`, so every model's cache counts as
cold and the signal window restarts. Pi's compaction summary request (`reason: "direct"`) stays on the current model
without the engine (`route()`). R-COLD may then step down. No compaction happened in the final runs.

## The next-call test

At the interim we tested what the very next call after a switch receives (`interim/OBSERVATIONS.md`, Experiment 1;
evidence in `traces/experiments/model-switch-gemini/`: `analysis.md`, `probe/` request payloads, `calls.csv`,
`sessions/`). Driving Pi over RPC, we switched models mid-session and checked the next request: (a) its payload named
the new model in the same second (probe seq 9); (b) it had 0 cached tokens; (c) the other model's thinking and
signatures were gone while text, tool calls and tool results were kept. After the switch back, the first model
correctly described the second model's code change (12/12 repo tests passed). For the post-run code,
`test/replay.test.ts` replays all 297 final Best decisions and finds no difference.

## Findings

1. **Gemini rejects foreign tool-call history** (HTTP 400, tuning run `runs/tuning/Best-20261210-114033`, call 22)
   → `R-COMPAT`. We do not fake signatures, which would rewrite the request.
2. **NVIDIA caches in fixed blocks, including the previous answer:** 162 of 166 tuning cached counts predicted exactly.
3. **Gemini's free key gets implicit cache hits** although its pricing page says free-tier caching is "Not available".
4. **Effort routing works on Gemini only** (`thinkingLevel` reached the payload); Pi sends no effort to NVIDIA.
5. **Final runs:** two of the five held-out tasks cannot be passed by any model (`RESULTS.md`). NVIDIA rate-limited
   A on one task (15 HTTP 429s over two attempts) and Best six times, all recovered (`FAILURES.md`).

**Disclosure: the configs' prompts differ by one tool.** With routing on (Best), `delegate_subtask` is registered
with a `promptSnippet` and `promptGuidelines`, so Best's tool list and system prompt include it; A and B (routing off,
`ROUTER_PIN`) do not register it (`index.ts`, `if (!pinnedRung)`). The router changes nothing else in a request:
`before_provider_request` only observes and returns `undefined`.
