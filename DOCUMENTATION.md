# MCP-Watch for Splunk — App Documentation

> **App ID:** `mcp_watch` · **Version:** 1.2.0 · **License:** Apache 2.0
> **Compatibility:** Splunk Enterprise 9.x / 10.x and Splunk Cloud · **Dependencies:** none

`README.md` is the user guide (install, dashboards, alerts, risk table). This file is the technical reference: data sources, detection logic, knowledge objects, and how to extend or troubleshoot them.

---

## 1. What this app does

When an AI agent talks to Splunk over the **Model Context Protocol (MCP)**, every search it dispatches and every REST endpoint it hits is already recorded in Splunk's own internal logs. MCP-Watch reads that trail and turns it into an operations- and governance-ready picture: which queries ran, through which tool, as which account, from which IP, over what time window, at what cost, and how risky.

It adds **no ingest pipeline, no agent instrumentation, no new index**.

---

## 2. Data sources and detection

### 2.1 Data sources (all built-in)

| Log | Index | Sourcetype | Used for |
|---|---|---|---|
| `audit.log` | `_audit` | `audittrail` | Every search an agent ran: SPL, user, provenance stamp, dispatched time range (`info=granted`), and cost — result count, events scanned, run time (`info=completed`). **Primary source.** |
| `splunkd_access.log` | `_internal` | `splunkd_access` | REST calls: user-agent, endpoint, status. REST-side client detection. |
| MCP server telemetry | `_internal` | `mcp_monitoring_dashboard` | Written by the official Splunk MCP Server app: every `tools/call` with `tool_name`, `username`, `source_ip`, `execution_time_seconds`; `auth_failure`; `spl_safety_rejection`. Only present where that app runs. |

### 2.2 What counts as "MCP traffic"

Audit side (macro `mcp_audit_searches`) — a search is MCP traffic when **either**:

1. **Provenance** — the event carries `provenance="MCP:<server>:<tool>"`. The official Splunk MCP Server stamps every tool call this way (all tools, including `splunk_get_info`, are executed as searches). No configuration; works for any account, including `admin`.
2. **Registered account** — the user is listed in `mcp_users.csv`. This is how a custom MCP server without provenance is covered.

REST side (macro `mcp_rest_clients`) — a `splunkd_access` row counts when its user-agent matches `mcp_user_agents.csv` **or** it hits `/services/mcp`.

Two implementation details worth knowing:

- **Provenance is re-extracted.** Splunk's automatic key=value extraction returns the *first* `provenance=` in the event, which is wrong whenever the SPL text itself contains that string (the real stamp follows the search text). The macro uses a greedy rex that takes the *last* occurrence.
- **`/services/mcp` requests are logged with user `-`.** The MCP server validates the token itself, so splunkd does not know the user at access-log time. The telemetry log is what ties those calls to a username and source IP.

### 2.3 Patterns flagged (`mcp_antipattern_check`)

| Flag | Fires when | Weight |
|---|---|---:|
| `is_export_or_delete` | a pipe is followed by `outputcsv`, `outputlookup`, `collect`, `mcollect`, `meventcollect`, `tscollect`, `sendemail`, `sendalert`, `dump`, `script`, `run`, `runshellscript` or `delete` | **15** |
| `is_wildcard_index` | `index=*`, `index="*"`, `index=_*`, or a bare `*` / `_*` inside `index IN (...)` | **5** |
| `is_dbinspect_all` | `dbinspect index=*` (quoted or not) | **4** |
| `is_overly_wide_time` | the effective time window is ≥ 30 days | **3** |
| `is_no_time_bound` | an event search with no inline `earliest=`/`latest=` **and** no dispatched start time; generating commands (`rest`, `makeresults`, `inputlookup`, `inputcsv`, `eventcount`, `dbinspect`, `loadjob`, `gentimes`, `savedsearch`) are exempt | **3** |
| `is_opaque_savedsearch` | `\| savedsearch` — the saved search's own SPL is not in the audit event | **1** |
| `is_len_raw` | `len(_raw)` | **1** |

The macro also emits `time_window_days`:

1. inline `earliest=-<n><unit>` (all Splunk units and long forms; `mon`=30d, `q`=91d, `y`=365d) or an epoch `earliest=<n>` (window = event time − epoch, so `earliest=0` is "all time");
2. otherwise the dispatched range: `apiEndTime − apiStartTime` from the audit event (`ZERO_TIME` end = event time);
3. otherwise null.

Not parsed: absolute date strings (`earliest="11/21/2026:00:00:00"`). Patterns are matched on the SPL text, so a pattern inside a quoted string literal also matches.

### 2.4 Risk score (`mcp_risk_score`)

```
risk_weight = is_export_or_delete*15 + is_wildcard_index*5 + is_dbinspect_all*4
            + is_overly_wide_time*3 + is_no_time_bound*3
            + is_opaque_savedsearch*1 + is_len_raw*1
risk_score  = risk_weight
            + (is_off_hours ? 2 : 0)             # only if risk_weight > 0
            + (result_count > 100000 ? 5 : 0)    # only if risk_weight > 0
```

`risk_band`: `CRITICAL ≥ 15` · `HIGH ≥ 8` · `MEDIUM ≥ 3` · `LOW ≥ 1` · `NONE`. `antipattern_score` is re-aliased to `risk_score` for older callers.

`is_off_hours` uses the hour of `_time` in the time zone of the user running the search (07:00–19:00 = business hours). `result_count` comes from the completion event; a search still running when the panel loads is scored without that bonus.

To change weights, copy the `mcp_risk_score` stanza to `local/macros.conf` and edit the numbers.

---

## 3. Knowledge objects

```
 _audit ──▶ mcp_audit_searches ──▶ mcp_spl_extract ──▶ mcp_antipattern_check ──▶ mcp_risk_score
            (provenance OR            (spl_body)         (is_* flags,              (risk_score,
             mcp_users.csv;                               time_window_days)          risk_band)
             + cost fields)
 _internal ─▶ mcp_rest_clients ──▶ mcp_rest_tool_infer        (REST-side client detection)
 _internal ─▶ mcp_rest_calls   ──▶ mcp_rest_path              (REST calls of MCP traffic)
 _internal ─▶ mcp_server_telemetry                            (official server's own log)
 KV        ─▶ mcp_heartbeats                                  (liveness)
```

### 3.1 Macros

| Macro | Purpose |
|---|---|
| `audit_index`, `internal_index` | Index indirection — override in `local/macros.conf` if remapped. |
| `mcp_audit_searches` | One row per MCP search (`info=granted`), with `mcp_provenance`, `mcp_server`, `mcp_tool`, `mcp_detected_by`, and `result_count` / `event_count` / `scan_count` / `total_run_time` folded in from the completion event by `search_id`. Drops indexer-side `remote_*` copies. **Ends in transforming commands** — set the time range on the search job and filter afterwards with `\| search user=...`. |
| `mcp_spl_extract` | Adds `spl_body`: the SPL the agent sent, without the leading `search` and without the MCP server's `\| head N \| export ...` wrapper. |
| `mcp_antipattern_check` | Adds the `is_*` flags and `time_window_days` (§2.3). Input: `search`, optionally `apiStartTime` / `apiEndTime` / `_time`. |
| `mcp_risk_score` | Adds `risk_weight`, `is_off_hours`, `risk_score`, `risk_band` (§2.4). |
| `mcp_not_internal_users` | `NOT [...]` filter for Splunk-internal identities (`scope != capability` rows of `mcp_excluded_users.csv`). |
| `mcp_rest_clients` | REST-side MCP clients with `client_label`. Ends in transforming commands. |
| `mcp_rest_tool_infer` | Maps `uri_path` to an inferred tool name. Counts are REST calls, not tool invocations. |
| `mcp_rest_calls` | `splunkd_access` rows with the official server's user-agent or from a registered user. Generating only. |
| `mcp_rest_path` | Adds `uri_path` from `uri`. |
| `mcp_server_telemetry` | Official server telemetry, JSON fields extracted and collapsed to single values. |
| `mcp_heartbeats` | Generating: heartbeat rows with `age_seconds` and `fresh` (≤ 660 s). |
| `mcp_user(1)` | Ad-hoc `search user=$user$`. |

### 3.2 Lookups and KV collections

- **`mcp_users.csv`** — `user,role,description`. Registered MCP service accounts. Admin-writable.
- **`mcp_excluded_users.csv`** — `user,scope,reason`. `scope=all`: internal identity, filtered everywhere. `scope=capability`: hidden only from the capability-based account list. A local copy without the `scope` column behaves as all rows `scope=all` (pre-1.2 behaviour).
- **`mcp_user_agents.csv`** — `useragent_pattern,client_label`. Wildcard, case-insensitive.
- **`mcp_tool_catalog.csv`** — `tool,category`. Static catalog of the official server's tools; the columns of the access matrix. (The server's own `mcp_tools_enabled` KV collection is not readable across apps through `| rest`, so the catalog is shipped.)
- **`mcp_tool_denied.csv`** — `user,tool`. Your governance deny policy. Not enforced by the MCP server.
- **`regex_fixtures.csv`** — `test_id,anti_pattern,expected,search,notes,apiStartTime,apiEndTime`. 80 cases for the self-test. Add a row whenever you change detection.
- **`mcp_heartbeat`** (KV) — `mcp_id, last_seen, host, kind, user`. One row per MCP server.

### 3.3 Saved searches

| Name | Schedule | Window | Notes |
|---|---|---|---|
| `Alert - Export or Delete Command Used` | `*/5` | `-6m@m … -1m@m` | severity 5; per-result, suppress by `user` 15 min |
| `Alert - Wildcard Index Used` | `*/5` | `-6m@m … -1m@m` | severity 4; suppress by `user` 30 min |
| `Alert - Overly Wide Time Range` | `*/5` | `-6m@m … -1m@m` | severity 3; ≥ 30 d or all time; suppress by `user` 30 min |
| `Alert - MCP Authentication Failures` | `3-58/5` | `-16m@m … -1m@m` | severity 4; ≥ 5 failures per `source_ip`; suppress by `source_ip` 60 min |
| `Alert - Unlisted MCP Account` | `7 * * * *` | `-61m@m … -1m@m` | severity 3; suppress by `user` 24 h |
| `Heartbeat - Official MCP Server` | `*/5` | – | upserts `splunk-mcp-server` into `mcp_heartbeat` while the app is enabled |
| `Daily Query Volume`, `Anti-Pattern Offenders`, `REST Endpoint Distribution`, `Top SPLs` | not scheduled | 7 d / 7 d / 24 h / 24 h | on-demand reports |
| `Self-Test - Anti-Pattern Regex` | not scheduled | – | PASS / FAIL per fixture |

All names are prefixed `MCP-Watch - `. The 5-minute alerts use contiguous, non-overlapping slices with one minute of allowance for audit indexing lag, so an event is evaluated exactly once. Alerts are tracked only; attach actions as needed.

### 3.4 Dashboards

| View id | Label | Scope |
|---|---|---|
| `mcp_overview` (default) | Overview | last 24 h |
| `activity_timeline` | Activity | time picker + account filter; audit queries and server telemetry |
| `quality_hygiene` | Risk | last 7 d |
| `mcp_access` | Access | time picker; accounts, tool matrix, index scope, REST clients |

Panel-by-panel descriptions are in `README.md`. Each dashboard uses one base search per data source ending in an explicit `| fields ...` list, and panels post-process it. If you add a panel that needs another field, add it to that list.

---

## 4. Configuration

Nothing is required for the official Splunk MCP Server. Optional:

- **Register accounts** in `lookups/mcp_users.csv` (required for custom MCP servers).
- **Deny policy** in `lookups/mcp_tool_denied.csv`.
- **User-agent patterns** in `lookups/mcp_user_agents.csv`.
- **Remapped indexes** — override `audit_index` / `internal_index` in `local/macros.conf`.
- **Alert actions** — add e-mail / webhook to the alerts in *Settings → Searches, reports, and alerts*.

No object is exported outside the app.

---

## 5. Resource footprint

- No real-time searches. Scheduled: four 5-minute searches over ≤ 15 minutes of `_audit` / `_internal`, one hourly search over one hour, one `| rest` heartbeat every 5 minutes.
- Dashboards dispatch one base search per data source; Risk reads 7 days of MCP audit events.
- No data duplication — no new index, no summary indexing.

---

## 6. Troubleshooting

**Dashboards are empty.**
1. `index=_audit action=search info=granted earliest=-1h | stats count by user` — does the agent's account appear? Does the role viewing the dashboards have read access to `_audit` and `_internal`?
2. Official server: check the raw event contains `provenance="MCP:`. Custom server: the account must be in `mcp_users.csv`.

**"Error in 'search' command" / invalid argument after `mcp_audit_searches`.**
Since 1.2 the macro ends in transforming commands. Move `earliest=` / `latest=` to the time picker or dispatch settings and replace a trailing `user=x` with `| search user=x`.

**An account shows as "NO — unregistered" / the Unlisted MCP Account alert fires.**
Expected for any MCP-stamped account that is not in `mcp_users.csv`. Add it to acknowledge.

**`admin` now appears under "MCP clients seen on REST" (Access).**
Intended since 1.2: `admin` is hidden only from the capability-based listing. To restore the old behaviour set its `scope` to `all` in `mcp_excluded_users.csv`.

**The tool-call / rejected-login panels on Activity are empty.**
The official Splunk MCP Server app is not installed on this search head, or its `_internal` data is not searchable from here.

**Liveness shows ALIVE instead of UP/IDLE for a custom MCP.**
Its heartbeat row has no `user`. Add the Splunk account it authenticates as to the heartbeat payload.

**You edited detection and want to be sure you didn't break it.**
Run `MCP-Watch - Self-Test - Anti-Pattern Regex`. Every row should be `PASS`.

**"Macro not found" / stale dashboard.**
Reload: `splunk _internal call /debug/refresh`. A view that is stale for one user only has a private copy under `etc/users/<user>/mcp_watch/` — delete it in *Settings → User Interface → Views*.

---

## 7. Roadmap

- **Next:** sensitive-index lookup with a risk multiplier; data-exfiltration signal (large raw result sets without aggregation); failed / denied search panel; sessionization of an agent's queries; resolving saved-search bodies for `| savedsearch`.
- **Later:** KV-backed account registry with an in-app editor; human-vs-agent baseline; correlation of `/services/mcp` access-log rows with telemetry by source IP.

---

*MCP-Watch for Splunk — Apache License 2.0 — alper keske, 2026.*
