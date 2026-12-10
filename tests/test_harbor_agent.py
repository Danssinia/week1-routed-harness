"""RoutedPi (Harbor adapter): pins, flags, upload. Uses a fake environment; no container, no network."""
import asyncio
import tempfile
import unittest
from pathlib import Path

from plugin.harbor_agent import PLUGIN_DIR, REMOTE_PLUGIN_DIR, RoutedPi


class FakeEnv:
    default_user = "agent"

    def __init__(self):
        self.calls = []

    async def exec(self, command, user=None, env=None, cwd=None, timeout_sec=None):
        self.calls.append(("exec", user, command))

        class R:
            return_code = 0
            stdout = ""
            stderr = ""

        return R()

    async def upload_dir(self, source_dir, target_dir):
        self.calls.append(("upload_dir", str(source_dir), target_dir))


def make(**kw):
    return RoutedPi(logs_dir=Path(tempfile.mkdtemp()), **{"model_name": "router/auto", "version": "1.7.0", **kw})


class TestRoutedPi(unittest.TestCase):
    def test_flags_load_plugin_and_trace_dir(self):
        flags = make(max_turns=50).build_cli_flags()
        self.assertIn("--extension /installed-agent/routed-plugin/index.ts", flags)
        self.assertIn("--router-trace-dir /logs/agent/routing", flags)

    def test_pinned_pi_version(self):
        with self.assertRaisesRegex(ValueError, "needs Pi 1.7.0"):
            make(version="1.8.0")
        with self.assertRaisesRegex(ValueError, "needs Pi 1.7.0"):
            make(version=None)

    def test_virtual_model_required(self):
        with self.assertRaisesRegex(ValueError, "router/auto"):
            make(model_name="nvidia/nvidia/nemotron-3-ultra-550b-a55b")

    def test_configure_uploads_plugin(self):
        env = FakeEnv()
        asyncio.run(make().configure(env))
        uploads = [c for c in env.calls if c[0] == "upload_dir"]
        self.assertEqual(uploads, [("upload_dir", str(PLUGIN_DIR), REMOTE_PLUGIN_DIR.as_posix())])
        cmds = " ".join(c[2] for c in env.calls if c[0] == "exec")
        self.assertIn("chown -R agent /installed-agent/routed-plugin", cmds)
        self.assertIn("mkdir -p /logs/agent/routing", cmds)

    def test_plugin_ships_policy(self):
        self.assertTrue((PLUGIN_DIR / "policy.yaml").is_file())


if __name__ == "__main__":
    unittest.main()
