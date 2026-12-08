// Pi extension: log a compact summary of every provider request and response.
// Used for the model-switch cache experiment. Writes to $PROBE_OUT (default /workspace/.probe-out).
// Never logs credentials: the request payload carries no API key, and request headers are not logged.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const OUT = process.env.PROBE_OUT ?? "/workspace/.probe-out";
mkdirSync(join(OUT, "payloads"), { recursive: true });
let seq = 0;

const h = (v: unknown) => createHash("sha256").update(JSON.stringify(v ?? null)).digest("hex").slice(0, 12);

// Summarize Google generateContent ({contents}) and OpenAI chat ({messages}) payloads.
function summarize(payload: any) {
  const msgs: any[] = payload?.contents ?? payload?.messages ?? [];
  let thoughtParts = 0, thoughtSigs = 0, reasoningFields = 0;
  for (const m of msgs) {
    for (const p of Array.isArray(m?.parts) ? m.parts : []) {
      if (p?.thought === true) thoughtParts++;
      if (p?.thoughtSignature) thoughtSigs++;
    }
    if (m?.reasoning || m?.reasoning_content || m?.reasoning_details) reasoningFields++;
  }
  const system = payload?.systemInstruction ?? payload?.config?.systemInstruction ?? msgs.find((m) => m?.role === "system");
  const tools = payload?.tools ?? payload?.config?.tools;
  const gen = payload?.generationConfig ?? payload?.config ?? {};
  return {
    model: payload?.model ?? null,
    n_messages: msgs.length,
    message_hashes: msgs.map(h),
    system_hash: h(system),
    tools_hash: h(tools),
    thinking_config: gen?.thinkingConfig ?? payload?.reasoning ?? payload?.reasoning_effort ?? null,
    thought_parts: thoughtParts,
    thought_signatures: thoughtSigs,
    reasoning_fields: reasoningFields,
    payload_bytes: JSON.stringify(payload).length,
  };
}

export default function (pi: any) {
  pi.on("before_provider_request", (event: any, ctx: any) => {
    seq += 1;
    const rec = {
      seq,
      ts: new Date().toISOString(),
      pi_model: ctx?.model ? `${ctx.model.provider}/${ctx.model.id}` : null,
      ...summarize(event.payload),
    };
    appendFileSync(join(OUT, "requests.jsonl"), JSON.stringify(rec) + "\n");
    writeFileSync(join(OUT, "payloads", `${String(seq).padStart(3, "0")}.json`), JSON.stringify(event.payload, null, 1));
  });

  pi.on("after_provider_response", (event: any) => {
    const headers = event.headers ?? {};
    const interesting = Object.fromEntries(
      Object.entries(headers).filter(([k]) => /ratelimit|retry|limit|remaining|reset|x-generation|openrouter|server-timing/i.test(k)),
    );
    appendFileSync(
      join(OUT, "responses.jsonl"),
      JSON.stringify({ seq, ts: new Date().toISOString(), status: event.status, rate_headers: interesting, all_header_names: Object.keys(headers) }) + "\n",
    );
  });
}
