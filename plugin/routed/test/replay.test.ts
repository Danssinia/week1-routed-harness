// REPLAY: every decision recorded in the final held-out Best runs (traces/final/Best, run with tag final-runs-v1,
// policy 1.3.0) is fed through the CURRENT code (final-code-v2, policy 1.4.0: explicit cache-write price + R-COLD).
// The estimates and the chosen rung/rule must match the recorded ones. The test fails and lists every difference.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { estimateAll } from "../src/economics.ts";
import { decide } from "../src/router.ts";
import { rulesEngine } from "../src/engines/rules.ts";
import type { CacheInfo, DecisionContext } from "../src/types.ts";
import { policy } from "./helpers.ts";

const here = dirname(new URL(import.meta.url).pathname);
const bestDir = join(here, "..", "..", "..", "traces", "final", "Best");

/** v1 traces carry no cold_kind; derive it from the recorded `why` (same strings CacheTracker.info writes). */
function withColdKind(c: Record<string, CacheInfo>): Record<string, CacheInfo> {
  const out: Record<string, CacheInfo> = {};
  for (const [k, v] of Object.entries(c)) {
    let cold_kind: CacheInfo["cold_kind"];
    if (!v.warm) {
      if (v.why.startsWith("never")) cold_kind = "never";
      else if (v.why.startsWith("compaction")) cold_kind = "compaction";
      else if (v.why.startsWith("idle")) cold_kind = "idle";
      else if (v.why.startsWith("another model")) cold_kind = "other_model";
    }
    out[k] = { ...v, cold_kind };
  }
  return out;
}

function traceFiles(): string[] {
  const files: string[] = [];
  for (const task of readdirSync(bestDir)) for (const f of readdirSync(join(bestDir, task))) if (f.endsWith(".jsonl")) files.push(join(bestDir, task, f));
  return files.sort();
}

test("replay: final Best decisions give identical estimates and models under final-code-v2", { skip: !existsSync(bestDir) && "traces/final/Best not present" }, async (t) => {
  const diffs: string[] = [];
  let decisions = 0;
  let estimatesCompared = 0;
  let coldCurrent = 0;
  let maxRel = 0;
  for (const f of traceFiles()) {
    const task = f.split("/").slice(-2, -1)[0];
    for (const line of readFileSync(f, "utf8").split("\n")) {
      if (!line.trim()) continue;
      const r = JSON.parse(line);
      if (r.type !== "decision") continue;
      decisions++;
      const ei = r.engine_inputs;
      const cache = withColdKind(ei.cache);
      const est = estimateAll(policy, ei.current_rung, cache, ei.request_split, ei.expected_output_tokens);
      for (const [rung, rec] of Object.entries<any>(r.estimates)) {
        estimatesCompared++;
        const e = est[rung] as any;
        for (const k of ["prefix_tokens", "new_tokens", "cached_tokens", "expected_output_tokens", "is_stay"])
          if (e[k] !== rec[k]) diffs.push(`${task} call ${r.call_index} ${rung}.${k}: recorded ${rec[k]}, now ${e[k]}`);
        for (const k of ["usd_now", "usd_horizon"]) {
          const rel = Math.abs(e[k] - rec[k]) / Math.max(1e-30, Math.abs(rec[k]));
          maxRel = Math.max(maxRel, rel);
          if (rel > 1e-9) diffs.push(`${task} call ${r.call_index} ${rung}.${k}: recorded ${rec[k]}, now ${e[k]}`);
        }
      }
      if (ei.current_rung) {
        const cur = cache[policy.ladder.find((x) => x.rung === ei.current_rung)!.model];
        if (cur.cold_kind === "idle" || cur.cold_kind === "compaction") coldCurrent++;
      }
      if (r.reason_kind === "direct") continue; // index.ts holds direct requests without the engine (none recorded)
      const ctx: DecisionContext = {
        policy,
        reason: ei.reason,
        call_index: r.call_index,
        current_rung: ei.current_rung,
        calls_since_switch: ei.calls_since_switch,
        signals: ei.signals,
        cache,
        estimates: est,
        spent_list_usd: ei.spent_list_usd,
        recent_latency_s: ei.recent_latency_s,
        tools_in_flight: ei.tools_in_flight,
        failed: ei.failed ?? undefined,
        floor_active: ei.floor_active,
        tool_call_models: ei.tool_call_models,
      };
      const d = await decide(ctx, rulesEngine);
      if (d.rung !== r.decision.rung || d.rule !== r.decision.rule || d.model !== r.decision.model || d.engine_output.rule !== r.engine_output.rule)
        diffs.push(`${task} call ${r.call_index}: recorded ${r.decision.rung}/${r.decision.rule} (engine ${r.engine_output.rule}), now ${d.rung}/${d.rule} (engine ${d.engine_output.rule})`);
    }
  }
  t.diagnostic(`replayed ${decisions} decisions, ${estimatesCompared} rung estimates; max relative $ difference ${maxRel.toExponential(2)}; calls with the current model's cache cold (idle/compaction): ${coldCurrent}; differences: ${diffs.length}`);
  assert.ok(decisions > 0, "no decisions found");
  assert.deepEqual(diffs, []);
});
