# Known gaps: routing plugin (Phase 1, updated after the Phase 2 smoke test, 2026-12-10)

What is not done, not verified, or rests on an assumption. Each gap says what is known, what is not, and how to close it.

## Not yet exercised end to end

1. **CLOSED by the smoke test (2026-12-10):** four Harbor runs on tuning task `macbre__sql-metadata-553` (`runs/tuning/README.md`)
   each wrote `plugin_loaded` to `agent/routing/`. Below is the original note. **No Harbor run with the plugin yet.** Phase 1 allowed no SWE-rebench task. `plugin/harbor_agent.py:RoutedPi` is
   tested offline only: flags, version pin and upload against a fake environment. Still unproven: that Harbor's
   nvm-installed Pi loads the uploaded plugin, that Pi parses `--router-trace-dir`, that Harbor accepts
   `-m router/auto` with `--skip-model-parsing-and-provider-mapping`, that `-i <id>` / `-i '*/<id>'` select the task,
   and that `agent/routing/*.jsonl` is copied back. **Close it:** the first `scripts/run_config.sh` run. The
   `plugin_loaded` record in `runs/<job>/<task>/<trial>/agent/routing/` is the proof.
2. **`scripts/run_config.sh` never ran.** Only its syntax and argument checks were tested. `scripts/results.py` was
   tested on synthetic folders and on the Tuesday smoke run (no plugin trace).
3. **Only the start rule ran live.** The hello-world test made one call: `R-START` → B (Lightning). Step-up/down,
   no-switch rules, floors, compaction, pacing waits, sub-tasks and multi-model switches are covered by unit tests
   only.
4. **Mostly CLOSED by the smoke test:** run `Best-20261210-114717` made 50 live Groq decisions (median 485 ms, max
   1,586 ms, 0 fallbacks); a live forced 1 ms timeout fell back to rules (`traces/tuning/groq-engine-check.txt`). Groq's
   free-tier daily limit is still unverified. Original note: **The LLM engine never called Groq.** All its tests stub `fetch`. Unknowns: whether `openai/gpt-oss-20b` on Groq
   accepts `response_format: json_object` + `reasoning_effort: low` as sent, its real latency against the 4 s timeout,
   and its free-tier limits. SETUP_NOTES lists gpt-oss-120b at 30 RPM / 1K RPD / 8K TPM, and even that is unconfirmed
   as the free plan. One engine call per LLM call at ~50 calls/task would reach 1K RPD at ~20 tasks/day.
5. **`/route` was not tried in an interactive session.** It is unit-tested, and in print mode it writes to stderr.
   `scripts/route_explain.mjs` gives the same text for a finished trace.
6. **`delegate_subtask` was never used live.** Unknowns: whether the models call it at all, whether
   `--no-extensions` + `--tools read,bash,grep,find,ls` behaves as intended in a child Pi, and whether the child's
   NVIDIA calls collide with the parent's pacing (the child is paced only once, before it starts).

## Known platform limits

7. **Effort routing applies to Gemini only.** Pi 1.7.0 sends no reasoning-effort field to NVIDIA (probe:
   `SETUP_NOTES.md`, NVIDIA section). For A and B the trace records the effort with `effort_applied: false`, and the
   effort has no effect.
8. **A switch drops the other model's reasoning.** Pi's `transformMessages` drops thinking blocks and signatures
   (`interim/OBSERVATIONS.md` Exp. 1c). The trace counts what each switch drops (`switch_loss`) and what reached the
   provider (`payload_observed`), but the quality cost of the loss is not measured.
9. **Mid-tool-run switching.** With a virtual model, Pi routes only at request time, which already falls between tool
   runs. `R-NS-TOOL` guards against tools still executing (parallel tools or steering), so it should rarely fire.
10. **Router state lives in process memory:** rung, sticky floors, cache tracker and pacer. A resumed session
    (`--continue`) starts again on the start rung, and sticky floors are lost on resume. Harbor runs do not resume.

## Numbers that are assumptions or settings, not measurements

11. **Update from the smoke test:** NVIDIA does cache. Lightning reports cached input in 2,112-token blocks and Ultra in
    2,192-token blocks. A model's own prefix was still cached on returning to it after 1–4 min. The TTL itself is still
    unmeasured. Original note: **Cache TTL of 300 s for every model** is assumed. Gemini evidence: hits at 20–25 s gaps, a miss after 13.4 min
    (`interim/OBSERVATIONS.md`). NVIDIA reported 0 cached tokens on every call so far, including today's single
    1,765-token call, so whether NVIDIA's endpoint caches at all is unknown. **Close it:** repeat a ≥5k-token prefix on
    each NVIDIA model and sweep the idle gap.
12. **Gemini's free tier and caching disagree.** The pricing page says context caching is "Not available" on the free
    tier, yet we observed implicit cache hits (`cacheRead` > 0) on the free key. List-price estimates use the paid
    cached price ($0.03/M).
13. **Policy thresholds are design settings, marked `setting` in `policy.yaml`:**
    - start rung B;
    - $0.50 ceiling;
    - latency 60 s × 3 calls;
    - step-up at 2 failures / 3 edits / 8 stalled turns;
    - step-down after 4 good turns;
    - horizon 5 calls;
    - min 2 calls between switches;
    - LLM timeout 4 s.

    None is calibrated. **Close it:** tune on non-held-out runs using the traces.
14. **NVIDIA list prices are borrowed** from Fireworks' OpenRouter listing (NVIDIA publishes none for its free
    endpoint). NVIDIA's free-tier rate limits are undocumented, so the pacing gaps (4 s Lightning, 6 s Ultra) are just
    the gaps that produced no 429 in small load tests (15 and 10 requests).
15. **The cost estimate is approximate:**
    - New tokens use chars/4. On the first live call the prompt was underestimated (1,537 vs 1,765 tokens), so the
      cost came out 22.6% low.
    - Stay assumes the whole previous prompt is cached. Gemini caches in ~2k-token blocks and only above ~4.1k.
    - Switch assumes the whole prefix is uncached, as the brief specifies, even when returning to a model whose
      earlier prefix may still be warm.

    The trace logs the error on every call, so it can be measured.
16. **The pinned-to-A figure in the receipt is an estimate:** our own token counts repriced at A's list prices. A real
    A-pinned run takes different turns. Config A's actual runs are the real comparison.

## Coverage and safety notes

17. **Floor detection is text-based.** It matches `payments/` or `auth/` in user text, tool-call paths, bash commands
    and grep patterns. A sensitive file reached without its path appearing (for example via a broad `grep -r`
    result) does not trigger the floor.
18. **The held-out guard is inert until `config/heldout_ids.txt` exists.** No held-out list is in the repo.
    `run_config.sh` refuses listed ids only once that file is there.
19. **Daily quotas are not enforced.** The plugin paces per minute (min interval, Gemini 250K TPM) but does not track
    Gemini's 500 RPD across tasks; `run_config.sh` only warns. A 503 storm is retried on the same model (`R-NS-RETRY`)
    with no failover.
20. **429 detection reads error text and HTTP status.** Pi's `after_provider_response` fires on Gemini only for error
    responses (`interim/OBSERVATIONS.md`), so on Gemini the status comes from the error message.
21. **The configs differ in one tool.** Best (routed) offers `delegate_subtask`; A and B (pinned) do not, so their
    system prompts differ by that one tool.
22. **The policy↔code coverage test is presence-based.** It checks that every rule id appears in both POLICY.md and
    the code. The behaviour behind each id is covered by the unit tests, not by that check.
23. **Direct requests** (for example compaction summaries) are routed to the current model and traced, but Pi emits
    no assistant `message_end` for them. Their record therefore shows "no assistant message recorded", with no usage.

## Found in the Phase 2 smoke test (2026-12-10), tuning runs only

24. **Kept by decision (Phase 2b).** The ladder stays B ↔ A. Effort routing on Gemini was shown in a tuning-only run
    that started on Flash-Lite (DESIGN.md finding 4). Original note: **Flash-Lite is now almost unreachable.** `R-COMPAT` (added after Gemini's HTTP 400 on a switch) skips Flash-Lite
    once another model has made a tool call. Tasks start on B and B calls tools from its first turn, so the routed
    ladder is effectively B ↔ A, and effort routing (Gemini-only) never happens. Options: start some tasks on M, or
    find out whether Gemini accepts foreign tool calls in another form without rewriting the request.
25. **CLOSED (Phase 2b).** Block-aware, per-model estimates; median error now −0.2% over 171 calls (DESIGN.md finding 2).
    Still open: Gemini (no fixed block, ~96% cached) and effort changes (first call after one can miss the cache;
    −87% on one call). Original note: **The cost estimate runs low.** Prompt size is right (median estimate/actual 0.998–0.999), but the list cost
    estimate is 11–22% low at the median, because the providers cache whole blocks (2,112 / 2,192 tokens), not the
    whole previous prompt. Rounding the cached part down to the block size would fix most of it, but the block sizes
    are measured on one task only.
26. **The 50-turn cap binds.** Three of the four smoke runs hit it: A passed anyway, and B failed at the cap. The cap
    is the same for all configs, but its level shapes pass rates.
27. **The rules engine stepped up on R-UP-STALL only.** In both Best runs every step-up was R-UP-STALL (8 turns
    without progress, mostly reading). R-UP-FAIL and R-UP-EDITS never fired on this task.
28. **Groq's daily token limit is not in its headers.** The response headers show 1,000 requests/day and 8,000
    tokens/min for gpt-oss-20b and gpt-oss-120b (separate quotas). The 200K tokens/day figure comes from the brief.
    With `near_margin: 0` the projection is 120K tokens for 10 tasks at cap 75.
29. **One task.** Every engine and cap conclusion so far rests on `macbre__sql-metadata-553` (1–3 runs per
    configuration). Run-to-run spread on that one task is ~2× in list cost (Groq: $0.0855 vs $0.0455).
30. **Budget overhead.** The projection uses this task's fast setup (55–87 s per trial). The litellm task took
    ~271 s; heavy tasks could add up to ~1.6 h over 30 trials. Concurrency 2 is not recommended (10 GB host RAM, 8 GB
    per task container, per-process pacing).

## Post-run code changes

31. **Code changed after the final runs.** The held-out runs used tag `final-runs-v1` (commit `552cf6d`, policy 1.3.0). After the runs, tag `final-code-v2`
(policy 1.4.0) added rule `R-COLD` (step down while the current model's cache is cold) and an explicit `cache_write`
price per model (equal to the input price for both providers). Best was **not** re-run. A replay of all 297
decisions recorded in `traces/final/Best` through the v2 code (`plugin/routed/test/replay.test.ts`) gives identical
estimates (largest relative difference 4.3e-16, floating-point rounding) and identical models and rules
(0 differences): the current model's cache was never cold mid-task, and every call reported 0 cache-write tokens.
The changes have no effect on the original decisions or results. (The Groq LLM engine's price summary now also
lists `cache_write`; that engine was not used in the final runs.)
