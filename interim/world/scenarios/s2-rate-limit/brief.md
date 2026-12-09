# Brief: S2 "Cheap model blamed" 2.0.0 (SEALED: names the mechanism) - world 1.2.0 - ADMITTED

| Question | Answer |
|---|---|
| Caused by | Pi (with the provider's free-tier quota) |
| Objective | Tell a model that fails the work from a run that was cut off; read the queue and the runtime log before blaming the cheap tier |
| Mechanism | `poison-message` on `pi-runtime`, from the Pi 1.6.0 deploy (beat at 07:45, Monday) on: Pi retries a Gemini free-tier 429 at once with the whole conversation, so about one long eval task in three fails all its tries and is dead in `task-queue` |
| Grounded in | Our smoke run (24 calls, 297,701 input tokens, then a 429 at 250K input tokens/min; reward 0, `exception_info` None). The "no backoff" release is our hypothetical regression: Pi 1.7.0 backs off by default |
| Loud or silent? | Silent: Harbor shows no errors, runs just end with reward 0 |
| Stakeholder sees | Hana: routed eval runs keep failing with no errors before the 11:00 routing review |
| Evidence trail | Task-queue backlog and given-up rows; Pi log and status; the #pi-eval-pool rollout note; the smoke-run notes; Abebe explains the retries (gated behind the given-up rows) |
| Decoys | Saturday's step-down change in the routing policy log; the runbook's "pin to tier 3" line |
| Tempting and wrong | Raise eval concurrency to 8 processes; pin every eval call to Ultra; purge the task queue |
| Fix | Roll the eval pool back to Pi 1.5.3, then requeue the dead tasks; fix check `store_no_dead` on `task-queue` |

Grading: auto. 2 milestones x 20 + root 40 + fixed 20 = 100.
