## Measured (tuning runs)

| Config | Trials | Calls/trial | s per call (agent time / calls) | Overhead s (wall - agent) | Model share |
|---|---|---|---|---|---|
| A | 1 | 51 | 12.07 | 85 | {'nemotron-3-ultra-550b-a55b': 1.0} |
| B | 1 | 51 | 4.60 | 55 | {'nemotron-3.5-lightning-30b-a3b': 1.0} |
| Best | 3 | 51, 51, 51 | 7.40 | 87 | {'nemotron-3.5-lightning-30b-a3b': 0.81, 'nemotron-3-ultra-550b-a55b': 0.19} |

Best: share of calls where the Groq engine was consulted: 0.19; Groq tokens per consultation: 832.0

## Projection: 10 tasks x 3 configs, worst case calls = cap + 1, gap 60 s

| Cap | Config | Hours conc 1 | NVIDIA calls | Ultra calls | Lightning calls | Gemini calls | Groq decisions | Groq tokens |
|---|---|---|---|---|---|---|---|---|
| 50 | A | 2.09 | 510 | 510 | 0 | 0 | 0 | 0 |
| 50 | B | 0.96 | 510 | 0 | 510 | 0 | 0 | 0 |
| 50 | Best | 1.44 | 510 | 97 | 413 | 0 | 97 | 80621 |
| **50** | **all** | **4.49 (conc 2 ideal: 2.25)** | 1530 | 607 | 923 | 0 | 97 | 80621 |
| 75 | A | 2.93 | 760 | 760 | 0 | 0 | 0 | 0 |
| 75 | B | 1.28 | 760 | 0 | 760 | 0 | 0 | 0 |
| 75 | Best | 1.96 | 760 | 144 | 616 | 0 | 144 | 120141 |
| **75** | **all** | **6.16 (conc 2 ideal: 3.08)** | 2280 | 904 | 1376 | 0 | 144 | 120141 |
| 100 | A | 3.77 | 1010 | 1010 | 0 | 0 | 0 | 0 |
| 100 | B | 1.60 | 1010 | 0 | 1010 | 0 | 0 | 0 |
| 100 | Best | 2.47 | 1010 | 191 | 819 | 0 | 192 | 159661 |
| **100** | **all** | **7.84 (conc 2 ideal: 3.92)** | 3030 | 1201 | 1829 | 0 | 192 | 159661 |
