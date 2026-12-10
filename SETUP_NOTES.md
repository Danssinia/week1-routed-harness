# TRP2 Week 1 — Setup notes

Host: Linux 7.0.0-44-generic, Docker 29.6.2, git 2.53.0. Date: 2026-12-08.

## Safety rules (apply to everything below)

- Pi has no permission prompts. It runs **only** inside Docker containers:
  - local experiments: `docker/pi/run-pi.sh` (image `trp-pi:1.7.0`), which mounts **only** `./sandbox` → `/workspace`;
  - benchmark runs: inside Harbor's per-task Docker container (Harbor installs Pi there).
- Never mount `$HOME` or `~/.ssh` into a container.
- API keys live only in `.env` (mode 600, git-ignored). `.env.example` is the committed template.

## 1. Repo

`week1-routed-harness/` with `interim/world/`, `plugin/`, `runs/`, `traces/` (+ `sandbox/`, scratch area for Pi, git-ignored).
`.gitignore` covers `.env*` (except `.env.example`), `node_modules/`, Harbor `jobs/` output, bulky `runs/**` content, and `sandbox/*`.

## 2. Harbor

| Item | Value |
|---|---|
| uv | 0.13.13 (installed via the official `astral.sh/uv/install.sh`, into `~/.local/bin`) |
| `harbor --version` | **0.28.0** (`uv tool install harbor`; runs on Python 3.14) |

### SWE-rebench dataset

From `harbor dataset list --json` (Harbor package registry; plain `harbor datasets list` paginates and wraps names):

- **Name:** `swe-rebench/swe-rebench-leaderboard` — "860 curated Python SWE tasks from Nebius AI R&D. All instances have pre-built Docker images. Continuously updated monthly splits." (860 tasks)
- **Versions** (content digests; the registry has no semver here):
  - `sha256:c90d7716b4ab56bd545dd31af46a808ff3ce44c0537fba041524c5dad353a159`
  - `sha256:ebe7444e313a0d8db94fa541139826eaebe2b0abcd4900c6f73e750494910dca`
- Use as `-d swe-rebench/swe-rebench-leaderboard@sha256:<digest>` to pin.
- Related but *not* the canonical set: `ibragim-badertdinov/swe-rebench-07-2026` (111 hard tasks, multi-language),
  `ibragim-badertdinov/swe-rebench-v2.1-rl` (RL training set), `openthoughts/tasktrove-swe-rebench-*`.

### Built-in Pi agent adapter

**Source read:** `~/.local/share/uv/tools/harbor/lib/python3.14/site-packages/harbor/agents/installed/pi.py`
(plus `harbor/agents/installed/base.py`, `harbor/agents/options.py`, `harbor/agents/agent_auth_resolution.py`,
and `harbor agent schema pi` / `harbor agent auth pi`).

- **Agent name:** `pi` (`--agent pi` / `-a pi`).
- **Package installed:** `@earendil-works/pi-coding-agent` (for versions < 0.74.0 it switches to the legacy
  `@mariozechner/pi-coding-agent`). Install command run inside the task container:
  `npm install -g --ignore-scripts @earendil-works/pi-coding-agent@<version>` (Node via nvm), then `pi --version`.
- **Default version:** `@latest` (unpinned!). **Pinnable:** yes, `--ak version=1.7.0`. Exception: if MCP servers are
  configured and no version is given, it installs 0.85.1 (MCP adapter needs Pi >=0.84.1,<0.86.0).
  `max_turns` needs Pi >= 0.35.0. Alternatively `--ak skip_install=true` uses a Pi already baked into the image.
- **How Pi is invoked:** `pi --print --mode json --session-dir <logs>/pi/sessions --provider <p> --model <id> [--extension ...] [--thinking <level>]`
  with the instruction piped on stdin.
- **Agent kwargs** (`--ak key=value`): `version`, `skip_install`, `reasoning_effort`/`thinking`
  (off|minimal|low|medium|high|xhigh|max), `max_turns`, `model_api`, `max_output_tokens`, `context_window`,
  `base_url`, `prompt_template_path`, `disable_web_search`. (`config` is listed but rejected: Pi does not declare `native_config`.)
- **Model format** `-m provider/model` (LiteLLM-style). Harbor resolves the key and endpoint per provider:
  - Gemini: `-m gemini/<model>` (alias `google/<model>` → `gemini`). Key from `GOOGLE_API_KEY` / `GEMINI_API_KEY` /
    `GOOGLE_GENERATIVE_AI_API_KEY`. Pi's default API format for gemini is `google_generate_content`.
  - OpenRouter: `-m openrouter/<vendor>/<model>` (e.g. `openrouter/qwen/qwen3-coder:free`). Key `OPENROUTER_API_KEY`;
    base URL `https://openrouter.ai/api/v1`, format `openai_chat_completions`.
  - When Harbor resolves an endpoint, it writes a custom Pi `models.json` (provider `harbor-endpoint`) into
    `/tmp/harbor-pi-agent` and sets `PI_CODING_AGENT_DIR` to it. (Verified in the smoke run below.)
  - Keys reach the container from the host environment; use `harbor run --env-file .env`.
- **Loading a Pi extension:** the adapter has **no user option** for arbitrary extensions. It only passes
  `--extension` for its own generated files (the `max-turns.ts` extension, the MCP adapter). Options:
  1. **Recommended:** a small custom agent class subclassing `harbor.agents.installed.pi.Pi` that uploads
     `plugin/*.ts` into the container and appends `--extension <path>`; run with
     `--agent plugin.harbor_agent:RoutedPi` (Harbor accepts `module.path:ClassName` for `--agent`).
  2. Pi auto-discovery: `$PI_CODING_AGENT_DIR/extensions/*.ts` (default `~/.pi/agent/extensions/`) or project
     `.pi/extensions/` (project-local ones load only after the project is trusted, per Pi's docs/extensions.md). Fragile under
     Harbor because the config dir switches to `/tmp/harbor-pi-agent` whenever a custom endpoint is used.
- **Token usage:** after the run, the adapter reads Pi's session JSONL (`agent/pi/sessions/*.jsonl`) and builds an
  ATIF `trajectory.json`. Per call it reads Pi's `usage` fields `input`, `output`, `cacheRead`, `cacheWrite`,
  `reasoning`, `totalTokens`, `cost.total`. Trial result gets `n_input_tokens` (= input + cacheRead + cacheWrite),
  `n_output_tokens`, `n_cache_tokens` (= cacheRead), `cost_usd` (only if > 0).

## 3. Pi for local experiments

| Item | Value |
|---|---|
| Image | `trp-pi:1.7.0`, built from `docker/pi/Dockerfile` |
| Base | `node:22-bookworm-slim` @ `sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb` |
| Node / npm in image | v22.23.5 / 10.9.9 |
| Pi | `@earendil-works/pi-coding-agent@1.7.0`, `pi --version` → **1.7.0** |
| Why 1.7.0 | npm `latest` is 1.8.0 (published 2026-12-03, only 5 days old); 1.7.0 (2026-11-27) is the newest release that has been out for over a week |

Run: `docker/pi/run-pi.sh [pi args]`. It runs as user `node` (uid 1000), with `--cap-drop ALL`, `no-new-privileges`,
pids/memory limits, `--env-file .env`, and only `./sandbox:/workspace` mounted.
`PI_ENTRYPOINT=node docker/pi/run-pi.sh <script>` runs another program (e.g. the RPC experiment driver) in the same
hardened container; `scripts/experiments/run-experiment.sh` uses this.

### Pi smoke test (sandbox container)

```
echo 'Reply with exactly: PONG' | docker/pi/run-pi.sh --print --provider google --model gemini-3.5-flash-lite --no-tools
PONG        (2.4 s)
```
- `gemini-2.5-flash` returns 404 "no longer available to new users", so use **`gemini-3.5-flash-lite`** (the replacement the API itself suggests).
- `--mode json` reports usage per message: `input, output, cacheRead, cacheWrite, reasoning, totalTokens, cost{…, totalFromProvider:false}`.
  The `cost` is Pi's list-price estimate, not provider billing.

## 4. Smoke run (Harbor + Pi + SWE-rebench)

Command (also `scripts/smoke_run.sh`):
```
harbor run -d swe-rebench/swe-rebench-leaderboard -a pi -m google/gemini-3.5-flash-lite \
  --skip-model-parsing-and-provider-mapping --ae 'GEMINI_API_KEY=${GEMINI_API_KEY}' \
  --ak version=1.7.0 -n 1 -l 1 -y --env-file .env -o runs --job-name smoke-pi-gemini
```

**Gotcha, Harbor 0.28.0 + Pi 1.7.0 + Gemini:** with `-m gemini/<model>` (or `google/<model>`) Harbor maps the
provider to `gemini` and runs `pi --provider gemini`. Pi fails: `Unknown provider "gemini"` (Pi calls it `google`).
Fix: `--skip-model-parsing-and-provider-mapping` makes Harbor pass `--model google/<model>` without `--provider`.
Pi accepts `provider/id`. Harbor then no longer forwards the key automatically, so pass it with
`--ae 'GEMINI_API_KEY=${GEMINI_API_KEY}'` (single quotes: Harbor resolves the `${}` template, so the key never shows up in argv).
OpenRouter (`-m openrouter/<vendor>/<model>`) has not been tested yet. Harbor would route it through its custom `models.json`
endpoint (`harbor-endpoint`, openai-completions) and should not hit this problem, but verify before relying on it.

- Resolved dataset version: `swe-rebench/swe-rebench-leaderboard@sha256:ebe7444e313a0d8db94fa541139826eaebe2b0abcd4900c6f73e750494910dca`
  (what `latest` resolved to on 2026-12-08; the script pins it).
- Task: `BerriAI__litellm-14715`. Task container: no bind mounts (`Mounts: []`), not privileged, own network.
  Logs are copied out by Harbor.
- **Time:** 5:35 wall clock (job 5m05s): env setup 1m51s, Pi install 1m14s, agent 1m04s, verifier 45s.
- **Result:** reward 0.0. fail_to_pass 0/1, pass_to_pass 9/9. The agent stopped after 24 calls on a Gemini **free-tier
  429** (250k input tokens/min/model). Harbor records `exception_info: None`, so rate-limit deaths look like
  ordinary failures. Check `stopReason` in the Pi session or `pi.txt` for 429s.
- **Token usage:** yes, from provider usage via Pi: `result.json → agent_result`: n_input_tokens 297,701 (includes cached),
  **n_cache_tokens 200,858** (Gemini implicit cache reads), n_output_tokens 2,866; ATIF `final_metrics.extra` adds
  reasoning_tokens 1,995 and cache_write_tokens 0. Per-call raw usage is in `agent/pi/sessions/*.jsonl`.
- **Output files:** `runs/smoke-pi-gemini/` (job `result.json`, `config.json`, `lock.json`, `job.log`) and
  `runs/smoke-pi-gemini/BerriAI__litellm-14715__SDdtZPv/` (`result.json`, `agent/trajectory.json`, `agent/pi.txt`,
  `agent/pi/sessions/*.jsonl`, `verifier/report.json`, `verifier/test-stdout.txt`). Summary: `runs/smoke-pi-gemini/SUMMARY.md`.
- Key scan: neither key appears in any run output.

## Versions (summary)

| Component | Version |
|---|---|
| uv | 0.13.13 |
| Harbor | 0.28.0 (Python 3.14 tool env) |
| Pi (`@earendil-works/pi-coding-agent`) | 1.7.0 (both the local image and Harbor via `--ak version=1.7.0`) |
| Node (local image) | v22.23.5, npm 10.9.9, base `node:22-bookworm-slim@sha256:be979e55…` |
| Dataset | `swe-rebench/swe-rebench-leaderboard@sha256:ebe7444e…` (860 tasks) |
| Model | `gemini-3.5-flash-lite` (Google AI Studio free tier) |
| Docker | 29.6.2 |

## Free-tier limits and SWE-rebench throughput (as of 2026-12-08)

Limits are **per project** ("Gemini Project"), not per API key, and each model has its own quota.
Sources (see `interim/SOURCES.md`): **AI Studio rate-limit page (observed)** for Gemini (28-day view, seen 2026-12-08)
and the OpenRouter limits docs.

| Model | RPM | TPM (input) | RPD | Source / note |
|---|---|---|---|---|
| Gemini `gemini-3.5-flash-lite` | **15** | **250K** | **500** | AI Studio. Our 28-day peak was **21 RPM, 339.95K TPM, 56 RPD**, over the RPM/TPM limits; that's the smoke-run 429 (`quotaValue: 250000`) |
| Gemini `gemini-3.1-flash-lite` | **15** | **250K** | **500** | AI Studio |
| Gemini `gemini-3.6-flash` | **5** | **250K** | **20** | AI Studio |
| Gemini `gemini-3.8-flash` | **5** | **250K** | **20** | AI Studio |
| Gemini `gemini-3.5-flash` | not listed | not listed | not listed | Not in the observed view (behind "See more"). It works on the free key (used in the interim experiments) but its limits are unconfirmed. Assume Flash-class (5 RPM / 20 RPD) until checked |
| OpenRouter any `:free` model | **20** | n/a | **50** (<10 credits bought) / **1,000** (≥10 credits) | openrouter.ai/docs/api-reference/limits; our key: `is_free_tier: true`, limit 50 |

- **Gemini rules:**
  - RPD resets at **midnight Pacific** (rate-limits docs);
  - **cached input tokens count 1:1 toward TPM**, so implicit caching does not stretch the free TPM;
  - 503 "high demand" retries are extra requests. Whether failed requests count toward RPD/RPM is undocumented; assume they do.
- **OpenRouter:** the daily counter is per UTC day and lags by at least a few seconds (showed 0 used right after 2 requests).
- **Gemini capacity today:** many `503 high demand` errors and 1–5 min response times on gemini-3.5-flash. Pi retries 3× (2/4/8 s)
  and then gives up on that turn.

### Tasks/day at concurrency 1

Assumptions per SWE-rebench task:
- **~50 LLM calls** (range 30–100). The smoke run made 24 calls before being cut off.
- **~0.5–1.5M input tokens**, including cached; prompts grow from ~2k to 30k+ tokens.
- **Plus 503 retries**, which add requests on Gemini.
- Tasks/day = RPD ÷ calls/task (rounded down: a task needs its whole call budget on the same day).

| Model | Tasks/day (50 calls; range for 100–30 calls) | Per-task pacing constraint |
|---|---|---|
| `gemini-3.5-flash-lite` | **10** (5–16) | 15 RPM → ≥3.3 min of agent time per task. Pi unthrottled makes ~10–20 calls/min and reached 21 RPM / 340K TPM in the smoke run, so **pace to ≤15 RPM, i.e. ≥4 s between calls**. At 20–30k-token prompts, TPM 250K allows only ~8–12 calls/min, so TPM binds first late in a task: ~6–7 s between calls |
| `gemini-3.1-flash-lite` | **10** (5–16) | same as 3.5-flash-lite (separate quota) |
| both flash-lite models together | **20** (10–33) | only if tasks are split between models; switching *within* a task loses the cache (see `interim/OBSERVATIONS.md`) |
| `gemini-3.6-flash` | **0** (0.2–0.7 tasks' worth) | 20 RPD < ~50 calls: **one task cannot finish in a day**; 5 RPM → ≥12 s between calls |
| `gemini-3.8-flash` | **0** (0.2–0.7) | same as 3.6-flash |
| `gemini-3.5-flash` | unknown | limits not listed; if Flash-class (20 RPD), same as 3.6/3.8-flash |
| OpenRouter `:free`, current account (50 RPD) | **1** (0–1) | a 100-call task won't finish; 20 RPM, so ≥3 s between calls |
| OpenRouter `:free` with ≥10 credits (1,000 RPD) | **20** (10–33) | 20 RPM; shared across all `:free` models |

- **A frontier "A" config cannot run on free Gemini.** The Flash-class models (3.6/3.8-flash, probably 3.5-flash) have 20 RPD,
  less than half the calls of one ~50-call task. Even a router that sends only ~20% of calls to the strong model would use up
  20 RPD in about 2 tasks. Any configuration that relies on a frontier Gemini model needs a paid tier (or another paid provider).
- **What free tiers support:** debugging and smoke tests on flash-lite (~10 tasks/day per flash-lite model, paced at ≤15 RPM),
  not a benchmark. A meaningful slice (e.g. 50 tasks × several routing configs) needs paid credits.
- **Separate budgets:** our own traces count roughly 60 flash-lite request attempts on 2026-12-08: smoke run 24, PONG tests ~4,
  interim experiments ~31 incl. 503 retries. That is close to the 28-day peak of 56 RPD, so the peak is probably that day (not
  confirmed: the page shows only the peak). Keep experiment traffic and benchmark traffic in separate day budgets.

## Free provider survey (docs read 2026-12-08, research only)

Goal: a free API tier with no payment needed and at least ~500 requests/day for a model that can do coding-agent work.
Every number below is copied from the provider's own docs. "not found" means the docs I read do not state it.
Nothing was installed and no accounts were created.

| Provider | Model | Req/min | Req/day | Tokens/min | Card required? | List price $/M in / out | Doc URL |
|---|---|---|---|---|---|---|---|
| Groq | openai/gpt-oss-120b | 30 | 1K | 8K (TPD 200K) | not found | 0.33 / 0.71 | https://console.groq.com/docs/rate-limits , https://console.groq.com/docs/models |
| Groq | qwen/qwen3.8-27b | 30 | 1K | 8K (TPD 200K) | not found | 0.80 / 4.00 | same |
| Cerebras (Free Trial) | gpt-oss-120b | 5 | not found (TPD 1M) | 30K uncached / 90K total | **yes**: "$5 in free credits after adding a verified payment method" | 0.35 / 0.75 | https://inference-docs.cerebras.ai/support/rate-limits , https://inference-docs.cerebras.ai/models/openai-oss |
| Cerebras (Free Trial) | qwen-3.8-27b | 300 | not found ("no hourly or daily token caps") | 150K uncached / 750K total | **yes** (same) | 0.99 / 1.49 | same , https://inference-docs.cerebras.ai/models/qwen-3.8-27b |
| Mistral (Free mode) | any | n/a | n/a | n/a | API needs prepaid credits | Mistral Large 4: 0.7 / 2.1; Devstral, Codestral, Medium: not found | https://docs.mistral.ai/admin/billing-usage/usage-limits , https://docs.mistral.ai/inference/pricing |
| GitHub Models | n/a (retired) | n/a | n/a | n/a | n/a | n/a | https://docs.github.com/en/github-models/use-github-models/prototyping-with-ai-models |
| NVIDIA build / API Catalog | e.g. gpt-oss-120b, kimi-k2, deepseek-v4, glm-5.x, qwen2.5-coder-32b | not found | not found | not found | not found (sign-up = free Developer Program) | not found | https://docs.api.nvidia.com/nim/reference/llm-apis , https://forums.developer.nvidia.com/t/nvidia-nim-faq/300317 |
| Hugging Face Inference Providers | any (routed to providers) | not found | not found | not found | not stated; free users get "None" monthly credits | pass-through provider price, "no markup"; per-model prices not in docs | https://huggingface.co/docs/inference-providers/pricing |

### Notes per provider

- **Groq**
  - The rate-limits page has "Free Plan Limits" and "Developer Plan Limits" tabs, but the fetched page shows only one table with no plan label. The page also says: "the limits shown below are the base limits for the Developer plan". So I could not confirm these are the Free plan numbers; treat them as unverified until you check https://console.groq.com/settings/limits.
  - The models page lists much higher limits for gpt-oss-120b: "RATE LIMITS (DEVELOPER PLAN)" 1K RPM / 250K TPM. So the 30 / 1K / 8K row is probably the Free one, but the page doesn't say so.
  - Tool use for both models: "Yes" (https://console.groq.com/docs/tool-use/overview).
  - Nothing found on whether a card is needed.
- **Cerebras**
  - FAQ: "Is there a permanently free tier? No."
  - A payment method is required. The $5 credit expires 30 days after activation, and "You will not be charged or automatically enrolled in paid usage" (https://www.cerebras.ai/pricing).
  - Both public models list Tool Calling. Free context is 64K for qwen-3.8-27b.
- **Mistral**
  - "Free mode includes a monthly allowance for trying Vibe and Studio, but no API usage."
  - API calls return HTTP 402 until pay-as-you-go is enabled with prepaid credits.
  - Rate limits are shown only in the Admin Panel.
  - The Devstral 2 / Devstral Small 2 / Codestral / Mistral Medium 3.5 model cards are marked deprecated.
  - The mistral.ai/pricing FAQ example ($0.5 / $1.5 for Large) conflicts with the docs pricing table ($0.7 / $2.1 for Large 4). I used the table.
- **GitHub Models**
  - "As of July 30, 2026, GitHub Models has been fully retired. The playground, model catalog, inference API, and bring your own key (BYOK) are no longer available to any customer."
- **NVIDIA**
  - No numeric limits in the official docs. The only rate-limit text is a 2024 staff FAQ post: "The rate of requests will vary per model queried … please check your account at … build.nvidia.com."
  - developer.nvidia.com/nim says "free access to NIM API endpoints for unlimited prototyping".
  - No current credit terms or per-token prices found.
  - Forum thread titles mention ~40 RPM, but those are user posts and I did not read them, so they are not recorded as a limit.
- **Hugging Face**
  - Monthly credits: free users "None", PRO "$2.00".
  - Free users can use Inference Providers only "by purchasing credits, or by upgrading to PRO".
  - No rate-limit numbers published.

### Verdict for SWE-rebench at concurrency 1

- **Only Groq** has a documented ≥500 requests/day with no documented payment step.
- **Groq's token limits probably block agent work anyway** (if that row is the free plan, which is unconfirmed).
  - Our one smoke task (BerriAI__litellm-14715, section 4) sent 297,701 input tokens, which is more than the 200K TPD.
  - Late-task prompts are larger than the 8K TPM, so a single request could exceed the per-minute budget.
- **Cerebras qwen-3.8-27b** has the most generous documented limits: 300 RPM, no daily caps, and tool calling. But it needs a payment method on file, and the $5 credit runs out after 30 days or when spent, so it does not meet "no payment needed".
- **Mistral, GitHub Models and Hugging Face** offer no free API usage for this purpose.
- **NVIDIA** is free to sign up, but its limits are undocumented; you would have to check build.nvidia.com after signing up.

## NVIDIA build check (2026-12-08)

- **Setup**
  - Endpoint: `https://integrate.api.nvidia.com/v1` (OpenAI-compatible).
  - Key: `NVIDIA_API_KEY` in `.env` (added to `.env.example`).
  - Everything ran inside the `trp-pi:1.7.0` container via `docker/pi/run-pi.sh`, with only `./sandbox` mounted.
- **Pi support**: Pi 1.7.0 has a built-in provider `nvidia` ("NVIDIA NIM", reads `NVIDIA_API_KEY`). Both models are in Pi's catalog, so no `models.json` was needed.
- **Exact model ids** (from `GET /v1/models` and echoed back in each response):
  - `nvidia/nemotron-3-ultra-550b-a55b`
  - `nvidia/nemotron-3.5-lightning-30b-a3b`
  - OpenRouter lists the same models as `nvidia/nemotron-3-ultra-550b-a55b` and `nvidia/nemotron-3.5-lightning` ("NVIDIA: Nemotron 3.5 Lightning").

### 1. One coding prompt each through Pi

- **What ran**: plans `scripts/experiments/plan-nvidia-{ultra,lightning}.json`. Each is a fresh Pi RPC session with the payload probe and one no-tools prompt: write `isValidSku(s)`.
- **Traces**: `traces/experiments/nvidia-{ultra,lightning}-prompt/`.
- **Response time**: measured from the prompt being sent to `agent_settled`.

| Model | Response time | input | output | reasoning | cacheRead | cacheWrite | HTTP | Rate-limit headers |
|---|---|---|---|---|---|---|---|---|
| nemotron-3-ultra-550b-a55b | 4.57 s | 1,573 | 72 | 43 | 0 | 0 | 200 | none |
| nemotron-3.5-lightning-30b-a3b | 3.57 s | 1,573 | 361 | 329 | 0 | 0 | 200 | none |

- **Response headers** (all of them): `access-control-expose-headers, cache-control, connection, content-type, date, nvcf-reqid, nvcf-status, transfer-encoding, vary, x-request-id`. There are no `x-ratelimit-*` or `retry-after` headers.
- **Cached tokens**
  - The raw API usage does report the field: `prompt_tokens_details.cached_tokens` (see the load test).
  - It was **0 on every call**. That is not evidence either way: no call repeated a long prefix, so caching was not actually tested.
- **Other observations**
  - Pi's `cost` is 0. Pi has no catalog price for the `nvidia` provider (`totalFromProvider: false`).
  - Pi was at thinking level `medium`, but the probe shows no `reasoning`/`reasoning_effort` field in the payload. Both models still returned thinking blocks.

### 2. Light load test (direct OpenAI-compatible calls, same container)

- **Script**: `scripts/experiments/nvidia-load.mjs`.
  - One non-streaming chat completion per request, with a 46-token prompt and `max_tokens` 1024.
  - Logs status, latency, raw `usage` and all response headers. It stops at the first 429.
  - The gap is counted from the end of one request to the start of the next.
- **Traces**: `traces/experiments/nvidia-load/*.jsonl`.

| Model | Requests | Gap | Window | Statuses | Latency min / median / max | Header names seen |
|---|---|---|---|---|---|---|
| nemotron-3.5-lightning-30b-a3b | 15 | 4 s | 18:40:33–18:43:05Z | 15 × 200 | 3.7 / 5.6 / 14.9 s | same set as above minus `cache-control`; `nvcf-status: fulfilled` |
| nemotron-3-ultra-550b-a55b | 10 | 6 s | 18:43:25–18:44:51Z | 10 × 200 | 2.5 / 3.9 / 6.4 s | same |

- **Errors**: no 429, no 503, no retries. No rate-limit or quota headers on any response, so the remaining quota cannot be read from responses.
- **Token usage**
  - Lightning reasons a lot: 313–863 reasoning tokens for a one-liner.
  - Ultra used 37–59.
- **What this does and doesn't show**: these limits were not reached at ~7 requests/min on Lightning and ~6 requests/min on Ultra. The true limits remain unknown.

### 3. Published limits for free NVIDIA build access

| Item | Finding | Source |
|---|---|---|
| Requests/min | not found | docs.api.nvidia.com FAQ, quickstart, model pages; `.../nim/docs/rate-limits` is 404 |
| Requests/day | not found | same |
| Credits (amount) | not found. The FAQ says "sign up for free credits" and "Remote API calls to NVIDIA-hosted endpoints count against trail API credits" | https://docs.api.nvidia.com/nim/docs/faq |
| Credit expiry | not found | |
| Card required | not found. Sign-up only makes you "a member of the Developer Program" | https://docs.api.nvidia.com/nim/docs/api-quickstart |
| Account page | not checked: needs a browser login (`build.nvidia.com/settings/api-keys` returned 404 to an anonymous fetch) | |

The only official rate-limit wording is a 2024 staff FAQ post: "The rate of requests will vary per model queried … please check your account at … build.nvidia.com" (https://forums.developer.nvidia.com/t/nvidia-nim-faq/300317).

Both model pages say: "The trial service is governed by the NVIDIA API Trial Terms of Service" (https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf, v. September 19, 2025). Relevant clauses:

- **1.1**: access is "Subject to use limits defined by NVIDIA". No numbers are given.
- **1.2**: access is "for limited trial purposes only and without use of the API Service or Generated Content in production."
- **1.4**: "Your use of an API Service may be limited to a certain number of API access instances or by API access duration. NVIDIA may extend trial service credits … NVIDIA will deduct Credits based on your usage". Also: "you may only use the API Service for internal testing and evaluation purposes, not in production." No amount and no expiry are given.
- **3.3**: NVIDIA collects "User Content and Generated Content to improve NVIDIA products and services, including AI models", and use "will be logged for security, fraud or abuse monitoring". **Send only public code** (SWE-rebench repos are public).
- **4.12**: you may not use the service or its Generated Content "to develop or improve products or services that compete with the API Service."

Verdict: free access is a metered trial with undisclosed limits. Our benchmark evaluation fits the "internal testing and evaluation" use, but plan around unknown per-model limits and an unknown credit balance.

### 4. Published list prices (USD per 1M tokens)

- **NVIDIA**: no per-token price found for its own hosted endpoints.
- **OpenRouter paid listings**: fetched 2026-12-08 from the public API `https://openrouter.ai/api/v1/models/<id>/endpoints`. Raw output is in `traces/experiments/nvidia-load/openrouter-prices.txt`, and the script is `scripts/experiments/openrouter-prices.mjs`.
- Model pages: https://openrouter.ai/nvidia/nemotron-3-ultra-550b-a55b and https://openrouter.ai/nvidia/nemotron-3.5-lightning.

| Host (OpenRouter endpoint) | Ultra in / out | Lightning in / out |
|---|---|---|
| Fireworks | 0.60 / 2.40 | 0.05 / 0.20 |
| DeepInfra (Ultra fp4, Lightning bf16) | 0.50 / 2.20 | 0.06 / 0.16 |
| Cheapest listed (Ultra: KT; Lightning: Darkbloom int4) | 0.25 / 2.00 | 0.02 / 0.096 |
| Other listings | DeepInfra fp4/flex 0.40 / 1.76; BaseTen 0.60 / 2.40; DeepInfra fp4/priority 0.75 / 3.30 | ModelRun fp4 0.05 / 0.16; CoreWeave 0.07 / 0.20 |

**Ultra / Lightning price ratio:**

- **Same host (Fireworks)**: input 0.60/0.05 = **12×**, output 2.40/0.20 = **12×**. This is the cleanest like-for-like comparison.
- **DeepInfra** (different precisions): input 8.3×, output 13.75×.
- **Cheapest vs cheapest**: input 12.5×, output 20.8×.
- **Per token, Lightning is ~12× cheaper.** It used 5–10× more reasoning tokens than Ultra on our trivial prompt (above), so the per-task cost gap will be smaller than 12×. Measure it on real tasks.

## Week 1 final, Phase 1: platform pins for the routing plugin (2026-12-10)

| Component | Pinned to | Where enforced |
|---|---|---|
| Pi | `@earendil-works/pi-coding-agent@1.7.0` (the one in `trp-pi:1.7.0`) | `plugin/harbor_agent.py` refuses any other `--ak version`; `scripts/install_plugin.sh` checks `pi --version` |
| Harbor | `0.28.0` | `scripts/run_config.sh` refuses any other `harbor --version` |
| Dataset | `swe-rebench/swe-rebench-leaderboard@sha256:ebe7444e…` | `scripts/run_config.sh` |
| Turn cap | 50 for every config | `scripts/run_config.sh` (`--ak max_turns=50`) |

- Local: `scripts/install_plugin.sh` builds `trp-pi-routed:1.7.0` (plugin in `~/.pi/agent/extensions/routed/`, auto-discovered).
- Harbor: `-a plugin.harbor_agent:RoutedPi -m router/auto` (subclass of Harbor's `Pi`; uploads `plugin/routed/` and adds
  `--extension` + `--router-trace-dir /logs/agent/routing`).
- Runs: `scripts/run_config.sh {A|B|Best} <ids-file>`, then `scripts/results.py runs/<JOB>` (from `runs/` and `traces/` only).
