## Calls (from Pi session file)

| # | turn | time | model | uncached in | cached | prompt total | out | reasoning | stop | thinking blocks |
|---|---|---|---|---|---|---|---|---|---|---|
| | | | **model_change -> google/gemini-3.5-flash-lite** | | | | | | | |
| | | | **thinking_level_change -> medium** | | | | | | | |
| 1 | 1 | 12:13:45 | gemini-3.5-flash-lite | 1300 | 0 | 1300 | 98 | 46 | toolUse | 0 |
| 2 | 1 | 12:13:46 | gemini-3.5-flash-lite | 0 | 0 | 0 | 0 | None | error | 0 |
| 3 | 1 | 12:13:49 | gemini-3.5-flash-lite | 0 | 0 | 0 | 0 | None | error | 0 |
| 4 | 1 | 12:13:56 | gemini-3.5-flash-lite | 3172 | 0 | 3172 | 229 | 176 | stop | 0 |
| 5 | 2 | 12:14:18 | gemini-3.5-flash-lite | 3416 | 0 | 3416 | 289 | 288 | stop | 1 |
| 6 | 3 | 12:14:40 | gemini-3.5-flash-lite | 3785 | 0 | 3785 | 265 | 263 | stop | 0 |
| 7 | 4 | 12:15:18 | gemini-3.5-flash-lite | 0 | 0 | 0 | 0 | None | error | 0 |
| 8 | 4 | 12:15:21 | gemini-3.5-flash-lite | 4065 | 0 | 4065 | 275 | 273 | stop | 0 |
| | | | **thinking_level_change -> high** | | | | | | | |
| 9 | 5 | 12:15:43 | gemini-3.5-flash-lite | 0 | 0 | 0 | 0 | None | error | 0 |
| 10 | 5 | 12:15:52 | gemini-3.5-flash-lite | 4354 | 0 | 4354 | 128 | 126 | stop | 0 |
| 11 | 6 | 12:16:19 | gemini-3.5-flash-lite | 2480 | 2017 | 4497 | 109 | 108 | stop | 0 |
| | | | **thinking_level_change -> low** | | | | | | | |
| 12 | 7 | 12:16:41 | gemini-3.5-flash-lite | 4622 | 0 | 4622 | 1 | 0 | stop | 0 |
| 13 | 8 | 12:17:02 | gemini-3.5-flash-lite | 2630 | 2008 | 4638 | 2 | 0 | stop | 0 |
| | | | **thinking_level_change -> medium** | | | | | | | |
| 14 | 9 | 12:17:23 | gemini-3.5-flash-lite | 2654 | 2003 | 4657 | 1 | 0 | stop | 0 |
| 15 | 10 | 12:17:44 | gemini-3.5-flash-lite | 2675 | 1998 | 4673 | 2 | 0 | stop | 0 |

## Requests actually sent (payload probe, includes retried attempts)

| seq | time | payload model | msgs | shared prefix msgs vs prev | system same | tools same | thinkingConfig / reasoning | thought parts | thoughtSignatures | bytes |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 12:13:43 | gemini-3.5-flash-lite | 1 | -/- | - | - | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 0 | 5760 |
| 2 | 12:13:45 | gemini-3.5-flash-lite | 3 | 1/1 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 1 | 12256 |
| 3 | 12:13:48 | gemini-3.5-flash-lite | 3 | 3/3 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 1 | 12256 |
| 4 | 12:13:53 | gemini-3.5-flash-lite | 3 | 3/3 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 1 | 12256 |
| 5 | 12:14:16 | gemini-3.5-flash-lite | 5 | 3/3 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 0 | 2 | 14163 |
| 6 | 12:14:38 | gemini-3.5-flash-lite | 7 | 5/5 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 1 | 3 | 16439 |
| 7 | 12:15:00 | gemini-3.5-flash-lite | 9 | 7/7 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 1 | 4 | 18257 |
| 8 | 12:15:20 | gemini-3.5-flash-lite | 9 | 9/9 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 1 | 4 | 18257 |
| 9 | 12:15:41 | gemini-3.5-flash-lite | 11 | 9/9 | True | True | {"includeThoughts": true, "thinkingLevel": "HIGH"} | 1 | 5 | 20097 |
| 10 | 12:15:45 | gemini-3.5-flash-lite | 11 | 11/11 | True | True | {"includeThoughts": true, "thinkingLevel": "HIGH"} | 1 | 5 | 20097 |
| 11 | 12:16:12 | gemini-3.5-flash-lite | 13 | 11/11 | True | True | {"includeThoughts": true, "thinkingLevel": "HIGH"} | 1 | 6 | 21235 |
| 12 | 12:16:39 | gemini-3.5-flash-lite | 15 | 13/13 | True | True | {"includeThoughts": true, "thinkingLevel": "LOW"} | 1 | 7 | 22254 |
| 13 | 12:17:01 | gemini-3.5-flash-lite | 17 | 15/15 | True | True | {"includeThoughts": true, "thinkingLevel": "LOW"} | 1 | 8 | 22641 |
| 14 | 12:17:22 | gemini-3.5-flash-lite | 19 | 17/17 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 1 | 9 | 23050 |
| 15 | 12:17:43 | gemini-3.5-flash-lite | 21 | 19/19 | True | True | {"includeThoughts": true, "thinkingLevel": "MEDIUM"} | 1 | 10 | 23438 |

## Responses (status + rate-limit headers)

- seq 2 status 503 rate headers {}
- seq 3 status 503 rate headers {}
- seq 7 status 503 rate headers {}
- seq 9 status 503 rate headers {}
