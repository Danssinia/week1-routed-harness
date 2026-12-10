// Engine 2: an LLM engine (Groq, openai/gpt-oss-20b by default). It sees a short structured summary of the
// task state, never the conversation itself, and answers with a rung. R-ENGINE-FALLBACK: on timeout, HTTP error,
// or an unusable answer, the rules engine decides instead. Guards and floors run afterwards as for any engine.
import { rungIndex, type Policy } from "../policy.ts";
import { stepUpRule } from "../signals.ts";
import { rungCompatible } from "../guards.ts";
import type { Decision, DecisionContext, Engine } from "../types.ts";
import { decisionFor, rulesEngine } from "./rules.ts";

export type FetchLike = (url: string, init: any) => Promise<{ ok: boolean; status: number; json(): Promise<any>; text(): Promise<string> }>;

/** The structured summary the LLM sees. Exported so tests and traces can show exactly what was sent. */
export function summarize(ctx: DecisionContext) {
  const p = ctx.policy;
  return {
    call_index: ctx.call_index,
    current_rung: ctx.current_rung,
    calls_since_switch: ctx.calls_since_switch,
    ladder: p.ladder.map((r) => {
      const m = p.models[r.model];
      const e = ctx.estimates[r.rung];
      return {
        rung: r.rung,
        model: m.ref,
        role: m.role,
        effort: r.effort,
        effort_applies: m.effort_applies,
        list_price_per_mtok: m.list_price,
        available: rungCompatible(p, r.rung, ctx.tool_call_models ?? []), // false: R-COMPAT will refuse it
        cache_warm: ctx.cache[r.model]?.warm ?? false,
        est_next_call_usd: e ? round(e.usd_now) : null,
        est_horizon_usd: e ? round(e.usd_horizon) : null,
      };
    }),
    signals: {
      failed_commands_after_edit: ctx.signals.failures_after_edit,
      same_file_edits: ctx.signals.max_same_file_edits,
      turns_without_progress: ctx.signals.turns_without_progress,
      good_turns_in_row: ctx.signals.good_turns_in_row,
      step_up_rule_firing: stepUpRule(p, ctx.signals),
    },
    thresholds: {
      step_up_failed_after_edit: p.step_up.failed_after_edit.consecutive,
      step_up_same_file_edits: p.step_up.same_file_edits.count,
      step_up_no_progress_turns: p.step_up.no_progress.turns,
      step_down_good_turns: p.step_down.good_turns,
    },
    spent_list_usd: round(ctx.spent_list_usd),
    cost_ceiling_usd: p.cost_ceiling_usd_per_task,
    recent_latency_s: ctx.recent_latency_s.slice(-3),
    latency_target_s: p.latency.target_s,
  };
}
const round = (x: number) => Math.round(x * 1e6) / 1e6;

const SYSTEM = [
  "You route the next LLM call of a coding agent to one rung of a model ladder (cheapest first).",
  "Prefer the cheapest rung that can do the work. Step up one rung when the agent is failing or stuck; step down after a run of good turns.",
  "Switching models loses the prompt cache; avoid switching when est_horizon_usd says staying is cheaper, unless the agent is failing.",
  'Answer with JSON only: {"rung": "<one rung name from the ladder>", "confidence": <0..1>, "reason": "<one short sentence>"}',
].join("\n");

export function makeLlmEngine(opts: { fetch?: FetchLike; env?: Record<string, string | undefined> } = {}): Engine & { lastFallback: string | null } {
  const doFetch: FetchLike = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
  const env = opts.env ?? process.env;
  const engine = {
    name: "llm",
    lastFallback: null as string | null,
    async decide(ctx: DecisionContext): Promise<Decision> {
      engine.lastFallback = null;
      const p: Policy = ctx.policy;
      const cfg = p.engines.llm;
      const fallback = async (why: string): Promise<Decision> => {
        engine.lastFallback = why;
        const d = await rulesEngine.decide(ctx);
        return { ...d, reason: `${d.reason} (LLM engine fell back: ${why})`, rule: d.rule };
      };
      // The first call has no state to judge; R-START applies for every engine.
      if (ctx.current_rung === null) return rulesEngine.decide(ctx);
      const key = env[cfg.api_key_env];
      if (!key) return fallback(`${cfg.api_key_env} not set`);
      const body = {
        model: cfg.model,
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: JSON.stringify(summarize(ctx)) },
        ],
        response_format: { type: "json_object" },
        temperature: 0,
        reasoning_effort: "low",
        max_completion_tokens: 512,
      };
      // Explicit controller + timer (AbortSignal.timeout's timer is unref'd and does not keep Node alive).
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(new Error("timeout")), cfg.timeout_ms);
      let answer: any;
      try {
        let res;
        try {
          res = await doFetch(cfg.endpoint, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
            body: JSON.stringify(body),
            signal: ac.signal,
          });
        } catch (e) {
          return fallback(ac.signal.aborted ? `timeout after ${cfg.timeout_ms} ms` : `request failed: ${(e as Error).message}`);
        }
        if (!res.ok) return fallback(`HTTP ${res.status}${res.status === 429 ? " (rate limited)" : ""}`);
        try {
          const j = await res.json();
          answer = JSON.parse(j?.choices?.[0]?.message?.content ?? "");
        } catch {
          return fallback(ac.signal.aborted ? `timeout after ${cfg.timeout_ms} ms` : "answer was not JSON");
        }
      } finally {
        clearTimeout(timer);
      }
      const rung = typeof answer?.rung === "string" ? answer.rung : "";
      try {
        rungIndex(p, rung);
      } catch {
        return fallback(`unknown rung ${JSON.stringify(rung).slice(0, 40)}`);
      }
      const conf = Number(answer.confidence);
      const confidence = Number.isFinite(conf) ? Math.max(0, Math.min(1, conf)) : 0;
      const reason = typeof answer.reason === "string" ? answer.reason.slice(0, 300) : "";
      const up = stepUpRule(p, ctx.signals);
      const cur = rungIndex(p, ctx.current_rung);
      const tgt = rungIndex(p, rung);
      // Tag the answer with the rule it corresponds to, so guards treat a signalled step-up as a step-up.
      const rule = tgt > cur && up ? up : tgt === cur ? "R-HOLD" : tgt < cur ? "R-DOWN" : "R-LLM";
      return decisionFor(p, rung, rule, `LLM: ${reason}`, confidence);
    },
  };
  return engine;
}
