// Stay/switch estimates, cache state, estimate error.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CacheTracker, actualVsEstimate, blockFloor, cost, estimateAll, estimateTokensOf, expectedOutputTokens, prefixFor, splitRequest, thinkingTokensByModel } from "../src/economics.ts";
import { policy } from "./helpers.ts";

const close = (a: number, b: number, eps = 1e-12) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test("cost(): USD per 1M tokens", () => {
  close(cost(policy.models.A.list_price, 1_000_000, 0, 0), 0.6);
  close(cost(policy.models.A.list_price, 0, 1_000_000, 0), 0.12);
  close(cost(policy.models.A.list_price, 0, 0, 1_000_000), 2.4);
});

test("stay = cached prefix (last prompt + output, whole blocks) at cached price + rest + expected output (hand-checked)", () => {
  const c = new CacheTracker(policy);
  c.recordCall("B", { input: 2000, cacheRead: 8000, cacheWrite: 0, output: 200 }, 1_000);
  const e = estimateAll(policy, "B", c.all(2_000), { prefix_tokens: 10_200, new_tokens: 500 }, 200);
  assert.equal(e.B.is_stay, true);
  assert.equal(e.B.cached_tokens, 8448); // floor(10,200 / 2,112) = 4 blocks of 2,112 (Lightning)
  close(e.B.usd_now, (8448 * 0.01 + (10_200 - 8448 + 500) * 0.05 + 200 * 0.2) / 1e6);
});

test("blocks: Lightning 2,112, Ultra 4,384, Flash-Lite exact (measured on the tuning traces)", () => {
  assert.equal(policy.models.B.cache_block_tokens, 2112);
  assert.equal(policy.models.A.cache_block_tokens, 4384);
  assert.equal(policy.models.M.cache_block_tokens, null);
  // real tuning calls: Lightning prev prompt+output 17,121 -> 16,896 cached; Ultra 21,134 -> 17,536; 16,106 -> 13,152
  assert.equal(blockFloor(17_121, 2112), 16_896);
  assert.equal(blockFloor(21_134, 4384), 17_536);
  assert.equal(blockFloor(16_106, 4384), 13_152);
  assert.equal(blockFloor(3_914, 4384), 0); // below one block: nothing cached (A run, calls 3-4)
  assert.equal(blockFloor(1234, null), 1234);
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
  // by hand for A: call 1: 1000 in + 100 out; then the prompt grows by new+out = 1100 per call, and the earlier
  // prompt is cached in whole 4,384-token blocks
  let want = (1000 * 0.6 + 100 * 2.4) / 1e6;
  let prompt = 1000 + 100;
  for (let k = 0; k < H - 1; k++) {
    const cached = Math.floor(prompt / 4384) * 4384;
    want += ((prompt - cached + 1100) * 0.6 + cached * 0.12 + 100 * 2.4) / 1e6;
    prompt += 1100;
  }
  close(e.A.usd_horizon, want);
  // Flash-Lite (no blocks): the whole earlier prompt is cached
  let wantM = (1000 * 0.3 + 100 * 2.5) / 1e6;
  prompt = 1100;
  for (let k = 0; k < H - 1; k++) {
    wantM += (1100 * 0.3 + prompt * 0.03 + 100 * 2.5) / 1e6;
    prompt += 1100;
  }
  close(e["M-low"].usd_horizon, wantM);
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
  assert.equal(e.B.cached_tokens, 23_232); // 11 blocks of 2,112: exactly what the real call 24 reported
  close(e.B.usd_now, ((26_000 - 23_232 + 500) * 0.05 + 23_232 * 0.01 + 100 * 0.2) / 1e6);
  // beyond the TTL nothing is reusable
  assert.equal(c.info("B", (policy.models.B.cache_ttl_s + 1) * 1000).reusable_prefix_tokens, undefined);
  // a model that never served the conversation: whole prefix uncached (the brief's formula)
  assert.equal(e["M-low"].cached_tokens, 0);
});

test("prefix per target: the last model's thinking is dropped, the target's own thinking is added (tuning run 2, call 32)", () => {
  const msgs: any[] = [
    { role: "user", content: "x" },
    { role: "assistant", provider: "nvidia", model: "nvidia/nemotron-3-ultra-550b-a55b", content: [{ type: "thinking", thinking: "a".repeat(400) }], usage: { input: 10, cacheRead: 0, cacheWrite: 0, output: 5 }, stopReason: "toolUse" },
    { role: "assistant", provider: "nvidia", model: "nvidia/nemotron-3.5-lightning-30b-a3b", content: [{ type: "thinking", thinking: "b".repeat(18_454) }], usage: { input: 1897, cacheRead: 27_456, cacheWrite: 0, output: 159 }, stopReason: "toolUse" },
  ];
  const split = splitRequest(msgs);
  assert.equal(split.last_model, "nvidia/nvidia/nemotron-3.5-lightning-30b-a3b");
  assert.equal(split.prefix_tokens, 29_512); // Lightning's view
  assert.deepEqual(thinkingTokensByModel(msgs), { "nvidia/nvidia/nemotron-3-ultra-550b-a55b": 100, "nvidia/nvidia/nemotron-3.5-lightning-30b-a3b": 4614 });
  // Ultra sees 29,512 - 4,614 + 100 (its own) = 24,998; the real call 32 reported 24,911 (its own thinking was smaller)
  assert.equal(prefixFor(split, "nvidia/nvidia/nemotron-3-ultra-550b-a55b"), 24_998);
  assert.equal(prefixFor(split, "nvidia/nvidia/nemotron-3.5-lightning-30b-a3b"), 29_512);
});
