#!/usr/bin/env node
// Replay the plugin's cost estimator over Pi's own session logs and compare with what the provider reported.
// For every successful LLM call: rebuild the request (all earlier messages), split it with splitRequest(), rebuild the
// cache state from the earlier calls' reported usage, estimate the call on the model that actually answered, and
// compare with the list-price cost of its reported usage. Three estimator variants:
//   old       - no cache blocks, prefix not adjusted for dropped thinking (the estimator used in the tuning runs)
//   block     - providers cache whole blocks (policy.yaml cache_block_tokens)
//   block+thk - blocks, and the prefix adjusted for each model's own thinking (Pi drops other models' thinking)
// Usage (Node >= 22.18, e.g. inside trp-pi:1.7.0):  node scripts/reestimate.mjs <run dir>...
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { loadPolicy } from "../plugin/routed/src/policy.ts";
import { CacheTracker, estimateAll, actualVsEstimate, splitRequest, expectedOutputTokens } from "../plugin/routed/src/economics.ts";

const policy = loadPolicy();
const noBlock = { ...policy, models: Object.fromEntries(Object.entries(policy.models).map(([k, m]) => [k, { ...m, cache_block_tokens: null }])) };
const keyOfRef = Object.fromEntries(Object.entries(policy.models).map(([k, m]) => [m.ref, k]));
const rungOfKey = (k) => policy.ladder.find((r) => r.model === k).rung;

function sessions(dir) {
  const out = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) out.push(...sessions(p));
    else if (p.includes("/agent/pi/sessions/") && f.endsWith(".jsonl")) out.push(p);
  }
  return out;
}

function replay(file, pol, adjustThinking) {
  const entries = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const msgs = [];
  const tracker = new CacheTracker(pol);
  let prevKey = null;
  const rows = [];
  for (const e of entries) {
    if (e.type !== "message" || !e.message) continue;
    const m = e.message;
    if (m.role !== "assistant") {
      msgs.push(m);
      continue;
    }
    if (m.stopReason === "error" || m.stopReason === "aborted" || !m.usage) continue; // failed attempts are not resent
    const key = keyOfRef[`${m.provider}/${m.model}`];
    let req = splitRequest(msgs);
    if (!adjustThinking) req = { prefix_tokens: req.prefix_tokens, new_tokens: req.new_tokens };
    const sent = m.timestamp;
    const est = estimateAll(pol, prevKey ? rungOfKey(prevKey) : null, tracker.all(sent), req, expectedOutputTokens(msgs))[rungOfKey(key)];
    const usage = { input: m.usage.input, cacheRead: m.usage.cacheRead, cacheWrite: m.usage.cacheWrite ?? 0, output: m.usage.output };
    const act = actualVsEstimate(pol, key, usage, est);
    rows.push({ switched: prevKey !== null && prevKey !== key, est: est.usd_now, actual: act.actual_list_usd, est_prompt: est.prefix_tokens + est.new_tokens, act_prompt: act.actual_prompt_tokens, est_cached: est.cached_tokens, act_cached: usage.cacheRead });
    tracker.recordCall(key, usage, sent + (m.durationMs ?? 0));
    msgs.push(m);
    prevKey = key;
  }
  return rows;
}

const median = (xs) => {
  const s = xs.filter((x) => x != null).sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};
const pct = (e, a) => (a > 0 ? (100 * (e - a)) / a : null);
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const summary = (rows) => ({
  median_err_pct: r1(median(rows.map((x) => pct(x.est, x.actual)))),
  median_abs_err_pct: r1(median(rows.map((x) => Math.abs(pct(x.est, x.actual) ?? 0)))),
  task_total_err_pct: r1(pct(rows.reduce((s, x) => s + x.est, 0), rows.reduce((s, x) => s + x.actual, 0))),
  cached_exact: `${rows.filter((x) => x.est_cached === x.act_cached).length}/${rows.length}`,
  median_prompt_ratio: r1(100 * median(rows.map((x) => x.est_prompt / x.act_prompt))) / 100,
  switch_err_pct: rows.filter((x) => x.switched).map((x) => r1(pct(x.est, x.actual))),
});

const all = { old: [], block: [], "block+thk": [] };
for (const dir of process.argv.slice(2)) {
  for (const f of sessions(dir)) {
    const v = { old: replay(f, noBlock, false), block: replay(f, policy, false), "block+thk": replay(f, policy, true) };
    for (const k of Object.keys(all)) all[k].push(...v[k]);
    console.log(JSON.stringify({ run: dir.split("/").filter(Boolean).at(-1), calls: v.old.length, ...Object.fromEntries(Object.entries(v).map(([k, rows]) => [k, summary(rows)])) }));
  }
}
console.log(JSON.stringify({ run: "ALL", calls: all.old.length, ...Object.fromEntries(Object.entries(all).map(([k, rows]) => [k, summary(rows)])) }));
