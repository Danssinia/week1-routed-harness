// Routing-off switch, trace writing, receipt, errors, pacing, sub-task plumbing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pinnedDecision, resolvePin } from "../src/pin.ts";
import { TraceWriter, traceDir, TRACE_SCHEMA } from "../src/trace.ts";
import { buildReceipt, formatReceipt, type CallUsage } from "../src/receipt.ts";
import { failureClass, isRateLimit, statusFromError } from "../src/errors.ts";
import { Pacer } from "../src/pacing.ts";
import { parseChildStream, subtaskArgs } from "../src/subtask.ts";
import { explainOne } from "../src/explain.ts";
import { ctx, policy, quietSignals } from "./helpers.ts";

// ---- routing off ----
test("ROUTER_PIN resolves model keys and rungs; unset means routing on; junk is an error", () => {
  assert.equal(resolvePin(policy, undefined), null);
  assert.equal(resolvePin(policy, ""), null);
  assert.equal(resolvePin(policy, "A"), "A");
  assert.equal(resolvePin(policy, "B"), "B");
  assert.equal(resolvePin(policy, "M"), "M-low");
  assert.equal(resolvePin(policy, "M-high"), "M-high");
  assert.throws(() => resolvePin(policy, "gpt"), /ROUTER_PIN/);
});
test("pinned: every call goes to the pinned model, whatever the signals; floors are recorded but not applied", () => {
  const loud = { ...quietSignals(), failures_after_edit: 9, max_same_file_edits: 9, turns_without_progress: 99, sensitive_hits: ["sensitive-paths"] };
  for (const over of [{}, { signals: loud }, { reason: "retry" as const }, { spent_list_usd: 99 }, { current_rung: null }]) {
    const d = pinnedDecision(ctx(over), "B");
    assert.deepEqual([d.rung, d.model, d.rule, d.engine, d.switched, d.floor_applied], ["B", policy.models.B.ref, "R-PIN", "none", false, null]);
  }
  const d = pinnedDecision(ctx({ signals: loud }), "B");
  assert.match(d.guards[0].why, /^NOT applied \(routing off\)/);
});

// ---- traces ----
test("trace writer: one JSONL record per write with schema, type, ts, task_id; secrets scrubbed", () => {
  const dir = mkdtempSync(join(tmpdir(), "tr-"));
  const w = new TraceWriter(dir, "task/1 x");
  w.write("decision", { call_index: 1, decision: { rung: "B" }, nested: { api_key: "SHOULD-NOT-APPEAR", Authorization: "Bearer X", ok: 1 } });
  w.write("task_end", { receipt: { calls: 1 } });
  assert.deepEqual(readdirSync(dir), ["task_1_x.jsonl"]);
  const text = readFileSync(join(dir, "task_1_x.jsonl"), "utf8");
  assert.ok(!text.includes("SHOULD-NOT-APPEAR") && !text.includes("Bearer"));
  const lines = text.trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.deepEqual([lines[0].schema, lines[0].type, lines[0].task_id, lines[0].call_index], [TRACE_SCHEMA, "decision", "task_1_x", 1]);
  assert.ok(!Number.isNaN(Date.parse(lines[0].ts)));
  assert.deepEqual(lines[0].nested, { ok: 1 });
});
test("trace dir: flag, then ROUTER_TRACE_DIR, then ~/.pi/routed-traces (never the task repo)", () => {
  const old = process.env.ROUTER_TRACE_DIR;
  try {
    process.env.ROUTER_TRACE_DIR = "/env/dir";
    assert.equal(traceDir("/flag/dir"), "/flag/dir");
    assert.equal(traceDir(undefined), "/env/dir");
    delete process.env.ROUTER_TRACE_DIR;
    assert.match(traceDir(undefined), /\.pi\/routed-traces$/);
  } finally {
    if (old === undefined) delete process.env.ROUTER_TRACE_DIR;
    else process.env.ROUTER_TRACE_DIR = old;
  }
});

// ---- receipt ----
test("receipt: model mix, paid $0, list split, cache hit rate, pinned-A estimate (hand-checked)", () => {
  const calls: CallUsage[] = [
    { model_key: "B", model_ref: policy.models.B.ref, input: 3000, cached: 0, cache_write: 0, output: 300, end_ms: 0, ok: true, level: 1 },
    { model_key: "B", model_ref: policy.models.B.ref, input: 1000, cached: 3000, cache_write: 0, output: 200, end_ms: 10_000, ok: true, level: 1 },
    { model_key: "A", model_ref: policy.models.A.ref, input: 4500, cached: 0, cache_write: 0, output: 100, end_ms: 20_000, ok: true, level: 1 },
  ];
  const r = buildReceipt(policy, calls, { switches: 1, compactions: 0, rate_limited_calls: 0, wall_clock_s: 30, mode: "test" });
  const eq = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`);
  eq(r.cost_list_usd, (4000 * 0.05 + 3000 * 0.01 + 500 * 0.2 + 4500 * 0.6 + 100 * 2.4) / 1e6);
  eq(r.cost_list_split_usd.cached_input, (3000 * 0.01) / 1e6);
  eq(r.cost_paid_usd, 0);
  eq(r.cache_hit_rate!, 3000 / (8500 + 3000));
  eq(r.pinned_A_list_usd_estimate, (3000 * 0.6 + 300 * 2.4 + 1000 * 0.6 + 3000 * 0.12 + 200 * 2.4 + 500 * 0.6 + 4000 * 0.12 + 100 * 2.4) / 1e6);
  assert.match(r.pinned_A_note, /^ESTIMATE/);
  assert.equal(r.model_mix[policy.models.B.ref].calls, 2);
  assert.match(formatReceipt(r), /pinned to A \(ESTIMATE\)/);
});

// ---- errors: 429 never a model failure ----
test("429 / quota errors are classed rate_limited", () => {
  assert.equal(statusFromError('429 {"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}'), 429);
  assert.equal(isRateLimit([], "You exceeded your current quota"), true);
  assert.equal(isRateLimit([429], ""), true);
  assert.equal(isRateLimit([503], "model overloaded"), false);
  assert.equal(failureClass(false, "error", [429], ""), "rate_limited");
  assert.equal(failureClass(false, "error", [503], "high demand"), "provider_or_model_error");
  assert.equal(failureClass(false, "aborted", [], ""), "aborted");
  assert.equal(failureClass(true, "stop", [], ""), null);
});

// ---- pacing ----
test("pacing: min interval per model and Gemini TPM budget", async () => {
  let now = 0;
  const pacer = new Pacer(policy, () => now, async (ms) => { now += ms; });
  await pacer.pace("M", 1000);
  assert.equal(pacer.waitFor("M", 1000).ms, policy.models.M.min_interval_s * 1000);
  assert.equal(pacer.waitFor("B", 1000).ms, 0); // other model unaffected
  now = 10_000;
  await pacer.pace("M", 240_000);
  now = 20_000;
  const w = pacer.waitFor("M", 20_000); // 1k + 240k + 20k > 250k: wait until the 240k request leaves the window
  assert.equal(w.ms, 50_000);
  assert.match(w.why, /TPM/);
});

// ---- sub-task plumbing ----
test("sub-task: fresh process args (no session, no extensions, read-only tools)", () => {
  const a = subtaskArgs({ provider: "nvidia", model: "m", effort: "medium", tools: ["read", "bash"], spec: "run tests" });
  for (const f of ["--print", "--no-session", "--no-extensions", "--no-skills"]) assert.ok(a.includes(f), f);
  assert.deepEqual(a.slice(a.indexOf("--tools"), a.indexOf("--tools") + 2), ["--tools", "read,bash"]);
  assert.equal(a.at(-1), "run tests");
});
test("sub-task: child JSON stream parsed (usage summed, last text kept, errors kept)", () => {
  const ev = (m: object) => JSON.stringify({ type: "message_end", message: m });
  const out = [
    JSON.stringify({ type: "session", id: "x" }),
    ev({ role: "user", content: "spec" }),
    ev({ role: "assistant", content: [{ type: "text", text: "first" }], usage: { input: 100, output: 10, cacheRead: 5, cacheWrite: 0 }, stopReason: "toolUse" }),
    ev({ role: "assistant", content: [], usage: { input: 0, output: 0 }, stopReason: "error", errorMessage: "429 quota" }),
    ev({ role: "assistant", content: [{ type: "text", text: "2 failures: test_a, test_b" }], usage: { input: 200, output: 20, cacheRead: 50, cacheWrite: 0 }, stopReason: "stop" }),
    "not json",
  ].join("\n");
  const p = parseChildStream(out);
  assert.equal(p.text, "2 failures: test_a, test_b");
  assert.deepEqual(p.usage, { input: 300, output: 30, cacheRead: 55, cacheWrite: 0, calls: 3, errors: 1 });
  assert.deepEqual(p.http_errors, ["429 quota"]);
});

test("/route explanation mentions the move, the rule and a rate limit in plain words", () => {
  const s = explainOne({ call_index: 4, from_rung: "B", decision: { rung: "B", model: "m", effort: "medium", rule: "R-NS-RETRY", reason: "x", confidence: 1, engine: "rules", switched: false }, rate_limited: true });
  assert.match(s, /Call 4: stayed on B/);
  assert.match(s, /rule R-NS-RETRY/);
  assert.match(s, /not counted as a model failure/);
});

test("/route wording (tuning run 2): engine answer first, no duplicated guard text, unsent aborts, unused effort", () => {
  const guarded = explainOne({
    call_index: 48, from_rung: "A",
    engine_output: { rung: "B", rule: "R-DOWN", reason: "LLM: cheaper rung" },
    decision: { rung: "A", model: "m", effort: "high", effort_applied: false, rule: "R-NS-GAP", reason: "LLM: cheaper rung; only 0 call(s) since the last switch (minimum 2)", confidence: 0.9, engine: "llm", switched: false, guards: [{ rule: "R-NS-GAP", from: "B", to: "A", why: "only 0 call(s) since the last switch (minimum 2)" }] },
    usage: { input: 1, cached: 2, output: 3 }, latency_s: 1, http_statuses: [200],
  });
  assert.equal(guarded.match(/only 0 call\(s\)/g)?.length, 1);
  assert.match(guarded, /Why: the llm engine said B: LLM: cheaper rung \[rule R-DOWN\]/);
  assert.match(guarded, /effort high \(not sent to this provider\)/);
  const aborted = explainOne({ call_index: 51, from_rung: "A", decision: { rung: "B", model: "m", effort: "medium", rule: "R-DOWN", reason: "x", confidence: 1, engine: "llm", switched: true }, stop_reason: "aborted", error: "This operation was aborted", http_statuses: [], usage: { input: 0, cached: 0, output: 0 } });
  assert.match(aborted, /aborted before it was sent/);
  assert.doesNotMatch(aborted, /Provider reported/);
});
