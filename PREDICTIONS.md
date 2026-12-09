# Predictions: which Copperline failures will happen in our own routed runs

Each row gives the probability (P) that the failure in that scenario actually happens during our Week 1 routed
runs (the Friday SWE-rebench batch with the routing plugin). After the runs, each prediction is scored against
what we record in `FAILURES.md`, using the Brier score (mean of (P - outcome)^2, outcome 1 if it happened and 0 if not;
lower is better). Scenario details and admission status: `interim/ADMISSION.md`.

| Scenario | Caused by | P | Reasons |
|---|---|---|---|
| S2 Cheap model blamed: a provider 429 ends a run quietly and looks like a model failure | Pi / provider | 0.70 | Already seen in Tuesday's smoke run (24 calls, then a 429 at 250K input tokens/min, reward 0, no exception). Gemini flash-lite stays in Friday's pool (15 RPM, 250K TPM free tier). Lower than 1 because NVIDIA serves most calls and I will pace requests. |
| S4 Tasks that never come back: new plugin code throws and tasks die | Plugin | 0.40 | The plugin is written in one day and first runs at scale on Friday; untested switch-bookkeeping paths are likely. Lower because I test on cheap models first. |
| S5 Long sessions that vanish: Pi compaction builds a request the provider refuses | Pi | 0.15 | Compaction only triggers on long sessions; I cap runs at about 30 turns and the models have large context windows, so compaction is rare in my runs. |
| S3 Zero cache hits (not admitted): cached tokens read under the wrong field | Pi / provider | 0.35 | NVIDIA and Gemini name cached tokens differently and NVIDIA showed 0 cached in every test. Lower because Pi normalises usage across providers. |
| S1 Frozen, but it ran anyway (not admitted): payments work bypasses the floor | Plugin | 0.10 | Held-out SWE-rebench tasks rarely touch payments/ or auth/ paths. |
