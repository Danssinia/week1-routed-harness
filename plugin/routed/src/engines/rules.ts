// Engine 1: the rules engine. No LLM. Implements the policy's step rules; hard limits (no-switch, ceiling,
// floors) are applied afterwards by guards.ts / floors.ts for every engine alike.
import { rungAt, rungIndex, modelOfRung, type Policy } from "../policy.ts";
import { stepUpRule } from "../signals.ts";
import type { Decision, DecisionContext, Engine } from "../types.ts";

export function decisionFor(policy: Policy, rung: string, rule: string, reason: string, confidence = 1): Decision {
  const r = rungAt(policy, rungIndex(policy, rung));
  return { rung: r.rung, model: modelOfRung(policy, r.rung).ref, effort: r.effort, confidence, reason, rule };
}

export const rulesEngine: Engine = {
  name: "rules",
  decide(ctx: DecisionContext): Decision {
    const p = ctx.policy;
    // R-START: the first call of a task starts on the start rung.
    if (ctx.current_rung === null) return decisionFor(p, p.start_rung, "R-START", `task starts on rung ${p.start_rung}`);

    const cur = rungIndex(p, ctx.current_rung);
    const top = p.ladder.length - 1;
    const s = ctx.signals;

    // R-UP-FAIL / R-UP-EDITS / R-UP-STALL: step up one rung.
    const up = stepUpRule(p, s);
    if (up) {
      const why =
        up === "R-UP-FAIL"
          ? `${s.failures_after_edit} failed commands in a row after an edit`
          : up === "R-UP-EDITS"
            ? `${s.max_same_file} edited ${s.max_same_file_edits} times`
            : `${s.turns_without_progress} turns without progress`;
      if (cur < top) return decisionFor(p, rungAt(p, cur + 1).rung, up, `step up: ${why}`);
      return decisionFor(p, ctx.current_rung, up, `${why}, but already on the top rung`);
    }

    // R-LAT: the last N calls on this model were all slower than the target: step down one rung.
    const n = p.latency.slow_calls_in_a_row;
    const recent = ctx.recent_latency_s.slice(-n);
    if (cur > 0 && recent.length >= n && recent.every((x) => x > p.latency.target_s))
      return decisionFor(p, rungAt(p, cur - 1).rung, "R-LAT", `step down: last ${n} calls each took over ${p.latency.target_s} s`);

    // R-DOWN: K good turns above the start rung: step down one rung (the warm-cache guard decides if it pays).
    const startIdx = rungIndex(p, p.start_rung);
    if (cur > startIdx && s.good_turns_in_row >= p.step_down.good_turns)
      return decisionFor(p, rungAt(p, cur - 1).rung, "R-DOWN", `step down: ${s.good_turns_in_row} good turns in a row`);

    // R-COLD: the current model's cache is cold (idle past its TTL, or a compaction), so leaving it now costs no extra
    // cache miss: take an eligible step-down after fewer good turns. Sub-task starts: see delegate_subtask (index.ts).
    const curCache = ctx.cache[p.ladder[cur].model];
    const coldKind = curCache && !curCache.warm ? curCache.cold_kind : undefined;
    if (cur > startIdx && (coldKind === "idle" || coldKind === "compaction") && s.good_turns_in_row >= p.step_down.cold_good_turns)
      return decisionFor(p, rungAt(p, cur - 1).rung, "R-COLD", `step down while the cache is cold (${curCache.why}): ${s.good_turns_in_row} good turns in a row`);

    // R-HOLD: nothing fired.
    return decisionFor(p, ctx.current_rung, "R-HOLD", "no rule fired; stay");
  },
};
