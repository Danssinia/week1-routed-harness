// Light load test against integrate.api.nvidia.com (runs INSIDE the trp-pi container).
// Usage: node nvidia-load.mjs <outDir> <model> <count> <gapSeconds>
// Logs status, latency, raw usage and ALL response headers per request. Stops at the first 429.
// Never logs the request headers (they carry the API key).
import { appendFileSync, mkdirSync } from "node:fs";
const [outDir, model, count, gap] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const file = `${outDir}/${model.split("/").pop()}.jsonl`;
const prompt = "Write a one-line JavaScript arrow function that returns true if a string matches /^[A-Z]{3}-\\d{4}$/. Code only.";
for (let i = 1; i <= Number(count); i++) {
  const t0 = Date.now();
  let rec;
  try {
    const r = await fetch("https://integrate.api.nvidia.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.NVIDIA_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], max_tokens: 1024, stream: false }),
    });
    const text = await r.text();
    let body = null; try { body = JSON.parse(text); } catch {}
    rec = { i, ts: new Date(t0).toISOString(), status: r.status, latency_ms: Date.now() - t0,
            headers: Object.fromEntries(r.headers.entries()), response_model: body?.model ?? null,
            usage: body?.usage ?? null, error_body: r.ok ? null : text.slice(0, 500) };
  } catch (e) {
    rec = { i, ts: new Date(t0).toISOString(), status: "network-error", latency_ms: Date.now() - t0, error: String(e).slice(0, 300) };
  }
  appendFileSync(file, JSON.stringify(rec) + "\n");
  console.log(`${rec.ts.slice(11, 19)} #${i} ${model} status=${rec.status} ${rec.latency_ms}ms usage=${JSON.stringify(rec.usage)}`);
  if (rec.status === 429) { console.log("429 -> stopping"); break; }
  if (i < Number(count)) await new Promise((r) => setTimeout(r, Number(gap) * 1000));
}
