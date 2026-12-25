# Changelog

All notable changes to **MCP-Watch for Splunk** are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/), and this project
adheres to [Semantic Versioning](https://semver.org/).

---

## [1.3.0] — 2026-12-25

Closes the ways a query could slip past the checks, stops upgrades from
resetting your lists, and adds sensitive-index, new-behaviour and AI-use
monitoring. Tested on Splunk 9.4 and 10.4 with Splunk MCP Server 1.1.3.

### Upgrade notes

- **Your lists are kept from now on.** Installing 1.1 or 1.2 over an older
  version replaced `mcp_users.csv`, `mcp_tool_denied.csv`,
  `mcp_excluded_users.csv` and `mcp_user_agents.csv` with the shipped files.
  Check them once and restore from a backup if needed.
- **Risk numbers will change**: more queries are recognised, and some false
  alarms are gone.
- **The `power` role can no longer edit** the app's macros, lists and searches
  (heartbeats excepted).
- "First-time" alerts start after 7 days of history per account.

### Added

- **Sensitive indexes**: `mcp_sensitive_indexes.csv`, flag
  `is_sensitive_index` (+8), alert and panel. Matches names, wildcards in
  either direction and `index!=...`.
- **Alerts** *First-Time Index or Tool*, *Query Volume Spike* and *Bulk Raw
  Data Read*; KV collection `mcp_baseline`; "First-time use" panel.
- **Alert** *MCP Account Permissions Changed*: roles, rights or searchable
  indexes of an MCP account changed, also when only its role was edited.
  Checked hourly; KV collection `mcp_permissions`.
- **Settings menu** with three pages, for administrators only. *Alert settings*: switch each alert on or
  off, test it, see what triggered. *Mail settings*: the list of e-mail
  recipients. *Lookup settings*: edit the five lists in the browser. Uses the
  ordinary Splunk alerts and lookup files.
- **AI use outside MCP**: Splunk AI Assistant conversations (who, how often,
  third-party LLM) and `| ai` searches by any account.
- Coloured title bar on every dashboard panel, shorter panel titles, and the
  explanations at the bottom of the panels.
- Flags `is_llm_command` (+5) and `is_bulk_raw` (+3).
- *Access* shows from which roles an MCP account inherits, marks
  administrators, and lists all rights of an account on click.
- Tool catalog covers MCP server 2.2 (14 → 65 tools).
- Self-test: 80 → 128 cases, including whole raw audit events.

### Fixed

- **Everything after the first single quote was invisible to the checks**
  (`| eval a='b' | delete` scored 0), because Splunk's automatic `search` field
  ends there. SPL longer than about 8,000 characters was cut as well.
- **Undetected**: `index::*`; `index!=x`; a comment between the pipe and the
  command; `summaryindex` / `sumindex`; `earliest=-y`; absolute dates; a wide
  subsearch behind a narrow main search; `latest=` without `earliest=`; macros.
- **False alarm**: `earliest=-60d latest=-59d` counted as 60 days.
- **Cost and time range were missing for cancelled and failed searches.**
- Multi-line SPL was shown with its first line only, and an agent's own
  trailing `| head N` was removed from the display.
- **Tool matrix**: `saia_*` calls never appeared, and a denied tool used by an
  account without the MCP capability was not reported as a violation. The table
  now lists tools as rows and only those used or denied.
- *Overview* and *Risk* said "0 min ago" and a green "0 %" when there was
  nothing to show; they now say "no data".
- Documentation: not every MCP tool runs as a search; tool access can be mapped
  to roles since MCP server 1.3.

---

## [1.2.0] — 2026-11-21

Detection overhaul after a full review against a live Splunk 10.4 + Splunk MCP
Server 1.1.3 instance. The headline: MCP traffic is now found through the
provenance stamp in `_audit`, so the app works with **no lookup editing** for
the official server. Several detections that silently did nothing are fixed.

### Upgrade notes (behaviour changes)

- **`mcp_audit_searches` now ends in transforming commands.** Custom searches
  that appended `earliest=` / `user=` directly after the macro must move the
  time range to dispatch settings and use `| search user=...`.
- **`is_no_time_bound` has weight 3** (was 0) because it is now accurate — it
  means "an event search that really ran over all time". Expect "Risky
  queries %" to change.
- **The four reports are no longer scheduled.** No dashboard ever read their
  results; they only consumed scheduler slots. Re-enable scheduling locally if
  you e-mail them.
- **`admin` is no longer hidden from traffic-based detection** (REST, audit).
  It stays hidden from the capability-based account list. `mcp_excluded_users.csv`
  gains a `scope` column; a local copy without it keeps the old behaviour.
- **Objects are no longer exported globally** (`export = system` removed).
  Searches in other apps that used MCP-Watch macros must be moved into this app.
- **Alerts are per-result with per-user suppression** and use a 5-minute
  non-overlapping window.

### Changed

- **Dashboards consolidated from six to four**: *Overview*, *Activity*,
  *Risk* (was Quality & Hygiene), *Access*. Getting Started and MCP Detection
  (REST) are gone as separate pages — setup is a two-line note on Overview
  (none is needed for the official server) and the REST client table lives on
  Access. Low-value panels removed (unique / top SPL bodies, REST endpoint and
  status-code charts, inferred-tool charts, off-hours pie). Reports and Search
  moved under a single *More* menu. View ids are unchanged for the four that
  remain, so bookmarks keep working.

### Added

- **Provenance-based detection.** Any search stamped
  `provenance="MCP:<server>:<tool>"` is MCP traffic regardless of account.
  New fields `mcp_tool`, `mcp_server`, `mcp_detected_by` on every query.
- **Real time windows.** `time_window_days` from the inline `earliest=` or, when
  the range was passed as an API parameter, from `apiStartTime` / `apiEndTime`
  on the audit event.
- **Query cost.** `result_count`, `event_count`, `scan_count`,
  `total_run_time` joined from the `info=completed` audit event; new "Most
  expensive queries" panel.
- **MCP server telemetry** (`mcp_server_telemetry` macro, panels on
  *Activity*) — tool calls by account and tool with latency, rejected logins
  by source IP, SPL refused by the server's safety check.
- **Alert - Unlisted MCP Account** — MCP-stamped searches from an account not
  in `mcp_users.csv`.
- **Alert - MCP Authentication Failures** — ≥ 5 rejected logins per source IP
  in 15 minutes.
- **`is_opaque_savedsearch`** flag for `| savedsearch` (what the
  `splunk_run_saved_search` tool dispatches) — its body cannot be inspected.
- **MCP endpoint detection.** A hit on `/services/mcp` marks an MCP client even
  with a generic user-agent (`node`, `undici`, `curl`).
- **Access matrix shows actual use**: `✓ used`, `● used`, and `✗ USED` for a
  tool that your deny policy forbids but the account called anyway.
- Overview: "Queries by MCP tool" and "MCP accounts seen" (registered /
  unregistered) panels. Optional `user` field on heartbeat rows.
- `app.manifest`: `supportedDeployments` and `targetWorkloads` declared.
- Self-test fixtures: 51 → 80 cases, including dispatched-range cases.

### Fixed

- **`result_count > 100k` bonus never fired.** `result_count` exists only on
  the completion event; the app read only `info=granted`.
- **Wide-time detection was blind to MCP traffic.** It parsed only an inline
  `earliest=-<n><unit>`; MCP servers pass the range out of band. Also missed:
  `earliest=0` / `earliest=1` (all time), quarters, long unit names.
- **Wildcard-index bypasses**: `index="*"`, `index IN (*)`, `index=_*` scored 0.
- **Export / delete list incomplete**: `mcollect`, `meventcollect`,
  `tscollect`, `sendalert`, `dump`, `script`, `run`, `runshellscript` added.
- **Automatic `provenance` extraction is unreliable** — it returns the first
  occurrence, which is the SPL text when the query itself mentions
  `provenance=`. The real stamp is now extracted explicitly.
- **Real MCP clients were not recognised on the REST side** — the shipped
  user-agent patterns matched none of the clients actually observed.
- **Liveness status was global, not per MCP** — one active agent turned every
  fresh heartbeat to UP. Activity is now attributed per MCP; README states
  plainly that the official heartbeat proves "app enabled", not "endpoint
  answers".
- **"Worst offender" named an account even when every score was 0.**
- **"Highest risk band" carried colour options that cannot apply to a text
  value**; removed.
- **Alerts could drop offenders**: overlapping 15-minute windows plus a global
  30-minute suppression hid a second account's violation.
- **`| rest` calls were not pinned to the local search head** — in a
  distributed search they also queried the indexers. All now use
  `splunk_server=local`.
- **Indexer-side `remote_*` audit copies** are excluded, so distributed
  deployments do not multiply query counts.
- **Index scope panel ignored inherited indexes** (`imported_srchIndexesAllowed`).
- **Matrix mixed two tool vocabularies** (catalog names and REST-inferred
  names) for official-server accounts.
- **Telemetry fields were doubled** where the server app's JSON auto-extraction
  and `spath` both applied, double-counting `stats ... by`.
- Base searches now end in an explicit `| fields` list; Activity Timeline no
  longer forces a 1-hour span on long ranges.

### Removed

- `default/setup.xml.disabled` (dead file carrying a personal default).
- `export = system` on all objects.

### Documentation

- `DOCUMENTATION.md` rewritten: it described 1.1.1, listed wrong weights
  (5/4/3/2/1), wrong lookup columns for `mcp_user_agents.csv`, and "v1.2
  shipped" features under a 1.1.x version.
- Stale comments corrected in `app.conf`, `savedsearches.conf`,
  `default.meta`, `collections.conf`, `transforms.conf`.

---

## [1.1.2] — 2026-10-06

Maintenance release. Four dashboard-correctness fixes found in a full
static + live review; no new features.

### Fixed

- **User × Tool matrix and Searchable-index-scope panels now see roles that
  *inherit* `mcp_tool_execute`.** Both panels filtered roles with
  `capabilities=mcp_tool_execute`, which only matches capabilities assigned
  *directly* to the role. A role that inherits the capability through
  `imported_roles` (e.g. an `mcp_agent` role importing `power`) matched
  nothing, so the "official ✓ granted / ✗ denied" half of the matrix rendered
  empty and capability-granted accounts with no REST traffic disappeared from
  the index-scope panel entirely. Both subsearches now also match
  `imported_capabilities=mcp_tool_execute`.
- **"Last MCP activity" KPI no longer stays green on housekeeping traffic.**
  The panel did not apply the `mcp_excluded_users` filter, so the official MCP
  Server's own credential/housekeeping REST calls (run as `splunk-system-user`
  with the same `Splunk_MCP_Server/*` user-agent as real traffic) kept the KPI
  perpetually fresh even with zero real agent activity. The panel now excludes
  those identities, and its empty state renders N/A instead of "-1 min ago".
- **Activity Timeline's two REST panels now honor the time picker.** Their SPL
  contained an inline `earliest=-24h`, which overrides the dispatched
  `$tr.earliest$`/`$tr.latest$` tokens — picking any range outside the last
  24 h produced empty or misleading panels. The inline modifier is removed and
  the panel titles no longer claim "(24h)".
- **Removed the non-functional eventtypes and tags.** Splunk eventtype
  definitions cannot contain pipes or subsearches, so `is_mcp_query`,
  `is_anti_pattern_query` and `is_high_risk_query` (and the tags bound to
  them) silently matched nothing since v1.0. Verified live: the macro returned
  events while `eventtype=is_mcp_query` returned 0 over the same range. Use
  the macros directly instead.

### Docs

- README / DOCUMENTATION liveness text updated to the 11-min freshness window
  shipped in 1.1.1 (both still said 6 min), and the heartbeat row now names
  the real key `mcp_id=splunk-mcp-server` (was documented as `official`).

---

## [1.1.1] — 2026-05-28

Maintenance release. Three correctness/reliability fixes, no new features.
All anti-pattern self-test fixtures (`regex_fixtures.csv`) pass.

### Fixed

- **Wide-time-range detection no longer has blind spots.** `is_overly_wide_time`
  used a single regex that silently missed `-5w`…`-9w` windows (35–63 days) and
  `-100d`…`-299d` windows (the alternation required ≥2 digits for weeks and a
  leading 3–9 digit for days), and also missed `-10mon`/`-20mon`/`-10y` because
  of the embedded `0`. The earliest modifier is now parsed into a number + unit
  and normalized to days; the flag fires when the window is ≥ 30 days. Minutes
  and seconds normalize to ~0 days and never flag (so `-30m` is not mistaken for
  months). Added fixtures `wide_time_011`–`wide_time_016` and corrected the two
  former `KNOWN_GAP` cases.
- **MCP liveness no longer flips healthy servers to STALE.** The heartbeat
  freshness window widened from 6 min to 11 min (`mcp_heartbeats`). The official
  auto-heartbeat cron runs every 5 min (deliberately not tighter, to clear
  AppInspect's gratuitous-cron check), so the old 6-min window left only ~1 min
  of slack — a single delayed/contended scheduler run produced a false STALE.
  11 min tolerates one fully missed run. (Also fixed the macro comment that said
  120 s while the code used 360 s; the **MCP Overview** liveness panel title now
  reads "≥ 11 min".)
- **SAIA "ask" tool name aligned.** `mcp_rest_tool_infer` inferred
  `saia_ask_question`, which did not match the catalog's `saia_ask_splunk_question`,
  splitting that tool across two columns in the **User × Tool** matrix. Now
  inferred as `saia_ask_splunk_question`.

---

## [1.1.0] — 2026-05-27

First update since the Splunkbase release of 1.0.0. Bundles two internal
development phases (the *multi-signal detection* phase and the *liveness
heartbeats* phase) into a single Splunkbase minor release.

### Added

#### Multi-signal MCP detection (custom / community / federation MCPs)
- v1.0 only saw clients carrying the official provenance stamp
  (`MCP:Splunk_MCP_Server:*`). v1.1 also recognises custom / community
  MCP servers and federation gateways via **REST-side user-agent matching**
  (`mcp_user_agents.csv` lookup) and **endpoint-based tool inference**.
- New **MCP Detection (REST)** dashboard showing: MCP / agent clients
  detected by user-agent, REST activity by inferred tool, top REST
  endpoints from non-official clients, and detection signal coverage
  (official-provenance vs. user-agent-only).
- Conservative default user-agent patterns (generic `python-httpx*` is
  opt-in) to avoid flagging non-MCP automation.

#### Unified MCP Access & Tools dashboard
- Works whether or not the official Splunk MCP Server is present. With the
  official server, uses the `mcp_tool_execute` capability + tool catalog;
  otherwise derives access from the connecting account's **RBAC** +
  **REST-detected tool usage**.
- Custom MCPs no longer leave the dashboard blank.
- New lookups: `mcp_tool_catalog.csv` (14-tool catalog),
  `mcp_tool_denied.csv` (per-user deny policy — governance/intent layer,
  see *Access model* in README).
- Empty-safe `where isnotnull(user)` guard on the User × Tool matrix.

#### Getting Started dashboard
- In-app onboarding showing current configuration, how to fill
  `mcp_users.csv`, and live "is data flowing?" checks. Open this first
  after install.

#### MCP liveness heartbeats with UP / IDLE / STALE
- New `mcp_heartbeat` KV collection. MCP Overview's top row now shows
  per-MCP status with a three-state model layering heartbeat freshness
  with recent-activity:
  - **`● UP`** — heartbeat ≤ 6 min old **AND** MCP queries in the last hour.
  - **`◐ IDLE`** — heartbeat fresh but no MCP queries in the last hour
    (e.g. IDE open in background, no active conversation).
  - **`○ STALE`** — no fresh heartbeat. The MCP server itself is down.
- Two-state (UP/STALE) would have shown an idle agent as UP, hiding the
  difference between "everything's fine but nothing's happening" and
  "agent actively working" — useful for triaging "AI side broken" vs
  "MCP server broken".
- **Auto-heartbeat for the official Splunk MCP Server**: new scheduled
  report `MCP-Watch - Heartbeat - Official MCP Server` writes a heartbeat
  every 5 min when the official server app is enabled. No setup needed
  for the primary use case.
- Custom / external MCPs send their own heartbeat (the MCP runs outside
  Splunk, so it is the only reliable liveness signal) — see README for
  the `batch_save` example.

#### `is_export_or_delete` flag + CRITICAL-severity alert
- New anti-pattern: `| outputcsv`, `| outputlookup`, `| collect`,
  `| sendemail`, or `| delete` in MCP SPL → flag fires with **weight
  +15** (single fire reaches CRITICAL band on its own).
- This flag is categorically different from the others: it captures
  *agent intent* to write data out (exfil) or destroy data, not "sloppy
  SPL". For an MCP service account these commands are almost never
  legitimate — scheduled exports/backups are owned by humans via saved
  searches, and `| delete` needs the `delete_by_keyword` capability
  that an `mcp_agent` role should not have.
- Paired with a dedicated alert
  **`MCP-Watch - Alert - Export or Delete Command Used`** at
  **severity 5 (CRITICAL)**, 15-min suppression. Investigates the source
  agent and the SPL body immediately on a hit.
- Self-test fixtures added in `lookups/regex_fixtures.csv` (10 rows
  covering all five command variants + 3 negative cases).

#### Splunkbase metadata polish
- App icons added (36×36 + 72×72; `appIcon` / `appIconAlt`).
- Support contact (`alperkeske@gmail.com`) in `app.manifest` and README.
- Disclaimers added to README: personal project (no employer / Splunk
  affiliation) and AI-assisted development disclosure.
- `check_for_updates = true` in `app.conf` (Splunkbase requires it).

#### Reserved-user exclusion (`mcp_excluded_users.csv`)
- New lookup centralises the accounts that discovery panels and the REST
  detection macro should never treat as MCP agents. Ships with `admin`,
  `splunk-system-user`, `sidecar_agent-manager`, and `nobody`, each with a
  human-readable `reason` column. When a future Splunk release introduces
  another internal identity, add a row to the lookup — no code change
  needed.
- Consumed by `mcp_rest_clients` (REST detection), all three discovery
  panels in **MCP Access & Tools**, and Getting Started Step 1.
- Discovered while running live MCP traffic against the official server:
  every user with the `admin` role inherits `mcp_tool_execute` (it surfaced
  as a "full-tool MCP" in the access matrix), and the official server's
  own credential-unlock / housekeeping calls run as `splunk-system-user`
  carrying the same `Splunk_MCP_Server/*` user-agent as real traffic — on
  a 24h trace that was 110 phantom calls next to 99 real ones.

### Changed

#### "Risky queries %" KPI replaces unbounded "Risk score" sum
- The legacy KPI summed every query's risk score (could climb past 1800 —
  meaningless ceiling). The new metric is the **share of MCP queries at
  the MEDIUM band or higher (`risk_score ≥ 3`)**, bounded 0–100, lower
  is better. Shows up on both **MCP Overview** and **Quality & Hygiene**.

#### `is_no_time_bound` weight set to 0 (was 2)
- MCP servers pass the search time range as an API parameter (the
  dispatched `earliest`/`latest` arrive at the search head out-of-band),
  not inside the SPL text the macro inspects. The flag therefore fires on
  virtually every MCP query — leaving it at the v1.0 weight of +2 would
  push almost every MCP query into the LOW band, drown out real
  anti-patterns, and force a downstream "ignore LOW" workaround in every
  consumer.
- The flag is still **detected and reported** in dashboards (transparency
  — users can audit the behaviour) but does not contribute to
  `risk_score`. Override the weight in `local/macros.conf` if you need
  it counted for human-SPL traffic.

#### MCP Overview top row recomposed
- The standalone Online/Offline status badge is gone; **MCP liveness**
  is now the primary status row, followed by 5 KPIs in a single line
  (Last activity · Queries 24h · Active users · Risky queries % ·
  Unique SPL bodies).

#### REST tool inference (`mcp_rest_tool_infer`) covers more endpoints
- Live MCP traffic on a working homepc install showed ~85% of REST calls
  falling into `other`. The macro now classifies them into actionable
  buckets:
  - SAIA tools (`saia_generate_spl`, `saia_explain_spl`,
    `saia_optimize_spl`, `saia_ask_question`, plus a `saia_other`
    catch-all for SAIA settings reads)
  - `validate_spl` (`/services/search/parser`, fired on every run_query)
  - `search_summary` (`/admin/summarization`, the result-metadata
    preflight)
  - `auth_check` (`/services/authentication/current-context`, the per-call
    auth probe — high volume, useful liveness signal but should not
    inflate "tool usage" panels)
- After the change only generic `/services/apps/local` listings still
  land in `other` on a representative trace. No alert or risk-score
  logic changed; this only refines the labels in the MCP Access and
  Detection dashboards.

### Fixed
- **`admin` no longer appears in MCP Access panels as a capability-granted
  MCP.** Filtered via `mcp_excluded_users` in all three discovery panels
  in `mcp_access.xml`. See the *Reserved-user exclusion* subsection above
  for context.
- **`splunk-system-user` no longer appears as a phantom MCP agent.**
  `mcp_rest_clients` filters against `mcp_excluded_users` instead of
  inline `user!=…` checks, so the same exclusion list covers REST
  detection and dashboards.
- **Getting Started Step 1 no longer lists Splunk's internal identities.**
  The "Who is your MCP agent?" discovery panel had no filter, so
  `splunk-system-user` (~1180 audit searches from scheduled jobs,
  including MCP-Watch's own cron reports) and `sidecar_agent-manager`
  sat above the real MCP account. A first-time operator could plausibly
  add one of those to `mcp_users.csv` and end up labelling every Splunk
  scheduled search as MCP traffic. The panel now filters against
  `mcp_excluded_users`.
- **`mcp_rest_clients` composition documented.** The base-searches
  comment block promised callers could append `earliest=...` to any
  base macro, but `mcp_rest_clients` ends in `| lookup … | where`
  (transforming), so an appended `earliest=` lands past the `where` and
  Splunk rejects it ("Error in 'where' command: The operator at
  'earliest=-1h' is invalid"). The macro's docstring now states that
  this one requires time bounds as dispatch parameters, not appended.
- **MCP Detection dashboard text aligned with the exclusion design.**
  The "Why this dashboard exists" panel and the dashboard description
  used to mention catching MCPs that authenticate as a "shared account
  (e.g. admin)" — that framing now contradicts the exclusion lookup.
  Rewrites the three places (panel HTML, `<description>` tag, README
  bullet) to drop the admin example, mention the exclusion lookup, and
  tell operators how to opt back in if their deployment really does use
  `admin` as the MCP service account.
- **Heartbeat scheduled search no longer logs HTTP 404 every 5 minutes
  when the official Splunk MCP Server isn't installed.** The original
  SPL hit `/services/apps/local/Splunk_MCP_Server` directly; on installs
  without the official server, splunkd logged two ERROR + one WARN line
  per dispatch (12×/hr, forever). Now lists all apps via
  `/services/apps/local` and filters with `where title="..."` — silent
  when not present.
- **Getting Started Step 1 shows a helper row when empty.** On a
  fresh Splunk where admin and `splunk-system-user` are the only
  accounts that have run searches (both filtered by
  `mcp_excluded_users`), Step 1 used to render a blank table that
  gave a first-time operator no guidance. An `appendpipe` now
  synthesises a single row when results are empty —
  `(no real / MCP user has run a query yet)` · `—` ·
  `head to Step 2 →` — so the panel always communicates next steps.
  The title was kept short ("top non-internal users, 24h") since the
  synthesized row carries the explanation now.
- **Step 2's bulk-edit SPL drops the default placeholder row.** Previous
  version appended `YOUR_MCP_USER` next to the
  `mcp_service_account` placeholder, leaving both in
  `mcp_users.csv`. Adds `| where user!="mcp_service_account"` at the
  head of the example so the lookup ends up with only the real user.
- Heartbeat dashboard cell now XML-escapes `<` in the freshness query
  (was breaking dashboard parse).
- Heartbeat scheduled search cron is `*/5 * * * *` paired with a 6-min
  freshness threshold (was an alert-style cron — triggered an AppInspect
  "gratuitous cron" warning, now clean).
- User × Tool matrix no longer errors when no users have the
  `mcp_tool_execute` capability.

### AppInspect
- `--mode precert`: 0 failures, 2 informational warnings
  (`check_for_updates=true` is *required* for Splunkbase apps —
  AppInspect's "private app" hint is a false positive in this context;
  `collections.conf exists` is purely informational, no action required).
- `--included-tags cloud`: 0 failures, 1 informational warning
  (collections.conf KV-store notice).

### Development phases (internal milestones — informational)
- The work shipped here was developed in two phases, tagged `v1.1` and
  `v1.2` internally in git. The phasing is preserved in commit history
  for future archaeology; the Splunkbase release rolls both into a
  single 1.1.0 update.

---

## [1.0.0] — 2026-05-22

Initial Splunkbase release (approved & published 2026-05-27).

### Added
- **Dashboards (3):** MCP Overview · Activity Timeline · Quality & Hygiene.
- **Weighted Risk Score** (anti-pattern weights + off-hours / large-result
  bonuses) and categorical `risk_band` (NONE / LOW / MEDIUM / HIGH /
  CRITICAL).
- **Five anti-patterns** detected via `mcp_antipattern_check` macro:
  `is_wildcard_index`, `is_dbinspect_all`, `is_overly_wide_time`,
  `is_no_time_bound`, `is_len_raw`.
- **Self-Test saved search** validating the regex against
  `lookups/regex_fixtures.csv`.
- **Reports (4) + Alerts (2)** — Daily Query Volume, Anti-Pattern Offenders,
  REST Endpoint Distribution, Top SPLs · Wildcard Index Used,
  Overly Wide Time Range.
- **Lookups:** `mcp_users.csv`, `mcp_tool_catalog.csv`,
  `mcp_tool_denied.csv`, `regex_fixtures.csv`.
- **Macros:** `audit_index`, `internal_index`, `mcp_audit_searches`,
  `mcp_rest_calls`, `mcp_spl_extract`, `mcp_rest_path`,
  `mcp_antipattern_check`, `mcp_risk_score`.
- **Eventtypes:** `is_mcp_query`, `is_anti_pattern_query`,
  `is_high_risk_query`.
- AppInspect clean: `--mode precert` + `--included-tags cloud`
  → 0 failures (1 informational KV-store notice).

---

[1.1.0]: https://github.com/ALPERKESKE/mcp-watch/releases/tag/v1.1.0
[1.0.0]: https://github.com/ALPERKESKE/mcp-watch/releases/tag/v1.0.0
