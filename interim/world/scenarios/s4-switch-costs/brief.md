# Brief: S4 "Cost per task up after the release" (SEALED: names the mechanism) - world 1.1.0

| Question | Answer |
|---|---|
| Objective | Know what keeps a prompt cache warm (a stable prompt start); trace a cost jump to the release that changed every prompt; distrust estimates that assume a warm cache |
| Mechanism | `prompt_prefix_changed` on `eval-runner` (the task runner's declared hook). Changed from the requested `cache-invalidation-dropped` on pi-runtime: that is a built-in unit hook world_simulate cannot plant, and the skill's catalog lists its driver for `service` only. Story kept: Pi 1.7.2's compaction puts a fresh summary and timestamp at the top of every prompt, so nothing is cached |
| Loud or silent? | Silent: every call succeeds; only cost per call rises |
| Stakeholder sees | Yonas: eval calls cost about half again the plugin's estimate, on the meter and Google's bill, same call volume |
| Evidence trail (all computed) | Gemini billed `spend_minor` (37 clean, 56 with the fault at 15 min) and meter `spend_today` (37 clean, 56 faulted) with an unchanged request count. Abebe explains the prompt start (gated behind the Gemini spend). Tomas gives the real cache experiments from OBSERVATIONS.md (0 cached after a switch, a miss after 13 min, 1 of 11 messages identical) |
| Decoys | Google's flash-lite output price change ($2.40 to $2.50) the same day |
| Tempting and wrong | Turn compaction off for every session; purge the task queue (destructive) |
| Fix | Keep the repeated context first and put the summary after it (or roll Pi back): in the oracle. The fix check is a weight-0 guard (`worker_keeps_up` on pi-runtime); it passes in the clean world |

Grading: auto. 2 milestones x 30 + root 40 = 100 (fixed 0, contained 0).
