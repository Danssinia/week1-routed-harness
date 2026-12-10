// Run signals read from the conversation Pi hands to the router (request.messages). Pure functions.
import type { Policy } from "./policy.ts";
import type { Msg, Signals } from "./types.ts";

const EDIT_TOOLS = new Set(["edit", "write"]);
const COMMAND_TOOLS = new Set(["bash"]);

type ToolCallBlock = { type: "toolCall"; id: string; name: string; arguments?: Record<string, unknown> };

function blocks(m: Msg): any[] {
  return Array.isArray(m.content) ? (m.content as any[]) : [];
}
export function textOf(m: Msg): string {
  if (typeof m.content === "string") return m.content;
  return blocks(m)
    .map((b) => (b?.type === "text" ? String(b.text ?? "") : ""))
    .join("\n");
}
function toolCalls(m: Msg): ToolCallBlock[] {
  return blocks(m).filter((b) => b?.type === "toolCall");
}

/** One assistant turn: the assistant message plus the tool results that answer its calls. */
type Turn = { assistantIdx: number; calls: ToolCallBlock[]; results: Msg[] };

function turnsFrom(messages: readonly Msg[], start: number): Turn[] {
  const turns: Turn[] = [];
  for (let i = start; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === "assistant") turns.push({ assistantIdx: i, calls: toolCalls(m), results: [] });
    else if (m.role === "toolResult" && turns.length > 0) turns[turns.length - 1].results.push(m);
  }
  return turns;
}

/** Path a file tool call touches, or null. */
function pathOf(call: ToolCallBlock): string | null {
  const a = call.arguments ?? {};
  const p = a.path ?? a.file_path ?? a.filePath;
  return typeof p === "string" ? p : null;
}

/** Floors whose paths are mentioned in user text, tool-call paths or commands. R-FLOOR detection. */
export function sensitiveHits(policy: Policy, messages: readonly Msg[]): string[] {
  const hits = new Set<string>();
  const texts: string[] = [];
  for (const m of messages) {
    if (m.role === "user") texts.push(textOf(m));
    if (m.role === "assistant")
      for (const c of toolCalls(m)) {
        const p = pathOf(c);
        if (p) texts.push(p);
        const cmd = c.arguments?.command;
        if (typeof cmd === "string") texts.push(cmd);
        const pattern = c.arguments?.pattern;
        if (typeof pattern === "string") texts.push(pattern);
      }
  }
  for (const f of policy.floors)
    for (const p of f.paths) {
      // "payments/" matches at the start or after a separator: payments/x, ./payments/x, src/payments/x, 'payments/x'
      const re = new RegExp(`(^|[\\s/'"=:(\\[])${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
      if (texts.some((t) => re.test(t))) hits.add(f.name);
    }
  return [...hits];
}

/** Compute run signals over the window that starts at message index `windowStart`. */
export function computeSignals(policy: Policy, messages: readonly Msg[], windowStart: number): Signals {
  const start = Math.max(0, Math.min(windowStart, messages.length));
  const turns = turnsFrom(messages, start);
  const callById = new Map<string, ToolCallBlock>();
  for (const t of turns) for (const c of t.calls) callById.set(c.id, c);

  // Flatten tool results in order with the turn they belong to.
  const events: { turn: number; tool: string; ok: boolean; path: string | null }[] = [];
  turns.forEach((t, ti) => {
    for (const r of t.results) {
      const call = r.toolCallId ? callById.get(r.toolCallId) : undefined;
      events.push({ turn: ti, tool: r.toolName ?? call?.name ?? "?", ok: !r.isError, path: call ? pathOf(call) : null });
    }
  });

  // R-UP-FAIL: trailing streak of failed commands after the last edit (successful or not) in the window.
  let lastEdit = -1;
  events.forEach((e, i) => {
    if (EDIT_TOOLS.has(e.tool)) lastEdit = i;
  });
  let failuresAfterEdit = 0;
  if (lastEdit >= 0) {
    for (let i = events.length - 1; i > lastEdit; i--) {
      const e = events[i];
      if (!COMMAND_TOOLS.has(e.tool)) continue;
      if (e.ok) break;
      failuresAfterEdit++;
    }
  }

  // R-UP-EDITS: edits per path (attempted edits count: repeated attempts are the signal).
  const perFile = new Map<string, number>();
  for (const t of turns)
    for (const c of t.calls)
      if (EDIT_TOOLS.has(c.name)) {
        const p = pathOf(c) ?? "?";
        perFile.set(p, (perFile.get(p) ?? 0) + 1);
      }
  let maxSame = 0;
  let maxFile: string | null = null;
  for (const [p, n] of perFile)
    if (n > maxSame) {
      maxSame = n;
      maxFile = p;
    }

  // R-UP-STALL: turns since the last progress event. Progress = a successful edit/write, or a command that
  // succeeds right after a failed command (something turned green).
  let lastProgressTurn = -1;
  let prevCommandFailed = false;
  for (const e of events) {
    if (EDIT_TOOLS.has(e.tool) && e.ok) lastProgressTurn = Math.max(lastProgressTurn, e.turn);
    if (COMMAND_TOOLS.has(e.tool)) {
      if (e.ok && prevCommandFailed) lastProgressTurn = Math.max(lastProgressTurn, e.turn);
      prevCommandFailed = !e.ok;
    }
  }
  const turnsWithoutProgress = turns.length - 1 - lastProgressTurn;

  // R-DOWN: trailing turns with no failed tool result.
  let good = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i].results.some((r) => r.isError)) break;
    good++;
  }

  return {
    window_start_msg: start,
    turns_in_window: turns.length,
    failures_after_edit: failuresAfterEdit,
    max_same_file_edits: maxSame,
    max_same_file: maxFile,
    turns_without_progress: Math.max(0, turnsWithoutProgress),
    good_turns_in_row: good,
    sensitive_hits: sensitiveHits(policy, messages),
  };
}

/** Whether any step-up signal fires under the policy. Returns the rule id or null. */
export function stepUpRule(policy: Policy, s: Signals): string | null {
  if (s.failures_after_edit >= policy.step_up.failed_after_edit.consecutive) return "R-UP-FAIL";
  if (s.max_same_file_edits >= policy.step_up.same_file_edits.count) return "R-UP-EDITS";
  if (s.turns_without_progress >= policy.step_up.no_progress.turns) return "R-UP-STALL";
  return null;
}

/** What a model switch drops from the request (Pi's transformMessages drops thinking from other models). */
export function switchLoss(messages: readonly Msg[], targetProvider: string, targetModel: string) {
  let thinkingBlocks = 0;
  let thinkingChars = 0;
  let thoughtSignatures = 0;
  let foreignAssistantMsgs = 0;
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    if (m.provider === targetProvider && m.model === targetModel) continue;
    foreignAssistantMsgs++;
    for (const b of blocks(m)) {
      if (b?.type === "thinking") {
        thinkingBlocks++;
        thinkingChars += String(b.thinking ?? "").length;
        if (b.thinkingSignature) thoughtSignatures++;
      }
      if (b?.type === "toolCall" && b.thoughtSignature) thoughtSignatures++;
      if (b?.type === "text" && b.textSignature) thoughtSignatures++;
    }
  }
  return {
    foreign_assistant_messages: foreignAssistantMsgs,
    thinking_blocks_dropped: thinkingBlocks,
    thinking_chars_dropped: thinkingChars,
    signatures_dropped: thoughtSignatures,
    basis: "pi-ai transformMessages drops other models' thinking blocks and signatures (interim/OBSERVATIONS.md, Exp. 1c)",
  };
}

/** R-COMPAT: provider/id of every model that made a tool call in this conversation. */
export function toolCallModels(messages: readonly Msg[]): string[] {
  const out = new Set<string>();
  for (const m of messages)
    if (m.role === "assistant" && m.provider && m.model && blocks(m).some((b) => b?.type === "toolCall")) out.add(`${m.provider}/${m.model}`);
  return [...out];
}
