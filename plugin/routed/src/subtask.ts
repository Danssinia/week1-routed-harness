// R-SUB: level-2 routing. A sub-task runs in a NEW Pi process with a fresh, empty context and a written spec, on the
// policy's sub-task rung (raised by floors when the spec names a sensitive path). The child loads no extensions, so
// it is not routed again and cannot recurse.
import { realpathSync } from "node:fs";

export type SubtaskUsage = { input: number; output: number; cacheRead: number; cacheWrite: number; calls: number; errors: number };
export type SubtaskResult = { ok: boolean; text: string; usage: SubtaskUsage; exit_code: number | null; killed: boolean; latency_ms: number; http_errors: string[] };

export type ExecFn = (cmd: string, args: string[], opts: { cwd?: string; timeout?: number; signal?: AbortSignal }) => Promise<{ stdout: string; stderr: string; code: number | null; killed?: boolean }>;

/** The pi CLI the current process runs (so the child is the same pinned Pi version). */
export function piCliPath(): string {
  return realpathSync(process.argv[1] ?? "pi");
}

export function subtaskArgs(o: { provider: string; model: string; effort: string; tools: string[]; spec: string }): string[] {
  return [
    "--print",
    "--mode",
    "json",
    "--no-session",
    "--no-extensions",
    "--no-skills",
    "--no-prompt-templates",
    "--provider",
    o.provider,
    "--model",
    o.model,
    "--thinking",
    o.effort,
    "--tools",
    o.tools.join(","),
    o.spec,
  ];
}

/** Parse the child's JSONL stream: sum assistant usage, keep the final assistant text. Split on LF only (Pi docs). */
export function parseChildStream(stdout: string): { text: string; usage: SubtaskUsage; http_errors: string[] } {
  const usage: SubtaskUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0, errors: 0 };
  let text = "";
  const httpErrors: string[] = [];
  for (const raw of stdout.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (!line.startsWith("{")) continue;
    let ev: any;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (ev?.type !== "message_end" || ev.message?.role !== "assistant") continue;
    const m = ev.message;
    usage.calls++;
    const u = m.usage ?? {};
    usage.input += u.input ?? 0;
    usage.output += u.output ?? 0;
    usage.cacheRead += u.cacheRead ?? 0;
    usage.cacheWrite += u.cacheWrite ?? 0;
    if (m.stopReason === "error") {
      usage.errors++;
      if (m.errorMessage) httpErrors.push(String(m.errorMessage).slice(0, 300));
    }
    const t = (Array.isArray(m.content) ? m.content : []).filter((b: any) => b?.type === "text").map((b: any) => b.text).join("\n");
    if (t) text = t;
  }
  return { text, usage, http_errors: httpErrors };
}

export async function runSubtask(
  exec: ExecFn,
  o: { provider: string; model: string; effort: string; tools: string[]; spec: string; cwd: string; timeout_s: number; signal?: AbortSignal },
): Promise<SubtaskResult> {
  const t0 = Date.now();
  const r = await exec(process.execPath, [piCliPath(), ...subtaskArgs(o)], { cwd: o.cwd, timeout: o.timeout_s * 1000, signal: o.signal });
  const parsed = parseChildStream(r.stdout ?? "");
  return {
    ok: r.code === 0 && parsed.text.length > 0,
    text: parsed.text,
    usage: parsed.usage,
    exit_code: r.code,
    killed: !!r.killed,
    latency_ms: Date.now() - t0,
    http_errors: parsed.http_errors,
  };
}
