# Plugin hello-world test (Stage 8), 2026-12-10

One prompt through the routing plugin inside the `trp-pi-routed:1.7.0` container (Pi 1.7.0, only `./sandbox` mounted,
keys from `.env`). Not a SWE-rebench task.

```
PI_IMAGE=trp-pi-routed:1.7.0 docker/pi/run-pi.sh --print --mode json --model router/auto "Reply with exactly: HELLO FROM LIGHTNING"
```

Trace: `traces/plugin-hello/01a25f9b-f0df-7693-87c4-afa2b212e3ad.jsonl` (copied from `sandbox/.routed-traces/`).

| What | Value (from the trace) |
|---|---|
| plugin loaded | `plugin_loaded`: pi_version 1.7.0, policy 1.0.0, engine rules, routing on, selected model `router/auto` |
| decision | call 1, reason `user`, rule `R-START`, rung B, `nvidia/nvidia/nemotron-3.5-lightning-30b-a3b`, effort medium (effort_applied false) |
| responded by | `nvidia/nvidia/nemotron-3.5-lightning-30b-a3b`, HTTP 200, stop |
| reply | `HELLO FROM LIGHTNING` |
| usage | 1,765 uncached input, 0 cached, 55 output (46 reasoning) |
| latency | 2.88 s; pacing wait 0 ms |
| estimate vs actual | prompt 1,537 est vs 1,765 reported tokens; list cost $0.0000769 est vs $0.0000993, error -22.6% |
| receipt | 1 call, 0 switches, paid $0, list $0.0001, cache hit 0.0%, pinned-A ESTIMATE $0.0012 |
| key scan | no key pattern in the trace, stdout or stderr |
