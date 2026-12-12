# Claims

Every claim rests on the **original** final runs (tag `final-runs-v1`, 2026-12-11: 5 held-out tasks × B, A, Best, one
trial each) and says nothing beyond those 5 tasks. The post-run code (tag `final-code-v2`) is used only for the replay
in claim 10. Config figures: `python3 scripts/results.py runs/final/<config>`.

| # | Claim | Confidence | Why | File behind it |
|---|---|---|---|---|
| 1 | On these 5 tasks Best passed as many tasks as A (1 each) and B passed none. | High as a count; **low** as a quality comparison | Measured, but n = 5 with one pass each: one task either way would reverse it | `runs/final/LEDGER.tsv`; `runs/final/<config>/*/*/verifier/reward.txt` |
| 2 | Best's list-price cost was 28% of A's: $0.5790 vs $2.0577 for the 5 tasks (19% without ytmusicapi, where A was cut short). | High for these runs | Summed from provider-reported usage at list prices; the prices themselves are borrowed for NVIDIA | `traces/final/<config>/*/*.jsonl` (`task_end` receipts); `RESULTS.md` |
| 3 | Best was cheaper than A on 4 of 5 tasks; the exception is ytmusicapi, where A's attempts ended on rate limits after 16–17 calls. | High | Per-task receipts | `traces/final/{A,Best}/*/*.jsonl`; `runs/final/LEDGER.tsv` |
| 4 | Two of the five tasks cannot be passed by any model: hermes (instruction missing its Interface text) and ytmusicapi (live data changed; the reference solution scores 0). | High | The task's own files and reference solution, run against its own verifier | `traces/final/task-checks/nesquena__hermes-webui-330_interface.txt`, `traces/final/task-checks/sigma67__ytmusicapi-909_interface.txt` |
| 5 | Over the 3 passable tasks, A and Best each passed 1 of 3, B 0 of 3. | High as a count, low as a rate | Same as 1 | `RESULTS.md`; `traces/final/task-checks/` |
| 6 | The cost estimate matched the provider's reported usage closely on Best: median error +2.0%, cached tokens exact on 273 of 285 calls, 5-task total $0.5910 estimated vs $0.5790 reported. | High | Every decision record holds both the estimate and the reported usage | `traces/final/Best/*/*.jsonl` (`actual_vs_estimate`); table in `DESIGN.md` |
| 7 | Best switched 29 times, only between B and A (15 up, 14 down); Flash-Lite was never used because of R-COMPAT. | High | Trace counts | `traces/final/Best/*/*.jsonl` (`switch_effective`, `decision.guards`) |
| 8 | A provider rate limit was recorded as a rate limit, not as a model failure (A on ytmusicapi), although Harbor reported it like an ordinary failure. | High | Ledger class vs Harbor `exception_info: None` | `runs/final/LEDGER.tsv`; `runs/final/A/sigma67__ytmusicapi-909_interface*/*/result.json` |
| 9 | The router changed only the model and effort of each request; the one other difference between configs is the `delegate_subtask` tool in Best's tool list and system prompt. | Medium-high | Read from the code (no request rewriting hook); not verified byte by byte on the final payloads | `plugin/routed/index.ts` (`route()`, `before_provider_request`, `pi.registerTool`) |
| 10 | The post-run changes (R-COLD, cache-write price) would not have changed any decision in the final Best runs. | High | Replay of all 297 recorded decisions: 0 differences | `plugin/routed/test/replay.test.ts` |
| 11 | Prompt caching worked in all configs: cache hit rate 95.4% (B), 93.2% (A), 91.1% (Best). | High | Reported `cacheRead` tokens | `scripts/results.py` on `runs/final/<config>` |

Not claimed: that routing keeps A's quality in general, that the cost ratio holds on other tasks, or anything about
sub-tasks (never called), floors, compaction or the LLM engine (none of them ran in the final runs).
