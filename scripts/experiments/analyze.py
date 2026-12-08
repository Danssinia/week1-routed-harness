"""Summarize an RPC-driver experiment: per-call usage (from Pi's session file) and per-request payload probe.

Usage: python3 -I scripts/experiments/analyze.py traces/experiments/<name>  -> prints Markdown tables, writes calls.csv
"""
import csv
import glob
import json
import sys
from pathlib import Path

d = Path(sys.argv[1])
session = sorted(glob.glob(str(d / "sessions" / "*.jsonl")))[-1]

# Driver step markers (prompt turns, model / thinking switches) in time order.
markers = [json.loads(l) for l in open(d / "driver.jsonl")]

rows, turn = [], 0
current_level = None
for line in open(session):
    e = json.loads(line)
    t = e.get("type")
    if t == "thinking_level_change":
        current_level = e.get("thinkingLevel")
    if t == "model_change":
        rows.append({"event": f"model_change -> {e.get('provider')}/{e.get('modelId')}"})
    if t == "thinking_level_change":
        rows.append({"event": f"thinking_level_change -> {current_level}"})
    m = e.get("message") or {}
    if m.get("role") == "user":
        turn += 1
    if m.get("role") == "assistant":
        u = m.get("usage") or {}
        content = m.get("content") or []
        rows.append({
            "turn": turn,
            "time": e.get("timestamp", "")[11:19],
            "model": m.get("model"),
            "input_uncached": u.get("input"),
            "cached": u.get("cacheRead"),
            "prompt_total": (u.get("input") or 0) + (u.get("cacheRead") or 0) + (u.get("cacheWrite") or 0),
            "output": u.get("output"),
            "reasoning": u.get("reasoning"),
            "stop": m.get("stopReason"),
            "thinking_blocks_stored": sum(1 for c in content if c.get("type") == "thinking"),
        })

calls = [r for r in rows if "model" in r]
with open(d / "calls.csv", "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(calls[0].keys()))
    w.writeheader()
    w.writerows(calls)

print("## Calls (from Pi session file)\n")
print("| # | turn | time | model | uncached in | cached | prompt total | out | reasoning | stop | thinking blocks |")
print("|---|---|---|---|---|---|---|---|---|---|---|")
n = 0
for r in rows:
    if "event" in r:
        print(f"| | | | **{r['event']}** | | | | | | | |")
        continue
    n += 1
    print(f"| {n} | {r['turn']} | {r['time']} | {r['model']} | {r['input_uncached']} | {r['cached']} | {r['prompt_total']} | "
          f"{r['output']} | {r['reasoning']} | {r['stop']} | {r['thinking_blocks_stored']} |")

probe = d / "probe" / "requests.jsonl"
if probe.exists():
    reqs = [json.loads(l) for l in open(probe)]
    print("\n## Requests actually sent (payload probe, includes retried attempts)\n")
    print("| seq | time | payload model | msgs | shared prefix msgs vs prev | system same | tools same | thinkingConfig / reasoning | thought parts | thoughtSignatures | bytes |")
    print("|---|---|---|---|---|---|---|---|---|---|---|")
    prev = None
    for r in reqs:
        if prev:
            shared = 0
            for a, b in zip(prev["message_hashes"], r["message_hashes"]):
                if a != b:
                    break
                shared += 1
            same_sys = r["system_hash"] == prev["system_hash"]
            same_tools = r["tools_hash"] == prev["tools_hash"]
        else:
            shared, same_sys, same_tools = "-", "-", "-"
        print(f"| {r['seq']} | {r['ts'][11:19]} | {r['model'] or r['pi_model']} | {r['n_messages']} | {shared}/{len(prev['message_hashes']) if prev else '-'} | "
              f"{same_sys} | {same_tools} | {json.dumps(r['thinking_config'])} | {r['thought_parts']} | {r['thought_signatures']} | {r['payload_bytes']} |")
        prev = r

resp = d / "probe" / "responses.jsonl"
if resp.exists():
    print("\n## Responses (status + rate-limit headers)\n")
    for l in open(resp):
        r = json.loads(l)
        print(f"- seq {r['seq']} status {r['status']} rate headers {json.dumps(r['rate_headers'])}")
