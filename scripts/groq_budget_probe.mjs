#!/usr/bin/env node
// Measure Groq tokens per routing-engine decision on REAL decision contexts from a trace, for the full and the compact
// summary, and read Groq's rate-limit headers (limits only; the key is never printed).
// Usage (inside trp-pi:1.7.0 with --env-file .env):  node scripts/groq_budget_probe.mjs <trace.jsonl> [n] [model]
import { readFileSync } from "node:fs";
import { loadPolicy } from "../plugin/routed/src/policy.ts";
import { summarize, summarizeCompact, systemCompact } from "../plugin/routed/src/engines/llm.ts";

const [file, nArg, modelArg] = process.argv.slice(2);
const policy = loadPolicy();
const n = Number(nArg ?? 6);
const model = modelArg ?? policy.engines.llm.model;
const SYSTEM_FULL = [
  "You route the next LLM call of a coding agent to one rung of a model ladder (cheapest first).",
  "Prefer the cheapest rung that can do the work. Step up one rung when the agent is failing or stuck; step down after a run of good turns.",
  "Switching models loses the prompt cache; avoid switching when est_horizon_usd says staying is cheaper, unless the agent is failing.",
  'Answer with JSON only: {"rung": "<one rung name from the ladder>", "confidence": <0..1>, "reason": "<one short sentence>"}',
].join("\n");
const recs = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.type === "decision" && r.from_rung);
const pick = Array.from({ length: n }, (_, i) => recs[Math.floor((i * recs.length) / n)]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const [label, sys, sum] of [["full", () => SYSTEM_FULL, summarize], ["compact", () => systemCompact(policy), summarizeCompact]]) {
  const usage = [];
  for (const r of pick) {
    const ei = r.engine_inputs;
    const ctx = { policy, reason: ei.reason, call_index: r.call_index, current_rung: ei.current_rung, calls_since_switch: ei.calls_since_switch, signals: ei.signals, cache: ei.cache, estimates: r.estimates, spent_list_usd: ei.spent_list_usd, recent_latency_s: ei.recent_latency_s, tools_in_flight: 0, floor_active: [], tool_call_models: ei.tool_call_models ?? ["nvidia/nvidia/nemotron-3.5-lightning-30b-a3b"] };
    const res = await fetch(policy.engines.llm.endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: JSON.stringify({ model, messages: [{ role: "system", content: sys() }, { role: "user", content: JSON.stringify(sum(ctx)) }], response_format: { type: "json_object" }, temperature: 0, reasoning_effort: "low", max_completion_tokens: 512 }),
    });
    const j = await res.json();
    const lim = Object.fromEntries([...res.headers].filter(([k]) => k.startsWith("x-ratelimit")));
    usage.push({ status: res.status, prompt: j.usage?.prompt_tokens, completion: j.usage?.completion_tokens, total: j.usage?.total_tokens, answer: (j.choices?.[0]?.message?.content ?? j.error?.message ?? "").slice(0, 80) });
    if (usage.length === 1) console.log(JSON.stringify({ model, label, rate_limit_headers: lim }));
    await sleep(4000);
  }
  const tot = usage.map((u) => u.total ?? 0);
  console.log(JSON.stringify({ model, label, calls: usage.length, total_tokens: tot, mean_total: Math.round(tot.reduce((a, b) => a + b, 0) / tot.length), prompt: usage.map((u) => u.prompt), completion: usage.map((u) => u.completion), statuses: usage.map((u) => u.status), answers: usage.map((u) => u.answer) }));
}
