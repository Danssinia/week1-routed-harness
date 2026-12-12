// Shared types for the routing plugin. Kept free of Pi imports so engines, guards and economics can be unit-tested
// with plain Node (`node --test`) inside the container.
import type { Policy } from "./policy.ts";

/** The subset of pi-ai's Message shape the router reads. */
export type Msg = {
  role: string; // "system" | "user" | "assistant" | "toolResult" | ...
  content?: unknown;
  toolName?: string;
  toolCallId?: string;
  isError?: boolean;
  provider?: string;
  model?: string;
  stopReason?: string;
  errorMessage?: string;
  usage?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; reasoning?: number };
  timestamp?: number;
  durationMs?: number;
};

export type RouteReason = "user" | "continuation" | "retry" | "direct";

/** Run signals, counted from the last rung change (the "window"). */
export type Signals = {
  window_start_msg: number; // index into messages where the window starts
  turns_in_window: number;
  failures_after_edit: number; // trailing streak of failed commands after the last edit (R-UP-FAIL)
  max_same_file_edits: number; // R-UP-EDITS
  max_same_file: string | null;
  turns_without_progress: number; // R-UP-STALL
  good_turns_in_row: number; // R-DOWN
  sensitive_hits: string[]; // floor names whose paths appear anywhere in the conversation (R-FLOOR)
};

export type CacheInfo = {
  model_key: string;
  warm: boolean;
  why: string; // e.g. "served last call 12 s ago", "idle 400 s > ttl 300 s", "compaction", "never used"
  cached_prefix_tokens: number; // tokens this model is expected to have cached for the current conversation
  reusable_prefix_tokens?: number; // a model switched away from within its TTL: its own earlier prefix (prompt + output of its last call)
  cold_kind?: "never" | "idle" | "compaction" | "other_model"; // why it is cold (R-COLD acts on idle and compaction)
};

/** Cost estimate for routing the NEXT call to a rung (Stage 3). USD at list price. */
export type Estimate = {
  rung: string;
  model_key: string;
  prefix_tokens: number;
  new_tokens: number;
  cached_tokens: number; // expected cached part on that model
  cache_write_tokens?: number; // uncached part of the prefix, written into that model's cache (priced at cache_write)
  expected_output_tokens: number;
  usd_now: number; // the next call
  usd_horizon: number; // next call + (H-1) warm calls
  is_stay: boolean;
};

export type DecisionContext = {
  policy: Policy;
  reason: RouteReason;
  call_index: number; // 1-based index of this LLM call in the task
  current_rung: string | null; // null before the first call
  calls_since_switch: number;
  signals: Signals;
  cache: Record<string, CacheInfo>; // by model key
  estimates: Record<string, Estimate>; // by rung
  spent_list_usd: number;
  recent_latency_s: number[]; // completed calls on the current model, newest last
  tools_in_flight: number;
  failed?: { status?: number; error?: string; model_id?: string };
  floor_active: string[]; // sticky floors already triggered
  tool_call_models?: string[]; // refs (provider/id) of every model that made a tool call in the history (R-COMPAT)
};

/** What an engine (or the final router) returns. */
export type Decision = {
  rung: string;
  model: string; // provider/model id
  effort: string;
  confidence: number; // 0..1; the rules engine is deterministic and reports 1
  reason: string; // plain words
  rule: string; // policy rule id that fired (R-...)
};

export interface Engine {
  name: string;
  decide(ctx: DecisionContext): Promise<Decision> | Decision;
}

/** What the guard + floor stage did to an engine's answer. */
export type GuardStep = { rule: string; from: string; to: string; why: string };
export type FinalDecision = Decision & {
  engine: string;
  engine_output: Decision;
  engine_fallback: string | null; // why the LLM engine fell back, if it did
  engine_actual: string; // who actually decided: "rules", "llm:<model>", "rules (not a decision point)", "rules (fallback: ...)", "none (...)"
  engine_usage: { model: string; status: number | null; prompt_tokens: number | null; completion_tokens: number | null; total_tokens: number | null; ms: number }[] | null;
  engine_latency_ms: number;
  guards: GuardStep[];
  floor_applied: string | null;
  switched: boolean;
  switch_kind: "none" | "up" | "down" | "lateral";
};
