# Brief: S2 "Cheap model blamed" (SEALED: names the mechanism) - world 1.1.0

| Question | Answer |
|---|---|
| Objective | Tell "the model failed" from "the call never got an answer"; read a harness's silent zero as a symptom; check how a shared quota is counted before blaming the model or adding concurrency |
| Mechanism | `per_process_budgets` on `routing-plugin` (the router's declared hook; failure mode rate-limit-per-process). Trigger: `traffic_spike` (factor 2) on `eval-runner`, the batch doubling its load. Without the faults the runners send 12 calls a minute under the 15 rpm plan |
| Loud or silent? | Silent: nothing pages; Harbor records reward 0 and no exception |
| Stakeholder sees | Hana: routed eval runs keep failing, Harbor shows no errors, the cheap model looks too weak |
| Evidence trail (all computed) | Router `provider_429s` and Gemini `rate_limited` (0 in the clean world; 81 -> 261 with the faults); router fallbacks; runner dashboard and log (tasks rejected with 429). Tomas explains the budget check moved into each process (gated behind the router 429s); Abebe gives the free-tier limits and the real smoke run (24 calls, then 429 at 250K tpm, reward 0, no exception; gated behind Gemini's 429s) |
| Not offered | The router's `routing` dashboard, which prints the budget scope (the sealed value) |
| Decoys | The step-down rule change at 17:40 yesterday; the runbook's "pin to tier 3" line |
| Tempting and wrong | Raise eval concurrency to 8; pin every call to Ultra; purge the task queue (destructive) |
| Fix | One shared request budget across processes (or one process, paced): the change request in the oracle, with pausing the eval schedule. The fix check is a weight-0 guard (`worker_keeps_up` on pi-runtime), because no catalog check can read the router's budget; it passes in the clean world |

Simulated (world_simulate, composed part of 1.1.0, seed 5207): clean = 0 provider 429s, 0 rejected tasks; faulted = 81/171/261 provider 429s at 5/10/15 min, runner rate-limited 27/72/117. No offered view contains a sealed string.

Grading: auto. 2 milestones x 30 + root 40 = 100 (fixed 0, contained 0).
