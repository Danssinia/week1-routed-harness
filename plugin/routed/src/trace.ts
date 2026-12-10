// Stage 6: one JSONL record per routing decision (plus sub-task, compaction and task_end records) in a trace dir.
// Credentials never enter a record: records are built only from router fields, and a final scrub drops any key whose
// name looks like a secret.
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export const TRACE_SCHEMA = "routed-trace/1";
const SECRET_KEY = /(api[_-]?key|authorization|secret|token_value|password)/i;

function scrub(v: unknown, depth = 0): unknown {
  if (depth > 12 || v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map((x) => scrub(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (SECRET_KEY.test(k)) continue;
    out[k] = scrub(x, depth + 1);
  }
  return out;
}

export class TraceWriter {
  dir: string;
  task_id: string;
  file: string;
  records = 0;
  constructor(dir: string, taskId: string) {
    this.dir = dir;
    this.task_id = taskId.replace(/[^A-Za-z0-9._-]/g, "_");
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, `${this.task_id}.jsonl`);
  }
  write(type: string, record: Record<string, unknown>) {
    const line = { schema: TRACE_SCHEMA, type, ts: new Date().toISOString(), task_id: this.task_id, ...(scrub(record) as object) };
    appendFileSync(this.file, JSON.stringify(line) + "\n");
    this.records++;
  }
}

/** Where traces go: --router-trace-dir flag, else ROUTER_TRACE_DIR, else ~/.pi/routed-traces (never the task's repo,
 *  so traces cannot leak into a benchmark patch). */
export function traceDir(flag: string | undefined): string {
  if (flag) return flag;
  if (process.env.ROUTER_TRACE_DIR) return process.env.ROUTER_TRACE_DIR;
  return join(process.env.HOME ?? "/tmp", ".pi", "routed-traces");
}
