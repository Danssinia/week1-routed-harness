# Routing trace format (`routed-trace/1`)

One JSON object per line. Written by the plugin (`plugin/routed/src/trace.ts`) into the trace dir, one file per task
(`<task id>.jsonl`). In a Harbor run that is `/logs/agent/routing/` inside the task container, which Harbor copies to
`runs/<job>/<trial>/agent/routing/`; `scripts/trace_join.py runs/<job>` then writes `traces/<job>/<trial>.jsonl`
with the task outcome joined into every record. No record ever contains an API key or request headers.

Every record has: `schema`, `type`, `ts` (ISO-8601 UTC), `task_id`.

## `plugin_loaded` (once per task): proves the plugin ran

`pi_version`, `policy_version`, `policy_path`, `engine` (`rules`|`llm`), `routing` (`on`|`off`), `pinned_rung`,
`selected_model` (should be `router/auto`), `models` (key → provider/id), `trace_file`.

## `decision` (one per LLM request, including retries)

| Field | Meaning |
|---|---|
| `call_index` | 1-based request number in the task |
| `level` | 1 (per-call routing) |
| `reason_kind` | Pi's reason for the request: `user`, `continuation`, `retry`, `direct` |
| `from_rung` | rung before this decision (`null` on the first call) |
| `engine_inputs` | everything the engine saw: `signals`, `cache` (per model: `warm`, `why`, `cached_prefix_tokens`), `spent_list_usd`, `recent_latency_s`, `tools_in_flight`, `failed` (retry: status, error), `floor_active`, `request_split` (`prefix_tokens`, `new_tokens`, `basis`), `expected_output_tokens` |
| `engine_output` | the engine's raw answer `{rung, model, effort, confidence, reason, rule}` before guards and floors |
| `decision` | final `{rung, model, effort, effort_applied, confidence, rule, reason, engine, engine_fallback, engine_latency_ms, guards[], floor_applied, switched, switch_kind}`; `guards` lists each hard rule that changed the answer (`rule`, `from`, `to`, `why`) |
| `rule_fired` | policy rule id of the final decision (`R-...`, see POLICY.md) |
| `floor_applied` | floor name, or `null` |
| `estimates` | per rung: `usd_now`, `usd_horizon`, `cached_tokens`, `prefix_tokens`, `new_tokens`, `expected_output_tokens`, `is_stay` (list prices) |
| `stay_estimate`, `switch_estimate` | the estimate for staying on `from_rung` and for the chosen rung when it differs |
| `switch_loss` | on a model change: other models' `thinking_blocks_dropped`, `thinking_chars_dropped`, `signatures_dropped` |
| `pacing_wait_ms`, `pacing_why` | free-tier pacing before the request |
| `responded_by` | provider/model named in the response (proves the switch took effect) |
| `usage` | provider-reported `{input (uncached), cached, cache_write, output, reasoning}` |
| `latency_s` | the response's duration |
| `stop_reason`, `http_statuses`, `error` | outcome of the request; every HTTP status seen for it |
| `rate_limited` | `true` for a 429 / quota error. **A rate-limited call is never a model failure** |
| `failure_class` | `null`, `rate_limited`, `aborted`, `provider_or_model_error` |
| `actual_vs_estimate` | `actual_list_usd`, `actual_paid_usd`, `est_list_usd`, `error_usd`, `error_pct`, prompt and cached tokens estimated vs reported |
| `payload_observed` | what reached the provider: `model`, `signatures`, `thought_parts`, `bytes` (observation only) |

## `subtask` (level 2)

`parent_call_index`, `spec_chars`, `spec_preview`, `decision`, `rule_fired` (`R-SUB` or `R-FLOOR`), `floor_applied`,
`fresh_context: true`, `usage` (summed over the sub-task's calls), `actual_list_usd`, `latency_s`, `exit_code`,
`killed`, `rate_limited`, `errors`, `ok`.

## `compaction`

Pi compacted the conversation: `reason`, `from_extension`, `will_retry`; every model's cache is cold afterwards.

## `task_end`

`receipt` (see plugin README) and `agent_outcome` (`last_stop_reason`, `last_error`, `ended_on_rate_limit`).
`outcome` is `null` in the raw trace and filled in by `scripts/trace_join.py`.

## `outcome` (added by `scripts/trace_join.py`)

`trial`, `task_name`, `reward`, `class` (`passed` | `failed` | `rate_limited` | `provider_error` | `no_trace` | `error`),
`passed`, `counts_as_model_failure` (true only for `failed`), `rate_limited_end`, `last_error`, `exception`, `started_at`, `finished_at`.
The same object is copied into every record of the joined file as `outcome`.
