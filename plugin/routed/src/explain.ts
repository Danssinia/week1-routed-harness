// Stage 5: /route explains the latest decisions in plain words. Works on trace records (in memory or from a file),
// so scripts/route_explain.mjs can explain a finished run the same way.
export type DecisionRecord = {
  call_index: number;
  reason_kind?: string;
  from_rung?: string | null;
  decision?: { rung: string; model: string; effort: string; effort_applied?: boolean; rule: string; reason: string; confidence: number; engine: string; engine_actual?: string; engine_fallback?: string | null; floor_applied?: string | null; switched?: boolean; guards?: { rule: string; from: string; to: string; why: string }[] };
  engine_output?: { rung: string; rule: string; reason: string } | null;
  stop_reason?: string | null;
  cache?: Record<string, { warm: boolean; why: string }>;
  stay_estimate?: { usd_now: number; usd_horizon: number; rung: string } | null;
  switch_estimate?: { usd_now: number; usd_horizon: number; rung: string } | null;
  switch_loss?: { thinking_blocks_dropped: number; signatures_dropped: number } | null;
  usage?: { input: number; cached: number; output: number } | null;
  latency_s?: number | null;
  rate_limited?: boolean;
  http_statuses?: number[];
  error?: string | null;
  estimate_error_pct?: number | null;
};

const usd = (x: number) => `$${x.toFixed(5)}`;

export function explainOne(r: DecisionRecord): string {
  const d = r.decision;
  if (!d) return `Call ${r.call_index}: no decision recorded.`;
  const parts: string[] = [];
  const effort = `effort ${d.effort}${d.effort_applied === false ? " (not sent to this provider)" : ""}`;
  const move = d.switched ? `switched from ${r.from_rung} to ${d.rung} (${d.model}, ${effort})` : `stayed on ${d.rung} (${d.model}, ${effort})`;
  parts.push(`Call ${r.call_index}: ${move}.`);
  // "Why" is the engine's own answer; hard rules that changed it are listed after it.
  const eo = r.engine_output ?? { reason: d.reason, rule: d.rule, rung: d.rung };
  const fb = d.engine_fallback ? `, fell back to rules: ${d.engine_fallback}` : "";
  const who = d.engine_actual && d.engine_actual !== d.engine ? ` (decided by ${d.engine_actual})` : "";
  parts.push(`Why: the ${d.engine} engine${who} said ${eo.rung}: ${eo.reason} [rule ${eo.rule}${fb}].`);
  for (const g of d.guards ?? []) if (g.rule !== "R-FLOOR") parts.push(`A hard rule changed the answer from ${g.from} to ${g.to}: ${g.why} [${g.rule}].`);
  if (d.floor_applied) parts.push(`A floor raised it: ${d.guards?.find((g) => g.rule === "R-FLOOR")?.why ?? d.floor_applied}.`);
  if (r.stay_estimate && r.switch_estimate && r.stay_estimate.rung !== r.switch_estimate.rung)
    parts.push(`Cost estimate (list prices): staying on ${r.stay_estimate.rung} ${usd(r.stay_estimate.usd_now)} for this call, moving to ${r.switch_estimate.rung} ${usd(r.switch_estimate.usd_now)}.`);
  if (r.switch_loss && (r.switch_loss.thinking_blocks_dropped || r.switch_loss.signatures_dropped))
    parts.push(`The switch dropped ${r.switch_loss.thinking_blocks_dropped} thinking block(s) and ${r.switch_loss.signatures_dropped} signature(s) from other models.`);
  const sent = (r.http_statuses?.length ?? 0) > 0 || !!(r.usage && r.usage.input + r.usage.cached + r.usage.output > 0);
  if (r.rate_limited) parts.push(`The provider rate-limited this call (HTTP 429); that is not counted as a model failure.`);
  else if (r.stop_reason === "aborted" && !sent) parts.push(`The request was aborted before it was sent (for example by the turn cap)${d.switched ? ", so this switch never happened" : ""}.`);
  else if (r.error) parts.push(`The call failed: ${r.error}.`);
  if (!sent && r.stop_reason === "aborted") return parts.join(" ");
  if (r.usage) parts.push(`Provider reported ${r.usage.input} uncached + ${r.usage.cached} cached input tokens, ${r.usage.output} output, in ${r.latency_s?.toFixed(1)} s${r.estimate_error_pct != null ? `; estimate was off by ${r.estimate_error_pct.toFixed(0)}%` : ""}.`);
  return parts.join(" ");
}

export function explainRecent(records: DecisionRecord[], n = 5): string {
  if (records.length === 0) return "No routing decisions yet in this task.";
  return records.slice(-n).map(explainOne).join("\n\n");
}
