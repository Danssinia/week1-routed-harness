#!/usr/bin/env python3
"""Friday budget: project wall-clock time and NVIDIA / Groq calls for N tasks x 3 configs at several turn caps and
concurrency 1 / 2, from MEASURED tuning runs only (runs/tuning/<config>-*/: result.json timings, Pi session logs,
routing traces). Nothing here is assumed except the projection model, which is stated in the output:

  per task   = overhead + calls x seconds_per_call         (overhead = trial wall clock - agent execution)
  calls      = cap + 1 (worst case: the task uses its whole turn budget; 4 of the 5 completed tuning runs did)
  per config = tasks x per task + (tasks - 1) x TASK_GAP_S (run_config.sh sleeps between tasks)
  conc 2     = conc 1 / 2 (ideal; ignores provider-side slowdowns)
  Groq       = Best calls x (measured share of decision points) x (measured tokens per decision)

Usage: scripts/friday_budget.py [--tasks 10] [--caps 50 75 100] [--gap 60] runs/tuning/<run>...
"""
from __future__ import annotations

import argparse
import json
import statistics
from datetime import datetime
from pathlib import Path


def ts(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def trial_stats(run: Path) -> list[dict]:
    out = []
    for res in sorted(run.rglob("result.json")):
        t = res.parent
        if not (t / "agent").is_dir():
            continue
        r = json.loads(res.read_text())
        ae = r.get("agent_execution") or {}
        if not (ae.get("started_at") and ae.get("finished_at")):
            continue
        agent_s = (ts(ae["finished_at"]) - ts(ae["started_at"])).total_seconds()
        wall = (ts(r["finished_at"]) - ts(r["started_at"])).total_seconds()
        models: dict[str, int] = {}
        calls = 0
        for s in (t / "agent" / "pi" / "sessions").glob("*.jsonl"):
            for line in s.read_text().splitlines():
                e = json.loads(line)
                m = e.get("message") or {}
                if e.get("type") == "message" and m.get("role") == "assistant":
                    calls += 1
                    models[m.get("model")] = models.get(m.get("model"), 0) + 1
        dps = decisions = 0
        groq_tokens: list[int] = []
        for tr in (t / "agent" / "routing").glob("*.jsonl"):
            for line in tr.read_text().splitlines():
                rec = json.loads(line)
                if rec.get("type") != "decision":
                    continue
                decisions += 1
                d = rec.get("decision") or {}
                actual = d.get("engine_actual") or ""
                if actual.startswith("llm:") or (d.get("engine") == "llm" and not actual and rec.get("from_rung")):
                    dps += 1
                for u in d.get("engine_usage") or []:
                    if u.get("total_tokens"):
                        groq_tokens.append(u["total_tokens"])
        out.append({"trial": t.name, "agent_s": agent_s, "wall_s": wall, "calls": calls, "models": models, "llm_decisions": dps, "decisions": decisions, "groq_tokens": groq_tokens})
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("runs", nargs="+", type=Path)
    ap.add_argument("--tasks", type=int, default=10)
    ap.add_argument("--caps", type=int, nargs="+", default=[50, 75, 100])
    ap.add_argument("--gap", type=int, default=60)
    ap.add_argument("--groq-tokens-per-decision", type=float, default=None, help="override; default: measured in traces")
    ap.add_argument("--groq-share", type=float, default=None, help="share of Best calls that consult Groq (override; 0 = rules engine)")
    a = ap.parse_args()

    by_cfg: dict[str, list[dict]] = {}
    for r in a.runs:
        cfg = r.name.split("-")[0]  # A / B / Best
        by_cfg.setdefault(cfg, []).extend(trial_stats(r))

    print("## Measured (tuning runs)\n")
    print("| Config | Trials | Calls/trial | s per call (agent time / calls) | Overhead s (wall - agent) | Model share |")
    print("|---|---|---|---|---|---|")
    meas = {}
    for cfg, ts_ in sorted(by_cfg.items()):
        spc = statistics.mean(x["agent_s"] / x["calls"] for x in ts_)
        ovh = statistics.mean(x["wall_s"] - x["agent_s"] for x in ts_)
        tot = {}
        for x in ts_:
            for m, n in x["models"].items():
                tot[m] = tot.get(m, 0) + n
        allc = sum(tot.values())
        share = {m.split("/")[-1]: round(n / allc, 3) for m, n in tot.items()}
        dp = sum(x["llm_decisions"] for x in ts_) / max(1, sum(x["decisions"] for x in ts_))
        toks = [t for x in ts_ for t in x["groq_tokens"]]
        meas[cfg] = {"spc": spc, "ovh": ovh, "share": {m: n / allc for m, n in tot.items()}, "dp": dp, "groq_tok": statistics.mean(toks) if toks else None}
        print(f"| {cfg} | {len(ts_)} | {', '.join(str(x['calls']) for x in ts_)} | {spc:.2f} | {ovh:.0f} | {share} |")
    if a.groq_share is not None and "Best" in meas:
        meas["Best"]["dp"] = a.groq_share
    best_dp = meas.get("Best", {}).get("dp")
    tok = a.groq_tokens_per_decision or meas.get("Best", {}).get("groq_tok")
    print(f"\nBest: share of calls where the Groq engine was consulted: {best_dp:.2f}; Groq tokens per consultation: {tok}\n")

    print(f"## Projection: {a.tasks} tasks x {len(by_cfg)} configs, worst case calls = cap + 1, gap {a.gap} s\n")
    print("| Cap | Config | Hours conc 1 | NVIDIA calls | Ultra calls | Lightning calls | Gemini calls | Groq decisions | Groq tokens |")
    print("|---|---|---|---|---|---|---|---|---|")
    for cap in a.caps:
        tot_h = 0.0
        tot = {"nv": 0, "ultra": 0, "light": 0, "gem": 0, "gd": 0, "gt": 0}
        for cfg, m in sorted(meas.items()):
            calls = (cap + 1) * a.tasks
            hours = (a.tasks * (m["ovh"] + (cap + 1) * m["spc"]) + (a.tasks - 1) * a.gap) / 3600
            tot_h += hours
            ultra = sum(v for k, v in m["share"].items() if "ultra" in k) * calls
            light = sum(v for k, v in m["share"].items() if "lightning" in k) * calls
            gem = sum(v for k, v in m["share"].items() if "gemini" in k) * calls
            gd = calls * m["dp"] if cfg == "Best" else 0
            gt = gd * (tok or 0)
            for k, v in (("nv", ultra + light), ("ultra", ultra), ("light", light), ("gem", gem), ("gd", gd), ("gt", gt)):
                tot[k] += v
            print(f"| {cap} | {cfg} | {hours:.2f} | {ultra + light:.0f} | {ultra:.0f} | {light:.0f} | {gem:.0f} | {gd:.0f} | {gt:.0f} |")
        print(f"| **{cap}** | **all** | **{tot_h:.2f} (conc 2 ideal: {tot_h / 2:.2f})** | {tot['nv']:.0f} | {tot['ultra']:.0f} | {tot['light']:.0f} | {tot['gem']:.0f} | {tot['gd']:.0f} | {tot['gt']:.0f} |")


if __name__ == "__main__":
    main()
