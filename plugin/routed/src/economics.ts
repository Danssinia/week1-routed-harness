// Stage 3: switch economics. Cache state per model, stay/switch estimates before a call, and the estimate error
// after it. All money here is LIST price (USD); what we actually pay on the free tiers is tracked separately.
//
// R-ECON. The formulas follow the brief:
//   stay   = cached prefix at the cached-read price + new tokens at the input price (+ expected output)
//   switch = whole prefix uncached on the new model + new tokens (+ expected output); if the new model served this
//            conversation within its TTL, its own earlier prefix counts as cached (measured on 2026-12-10)
// "Pays" compares the next call plus (H-1) warm calls after it (policy.economics.payback_horizon_calls = H).
import { rungIndex, type Policy, type Price } from "./policy.ts";
import type { CacheInfo, Estimate, Msg } from "./types.ts";

const M = 1_000_000;

/** Token estimate for messages Pi has not sent yet: chars / 4, the same heuristic as Pi's own estimateTokens()
 *  (pi-coding-agent dist/core/compaction/compaction.js). */
export function estimateTokensOf(messages: readonly Msg[]): number {
  let chars = 0;
  for (const m of messages) {
    if (typeof m.content === "string") chars += m.content.length;
    else if (Array.isArray(m.content))
      for (const b of m.content as any[]) {
        if (b?.type === "text") chars += String(b.text ?? "").length;
        else if (b?.type === "thinking") chars += String(b.thinking ?? "").length;
        else if (b?.type === "toolCall") chars += String(b.name ?? "").length + JSON.stringify(b.arguments ?? {}).length;
        else if (b?.type === "image") chars += 4800; // Pi's estimate for an image block (1200 tokens)
      }
    const sections = (m as any).sections;
    if (sections && typeof sections === "object") for (const v of Object.values(sections)) if (typeof v === "string") chars += v.length;
    const toolsAdded = (m as any).toolsAdded;
    if (toolsAdded) chars += JSON.stringify(toolsAdded).length;
  }
  return Math.ceil(chars / 4);
}

export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };
export const promptTokens = (u: Usage) => (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);

/** Split of the next request: what the providers have already seen (prefix) and what is new. */
export type RequestSplit = {
  prefix_tokens: number; // as seen by the model that served the last response (last_model)
  new_tokens: number;
  basis: string;
  last_model?: string | null; // provider/model of the last response
  thinking_tokens_by_model?: Record<string, number>; // chars/4 of each model's own thinking blocks in the history
};

/** Thinking tokens per model (provider/model): Pi sends a model its OWN thinking back and drops other models'. */
export function thinkingTokensByModel(messages: readonly Msg[]): Record<string, number> {
  const chars: Record<string, number> = {};
  for (const m of messages) {
    if (m.role !== "assistant" || !Array.isArray(m.content) || !m.provider || !m.model) continue;
    const k = `${m.provider}/${m.model}`;
    for (const b of m.content as any[]) if (b?.type === "thinking") chars[k] = (chars[k] ?? 0) + String(b.thinking ?? "").length;
  }
  return Object.fromEntries(Object.entries(chars).map(([k, c]) => [k, Math.ceil(c / 4)]));
}

/** The prefix a given model will see: the last model's view minus its thinking, plus the target's own thinking.
 *  Measured: tuning run Best-20261210-114717 call 32, B's view 29,512 - 4,614 thinking = 24,898 vs 24,911 reported. */
export function prefixFor(req: RequestSplit, targetRef: string): number {
  if (!req.last_model || targetRef === req.last_model || !req.thinking_tokens_by_model) return req.prefix_tokens;
  const t = req.thinking_tokens_by_model;
  return Math.max(0, req.prefix_tokens - (t[req.last_model] ?? 0) + (t[targetRef] ?? 0));
}

export function splitRequest(messages: readonly Msg[]): RequestSplit {
  let last = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === "assistant" && m.usage && m.stopReason !== "error" && m.stopReason !== "aborted") {
      last = i;
      break;
    }
  }
  if (last < 0) return { prefix_tokens: 0, new_tokens: estimateTokensOf(messages), basis: "no earlier response: whole request is new (chars/4)" };
  const u = messages[last].usage as Usage;
  const lm = messages[last];
  return {
    prefix_tokens: promptTokens(u) + (u.output ?? 0),
    new_tokens: estimateTokensOf(messages.slice(last + 1)),
    basis: "prefix = last response's reported prompt + output tokens (adjusted per target for dropped thinking); new = chars/4 of later messages",
    last_model: lm.provider && lm.model ? `${lm.provider}/${lm.model}` : null,
    thinking_tokens_by_model: thinkingTokensByModel(messages.slice(0, last + 1)),
  };
}

/** Mean reported output tokens so far in this task, or 0 with no history. */
export function expectedOutputTokens(messages: readonly Msg[]): number {
  const outs = messages.filter((m) => m.role === "assistant" && m.usage && m.stopReason !== "error").map((m) => m.usage!.output ?? 0);
  return outs.length ? Math.round(outs.reduce((a, b) => a + b, 0) / outs.length) : 0;
}

/** Providers cache whole blocks: round the cacheable prefix down to the model's block size (R-ECON). */
export function blockFloor(tokens: number, block: number | null): number {
  return block ? Math.floor(tokens / block) * block : tokens;
}

/** USD for one call. `cacheWriteIn`: input tokens written into the prompt cache, at the explicit cache-write price. */
export function cost(price: Price, uncachedIn: number, cachedIn: number, out: number, cacheWriteIn = 0): number {
  return (uncachedIn * price.input + cachedIn * price.cached_input + cacheWriteIn * price.cache_write + out * price.output) / M;
}

// ---- Cache state per model -----------------------------------------------------------------------------------

type CacheEntry = { last_end_ms: number; last_prompt_tokens: number; last_output_tokens: number; compaction_epoch: number };

/** Tracks warm/cold per model. Cold: never used, idle beyond the model's TTL, after compaction (R-COMPACT), or the
 *  model we just switched to (it has not seen the recent turns). */
export class CacheTracker {
  entries: Record<string, CacheEntry> = {};
  epoch = 0;
  compactions = 0;
  current: string | null = null;
  policy: Policy;
  constructor(policy: Policy) {
    this.policy = policy;
  }

  /** A completed call on `modelKey`. */
  recordCall(modelKey: string, u: Usage, endMs: number) {
    this.entries[modelKey] = { last_end_ms: endMs, last_prompt_tokens: promptTokens(u), last_output_tokens: u.output ?? 0, compaction_epoch: this.epoch };
    this.current = modelKey;
  }
  /** R-COMPACT: compaction rewrites the conversation, so every model's cache is cold. */
  markCompaction() {
    this.epoch++;
    this.compactions++;
  }
  info(modelKey: string, nowMs: number): CacheInfo {
    const e = this.entries[modelKey];
    const ttl = this.policy.models[modelKey].cache_ttl_s;
    if (!e) return { model_key: modelKey, warm: false, why: "never used in this task", cached_prefix_tokens: 0, cold_kind: "never" };
    if (e.compaction_epoch !== this.epoch) return { model_key: modelKey, warm: false, why: "compaction since its last call", cached_prefix_tokens: 0, cold_kind: "compaction" };
    const idle = (nowMs - e.last_end_ms) / 1000;
    if (idle > ttl) return { model_key: modelKey, warm: false, why: `idle ${idle.toFixed(0)} s > cache TTL ${ttl} s`, cached_prefix_tokens: 0, cold_kind: "idle" };
    if (this.current !== modelKey)
      // Cold for staying (another model served the latest turns), but the provider still holds this model's own
      // earlier prefix until the TTL: observed in tuning run Best-20261210-114717, returns to B and A read
      // 23,232 and 21,920 cached tokens on the first call back.
      return {
        model_key: modelKey,
        warm: false,
        why: `another model served the latest turns; its own prefix from ${idle.toFixed(0)} s ago may still be cached`,
        cached_prefix_tokens: 0,
        reusable_prefix_tokens: e.last_prompt_tokens + e.last_output_tokens,
        cold_kind: "other_model",
      };
    // The provider caches the last request's prompt AND its response (measured: tuning traces, 162/166 exact with blocks).
    return { model_key: modelKey, warm: true, why: `served the last call ${idle.toFixed(0)} s ago`, cached_prefix_tokens: e.last_prompt_tokens + e.last_output_tokens };
  }
  all(nowMs: number): Record<string, CacheInfo> {
    const out: Record<string, CacheInfo> = {};
    for (const k of Object.keys(this.policy.models)) out[k] = this.info(k, nowMs);
    return out;
  }
}

// ---- Estimates -----------------------------------------------------------------------------------------------

/** Cost of (H-1) further calls on a model with a warm cache, the prompt growing by new+output each call. */
function warmTail(price: Price, startPrompt: number, newTok: number, out: number, calls: number, block: number | null = null): number {
  let total = 0;
  let prompt = startPrompt;
  for (let k = 0; k < calls; k++) {
    const cached = blockFloor(prompt, block); // everything sent before is cached, in whole blocks
    total += cost(price, prompt - cached + newTok + out, cached, out);
    prompt += newTok + out;
  }
  return total;
}

/** Estimates for every rung, for the next call. `current` is the rung now in use (null before the first call). */
export function estimateAll(
  policy: Policy,
  current: string | null,
  cache: Record<string, CacheInfo>,
  req: RequestSplit | { prefix_tokens: number; new_tokens: number },
  expectedOut: number,
): Record<string, Estimate> {
  const H = policy.economics.payback_horizon_calls;
  const curModel = current ? policy.ladder[rungIndex(policy, current)].model : null;
  const out: Record<string, Estimate> = {};
  for (const r of policy.ladder) {
    const m = policy.models[r.model];
    const isStay = curModel !== null && r.model === curModel; // same model: stay (an effort change keeps the cache)
    // stay: the cached prefix; switch: the whole prefix uncached, EXCEPT the part the new model itself saw within its
    // TTL (reusable_prefix_tokens), measured on returns to an earlier model.
    const prefix = prefixFor(req as RequestSplit, m.ref);
    const candidate = isStay
      ? Math.min(cache[r.model]?.cached_prefix_tokens ?? 0, prefix)
      : Math.min(cache[r.model]?.reusable_prefix_tokens ?? 0, prefix);
    const cached = blockFloor(candidate, m.cache_block_tokens);
    // The part of the prefix this model has not cached is written into its cache on this call, at the explicit
    // cache-write price (on a switch that is the whole prefix); the new tokens are ordinary input.
    const written = prefix - cached;
    const now = cost(m.list_price, req.new_tokens, cached, expectedOut, written);
    const prompt = prefix + req.new_tokens;
    const tail = warmTail(m.list_price, prompt + expectedOut, req.new_tokens, expectedOut, H - 1, m.cache_block_tokens);
    out[r.rung] = {
      rung: r.rung,
      model_key: r.model,
      prefix_tokens: prefix,
      new_tokens: req.new_tokens,
      cached_tokens: cached,
      cache_write_tokens: written,
      expected_output_tokens: expectedOut,
      usd_now: now,
      usd_horizon: now + tail,
      is_stay: isStay,
    };
  }
  return out;
}

/** After the call: what the provider reported, priced at list, and the error against the estimate. */
export function actualVsEstimate(policy: Policy, modelKey: string, u: Usage, est: Estimate | undefined) {
  const price = policy.models[modelKey].list_price;
  const paid = policy.models[modelKey].paid_price;
  // Reported cache writes are priced at the explicit cache-write price (0 tokens on every final-run call).
  const actualUsd = cost(price, u.input ?? 0, u.cacheRead ?? 0, u.output ?? 0, u.cacheWrite ?? 0);
  const paidUsd = cost(paid, u.input ?? 0, u.cacheRead ?? 0, u.output ?? 0, u.cacheWrite ?? 0);
  const r: Record<string, number | null> = {
    actual_list_usd: actualUsd,
    actual_paid_usd: paidUsd,
    est_list_usd: est ? est.usd_now : null,
    error_usd: est ? est.usd_now - actualUsd : null,
    error_pct: est && actualUsd > 0 ? (100 * (est.usd_now - actualUsd)) / actualUsd : null,
    est_prompt_tokens: est ? est.prefix_tokens + est.new_tokens : null,
    actual_prompt_tokens: promptTokens(u),
    est_cached_tokens: est ? est.cached_tokens : null,
    actual_cached_tokens: u.cacheRead ?? 0,
  };
  return r;
}
