// Stage 5: the receipt written at the end of each task. Built only from the calls this task actually made
// (provider-reported usage). The "pinned to A" figure is an ESTIMATE and is labelled as one.
import { cost } from "./economics.ts";
import type { Policy } from "./policy.ts";

export type CallUsage = {
  model_key: string;
  model_ref: string;
  input: number; // uncached input tokens as reported
  cached: number; // cacheRead as reported
  cache_write: number;
  output: number;
  end_ms: number;
  ok: boolean;
  level: 1 | 2; // 2 = sub-task
};

export function buildReceipt(policy: Policy, calls: CallUsage[], extra: { switches: number; compactions: number; rate_limited_calls: number; wall_clock_s: number; mode: string }) {
  const mix: Record<string, { calls: number; input: number; cached: number; output: number; list_usd: number }> = {};
  let uncachedUsd = 0;
  let cachedUsd = 0;
  let outputUsd = 0;
  let paidUsd = 0;
  let inTok = 0;
  let cachedTok = 0;
  for (const c of calls) {
    const m = policy.models[c.model_key];
    const uIn = c.input + c.cache_write;
    const a = cost(m.list_price, c.input, 0, 0, c.cache_write); // uncached input incl. cache writes at the cache-write price
    const b = cost(m.list_price, 0, c.cached, 0);
    const o = cost(m.list_price, 0, 0, c.output);
    uncachedUsd += a;
    cachedUsd += b;
    outputUsd += o;
    paidUsd += cost(m.paid_price, c.input, c.cached, c.output, c.cache_write);
    inTok += uIn;
    cachedTok += c.cached;
    const k = `${c.model_ref}${c.level === 2 ? " (sub-task)" : ""}`;
    mix[k] ??= { calls: 0, input: 0, cached: 0, output: 0, list_usd: 0 };
    mix[k].calls++;
    mix[k].input += uIn;
    mix[k].cached += c.cached;
    mix[k].output += c.output;
    mix[k].list_usd += a + b + o;
  }

  // ESTIMATE: the same calls (same token counts) repriced at A's list prices, cache warm whenever the previous call
  // ended within A's TTL (pinned to one model there are no switch misses). A real pinned run would take different
  // turns, so this is a what-if on our own token counts, not a measurement.
  const A = Object.values(policy.models).find((m) => m.role === "strongest") ?? Object.values(policy.models)[0];
  let pinned = 0;
  let prevPrompt = 0;
  let prevEnd: number | null = null;
  for (const c of calls.filter((x) => x.level === 1)) {
    const prompt = c.input + c.cached + c.cache_write;
    const warm = prevEnd !== null && (c.end_ms - prevEnd) / 1000 <= A.cache_ttl_s;
    const cachedA = warm ? Math.min(prevPrompt, prompt) : 0;
    pinned += cost(A.list_price, prompt - cachedA, cachedA, c.output);
    prevPrompt = prompt;
    prevEnd = c.end_ms;
  }
  for (const c of calls.filter((x) => x.level === 2)) pinned += cost(A.list_price, c.input + c.cache_write, c.cached, c.output);

  return {
    mode: extra.mode,
    calls: calls.length,
    model_mix: mix,
    cost_paid_usd: paidUsd,
    cost_paid_note: "prices actually paid: free tiers (NVIDIA build trial, Google AI Studio free tier)",
    cost_list_usd: uncachedUsd + cachedUsd + outputUsd,
    cost_list_split_usd: { uncached_input: uncachedUsd, cached_input: cachedUsd, output: outputUsd },
    cost_list_note: "list-price estimate; NVIDIA prices borrowed from Fireworks (policy.yaml)",
    cache_hit_rate: inTok + cachedTok > 0 ? cachedTok / (inTok + cachedTok) : null,
    pinned_A_list_usd_estimate: pinned,
    pinned_A_note: `ESTIMATE: this task's own token counts repriced at ${A.ref} list prices, cache assumed warm between calls within ${A.cache_ttl_s} s; a pinned run would take different turns`,
    switches: extra.switches,
    compactions: extra.compactions,
    rate_limited_calls: extra.rate_limited_calls,
    wall_clock_s: extra.wall_clock_s,
  };
}

export function formatReceipt(r: ReturnType<typeof buildReceipt>): string {
  const usd = (x: number) => `$${x.toFixed(4)}`;
  const lines = [
    `── routing receipt (${r.mode}) ──`,
    `calls: ${r.calls}, switches: ${r.switches}, compactions: ${r.compactions}, rate-limited calls: ${r.rate_limited_calls}, wall clock: ${r.wall_clock_s.toFixed(0)} s`,
    "model mix:",
    ...Object.entries(r.model_mix).map(([k, v]) => `  ${k}: ${v.calls} calls, ${v.input} uncached in, ${v.cached} cached in, ${v.output} out, ${usd(v.list_usd)} list`),
    `cost paid: ${usd(r.cost_paid_usd)} (free tiers)`,
    `cost at list prices (estimate): ${usd(r.cost_list_usd)} = uncached in ${usd(r.cost_list_split_usd.uncached_input)} + cached in ${usd(r.cost_list_split_usd.cached_input)} + out ${usd(r.cost_list_split_usd.output)}`,
    `cache hit rate: ${r.cache_hit_rate === null ? "n/a" : (100 * r.cache_hit_rate).toFixed(1) + "%"}`,
    `pinned to A (ESTIMATE): ${usd(r.pinned_A_list_usd_estimate)} at list prices`,
  ];
  return lines.join("\n");
}
