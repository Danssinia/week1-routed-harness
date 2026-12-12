# Known gaps

What is not done, not verified, or rests on an assumption, as of the final held-out runs (tag `final-runs-v1`,
2026-12-11) and the post-run code (tag `final-code-v2`). Results: `RESULTS.md`. Failures: `FAILURES.md`.

## Evidence size

1. **n = 5 tasks, one trial each, one pass each for A and Best** (fusesoc). Any one task going the other way would
   change the comparison; there is no run-to-run spread for the final runs. Quality claims stop at "same count on
   these 5 tasks" (`CLAIMS.md`).
2. **Two of the five tasks cannot be passed by any model** (`traces/final/task-checks/`): hermes (instruction missing
   its Interface text) and ytmusicapi (live YouTube data changed; reference solution scores 0). Only 3 tasks can
   separate the configs.
3. **Tuning used one task** (`runs/tuning/README.md`), so the thresholds and the engine choice were set on very little
   data.

## Never exercised in the final runs

4. **`delegate_subtask` was never called** (0 `subtask` records in `traces/final`). Level-2 routing is covered by unit
   tests only (`plugin/routed/test/pin-trace-receipt.test.ts`).
5. **Many rules never fired** in the final Best runs: `R-FLOOR`, `R-CEIL`, `R-LAT`, `R-NS-WARM`, `R-NS-GAP`,
   `R-NS-RETRY`, `R-NS-TOOL`, `R-SUB`, `R-LLM`, `R-ENGINE-FALLBACK`; `R-DOWN` was proposed 15 times and always
   redirected by `R-COMPAT` (`POLICY.md`, rule table). No compaction happened, so `R-COMPACT` was not exercised either.
   Their behaviour rests on unit tests.
6. **The LLM engine (Groq) was not used** in the final runs; it ran only in tuning.
7. **`/route` was not tried in an interactive session.** It is unit-tested, and in print mode it writes to stderr;
   `scripts/route_explain.mjs` gives the same text for a finished trace.

## Platform limits

8. **Effort routing reaches Gemini only.** Pi 1.7.0 sends no reasoning-effort field to NVIDIA; for A and B the trace
   records `effort_applied: false` (`SETUP_NOTES.md`, NVIDIA section).
9. **Flash-Lite is unreachable in practice.** Gemini answers HTTP 400 when the history holds another model's tool
   calls, so `R-COMPAT` skips it once B has called a tool (from the first turn). The routed ladder is B ↔ A, and
   effort routing never happens in routed runs.
10. **A switch drops the other model's reasoning** (Pi's `transformMessages`). The trace counts it (`switch_loss`:
    462 thinking blocks over Best's 29 switch calls), but its effect on quality is not measured.
11. **NVIDIA's free-tier rate limits are undocumented.** Pacing (4 s Lightning, 6 s Ultra) did not prevent 21 HTTP
    429s on Ultra (15 for A on ytmusicapi, 6 for Best); A's ytmusicapi attempts ended on them (`FAILURES.md`).
12. **Router state lives in process memory** (rung, sticky floors, cache tracker, pacer); a resumed Pi session starts
    again on the start rung. Harbor runs do not resume.

## Assumptions and settings, not measurements

13. **Thresholds are guesses marked `setting` in `policy.yaml`:** start rung B, $0.50 ceiling, latency 60 s × 3,
    step-up at 2 failures / 3 edits / 8 stalled turns, step-down after 4 good turns (2 when cold, R-COLD), horizon 5
    calls, 2 calls between switches, LLM timeout 4 s, turn cap 75. None is calibrated.
14. **Cache TTL of 300 s** for every model is assumed; NVIDIA kept a model's own prefix for 1–4 min on returns, but
    the TTL itself is not measured.
15. **Borrowed prices.** NVIDIA publishes no price for its free endpoint; A and B list prices are Fireworks' listing
    on OpenRouter (`traces/experiments/nvidia-load/openrouter-prices-2026-12-10.txt`). Every list-price figure in
    `RESULTS.md` depends on them. The `cache_write` price equals the input price on the providers' current terms
    (sources in `policy.yaml`); a provider with a write surcharge would change it.
16. **The output-length guess is the weak part of the estimate:** the median dollar error is +2.0% but the mean
    absolute error 11.5%, and first calls are ~30% low (`DESIGN.md`).
17. **The pinned-to-A figure in the receipt is an estimate** (our token counts repriced at A's prices); config A's
    real runs are the comparison.
18. **Gemini's free tier and caching disagree:** its pricing page says free-tier caching is "Not available", yet the
    free key gets implicit cache hits; we read this as implicit vs explicit caching.

## Coverage and safety notes

19. **Floor detection is text-based** (paths in user text, tool-call paths, commands, grep patterns). A sensitive file
    reached without its path appearing does not trigger the floor.
20. **Daily quotas are not enforced**; the plugin paces per minute only.
21. **The configs differ in one tool:** Best's tool list and system prompt include `delegate_subtask`; A and B do not.
22. **The policy↔code coverage test is presence-based**; behaviour is covered by the unit tests.
23. **Direct requests** (compaction summaries) are traced without usage, because Pi emits no assistant
    `message_end` for them.
24. **First-use setup and pre-pulling.** B ran first on each task and paid any first-use image cost (1,515 s on
    task 1); the images for tasks 2–5 were pulled during the batch. Agent time is reported apart from setup.

## Repository content

25. **Pi's own text is in old request logs.** Request payloads and session logs from the interim experiments and the
    smoke run (`traces/experiments/*/probe/`, `traces/experiments/*/sessions/`, `traces/smoke-pi-gemini/`) contain
    Pi's system prompt and tool descriptions verbatim, because Pi sends them with every request. They are not Pi's
    source code, but they should be removed or credited (Pi is MIT-licensed). The final runs' agent logs are not
    committed (`.gitignore`).

## Post-run code changes

26. **Code changed after the final runs.** The held-out runs used tag `final-runs-v1` (commit `552cf6d`, policy 1.3.0). After the runs, tag `final-code-v2`
(policy 1.4.0) added rule `R-COLD` (step down while the current model's cache is cold) and an explicit `cache_write`
price per model (equal to the input price for both providers). Best was **not** re-run. A replay of all 297
decisions recorded in `traces/final/Best` through the v2 code (`plugin/routed/test/replay.test.ts`) gives identical
estimates (largest relative difference 4.3e-16, floating-point rounding) and identical models and rules
(0 differences): the current model's cache was never cold mid-task, and every call reported 0 cache-write tokens.
The changes have no effect on the original decisions or results. (The Groq LLM engine's price summary now also
lists `cache_write`; that engine was not used in the final runs.)
