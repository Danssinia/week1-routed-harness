# Routing plugin: design and findings

A Pi 1.7.0 extension that picks the model for every LLM call. Paths are under `plugin/routed/` unless they start
with another folder. Results: `RESULTS.md`; rules and their code: `POLICY.md`.

## Engines and the interface

- **Interface:** `Engine` (`src/types.ts`): `decide(ctx) → Decision` (rung, model, effort, confidence, reason, rule).
  The context holds signals, cache state, estimates, spend and latency, never the conversation.
- **Engines:** `rulesEngine` (`src/engines/rules.ts`, **no LLM**, used in the final runs) and `makeLlmEngine()`
  (`src/engines/llm.ts`, Groq `gpt-oss-20b` at decision points, falls back to rules). `ROUTER_ENGINE` picks one
  (`src/engines/index.ts`: `makeEngine()`).
- **Pipeline:** `src/router.ts`: `decide()` = engine → `applyGuards()` (`src/guards.ts`) → `applyFloors()`
  (`src/floors.ts`): floors come last, in code, for every engine.

## Two routing levels and their context

- **Level 1, each call:** `index.ts` registers the virtual model `router/auto`; Pi calls its `route()` before every
  request, which returns only `{ model, thinkingLevel }`. The request carries Pi's full conversation, unchanged.
- **Level 2, sub-task:** the tool `delegate_subtask` (`index.ts`) starts a fresh Pi process (`src/subtask.ts`:
  `runSubtask()`, `subtaskArgs()`: no session, no extensions, read-only tools). Its only context is the **written
  spec**; it runs on rung B (floors may raise it). **Never called in the final runs** (0 `subtask` records).

## Switch-cost model (R-ECON, `src/economics.ts`)

Before each call, `estimateAll()` prices the next call and the next 5 on every rung. **Prefix:** the last reported
prompt + output, adjusted per target for the thinking it sees (`splitRequest()`, `prefixFor()`). **Cache:**
`CacheTracker.info()`: warm if the model served the last call within its TTL (300 s, assumed); cold if never used,
idle past the TTL, after compaction, or after another model served the turns (its own earlier prefix still counts on
a return). Cached tokens come in whole blocks (Lightning 2,112, Ultra 4,384). **Prices:** cached part at
`cached_input`; the uncached prefix, which the call writes into that model's cache, at the explicit **`cache_write`**
price (policy 1.4.0, after the runs; equals input for both providers, sources in `policy.yaml`); new tokens at
`input`; expected output at `output`. **Use:** `switchPays()` and R-NS-WARM (`src/guards.ts`) keep a warm cache
unless switching pays; **R-COLD** (`src/engines/rules.ts`, 1.4.0, after the runs) steps down after 2 good turns
instead of 4 when the current cache is cold. `actualVsEstimate()` records the error after each call.

**Estimate vs provider-reported usage, final Best runs** (`traces/final/Best/*/*.jsonl`, `actual_vs_estimate`, 285
successful calls, list prices):

| Calls | n | Median $ error | Mean \|error\| | Within ±10% | Prompt tokens (median error) | Cached exact | Estimate vs actual |
|---|---|---|---|---|---|---|---|
| All | 285 | +2.0% | 11.5% | 170 | −0.1% | 273 | $0.5910 vs $0.5790 |
| Stay | 252 | +2.6% | 11.3% | 152 | −0.1% | 241 | $0.4498 vs $0.4240 |
| Switch | 28 | +1.4% | 10.6% | 18 | −0.3% | 27 | $0.1407 vs $0.1543 |
| First call | 5 | −31.7% | 30.0% | 0 | −11.2% | 5 | $0.0005 vs $0.0007 |

Tokens are nearly exact; the error is the output-length guess (mean output so far), so first calls run ~30% low.
Every call reported 0 cache-write tokens.

## What a switch loses

- **The prompt cache:** the new model has nothing of this conversation cached (interim: 0 cached on all 5 calls after
  a switch, `interim/OBSERVATIONS.md` Exp. 1 (b)), unless it served the task within its TTL (final Best: cached
  tokens exact on 27 of 28 switch calls).
- **The other model's reasoning:** Pi's `transformMessages()` drops other models' thinking blocks and signatures;
  text, tool calls and results stay. Interim: 5 → 0 signatures, 18,225 → 14,602 bytes. Final Best: 462 thinking
  blocks left out over 29 switch calls (`switch_loss`, `src/signals.ts`: `switchLoss()`). Quality cost unmeasured.
- **Gemini:** it answers HTTP 400 to another model's unsigned tool calls, so R-COMPAT skips Flash-Lite; the routed
  ladder is B ↔ A.

## Compaction

`index.ts`, `session_compact` handler → `CacheTracker.markCompaction()`: all caches cold, signal window restarts.
The summary request (`reason: "direct"`) stays on the current model. None happened in the final runs.

## The next-call test

Interim (`interim/OBSERVATIONS.md` Exp. 1; evidence `traces/experiments/model-switch-gemini/`: `analysis.md`,
`probe/`, `calls.csv`, `sessions/`): driving Pi over RPC, we switched models mid-session and checked the next
request. (a) Its payload named the new model in the same second (probe seq 9); (b) it had 0 cached tokens; (c) the
other model's thinking and signatures were gone, text and tool calls kept; after switching back, the first model
correctly described the other's code change (12/12 tests passed). Post-run, `test/replay.test.ts` replays all 297
final Best decisions: no difference.

## Findings

1. **Gemini rejects foreign tool-call history** (HTTP 400, `runs/tuning/Best-20261210-114033`, call 22) → R-COMPAT;
   we do not fake signatures (that would rewrite the request).
2. **NVIDIA caches in fixed blocks, including the previous answer** (162 of 166 tuning cached counts exact).
3. **Effort reaches Gemini only;** Pi sends none to NVIDIA. Gemini's free key gets implicit cache hits.
4. **Final runs:** two of five tasks cannot be passed by any model (`RESULTS.md`); NVIDIA 429s cut short both of A's
   ytmusicapi attempts (15 in all) and hit Best six times, all recovered (`FAILURES.md`).

**Disclosure:** with routing on, `delegate_subtask` is registered with a prompt snippet, so Best's tool list and
system prompt include it; A and B (`ROUTER_PIN`) do not (`index.ts`, `if (!pinnedRung)`). Nothing else in a request
changes: `before_provider_request` only observes.
