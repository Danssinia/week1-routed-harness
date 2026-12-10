#!/usr/bin/env python3
"""Hand-check results.py figures for a run against files the plugin did NOT write: Pi's session log
(agent/pi/sessions/*.jsonl), Harbor's result.json and the verifier's reward.txt. Prices: plugin/routed/policy.yaml.
Usage: scripts/handcheck_run.py runs/<...>/<JOB>"""
import json, statistics, sys
from datetime import datetime
from pathlib import Path

PRICES = {  # USD per 1M tokens (input, cached_input, output), as in policy.yaml 1.1.0
    "nvidia/nemotron-3-ultra-550b-a55b": (0.60, 0.12, 2.40),
    "nvidia/nemotron-3.5-lightning-30b-a3b": (0.05, 0.01, 0.20),
    "gemini-3.5-flash-lite": (0.30, 0.03, 2.50),
}
run = Path(sys.argv[1])
for res in sorted(run.rglob("result.json")):
    t = res.parent
    if not (t / "agent").is_dir():
        continue
    r = json.loads(res.read_text())
    reward = (t / "verifier" / "reward.txt").read_text().strip() if (t / "verifier" / "reward.txt").exists() else None
    calls = []
    for s in sorted((t / "agent" / "pi" / "sessions").glob("*.jsonl")):
        for line in s.read_text().splitlines():
            e = json.loads(line)
            m = e.get("message") or {}
            if e.get("type") == "message" and m.get("role") == "assistant":
                calls.append(m)
    ok = [m for m in calls if m.get("stopReason") not in ("error", "aborted")]
    tin = sum((m["usage"].get("input", 0) + m["usage"].get("cacheWrite", 0)) for m in calls)
    tc = sum(m["usage"].get("cacheRead", 0) for m in calls)
    tout = sum(m["usage"].get("output", 0) for m in calls)
    split = [0.0, 0.0, 0.0]
    for m in calls:
        p = PRICES[m["model"]]; u = m["usage"]
        split[0] += (u.get("input", 0) + u.get("cacheWrite", 0)) * p[0] / 1e6
        split[1] += u.get("cacheRead", 0) * p[1] / 1e6
        split[2] += u.get("output", 0) * p[2] / 1e6
    lat = [m["durationMs"] / 1000 for m in ok if m.get("durationMs") is not None]
    models = {}
    for m in calls:
        models[m["model"]] = models.get(m["model"], 0) + 1
    switches = sum(1 for a, b in zip(calls, calls[1:]) if a["model"] != b["model"])
    wall = (datetime.fromisoformat(r["finished_at"].replace("Z", "+00:00")) - datetime.fromisoformat(r["started_at"].replace("Z", "+00:00"))).total_seconds()
    ae = r.get("agent_execution") or {}
    agent_s = None
    if ae.get("started_at") and ae.get("finished_at"):
        agent_s = (datetime.fromisoformat(ae["finished_at"].replace("Z", "+00:00")) - datetime.fromisoformat(ae["started_at"].replace("Z", "+00:00"))).total_seconds()
    errs = [(i + 1, (m.get("errorMessage") or "")[:90]) for i, m in enumerate(calls) if m.get("stopReason") == "error"]
    print(json.dumps({
        "trial": t.name, "reward": reward, "calls(session)": len(calls), "models": models, "model_switches(session)": switches,
        "tokens uncached/cached/out": [tin, tc, tout], "cache_hit_rate": round(tc / (tin + tc), 4) if tin + tc else None,
        "list_usd uncached/cached/out": [round(x, 8) for x in split], "list_usd_total": round(sum(split), 8),
        "median_latency_s(ok calls)": statistics.median(lat) if lat else None, "n_lat": len(lat),
        "wall_clock_s(result.json)": wall, "agent_execution_s": agent_s,
        "harbor n_input/n_cache/n_output": [(r.get("agent_result") or {}).get(k) for k in ("n_input_tokens", "n_cache_tokens", "n_output_tokens")],
        "errors": errs,
    }, indent=1))
