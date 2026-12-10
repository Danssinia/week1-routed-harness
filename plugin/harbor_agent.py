"""Harbor agent adapter: Harbor's built-in Pi agent plus the routing plugin.

Subclasses ``harbor.agents.installed.pi.Pi`` (Harbor 0.28.0) and changes only two things:

* ``configure()`` uploads ``plugin/routed/`` into the task container at ``/installed-agent/routed-plugin``;
* ``build_cli_flags()`` appends ``--extension /installed-agent/routed-plugin/index.ts`` and
  ``--router-trace-dir <agent logs>/routing``, so traces land in the trial's ``agent/routing/`` folder, which Harbor
  copies back. The trace's first record (``plugin_loaded``) proves the plugin loaded in that Harbor run.

Everything else (installing the pinned Pi with ``npm install -g --ignore-scripts``, the instruction on stdin, the
``max_turns`` extension, session logs and token accounting) is Harbor's own Pi code, unchanged.

Use:  PYTHONPATH=<repo root> harbor run -a plugin.harbor_agent:RoutedPi -m router/auto \\
          --skip-model-parsing-and-provider-mapping --ak version=1.7.0 ...
(``scripts/run_config.sh`` does this.)
"""

from __future__ import annotations

import shlex
from pathlib import Path, PurePosixPath
from typing import override

from harbor.agents.installed.pi import Pi
from harbor.environments.base import BaseEnvironment

PINNED_PI_VERSION = "1.7.0"  # @earendil-works/pi-coding-agent, same as docker/pi/Dockerfile (trp-pi:1.7.0)
PLUGIN_DIR = Path(__file__).resolve().parent / "routed"
REMOTE_PLUGIN_DIR = PurePosixPath("/installed-agent/routed-plugin")
ROUTER_MODEL = "router/auto"


class RoutedPi(Pi):
    """Harbor's Pi agent with the routing plugin loaded."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        # Pin: refuse to run any Pi other than the one the plugin was built and tested against.
        if self._version != PINNED_PI_VERSION:
            raise ValueError(
                f"RoutedPi needs Pi {PINNED_PI_VERSION}; pass --ak version={PINNED_PI_VERSION} (got {self._version!r})"
            )
        if self.model_name != ROUTER_MODEL:
            raise ValueError(f"RoutedPi runs the virtual model {ROUTER_MODEL}; pass -m {ROUTER_MODEL} (got {self.model_name!r})")
        if not (PLUGIN_DIR / "index.ts").is_file():
            raise FileNotFoundError(f"routing plugin not found at {PLUGIN_DIR}")

    @property
    def remote_trace_dir(self) -> PurePosixPath:
        return PurePosixPath(self.environment_logs_dir) / "routing"

    @override
    async def configure(self, environment: BaseEnvironment) -> None:
        await super().configure(environment)
        remote = shlex.quote(REMOTE_PLUGIN_DIR.as_posix())
        await self.exec_as_root(environment, command=f"rm -rf {remote} && mkdir -p {remote}")
        await environment.upload_dir(PLUGIN_DIR, REMOTE_PLUGIN_DIR.as_posix())
        owner = environment.default_user
        chown = f"chown -R {shlex.quote(str(owner))} {remote} && " if owner is not None else ""
        await self.exec_as_root(environment, command=f"{chown}chmod -R a+rX {remote}")
        trace_dir = shlex.quote(self.remote_trace_dir.as_posix())
        await self.exec_as_agent(environment, command=f"mkdir -p {trace_dir}")

    @override
    def build_cli_flags(self) -> str:
        flags = super().build_cli_flags()
        extra = (
            f"--extension {shlex.quote((REMOTE_PLUGIN_DIR / 'index.ts').as_posix())} "
            f"--router-trace-dir {shlex.quote(self.remote_trace_dir.as_posix())}"
        )
        return f"{flags} {extra}".strip()
