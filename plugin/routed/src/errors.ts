// Classifying failed requests. A rate limit (HTTP 429 / quota) is logged as such and never counted as a model failure.
export function statusFromError(msg: string | undefined): number | undefined {
  const m = /\b(429|500|502|503|504)\b/.exec(msg ?? "");
  return m ? Number(m[1]) : undefined;
}

export function isRateLimit(statuses: number[], msg?: string): boolean {
  return statuses.includes(429) || /\b429\b|RESOURCE_EXHAUSTED|rate.?limit|quota/i.test(msg ?? "");
}

export type FailureClass = null | "rate_limited" | "aborted" | "provider_or_model_error";

export function failureClass(ok: boolean, stopReason: string | undefined, statuses: number[], msg?: string): FailureClass {
  if (ok) return null;
  if (isRateLimit(statuses, msg)) return "rate_limited";
  if (stopReason === "aborted") return "aborted";
  return "provider_or_model_error";
}
