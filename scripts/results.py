#!/usr/bin/env python3
"""Results for one or more configuration runs, computed ONLY from runs/ and traces/.

    scripts/results.py runs/<JOB> [runs/<JOB2> ...] [--json out.json]

Per run (runs/<JOB>, as written by scripts/run_config.sh; any folder below it holding Harbor trial dirs works):
  tasks passed / total            verifier reward >= 1 (runs/.../verifier/reward.txt)
  rate-limited tasks              ended on a 429 / quota error: reported separately, NOT counted as model failures
  provider-error tasks            ended on another provider error (e.g. HTTP 400): reported separately, NOT model failures
  cost per passed task            paid ($0 on free tiers) and list-price estimate, split into cached input /
                                  uncached input / output; = total over all tasks / tasks passed
  cache hit rate                  cached input / all input tokens, provider-reported, all calls incl. sub-tasks
  median latency per LLM call     successful level-1 calls, from the trace (`latency_s`)
  wall-clock per task             Harbor trial started_at -> finished_at (result.json); median and mean
  one result per task             a retried task (run_all.sh) counts once: its latest attempt
  switches                        level-1 switches whose request reached the provider (HTTP status or tokens);
                                  switch decisions that were never sent (e.g. aborted by the turn cap) listed apart

Every figure comes from a file under runs/ or traces/; a figure that has no source is printed as "n/a".
Traces are read from traces/<JOB>/<sub>/<trial>.jsonl (joined by trace_join.py) when present, else from the trial's
own agent/routing/*.jsonl.
"""
from __future__ import annotations

import argparse
import json
import statistics
import sys
from datetime import datetime
from pathlib import Path


def read_jsonl(p: Path) -> list[dict]:
    out = []
    for line in p.read_text(encoding="utf-8").splitlines():
        if line.startswith("{"):
            try:
                out.append(json.loads(line))
            except json.JSONDecodeError:
                pass
    return out


def find_trials(run: Path) -> list[Path]:
    return sorted(p.parent for p in run.rglob("result.json") if (p.parent / "agent").is_dir())


def traces_root_for(run: Path) -> Path:
    """runs/<a>/<b> -> traces/<a>/<b> (the layout run_config.sh writes); otherwise traces/<run name>."""
    parts = run.resolve().parts
    if "runs" in parts:
        i = len(parts) - 1 - parts[::-1].index("runs")
        return Path(*parts[:i], "traces", *parts[i + 1 :])
    return Path("traces") / run.name


def trace_records(run: Path, trial: Path) -> list[dict]:
    rel = trial.parent.relative_to(run) if trial.parent != run else Path()
    joined = traces_root_for(run) / rel / f"{trial.name}.jsonl"
    if joined.exists():
        return [r for r in read_jsonl(joined) if r.get("type") != "outcome"]
    recs: list[dict] = []
    for p in sorted((trial / "agent" / "routing").glob("*.jsonl")):
        recs.extend(read_jsonl(p))
    return recs


def iso(s: str | None) -> datetime | None:
    if not s:
        return None
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None


def summarize(run: Path) -> dict:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from trace_join import classify  # same outcome rules as the joined traces

    trials = find_trials(run)
    # One result per task: when run_all.sh retried a task, only its latest attempt counts.
    latest: dict[str, tuple[str, Path]] = {}
    for t in trials:
        r = json.loads((t / "result.json").read_text())
        key = r.get("task_name") or t.name
        fin = r.get("finished_at") or ""
        if key not in latest or fin > latest[key][0]:
            latest[key] = (fin, t)
    superseded = len(trials) - len(latest)
    trials = sorted(t for _, t in latest.values())
    per_task = []
    split = {"uncached_input": 0.0, "cached_input": 0.0, "output": 0.0}
    paid = 0.0
    tok_in = tok_cached = 0
    latencies: list[float] = []
    walls: list[float] = []
    switches = 0
    switch_decisions = 0
    missing_receipt = 0
    for t in trials:
        recs = trace_records(run, t)
        oc = classify(t, recs)
        decisions = [r for r in recs if r.get("type") == "decision"]
        subtasks = [r for r in recs if r.get("type") == "subtask"]
        ends = [r for r in recs if r.get("type") == "task_end"]
        loaded = [r for r in recs if r.get("type") == "plugin_loaded"]
        if ends:
            rc = ends[-1]["receipt"]
            for k in split:
                split[k] += rc["cost_list_split_usd"][k]
            paid += rc["cost_paid_usd"]
        else:
            missing_receipt += 1
        for r in decisions + subtasks:
            u = r.get("usage") or {}
            tok_in += (u.get("input") or 0) + (u.get("cache_write") or 0)
            tok_cached += u.get("cached") or 0
        for r in decisions:
            if r.get("latency_s") is not None and r.get("stop_reason") not in ("error", "aborted"):
                latencies.append(float(r["latency_s"]))
        # A switch counts only if its request reached the provider (an HTTP status or reported tokens); a request
        # aborted before sending (e.g. by the turn cap) is a switch decision, not a switch.
        def reached(r):
            u = r.get("usage") or {}
            return bool(r.get("http_statuses")) or (u.get("input") or 0) + (u.get("cached") or 0) + (u.get("output") or 0) > 0
        sw_dec = [r for r in decisions if (r.get("decision") or {}).get("switched")]
        n_sw = sum(1 for r in sw_dec if reached(r))
        switches += n_sw
        switch_decisions += len(sw_dec)
        a, b = iso(oc["started_at"]), iso(oc["finished_at"])
        wall = (b - a).total_seconds() if a and b else None
        if wall is not None:
            walls.append(wall)
        per_task.append(
            {
                "trial": t.name,
                "task": oc["task_name"],
                "class": oc["class"],
                "reward": oc["reward"],
                "llm_calls": len(decisions),
                "subtasks": len(subtasks),
                "switches": n_sw,
                "plugin_loaded": bool(loaded),
                "pi_version": loaded[0].get("pi_version") if loaded else None,
                "wall_clock_s": wall,
                "list_usd": ends[-1]["receipt"]["cost_list_usd"] if ends else None,
            }
        )
    passed = sum(1 for x in per_task if x["class"] == "passed")
    total_list = sum(split.values())
    per_pass = (lambda v: v / passed) if passed else (lambda v: None)
    return {
        "run": str(run),
        "tasks_total": len(per_task),
        "tasks_passed": passed,
        "tasks_failed_model": sum(1 for x in per_task if x["class"] == "failed"),
        "tasks_rate_limited": sum(1 for x in per_task if x["class"] == "rate_limited"),
        "tasks_provider_error": sum(1 for x in per_task if x["class"] == "provider_error"),
        "tasks_error_or_no_trace": sum(1 for x in per_task if x["class"] in ("error", "no_trace")),
        "tasks_missing_receipt": missing_receipt,
        "superseded_attempts": superseded,
        "cost_total_paid_usd": paid,
        "cost_total_list_usd": total_list,
        "cost_total_list_split_usd": split,
        "cost_per_passed_task_paid_usd": per_pass(paid),
        "cost_per_passed_task_list_usd": per_pass(total_list),
        "cost_per_passed_task_list_split_usd": {k: per_pass(v) for k, v in split.items()},
        "cache_hit_rate": tok_cached / (tok_in + tok_cached) if tok_in + tok_cached else None,
        "median_latency_per_llm_call_s": statistics.median(latencies) if latencies else None,
        "llm_calls_with_latency": len(latencies),
        "wall_clock_per_task_s": {"median": statistics.median(walls), "mean": statistics.fmean(walls)} if walls else None,
        "switches_total": switches,
        "switch_decisions_total": switch_decisions,
        "tasks": per_task,
    }


def fmt(v, kind="num"):
    if v is None:
        return "n/a"
    if kind == "usd":
        return f"${v:.4f}"
    if kind == "pct":
        return f"{100 * v:.1f}%"
    if kind == "s":
        return f"{v:.1f} s"
    return str(v)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("runs", nargs="+", type=Path)
    ap.add_argument("--json", type=Path)
    a = ap.parse_args()
    out = [summarize(r) for r in a.runs]
    for s in out:
        sp = s["cost_per_passed_task_list_split_usd"]
        print(f"## {s['run']}")
        print(f"- tasks passed / total: {s['tasks_passed']} / {s['tasks_total']}"
              f" (model failures {s['tasks_failed_model']}, rate-limited {s['tasks_rate_limited']}, provider errors {s['tasks_provider_error']}, error/no trace {s['tasks_error_or_no_trace']})")
        print(f"- cost per passed task, paid: {fmt(s['cost_per_passed_task_paid_usd'], 'usd')}")
        print(f"- cost per passed task, list-price estimate: {fmt(s['cost_per_passed_task_list_usd'], 'usd')}"
              f" = cached in {fmt(sp['cached_input'], 'usd')} + uncached in {fmt(sp['uncached_input'], 'usd')} + out {fmt(sp['output'], 'usd')}")
        print(f"- cache hit rate: {fmt(s['cache_hit_rate'], 'pct')}")
        print(f"- median latency per LLM call: {fmt(s['median_latency_per_llm_call_s'], 's')} (n={s['llm_calls_with_latency']})")
        w = s["wall_clock_per_task_s"]
        print(f"- wall-clock per task: median {fmt(w and w['median'], 's')}, mean {fmt(w and w['mean'], 's')}")
        print(f"- switches: {s['switches_total']} (switch decisions incl. requests never sent: {s['switch_decisions_total']})")
        if s["superseded_attempts"]:
            print(f"- note: {s['superseded_attempts']} earlier attempt(s) of retried tasks are not counted (latest attempt per task)")
        if s["tasks_missing_receipt"]:
            print(f"- note: {s['tasks_missing_receipt']} task(s) have no receipt; their cost is missing from the totals")
        print()
    if a.json:
        a.json.write_text(json.dumps(out, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
