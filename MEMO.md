# Memo: should we route coding-agent calls between a cheap and a strong model?

**Recommendation: keep routing on (Best) as the default for a trial period, with A as the comparison, and decide on
quality only after more tasks.** On the 5 held-out tasks, Best passed as many tasks as A (1 each) at **28% of A's
list-price cost** ($0.5790 vs $2.0577), and cost less than A on 4 of the 5 tasks. Five tasks with one pass each
cannot show that Best is as good as A; they do show that routing cut cost sharply without losing that pass. Pinning
everything to the cheap model (B) passed nothing.

## What the runs show (original runs, tag `final-runs-v1`; `RESULTS.md`)

| | B (cheap only) | A (strong only) | Best (routed) |
|---|---|---|---|
| Tasks passed | 0 / 5 | 1 / 5 | 1 / 5 |
| List-price cost, 5 tasks | $0.18 | $2.06 | $0.58 |
| Cost per passed task | n/a | $2.06 | $0.58 |
| Paid (free tiers) | $0 | $0 | $0 |

- **Two of the five tasks cannot be passed by any model** (one task's instructions are missing a required name; the
  other depends on live YouTube data that has changed). Counting only the three passable tasks: A 1/3, Best 1/3,
  B 0/3.
- **What routing saved:** $1.48 at list prices over 5 tasks against always using A. Best moved to the strong model
  when the task stalled, commands kept failing or one file kept being edited, and went back to the cheap one after
  good turns (29 switches).
- **What routing cost:** each switch loses the prompt cache and the other model's reasoning text. Best's cache hit
  rate was 91% against A's 93%. Its cost estimates were within 2% of what the providers reported (median), so the
  switch decisions rested on sound numbers.
- **Caveats:** prices for the NVIDIA models are borrowed from another provider (NVIDIA publishes none); one A run
  (ytmusicapi) had both of its attempts cut short by NVIDIA HTTP 429s; one trial per task.

## What an engineer sees

- **`/route`** in Pi explains the last decisions in plain words: which model, which rule, the cost of staying vs
  switching, and anything a hard rule changed. `node scripts/route_explain.mjs <trace.jsonl>` does the same for a
  finished task.
- **A receipt** at the end of each task: model mix, cost paid, list-price cost split into uncached input / cached
  input / output, cache hit rate, and an *estimate* of the cost pinned to A.
- **A trace** with one line per decision (`traces/final/` for these runs).

## How to turn it off

Set `ROUTER_PIN=A` (or `B`): every call goes to that model, no sub-task tool is offered, and the trace and receipt are
still written. This is exactly how configs A and B ran. Unset it to route again.

## Next step

Run 20+ passable tasks with A and Best before deciding on quality; check task defects first (two of five here).
