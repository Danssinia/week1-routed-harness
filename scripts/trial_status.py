#!/usr/bin/env python3
"""Print the outcome of the newest trial under a Harbor job dir: "<class> <reward> <trial dir>", or "missing - -".
Classes as in trace_join.py: passed | failed | rate_limited | provider_error | no_trace | error. Used by run_all.sh."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from trace_join import classify, read_jsonl  # noqa: E402

job = Path(sys.argv[1])
trials = sorted((p.parent for p in job.glob("*/result.json") if (p.parent / "agent").is_dir()), key=lambda p: p.stat().st_mtime) if job.is_dir() else []
if not trials:
    print("missing - -")
    sys.exit(0)
t = trials[-1]
recs = [r for p in sorted((t / "agent" / "routing").glob("*.jsonl")) for r in read_jsonl(p)] if (t / "agent" / "routing").is_dir() else []
o = classify(t, recs)
print(o["class"], o["reward"] if o["reward"] is not None else "-", t)
