# Smoke run: smoke-pi-gemini (2026-12-08)

- Task: `swe-rebench/BerriAI__litellm-14715` (first task of `swe-rebench/swe-rebench-leaderboard@sha256:ebe7444e…`)
- Agent: Harbor `pi`, Pi 1.7.0; model `google/gemini-3.5-flash-lite` (free tier); concurrency 1
- Wall clock: 5:35 for the whole command (Harbor job runtime 5m05s). Trial phases: env setup 1m51s (image pull),
  agent setup (Pi install) 1m14s, agent run 1m04s, verifier 45s.
- Result: **reward 0.0**. fail_to_pass 0/1 (`test_gemini_2_5_flash_image_preview` FAILED), pass_to_pass 9/9 PASSED.
- Why: the agent was cut off by a Gemini free-tier **429** (250k input tokens/min) after 24 model calls
  (`stopReason: error`). Harbor reports `exception_info: None` for this: a rate-limited run looks like an ordinary failure.
- Tokens (from provider usage via Pi): input 297,701 (incl. cached), **cached 200,858**, output 2,866
  (reasoning 1,995), cache writes 0. `cost_usd` 0.0422 is Pi's list-price estimate (`totalFromProvider: false`); the free tier bills $0.
- Files: `result.json` (trial-level, has `agent_result` tokens), `agent/trajectory.json` (ATIF, per-step metrics),
  `agent/pi/sessions/*.jsonl` (raw Pi session with per-call `usage`), `agent/pi.txt` (Pi JSON event stream),
  `verifier/report.json`, `verifier/test-stdout.txt`. Copies of the trajectory and session are in `traces/smoke-pi-gemini/`.
