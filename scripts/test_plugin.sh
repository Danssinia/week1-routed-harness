#!/usr/bin/env bash
# Unit tests. Plugin (TypeScript): node --test inside the trp-pi image (Node 22 type stripping), with NO network and
# the repo mounted read-only. Harbor adapter: Harbor's own Python. Scripts: system Python. No model is called.
set -euo pipefail
cd "$(dirname "$0")/.."
echo "== plugin unit tests (container, --network none) =="
docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
  -v "$PWD:/repo:ro" --entrypoint sh trp-pi:1.7.0 -c 'node --test /repo/plugin/routed/test/*.test.ts'
echo "== Harbor adapter tests =="
PYTHONPATH="$PWD" "$HOME/.local/share/uv/tools/harbor/bin/python" -m unittest -v tests.test_harbor_agent
echo "== script tests =="
python3 -m unittest -v tests.test_scripts tests.test_run_all
