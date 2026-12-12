// final-code-v2 (added AFTER the final held-out runs, which used final-runs-v1): the explicit cache-write price
// (R-ECON) and R-COLD. The replay against the recorded final runs is in replay.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CacheTracker, actualVsEstimate, cost, estimateAll } from "../src/economics.ts";
import { buildReceipt } from "../src/receipt.ts";
import { rulesEngine } from "../src/engines/rules.ts";
import { applyGuards } from "../src/guards.ts";
import type { Policy } from "../src/policy.ts";
import { cache, ctx, policy, quietSignals } from "./helpers.ts";

const close = (a: number, b: number, eps = 1e-15) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const sig = (o: object) => ({ ...quietSignals(), ...o });

/** A copy of the shipped policy where writing into A's cache costs 1.25x its input price (a provider with a surcharge). */
function surchargePolicy(): Policy {
  const p = structuredClone(policy);
  p.models.A.list_price.cache_write = 0.75;
  return p;
}

test("cache_write: shipped price equals the input price for every model (implicit caching, no surcharge)", () => {
  for (const m of Object.values(policy.models)) {
    assert.equal(m.list_price.cache_write, m.list_price.input, m.key);
    assert.equal(m.paid_price.cache_write, 0, m.key);
  }
  assert.equal(policy.version, "1.4.0");
});

test("cache_write: a switch writes the whole prefix into the new model's cache, at the cache-write price", () => {
  const p = surchargePolicy();
  const c = new CacheTracker(p);
  c.recordCall("B", { input: 2000, cacheRead: 8000, cacheWrite: 0, output: 200 }, 1_000);
  const e = estimateAll(p, "B", c.all(2_000), { prefix_tokens: 10_200, new_tokens: 500 }, 200);
  assert.equal(e.A.is_stay, false);
  assert.equal(e.A.cache_write_tokens, 10_200);
  close(e.A.usd_now, (500 * 0.6 + 10_200 * 0.75 + 200 * 2.4) / 1e6);
  // staying on B: only the block tail of the prefix is written (10,200 - 4 x 2,112), at B's cache-write price (= input)
  assert.equal(e.B.cache_write_tokens, 10_200 - 8448);
  close(e.B.usd_now, (500 * 0.05 + 8448 * 0.01 + (10_200 - 8448) * 0.05 + 200 * 0.2) / 1e6);
});

test("cache_write: with the shipped prices the estimate equals the v1 formula (whole uncached part at the input price)", () => {
  const c = new CacheTracker(policy);
  c.recordCall("B", { input: 2000, cacheRead: 8000, cacheWrite: 0, output: 200 }, 1_000);
  const e = estimateAll(policy, "B", c.all(2_000), { prefix_tokens: 10_200, new_tokens: 500 }, 200);
  close(e.A.usd_now, (10_700 * 0.6 + 200 * 2.4) / 1e6);
});

test("cache_write: reported cache writes are priced at the cache-write price in actualVsEstimate and the receipt", () => {
  const p = surchargePolicy();
  const u = { input: 1000, cacheRead: 4384, cacheWrite: 2000, output: 100 };
  const av = actualVsEstimate(p, "A", u, undefined);
  close(av.actual_list_usd!, (1000 * 0.6 + 4384 * 0.12 + 2000 * 0.75 + 100 * 2.4) / 1e6);
  const r = buildReceipt(p, [{ model_key: "A", model_ref: p.models.A.ref, input: 1000, cached: 4384, cache_write: 2000, output: 100, end_ms: 1, ok: true, level: 1 }], { switches: 0, compactions: 0, rate_limited_calls: 0, wall_clock_s: 1, mode: "test" });
  close(r.cost_list_split_usd.uncached_input, (1000 * 0.6 + 2000 * 0.75) / 1e6);
  close(r.cost_list_usd, av.actual_list_usd!);
  close(cost(p.models.A.list_price, 0, 0, 0, 1_000_000), 0.75);
});

const coldA = (kind: "idle" | "compaction" | "other_model" | "never") => ({
  ...cache({}),
  A: { model_key: "A", warm: false, why: `${kind} (test)`, cached_prefix_tokens: 0, cold_kind: kind },
});

test("R-COLD: cold cache (idle or compaction) above the start rung -> step down after cold_good_turns good turns", () => {
  assert.equal(policy.step_down.cold_good_turns, 2);
  for (const kind of ["idle", "compaction"] as const) {
    const d = rulesEngine.decide(ctx({ current_rung: "A", cache: coldA(kind), signals: sig({ good_turns_in_row: 2 }) })) as any;
    assert.deepEqual([d.rung, d.rule], ["M-high", "R-COLD"], kind);
  }
});

test("R-COLD: does not fire when the cache is warm, too few good turns, on the start rung, or cold for another reason", () => {
  const hold = (o: object) => (rulesEngine.decide(ctx(o)) as any).rule;
  assert.equal(hold({ current_rung: "A", cache: cache({ A: true }), signals: sig({ good_turns_in_row: 2 }) }), "R-HOLD");
  assert.equal(hold({ current_rung: "A", cache: coldA("idle"), signals: sig({ good_turns_in_row: 1 }) }), "R-HOLD");
  assert.equal(hold({ current_rung: "B", cache: { ...cache({}), B: { model_key: "B", warm: false, why: "idle", cached_prefix_tokens: 0, cold_kind: "idle" } }, signals: sig({ good_turns_in_row: 3 }) }), "R-HOLD");
  assert.equal(hold({ current_rung: "A", cache: coldA("other_model"), signals: sig({ good_turns_in_row: 3 }) }), "R-HOLD");
  // a step-up signal still wins, and 4+ good turns are the ordinary R-DOWN
  assert.equal(hold({ current_rung: "M-low", cache: { ...cache({}), M: { model_key: "M", warm: false, why: "idle", cached_prefix_tokens: 0, cold_kind: "idle" } }, signals: sig({ good_turns_in_row: 2, failures_after_edit: 2 }) }), "R-UP-FAIL");
  assert.equal(hold({ current_rung: "A", cache: coldA("idle"), signals: sig({ good_turns_in_row: 4 }) }), "R-DOWN");
});

test("R-COLD: the cache tracker labels why a model is cold", () => {
  const c = new CacheTracker(policy);
  assert.equal(c.info("A", 0).cold_kind, "never");
  c.recordCall("A", { input: 10, cacheRead: 0, cacheWrite: 0, output: 1 }, 0);
  assert.equal(c.info("A", 1_000).warm, true);
  assert.equal(c.info("A", (policy.models.A.cache_ttl_s + 1) * 1000).cold_kind, "idle");
  c.markCompaction();
  assert.equal(c.info("A", 1_000).cold_kind, "compaction");
});

test("R-COLD: hard limits still apply (R-NS-GAP holds a cold step-down right after a switch)", () => {
  const c = ctx({ current_rung: "A", calls_since_switch: 0, cache: coldA("idle"), signals: sig({ good_turns_in_row: 2 }) });
  const proposed = rulesEngine.decide(c) as any;
  assert.equal(proposed.rule, "R-COLD");
  const g = applyGuards(c, proposed);
  assert.deepEqual([g.decision.rung, g.decision.rule], ["A", "R-NS-GAP"]);
});
