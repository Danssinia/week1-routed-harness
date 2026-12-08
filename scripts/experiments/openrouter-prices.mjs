for (const id of ["nvidia/nemotron-3-ultra-550b-a55b", "nvidia/nemotron-3.5-lightning"]) {
  const r = await fetch(`https://openrouter.ai/api/v1/models/${id}/endpoints`);
  const j = await r.json();
  console.log("==", id, "status", r.status, "name", j.data?.name);
  for (const e of j.data?.endpoints ?? []) console.log(" ", e.provider_name, e.tag ?? "", "prompt/token", e.pricing?.prompt, "completion/token", e.pricing?.completion, "cache_read", e.pricing?.input_cache_read ?? "-");
}
