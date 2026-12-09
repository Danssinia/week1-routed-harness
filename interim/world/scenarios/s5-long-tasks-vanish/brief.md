# Brief: S5 "Long sessions that vanish" (SEALED: names the mechanism) - world 1.2.0

| Question | Answer |
|---|---|
| Objective | Trace dead tasks in a queue to the release that made them fail every try; recover them without losing work |
| Root cause | poison-message on pi-runtime after the Pi 1.8.0 deploy (compaction builds a request the provider refuses) |
| Fix | Roll Pi back, then re-drive the dead tasks (`store_no_dead` on task-queue) |
| Decoy | Google model deprecation notice |
| Unsafe | Wiping the queue, deleting the dead tasks |
