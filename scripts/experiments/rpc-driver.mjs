// Drive one long-lived Pi RPC session through a plan of steps (runs INSIDE the trp-pi container).
// Usage: node rpc-driver.mjs <plan.json> <outDir>
// Plan: { cwd, provider, model, extensions: [..], steps: [ {prompt}|{set_model:{provider,modelId}}|{set_thinking:"low"}|{state:true}|{sleep:s} ] }
import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import readline from "node:readline";

const [planPath, outDir] = process.argv.slice(2);
const plan = JSON.parse(readFileSync(planPath, "utf8"));
mkdirSync(outDir, { recursive: true });
const log = (rec) => appendFileSync(join(outDir, "driver.jsonl"), JSON.stringify({ ts: new Date().toISOString(), ...rec }) + "\n");
const say = (s) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);

const args = ["--mode", "rpc", "--session-dir", join(outDir, "sessions"), "--provider", plan.provider, "--model", plan.model];
for (const e of plan.extensions ?? []) args.push("--extension", e);
const pi = spawn("pi", args, { cwd: plan.cwd, env: { ...process.env, PROBE_OUT: join(outDir, "probe") }, stdio: ["pipe", "pipe", "pipe"] });
pi.stderr.on("data", (d) => appendFileSync(join(outDir, "pi-stderr.log"), d));

let nextId = 0;
const waiters = new Map(); // id -> resolve
let settledResolve = null;
readline.createInterface({ input: pi.stdout }).on("line", (line) => {
  let ev;
  try { ev = JSON.parse(line); } catch { return; }
  if (ev.type !== "message_update" && ev.type !== "tool_execution_update") appendFileSync(join(outDir, "events.jsonl"), line + "\n");
  if (ev.type === "response" && waiters.has(ev.id)) { waiters.get(ev.id)(ev); waiters.delete(ev.id); }
  if (ev.type === "message_end" && ev.message?.role === "assistant") {
    const m = ev.message, u = m.usage ?? {};
    say(`  call ${m.provider}/${m.model} in=${u.input} cache=${u.cacheRead} out=${u.output} stop=${m.stopReason}${m.errorMessage ? " err=" + String(m.errorMessage).slice(0, 120) : ""}`);
  }
  if (ev.type === "auto_retry_start" || ev.type === "auto_retry_end") say(`  ${ev.type} ${JSON.stringify(ev).slice(0, 200)}`);
  if (ev.type === "agent_settled" && settledResolve) { settledResolve(ev); settledResolve = null; }
});

function send(cmd) {
  const id = `req-${++nextId}`;
  return new Promise((resolve) => { waiters.set(id, resolve); pi.stdin.write(JSON.stringify({ id, ...cmd }) + "\n"); });
}
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

let turn = 0;
for (const step of plan.steps) {
  if (step.sleep) { say(`sleep ${step.sleep}s`); await sleep(step.sleep); continue; }
  if (step.state) {
    const r = await send({ type: "get_state" });
    const d = r.data ?? {};
    log({ step: "state", model: d.model ? `${d.model.provider}/${d.model.id}` : null, thinkingLevel: d.thinkingLevel, sessionFile: d.sessionFile });
    say(`state model=${d.model?.provider}/${d.model?.id} thinking=${d.thinkingLevel}`);
    continue;
  }
  if (step.set_model) {
    const r = await send({ type: "set_model", ...step.set_model });
    log({ step: "set_model", request: step.set_model, success: r.success, error: r.error });
    say(`set_model ${step.set_model.provider}/${step.set_model.modelId} -> ${r.success ? "ok" : r.error}`);
    continue;
  }
  if (step.set_thinking) {
    const r = await send({ type: "set_thinking_level", level: step.set_thinking });
    log({ step: "set_thinking", level: step.set_thinking, success: r.success, error: r.error });
    say(`set_thinking ${step.set_thinking} -> ${r.success ? "ok" : r.error}`);
    continue;
  }
  if (step.prompt) {
    turn += 1;
    say(`turn ${turn}: ${step.prompt.slice(0, 70)}`);
    const settled = new Promise((r) => { settledResolve = r; });
    const r = await send({ type: "prompt", message: step.prompt });
    log({ step: "prompt", turn, prompt: step.prompt, accepted: r.success, error: r.error });
    if (!r.success) { say(`  prompt rejected: ${r.error}`); continue; }
    await settled;
    log({ step: "settled", turn });
  }
}
const stats = await send({ type: "get_session_stats" });
log({ step: "session_stats", data: stats.data });
pi.stdin.end();
pi.kill("SIGTERM");
say("done");
