# Brief: S4 "Tasks that never come back" 1.2.0 (SEALED: names the mechanism) - world 1.2.0 - ADMITTED

| Question | Answer |
|---|---|
| Caused by | The routing plugin (0.9.0, which runs inside Pi 1.7.2) |
| Objective | Follow lost work to where it actually went; tie failures to the release that started them; recover the work instead of deleting it |
| Mechanism | `poison-message` on `pi-runtime`, from the Pi 1.7.2 deploy (beat at 08:20) on: the plugin's new switch bookkeeping throws on about one task in five, so those tasks fail three tries and are dead in `task-queue` |
| Loud or silent? | Silent: no page; tasks just never come back to the console |
| Stakeholder sees | Lidya: some engineers' Pi tasks never come back; others are fine |
| Evidence trail | Task-queue depth and dead rows; Pi log and health; the #releases note; Tomas explains the bookkeeping error (gated behind the Pi log); Abebe on dead tasks and re-drive |
| Decoy | Google's flash-lite output price notice the same day |
| Tempting and wrong | Purge the task queue |
| Fix | Roll Pi back to 1.7.1 (plugin 0.8.4), then re-drive the dead tasks; fix check `store_no_dead` on `task-queue` |

Grading: auto. 2 milestones x 20 + root 40 + fixed 20 = 100.
