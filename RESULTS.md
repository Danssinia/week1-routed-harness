# Results: final held-out runs

## Post-run changes (not a result)

The held-out runs used tag `final-runs-v1` (commit `552cf6d`, policy 1.3.0). After the runs, tag `final-code-v2`
(policy 1.4.0) added rule `R-COLD` (step down while the current model's cache is cold) and an explicit `cache_write`
price per model (equal to the input price for both providers). Best was **not** re-run. A replay of all 297
decisions recorded in `traces/final/Best` through the v2 code (`plugin/routed/test/replay.test.ts`) gives identical
estimates (largest relative difference 4.3e-16, floating-point rounding) and identical models and rules
(0 differences): the current model's cache was never cold mid-task, and every call reported 0 cache-write tokens.
The changes have no effect on the original decisions or results. (The Groq LLM engine's price summary now also
lists `cache_write`; that engine was not used in the final runs.)
