## Calls (from Pi session file)

| # | turn | time | model | uncached in | cached | prompt total | out | reasoning | stop | thinking blocks |
|---|---|---|---|---|---|---|---|---|---|---|
| | | | **model_change -> openrouter/nvidia/nemotron-3-ultra-550b-a55b:free** | | | | | | | |
| | | | **thinking_level_change -> medium** | | | | | | | |
| 1 | 1 | 12:18:30 | nvidia/nemotron-3-ultra-550b-a55b:free | 1689 | 0 | 1689 | 75 | 43 | stop | 1 |
| 2 | 2 | 12:18:43 | nvidia/nemotron-3-ultra-550b-a55b:free | 1751 | 0 | 1751 | 61 | 51 | stop | 1 |

## Requests actually sent (payload probe, includes retried attempts)

| seq | time | payload model | msgs | shared prefix msgs vs prev | system same | tools same | thinkingConfig / reasoning | thought parts | thoughtSignatures | bytes |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 12:18:25 | nvidia/nemotron-3-ultra-550b-a55b:free | 2 | -/- | - | - | {"effort": "medium"} | 0 | 0 | 5899 |
| 2 | 12:18:40 | nvidia/nemotron-3-ultra-550b-a55b:free | 4 | 2/2 | True | True | {"effort": "medium"} | 0 | 0 | 6407 |

## Responses (status + rate-limit headers)

- seq 1 status 200 rate headers {"x-generation-id": "gen-1796732306-8Zw7w8QheruizX7pOk2P", "x-openrouter-release": "api;df0b93fe-7d5d-4372-baf6-bfefa0773c4e"}
- seq 2 status 200 rate headers {"x-generation-id": "gen-1796732320-pKlWS2bxHzkCcwKBtOmB", "x-openrouter-release": "api;df0b93fe-7d5d-4372-baf6-bfefa0773c4e"}
