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

/** Compact summary (fewer tokens): only what the decision needs; thresholds live in SYSTEM_COMPACT. */
export function summarizeCompact(ctx: DecisionContext) {
  const p = ctx.policy;
  const s = ctx.signals;
  return {
    cur: ctx.current_rung,
    since_switch: ctx.calls_since_switch,
    sig: [s.failures_after_edit, s.max_same_file_edits, s.turns_without_progress, s.good_turns_in_row],
    up: stepUpRule(p, s),
    rungs: p.ladder
      .filter((r) => rungCompatible(p, r.rung, ctx.tool_call_models ?? []))
      .map((r) => {
        const e = ctx.estimates[r.rung];
        return [r.rung, ctx.cache[r.model]?.warm ? 1 : 0, e ? Number(e.usd_horizon.toPrecision(2)) : null];
      }),
    spent: Number(ctx.spent_list_usd.toPrecision(2)),
    ceil: p.cost_ceiling_usd_per_task,
  };
}

export function systemCompact(p: Policy): string {
  return [
    "Route a coding agent's next LLM call to one rung (ladder cheapest->strongest: " + p.ladder.map((r) => r.rung).join(",") + ").",
    `sig=[failed cmds after edit, max edits of one file, turns w/o progress, good turns]; step up 1 rung at >=${p.step_up.failed_after_edit.consecutive}/${p.step_up.same_file_edits.count}/${p.step_up.no_progress.turns}, down 1 after ${p.step_down.good_turns} good turns; else stay.`,
    "rungs=[name, cache warm, est USD next " + p.economics.payback_horizon_calls + " calls]; only listed rungs are allowed. Prefer cheap; avoid leaving a warm cache unless failing.",
    'Reply JSON only: {"rung":"..","confidence":0..1,"reason":"<10 words"}',
  ].join("\n");
}

const SYSTEM = [
  "You route the next LLM call of a coding agent to one rung of a model ladder (cheapest first).",
  "Prefer the cheapest rung that can do the work. Step up one rung when the agent is failing or stuck; step down after a run of good turns.",
  "Switching models loses the prompt cache; avoid switching when est_horizon_usd says staying is cheaper, unless the agent is failing.",
  'Answer with JSON only: {"rung": "<one rung name from the ladder>", "confidence": <0..1>, "reason": "<one short sentence>"}',
].join("\n");

export type EngineUsage = { model: string; status: number | null; prompt_tokens: number | null; completion_tokens: number | null; total_tokens: number | null; ms: number };

/** Whether the LLM is consulted for this call (policy engines.llm.consult). */
export function isDecisionPoint(ctx: DecisionContext): { yes: boolean; why: string } {
  const p = ctx.policy;
  const cfg = p.engines.llm;
  if (cfg.consult === "every_call") return { yes: true, why: "every call" };
  const s = ctx.signals;
  const m = cfg.near_margin;
  if (stepUpRule(p, s)) return { yes: true, why: "a step-up signal fires" };
  const startIdx = rungIndex(p, p.start_rung);
  const above = ctx.current_rung !== null && rungIndex(p, ctx.current_rung) > startIdx;
  if (above && s.good_turns_in_row >= p.step_down.good_turns) return { yes: true, why: "step-down threshold reached" };
  if (
    s.failures_after_edit >= p.step_up.failed_after_edit.consecutive - m ||
    s.max_same_file_edits >= p.step_up.same_file_edits.count - m ||
    s.turns_without_progress >= p.step_up.no_progress.turns - m ||
    (above && s.good_turns_in_row >= p.step_down.good_turns - m)
  )
    return { yes: true, why: `a signal is within ${m} of its threshold` };
  if (ctx.call_index % cfg.every_n_calls === 0) return { yes: true, why: `every ${cfg.every_n_calls} calls` };
  return { yes: false, why: "no signal near a threshold" };
}

export function makeLlmEngine(
  opts: { fetch?: FetchLike; env?: Record<string, string | undefined> } = {},
): Engine & { lastFallback: string | null; lastActual: string; lastUsage: EngineUsage[] } {
  const doFetch: FetchLike = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
  const env = opts.env ?? process.env;
  const engine = {
    name: "llm",
    lastFallback: null as string | null,
    lastActual: "",
    lastUsage: [] as EngineUsage[],
    async decide(ctx: DecisionContext): Promise<Decision> {
      engine.lastFallback = null;
      engine.lastUsage = [];
      const p: Policy = ctx.policy;
      const cfg = p.engines.llm;
      const fallback = async (why: string): Promise<Decision> => {
        engine.lastFallback = why;
        engine.lastActual = `rules (fallback: ${why})`;
        const d = await rulesEngine.decide(ctx);
        return { ...d, reason: `${d.reason} (LLM engine fell back: ${why})`, rule: d.rule };
      };
      // The first call has no state to judge; R-START applies for every engine.
      if (ctx.current_rung === null) {
        engine.lastActual = "rules (first call)";
        return rulesEngine.decide(ctx);
      }
      const dp = isDecisionPoint(ctx);
      if (!dp.yes) {
        engine.lastActual = "rules (not a decision point)";
        return rulesEngine.decide(ctx);
      }
      const key = env[cfg.api_key_env];
      if (!key) return fallback(`${cfg.api_key_env} not set`);
      const messages = [
        { role: "system", content: SYSTEM },
        { role: "user", content: JSON.stringify(summarize(ctx)) },
      ];
      // Try the primary model; on HTTP 429 try the fallback model (separate Groq quota) once; then the rules engine.
      const models = [cfg.model, ...(cfg.fallback_model ? [cfg.fallback_model] : [])];
      const t0 = Date.now();
      let answer: any = null;
      let usedModel = "";
      let lastWhy = "";
      for (const model of models) {
        const remaining = cfg.timeout_ms - (Date.now() - t0);
        if (remaining <= 0) {
          lastWhy = `timeout after ${cfg.timeout_ms} ms`;
          break;
        }
        // Explicit controller + timer (AbortSignal.timeout's timer is unref'd and does not keep Node alive).
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(new Error("timeout")), remaining);
        const t1 = Date.now();
        const u: EngineUsage = { model, status: null, prompt_tokens: null, completion_tokens: null, total_tokens: null, ms: 0 };
        engine.lastUsage.push(u);
        try {
          let res;
          try {
            res = await doFetch(cfg.endpoint, {
              method: "POST",
              headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
              body: JSON.stringify({ model, messages, response_format: { type: "json_object" }, temperature: 0, reasoning_effort: "low", max_completion_tokens: 512 }),
              signal: ac.signal,
            });
          } catch (e) {
            lastWhy = ac.signal.aborted ? `timeout after ${cfg.timeout_ms} ms` : `request failed: ${(e as Error).message}`;
            break;
          }
          u.status = res.status;
          if (res.status === 429) {
            lastWhy = `HTTP 429 (rate limited) on ${model}`;
            continue; // next model
          }
          if (!res.ok) {
            lastWhy = `HTTP ${res.status} on ${model}`;
            break;
          }
          try {
            const j = await res.json();
            u.prompt_tokens = j?.usage?.prompt_tokens ?? null;
            u.completion_tokens = j?.usage?.completion_tokens ?? null;
            u.total_tokens = j?.usage?.total_tokens ?? null;
            answer = JSON.parse(j?.choices?.[0]?.message?.content ?? "");
            usedModel = model;
          } catch {
            lastWhy = ac.signal.aborted ? `timeout after ${cfg.timeout_ms} ms` : "answer was not JSON";
          }
          break;
        } finally {
          clearTimeout(timer);
          u.ms = Date.now() - t1;
        }
      }
      if (!usedModel) return fallback(lastWhy || "no answer");
      const rung = typeof answer?.rung === "string" ? answer.rung : "";
      try {
        rungIndex(p, rung);
      } catch {
        return fallback(`unknown rung ${JSON.stringify(rung).slice(0, 40)}`);
      }
      engine.lastActual = `llm:${usedModel}`;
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
