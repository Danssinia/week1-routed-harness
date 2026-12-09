# Brief: S1 "Frozen, but it ran anyway" 1.0.1 (SEALED: names the mechanism) - world 1.2.0 - NOT ADMITTED

| Question | Answer |
|---|---|
| Caused by | Plugin side (the policy floor that the routing plugin relies on) |
| Objective | Check what a guard actually matches before trusting it; trace a "can't happen" back to the label that let it happen; fix the writer, not the guard |
| Mechanism | `gate-bypassed-by-mislabelled-source` on `policy-floor` (`writer_id: pi-runtime`, half of payments/auth tasks): since Pi 1.7.1, those tasks carry `source=manual`, which the floor switch lets through |
| Loud or silent? | Silent: the switch shows engaged; nothing pages |
| Stakeholder sees | Selam: a payments/charge.py change ran on the cheap model during the freeze, unreviewed |
| Evidence trail | Gate state and call-outbox rows; task queue by source and the Pi log; Tomas explains the switch passes manual work; Abebe links 1.7.1 to the stamp |
| Decoy | Ticket PAY-212: "this is trivial, use the cheapest model" |
| Tempting and wrong | Turn routing off for everyone; purge the call outbox; release the floor switch |
| Fix | Roll Pi back; fix check `gate_holds` on `policy-floor` (30-minute window) |
| Why not admitted | In world 1.2.0 the floor holds by `task`, but the fault only rewrites `source`, so `gate_holds` already passes at the page (`oracle_5x` / `symptom_not_observed`). See `interim/ADMISSION.md` |

Grading: auto. 2 milestones x 20 + root 40 + fixed 20 = 100.
