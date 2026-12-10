// R-PIN: routing off. ROUTER_PIN names a model key (A, B, M) or a rung; every request then goes to that rung's model.
// No engine, no guards, no floors; the decision still records what a floor WOULD have done.
import type { Policy } from "./policy.ts";
import { decisionFor } from "./engines/rules.ts";
import { activeFloors, applyFloors } from "./floors.ts";
import type { DecisionContext, FinalDecision } from "./types.ts";

export function resolvePin(policy: Policy, pin: string | undefined): string | null {
  if (!pin) return null;
  if (policy.ladder.some((r) => r.rung === pin)) return pin;
  const r = policy.ladder.find((x) => x.model === pin);
  if (r) return r.rung;
  throw new Error(`ROUTER_PIN=${pin} is neither a rung (${policy.ladder.map((x) => x.rung).join(", ")}) nor a model key (${Object.keys(policy.models).join(", ")})`);
}

export function pinnedDecision(ctx: DecisionContext, rung: string): FinalDecision {
  const p = ctx.policy;
  const d = decisionFor(p, rung, "R-PIN", `routing off: pinned to ${rung}`);
  const would = applyFloors(p, d, activeFloors(p, ctx.floor_active, ctx.signals.sensitive_hits));
  return {
    ...d,
    engine: "none",
    engine_output: d,
    engine_fallback: null,
    engine_actual: "none (routing off)",
    engine_usage: null,
    engine_latency_ms: 0,
    guards: would.step ? [{ ...would.step, why: `NOT applied (routing off): ${would.step.why}` }] : [],
    floor_applied: null,
    switched: false,
    switch_kind: "none",
  };
}
