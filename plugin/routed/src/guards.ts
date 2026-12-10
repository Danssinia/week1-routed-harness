// Hard rules applied to EVERY engine's answer, in this order: allow-list, compatibility, cost ceiling, then the no-switch rules
// (retry, tool run, gap, warm cache).
// Floors come last (floors.ts) so nothing, not even these guards, can end below a floor.
import { rungIndex, rungAt, type Policy } from "./policy.ts";
import type { Decision, DecisionContext, GuardStep } from "./types.ts";
import { decisionFor } from "./engines/rules.ts";

const STEP_UP_RULES = new Set(["R-UP-FAIL", "R-UP-EDITS", "R-UP-STALL"]);

/** Why a move is being made, in the vocabulary of no_switch.exempt_from_warm_cache. */
function moveKind(rule: string): string {
  if (STEP_UP_RULES.has(rule)) return "step_up";
  if (rule === "R-LAT") return "latency";
  if (rule === "R-CEIL") return "cost_ceiling";
  if (rule === "R-FLOOR") return "floor";
  return "other";
}

/** R-COMPAT: can this rung's model accept the conversation's tool-call history? */
export function rungCompatible(policy: Policy, rung: string, toolCallModels: string[]): boolean {
  const m = policy.models[policy.ladder[rungIndex(policy, rung)].model];
  return !m.rejects_foreign_tool_history || toolCallModels.every((r) => r === m.ref);
}

export function sameModel(policy: Policy, a: string, b: string): boolean {
  return policy.ladder[rungIndex(policy, a)].model === policy.ladder[rungIndex(policy, b)].model;
}

/** Does switching to `target` pay over the horizon (R-ECON)? Missing estimates count as "does not pay". */
export function switchPays(ctx: DecisionContext, target: string): boolean {
  if (!ctx.current_rung) return true;
  const stay = ctx.estimates[ctx.current_rung];
  const sw = ctx.estimates[target];
  if (!stay || !sw) return false;
  return sw.usd_horizon < stay.usd_horizon;
}

export function applyGuards(ctx: DecisionContext, proposed: Decision): { decision: Decision; steps: GuardStep[] } {
  const p = ctx.policy;
  const steps: GuardStep[] = [];
  let d = proposed;
  const cur = ctx.current_rung;
  const move = (to: string, rule: string, why: string) => {
    steps.push({ rule, from: d.rung, to, why });
    d = decisionFor(p, to, rule, `${d.reason}; ${why}`, d.confidence);
  };

  // R-ALLOW: only ladder models. Engines already return ladder rungs; this catches anything else.
  let allowed = true;
  try {
    rungIndex(p, d.rung);
    allowed = Object.values(p.models).some((m) => m.ref === d.model);
  } catch {
    allowed = false;
  }
  if (!allowed) move(cur ?? p.start_rung, "R-ALLOW", `engine proposed ${d.model} (${d.rung}), which is not an allowed model`);

  // R-COMPAT: skip rungs whose model rejects tool-call history from other models; move on in the same direction.
  const compatible = (rung: string) => rungCompatible(p, rung, ctx.tool_call_models ?? []);
  if (!compatible(d.rung)) {
    const from = rungIndex(p, d.rung);
    const curIdx = cur !== null ? rungIndex(p, cur) : from;
    const dir = from >= curIdx ? 1 : -1;
    let to: string | null = null;
    for (let i = from + dir; i >= 0 && i < p.ladder.length; i += dir) if (compatible(p.ladder[i].rung)) { to = p.ladder[i].rung; break; }
    if (to === null && cur !== null && compatible(cur)) to = cur;
    if (to === null) to = p.ladder.find((r) => compatible(r.rung))?.rung ?? d.rung;
    const keep = d.rule; // a step-up stays a step-up (for R-NS-WARM exemptions)
    move(to, "R-COMPAT", `${p.ladder[from].model} rejects tool-call history from other models (${(ctx.tool_call_models ?? []).join(", ")})`);
    if (STEP_UP_RULES.has(keep)) d = { ...d, rule: keep };
  }

  // R-CEIL: list-price spend reached the ceiling: cheapest rung (floors may still raise it). Checked before the
  // no-switch rules, so a retry or a running tool holds the model for that one call.
  const bottom = rungAt(p, 0).rung;
  if (ctx.spent_list_usd >= p.cost_ceiling_usd_per_task && rungIndex(p, d.rung) > 0)
    move(bottom, "R-CEIL", `list-price spend $${ctx.spent_list_usd.toFixed(4)} reached the $${p.cost_ceiling_usd_per_task} ceiling`);

  if (cur !== null) {
    // R-NS-RETRY: a retry stays on the model that failed; the failure (429, 503, ...) is logged, not blamed.
    if (p.no_switch.on_retry && ctx.reason === "retry" && d.rung !== cur)
      move(cur, "R-NS-RETRY", `retry of a failed request stays on ${cur}${ctx.failed?.status ? ` (HTTP ${ctx.failed.status})` : ""}`);

    // R-NS-TOOL: never switch while a tool is still executing.
    if (p.no_switch.during_tool_run && ctx.tools_in_flight > 0 && d.rung !== cur)
      move(cur, "R-NS-TOOL", `${ctx.tools_in_flight} tool(s) still running`);
  }

  if (cur !== null && d.rung !== cur) {
    // R-NS-GAP: at least N calls between switches.
    if (ctx.calls_since_switch < p.no_switch.min_calls_between_switches)
      move(cur, "R-NS-GAP", `only ${ctx.calls_since_switch} call(s) since the last switch (minimum ${p.no_switch.min_calls_between_switches})`);
  }

  if (cur !== null && d.rung !== cur) {
    // R-NS-WARM: do not leave a warm cache unless the switch pays. Changing only the effort on the same model is
    // not leaving the cache (observed: at most one miss, interim/OBSERVATIONS.md (d)).
    const curModel = p.ladder[rungIndex(p, cur)].model;
    const warm = ctx.cache[curModel]?.warm ?? false;
    const kind = moveKind(d.rule);
    const exempt = p.no_switch.exempt_from_warm_cache.includes(kind);
    if (p.no_switch.warm_cache_unless_pays && warm && !exempt && !sameModel(p, cur, d.rung) && !switchPays(ctx, d.rung)) {
      const s = ctx.estimates[cur];
      const t = ctx.estimates[d.rung];
      const nums = s && t ? ` (stay $${s.usd_horizon.toFixed(5)} vs switch $${t.usd_horizon.toFixed(5)} over ${p.economics.payback_horizon_calls} calls)` : " (no estimate)";
      move(cur, "R-NS-WARM", `cache on ${curModel} is warm and switching does not pay${nums}`);
    }
  }
  return { decision: d, steps };
}
