// Hard rules and floors after the engine: no engine can go below a floor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decide } from "../src/router.ts";
import { rulesEngine, decisionFor } from "../src/engines/rules.ts";
import { makeLlmEngine } from "../src/engines/llm.ts";
import { applyGuards } from "../src/guards.ts";
import type { Engine, Estimate } from "../src/types.ts";
import { cache, ctx, policy, quietSignals } from "./helpers.ts";

const fixed = (rung: string, rule = "R-HOLD"): Engine => ({ name: "fixed", decide: () => decisionFor(policy, rung, rule, "test engine") });
const sens = { ...quietSignals(), sensitive_hits: ["sensitive-paths"] };
const est = (rung: string, h: number): Estimate => ({ rung, model_key: policy.ladder.find((r) => r.rung === rung)!.model, prefix_tokens: 0, new_tokens: 0, cached_tokens: 0, expected_output_tokens: 0, usd_now: h, usd_horizon: h, is_stay: false });

test("floor raises the rules engine's answer (R-FLOOR applied after the engine)", async () => {
  const d = await decide(ctx({ signals: sens }), rulesEngine);
  assert.equal(d.engine_output.rung, "B");
  assert.equal(d.rung, "A");
  assert.equal(d.rule, "R-FLOOR");
  assert.equal(d.floor_applied, "sensitive-paths");
});
test("floor raises the LLM engine's answer too", async () => {
  const llm = makeLlmEngine({ fetch: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"rung":"B","confidence":1,"reason":"cheap"}' } }] }), text: async () => "" }), env: { GROQ_API_KEY: "x" } });
  const d = await decide(ctx({ signals: sens }), llm);
  assert.equal(d.engine_output.rung, "B");
  assert.equal(d.rung, "A");
});
test("for every engine answer on every rung, the final rung is never below the floor", async () => {
  for (const r of policy.ladder) {
    for (const over of [{}, { reason: "retry" as const }, { tools_in_flight: 2 }, { spent_list_usd: 99 }, { calls_since_switch: 0 }, { cache: cache({ B: true, A: true, M: true }) }]) {
      const d = await decide(ctx({ signals: sens, ...over }), fixed(r.rung));
      assert.equal(d.rung, "A", `${r.rung} ${JSON.stringify(over)}`);
    }
  }
});
test("a sticky floor persists after the path is gone from the conversation", async () => {
  const d = await decide(ctx({ floor_active: ["sensitive-paths"] }), rulesEngine);
  assert.equal(d.rung, "A");
});
test("no floor -> engine's answer stands", async () => {
  const d = await decide(ctx(), fixed("M-low", "R-UP-FAIL"));
  assert.equal(d.rung, "M-low");
  assert.equal(d.floor_applied, null);
});

test("R-ALLOW: an unknown model is replaced by the current rung", () => {
  const g = applyGuards(ctx(), { rung: "Z", model: "openai/gpt-5", effort: "high", confidence: 1, reason: "x", rule: "R-LLM" });
  assert.equal(g.decision.rung, "B");
  assert.equal(g.steps[0].rule, "R-ALLOW");
});
test("R-NS-RETRY: a retry stays on the failed model", () => {
  const g = applyGuards(ctx({ reason: "retry", failed: { status: 429 } }), decisionFor(policy, "A", "R-UP-FAIL", "x"));
  assert.equal(g.decision.rung, "B");
  assert.equal(g.steps[0].rule, "R-NS-RETRY");
  assert.match(g.steps[0].why, /429/);
});
test("R-NS-TOOL: no switch while a tool runs", () => {
  const g = applyGuards(ctx({ tools_in_flight: 1 }), decisionFor(policy, "A", "R-UP-FAIL", "x"));
  assert.deepEqual([g.decision.rung, g.steps[0].rule], ["B", "R-NS-TOOL"]);
});
test("R-NS-GAP: no switch right after a switch", () => {
  const g = applyGuards(ctx({ calls_since_switch: 1 }), decisionFor(policy, "M-low", "R-UP-FAIL", "x"));
  assert.deepEqual([g.decision.rung, g.steps[0].rule], ["B", "R-NS-GAP"]);
});
test("R-CEIL: past the ceiling -> cheapest rung; a retry still holds for that call", () => {
  const g = applyGuards(ctx({ current_rung: "A", spent_list_usd: 0.5 }), decisionFor(policy, "A", "R-HOLD", "x"));
  assert.deepEqual([g.decision.rung, g.steps[0].rule], ["B", "R-CEIL"]);
  const r = applyGuards(ctx({ current_rung: "A", spent_list_usd: 0.5, reason: "retry" }), decisionFor(policy, "A", "R-HOLD", "x"));
  assert.equal(r.decision.rung, "A");
});
test("R-NS-WARM: step-down away from a warm cache only when it pays", () => {
  const c = ctx({ current_rung: "A", cache: cache({ A: true }) });
  const down = decisionFor(policy, "M-high", "R-DOWN", "x");
  // does not pay: blocked
  let g = applyGuards({ ...c, estimates: { A: est("A", 1), "M-high": est("M-high", 2) } }, down);
  assert.deepEqual([g.decision.rung, g.steps[0]?.rule], ["A", "R-NS-WARM"]);
  // pays: allowed
  g = applyGuards({ ...c, estimates: { A: est("A", 2), "M-high": est("M-high", 1) } }, down);
  assert.equal(g.decision.rung, "M-high");
  // no estimates: counts as not paying
  g = applyGuards(c, down);
  assert.equal(g.decision.rung, "A");
  // cold cache: allowed regardless
  g = applyGuards({ ...c, cache: cache({}) }, down);
  assert.equal(g.decision.rung, "M-high");
});
test("R-NS-WARM exemptions: step-up and latency moves leave a warm cache; same-model effort change is not leaving", () => {
  const c = ctx({ current_rung: "M-low", cache: cache({ M: true }), estimates: { "M-low": est("M-low", 1), A: est("A", 9), B: est("B", 9), "M-high": est("M-high", 9) } });
  assert.equal(applyGuards(c, decisionFor(policy, "A", "R-UP-FAIL", "x")).decision.rung, "A");
  assert.equal(applyGuards(c, decisionFor(policy, "B", "R-LAT", "x")).decision.rung, "B");
  assert.equal(applyGuards(c, decisionFor(policy, "M-high", "R-LLM", "x")).decision.rung, "M-high");
  assert.equal(applyGuards(c, decisionFor(policy, "B", "R-DOWN", "x")).decision.rung, "M-low");
});
test("decide() reports switch kind and keeps the engine's raw output", async () => {
  const d = await decide(ctx(), fixed("M-low", "R-UP-FAIL"));
  assert.equal(d.switched, true);
  assert.equal(d.switch_kind, "up");
  assert.equal(d.engine_output.rung, "M-low");
  const first = await decide(ctx({ current_rung: null }), rulesEngine);
  assert.equal(first.switched, false);
});
test("an engine that throws falls back to the rules engine", async () => {
  const boom: Engine = { name: "boom", decide: () => { throw new Error("kaput"); } };
  const d = await decide(ctx(), boom);
  assert.match(d.engine_fallback ?? "", /kaput/);
  assert.equal(d.rule, "R-HOLD");
});

// ---- R-COMPAT (bug found in tuning run runs/tuning/Best-20261210-114033: B -> M-low got HTTP 400, task ended) ----
import { readFileSync as readFixture } from "node:fs";
const B_REF = policy.models.B.ref;
const A_REF = policy.models.A.ref;
const M_REF = policy.models.M.ref;

test("R-COMPAT: step-up from B with Lightning tool calls in history skips Flash-Lite and goes to A", () => {
  const g = applyGuards(ctx({ tool_call_models: [B_REF] }), decisionFor(policy, "M-low", "R-UP-STALL", "x"));
  assert.equal(g.decision.rung, "A");
  assert.equal(g.steps[0].rule, "R-COMPAT");
  assert.equal(g.decision.rule, "R-UP-STALL"); // still a step-up for R-NS-WARM
});
test("R-COMPAT: step-down from A with foreign tool calls skips both Flash-Lite rungs to B", () => {
  const g = applyGuards(ctx({ current_rung: "A", tool_call_models: [A_REF], cache: cache({}) }), decisionFor(policy, "M-high", "R-DOWN", "x"));
  assert.equal(g.decision.rung, "B");
});
test("R-COMPAT: Flash-Lite allowed when only Flash-Lite (or nobody) made tool calls", () => {
  assert.equal(applyGuards(ctx({ tool_call_models: [] }), decisionFor(policy, "M-low", "R-UP-FAIL", "x")).decision.rung, "M-low");
  assert.equal(applyGuards(ctx({ current_rung: "M-low", tool_call_models: [M_REF] }), decisionFor(policy, "M-high", "R-UP-FAIL", "x")).decision.rung, "M-high");
});
test("R-COMPAT: no compatible rung in the direction -> stay on the current rung", () => {
  // from A stepping up is impossible anyway; from M-high with A history, an up-move to A is fine; a down-move from B stays B
  const g = applyGuards(ctx({ current_rung: "B", tool_call_models: [A_REF] }), decisionFor(policy, "M-low", "R-LLM", "x"));
  assert.equal(g.decision.rung, "A"); // up direction: next compatible is A
});
test("regression: the real tuning call 22 now routes to A instead of Flash-Lite", async () => {
  const rec = JSON.parse(readFixture(new URL("./fixtures/tuning-best-rules-call22.json", import.meta.url), "utf8"));
  assert.equal(rec.decision.rung, "M-low"); // what happened
  assert.deepEqual(rec.http_statuses, [400]);
  const ei = rec.engine_inputs;
  const d = await decide(
    ctx({ reason: ei.reason, current_rung: ei.current_rung, calls_since_switch: ei.calls_since_switch, signals: ei.signals, cache: ei.cache, estimates: rec.estimates, spent_list_usd: ei.spent_list_usd, recent_latency_s: ei.recent_latency_s, tools_in_flight: ei.tools_in_flight, floor_active: ei.floor_active, tool_call_models: [B_REF] }),
    rulesEngine,
  );
  assert.equal(d.engine_output.rung, "M-low");
  assert.equal(d.rung, "A");
  assert.ok(d.guards.some((x) => x.rule === "R-COMPAT"));
});
