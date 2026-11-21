# MCP-Watch for Splunk

**Zero-dependency visibility & governance for AI agents (MCP servers) operating against Splunk.**

When an AI agent (Claude, Cursor, …) talks to Splunk over the Model Context Protocol, it leaves a rich trail in `_audit` and `_internal` — but no native dashboard surfaces it. MCP-Watch turns those traces into an operations- and governance-ready view: which queries each agent runs, through which MCP tool, over what time window, at what cost, how risky, and which accounts and source IPs are behind them.

- **Version:** 1.2.0 · **License:** Apache 2.0
- **What's new in 1.2:**
  - **Zero-configuration detection.** Every search the official Splunk MCP Server dispatches is stamped `provenance="MCP:Splunk_MCP_Server:<tool>"` in `_audit`. MCP-Watch now keys on that stamp, so agents appear on the dashboards and in the alerts **without editing any lookup**, for any account — and each query carries the exact MCP tool that ran it. `mcp_users.csv` remains for custom MCP servers that carry no provenance.
  - **Real time windows.** The dispatched search range (which MCP servers pass as an API parameter, invisible in the SPL text) is read from the audit event. "Overly wide" and "all time" detection now reflect what actually ran.
  - **Hardened detection.** `index="*"`, `index IN (*)`, `index=_*`, `earliest=0`, quarter/long-form units, `mcollect`, `sendalert`, `tscollect`, `script` and friends no longer slip through; `| savedsearch` is flagged as not inspectable.
  - **MCP server telemetry** — tool-call latency, rejected logins, and SPL the server refused, from the official server's own log (on the *Activity* page).
  - **Four dashboards instead of six** — Overview, Activity, Risk, Access.
  - **Two new alerts** — *Unlisted MCP Account* and *MCP Authentication Failures*; all alerts are now suppressed per user instead of globally.
  - **Query cost** — run time, events scanned and result count per query (joined from the audit completion event).
  - See `CHANGELOG.md` for the full list, including what changed for upgraders.
- **Dependencies:** none — no CIM, no Add-on Builder, no companion apps. Reads built-in `_audit` / `_internal` in place.
- **Compatibility:** Splunk Enterprise & Cloud 9.x / 10.x. Standalone, distributed and search-head-cluster deployments (install on search heads).
- **No restart required** — ships only search-time knowledge objects (no index-time config, inputs, or binaries).
- **AppInspect:** passes `--mode precert` and `--included-tags cloud` with **0 failures** (one informational notice that the app uses a KV-store collection — no action required).

---

## Install

1. **Install the app** — Splunk Web → *Apps → Install app from file*, or extract to `$SPLUNK_HOME/etc/apps/mcp_watch`. No restart needed. On a search head cluster, deploy through the Deployer.
2. **Official Splunk MCP Server: nothing else to do.** Open **Apps → MCP-Watch**; agents show up as soon as they run a query.
3. **Register the accounts you expect** *(recommended; required for a custom MCP server)* — edit `lookups/mcp_users.csv`:
   ```csv
   user,role,description
   claude_mcp,mcp_agent,Primary Claude MCP service account
   cursor_mcp,mcp_agent,Cursor IDE MCP account
   ```
   - For a **custom / community MCP server** (no provenance stamp) this list is the only way its searches are recognised: every search by a listed user counts as agent traffic.
   - For the **official server** it is an acknowledgement list: an account that produces MCP-stamped searches but is not listed raises the *Unlisted MCP Account* alert and shows as "NO — unregistered" on Overview.
4. **(Splunk Cloud only)** if your audit/internal indexes are remapped, override the `audit_index` / `internal_index` macros in `local/macros.conf`.

Viewers need read access to `_audit` and `_internal`.

> **Confirm attribution:** `index=_audit action=search info=granted earliest=-1h | stats count by user` — the user(s) owning your MCP traffic should appear here.

---

## Dashboards

Four pages, plus *More* (reports and search).

### Overview — last 24h
| Panel | What it shows |
|-------|---------------|
| **Last MCP activity** | Minutes since the last request from an MCP client (green < 15m, amber, red). |
| **Queries / Active MCP accounts / Risky queries %** | Headline numbers. Risky = MEDIUM band or higher (see *Risk scoring*). |
| **Query volume by account** | Timechart. |
| **Queries by MCP tool** | Which MCP tool dispatched the searches (from provenance). |
| **MCP accounts seen** | Per account: how it was detected, whether it is registered in `mcp_users.csv`, query count, max risk. |
| **MCP server liveness** | Per-MCP heartbeat status (see *Liveness & heartbeats*). |

### Activity — time-range picker + account filter
| Panel | What it shows |
|-------|---------------|
| **Queries over time** | Query volume per account. |
| **Latest 50 queries** | Agent SPL with account, tool, real time window, risk band, run time and result count. |
| **Most expensive queries** | Top queries by run time, with events scanned and results. |
| **Tool calls — volume, failures, latency** | From the official MCP server's own log: per account and tool. |
| **Rejected logins by source IP** | Invalid / expired tokens. |
| **SPL refused by the MCP server and failed tool calls** | What the server rejected and why. |

The last three read `_internal` sourcetype `mcp_monitoring_dashboard` and stay empty when the official Splunk MCP Server app is not installed on the search head.

### Risk — last 7 days
| Panel | What it shows |
|-------|---------------|
| **Risky queries % · MEDIUM+** | The **ⓘ** by the title lists the weights on hover. |
| **Highest risk band / Worst offender** | Worst single-query band; account with the highest cumulative risk ("none" when clean). |
| **What was flagged** | Hit counts per pattern. |
| **Risk band distribution** | Risky queries per band. |
| **Top offending queries** | The SPL bodies driving the score, with band, accounts, tools and window. |

### Access — time-range picker
| Panel | What it shows |
|-------|---------------|
| **MCP accounts** | Every account that is an MCP client by any signal — capability, provenance, registration, user-agent — with roles and volumes. |
| **User × Tool** | Policy vs. actual use: **✓** may use · **✓ used** · **✗** off-limits by your policy · **✗ USED** off-limits but used (violation) · **● used** used without a capability grant on record. |
| **Searchable index scope per MCP account** | The real data boundary — which indexes each account's roles may search (own + inherited). |
| **MCP clients seen on REST** | Clients whose user-agent matches `mcp_user_agents.csv` or that hit the MCP endpoint (`/services/mcp`) — where custom / community MCP servers surface. `admin` is not filtered here. |

---

## Liveness &amp; heartbeats

The **MCP server liveness** panel on *Overview* reads the `mcp_heartbeat` KV collection and layers real query activity on top, **per MCP**:

- **`● UP`** — heartbeat ≤ 11 min old **and** this MCP ran at least one query in the last hour.
- **`◐ IDLE`** — fresh heartbeat, but this MCP ran no queries in the last hour.
- **`● ALIVE`** — fresh heartbeat from a custom MCP whose row has no `user`, so activity cannot be attributed to it.
- **`○ STALE`** — no fresh heartbeat.

How activity is attributed: the official server by its provenance stamp; a custom MCP by the optional `user` field on its heartbeat row (the Splunk account it authenticates as).

- **Official Splunk MCP Server** → auto-heartbeated: the scheduled search *MCP-Watch - Heartbeat - Official MCP Server* writes a heartbeat every 5 min while the app is enabled. **This proves the app is installed and enabled, not that the endpoint answers** — read it together with the queries column and the tool-call panels on *Activity*.
- **Custom / external MCP** → must send its own heartbeat. Have the MCP, or a sidecar next to it, upsert one row every ~60s:

```bash
curl -sk -u <user>:<pass> \
  "https://<splunk-host>:8089/servicesNS/nobody/mcp_watch/storage/collections/data/mcp_heartbeat/batch_save" \
  -H "Content-Type: application/json" \
  -d "[{\"_key\":\"my-mcp\",\"mcp_id\":\"my-mcp\",\"last_seen\":$(date +%s),\"host\":\"$(hostname)\",\"kind\":\"custom\",\"user\":\"my_mcp_account\"}]"
```

The sending account needs write access to the collection (roles `admin`, `power` or `sc_admin` by default; extend in `local.meta`).

---

## Risk scoring

Each query gets a **risk score** = weighted sum of detected patterns, plus situational bonuses:

| Signal | Weight |
|--------|:------:|
| export / script / destroy command — `outputcsv`, `outputlookup`, `collect`, `mcollect`, `meventcollect`, `tscollect`, `sendemail`, `sendalert`, `dump`, `script`, `run`, `runshellscript`, `delete` | **+15** |
| wildcard index — `index=*`, `index="*"`, `index=_*`, `index IN (*)` | +5 |
| `dbinspect index=*` | +4 |
| overly-wide time window (≥ 30 days, real dispatched range) | +3 |
| event search over all time (no bound at all) | +3 |
| `\| savedsearch` — body not inspectable | +1 |
| `len(_raw)` | +1 |
| *bonus:* off-hours (before 07:00 / after 19:00) **and** risky | +2 |
| *bonus:* huge result set (> 100k rows) **and** risky | +5 |

**Risk band (per query):** `CRITICAL ≥ 15` · `HIGH ≥ 8` · `MEDIUM ≥ 3` · `LOW ≥ 1` · `NONE = 0`.

The headline KPI is **Risky queries %** — the share of queries at the **MEDIUM band or higher** (`risk_score ≥ 3`), bounded 0–100%, lower is better.

**Where the time window comes from.** An inline `earliest=` in the SPL wins (as in Splunk itself); otherwise the dispatched range on the audit event (`apiStartTime` / `apiEndTime`) is used. "All time" means an event search with neither — generating commands such as `| rest` or `| inputlookup` are exempt because they have no time dimension.

**Known limits of pattern matching.** The checks read the SPL text: a pattern inside a quoted string literal still matches (false positive), absolute date strings in `earliest=` are not parsed, and the body of a saved search run through `| savedsearch` / the `splunk_run_saved_search` tool is invisible (hence its own flag).

---

## Reports & alerts

**Reports** (on demand — not scheduled; the dashboards run their own searches):
- `MCP-Watch - Daily Query Volume` — per-account daily query counts (7d).
- `MCP-Watch - Anti-Pattern Offenders` — per-account weighted risk breakdown (7d).
- `MCP-Watch - REST Endpoint Distribution` — top REST endpoints (24h).
- `MCP-Watch - Top SPLs` — most frequent agent queries (24h).

**Alerts** (scheduled; tracked in *Triggered Alerts*, no action wired by default — attach e-mail / webhook as needed). Each offending query is its own alert and suppression is **per user**, so one noisy account never hides another:

| Alert | Fires when | Severity | Schedule |
|---|---|---|---|
| `Alert - Export or Delete Command Used` | an agent runs an export / script / destroy command | 5 (critical) | every 5 min |
| `Alert - Wildcard Index Used` | an agent searches all indexes | 4 | every 5 min |
| `Alert - Overly Wide Time Range` | an agent's search spans ≥ 30 days, or all time | 3 | every 5 min |
| `Alert - MCP Authentication Failures` | one source IP gets ≥ 5 rejected MCP logins in 15 min | 4 | every 5 min |
| `Alert - Unlisted MCP Account` | an account not in `mcp_users.csv` runs MCP-stamped searches | 3 | hourly |

**Scheduled housekeeping:** `MCP-Watch - Heartbeat - Official MCP Server` (every 5 min; writes nothing if that app isn't installed).

**Self-test:** `MCP-Watch - Self-Test - Anti-Pattern Regex` (manual) — validates detection against `lookups/regex_fixtures.csv` (80 cases); all-PASS means the patterns behave as documented.

---

## Access model (important)

In the official Splunk MCP Server, **tool enablement is global** (no per-user field). Per-user reality is:
- **Can a user call MCP tools at all?** → the `mcp_tool_execute` capability (granted via role).
- **What data can they reach?** → their own Splunk RBAC (searchable index scope).

The **User × Tool matrix** therefore shows two things side by side: a **governance policy** you maintain in `lookups/mcp_tool_denied.csv` (rows of `user,tool` you consider off-limits) and **what each account actually used**. The policy is a *visibility/intent* layer — the MCP server does not enforce per-tool-per-user denial — which is exactly why a **✗ USED** cell matters. For hard enforcement, restrict the underlying capability the tool needs, or front the MCP server with a policy proxy.

---

## Configuration files (`lookups/`)

| File | Purpose |
|------|---------|
| `mcp_users.csv` | Registered MCP service accounts (`user,role,description`). Optional for the official server, **required for custom MCP servers**. |
| `mcp_excluded_users.csv` | Splunk-internal identities (`user,scope,reason`). `scope=all` → filtered everywhere; `scope=capability` → hidden only from the capability-based account list (the default `admin` row). |
| `mcp_tool_denied.csv` | Optional governance deny policy (`user,tool`); drives the ✗ cells in the access matrix. |
| `mcp_tool_catalog.csv` | Reference catalog of MCP tool names + categories. |
| `mcp_user_agents.csv` | Wildcard user-agent patterns (`useragent_pattern,client_label`, case-insensitive) used to label MCP clients on the REST side. |
| `mcp_heartbeat` *(KV)* | Liveness heartbeats — one row per MCP (`mcp_id`, `last_seen`, `host`, `kind`, optional `user`). |
| `regex_fixtures.csv` | Test fixtures for the detection self-test. |

---

## Notes & limits

- **What is and is not seen.** With the official Splunk MCP Server everything is automatic (provenance + server telemetry). A custom MCP server is seen through `mcp_users.csv` (its searches), `mcp_user_agents.csv` / the MCP endpoint (its REST calls) and its heartbeat. A custom MCP that searches through a shared account nobody registered, with a generic user-agent, is **not** detected.
- **Distributed deployments.** Install on search heads. Indexer-side `remote_*` audit copies are ignored and all `| rest` calls are pinned to the local search head. The server-telemetry panels read the official server's log from `_internal`; in a search head cluster, forward the search heads' `_internal` to the indexers (standard practice) so every member sees it.
- **Permissions.** The **Access** dashboard runs `| rest /services/authentication/users` and `/authorization/roles`, so a viewer needs a role with `list_users` / REST access (admin / power / sc_admin). Everything else only needs read access to `_audit` and `_internal`.
- **Nothing is exported globally** — macros, lookups and searches are private to the app.
- **Privacy:** processes audit metadata only. No data leaves your Splunk environment. No telemetry of its own.

---

## Support

Community-supported. Questions, bugs, or feature requests:
- **Email:** alperkeske@gmail.com
- **Issues:** open an issue on the project repository.

## Disclaimer

This is a **personal, independently developed** project, created and maintained by the author in a personal capacity. It is **not affiliated with, sponsored by, endorsed by, or connected to the author's employer or any other organization**, and does not represent the views, work product, or interests of any such party.

The software is provided **"as is"**, without warranty of any kind (see the Apache 2.0 license). It was **built with AI assistance (Anthropic's Claude)** and may contain errors — bug reports and fixes are welcome via the project's [issues](https://github.com/ALPERKESKE/mcp-watch/issues).

Splunk, Splunkbase, and related marks are trademarks of their respective owners; this project is an independent third-party work and is **not affiliated with or endorsed by Splunk LLC / Cisco**. "Splunk" is used only in a referential manner to indicate compatibility.

## License & author

Apache License 2.0 — see `LICENSE`. · alper keske · 2026 · alperkeske@gmail.com
