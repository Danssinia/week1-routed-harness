// R-FLOOR: minimum tiers for sensitive paths. Applied AFTER the engine and the guards, in code, so no engine and no
// other rule can route below a floor.
import { rungIndex, type Policy } from "./policy.ts";
import type { Decision, GuardStep } from "./types.ts";
import { decisionFor } from "./engines/rules.ts";

/** Floors in force: sticky ones already triggered plus any hit in the current conversation. */
export function activeFloors(policy: Policy, sticky: string[], hits: string[]): string[] {
  const names = new Set<string>(sticky);
  for (const h of hits) names.add(h);
  return policy.floors.filter((f) => names.has(f.name)).map((f) => f.name);
}

export function applyFloors(policy: Policy, d: Decision, floors: string[]): { decision: Decision; applied: string | null; step: GuardStep | null } {
  let minIdx = -1;
  let which: string | null = null;
  for (const f of policy.floors) {
    if (!floors.includes(f.name)) continue;
    const idx = rungIndex(policy, policy.tiers[f.min_tier]);
    if (idx > minIdx) {
      minIdx = idx;
      which = f.name;
    }
  }
  if (which === null || rungIndex(policy, d.rung) >= minIdx) return { decision: d, applied: null, step: null };
  const to = policy.ladder[minIdx].rung;
  const f = policy.floors.find((x) => x.name === which)!;
  const why = `floor '${which}' (${f.paths.join(", ")}) requires tier ${f.min_tier}`;
  return {
    decision: decisionFor(policy, to, "R-FLOOR", `${d.reason}; ${why}`, d.confidence),
    applied: which,
    step: { rule: "R-FLOOR", from: d.rung, to, why },
  };
}
