# Routed harness: a model-routing plugin for the Pi coding agent

A plugin for **Pi 1.7.0** (`@earendil-works/pi-coding-agent`) that chooses, for every LLM call of a coding task,
between a cheap model (B, Nemotron 3.5 Lightning) and a strong one (A, Nemotron 3 Ultra), with Gemini 3.5
Flash-Lite in the policy. It is benchmarked on SWE-rebench with **Harbor 0.28.0** through a small adapter.

- Result: [`RESULTS.md`](RESULTS.md) · recommendation: [`MEMO.md`](MEMO.md) · claims: [`CLAIMS.md`](CLAIMS.md)
- Design: [`DESIGN.md`](DESIGN.md) · rules: [`POLICY.md`](POLICY.md) · failures and predictions:
  [`FAILURES.md`](FAILURES.md) · gaps: [`KNOWN_GAPS.md`](KNOWN_GAPS.md)

## Install

Pi runs **only inside Docker** (it has no permission prompts). Keys go in `.env` (see `.env.example`):
`NVIDIA_API_KEY`, `GEMINI_API_KEY`, and `GROQ_API_KEY` for the optional LLM engine.

```bash
scripts/install_plugin.sh        # builds trp-pi:1.7.0 and trp-pi-routed:1.7.0, checks Pi 1.7.0 lists router/auto
uv tool install harbor==0.28.0   # benchmark runner (Harbor 0.28.0)
scripts/test_plugin.sh           # unit tests (plugin in the container, no network; adapter; scripts)
```

## Run

```bash
# one Pi session with the plugin, inside the container (the image auto-loads the plugin; ./sandbox is the workspace)
PI_IMAGE=trp-pi-routed:1.7.0 docker/pi/run-pi.sh --model router/auto --print "your task"
# routing off: put ROUTER_PIN=A (or B) in .env, which run-pi.sh passes to the container; every call then goes to
# that model and the trace and receipt are still written. In Harbor: scripts/run_config.sh A (or B).

# benchmark: one configuration on a list of task ids, through Harbor and the adapter
scripts/run_config.sh {A|B|Best} <ids-file>
# the final batch: B, A, Best per held-out id, with resume, one retry, ledger and progress
scripts/preflight.sh && scripts/run_all.sh          # status: scripts/run_all.sh --status
python3 scripts/results.py runs/final/Best          # figures for one config
```

The adapter is [`plugin/harbor_agent.py`](plugin/harbor_agent.py) (`RoutedPi`): Harbor's own Pi agent, plus an upload
of `plugin/routed/` into the task container and two CLI flags (`--extension …/index.ts`, `--router-trace-dir`).

## What I built vs what I used

**Built here (our code):**
- `plugin/routed/` — the plugin: `index.ts` (virtual model `router/auto`, `route()`, `delegate_subtask`, `/route`),
  `src/` (policy loader, engines, guards, floors, economics, pacing, signals, sub-tasks, trace, receipt, explain),
  `policy.yaml`, and the tests in `test/`.
- `plugin/harbor_agent.py` — the Harbor adapter (a subclass of Harbor's Pi agent).
- `scripts/` — run, results, preflight, budget and trace tools; `tests/` — their tests; `docker/` — the two images.
- All documents and the run outputs in `runs/` and `traces/`.

**Used, not ours (credited):**
- **Pi 1.7.0** (`@earendil-works/pi-coding-agent`, MIT), installed from npm into the image; no Pi source is in this
  repository. The plugin uses Pi's extension API and borrows two packages from Pi's own install: `yaml` (policy
  parsing, `src/policy.ts`) and `typebox` (tool schema, `index.ts`).
- **Pattern credit:** Pi's example `examples/extensions/jev-router.ts` showed the virtual-model API (credited in
  `index.ts`; no code copied). The chars/4 token estimate follows Pi's `estimateTokens()` (credited in
  `src/economics.ts`).
- **Harbor 0.28.0** (benchmark runner and its built-in Pi agent, which the adapter subclasses) and the
  **SWE-rebench** dataset (`swe-rebench/swe-rebench-leaderboard`, tasks pinned by digest).
- **Models and providers:** NVIDIA build (Nemotron), Google AI Studio (Gemini), Groq (`gpt-oss-20b`, optional engine).
- Price and limit sources are cited where used (`plugin/routed/policy.yaml`, `POLICY.md`).

**Pi's prompt is not stored here.** Pi sends its system prompt and tool descriptions with every request, so the
request and session logs captured in the interim experiments and the smoke run (`traces/experiments/*/probe/`,
`traces/experiments/*/sessions/`, `traces/experiments/*/events.jsonl`, `traces/smoke-pi-gemini/pi-session.jsonl`)
contained them verbatim. At the final cleanup those parts were replaced by a marker such as `[Pi system prompt
removed …]` or `[Pi tool definitions removed; tools: read, bash, edit, write …]` (system instruction, prompt
sections except `cwd`, tool definitions). Everything else is kept: model, messages, tool calls and results, usage,
cached tokens, status. Byte sizes quoted in `interim/OBSERVATIONS.md` refer to the original payloads (in git history
before this cleanup). The final runs' Pi logs were never committed (`.gitignore`).

## Evidence map

| Rubric row | Files and functions to check |
|---|---|
| Switch economics: estimate before the switch | `plugin/routed/index.ts` `route()` (estimates, then `decide()`, then the model is returned); `plugin/routed/src/economics.ts` `splitRequest`, `prefixFor`, `CacheTracker.info`, `estimateAll`; `plugin/routed/src/guards.ts` `switchPays`, R-NS-WARM |
| Cache-write price, cold-cache rule (post-run) | `plugin/routed/policy.yaml` (`cache_write`, `cold_good_turns`); `src/economics.ts` `cost`, `estimateAll`, `actualVsEstimate`; `src/receipt.ts` `buildReceipt`; `src/engines/rules.ts` R-COLD; `test/post-run-v2.test.ts` |
| Estimates vs provider usage (final runs) | `DESIGN.md` table; `traces/final/Best/*/*.jsonl` (`estimates`, `actual_vs_estimate`) |
| Policy and engines | `POLICY.md` (rule table); `plugin/routed/src/types.ts` `Engine`; `src/engines/index.ts` `makeEngine`; `src/engines/rules.ts`; `src/engines/llm.ts`; `src/router.ts` `decide`; `src/floors.ts` `applyFloors`; `test/policy-coverage.test.ts` |
| Step-up / step-down signals | `plugin/routed/src/signals.ts` `computeSignals`, `stepUpRule`; `src/engines/rules.ts` (R-DOWN, R-LAT, R-COLD) |
| Context integrity: levels 1 and 2 | `plugin/routed/index.ts` `route()` and `delegate_subtask`; `src/subtask.ts` `subtaskArgs`, `runSubtask`; `before_provider_request` (observe only) |
| What a switch loses; next-call test; compaction | `DESIGN.md`; `interim/OBSERVATIONS.md` Experiment 1; `traces/experiments/model-switch-gemini/`; `src/signals.ts` `switchLoss`; `index.ts` `session_compact`; `test/replay.test.ts` |
| Results per config and per task | `RESULTS.md`; `runs/final/LEDGER.tsv`; `runs/final/<config>/*/*/result.json`; `scripts/results.py` |
| Task defects | `traces/final/task-checks/*.txt` |
| Failures and predictions (Brier) | `FAILURES.md`; `PREDICTIONS.md` (commit `5d3f367`) |
| Explanation: `/route`, receipt, off switch | `plugin/routed/index.ts` `registerCommand("route")`; `src/explain.ts`; `src/receipt.ts` (`pinned_A_list_usd_estimate`, "ESTIMATE"); `src/pin.ts` `resolvePin` (`ROUTER_PIN`) |
| Run integrity | `runs/final/README.md` (tag `final-runs-v1`, code freeze, aborted attempt, post-run changes); `scripts/run_all.sh` (freeze check); `scripts/preflight.sh` |
