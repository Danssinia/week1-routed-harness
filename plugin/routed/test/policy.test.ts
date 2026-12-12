// Policy loading and validation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { defaultPolicyPath, findRung, loadPolicy, loadYamlModule, modelOfRung, rungIndex, validatePolicy } from "../src/policy.ts";

const raw = () => loadYamlModule().parse(readFileSync(defaultPolicyPath(), "utf8")) as any;

test("shipped policy loads: three models, four rungs, versioned", () => {
  const p = loadPolicy();
  assert.match(p.version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(Object.keys(p.models).sort(), ["A", "B", "M"]);
  assert.deepEqual(p.ladder.map((r) => r.rung), ["B", "M-low", "M-high", "A"]);
  assert.equal(p.models.A.ref, "nvidia/nvidia/nemotron-3-ultra-550b-a55b");
  assert.equal(p.models.B.ref, "nvidia/nvidia/nemotron-3.5-lightning-30b-a3b");
  assert.equal(p.models.M.ref, "google/gemini-3.5-flash-lite");
  assert.equal(modelOfRung(p, "A").role, "strongest");
  assert.equal(p.tiers.strong, "A");
});

test("shipped list prices are the sourced ones (USD / 1M tokens)", () => {
  const p = loadPolicy();
  assert.deepEqual(p.models.A.list_price, { input: 0.6, cached_input: 0.12, cache_write: 0.6, output: 2.4 });
  assert.deepEqual(p.models.B.list_price, { input: 0.05, cached_input: 0.01, cache_write: 0.05, output: 0.2 });
  assert.deepEqual(p.models.M.list_price, { input: 0.3, cached_input: 0.03, cache_write: 0.3, output: 2.5 });
  for (const m of Object.values(p.models)) assert.deepEqual(m.paid_price, { input: 0, cached_input: 0, cache_write: 0, output: 0 });
  assert.match(p.models.A.list_price_source, /BORROWED/);
  assert.match(p.models.B.list_price_source, /BORROWED/);
});

test("R-COMPAT flag: only Gemini rejects foreign tool-call history", () => {
  const p = loadPolicy();
  assert.deepEqual([p.models.A.rejects_foreign_tool_history, p.models.M.rejects_foreign_tool_history, p.models.B.rejects_foreign_tool_history], [false, true, false]);
});

test("floors: payments/ and auth/ require tier strong", () => {
  const p = loadPolicy();
  assert.deepEqual(p.floors[0].paths, ["payments/", "auth/"]);
  assert.equal(p.tiers[p.floors[0].min_tier], "A");
});

test("ROUTER_POLICY env overrides the path", () => {
  const dir = mkdtempSync(join(tmpdir(), "pol-"));
  const f = join(dir, "p.yaml");
  writeFileSync(f, readFileSync(defaultPolicyPath(), "utf8").replace(/^version: .*$/m, "version: 9.9.9"));
  const old = process.env.ROUTER_POLICY;
  process.env.ROUTER_POLICY = f;
  try {
    assert.equal(loadPolicy().version, "9.9.9");
  } finally {
    if (old === undefined) delete process.env.ROUTER_POLICY;
    else process.env.ROUTER_POLICY = old;
  }
});

const bad: [string, (r: any) => void, RegExp][] = [
  ["missing version", (r) => delete r.version, /version/],
  ["non-semver version", (r) => (r.version = "v1"), /version must look like/],
  ["ladder model not in models", (r) => (r.ladder[0].model = "Z"), /not in models/],
  ["effort that Pi lacks", (r) => (r.ladder[0].effort = "turbo"), /not a Pi thinking level/],
  ["duplicate rung", (r) => (r.ladder[1].rung = "B"), /unique/],
  ["start rung off the ladder", (r) => (r.start_rung = "C"), /not on the ladder/],
  ["floor tier unknown", (r) => (r.floors[0].min_tier = "huge"), /not in tiers/],
  ["negative price", (r) => (r.models.A.list_price.input = -1), /list_price.input/],
  ["missing provider", (r) => delete r.models.M.provider, /provider/],
  ["unknown exemption", (r) => r.no_switch.exempt_from_warm_cache.push("vibes"), /unknown reason/],
  ["horizon zero", (r) => (r.economics.payback_horizon_calls = 0), /payback_horizon_calls/],
];
for (const [name, mutate, re] of bad)
  test(`invalid policy rejected: ${name}`, () => {
    const r = raw();
    mutate(r);
    assert.throws(() => validatePolicy(r), re);
  });

test("findRung / rungIndex (R-ALLOW lookups)", () => {
  const p = loadPolicy();
  assert.equal(findRung(p, "google/gemini-3.5-flash-lite", "high")?.rung, "M-high");
  assert.equal(findRung(p, "openai/gpt-5"), undefined);
  assert.throws(() => rungIndex(p, "nope"));
});

test("tuning policy (start on Flash-Lite) loads and differs from the main policy only in start rung and version", () => {
  const main = loadPolicy();
  const t = loadPolicy(join(dirname(defaultPolicyPath()), "policies", "tuning-start-flash-lite.yaml"));
  assert.equal(t.start_rung, "M-low");
  assert.match(t.version, /-tuning-start-flash-lite$/);
  const strip = (p: any) => ({ ...p, start_rung: null, version: null, source_path: null });
  assert.deepEqual(strip(t), strip(main));
});
