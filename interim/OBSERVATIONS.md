# Interim observations: model switching, caching, OpenRouter free tier

Date: 2026-12-08. Pi 1.7.0 in `trp-pi:1.7.0` (Docker; only `./sandbox` mounted). All evidence is under `traces/experiments/`.

## Setup (how the experiments were run)

- **Fixture repo:** `interim/world/inventory-repo/`, a small JS library (`inventory.js`, ~100 lines) plus 11 `node:test` tests.
  The runner copies it into `sandbox/exp/repo` for each run, so the original is never touched.
- **Driver:** `scripts/experiments/rpc-driver.mjs` runs **one long-lived Pi process in RPC mode** (`pi --mode rpc`)
  and sends `prompt`, `set_model`, `set_thinking_level` and `get_state` commands from a plan file. Each prompt waits for `agent_settled`
  (so Pi's automatic retries finish first), then pauses 20–25 s to stay under free-tier limits.
  Runner: `scripts/experiments/run-experiment.sh <plan> <name>`.
- **Probe:** `plugin/probe/payload-probe.ts` is a Pi extension, loaded with `--extension`, that hooks `before_provider_request` and
  `after_provider_response`. For every HTTP attempt it logs the model in the payload, a hash of each message (to measure the
  shared prefix), hashes of the system prompt and tools, `thinkingConfig`, and counts of thought parts and `thoughtSignature`s.
  It also saves the full request body (`probe/payloads/NNN.json`; bodies carry no API key).
- **Per-call numbers** come from Pi's session file (`sessions/*.jsonl`, the `usage` of each assistant message):
  `input` = **uncached** input tokens, `cacheRead` = cached input tokens, `output` (includes reasoning).
  Tables: `scripts/experiments/analyze.py <dir>` → `analysis.md` + `calls.csv` in each experiment folder.

Gemini returned many **503 "model is currently experiencing high demand"** errors today. These appear as `stop=error` rows with
0 tokens; Pi retried each one automatically (2 s / 4 s / 8 s backoff, 3 attempts).

## Experiment 1: model switch mid-session (`traces/experiments/model-switch-gemini/`)

Plan (`plan.json`): 4 turns on **gemini-3.5-flash-lite** (thinking `medium`), then `set_model` → **gemini-3.5-flash**,
2 turns, then `set_model` back to flash-lite, 2 turns, then `set_thinking_level high`, 2 turns. 10 turns, 26 call attempts
(16 successful).

Successful calls (failed 503 attempts omitted; full table in `analysis.md`):

| call | turn | model | uncached in | cached | prompt total | out | note |
|---|---|---|---|---|---|---|---|
| 1 | 1 | 3.5-flash-lite | 1,300 | 0 | 1,300 | 141 | read files (tool use) |
| 3 | 1 | 3.5-flash-lite | 3,215 | 0 | 3,215 | 136 | |
| 5 | 2 | 3.5-flash-lite | 3,373 | 0 | 3,373 | 229 | |
| 6 | 3 | 3.5-flash-lite | 3,624 | 0 | 3,624 | 55 | ran `node --test` |
| 7 | 3 | 3.5-flash-lite | 4,244 | 0 | 4,244 | 34 | |
| 8 | 4 | 3.5-flash-lite | 2,300 | **1,994** | 4,294 | 111 | first cache hit |
| — | | **switch → gemini-3.5-flash** | | | | | |
| 10 | 5 | 3.5-flash | 3,919 | **0** | 3,919 | 468 | added `totalValue` + test |
| 11 | 5 | 3.5-flash | 4,494 | 0 | 4,494 | 201 | |
| 12 | 5 | 3.5-flash | 4,723 | 0 | 4,723 | 37 | then 4× 503, turn ended in error |
| 17 | 6 | 3.5-flash | 5,390 | 0 | 5,390 | 38 | took 2.5 min |
| 19 | 6 | 3.5-flash | 6,040 | 0 | 6,040 | 10 | after a 5-min header timeout + retry |
| — | | **switch → gemini-3.5-flash-lite** | | | | | |
| 21 | 7 | 3.5-flash-lite | 6,345 | **0** | 6,345 | 112 | |
| 23 | 8 | 3.5-flash-lite | 2,490 | **3,984** | 6,474 | 181 | control: same model, same effort |
| — | | **thinking medium → high** | | | | | |
| 25 | 9 | 3.5-flash-lite | 6,673 | **0** | 6,673 | 92 | |
| 26 | 10 | 3.5-flash-lite | 2,809 | **3,975** | 6,784 | 117 | |

Repo outcome: model B's edit worked (`repo-changes.diff`, 12/12 tests pass). After switching back, model A correctly
described B's change. The conversation stayed coherent across both switches.

### (a) Does the switch take effect at the very next LLM call?

**Yes.** `set_model` was acknowledged at 11:57:17. The very next request (probe seq 9, same second) had
`model: gemini-3.5-flash` in the payload, and the session file logs a `model_change` entry before it. The switch back
behaved the same way (seq 20). `get_state` confirmed the model after each switch. In RPC mode, `set_model` takes effect
**between** prompts; this experiment did not test a switch in the middle of a running tool loop.

### (b) What happens to cached tokens right after the switch?

- **They go to 0 on the new model.** Every gemini-3.5-flash call had `cacheRead = 0` (5 successful calls, 3.9k→6.0k prompts),
  even though its last 3 prompts were well above the size at which flash-lite got cache hits.
- **On switch back to A, the first call missed:** 6,345 uncached, 0 cached. The probe shows the first 11 messages of
  seq 20 were **byte-identical** to A's last request before the switch (seq 8), so the content did not cause the miss.
  The gap between them was **13.4 min** (model B was slow and hit 503s), so the cache most likely expired or was evicted.
- **The cache returned on the next call:** 3,984 cached (control).
- **Why B misses, two reasons:**
  1. Caches are per model.
  2. Pi also rewrites the history on a switch, so the prefix changes. Only **1 of 11** prior messages
     (the first user message) was byte-identical between seq 8 (A) and seq 9 (B), because Pi strips A's `thoughtSignature`s (below).
- **Practical consequence for routing:** every switch costs at least one full-price call on the new model. With Gemini, a short
  round-trip A→B→A can keep A's cache only if A's prefix is still warm (here it wasn't after 13 min).

Gemini implicit-cache behaviour seen here and in the smoke run:
- No cache hits below about 4.1k prompt tokens.
- Cached amounts come in ~2k-token blocks (1,994 / 2,017 / 3,975 / 3,984).
- Hits are best-effort: the smoke run had a miss with no model change (`traces/smoke-pi-gemini`, 11:39:24).

### (c) Does anything get dropped?

**Yes: reasoning artifacts from the other model. Text, tool calls and tool results are kept.**
- **Code:** pi-ai `dist/api/transform-messages.js`, `transformMessages()`. For each stored assistant message,
  `isSameModel = provider, api and model id all equal`. If not the same model:
  - `thinking` blocks are dropped (comment: *"Thinking from another model is dropped. Signatures … are only valid
    for the model that produced them"*);
  - `thoughtSignature` is deleted from tool calls;
  - text blocks are re-created without their signature;
  - tool-call IDs may be normalized.
  The session file keeps everything; only the outgoing request is filtered.
- **Measured (probe):**
  - A→B: the request had **5 → 0** `thoughtSignature`s and shrank from **18,225 → 14,602 bytes** despite 2 more messages.
  - B→A: B's **1 thought part** (a real thinking text block; call 10 stored 1 thinking block) and B's signatures were dropped
    (thought parts 1 → 0), while A's own signatures were restored (6).
  - gemini-3.5-flash-lite never returned thinking text: 0 thinking blocks, although `reasoning` tokens were billed (e.g. 89, 206).
    So for flash-lite, only signatures are at stake.
- **Not dropped:** images are only downgraded to a placeholder if the new model lacks vision (not exercised here).

### (d) Does changing only the reasoning effort (same model) keep the cache?

**Not reliably. Usually the first call after a change missed, and the cache always returned on the following call.**
I ran a dedicated follow-up because the single observation in Experiment 1 could have been chance.

`traces/experiments/thinking-level-gemini/`: one session on gemini-3.5-flash-lite, levels medium ×3 → high ×2 → low ×2 →
medium ×2, short no-tool questions 20 s apart.

| turn | level | uncached in | cached | prompt total |
|---|---|---|---|---|
| 2–4 | medium | 3,416 / 3,785 / 4,065 | 0 / 0 / 0 | below the ~4.1k threshold |
| 5 | **→ high** | 4,354 | **0** | 4,354 |
| 6 | high | 2,480 | 2,017 | 4,497 |
| 7 | **→ low** | 4,622 | **0** | 4,622 |
| 8 | low | 2,630 | 2,008 | 4,638 |
| 9 | **→ medium** | 2,654 | **2,003** | 4,657 |
| 10 | medium | 2,675 | 1,998 | 4,673 |

- In every request, the probe confirms that system prompt, tools and all prior messages were **identical**. Only
  `generationConfig.thinkingConfig.thinkingLevel` changed (MEDIUM/HIGH/LOW). Pi does not rewrite history for an effort
  change, because `isSameModel` stays true and thought signatures are kept.
- **Tally:**
  - Effort changes with a cacheable prefix: Exp1 turn 9 (→high) **miss**; this run turn 7 (→low) **miss**; turn 9 (→medium)
    **hit** (2,003 cached). Turn 5 (→high) also missed, but it's ambiguous: the earlier medium prompts were below the threshold,
    so there may have been no cache entry yet.
  - Same model, same effort, above the threshold: **5/5 hits** (Exp1 turns 8, 10; this run turns 6, 8, 10).
- **Reading:** the effort level seems to affect cache placement or lookup on Google's side (a miss on 2 of 3 clear changes), but it
  is not a hard key (LOW→MEDIUM hit at once). Expect **one cache miss per effort change at worst**, much cheaper
  than a model switch, which also strips signatures from the history.
- **Caveat:** small sample (n=3–4), a single provider, and Gemini's implicit cache is best-effort. Worth repeating at a larger
  prefix and on a quieter day.

## Experiment 2: OpenRouter free model (`traces/experiments/openrouter-free-check/`)

- **Model:** `openrouter/nvidia/nemotron-3-ultra-550b-a55b:free`. OpenRouter resolved it to
  `nvidia/nemotron-3-ultra-550b-a55b-20260604:free`, served by provider **Nvidia** (`generation-lookup.txt`).
  It was chosen as the largest of the 11 `:free` models, all of which support tools.
  Pi 1.7.0 lists it natively (provider `openrouter`).
- **Prompts:** two short no-tool coding prompts, 10 s apart. Both returned **HTTP 200**; OpenRouter reports
  latency ~1.25 s and generation time ~3.7 s for each.
  1. Uncached 1,689, cached 0, out 75 (43 reasoning).
  2. Uncached 1,751, cached 0, out 61 (51 reasoning).
  Replies were correct (`/^[A-Z]{3}-\d{4}$/.test(s)`; counter-example `abc-0001`).
- **Cached tokens:** Pi reports `cacheRead = 0`. OpenRouter's generation record has the field `native_tokens_cached: 0` and
  `cache_discount: null`. So OpenRouter **does report cached tokens per call**, but this provider/model cached nothing for
  a ~1.7k-token prompt. A non-zero cached count via OpenRouter is still **unverified**. `total_cost: 0`.
- **Rate-limit headers:** none on successful responses. The probe saw only `x-generation-id` and `x-openrouter-release`,
  which matches the docs: `X-RateLimit-Limit/Remaining/Reset` (and sometimes `Retry-After`) are sent only on OpenRouter's own 429s.
  No errors.
- **Quota:** `GET /api/v1/key` → `is_free_tier: true`, `free_model_daily_requests: {limit: 50}`. Right after the 2 requests it still showed
  `used: 0`, so the counter lags.
- **Side finding:** Pi's `after_provider_response` hook fired for **every** OpenRouter response (OpenAI-compatible transport),
  but for Gemini only on **error** responses (the 503s), never on 200s. Gemini's 503/429 responses carried no rate-limit headers.

### OpenRouter free-tier limits (docs)

Source: https://openrouter.ai/docs/api-reference/limits (read 2026-12-08; the page shows no date).

- Free model variants (`:free`): **20 requests/minute**.
- **50 requests/day** if the account has bought fewer than 10 credits in total; **1,000 requests/day** with at least 10 credits.
  The page notes the higher ceiling starts at 9 credits.
- The page doesn't say whether failed requests count toward the daily quota.
- 429 body: `{"error":{"code":429,"message":"Rate limit exceeded",...}}`. Upstream-provider 429s carry `metadata.provider_code`.
  A limit hit mid-stream arrives as `finish_reason: "error"`, not an HTTP 429.
- `GET /api/v1/key` reports `free_model_daily_requests {used, limit, remaining}` (UTC day), but not the per-minute limit.

## Implications for the routing plugin

1. **Switch rarely:** each model switch costs a full-price call on the new model and drops the other model's reasoning
   signatures and thinking. Prefer routing **per task or per phase** over per call. Switching back soon can reuse A's cache only if it's still warm.
2. **Effort changes are cheap:** about one cache miss at worst, and no history rewrite.
3. **Count cache in the TPM budget:** cached tokens count 1:1 toward Gemini's TPM limit (Google rate-limits page), so caching saves
   money but not free-tier TPM.
4. **Detect 429s yourself:** Harbor reports rate-limit deaths as ordinary failures (smoke run), so the plugin or analysis
   must look for `stopReason: error` / 429 / 503 in Pi sessions.
