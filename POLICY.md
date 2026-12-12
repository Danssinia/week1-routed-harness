# Routing policy (version 1.4.0)

This page explains, in plain words, how the routing plugin decides which AI model answers each step of a coding task.
The settings live in [`plugin/routed/policy.yaml`](plugin/routed/policy.yaml). Every rule below has an id such as
`R-CEIL`. The same id appears in the code that enforces it, and an automated test
(`plugin/routed/test/policy-coverage.test.ts`) fails if a rule here has no code or the code has a rule not listed here.

## The three models

| Name | Model | Role | List price, $ per 1M tokens (input / cached input / output) | What we actually pay |
|---|---|---|---|---|
| **A** | `nvidia/nemotron-3-ultra-550b-a55b` | strongest | 0.60 / 0.12 / 2.40, **borrowed** from Fireworks' listing (NVIDIA publishes none) | $0 (free trial) |
| **M** | `google/gemini-3.5-flash-lite` | middle | 0.30 / 0.03 / 2.50, Google's paid-tier list price | $0 (free tier) |
| **B** | `nvidia/nemotron-3.5-lightning-30b-a3b` | cheapest | 0.05 / 0.01 / 0.20, **borrowed** from Fireworks' listing | $0 (free trial) |

The list prices tell us what the same work *would* cost on a paid plan. Every cost estimate the plugin shows is
labelled as list price or paid price, never mixed. Sources: `interim/SOURCES.md`.

**`R-ALLOW`: only these three models.** The router never sends work to any other model. If an engine suggests an
unknown model, the suggestion is replaced by the current one and the trace records why.

## The ladder

The router moves along a ladder, one rung at a time, from cheapest to strongest:

1. **B** (Lightning)
2. **M-low** (Flash-Lite, low reasoning effort)
3. **M-high** (Flash-Lite, high reasoning effort)
4. **A** (Ultra)

Reasoning effort only changes anything on the Google model. Pi sends no effort setting to NVIDIA, so for A and B
the effort is recorded but has no effect (listed in `KNOWN_GAPS.md`).

## Where a task starts and what limits it

- **`R-START`: start cheap.** Every task starts on rung **B**.
- **`R-CEIL`: cost ceiling.** If the task's list-price estimate reaches **$0.50**, the router drops to the cheapest
  rung for the rest of the task. A floor (below) still wins: sensitive work stays on A even past the ceiling, and the
  trace says so.
- **`R-LAT`: latency target.** If the last **3** calls on the current model each took longer than **60 seconds**,
  the router steps down one rung.

## Pacing for free tiers

**`R-PACE`.** Before every request, in every configuration (routed or pinned), the plugin waits if needed so that
each model gets at most one request every few seconds (Flash-Lite: 4 s, from its 15 requests/minute free limit;
Lightning: 4 s and Ultra: 6 s, gaps we tested without errors) and Flash-Lite stays under 250,000 input tokens per
minute. The wait is written in the trace.

## Model compatibility

**`R-COMPAT`: never send a model a history it refuses.** Google's Flash-Lite answers "400 Bad Request: function call is
missing a thought_signature" when the conversation already contains tool calls made by another model (Pi removes the
other model's signatures, and Google requires them). We saw this happen on 2026-12-10: the first tuning run stepped up
from B to Flash-Lite and the task ended on that error. So once another model has used a tool in the task, the
Flash-Lite rungs are skipped: a step up from B goes straight to A, a step down from A goes to B.

## Floors: work that always gets the strongest model

**`R-FLOOR`.** When the task touches a file under **`payments/`** or **`auth/`** (in the task text, a file it reads or
edits, or a command it runs), every later step uses tier **strong** (model A) for the rest of the task. Floors are
checked **after** the engine has answered, in code, so no engine can choose a cheaper model for this work.

## When the router steps up (to a stronger rung)

The router watches what happens in the task, counting from the last time it changed rung:

- **`R-UP-FAIL`.** After a file edit, **2 commands or test runs in a row fail**.
- **`R-UP-EDITS`.** The **same file has been edited 3 or more times**.
- **`R-UP-STALL`.** **8 turns** go by with no successful edit and no command that turned from failing to passing.

When one of these fires, the next step goes one rung up.

## When the router steps down (to a cheaper rung)

**`R-DOWN`.** After **4 good turns in a row** (no failed command, no step-up signal) above the starting rung, the
router steps down one rung. **But only if** the current model's prompt cache is cold, or the switch pays for itself
(see "Switch economics").

**`R-COLD`: take the step down while the cache is cold** (policy 1.4.0, added **after** the final held-out runs,
which used policy 1.3.0). When the current model's cache is cold because it sat idle longer than the cache lifetime
or because Pi compacted the conversation, leaving that model costs no extra cache miss. So the router steps down
after **2** good turns instead of 4 (`step_down.cold_good_turns`). Step-ups still win, and the hard limits below
still apply. A sub-task always starts cold (a fresh, empty context), so it goes to the sub-task rung with no
warm-cache hold. Code: `plugin/routed/src/engines/rules.ts` (`rulesEngine.decide`, the R-COLD branch), cold reasons
from `CacheTracker.info()` (`cold_kind`) in `plugin/routed/src/economics.ts`, sub-tasks in `plugin/routed/index.ts`
(`delegate_subtask`). In the final runs the current model's cache was never cold mid-task (0 of 297 Best decisions,
`plugin/routed/test/replay.test.ts`), so R-COLD would not have changed any decision.

## When the router will not switch

- **`R-NS-TOOL`: never in the middle of a tool run.** While a command or file tool is still executing, the model stays.
- **`R-NS-RETRY`: never on a retry.** If a request failed (for example a 429 "rate limited" from the provider), the
  retry goes to the same model. A rate-limit is logged as a rate-limit, never counted as the model failing.
- **`R-NS-WARM`: not away from a warm cache unless it pays.** If the current model has recently seen this
  conversation (its cache is warm), the router stays unless switching is cheaper over the next few calls.
  Exempt: floors, step-ups, the cost ceiling and the latency rule (those exist for safety, quality or speed).
- **`R-NS-GAP`: no flip-flopping.** At least **2** calls between switches. Floors are exempt.
- **`R-HOLD`.** If no rule fires, the model stays where it is.

## Switch economics

**`R-ECON`.** Before any switch the router writes down two estimates from the size of the conversation so far,
the cache state, and the list prices:

- **stay** = the part the current model has cached, at the cached price, plus the new tokens at the normal price;
- **switch** = the whole conversation at the new model's **cache-write price** (a new model has nothing cached, and
  this call writes the conversation into its cache), plus the new tokens at the normal price.
  Exception, measured on 2026-12-10: when the router goes *back* to a model that served this conversation within its
  cache lifetime, that model's own earlier part of the conversation is still cached, so it counts at the cached price.

Three refinements, all measured on the 2026-12-10 tuning runs (171 calls):
- providers cache whole **blocks**: Lightning 2,112 tokens, Ultra 4,384; the cached part is rounded down to whole blocks
  (Flash-Lite showed no fixed block, so its exact count is used);
- what is cached is the last request **and its answer**;
- each model sees its **own** earlier thinking but not other models', so the conversation is a different size for
  each model.
With these, the median estimate error went from -20% to -0.2%.

**Cache-write price** (policy 1.4.0, after the final runs): every model has an explicit `cache_write` price. Both
providers cache implicitly with no write surcharge, so it equals the input price: Google, "Cache writes have no
surcharge today" (aistudio.google.com/docs/caching, read 2026-12-12); for NVIDIA's borrowed Fireworks prices,
OpenRouter lists a cache-read price but no cache-write price (`traces/experiments/nvidia-load/openrouter-prices-2026-12-12.json`).
Because the two prices are equal, the estimates are the same as under policy 1.3.0.

A switch "pays" when the switch cost now plus the next 4 calls on the new model (cache warm by then) is less than
staying for the same 5 calls. After the call, the router logs what the provider actually reported and how far off
the estimate was.

**`R-COMPACT`: compaction resets the cache.** When Pi shortens a long conversation (compaction), every model's
cache counts as cold.

A model's cache also counts as cold right after a switch away from it, or once it has been idle longer than the
cache lifetime (5 minutes, an assumption we still need to measure; see `KNOWN_GAPS.md`).

## Two levels of routing

- **Level 1: each call.** Each request to a model is routed by the rules above. The router never changes the
  request itself, only which model receives it.
- **`R-SUB`: level 2, sub-tasks.** The working model can hand a self-contained job (for example "run the tests and
  summarise the failures") to a sub-task. A sub-task starts with a fresh, empty conversation and a written
  specification, runs on the cheapest rung **B**, and returns a summary. Floors apply here too: a sub-task
  that names `payments/` or `auth/` runs on A.

## Engines, and which rules are hard limits

Two interchangeable "engines" suggest the next model:

- **Rules engine** (default): applies `R-START`, the step-up rules, `R-LAT`, `R-DOWN` and `R-HOLD`, with no AI involved.
- **AI engine**: a small, fast model (Groq `openai/gpt-oss-20b`) reads a short summary of the task's state (the
  signals, cache state, estimates and prices, never the conversation itself) and suggests a rung. To stay inside
  Groq's free daily budget it is asked only at **decision points**: when a rule would move the model, when a signal is
  one step from its threshold, or every 10th call. Otherwise the rules engine holds. If `gpt-oss-20b` is rate-limited,
  `gpt-oss-120b` (separate free quota) is asked once, then the rules engine. The trace records which engine and
  model actually decided. If it steps up while a
  step-up signal is firing, the move counts as a step-up. A suggestion that matches no rule is tagged **`R-LLM`** and
  gets no exemption. **`R-ENGINE-FALLBACK`:** if it does not answer within 4 seconds, or answers with something
  unusable, the rules engine decides instead.

Whatever the engine suggests then passes through the **hard limits, in this order**: `R-ALLOW`, `R-COMPAT`, `R-CEIL`,
`R-NS-RETRY`, `R-NS-TOOL`, `R-NS-GAP`, `R-NS-WARM`, and last `R-FLOOR`. So a floor always wins, and a retry or a
running tool holds the model for that one call even past the ceiling. Changing only the reasoning effort on the same
model (M-low to M-high or back) does not count as leaving a warm cache: we measured at most one cache miss for that.

Which engine runs is chosen by one setting outside this policy: `ROUTER_ENGINE=rules` or `ROUTER_ENGINE=llm`.

## Every rule and the code that applies it

Policy **1.4.0** (tag `final-code-v2`). The final held-out runs used **1.3.0** (tag `final-runs-v1`): the same rules
except `R-COLD` and the `cache_write` price, both added after the runs. Paths are under `plugin/routed/`.
`test/policy-coverage.test.ts` fails if a rule id is in this file but not in the code, or the reverse.

| Rule | Where it is applied (file: function, line) | Fired in the final Best runs |
|---|---|---|
| `R-START` | `src/engines/rules.ts`: `rulesEngine.decide`, l. 17 | 5 |
| `R-UP-FAIL` | `src/signals.ts`: `computeSignals` (signal), `stepUpRule` l. 149; used in `rules.ts` l. 23–33 | 2 |
| `R-UP-EDITS` | `src/signals.ts`: `stepUpRule` l. 150; `rules.ts` l. 23–33 | 2 |
| `R-UP-STALL` | `src/signals.ts`: `stepUpRule` l. 151; `rules.ts` l. 23–33 | 11 |
| `R-LAT` | `src/engines/rules.ts`: `rulesEngine.decide`, l. 36–40 | 0 |
| `R-DOWN` | `src/engines/rules.ts`: `rulesEngine.decide`, l. 42–45 | proposed 15 times, all redirected by R-COMPAT |
| `R-COLD` (1.4.0) | `src/engines/rules.ts`: `rulesEngine.decide`, l. 47–52; `src/economics.ts`: `CacheTracker.info` (`cold_kind`); `index.ts`: `delegate_subtask` | not in 1.3.0; replay: would have fired 0 times |
| `R-HOLD` | `src/engines/rules.ts` l. 55; `index.ts` `route()` l. 280 (direct requests) | 262 |
| `R-LLM` | `src/engines/llm.ts`: `makeLlmEngine` → `decide`, l. 224 | 0 (rules engine used) |
| `R-ENGINE-FALLBACK` | `src/engines/llm.ts`: `fallback`, l. 131; `src/router.ts`: `decide` (engine throws) | 0 |
| `R-ALLOW` | `src/guards.ts`: `applyGuards`, l. 49–56 | 0 |
| `R-COMPAT` | `src/guards.ts`: `rungCompatible` l. 20, `applyGuards` l. 58–71; history from `signals.ts`: `toolCallModels` | 30 corrections (15 final rule) |
| `R-CEIL` | `src/guards.ts`: `applyGuards`, l. 73–77 | 0 |
| `R-NS-RETRY` | `src/guards.ts`: `applyGuards`, l. 80–82 | 0 (every retry already stayed) |
| `R-NS-TOOL` | `src/guards.ts`: `applyGuards`, l. 84–86 | 0 |
| `R-NS-GAP` | `src/guards.ts`: `applyGuards`, l. 89–92 | 0 |
| `R-NS-WARM` | `src/guards.ts`: `applyGuards` l. 95–106, `switchPays` l. 30 | 0 |
| `R-FLOOR` | `src/floors.ts`: `applyFloors` (after the guards, `src/router.ts`: `decide`); detection `signals.ts`: `sensitiveHits` | 0 |
| `R-ECON` | `src/economics.ts`: `splitRequest`, `prefixFor`, `CacheTracker`, `estimateAll` (l. 173), `actualVsEstimate`; `src/guards.ts`: `switchPays` | estimates on all 297 calls |
| `R-COMPACT` | `index.ts`: `session_compact` handler, l. 220; `src/economics.ts`: `CacheTracker.markCompaction`, l. 125 | 0 compactions |
| `R-PACE` | `src/pacing.ts`: `Pacer.pace`; called in `index.ts` l. 303 (each call) and l. 381 (sub-task) | every call, all configs |
| `R-SUB` | `index.ts`: `delegate_subtask` (`pi.registerTool`, l. 360); `src/subtask.ts`: `runSubtask` | 0 (never called) |
| `R-PIN` | `src/pin.ts`: `resolvePin`, `pinnedDecision`; `index.ts` `route()` l. 275–277 | A and B: every call |

Counts are from `traces/final/Best/*/*.jsonl` (`rule_fired`, `decision.guards`); the replay is
`test/replay.test.ts`.

## Routing off

**`R-PIN`.** Setting `ROUTER_PIN=A` (or `B`, or `M`) turns routing off: every call goes to that model, nothing is
delegated, and the plugin still writes its trace and receipt so pinned runs can be compared with routed ones.

## What you see

- `/route` in Pi explains the latest decisions in plain words.
- At the end of each task, a **receipt** lists the model mix, the cost actually paid ($0 on free tiers), the
  list-price estimate, the cache hit rate, and an *estimate* of what the task would have cost pinned to model A.
- Every decision is one line in a trace file (`traces/`).
