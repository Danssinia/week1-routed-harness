# Sources

External sources and our own reference runs cited in `SETUP_NOTES.md`, `interim/OBSERVATIONS.md`, `POLICY.md`,
`plugin/routed/policy.yaml` and the result documents. Moved here from `interim/SOURCES.md` at the final cleanup
(rows about the Sim Hours scenarios were dropped with those files).

| Alias | Source | Accessed | What we took from it |
|---|---|---|---|
| AI Studio rate-limit page (observed) | https://aistudio.google.com/rate-limit (logged in, 28-day view; read by the user, numbers relayed 2026-12-08) | 2026-12-08 | Free-tier per-model limits: gemini-3.5-flash-lite 15 RPM / 250K TPM / 500 RPD. Limits are per project, not per key. |
| Gemini rate-limits docs | https://aistudio.google.com/docs/rate-limits (redirect target of https://ai.google.dev/gemini-api/docs/rate-limits) | 2026-12-08 | RPD resets at midnight Pacific; limits per project; cached input tokens count 1:1 toward TPM. |
| Smoke-run 429 body | `runs/smoke-pi-gemini/*/agent/pi.txt` (not committed; summary in `runs/smoke-pi-gemini/SUMMARY.md`) | 2026-12-08 | `GenerateContentInputTokensPerModelPerMinute-FreeTier`, `quotaValue: 250000` for gemini-3.5-flash-lite. |
| OpenRouter limits docs | https://openrouter.ai/docs/api-reference/limits | 2026-12-08 | `:free` models: 20 RPM; 50 RPD (<10 credits bought) / 1,000 RPD (≥10 credits). Used only for the interim OpenRouter check (`interim/OBSERVATIONS.md` Experiment 2). |
| OpenRouter key/generation API (observed) | `GET /api/v1/key`, `GET /api/v1/generation?id=…` (output in `traces/experiments/openrouter-free-check/generation-lookup.txt`) | 2026-12-08 | Our key: `is_free_tier: true`, 50 RPD; per-call `native_tokens_cached`. |
| pi-ai transformMessages | `@earendil-works/pi-coding-agent@1.7.0` → `node_modules/@earendil-works/pi-ai/dist/api/transform-messages.js` (inside `trp-pi:1.7.0`) | 2026-12-08 | Thinking blocks / thoughtSignatures from another model are dropped on a model switch. |
| Pi docs | `docs/extensions.md`, `docs/rpc.md`, `docs/rpc-commands.md`, `docs/session-format.md`, `docs/virtual-models.md` in the same package | 2026-12-08 | RPC `set_model` / `set_thinking_level`; `before_provider_request` / `after_provider_response` hooks; "switching models … loses the prompt cache". |
| Pi compaction reference | `docs/compaction.md` in the same package | 2026-12-09 | Auto-compaction triggers when `contextTokens > contextWindow - reserveTokens` (default 16384) and summarizes old messages. |
| Pi settings reference | `docs/settings.md` in the same package | 2026-12-09 | `retry.enabled` true, `retry.maxRetries` 3, exponential backoff from 2000 ms. |
| Harbor Pi adapter | `harbor/agents/installed/pi.py` in Harbor 0.28.0 (uv tool install) | 2026-12-08 | Agent name, install/pinning, model format, usage accounting; subclassed by `plugin/harbor_agent.py`. |
| Vertex AI pricing page | https://cloud.google.com/vertex-ai/generative-ai/pricing (global region; read by the user, numbers relayed 2026-12-08) | 2026-12-08 | Gemini 3.5 Flash-Lite list price: $0.30 input / $2.50 output per 1M tokens. |
| Gemini pricing page | https://aistudio.google.com/docs/pricing (read 2026-12-10, section "Gemini 3.5 Flash-Lite", Standard tab) | 2026-12-10 | Paid tier per 1M tokens: input $0.30, output $2.50, context caching $0.03 (+ $1.00 / 1M tokens per hour storage). Free tier: context caching "Not available". |
| Gemini caching page | https://aistudio.google.com/docs/caching (redirect target of https://ai.google.dev/gemini-api/docs/caching) | 2026-12-12 | Implicit caching: "Cache writes have no surcharge today." "You pay no storage fees." Basis of `cache_write` = input price for Gemini (policy 1.4.0). |
| OpenRouter endpoints API, 2026-12-10 | https://openrouter.ai/api/v1/models/<id>/endpoints for `nvidia/nemotron-3-ultra-550b-a55b` and `nvidia/nemotron-3.5-lightning` (raw: `traces/experiments/nvidia-load/openrouter-prices-2026-12-10.txt`; an earlier fetch: `openrouter-prices.txt`) | 2026-12-10 | Fireworks list prices per 1M tokens, BORROWED for NVIDIA's free endpoint: Ultra 0.60 / cached 0.12 / output 2.40; Lightning 0.05 / 0.01 / 0.20. |
| OpenRouter endpoints API, 2026-12-12 | same endpoint (raw: `traces/experiments/nvidia-load/openrouter-prices-2026-12-12.json`) | 2026-12-12 | Fireworks pricing lists `input_cache_read` and no `input_cache_write`: basis of `cache_write` = input price for NVIDIA (policy 1.4.0). |
| Fireworks prompt caching | https://docs.fireworks.ai/guides/prompt-caching | 2026-12-12 | Caching is on by default; cached tokens are discounted; no write charge is mentioned. |
| Our smoke run | `runs/smoke-pi-gemini/SUMMARY.md` (Harbor + Pi 1.7.0 on gemini-3.5-flash-lite, 2026-12-08) | 2026-12-08 | 24 model calls, 297,701 input tokens (200,858 cached), then a free-tier 429; reward 0 with `exception_info: None`. |
| NVIDIA build check | `SETUP_NOTES.md` (NVIDIA section) and `traces/experiments/nvidia-load/` | 2026-12-08 | NVIDIA reports cached input as `prompt_tokens_details.cached_tokens`; 0 on every single-prompt call. |
