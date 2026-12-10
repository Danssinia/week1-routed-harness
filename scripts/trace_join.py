#!/usr/bin/env python3
"""Join each task's outcome into its routing trace (Stage 6).

Reads a Harbor job dir (runs/<job>/<trial>/...) and writes traces/<job>/<trial>.jsonl: every record of the plugin's
trace for that trial, each with an added "outcome" object, plus a final record of type "outcome".

Outcome classes (a 429-killed run is NEVER counted as a model failure):
  passed        verifier reward >= 1
  rate_limited  not passed, and the agent's last call ended on a provider rate limit (HTTP 429 / quota)
  provider_error not passed, and the agent's last call ended on another provider error (e.g. HTTP 400/5xx): the run was
                cut short by the provider or the router, not by the model's work; NOT counted as a model failure
  no_trace      not passed, and no routing trace was found (plugin did not load or did not write)
  failed        not passed otherwise (the model's work did not pass the tests)
  error         Harbor recorded an exception for the trial (setup/infra), reward missing

Usage: scripts/trace_join.py runs/<job> [--out traces/<job>]
Only reads runs/ and the trial's own trace; writes only under traces/.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path


def read_jsonl(p: Path) -> list[dict]:
    out = []
    for line in p.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line.startswith("{"):
            try:
                out.append(json.loads(line))
            except json.JSONDecodeError:
                pass
    return out


def trial_dirs(job: Path) -> list[Path]:
    return sorted(d for d in job.iterdir() if d.is_dir() and (d / "result.json").exists())


def trial_traces(trial: Path) -> list[Path]:
    return sorted((trial / "agent" / "routing").glob("*.jsonl")) if (trial / "agent" / "routing").exists() else []


def reward_of(trial: Path) -> float | None:
    p = trial / "verifier" / "reward.txt"
    if p.exists():
        try:
            return float(p.read_text().strip())
        except ValueError:
            return None
    return None


RATE_LIMIT = re.compile(r"\b429\b|RESOURCE_EXHAUSTED|rate.?limit|quota", re.I)


def session_last_error(trial: Path) -> str | None:
    """Fallback without a routing trace: the error of the last assistant message in Pi's own session log, if it failed."""
    last = None
    for p in sorted((trial / "agent" / "pi" / "sessions").glob("*.jsonl")):
        for e in read_jsonl(p):
            m = e.get("message") or {}
            if e.get("type") == "message" and m.get("role") == "assistant":
                last = m
    if last and last.get("stopReason") == "error":
        return str(last.get("errorMessage", "")) or "error"
    return None


def classify(trial: Path, records: list[dict]) -> dict:
    result = json.loads((trial / "result.json").read_text())
    reward = reward_of(trial)
    exc = result.get("exception_info")
    ends = [r for r in records if r.get("type") == "task_end"]
    agent_outcome = ends[-1].get("agent_outcome", {}) if ends else {}
    decisions = [r for r in records if r.get("type") == "decision"]
    last = decisions[-1] if decisions else {}
    rate_limited_end = bool(agent_outcome.get("ended_on_rate_limit")) or bool(last.get("rate_limited"))
    error_end = agent_outcome.get("last_stop_reason") == "error" or last.get("stop_reason") == "error"
    last_error = agent_outcome.get("last_error") or last.get("error")
    if not records:
        last_error = session_last_error(trial)
        error_end = last_error is not None
        rate_limited_end = bool(last_error and RATE_LIMIT.search(last_error))
    if reward is not None and reward >= 1:
        cls = "passed"
    elif reward is None and exc:
        cls = "error"
    elif rate_limited_end:
        cls = "rate_limited"
    elif error_end:
        cls = "provider_error"
    elif not records:
        cls = "no_trace"
    else:
        cls = "failed"
    return {
        "trial": trial.name,
        "task_name": result.get("task_name"),
        "reward": reward,
        "class": cls,
        "passed": cls == "passed",
        "counts_as_model_failure": cls == "failed",
        "rate_limited_end": rate_limited_end,
        "last_error": (str(last_error)[:300] if error_end and last_error else None),
        "exception": (exc or {}).get("exception_type") if isinstance(exc, dict) else (str(exc) if exc else None),
        "started_at": result.get("started_at"),
        "finished_at": result.get("finished_at"),
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("job", type=Path)
    ap.add_argument("--out", type=Path, default=None)
    a = ap.parse_args()
    job: Path = a.job
    out = a.out or Path("traces") / job.name
    out.mkdir(parents=True, exist_ok=True)
    n = 0
    for trial in trial_dirs(job):
        records: list[dict] = []
        for t in trial_traces(trial):
            records.extend(read_jsonl(t))
        outcome = classify(trial, records)
        with (out / f"{trial.name}.jsonl").open("w", encoding="utf-8") as f:
            for r in records:
                f.write(json.dumps({**r, "outcome": outcome}) + "\n")
            f.write(json.dumps({"schema": "routed-trace/1", "type": "outcome", **outcome}) + "\n")
        n += 1
        print(f"{trial.name}: {outcome['class']} (reward {outcome['reward']}), {len(records)} trace records")
    if n == 0:
        print(f"no trials with result.json under {job}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
