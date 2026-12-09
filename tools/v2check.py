"""Adapter for the Sim Hours scenario-author skill's offline checker (simhours-scenario-author/scripts/check.py).

check.py only understands v1 (data-platforms) worlds. This script lets it check scenarios on a world v2
(like the Copperline routing world) by writing a v1-shaped copy of world.yaml next to the scenario files
in a temp folder and running check.py there. Expected leftovers: kind_unknown for composed components
and mechanism_unknown / fault_no_driver for composed components' own fault hooks (check.py's catalog
only knows built-in mechanisms). The engine's Import & check on the Sim Hours website is authoritative.

check.py only reads v1 worlds, so this writes a v1-shaped copy of world.yaml into a temp folder
(units keep their kind and params; composed components become kind 'component' with the ports
their interface declares) and runs check.py there. Usage: python3 tools/v2check.py WORLD.yaml SCENARIO_DIR [CHECK_PY]
(CHECK_PY defaults to tools/simhours-skills/simhours-scenario-author/scripts/check.py)
"""
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import yaml

COMPOSED_PORTS = {
    "software/model-router@1.0.0": [("tasks_in", "in"), ("requests_out", "out"), ("responses_in", "in"), ("results_out", "out")],
    "software/llm-provider@1.0.0": [("requests_in", "in"), ("responses_out", "out"), ("usage_out", "out")],
    "software/usage-meter@1.0.0": [("usage_in", "in"), ("alerts_out", "out")],
    "software/task-runner@1.0.0": [("tasks_out", "out"), ("results_in", "in")],
}


def to_v1(w):
    comps = []
    for c in w["components"]:
        props = dict(c.get("props", {}))
        if c["use"].startswith("builtin/"):
            kind = c["use"].split("/")[1].split("@")[0]
            ports = [{"id": p["id"], "direction": p["direction"]} for p in props.pop("ports", [])]
        else:
            kind = "component"
            ports = [{"id": i, "direction": d} for i, d in COMPOSED_PORTS[c["use"]]]
            props = {}
        if c.get("layout"):
            props["layout"] = c["layout"]
        comps.append({"id": c["id"], "kind": kind, "title": c.get("title", c["id"]), "ports": ports,
                      "params": props, "fidelity": "simulated"})
    conns = []
    for k in w["connectors"]:
        f, t = k["from"].split("."), k["to"].split(".")
        conns.append({"id": k["id"], "from": {"component_id": f[0], "port_id": f[1]},
                      "to": {"component_id": t[0], "port_id": t[1]}, "kind": k["kind"], "protocol": "http"})
    return {"id": "copperline", "version": w["version"], "title": w["title"], "components": comps, "connectors": conns}


def main():
    world, scen = Path(sys.argv[1]), Path(sys.argv[2])
    w = yaml.safe_load(world.read_text())
    tmp = Path(tempfile.mkdtemp())
    for f in ("scenario.yaml", "sealed.yaml", "rubric.yaml"):
        text = (scen / f).read_text()
        if f == "scenario.yaml":
            text = text.replace(f"world: {{id: {w['id']}, version: {w['version']}}}", f"world: {{id: copperline, version: {w['version']}}}")
        (tmp / f).write_text(text)
    (tmp / "world.yaml").write_text(yaml.safe_dump(to_v1(w), sort_keys=False))
    script = Path(sys.argv[3]) if len(sys.argv) > 3 else Path(__file__).resolve().parent / "simhours-skills/simhours-scenario-author/scripts/check.py"
    out = subprocess.run([sys.executable, str(script), str(tmp)], capture_output=True, text=True)
    print(out.stdout + out.stderr)
    shutil.rmtree(tmp)


if __name__ == "__main__":
    main()
