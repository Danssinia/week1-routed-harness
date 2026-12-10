#!/usr/bin/env node
// Explain a finished task's routing decisions in plain words, from its trace file (same text as /route in Pi).
// Usage (Node 22.18+ for TypeScript type stripping, e.g. inside the trp-pi image):
//   node scripts/route_explain.mjs traces/<job>/<task>.jsonl [n]
import { readFileSync } from "node:fs";
import { explainRecent } from "../plugin/routed/src/explain.ts";
import { formatReceipt } from "../plugin/routed/src/receipt.ts";

const [file, nArg] = process.argv.slice(2);
if (!file) {
  console.error("usage: route_explain.mjs <trace.jsonl> [n]");
  process.exit(2);
}
const recs = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const decisions = recs.filter((r) => r.type === "decision");
const n = nArg ? Number(nArg) : decisions.length;
console.log(explainRecent(decisions, n));
const end = recs.filter((r) => r.type === "task_end").at(-1);
if (end) console.log("\n" + formatReceipt(end.receipt));
