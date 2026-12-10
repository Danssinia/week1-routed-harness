// Both engines, and the shared decide() interface.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rulesEngine } from "../src/engines/rules.ts";
import { makeLlmEngine, summarize, type FetchLike } from "../src/engines/llm.ts";
import { makeEngine } from "../src/engines/index.ts";
import { ctx, quietSignals, policy } from "./helpers.ts";

const sig = (o: object) => ({ ...quietSignals(), ...o });

test("rules: first call starts on the start rung (R-START)", () => {
  const d = rulesEngine.decide(ctx({ current_rung: null })) as any;
  assert.equal(d.rung, "B");
  assert.equal(d.rule, "R-START");
  assert.equal(d.model, policy.models.B.ref);
});

test("rules: 2 failed commands after an edit -> one rung up (R-UP-FAIL)", () => {
  const d = rulesEngine.decide(ctx({ signals: sig({ failures_after_edit: 2 }) })) as any;
  assert.deepEqual([d.rung, d.rule], ["M-low", "R-UP-FAIL"]);
});
test("rules: same file edited 3 times -> up (R-UP-EDITS)", () => {
  const d = rulesEngine.decide(ctx({ current_rung: "M-low", signals: sig({ max_same_file_edits: 3, max_same_file: "a.py" }) })) as any;
  assert.deepEqual([d.rung, d.rule], ["M-high", "R-UP-EDITS"]);
  assert.equal(d.effort, "high");
});
test("rules: 8 turns without progress -> up (R-UP-STALL)", () => {
  const d = rulesEngine.decide(ctx({ current_rung: "M-high", signals: sig({ turns_without_progress: 8 }) })) as any;
  assert.deepEqual([d.rung, d.rule], ["A", "R-UP-STALL"]);
});
test("rules: below thresholds nothing fires (R-HOLD)", () => {
  const d = rulesEngine.decide(ctx({ signals: sig({ failures_after_edit: 1, max_same_file_edits: 2, turns_without_progress: 7 }) })) as any;
  assert.deepEqual([d.rung, d.rule], ["B", "R-HOLD"]);
});
test("rules: step-up on the top rung stays put", () => {
  const d = rulesEngine.decide(ctx({ current_rung: "A", signals: sig({ failures_after_edit: 5 }) })) as any;
  assert.equal(d.rung, "A");
});
test("rules: 3 slow calls -> one rung down (R-LAT); 2 are not enough", () => {
  assert.equal((rulesEngine.decide(ctx({ current_rung: "A", recent_latency_s: [61, 70, 90] })) as any).rule, "R-LAT");
  assert.equal((rulesEngine.decide(ctx({ current_rung: "A", recent_latency_s: [10, 70, 90] })) as any).rule, "R-HOLD");
});
test("rules: 4 good turns above start -> down (R-DOWN); not below the start rung", () => {
  const d = rulesEngine.decide(ctx({ current_rung: "M-high", signals: sig({ good_turns_in_row: 4 }) })) as any;
  assert.deepEqual([d.rung, d.rule], ["M-low", "R-DOWN"]);
  assert.equal((rulesEngine.decide(ctx({ current_rung: "B", signals: sig({ good_turns_in_row: 9 }) })) as any).rule, "R-HOLD");
});
test("rules: every decision has the interface fields and confidence 1", () => {
  const d = rulesEngine.decide(ctx()) as any;
  for (const k of ["rung", "model", "effort", "confidence", "reason", "rule"]) assert.ok(k in d, k);
  assert.equal(d.confidence, 1);
});

// ---- LLM engine (fetch is stubbed: no network in tests) ----
const reply = (content: string, status = 200): FetchLike => async () => ({ ok: status < 400, status, json: async () => ({ choices: [{ message: { content } }] }), text: async () => content });
const env = { GROQ_API_KEY: "test-not-a-key" };

test("llm: valid answer is used, confidence clamped, step-up tagged with the firing rule", async () => {
  const e = makeLlmEngine({ fetch: reply('{"rung":"M-low","confidence":1.7,"reason":"tests failing"}'), env });
  const d = await e.decide(ctx({ signals: sig({ failures_after_edit: 2 }) }));
  assert.equal(d.rung, "M-low");
  assert.equal(d.confidence, 1);
  assert.equal(d.rule, "R-UP-FAIL");
  assert.equal(e.lastFallback, null);
});
test("llm: an unsignalled move is tagged R-LLM (no exemptions)", async () => {
  const e = makeLlmEngine({ fetch: reply('{"rung":"A","confidence":0.4,"reason":"hunch"}'), env });
  assert.equal((await e.decide(ctx())).rule, "R-LLM");
});
test("llm: sends model, JSON mode and only the structured summary (never the conversation)", async () => {
  let sent: any;
  const f: FetchLike = async (url, init) => {
    sent = { url, body: JSON.parse(init.body), auth: init.headers.authorization };
    return reply('{"rung":"B","confidence":0.9,"reason":"fine"}')(url, init);
  };
  const c = ctx();
  await makeLlmEngine({ fetch: f, env }).decide(c);
  assert.equal(sent.url, policy.engines.llm.endpoint);
  assert.equal(sent.body.model, "openai/gpt-oss-20b");
  assert.deepEqual(sent.body.response_format, { type: "json_object" });
  assert.deepEqual(JSON.parse(sent.body.messages[1].content), summarize(c));
  assert.ok(!("messages" in summarize(c)));
});
const fallbacks: [string, FetchLike | null, RegExp][] = [
  ["timeout", (_u, init) => new Promise((_res, rej) => init.signal.addEventListener("abort", () => rej(new Error("aborted")))), /timeout after/],
  ["HTTP 429", reply("{}", 429), /HTTP 429 \(rate limited\)/],
  ["HTTP 500", reply("{}", 500), /HTTP 500/],
  ["non-JSON answer", reply("I think B"), /not JSON/],
  ["unknown rung", reply('{"rung":"gpt-5","confidence":1}'), /unknown rung/],
  ["network error", async () => { throw new Error("ECONNRESET"); }, /request failed/],
];
for (const [name, f, re] of fallbacks)
  test(`llm: ${name} -> falls back to the rules engine (R-ENGINE-FALLBACK)`, async () => {
    const pol = { ...policy, engines: { llm: { ...policy.engines.llm, timeout_ms: 50 } } };
    const e = makeLlmEngine({ fetch: f!, env });
    const c = ctx({ policy: pol, signals: sig({ failures_after_edit: 2 }) });
    const d = await e.decide(c);
    assert.match(e.lastFallback ?? "", re);
    const r = rulesEngine.decide(c) as any;
    assert.deepEqual([d.rung, d.rule], [r.rung, r.rule]);
  });
test("llm: missing key -> fallback, no request made", async () => {
  let called = false;
  const e = makeLlmEngine({ fetch: async () => { called = true; throw new Error("x"); }, env: {} });
  await e.decide(ctx());
  assert.equal(called, false);
  assert.match(e.lastFallback ?? "", /GROQ_API_KEY not set/);
});

test("engines are swapped by ROUTER_ENGINE alone", () => {
  assert.equal(makeEngine("rules").name, "rules");
  assert.equal(makeEngine("llm").name, "llm");
  assert.equal(makeEngine("groq").name, "llm"); // alias
  assert.throws(() => makeEngine("magic"), /ROUTER_ENGINE/);
});
