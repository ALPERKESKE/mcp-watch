# MCP-Watch for Splunk

**Zero-dependency visibility & governance for AI agents (MCP servers) operating against Splunk.**

When an AI agent (Claude, Cursor, …) talks to Splunk over the Model Context Protocol, it leaves a rich trail in `_audit` and `_internal` — but no native dashboard surfaces it. MCP-Watch turns those traces into an operations- and governance-ready view: which queries each agent runs, through which MCP tool, over what time window, at what cost, how risky, and which accounts and source IPs are behind them.

- **Version:** 1.3.0 · **License:** Apache 2.0
- **What's new in 1.3:**
  - **Sensitive indexes.** List the indexes that matter in `mcp_sensitive_indexes.csv`; every agent query that names one, or reaches one through a wildcard or `index!=...`, is scored HIGH, alerted on and shown on *Risk*.
  - **Permission-change alert** — tells you when the roles, rights or searchable indexes of an agent account change; *Access* shows inherited roles and marks administrators.
  - **Settings menu** for administrators — switch and test the alerts, manage the e-mail recipients and edit the lists in the browser.
  - **New-behaviour alerts** — first use of an index or tool, query-volume spikes, and bulk reads of raw data.
  - **AI use outside MCP** — who uses the Splunk AI Assistant and the `| ai` command (*Activity*).
  - **Your lists survive upgrades.** Up to 1.2, installing a new version replaced `mcp_users.csv` and the other lists with the shipped ones.
  - **Detection no longer reads a shortened query.** Splunk's own `search` field stops at the first single quote; 1.3 parses the raw event. Many ways to slip past the checks are closed.
  - See `CHANGELOG.md` for the full list.
- **Dependencies:** none — no CIM, no Add-on Builder, no companion apps. Reads built-in `_audit` / `_internal` in place.
- **Compatibility:** Splunk Enterprise & Cloud 9.x / 10.x; 1.3.0 was tested on Splunk Enterprise 9.4 and 10.4 (standalone). Standalone, distributed and search-head-cluster deployments (install on search heads).
- **No restart required** — ships only search-time knowledge objects (no index-time config, inputs, or binaries).
- **AppInspect:** passes `--mode precert` and `--included-tags cloud` with **0 failures** (one informational notice that the app uses a KV-store collection — no action required).

---

## Install

1. **Install the app** — Splunk Web → *Apps → Install app from file*, or extract to `$SPLUNK_HOME/etc/apps/mcp_watch`. No restart needed. On a search head cluster, deploy through the Deployer.
2. **Official Splunk MCP Server: nothing else to do.** Open **Apps → MCP-Watch**; agents show up as soon as they run a query.
3. **Register the accounts you expect** *(recommended; required for a custom MCP server)* — under *Settings → Lookup settings*, or in `lookups/mcp_users.csv`:
   ```csv
   user,role,description
   claude_mcp,mcp_agent,Primary Claude MCP service account
   cursor_mcp,mcp_agent,Cursor IDE MCP account
   ```
   - For a **custom / community MCP server** (no provenance stamp) this list is the only way its searches are recognised: every search by a listed user counts as agent traffic.
   - For the **official server** it is an acknowledgement list: an account that produces MCP-stamped searches but is not listed raises the *Unlisted MCP Account* alert and shows as "NO — unregistered" on Overview.
4. **List your sensitive indexes** *(recommended)* — under *Settings → Lookup settings*, or in `mcp_sensitive_indexes.csv` (`index,reason`; wildcards such as `fin*` are allowed). The list ships empty, and the sensitive-index checks stay silent until you fill it.
5. **(Splunk Cloud only)** if your audit/internal indexes are remapped, override the `audit_index` / `internal_index` macros in `local/macros.conf`.

Viewers need read access to `_audit` and `_internal`.

**Upgrading from 1.2 or earlier.** Your lists in `lookups/` are kept from this version on. If an *earlier* upgrade already reset them, restore them from a backup. On a search head cluster, push the bundle with `-preserve-lookups true`.

> **Confirm attribution:** `index=_audit action=search info=granted earliest=-1h | stats count by user` — the user(s) owning your MCP traffic should appear here.

---

## Dashboards

Four dashboards, a *Settings* menu (alerts, mail, lookups) and *More* (reports and search).

### Overview — last 24h
| Panel | What it shows |
|-------|---------------|
| **Last MCP activity** | Minutes since the last request from an MCP client (green < 15m, amber, red); "no data" if there was none in 24 h. |
| **Queries / Active accounts / Risky queries** | Headline numbers. Risky = MEDIUM band or higher (see *Risk scoring*). |
| **Queries by account** | Timechart. |
| **Queries by tool** | Which MCP tool dispatched the searches (from provenance). |
| **MCP accounts** | Per account: how it was detected, whether it is registered in `mcp_users.csv`, query count, max risk. |
| **MCP server status** | Per-MCP heartbeat status (see *Liveness & heartbeats*). |

### Activity — time-range picker + account filter
| Panel | What it shows |
|-------|---------------|
| **Queries over time** | Query volume per account. |
| **Latest 50 queries** | Agent SPL with account, tool, real time window, risk band, run time and result count. |
| **Slowest queries** | Top queries by run time, with events scanned and results. |
| **Tool calls** | From the official MCP server's own log: per account and tool. |
| **Rejected logins** | Invalid / expired tokens. |
| **Refused and failed calls** | What the server rejected and why. |
| **AI use outside MCP** | Splunk AI Assistant prompts and `\| ai` searches per account, for all accounts, and whether a third-party LLM was enabled. Prompt texts are not shown. |

The tool-call, rejected-login and refused-SPL panels read `_internal` sourcetype `mcp_monitoring_dashboard` and stay empty when the official Splunk MCP Server app is not installed on the search head.

### Risk — last 7 days
| Panel | What it shows |
|-------|---------------|
| **Risky queries** | Share of queries rated MEDIUM or higher. Hover *How queries are scored* for the weights. |
| **Highest risk / Riskiest account** | Worst single-query band; account with the highest cumulative risk ("none" when clean). |
| **What was flagged** | Hit counts per pattern. |
| **Risk levels** | Risky queries per band. |
| **Sensitive indexes** | Per listed index and account: queries, rows returned, tools, last access. |
| **First-time use** | Index or tool an account had never used before (accounts with at least 7 days of history). |
| **Riskiest queries** | The SPL bodies driving the score, with band, accounts, tools and window. |

### Access — time-range picker
| Panel | What it shows |
|-------|---------------|
| **MCP accounts** | Every account that is an MCP client by any signal — capability, provenance, registration, user-agent — with roles and volumes. **roles** also names the roles each one inherits from. Amber with the word *administrator* means the account can change anything in Splunk, including this app. Click the cell for the full list of the account's rights (capabilities). |
| **Tools by account** | Tools that were used or are denied: **✓ used** · **✗** denied by your policy · **✗ USED** denied but used (violation) · **● used** used without a capability grant on record · empty = not used. Covers `saia_*` tools and accounts without the MCP capability. |
| **Index access** | The real data boundary — which indexes each account's roles may search (own + inherited). |
| **MCP clients** | Clients whose user-agent matches `mcp_user_agents.csv` or that hit the MCP endpoint (`/services/mcp`) — where custom / community MCP servers surface. `admin` is not filtered here. |

### Settings
Three pages in the menu under *Settings*, visible to administrators only (roles `admin` and `sc_admin`). To let another role in, give it read access to the views `mcp_alerts`, `mcp_mail` and `mcp_lists`; it can then look, but not change anything.

| Page | What you do there |
|------|-------------------|
| **Alert settings** | Switch each alert on or off; see severity, findings in the last 24 h and the last trigger. **Test** runs the alert's search now and tells you how many matches it finds; it triggers and sends nothing. **Edit** opens the normal Splunk alert page. Below: the last 20 triggers with the accounts involved and a link to the results (Splunk keeps those for 24 h). |
| **Mail settings** | The list of recipients and how many alerts each one gets; add or remove an address for all alerts at once. Needs a mail server in Splunk's e-mail settings; the page warns if none is set, or if a recipient's domain is not on Splunk's allowed list. Messages name the alert and the account (for *Permissions Changed* also what was added and removed), never the query text. |
| **Lookup settings** | Edit the five lists described in *Configuration files* in the browser: add, change and remove rows, then **Save**. If someone else changed the list meanwhile, nothing is overwritten. |

The alerts are ordinary Splunk alerts and the lists ordinary lookup files, so changes made elsewhere in Splunk show up here too, and an app upgrade keeps them.

---

## Liveness &amp; heartbeats

The **MCP server status** panel on *Overview* reads the `mcp_heartbeat` KV collection and layers real query activity on top, **per MCP**:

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
| sensitive index — any index in `mcp_sensitive_indexes.csv` | +8 |
| `\| ai` — results handed to a language model | +5 |
| bulk raw read — ≥ 10,000 rows without aggregation | +3 |
| `len(_raw)` | +1 |
| *bonus:* off-hours (before 07:00 / after 19:00) **and** risky | +2 |
| *bonus:* huge result set (> 100k rows) **and** risky | +5 |

**Risk band (per query):** `CRITICAL ≥ 15` · `HIGH ≥ 8` · `MEDIUM ≥ 3` · `LOW ≥ 1` · `NONE = 0`.

The headline KPI is **Risky queries %** — the share of queries at the **MEDIUM band or higher** (`risk_score ≥ 3`), bounded 0–100%, lower is better.

**Where the time window comes from.** The widest of: each inline `earliest=` / `latest=` pair (subsearches included, absolute dates understood) and the range splunkd reports for the search. "All time" means an event search without a start time; an inline `latest=` without `earliest=` is all time in Splunk, whatever the time picker said. Generating commands such as `| rest` or `| inputlookup` are exempt.

**Known limits.** The checks read the SPL text. A pattern inside a quoted string literal still matches (false positive). What a macro, a saved search, a data model or a role's default indexes resolve to is not in the audit event, so such queries are only flagged as *not inspectable*; the same goes for SPL2. For a query longer than about 8,000 characters the full text is known only after the search has ended.

---

## Reports & alerts

**Reports** (on demand — not scheduled; the dashboards run their own searches):
- `MCP-Watch - Daily Query Volume` — per-account daily query counts (7d).
- `MCP-Watch - Anti-Pattern Offenders` — per-account weighted risk breakdown (7d).
- `MCP-Watch - REST Endpoint Distribution` — top REST endpoints (24h).
- `MCP-Watch - Top SPLs` — most frequent agent queries (24h).

**Alerts** (scheduled; tracked in *Triggered Alerts*, no action wired by default). Switch them on or off and set e-mail addresses under *Settings*; for a webhook or another action use *Edit* there. Each offending query is its own alert and suppression is **per user**, so one noisy account never hides another:

| Alert | Fires when | Severity | Schedule |
|---|---|---|---|
| `Alert - Export or Delete Command Used` | an agent runs an export / script / destroy command | 5 (critical) | every 5 min |
| `Alert - Wildcard Index Used` | an agent searches all indexes | 4 | every 5 min |
| `Alert - Overly Wide Time Range` | an agent's search spans ≥ 30 days, or all time | 3 | every 5 min |
| `Alert - Sensitive Index Accessed` | an agent searches an index in `mcp_sensitive_indexes.csv` | 4 | every 5 min |
| `Alert - Bulk Raw Data Read` | one account pulls ≥ 50,000 unaggregated rows in an hour | 4 | hourly |
| `Alert - First-Time Index or Tool` | an account uses an index or tool for the first time (after 7 days of learning) | 3 | hourly |
| `Alert - Query Volume Spike` | ≥ 50 queries in an hour and > 3× the account's usual active hour | 3 | hourly |
| `Alert - MCP Authentication Failures` | one source IP gets ≥ 5 rejected MCP logins in 15 min | 4 | every 5 min |
| `Alert - MCP Account Permissions Changed` | the roles, rights or searchable indexes of an MCP account changed, also through an edited or inherited role | 4 | hourly |
| `Alert - Unlisted MCP Account` | an account not in `mcp_users.csv` runs MCP-stamped searches | 3 | hourly |

**Scheduled housekeeping:** `MCP-Watch - Heartbeat - Official MCP Server` (every 5 min; writes nothing if that app isn't installed), `MCP-Watch - Baseline - Indexes and Tools per Account` (hourly; learns what each account uses, needed by the *First-Time* alert) and `MCP-Watch - Baseline - Permissions per Account` (hourly; needed by the *Permissions Changed* alert). None of them is an alert; leave them on.

**About *Permissions Changed*:** the first check of an account only records it. A change that is undone within the same hour can be missed, and the alert does not say who made it. A Splunk upgrade or a new app that adds capabilities to a role is reported too, once per account.

**Self-test:** `MCP-Watch - Self-Test - Anti-Pattern Regex` (manual) — validates detection against `lookups/regex_fixtures.csv` (128 cases); all-PASS means the patterns behave as documented.

---

## Access model (important)

What an account can do is decided in Splunk and in the MCP server, not here:
- **Can a user call MCP tools at all?** → the `mcp_tool_execute` capability (granted via role).
- **Which tools?** → since version 1.3 the official MCP server lets admins map roles to tools; before that, tool enablement was global.
- **What data can they reach?** → their own Splunk RBAC (searchable index scope).

`mcp_tool_denied.csv` (rows of `user,tool`) is your own **policy on paper**: MCP-Watch does not block anything, it shows **✗ USED** when an account used a tool you listed. For a custom MCP server use the inferred names shown in the table (for example `run_query`).

### Harden the agent account

An account that has, or inherits, the `admin` role can edit this app's macros and lists and thereby switch its own monitoring off. Only `admin` and `sc_admin` may write here (`power` no longer can), but that does not stop an agent that *is* an admin. Give agents a dedicated role that inherits from `user`, add `mcp_tool_execute` and limit its searchable indexes. Mind that index access is inherited too, and `user` may search every non-internal index (`*`) by default: narrow it with *Disallowed indexes* on the agent role, or do not inherit from `user`. *Index access* on *Access* shows the result. **roles** on *Access* shows who still has too much.

---

## Configuration files (`lookups/`)

The easiest way to edit these is *Settings → Lookup settings*.

Lists you edit are shipped as `*.csv.default`; Splunk turns them into `*.csv` on first use and never overwrites an existing `*.csv`. Thresholds are macros: `mcp_bulk_query_rows`, `mcp_bulk_hourly_rows`.

| File | Purpose |
|------|---------|
| `mcp_users.csv` | Registered MCP service accounts (`user,role,description`). Optional for the official server, **required for custom MCP servers**. |
| `mcp_excluded_users.csv` | Splunk-internal identities (`user,scope,reason`). `scope=all` → filtered everywhere; `scope=capability` → hidden only from the capability-based account list (the default `admin` row). |
| `mcp_sensitive_indexes.csv` | Indexes to watch (`index,reason`), wildcards allowed. Ships empty. |
| `mcp_tool_denied.csv` | Optional governance deny policy (`user,tool`); drives the ✗ cells in the access matrix. |
| `mcp_tool_catalog.csv` | Reference catalog of MCP tool names + categories. |
| `mcp_user_agents.csv` | Wildcard user-agent patterns (`useragent_pattern,client_label`, case-insensitive) used to label MCP clients on the REST side. |
| `mcp_heartbeat` *(KV)* | Liveness heartbeats — one row per MCP (`mcp_id`, `last_seen`, `host`, `kind`, optional `user`). |
| `mcp_baseline` *(KV)* | Indexes and tools each account has used, with first / last use. Maintained hourly. |
| `mcp_permissions` *(KV)* | Roles, rights and searchable indexes of each MCP account at the last hourly check, and the last change. Readable by administrators only. |
| `regex_fixtures.csv` | Test fixtures for the detection self-test. |

---

## Notes & limits

- **What is and is not seen.** With the official Splunk MCP Server everything is automatic (provenance + server telemetry). A custom MCP server is seen through `mcp_users.csv` (its searches), `mcp_user_agents.csv` / the MCP endpoint (its REST calls) and its heartbeat. A custom MCP that searches through a shared account nobody registered, with a generic user-agent, is **not** detected.
- **Distributed deployments.** Install on search heads. Indexer-side `remote_*` audit copies are ignored and all `| rest` calls are pinned to the local search head. The server-telemetry panels read the official server's log from `_internal`; in a search head cluster, forward the search heads' `_internal` to the indexers (standard practice) so every member sees it.
- **Permissions.** The **Settings** pages are visible to administrators only. The lists and alerts behind them stay readable for other users of the app, because the dashboards need them. Trigger history needs read access to `_audit`. The **Access** dashboard runs `| rest /services/authentication/users` and `/authorization/roles`, so a viewer needs a role with `list_users` / REST access (admin / power / sc_admin). Everything else only needs read access to `_audit` and `_internal`.
- **Nothing is exported globally** — macros, lookups and searches are private to the app.
- **Privacy:** reads audit data in place, including the SPL people and agents ran. The Splunk AI Assistant stores full conversations in `_audit`; MCP-Watch shows only who used it and how often, never the text. No data leaves your Splunk environment unless you turn on alert e-mails or another alert action. No telemetry of its own.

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
