// Routing plugin for Pi (@earendil-works/pi-coding-agent 1.7.0).
//
// Registers a virtual model `router/auto`. Pi calls its route() before EVERY request (level 1, per LLM call) and sends
// the request, unchanged, to the physical model route() returns. The plugin never rewrites a request: it registers no
// `context`/`context_with_system` handler, and its `before_provider_request` handler only observes (returns undefined).
// The one place where context is built anew is a sub-task (level 2, delegate_subtask), which starts a fresh Pi process.
//
// Pattern credit: Pi's own example router examples/extensions/jev-router.ts (virtual model + route() + router state)
// showed the API; no code was copied from it.
//
// Usage:  pi -e plugin/routed/index.ts --model router/auto [--router-trace-dir DIR]
// Env:    ROUTER_ENGINE=rules|llm (default rules)   ROUTER_PIN=A|B|M|<rung> (routing off)   ROUTER_TASK_ID=<id>
//         ROUTER_POLICY=<path to policy.yaml>        ROUTER_TRACE_DIR=<dir>
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { loadPolicy, piVersion, rungIndex } from "./src/policy.ts";
import { computeSignals, sensitiveHits, switchLoss, toolCallModels } from "./src/signals.ts";
import { makeEngine } from "./src/engines/index.ts";
import { decide } from "./src/router.ts";
import { activeFloors, applyFloors } from "./src/floors.ts";
import { decisionFor } from "./src/engines/rules.ts";
import { CacheTracker, actualVsEstimate, estimateAll, expectedOutputTokens, splitRequest, type Usage } from "./src/economics.ts";
import { Pacer } from "./src/pacing.ts";
import { TraceWriter, traceDir } from "./src/trace.ts";
import { buildReceipt, formatReceipt, type CallUsage } from "./src/receipt.ts";
import { explainRecent, type DecisionRecord } from "./src/explain.ts";
import { runSubtask } from "./src/subtask.ts";
import { pinnedDecision, resolvePin } from "./src/pin.ts";
import { failureClass, isRateLimit, statusFromError } from "./src/errors.ts";
import type { DecisionContext, Estimate, FinalDecision, Msg, RouteReason } from "./src/types.ts";

const VIRTUAL_PROVIDER = "router";
const VIRTUAL_ID = "auto";

type Pending = {
  record: Record<string, any>;
  model_key: string;
  rung: string;
  t_sent: number;
  http: number[];
  est: Estimate | undefined;
};

export default function routedPlugin(pi: ExtensionAPI) {
  const policy = loadPolicy();
  const pinnedRung = resolvePin(policy, process.env.ROUTER_PIN);
  const engine = makeEngine();
  const version = piVersion();

  pi.registerFlag("router-trace-dir", { type: "string", description: "Directory for routing traces (JSONL)" });

  // ---- per-task state (one Pi process = one task in print mode) ----
  const tracker = new CacheTracker(policy);
  const pacer = new Pacer(policy);
  const S = {
    trace: null as TraceWriter | null,
    started_ms: Date.now(),
    call_index: 0,
    rung: null as string | null,
    calls_since_switch: 0,
    window_start: 0,
    switches: 0,
    spent_list: 0,
    latencies: {} as Record<string, number[]>,
    sticky_floors: new Set<string>(),
    tools_in_flight: 0,
    pending: null as Pending | null,
    calls: [] as CallUsage[],
    history: [] as DecisionRecord[],
    rate_limited_calls: 0,
    last_stop: null as string | null,
    last_error: null as string | null,
    receipts: 0,
    payload: null as null | { model: string | null; signatures: number; thought_parts: number; bytes: number; thinking_config: unknown },
  };

  const trace = (type: string, rec: Record<string, unknown>) => {
    try {
      S.trace?.write(type, rec);
    } catch (e) {
      console.error(`[routed] trace write failed: ${(e as Error).message}`);
    }
  };

  /** Close the pending decision record with what the provider reported. */
  function finishPending(m: Msg | null, note?: string) {
    const p = S.pending;
    if (!p) return;
    S.pending = null;
    const now = Date.now();
    const u: Usage = { input: m?.usage?.input ?? 0, output: m?.usage?.output ?? 0, cacheRead: m?.usage?.cacheRead ?? 0, cacheWrite: m?.usage?.cacheWrite ?? 0 };
    const ok = !!m && m.stopReason !== "error" && m.stopReason !== "aborted";
    const statuses = [...p.http];
    const st = statusFromError(m?.errorMessage);
    if (st && !statuses.includes(st)) statuses.push(st);
    const rateLimited = !!m && !ok && isRateLimit(statuses, m.errorMessage);
    if (rateLimited) S.rate_limited_calls++;
    const latency = m?.durationMs != null ? m.durationMs / 1000 : (now - p.t_sent) / 1000;
    if (m && ok) {
      tracker.recordCall(p.model_key, u, now);
      (S.latencies[p.model_key] ??= []).push(latency);
    }
    const av = m ? actualVsEstimate(policy, p.model_key, u, p.est) : null;
    if (av) S.spent_list += av.actual_list_usd ?? 0;
    // A switch counts once its request reached the provider (not, e.g., a request aborted by the turn cap before sending).
    const reached = statuses.length > 0 || u.input + u.cacheRead + u.output > 0;
    const switchEffective = !!p.record.decision?.switched && reached;
    if (switchEffective) S.switches++;
    if (m) S.calls.push({ model_key: p.model_key, model_ref: policy.models[p.model_key].ref, input: u.input, cached: u.cacheRead, cache_write: u.cacheWrite, output: u.output, end_ms: now, ok, level: 1 });
    S.last_stop = m?.stopReason ?? null;
    S.last_error = m?.errorMessage ?? null;
    const rec = {
      ...p.record,
      responded_by: m ? `${m.provider}/${m.model}` : null,
      usage: m ? { input: u.input, cached: u.cacheRead, cache_write: u.cacheWrite, output: u.output, reasoning: m.usage?.reasoning ?? null } : null,
      latency_s: m ? latency : null,
      stop_reason: m?.stopReason ?? null,
      http_statuses: statuses,
      rate_limited: rateLimited,
      error: ok ? null : (m?.errorMessage ?? note ?? "no response recorded"),
      failure_class: failureClass(ok, m?.stopReason, statuses, m?.errorMessage ?? note),
      actual_vs_estimate: av,
      estimate_error_pct: av?.error_pct ?? null,
      switch_effective: switchEffective,
      payload_observed: S.payload,
      note: note ?? null,
    };
    S.payload = null;
    trace("decision", rec);
    S.history.push(rec as DecisionRecord);
  }

  function writeReceipt(trigger: string) {
    if (S.calls.length === 0 && S.receipts > 0) return;
    const r = buildReceipt(policy, S.calls, {
      switches: S.switches,
      compactions: tracker.compactions,
      rate_limited_calls: S.rate_limited_calls,
      wall_clock_s: (Date.now() - S.started_ms) / 1000,
      mode: pinnedRung ? `routing off, pinned to ${pinnedRung}` : `routed, engine ${engine.name}`,
    });
    S.receipts++;
    trace("task_end", {
      trigger,
      receipt: r,
      agent_outcome: {
        last_stop_reason: S.last_stop,
        last_error: S.last_error,
        ended_on_rate_limit: S.last_stop === "error" && isRateLimit([], S.last_error ?? ""),
      },
      outcome: null, // joined later from the verifier by scripts/results.py
    });
    console.error(formatReceipt(r));
  }

  // ---- lifecycle ----
  pi.on("session_start", (_e, ctx) => {
    const flag = pi.getFlag("router-trace-dir");
    const taskId = process.env.ROUTER_TASK_ID || ctx.sessionManager.getSessionId() || `task-${Date.now()}`;
    S.trace = new TraceWriter(traceDir(typeof flag === "string" && flag ? flag : undefined), taskId);
    S.started_ms = Date.now();
    trace("plugin_loaded", {
      plugin: "routed",
      pi_version: version,
      policy_version: policy.version,
      policy_path: policy.source_path,
      engine: engine.name,
      routing: pinnedRung ? "off" : "on",
      pinned_rung: pinnedRung,
      selected_model: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : null,
      models: Object.fromEntries(Object.entries(policy.models).map(([k, m]) => [k, m.ref])),
      trace_file: S.trace.file,
    });
  });

  pi.on("tool_execution_start", () => {
    S.tools_in_flight++;
  });
  pi.on("tool_execution_end", () => {
    S.tools_in_flight = Math.max(0, S.tools_in_flight - 1);
  });

  // Observation only: count what reaches the provider (thought signatures / thinking parts), never modify it.
  pi.on("before_provider_request", (event: any) => {
    try {
      const payload = event.payload ?? {};
      const msgs: any[] = payload.contents ?? payload.messages ?? [];
      let sigs = 0;
      let thoughts = 0;
      for (const m of msgs) {
        for (const p of Array.isArray(m?.parts) ? m.parts : []) {
          if (p?.thoughtSignature) sigs++;
          if (p?.thought === true) thoughts++;
        }
        if (m?.reasoning_content || m?.reasoning) thoughts++;
      }
      // thinking_config: the effort that actually reached the provider (Gemini generationConfig.thinkingConfig; OpenAI-style
      // reasoning fields if any). Evidence for effort routing and for the NVIDIA gap (no field sent).
      const gen = payload.generationConfig ?? payload.config ?? {};
      const thinking = gen.thinkingConfig ?? payload.reasoning_effort ?? payload.reasoning ?? null;
      S.payload = { model: payload.model ?? null, signatures: sigs, thought_parts: thoughts, bytes: JSON.stringify(payload).length, thinking_config: thinking };
    } catch {
      /* observation must never break a request */
    }
    return undefined;
  });

  pi.on("after_provider_response", (event: any) => {
    if (S.pending && typeof event.status === "number") S.pending.http.push(event.status);
  });

  pi.on("message_end", (event: any) => {
    const m = event.message as Msg;
    if (m?.role !== "assistant") return;
    if (m.provider === VIRTUAL_PROVIDER) return; // never happens: responses name physical models
    finishPending(m);
  });

  // R-COMPACT: compaction is a cache reset for every model; the signal window restarts.
  pi.on("session_compact", (event: any) => {
    tracker.markCompaction();
    S.window_start = 0;
    trace("compaction", { reason: event.reason ?? null, from_extension: event.fromExtension ?? null, will_retry: event.willRetry ?? null, cache: "all models cold" });
  });

  pi.on("agent_settled", () => {
    finishPending(null, "no assistant message recorded for this request");
    writeReceipt("agent_settled");
  });
  pi.on("session_shutdown", () => {
    if (S.pending) {
      finishPending(null, "session ended before a response");
      writeReceipt("session_shutdown");
    }
  });

  // ---- level 1: route every request ----
  pi.registerVirtualModel({
    provider: VIRTUAL_PROVIDER,
    id: VIRTUAL_ID,
    name: pinnedRung ? `Router (off, pinned ${pinnedRung})` : "Router (A/M/B)",
    thinkingLevels: ["medium"],
    async route(request: any, ctx: any) {
      finishPending(null, "superseded by a new request before a response event");
      const now = Date.now();
      S.call_index++;
      const messages = request.messages as Msg[];
      const reason = request.reason as RouteReason;
      const split = splitRequest(messages);
      const expOut = expectedOutputTokens(messages);
      const cache = tracker.all(now);
      const estimates = estimateAll(policy, S.rung, cache, split, expOut);
      const signals = computeSignals(policy, messages, S.window_start);
      for (const f of policy.floors) if (f.sticky && signals.sensitive_hits.includes(f.name)) S.sticky_floors.add(f.name);
      const failedMsg = request.failed?.message as Msg | undefined;
      const curKey = S.rung ? policy.ladder[rungIndex(policy, S.rung)].model : null;
      const dctx: DecisionContext = {
        policy,
        reason,
        call_index: S.call_index,
        current_rung: S.rung,
        calls_since_switch: S.calls_since_switch,
        signals,
        cache,
        estimates,
        spent_list_usd: S.spent_list,
        recent_latency_s: curKey ? (S.latencies[curKey] ?? []).slice(-5) : [],
        tools_in_flight: S.tools_in_flight,
        failed: failedMsg ? { status: statusFromError(failedMsg.errorMessage), error: failedMsg.errorMessage?.slice(0, 300), model_id: request.failed?.model?.id } : undefined,
        floor_active: [...S.sticky_floors],
        tool_call_models: toolCallModels(messages),
      };

      let final: FinalDecision;
      if (pinnedRung) {
        // R-PIN: routing off (src/pin.ts).
        final = pinnedDecision(dctx, pinnedRung);
      } else if (reason === "direct") {
        // Requests outside the agent loop (e.g. a compaction summary) stay on the current model.
        const d = decisionFor(policy, S.rung ?? policy.start_rung, "R-HOLD", "direct request (outside the agent loop) stays on the current model");
        const f = applyFloors(policy, d, activeFloors(policy, dctx.floor_active, signals.sensitive_hits));
        final = { ...f.decision, engine: "none", engine_output: d, engine_fallback: null, engine_actual: "none (direct request)", engine_usage: null, engine_latency_ms: 0, guards: f.step ? [f.step] : [], floor_applied: f.applied, switched: S.rung !== null && f.decision.rung !== S.rung, switch_kind: "none" };
      } else {
        final = await decide(dctx, engine);
      }

      const key = policy.ladder[rungIndex(policy, final.rung)].model;
      const spec = policy.models[key];
      const model = ctx.modelRegistry.find(spec.provider, spec.id);
      if (!model) throw new Error(`routed: model ${spec.ref} is not in Pi's catalog`);

      const fromRung = S.rung;
      const modelChanged = curKey !== null && curKey !== key;
      const loss = modelChanged ? switchLoss(messages, spec.provider, spec.id) : null;
      if (fromRung !== null && final.rung !== fromRung) {
        // S.switches is counted in finishPending, once the request has reached the provider.
        S.calls_since_switch = 0;
        S.window_start = messages.length;
      } else S.calls_since_switch++;
      S.rung = final.rung;

      const promptTok = split.prefix_tokens + split.new_tokens;
      const waited = await pacer.pace(key, promptTok, request.signal);

      const record = {
        call_index: S.call_index,
        level: 1,
        reason_kind: reason,
        from_rung: fromRung,
        engine_inputs: {
          reason,
          current_rung: dctx.current_rung,
          calls_since_switch: dctx.calls_since_switch,
          signals,
          cache,
          spent_list_usd: dctx.spent_list_usd,
          recent_latency_s: dctx.recent_latency_s,
          tools_in_flight: dctx.tools_in_flight,
          failed: dctx.failed ?? null,
          floor_active: dctx.floor_active,
          tool_call_models: dctx.tool_call_models,
          request_split: split,
          expected_output_tokens: expOut,
        },
        engine_output: final.engine_output,
        decision: {
          rung: final.rung,
          model: final.model,
          effort: final.effort,
          effort_applied: spec.effort_applies,
          confidence: final.confidence,
          rule: final.rule,
          reason: final.reason,
          engine: final.engine,
          engine_fallback: final.engine_fallback,
          engine_actual: final.engine_actual,
          engine_usage: final.engine_usage,
          engine_latency_ms: final.engine_latency_ms,
          guards: final.guards,
          floor_applied: final.floor_applied,
          switched: fromRung !== null && final.rung !== fromRung,
          switch_kind: final.switch_kind,
        },
        rule_fired: final.rule,
        floor_applied: final.floor_applied,
        estimates,
        stay_estimate: fromRung ? estimates[fromRung] : null,
        switch_estimate: fromRung && final.rung !== fromRung ? estimates[final.rung] : null,
        switch_loss: loss,
        pacing_wait_ms: waited.ms,
        pacing_why: waited.why || null,
      };
      S.pending = { record, model_key: key, rung: final.rung, t_sent: Date.now(), http: [], est: estimates[final.rung] };
      return { model, thinkingLevel: final.effort };
    },
  });

  // ---- level 2: sub-tasks (not offered when routing is off) ----
  if (!pinnedRung) {
    pi.registerTool({
      name: "delegate_subtask",
      label: "Delegate sub-task",
      description:
        "Run a self-contained job in a fresh context on a cheaper model and return its summary, e.g. 'run the test suite with <command> and summarise each failure: test name, error, file:line'. The sub-task cannot see this conversation: give a complete written spec (commands, paths, what to report). It may read files and run commands; it must not edit files.",
      promptSnippet: "Delegate a self-contained job (e.g. run tests and summarise failures) to a fresh, cheaper sub-agent",
      promptGuidelines: [
        "Use delegate_subtask for self-contained jobs such as running the test suite and summarising the failures; write a complete spec, because the sub-task starts with an empty context.",
      ],
      parameters: Type.Object({
        spec: Type.String({ description: "Complete written specification of the job: what to run or read, and what to report back." }),
      }),
      async execute(_id: string, params: { spec: string }, signal: AbortSignal | undefined, _onUpdate: unknown, ctx: any) {
        // R-SUB: sub-task rung, raised by floors if the spec (or the task so far) touches a sensitive path.
        // R-COLD: a sub-task starts cold (fresh process, empty context), so moving it to the cheaper sub-task rung costs
        // no cache miss; no warm-cache hold applies to it.
        const hits = sensitiveHits(policy, [{ role: "user", content: params.spec }]);
        const base = decisionFor(policy, policy.subtasks.rung, "R-SUB", "sub-task runs on the sub-task rung with a fresh context");
        const f = applyFloors(policy, base, activeFloors(policy, [...S.sticky_floors], hits));
        const d = f.decision;
        const spec = policy.models[policy.ladder[rungIndex(policy, d.rung)].model];
        const waited = await pacer.pace(spec.key, Math.ceil(params.spec.length / 4), signal);
        const r = await runSubtask(pi.exec.bind(pi) as any, {
          provider: spec.provider,
          model: spec.id,
          effort: d.effort,
          tools: policy.subtasks.tools,
          spec: params.spec,
          cwd: ctx?.cwd ?? process.cwd(),
          timeout_s: policy.subtasks.timeout_s,
          signal,
        });
        const u: Usage = { input: r.usage.input, output: r.usage.output, cacheRead: r.usage.cacheRead, cacheWrite: r.usage.cacheWrite };
        const av = actualVsEstimate(policy, spec.key, u, undefined);
        S.spent_list += av.actual_list_usd ?? 0;
        S.calls.push({ model_key: spec.key, model_ref: spec.ref, input: u.input, cached: u.cacheRead, cache_write: u.cacheWrite, output: u.output, end_ms: Date.now(), ok: r.ok, level: 2 });
        const rateLimited = r.http_errors.some((e) => isRateLimit([], e));
        trace("subtask", {
          level: 2,
          parent_call_index: S.call_index,
          spec_chars: params.spec.length,
          spec_preview: params.spec.slice(0, 400),
          decision: { rung: d.rung, model: d.model, effort: d.effort, rule: d.rule, reason: d.reason, floor_applied: f.applied },
          rule_fired: d.rule,
          floor_applied: f.applied,
          fresh_context: true,
          cache: { warm: false, cold_kind: "subtask_start", rule: "R-COLD" },
          usage: { input: u.input, cached: u.cacheRead, cache_write: u.cacheWrite, output: u.output, calls: r.usage.calls, errors: r.usage.errors },
          actual_list_usd: av.actual_list_usd,
          latency_s: r.latency_ms / 1000,
          exit_code: r.exit_code,
          killed: r.killed,
          rate_limited: rateLimited,
          errors: r.http_errors,
          pacing_wait_ms: waited.ms,
          ok: r.ok,
        });
        const header = `[sub-task on ${d.model}, fresh context${f.applied ? `, floor ${f.applied}` : ""}]`;
        if (!r.ok) {
          return { content: [{ type: "text", text: `${header} failed (exit ${r.exit_code}${r.killed ? ", killed/timeout" : ""}${rateLimited ? ", rate-limited" : ""}). ${r.text || r.http_errors.join("; ")}` }], details: { ok: false }, isError: true };
        }
        return { content: [{ type: "text", text: `${header}\n${r.text}` }], details: { ok: true, model: d.model } };
      },
    });
  }

  // ---- engineer visibility ----
  pi.registerCommand("route", {
    description: "Explain the latest routing decisions in plain words (/route [n])",
    handler: async (args: string, ctx: any) => {
      const n = Number.parseInt(args, 10);
      const text = explainRecent(S.history, Number.isFinite(n) && n > 0 ? n : 5);
      if (ctx?.hasUI) ctx.ui.notify(text, "info");
      else console.error(text);
    },
  });

}
