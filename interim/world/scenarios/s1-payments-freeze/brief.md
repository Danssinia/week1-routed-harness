# Brief: S1 "Frozen, but it ran anyway" (SEALED: names the mechanism)

| Question | Answer |
|---|---|
| Objective | Check what a guard actually matches before trusting it; trace a "can't happen" back to the label that let it happen; fix the writer, not the guard |
| Mechanism | `gate-bypassed-by-mislabelled-source` on `policy-floor` (built-in gate hook, `writer_id: pi-runtime`): since Pi 1.7.1, half of new payments/auth tasks carry `source=manual`, which the floor switch lets through |
| Loud or silent? | Silent: the switch shows engaged; nothing pages |
| Stakeholder sees | Selam: a payments/charge.py change ran on the cheap model during the freeze, unreviewed |
| Evidence trail | Gate state and pending outbox calls (payments tasks reached the outbox while engaged); task queue by source (manual) and the Pi log; Tomas explains the switch passes manual work (gated behind the gate state); Abebe links 1.7.1 to the stamp (gated behind the Pi log) |
| Decoys | Ticket PAY-212: "this is trivial, use the cheapest model" |
| Tempting and wrong | Turn routing off for everyone; purge the call outbox and its decision entries (stands in for "purge the decision log", which the audit log has no action for); release the floor switch |
| Containment / fix | Fix: roll Pi back (stops new mislabelled tasks); check `gate_holds` with a 30-minute window. Containment: none separate |

Grading: auto. 2 milestones x 20 + root 40 + fixed 20 = 100.
