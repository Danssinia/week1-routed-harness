// The decision pipeline: engine -> guards -> floors. Pure apart from the engine call.
import { rungIndex } from "./policy.ts";
import { applyGuards } from "./guards.ts";
import { activeFloors, applyFloors } from "./floors.ts";
import { rulesEngine } from "./engines/rules.ts";
import type { DecisionContext, Engine, FinalDecision } from "./types.ts";

export async function decide(ctx: DecisionContext, engine: Engine & { lastFallback?: string | null; lastActual?: string; lastUsage?: FinalDecision["engine_usage"] }): Promise<FinalDecision> {
  const t0 = Date.now();
  let out;
  let fallback: string | null = null;
  let actual = engine.name;
  let usage: FinalDecision["engine_usage"] = null;
  try {
    out = await engine.decide(ctx);
    fallback = engine.lastFallback ?? null;
    actual = engine.lastActual || engine.name;
    usage = engine.lastUsage && engine.lastUsage.length ? engine.lastUsage : null;
  } catch (e) {
    // R-ENGINE-FALLBACK also covers an engine that throws.
    fallback = `engine ${engine.name} threw: ${(e as Error).message}`;
    actual = `rules (fallback: ${fallback})`;
    out = await rulesEngine.decide(ctx);
  }
  const engineLatency = Date.now() - t0;

  const g = applyGuards(ctx, out);
  const floors = activeFloors(ctx.policy, ctx.floor_active, ctx.signals.sensitive_hits);
  const f = applyFloors(ctx.policy, g.decision, floors);
  const steps = f.step ? [...g.steps, f.step] : g.steps;
  const final = f.decision;

  const p = ctx.policy;
  let kind: FinalDecision["switch_kind"] = "none";
  if (ctx.current_rung !== null && final.rung !== ctx.current_rung) {
    const a = rungIndex(p, ctx.current_rung);
    const b = rungIndex(p, final.rung);
    kind = b > a ? "up" : b < a ? "down" : "lateral";
  }
  return {
    ...final,
    engine: engine.name,
    engine_output: out,
    engine_fallback: fallback,
    engine_actual: actual,
    engine_usage: usage,
    engine_latency_ms: engineLatency,
    guards: steps,
    floor_applied: f.applied,
    switched: kind !== "none",
    switch_kind: kind,
  };
}
