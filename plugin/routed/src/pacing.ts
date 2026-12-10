// R-PACE: free-tier pacing, applied before every request in every configuration (routed or pinned), so all configs see the
// same limits: a minimum gap between request starts per model (min_interval_s) and, where the provider publishes one,
// an input-tokens-per-minute budget (tpm_limit; Gemini counts cached tokens 1:1, so we count the whole prompt).
import type { Policy } from "./policy.ts";

export class Pacer {
  policy: Policy;
  lastStart: Record<string, number> = {};
  window: Record<string, { t: number; tokens: number }[]> = {};
  now: () => number;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  constructor(policy: Policy, now = () => Date.now(), sleep = defaultSleep) {
    this.policy = policy;
    this.now = now;
    this.sleep = sleep;
  }
  /** How long to wait before sending `promptTokens` to `modelKey`. */
  waitFor(modelKey: string, promptTokens: number): { ms: number; why: string } {
    const m = this.policy.models[modelKey];
    const t = this.now();
    let ms = 0;
    let why = "";
    const last = this.lastStart[modelKey];
    if (last !== undefined) {
      const gap = last + m.min_interval_s * 1000 - t;
      if (gap > ms) {
        ms = gap;
        why = `min interval ${m.min_interval_s} s`;
      }
    }
    if (m.tpm_limit) {
      const w = (this.window[modelKey] ?? []).filter((x) => x.t > t - 60_000);
      let used = w.reduce((a, x) => a + x.tokens, 0);
      // Wait until enough of the window has expired for this request to fit (a request larger than the whole
      // budget is sent once the window is empty).
      let i = 0;
      let until = t;
      while (used + promptTokens > m.tpm_limit && i < w.length) {
        used -= w[i].tokens;
        until = w[i].t + 60_000;
        i++;
      }
      if (until - t > ms) {
        ms = until - t;
        why = `TPM budget ${m.tpm_limit}/min`;
      }
    }
    return { ms: Math.max(0, Math.ceil(ms)), why };
  }
  async pace(modelKey: string, promptTokens: number, signal?: AbortSignal): Promise<{ ms: number; why: string }> {
    const w = this.waitFor(modelKey, promptTokens);
    if (w.ms > 0) await this.sleep(w.ms, signal);
    this.markStart(modelKey, promptTokens);
    return w;
  }
  markStart(modelKey: string, promptTokens: number) {
    const t = this.now();
    this.lastStart[modelKey] = t;
    const w = (this.window[modelKey] ?? []).filter((x) => x.t > t - 60_000);
    w.push({ t, tokens: promptTokens });
    this.window[modelKey] = w;
  }
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
