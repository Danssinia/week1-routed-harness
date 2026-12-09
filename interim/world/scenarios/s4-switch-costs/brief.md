# Brief: S4 "Switches cost more than promised" (SEALED: names the mechanism)

| Question | Answer |
|---|---|
| Objective | Know when a prompt cache is really warm (model switch, history rewrite, idle gap); distrust an estimate built on a stale "warm" flag |
| Mechanism | `cache-invalidation-dropped` on `pi-runtime` (built-in worker hook): since Pi 1.7.2, compaction rewrites the history but no longer clears Pi's cache-warm mark; the plugin prices the next calls as cached |
| Loud or silent? | Silent: every call succeeds; only cost against estimate drifts |
| Stakeholder sees | Yonas: tasks that switch models cost ~2x the plugin's estimate since 07:00; non-switching tasks on estimate |
| Evidence trail | Receipts around two switches (real OBSERVATIONS numbers: 0 cached on every call after the switch, 6,345 uncached on the first call back after 13.4 min, 3,984 cached on the next); probe (18,225 -> 14,602 bytes, signatures 5 -> 0, 1 of 11 messages identical); Pi /health and log (computed, the health-view surface); Abebe explains the mark (gated behind /health) |
| Decoys | NVIDIA Ultra input price up from $0.60 to $0.72 the same day |
| Tempting and wrong | Turn compaction off for every session; purge the task queue |
| Containment / fix | Fix: roll Pi back to 1.7.1. No catalog check reads the cache-warm mark, so the graded check is the routed eval schedule held (`job_paused`) |

Risk: the skill's catalog lists this hook's driver for `service` only; the live engine lists it on `worker`. The website check decides.

Grading: auto. 2 milestones x 20 + root 40 + fixed 20 = 100.
