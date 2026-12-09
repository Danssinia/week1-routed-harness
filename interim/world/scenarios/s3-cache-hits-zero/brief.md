# Brief: S3 "Zero cache hits" (SEALED: names the mechanism) - world 1.1.0

| Question | Answer |
|---|---|
| Objective | Compare the meter with the provider's own bill before blaming the provider; tell "the provider stopped caching" from "we stopped reading the cache count" |
| Mechanism | `usage_fields_renamed` on `gemini-provider` (the llm-provider's declared hook; failure mode renamed-field-read-as-default). Moved from NVIDIA because NVIDIA gets no traffic in 1.1.0. Gemini's usage now names cached input `cache_read_tokens`; the meter reads `cached_tokens`, so cached tokens are priced at full rate |
| Loud or silent? | Silent: calls succeed, the provider's bill is right, only the metered cost is wrong |
| Stakeholder sees | Mekdes: metered eval cost about half again higher, cache hits vanished |
| Evidence trail (all computed) | Meter `spend_today` (37 in the clean world, 56 with the fault at 15 min) against Gemini's billed `spend_minor` (37 in both) and an unchanged request count; the meter config (reads only `usage.cached_tokens`). Abebe explains the version and field change (gated behind the meter spend) |
| Not offered | Gemini's `status` dashboard and its event log, which show the API version change (the sealed value) |
| Decoys | Google's notice that the implicit cache lifetime fell from 10 to 5 minutes |
| Tempting and wrong | Turn prompt caching off everywhere; recreate the eval queue (drops stored eval tasks and traces; destructive) |
| Fix | Read the new field (or pin the old usage format) and restate the cost: the change request in the oracle, with pausing the eval schedule. The fix check is a weight-0 guard (`worker_keeps_up` on pi-runtime); it passes in the clean world |

Note: the meter's own "cached input share" reads 0% in every run (a quirk of the published component), so it is not offered. The world sets the meter's output multiple to 8 so a clean meter equals the provider's bill.

Grading: auto. 2 milestones x 30 + root 40 = 100 (fixed 0, contained 0).
