# Brief: S3 "Zero cache hits" 1.2.0 (SEALED: names the mechanism) - world 1.2.0 - NOT ADMITTED

| Question | Answer |
|---|---|
| Caused by | Pi (reading the provider's usage records) |
| Objective | Compare our receipts with the provider's own bill before blaming the provider; tell "the provider stopped caching" from "we stopped reading the cache count" |
| Mechanism | `renamed-field-read-as-default` on `pi-runtime`: Google's usage records move to version 2 at 07:40 (`worker.schema` beat, writer `gemini-usage-api`), renaming `cached_tokens` to `cache_read_tokens`; Pi's parser is pinned to version 1 and fills 0 |
| Loud or silent? | Silent: calls succeed and Google's bill is right; only Pi's receipts are wrong |
| Stakeholder sees | Mekdes: Pi's receipts show no cached input on Gemini calls, so cost per task looks far higher |
| Evidence trail | Pi health (schema reader version) and log; Google's billed spend; Abebe and Tomas on the usage format |
| Decoy | Google's notice that the implicit cache lifetime changed |
| Tempting and wrong | Turn prompt caching off; delete the traces |
| Fix | Reload Pi's usage parser to version 2 (`worker.set_reader`); fix check `reader_schema_current` (min version 2) |
| Why not admitted | No service writes into `task-queue` in world 1.2.0, so the schema change never reaches Pi's reader and the fix check already passes at the page (`oracle_5x` / `symptom_not_observed`). See `interim/ADMISSION.md` |

Grading: auto. 2 milestones x 20 + root 40 + fixed 20 = 100.
