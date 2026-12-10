// Stay/switch estimates, cache state, estimate error.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CacheTracker, actualVsEstimate, cost, estimateAll, estimateTokensOf, expectedOutputTokens, splitRequest } from "../src/economics.ts";
import { policy } from "./helpers.ts";

const close = (a: number, b: number, eps = 1e-12) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test("cost(): USD per 1M tokens", () => {
  close(cost(policy.models.A.list_price, 1_000_000, 0, 0), 0.6);
  close(cost(policy.models.A.list_price, 0, 1_000_000, 0), 0.12);
  close(cost(policy.models.A.list_price, 0, 0, 1_000_000), 2.4);
});

test("stay = cached prefix at cached price + new tokens + expected output (hand-checked)", () => {
  const c = new CacheTracker(policy);
  c.recordCall("B", { input: 2000, cacheRead: 8000, cacheWrite: 0, output: 200 }, 1_000);
  const e = estimateAll(policy, "B", c.all(2_000), { prefix_tokens: 10_200, new_tokens: 500 }, 200);
  assert.equal(e.B.is_stay, true);
  assert.equal(e.B.cached_tokens, 10_000); // the last prompt is cached
  close(e.B.usd_now, (10_000 * 0.01 + 700 * 0.05 + 200 * 0.2) / 1e6);
});
test("switch = whole prefix uncached on the new model + new tokens (+ output)", () => {
  const c = new CacheTracker(policy);
  c.recordCall("B", { input: 2000, cacheRead: 8000, cacheWrite: 0, output: 200 }, 1_000);
  const e = estimateAll(policy, "B", c.all(2_000), { prefix_tokens: 10_200, new_tokens: 500 }, 200);
  assert.equal(e.A.is_stay, false);
  assert.equal(e.A.cached_tokens, 0);
  close(e.A.usd_now, (10_700 * 0.6 + 200 * 2.4) / 1e6);
  // same model, other effort: counts as staying (cache kept)
  assert.equal(e["M-high"].usd_now, e["M-low"].usd_now);
});
test("horizon = next call + (H-1) warm calls; H from the policy", () => {
  const H = policy.economics.payback_horizon_calls;
  const e = estimateAll(policy, null, new CacheTracker(policy).all(0), { prefix_tokens: 0, new_tokens: 1000 }, 100);
  // by hand for A: call 1: 1000 in + 100 out; then prompt grows by new+out = 1100 per call, all earlier prompt cached
  let want = (1000 * 0.6 + 100 * 2.4) / 1e6;
  let prompt = 1000 + 100;
  for (let k = 0; k < H - 1; k++) {
    want += (1100 * 0.6 + prompt * 0.12 + 100 * 2.4) / 1e6;
    prompt += 1100;
  }
  close(e.A.usd_horizon, want);
});

test("cache: warm after a call, cold after idle > TTL, after compaction, and after a switch away", () => {
  const c = new CacheTracker(policy);
  assert.equal(c.info("B", 0).warm, false);
  c.recordCall("B", { input: 100, cacheRead: 0, cacheWrite: 0, output: 1 }, 0);
  assert.equal(c.info("B", 10_000).warm, true);
  assert.equal(c.info("B", (policy.models.B.cache_ttl_s + 1) * 1000).warm, false);
  c.recordCall("A", { input: 100, cacheRead: 0, cacheWrite: 0, output: 1 }, 20_000);
  assert.match(c.info("B", 21_000).why, /another model/);
  assert.equal(c.info("A", 21_000).warm, true);
  c.markCompaction();
  assert.equal(c.info("A", 21_000).warm, false);
  assert.match(c.info("A", 21_000).why, /compaction/);
  assert.equal(c.compactions, 1);
});

test("splitRequest: prefix from the last reported usage, new = chars/4 after it", () => {
  const msgs: any[] = [
    { role: "user", content: "x".repeat(400) },
    { role: "assistant", content: [{ type: "text", text: "ok" }], usage: { input: 900, cacheRead: 100, cacheWrite: 0, output: 50 }, stopReason: "stop" },
    { role: "toolResult", content: [{ type: "text", text: "y".repeat(80) }] },
  ];
  assert.deepEqual([splitRequest(msgs).prefix_tokens, splitRequest(msgs).new_tokens], [1050, 20]);
  assert.equal(splitRequest(msgs.slice(0, 1)).prefix_tokens, 0);
  assert.equal(splitRequest(msgs.slice(0, 1)).new_tokens, 100);
  assert.equal(estimateTokensOf([{ role: "user", content: [{ type: "image" }] } as any]), 1200);
  assert.equal(expectedOutputTokens(msgs), 50);
  assert.equal(expectedOutputTokens([]), 0);
});

test("actual vs estimate: list and paid price, error in $ and %", () => {
  const c = new CacheTracker(policy);
  c.recordCall("B", { input: 2000, cacheRead: 8000, cacheWrite: 0, output: 200 }, 1_000);
  const e = estimateAll(policy, "B", c.all(2_000), { prefix_tokens: 10_200, new_tokens: 500 }, 200);
  const r = actualVsEstimate(policy, "B", { input: 900, cacheRead: 9800, cacheWrite: 0, output: 180 }, e.B);
  close(r.actual_list_usd!, (900 * 0.05 + 9800 * 0.01 + 180 * 0.2) / 1e6);
  assert.equal(r.actual_paid_usd, 0);
  close(r.error_usd!, e.B.usd_now - r.actual_list_usd!);
  assert.equal(r.actual_cached_tokens, 9800);
  assert.equal(actualVsEstimate(policy, "B", { input: 1, cacheRead: 0, cacheWrite: 0, output: 0 }, undefined).error_usd, null);
});

test("return switch: a model that served this conversation within its TTL keeps its own prefix cached (tuning run 2)", () => {
  // Shape of runs/tuning/Best-20261210-114717 calls 19 -> 24: B's last call (prompt 23,520, out 56), then A, then back to B.
  const c = new CacheTracker(policy);
  c.recordCall("B", { input: 288, cacheRead: 23_232, cacheWrite: 0, output: 56 }, 0);
  c.recordCall("A", { input: 4007, cacheRead: 17_536, cacheWrite: 0, output: 403 }, 30_000);
  const info = c.info("B", 40_000);
  assert.equal(info.warm, false); // not warm for staying: A served the latest turns
  assert.equal(info.reusable_prefix_tokens, 23_576);
  const e = estimateAll(policy, "A", c.all(40_000), { prefix_tokens: 26_000, new_tokens: 500 }, 100);
  assert.equal(e.B.cached_tokens, 23_576); // observed on the real call 24: 23,232 cached
  close(e.B.usd_now, ((26_000 - 23_576 + 500) * 0.05 + 23_576 * 0.01 + 100 * 0.2) / 1e6);
  // beyond the TTL nothing is reusable
  assert.equal(c.info("B", (policy.models.B.cache_ttl_s + 1) * 1000).reusable_prefix_tokens, undefined);
  // a model that never served the conversation: whole prefix uncached (the brief's formula)
  assert.equal(e["M-low"].cached_tokens, 0);
});
