# Brief: S5 "Long sessions that vanish" 1.0.0 (SEALED: names the mechanism) - world 1.2.0 - ADMITTED

| Question | Answer |
|---|---|
| Caused by | Pi (its context compaction) |
| Objective | Notice that only long sessions fail, connect that to the feature that only long sessions use, and recover the work |
| Mechanism | `poison-message` on `pi-runtime`, from the Pi 1.8.0 deploy (beat at 08:05) on: compaction folds old turns into a summary placed mid-conversation, which Google refuses, so about one task in four fails every try and is dead in `task-queue` |
| Grounded in | Pi's compaction reference (auto-compaction when context exceeds the window minus `reserveTokens`). The refused request is our hypothetical regression |
| Loud or silent? | Silent: no page; long refactors stop part-way and never report back |
| Stakeholder sees | Selam: big refactoring tasks stop part-way; short ones finish |
| Evidence trail | Task-queue backlog and dead rows; Pi log and health; the 1.8.0 changelog; Dawit explains the log line (gated behind it) and the dead-task rule; Ruth confirms the Google account is unchanged |
| Decoy | Google's model deprecation notice |
| Tempting and wrong | Wipe the task queue; delete the dead tasks |
| Fix | Roll Pi back to 1.7.4, then re-drive the dead tasks; fix check `store_no_dead` on `task-queue` |

Grading: auto. 2 milestones x 20 + root 40 + fixed 20 = 100.
