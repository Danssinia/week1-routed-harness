#!/usr/bin/env node
// Live check of the LLM routing engine against Groq: one normal call (policy timeout) and one with a 1 ms timeout to
// force the fallback to the rules engine. Prints only the decisions, never the key. Run inside the Pi image:
//   docker run --rm --env-file .env -v "$PWD:/repo:ro" --entrypoint node trp-pi:1.7.0 /repo/scripts/groq_engine_check.mjs
import { loadPolicy } from "../plugin/routed/src/policy.ts";
import { makeLlmEngine, summarize } from "../plugin/routed/src/engines/llm.ts";

const policy = loadPolicy();
const ctx = (p) => ({
  policy: p,
  reason: "continuation",
  call_index: 6,
  current_rung: "B",
  calls_since_switch: 5,
  signals: { window_start_msg: 0, turns_in_window: 5, failures_after_edit: 2, max_same_file_edits: 1, max_same_file: "a.py", turns_without_progress: 2, good_turns_in_row: 0, sensitive_hits: [] },
  cache: {}, estimates: {}, spent_list_usd: 0.001, recent_latency_s: [3.1, 2.9], tools_in_flight: 0, floor_active: [],
});
for (const [label, timeout] of [["live", policy.engines.llm.timeout_ms], ["forced-timeout", 1]]) {
  const p = { ...policy, engines: { llm: { ...policy.engines.llm, timeout_ms: timeout } } };
  const e = makeLlmEngine();
  const t0 = Date.now();
  const d = await e.decide(ctx(p));
  console.log(JSON.stringify({ check: label, timeout_ms: timeout, ms: Date.now() - t0, fallback: e.lastFallback, rung: d.rung, rule: d.rule, confidence: d.confidence, reason: d.reason }));
}
void summarize;
