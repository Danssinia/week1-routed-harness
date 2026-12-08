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
