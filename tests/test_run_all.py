"""run_all.sh: per-task interleaving (B, A, Best for each id), resume, one retry for provider errors / rate limits,
ledger, progress summary, code freeze (final-runs-vN tag). Uses a stand-in for
run_config.sh (RUN_CONFIG) that fakes Harbor trial folders; nothing is run, no network."""
import json
import os
import shutil
import subprocess
import tempfile
import textwrap
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

STUB = textwrap.dedent(r'''
    #!/usr/bin/env python3
    import json, os, sys, time
    from pathlib import Path
    cfg, ids_file = sys.argv[1], sys.argv[2]
    tid = Path(ids_file).read_text().strip()
    suf = os.environ.get("ATTEMPT_SUFFIX", "")
    assert os.environ["ALLOW_HELDOUT"] == "1" and os.environ["JOB"] == cfg
    with open(os.environ["STUB_LOG"], "a") as f: f.write(f"{cfg} {tid}{suf} cap={os.environ['TURN_CAP']}\n")
    if os.environ.get("STUB_EDIT_CODE"): Path(os.environ["STUB_EDIT_CODE"]).write_text("edited mid-run\n")
    outcome = {"ok__a-1": "pass", "flaky__b-2": "provider_error" if not suf else "pass", "bad__c-3": "fail", "dead__d-4": "rate_limited"}[tid]
    t = Path(os.environ["RUNS_ROOT"]) / os.environ["JOB"] / f"{tid}{suf}" / f"{tid}__X"
    (t / "agent" / "routing").mkdir(parents=True); (t / "verifier").mkdir()
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    (t / "result.json").write_text(json.dumps({"task_name": f"swe-rebench/{tid}", "exception_info": None, "started_at": now, "finished_at": now}))
    (t / "verifier" / "reward.txt").write_text("1" if outcome == "pass" else "0")
    stop = "error" if outcome in ("provider_error", "rate_limited") else "stop"
    err = {"provider_error": "400 bad", "rate_limited": "429 quota"}.get(outcome)
    recs = [{"type": "decision", "call_index": 1, "usage": {"input": 10, "cached": 0, "cache_write": 0, "output": 1}, "latency_s": 1, "stop_reason": stop, "rate_limited": outcome == "rate_limited", "http_statuses": [400 if outcome == "provider_error" else 429 if outcome == "rate_limited" else 200], "decision": {"switched": False}},
            {"type": "task_end", "receipt": {"cost_paid_usd": 0, "cost_list_usd": 0.001, "cost_list_split_usd": {"uncached_input": 0.001, "cached_input": 0, "output": 0}},
             "agent_outcome": {"last_stop_reason": stop, "last_error": err, "ended_on_rate_limit": outcome == "rate_limited"}}]
    (t / "agent" / "routing" / "t.jsonl").write_text("".join(json.dumps(r) + "\n" for r in recs))
''').lstrip()


class TestRunAll(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.stub = self.tmp / "stub_run_config.py"
        self.stub.write_text(STUB)
        self.stub.chmod(0o755)
        self.ids = self.tmp / "ids.txt"
        self.ids.write_text("ok__a-1\nflaky__b-2\nbad__c-3\n# comment\ndead__d-4\n")
        self.log = self.tmp / "calls.log"
        self.final = self.tmp / "final"
        self.env = {**os.environ, "RUN_CONFIG": str(self.stub), "FINAL_ROOT": str(self.final), "STUB_LOG": str(self.log),
                    "TASK_GAP_S": "0", "CONFIGS": "B A Best", "TURN_CAP": "75"}

    def run_all(self, *args):
        return subprocess.run(["bash", str(ROOT / "scripts" / "run_all.sh"), *args], env=self.env, cwd=ROOT, capture_output=True, text=True)

    def test_retry_ledger_resume_status(self):
        r = self.run_all(str(self.ids))
        self.assertEqual(r.returncode, 0, r.stderr)
        calls = self.log.read_text().split("\n")[:-1]
        # interleaved per task: B, A, Best for each id in file order; a retry follows its first attempt directly
        # (4 first attempts per config + retries for the provider error and the rate limit, not for pass/fail)
        expected = []
        for t in ("ok__a-1", "flaky__b-2", "bad__c-3", "dead__d-4"):
            for c in ("B", "A", "Best"):
                expected.append(f"{c} {t} cap=75")
                if t in ("flaky__b-2", "dead__d-4"):
                    expected.append(f"{c} {t}__retry1 cap=75")
        self.assertEqual(calls, expected)
        ledger = [l.split("\t") for l in (self.final / "LEDGER.tsv").read_text().splitlines()[1:]]
        self.assertEqual(len(ledger), 18)
        retried = [(l[1], l[2], l[4], l[9]) for l in ledger if l[3] == "2"]
        self.assertIn(("B", "flaky__b-2", "passed", "retry after provider_error"), retried)
        self.assertIn(("B", "dead__d-4", "rate_limited", "retry after rate_limited"), retried)
        progress = (self.final / "PROGRESS.md").read_text()
        self.assertIn("| B | 4/4 | 2 | 1 | 1 | 0 | 0 | 2 | 0 |", progress)
        # resume: nothing runs again
        n = len(calls)
        r2 = self.run_all(str(self.ids))
        self.assertEqual(r2.returncode, 0, r2.stderr)
        self.assertEqual(len(self.log.read_text().split("\n")[:-1]), n)
        self.assertIn("skip B ok__a-1", r2.stdout)
        # status command
        st = self.run_all("--status", str(self.ids))
        self.assertIn("| Best | 4/4 |", st.stdout)
        self.assertIn("| A | 4/4 | 2 | 1 | 1 | 0 | 0 | 2 | 0 |", st.stdout)


class TestIdParsing(unittest.TestCase):
    def test_heldout_md_keeps_interface_suffix(self):
        d = Path(tempfile.mkdtemp())
        (d / "scripts").mkdir()
        shutil.copy(ROOT / "scripts" / "run_all.sh", d / "scripts" / "run_all.sh")
        (d / "HELDOUT.md").write_text(
            "1. own__repo-330_interface: https://hub.example/tasks/swe-rebench/own__repo-330_interface\n"
            "2. other-org__other-2646: https://hub.example/tasks/swe-rebench/other-org__other-2646\n")
        r = subprocess.run(["bash", "scripts/run_all.sh", "--ids"], cwd=d, capture_output=True, text=True,
                           env={**os.environ, "FINAL_ROOT": str(d / "out")})
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.split(), ["own__repo-330_interface", "other-org__other-2646"])

    def test_ids_file_wins_and_is_kept_verbatim(self):
        r = subprocess.run(["bash", str(ROOT / "scripts" / "run_all.sh"), "--ids"], cwd=ROOT, capture_output=True,
                           text=True, env={**os.environ, "FINAL_ROOT": tempfile.mkdtemp()})
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.split(), (ROOT / "config" / "heldout_ids.txt").read_text().split())


class TestCodeFreeze(unittest.TestCase):
    """runs/final only: no start without a final-runs-vN tag on HEAD and clean code; stop if code changes mid-batch."""

    def setUp(self):
        self.repo = Path(tempfile.mkdtemp())
        (self.repo / "scripts").mkdir()
        for f in ("run_all.sh", "trial_status.py", "trace_join.py"):
            shutil.copy(ROOT / "scripts" / f, self.repo / "scripts" / f)
        (self.repo / "code.txt").write_text("v1\n")
        stub = self.repo / "stub.py"
        stub.write_text(STUB)
        stub.chmod(0o755)
        (self.repo / "ids.txt").write_text("ok__a-1\nbad__c-3\n")
        g = lambda *a: subprocess.run(["git", *a], cwd=self.repo, check=True, capture_output=True)
        self.git = g
        g("init", "-q"); g("-c", "user.name=t", "-c", "user.email=t@t", "add", ".")
        g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init")
        self.log = self.repo / "calls.log"
        self.env = {**os.environ, "RUN_CONFIG": str(stub), "STUB_LOG": str(self.log), "TASK_GAP_S": "0",
                    "CONFIGS": "B A Best"}
        self.env.pop("FINAL_ROOT", None)

    def run_all(self, **extra):
        return subprocess.run(["bash", "scripts/run_all.sh", "ids.txt"], cwd=self.repo, env={**self.env, **extra},
                              capture_output=True, text=True)

    def test_refuses_without_tag(self):
        r = self.run_all()
        self.assertEqual(r.returncode, 4)
        self.assertIn("final-runs-v1", r.stderr)
        self.assertFalse(self.log.exists())

    def test_refuses_dirty_code(self):
        self.git("tag", "final-runs-v1")
        (self.repo / "code.txt").write_text("changed\n")
        r = self.run_all()
        self.assertEqual(r.returncode, 4)
        self.assertIn("code freeze", r.stderr)

    def test_records_tag_and_stops_on_mid_run_edit(self):
        self.git("tag", "final-runs-v1")
        r = self.run_all(STUB_EDIT_CODE=str(self.repo / "code.txt"))
        self.assertEqual(r.returncode, 5, r.stderr)
        self.assertIn("STOP: code changed", r.stderr)
        self.assertEqual(self.log.read_text().splitlines(), ["B ok__a-1 cap=75"])   # nothing after the edit
        readme = (self.repo / "runs" / "final" / "README.md").read_text()
        self.assertRegex(readme, r"\| final-runs-v1 \| [0-9a-f]{12} \| 75 \| rules \| 2 \|")


if __name__ == "__main__":
    unittest.main()
