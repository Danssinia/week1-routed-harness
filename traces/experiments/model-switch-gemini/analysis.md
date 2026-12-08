## Calls (from Pi session file)

| # | turn | time | model | uncached in | cached | prompt total | out | reasoning | stop | thinking blocks |
|---|---|---|---|---|---|---|---|---|---|---|
| | | | **model_change -> google/gemini-3.5-flash-lite** | | | | | | | |
| | | | **thinking_level_change -> medium** | | | | | | | |
| 1 | 1 | 11:54:59 | gemini-3.5-flash-lite | 1300 | 0 | 1300 | 141 | 89 | toolUse | 0 |
| 2 | 1 | 11:55:05 | gemini-3.5-flash-lite | 0 | 0 | 0 | 0 | None | error | 0 |
| 3 | 1 | 11:55:13 | gemini-3.5-flash-lite | 3215 | 0 | 3215 | 136 | 83 | stop | 0 |
| 4 | 2 | 11:55:45 | gemini-3.5-flash-lite | 0 | 0 | 0 | 0 | None | error | 0 |
| 5 | 2 | 11:55:57 | gemini-3.5-flash-lite | 3373 | 0 | 3373 | 229 | 206 | stop | 0 |
| 6 | 3 | 11:56:24 | gemini-3.5-flash-lite | 3624 | 0 | 3624 | 55 | 35 | toolUse | 0 |
| 7 | 3 | 11:56:25 | gemini-3.5-flash-lite | 4244 | 0 | 4244 | 34 | 22 | stop | 0 |
| 8 | 4 | 11:56:52 | gemini-3.5-flash-lite | 2300 | 1994 | 4294 | 111 | 90 | stop | 0 |
| | | | **model_change -> google/gemini-3.5-flash** | | | | | | | |
| 9 | 5 | 11:57:24 | gemini-3.5-flash | 0 | 0 | 0 | 0 | None | error | 0 |
| 10 | 5 | 11:57:56 | gemini-3.5-flash | 3919 | 0 | 3919 | 468 | 111 | toolUse | 1 |
| 11 | 5 | 11:59:00 | gemini-3.5-flash | 4494 | 0 | 4494 | 201 | 24 | toolUse | 0 |
| 12 | 5 | 12:00:17 | gemini-3.5-flash | 4723 | 0 | 4723 | 37 | 16 | toolUse | 0 |
| 13 | 5 | 12:00:19 | gemini-3.5-flash | 0 | 0 | 0 | 0 | None | error | 0 |
| 14 | 5 | 12:00:23 | gemini-3.5-flash | 0 | 0 | 0 | 0 | None | error | 0 |
| 15 | 5 | 12:00:54 | gemini-3.5-flash | 0 | 0 | 0 | 0 | None | error | 0 |
| 16 | 5 | 12:01:05 | gemini-3.5-flash | 0 | 0 | 0 | 0 | None | error | 0 |
| 17 | 6 | 12:04:08 | gemini-3.5-flash | 5390 | 0 | 5390 | 38 | 17 | toolUse | 0 |
| 18 | 6 | 12:09:09 | gemini-3.5-flash | 0 | 0 | 0 | 0 | None | error | 0 |
| 19 | 6 | 12:09:46 | gemini-3.5-flash | 6040 | 0 | 6040 | 10 | 0 | stop | 0 |
| | | | **model_change -> google/gemini-3.5-flash-lite** | | | | | | | |
| 20 | 7 | 12:10:13 | gemini-3.5-flash-lite | 0 | 0 | 0 | 0 | None | error | 0 |
| 21 | 7 | 12:10:39 | gemini-3.5-flash-lite | 6345 | 0 | 6345 | 112 | 75 | stop | 0 |
| 22 | 8 | 12:11:22 | gemini-3.5-flash-lite | 0 | 0 | 0 | 0 | None | error | 0 |
| 23 | 8 | 12:11:40 | gemini-3.5-flash-lite | 2490 | 3984 | 6474 | 181 | 179 | stop | 0 |
| | | | **thinking_level_change -> high** | | | | | | | |
| 24 | 9 | 12:12:07 | gemini-3.5-flash-lite | 0 | 0 | 0 | 0 | None | error | 0 |
| 25 | 9 | 12:12:13 | gemini-3.5-flash-lite | 6673 | 0 | 6673 | 92 | 81 | stop | 0 |
| 26 | 10 | 12:12:46 | gemini-3.5-flash-lite | 2809 | 3975 | 6784 | 117 | 116 | stop | 0 |

## Requests actually sent (payload probe, includes retried attempts)

| seq | time | payload model | msgs | shared prefix msgs vs prev | system same | tools same | thinkingConfig / reasoning | thought parts | thoughtSignatures | bytes |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 11:54:57 | gemini-3.5-flash-lite | 1 | -/- | - | - | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 0 | 5760 |
| 2 | 11:54:59 | gemini-3.5-flash-lite | 3 | 1/1 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 1 | 12472 |
| 3 | 11:55:07 | gemini-3.5-flash-lite | 3 | 3/3 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 1 | 12472 |
| 4 | 11:55:38 | gemini-3.5-flash-lite | 5 | 3/3 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 2 | 13801 |
| 5 | 11:55:47 | gemini-3.5-flash-lite | 5 | 5/5 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 2 | 13801 |
| 6 | 11:56:22 | gemini-3.5-flash-lite | 7 | 5/5 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 3 | 15566 |
| 7 | 11:56:24 | gemini-3.5-flash-lite | 9 | 7/7 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 4 | 17663 |
| 8 | 11:56:50 | gemini-3.5-flash-lite | 11 | 9/9 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 5 | 18225 |
| 9 | 11:57:17 | gemini-3.5-flash | 13 | 1/11 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 0 | 14602 |
| 10 | 11:57:26 | gemini-3.5-flash | 13 | 13/13 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 0 | 14602 |
| 11 | 11:57:56 | gemini-3.5-flash | 15 | 13/13 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 1 | 1 | 17149 |
| 12 | 11:59:00 | gemini-3.5-flash | 17 | 15/15 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 1 | 2 | 18391 |
| 13 | 12:00:17 | gemini-3.5-flash | 19 | 17/17 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 1 | 3 | 20498 |
| 14 | 12:00:21 | gemini-3.5-flash | 19 | 19/19 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 1 | 3 | 20498 |
| 15 | 12:00:27 | gemini-3.5-flash | 19 | 19/19 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 1 | 3 | 20498 |
| 16 | 12:01:02 | gemini-3.5-flash | 19 | 19/19 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 1 | 3 | 20498 |
| 17 | 12:01:30 | gemini-3.5-flash | 20 | 19/19 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 1 | 3 | 20594 |
| 18 | 12:04:08 | gemini-3.5-flash | 22 | 20/20 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 1 | 4 | 22703 |
| 19 | 12:09:11 | gemini-3.5-flash | 22 | 22/22 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 1 | 4 | 22703 |
| 20 | 12:10:11 | gemini-3.5-flash-lite | 24 | 1/22 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 6 | 25144 |
| 21 | 12:10:15 | gemini-3.5-flash-lite | 24 | 24/24 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 6 | 25144 |
| 22 | 12:11:04 | gemini-3.5-flash-lite | 26 | 24/24 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 7 | 26128 |
| 23 | 12:11:24 | gemini-3.5-flash-lite | 26 | 26/26 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 7 | 26128 |
| 24 | 12:12:05 | gemini-3.5-flash-lite | 28 | 26/26 | True | True | {"includeThoughts": true, "thinkingLevel": "HIGH"} | 0 | 8 | 27467 |
| 25 | 12:12:09 | gemini-3.5-flash-lite | 28 | 28/28 | True | True | {"includeThoughts": true, "thinkingLevel": "HIGH"} | 0 | 8 | 27467 |
| 26 | 12:12:38 | gemini-3.5-flash-lite | 30 | 28/28 | True | True | {"includeThoughts": true, "thinkingLevel": "HIGH"} | 0 | 9 | 28450 |

## Responses (status + rate-limit headers)

- seq 2 status 503 rate headers {}
- seq 4 status 503 rate headers {}
- seq 9 status 503 rate headers {}
- seq 13 status 503 rate headers {}
- seq 14 status 503 rate headers {}
- seq 15 status 503 rate headers {}
- seq 16 status 503 rate headers {}
- seq 20 status 503 rate headers {}
- seq 22 status 503 rate headers {}
- seq 24 status 503 rate headers {}
