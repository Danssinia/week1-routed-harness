import { loadPolicy, type Policy } from "../src/policy.ts";
import { computeSignals } from "../src/signals.ts";
import type { CacheInfo, DecisionContext, Msg, Signals } from "../src/types.ts";

export const policy: Policy = loadPolicy();

export const tc = (id: string, name: string, args: Record<string, unknown>) => ({ type: "toolCall", id, name, arguments: args });
export const user = (text: string): Msg => ({ role: "user", content: text });
export const call = (id: string, name: string, args: Record<string, unknown>): Msg => ({ role: "assistant", content: [tc(id, name, args)] });
export const result = (id: string, name: string, ok: boolean): Msg => ({ role: "toolResult", toolCallId: id, toolName: name, isError: !ok });
/** One turn: an assistant tool call plus its result. */
export const turn = (id: string, name: string, args: Record<string, unknown>, ok = true): Msg[] => [call(id, name, args), result(id, name, ok)];

export const quietSignals = (): Signals => ({
  window_start_msg: 0,
  turns_in_window: 0,
  failures_after_edit: 0,
  max_same_file_edits: 0,
  max_same_file: null,
  turns_without_progress: 0,
  good_turns_in_row: 0,
  sensitive_hits: [],
});

export const cache = (warm: Record<string, boolean>): Record<string, CacheInfo> =>
  Object.fromEntries(Object.keys(policy.models).map((k) => [k, { model_key: k, warm: !!warm[k], why: warm[k] ? "warm (test)" : "cold (test)", cached_prefix_tokens: warm[k] ? 5000 : 0 }]));

export function ctx(over: Partial<DecisionContext> = {}): DecisionContext {
  return {
    policy,
    reason: "continuation",
    call_index: 5,
    current_rung: "B",
    calls_since_switch: 10,
    signals: quietSignals(),
    cache: cache({}),
    estimates: {},
    spent_list_usd: 0,
    recent_latency_s: [],
    tools_in_flight: 0,
    floor_active: [],
    ...over,
  };
}

export function signalsOf(messages: Msg[], windowStart = 0): Signals {
  return computeSignals(policy, messages, windowStart);
}
