# Sources

Aliases used in `SETUP_NOTES.md` and `interim/OBSERVATIONS.md`.

| Alias | Source | Accessed | What we took from it |
|---|---|---|---|
| AI Studio rate-limit page (observed) | https://aistudio.google.com/rate-limit (logged in, project "Gemini Project", 28-day view; read by the user, numbers relayed 2026-12-08) | 2026-12-08 | Free-tier per-model limits: gemini-3.5-flash-lite 15 RPM / 250K TPM / 500 RPD; gemini-3.1-flash-lite 15 / 250K / 500; gemini-3.6-flash 5 / 250K / 20; gemini-3.8-flash 5 / 250K / 20; gemini-3.5-flash not listed in the observed view. Our 28-day peak on 3.5-flash-lite: 21 RPM, 339.95K TPM, 56 RPD. Limits are per project, not per key. |
| Gemini rate-limits docs | https://aistudio.google.com/docs/rate-limits (redirect target of https://ai.google.dev/gemini-api/docs/rate-limits) | 2026-12-08 | Per-model numbers only in AI Studio; RPD resets at midnight Pacific; limits per project; cached input tokens count 1:1 toward TPM. |
| Smoke-run 429 body | `runs/smoke-pi-gemini/*/agent/pi.txt` (not committed; summary in `runs/smoke-pi-gemini/SUMMARY.md`) | 2026-12-08 | `GenerateContentInputTokensPerModelPerMinute-FreeTier`, `quotaValue: 250000` for gemini-3.5-flash-lite. |
| OpenRouter limits docs | https://openrouter.ai/docs/api-reference/limits | 2026-12-08 | `:free` models: 20 RPM; 50 RPD (<10 credits bought) / 1,000 RPD (≥10 credits); 429 headers only on 429s; `GET /api/v1/key` → `free_model_daily_requests`. |
| OpenRouter key/generation API (observed) | `GET /api/v1/key`, `GET /api/v1/generation?id=…` (output in `traces/experiments/openrouter-free-check/generation-lookup.txt`) | 2026-12-08 | Our key: `is_free_tier: true`, 50 RPD; per-call `native_tokens_cached`, provider name. |
| pi-ai transformMessages | `@earendil-works/pi-coding-agent@1.7.0` → `node_modules/@earendil-works/pi-ai/dist/api/transform-messages.js` (inside `trp-pi:1.7.0`) | 2026-12-08 | Thinking blocks / thoughtSignatures from another model are dropped on a model switch. |
| Pi docs | `docs/extensions.md`, `docs/rpc.md`, `docs/rpc-commands.md`, `docs/session-format.md`, `docs/virtual-models.md` in the same package | 2026-12-08 | RPC `set_model` / `set_thinking_level`; `before_provider_request` / `after_provider_response` hooks; "switching models … loses the prompt cache". |
| Harbor Pi adapter | `~/.local/share/uv/tools/harbor/lib/python3.14/site-packages/harbor/agents/installed/pi.py` (Harbor 0.28.0) | 2026-12-08 | Agent name, install/pinning, model format, usage accounting. |
| Vertex AI pricing page | https://cloud.google.com/vertex-ai/generative-ai/pricing (Google Cloud Vertex AI generative AI pricing, global region; read by the user, numbers relayed 2026-12-08) | 2026-12-08 | Gemini 3.5 Flash-Lite list price: $0.30 input / $2.50 output per 1M tokens. Used for `gemini-provider` in the Copperline world (input 30 minor units; output modelled at 8x input, $2.40, because the multiple must be a whole number). |
