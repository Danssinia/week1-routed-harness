"""trace_join.py and results.py on synthetic Harbor job folders (no runs are started)."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import results  # noqa: E402
import trace_join  # noqa: E402

RESULT = {"task_name": "swe-rebench/x__y-1", "exception_info": None,
          "started_at": "2026-12-10T10:00:00Z", "finished_at": "2026-12-10T10:05:00Z"}


def trial(root: Path, name: str, reward, records, result=None):
    result = {**RESULT, "task_name": f"swe-rebench/{name}__t-1", **(result or {})}
    t = root / name
    (t / "agent" / "routing").mkdir(parents=True)
    (t / "verifier").mkdir()
    (t / "result.json").write_text(json.dumps(result))
    if reward is not None:
        (t / "verifier" / "reward.txt").write_text(str(reward))
    (t / "agent" / "routing" / "s.jsonl").write_text("".join(json.dumps(r) + "\n" for r in records))
    return t


def dec(i, inp, cached, out, lat, switched=False, rl=False, stop="stop"):
    return {"type": "decision", "call_index": i, "usage": {"input": inp, "cached": cached, "cache_write": 0, "output": out},
            "latency_s": lat, "stop_reason": stop, "rate_limited": rl, "decision": {"switched": switched}}


def end(uncached, cached, out, rl=False):
    return {"type": "task_end", "receipt": {"cost_paid_usd": 0, "cost_list_usd": uncached + cached + out,
            "cost_list_split_usd": {"uncached_input": uncached, "cached_input": cached, "output": out}},
            "agent_outcome": {"ended_on_rate_limit": rl}}


class TestScripts(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.job = self.tmp / "Best-1" / "sub"
        self.job.mkdir(parents=True)
        trial(self.job, "pass", 1, [{"type": "plugin_loaded", "pi_version": "1.7.0"}, dec(1, 1000, 0, 100, 2.0),
                                    dec(2, 200, 1000, 50, 4.0, switched=True), end(0.002, 0.0001, 0.001)])
        trial(self.job, "fail", 0, [dec(1, 1000, 0, 100, 6.0), end(0.001, 0.0, 0.0005)])
        trial(self.job, "ratelimited", 0, [dec(1, 1000, 0, 0, 1.0, rl=True, stop="error"), end(0.0005, 0, 0, rl=True)])
        trial(self.job, "broken", None, [], result={"exception_info": {"exception_type": "AgentSetupError"}})
        bad = dec(2, 0, 0, 0, 1.7, switched=True, stop="error")
        bad["error"] = "400 Function call is missing a thought_signature"
        bad["http_statuses"] = [400]  # as in the real run: the request reached Google
        aborted = dec(3, 0, 0, 0, 0.0, switched=True, stop="aborted")
        aborted["http_statuses"] = []
        trial(self.job, "capped", 1, [dec(1, 100, 0, 1, 1.0), aborted, end(0, 0, 0)])
        trial(self.job, "provider400", 0, [dec(1, 1000, 0, 10, 1.0), bad,
              {**end(0.0001, 0, 0), "agent_outcome": {"last_stop_reason": "error", "last_error": "400 ...", "ended_on_rate_limit": False}}])

    def test_classes(self):
        cls = {t.name: trace_join.classify(t, [r for p in (t / "agent" / "routing").glob("*.jsonl") for r in trace_join.read_jsonl(p)])["class"]
               for t in trace_join.trial_dirs(self.job)}
        self.assertEqual(cls, {"pass": "passed", "fail": "failed", "ratelimited": "rate_limited", "broken": "error", "provider400": "provider_error", "capped": "passed"})

    def test_results(self):
        s = results.summarize(self.tmp / "Best-1")
        self.assertEqual((s["tasks_total"], s["tasks_passed"], s["tasks_failed_model"], s["tasks_rate_limited"], s["tasks_provider_error"]), (6, 2, 1, 1, 1))
        self.assertAlmostEqual(s["cost_total_list_usd"], 0.002 + 0.0001 + 0.001 + 0.001 + 0.0005 + 0.0005 + 0.0001)
        self.assertAlmostEqual(s["cost_per_passed_task_list_usd"], s["cost_total_list_usd"] / 2)
        self.assertAlmostEqual(s["cost_per_passed_task_list_split_usd"]["cached_input"], 0.0001 / 2)
        self.assertAlmostEqual(s["cache_hit_rate"], 1000 / (1000 + 200 + 1000 + 1000 + 1000 + 1000 + 100))
        self.assertEqual(s["median_latency_per_llm_call_s"], 2.0)  # 2, 4, 6, 1.0, 1.0; error/aborted calls excluded
        self.assertEqual(s["switches_total"], 2)  # the switch aborted before sending does not count
        self.assertEqual(s["switch_decisions_total"], 3)
        self.assertEqual(s["wall_clock_per_task_s"]["median"], 300.0)
        self.assertEqual(s["cost_per_passed_task_paid_usd"], 0)

    def test_join_writes_outcome_into_every_record(self):
        out = self.tmp / "joined"
        subprocess.run([sys.executable, str(ROOT / "scripts" / "trace_join.py"), str(self.job), "--out", str(out)], check=True, capture_output=True)
        recs = trace_join.read_jsonl(out / "ratelimited.jsonl")
        self.assertTrue(all("outcome" in r for r in recs[:-1]))
        self.assertEqual(recs[-1]["type"], "outcome")
        self.assertFalse(recs[-1]["counts_as_model_failure"])


if __name__ == "__main__":
    unittest.main()


class TestLatestAttempt(unittest.TestCase):
    def test_retried_task_counts_once(self):
        tmp = Path(tempfile.mkdtemp())
        job = tmp / "Best"
        first = {"task_name": "swe-rebench/same__t-1", "finished_at": "2026-12-12T10:00:00Z"}
        retry = {"task_name": "swe-rebench/same__t-1", "finished_at": "2026-12-12T11:00:00Z"}
        bad = dec(1, 100, 0, 0, 1.0, stop="error"); bad["error"] = "400"; bad["http_statuses"] = [400]
        trial(job / "same__t-1", "a1", 0, [bad, {**end(0.001, 0, 0), "agent_outcome": {"last_stop_reason": "error", "last_error": "400", "ended_on_rate_limit": False}}], result=first)
        trial(job / "same__t-1__retry1", "a2", 1, [dec(1, 100, 0, 5, 1.0), end(0.002, 0, 0)], result=retry)
        s = results.summarize(job)
        self.assertEqual((s["tasks_total"], s["tasks_passed"], s["tasks_provider_error"], s["superseded_attempts"]), (1, 1, 0, 1))
        self.assertAlmostEqual(s["cost_total_list_usd"], 0.002)
