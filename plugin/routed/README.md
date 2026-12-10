# Routing plugin for Pi

A Pi extension (`index.ts`) for `@earendil-works/pi-coding-agent` **1.7.0** that routes each LLM call of a coding task
between three free-tier models: A = Nemotron 3 Ultra, M = Gemini 3.5 Flash-Lite, B = Nemotron 3.5 Lightning.
The rules are in [`policy.yaml`](policy.yaml), explained for non-engineers in [`POLICY.md`](../../POLICY.md).

Run Pi **only inside Docker** (`docker/pi/run-pi.sh` locally, Harbor's task container for benchmarks).

## Use

```bash
# routed (rules engine)
pi -e /path/to/plugin/routed/index.ts --model router/auto --router-trace-dir /path/to/traces
# AI engine instead (Groq gpt-oss-20b, falls back to rules after 4 s)
ROUTER_ENGINE=llm pi -e ... --model router/auto
# routing OFF: pin every call to one model (A, B, M or a rung name); traces and receipts still written
ROUTER_PIN=A pi -e ... --model router/auto
```

Keys come from the environment (`.env` via `--env-file`): `NVIDIA_API_KEY`, `GEMINI_API_KEY`, and `GROQ_API_KEY` for
the AI engine. The plugin never writes a key anywhere.

## What you get

- **`/route [n]`** in Pi: the last n decisions in plain words. For a finished task:
  `node scripts/route_explain.mjs <trace.jsonl>` (Node ≥ 22.18, e.g. in the `trp-pi` image).
- **Receipt** at the end of each task, on stderr and as the `task_end` trace record: model mix, cost paid ($0 on free
  tiers), list-price estimate split into uncached input / cached input / output, cache hit rate, and an **estimate** of
  the cost pinned to A.
- **Trace**: one JSONL record per decision (`type: decision`), plus `plugin_loaded`, `subtask`, `compaction` and
  `task_end` records, in `--router-trace-dir`, else `$ROUTER_TRACE_DIR`, else `~/.pi/routed-traces`. Never written into
  the task's repository.

## Layout

| File | What |
|---|---|
| `index.ts` | Pi entry point: virtual model `router/auto`, hooks, `/route`, `delegate_subtask` |
| `src/policy.ts` | load + validate `policy.yaml` (uses Pi's own `yaml` package) |
| `src/signals.ts` | run signals from the conversation; what a switch drops |
| `src/engines/` | `rules.ts` (no LLM), `llm.ts` (Groq), `index.ts` (`ROUTER_ENGINE`) |
| `src/guards.ts`, `src/floors.ts`, `src/router.ts` | hard rules and floors applied after any engine |
| `src/economics.ts` | cache state per model, stay/switch estimates, estimate error |
| `src/pacing.ts` | free-tier pacing |
| `src/subtask.ts` | level-2 sub-task in a fresh Pi process |
| `src/trace.ts`, `src/receipt.ts`, `src/explain.ts` | traces, receipt, plain-words explanations |
| `test/` | unit tests (`node --test`, run in the container: `scripts/test_plugin.sh`) |

Credit: the virtual-model routing API usage follows the pattern of Pi's example `examples/extensions/jev-router.ts`
(MIT, part of `@earendil-works/pi-coding-agent`); no code was copied. The token heuristic (chars/4, 4800 chars per
image) mirrors Pi's `estimateTokens()`.
