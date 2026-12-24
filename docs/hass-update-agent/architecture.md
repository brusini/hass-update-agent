# HASS Update Agent — Architecture (target state)

**Status:** September 2026. This document names no workflow versions: the deployed version of each workflow is
the `versionId` in `workflows/*.json`, and [`history.md`](history.md) records what changed when.
**Rule:** for the parts that are built, the workflows are right and the documents follow the nodes. For the parts
not built yet, this document defines the target; they are marked **target**.

| Document | Content |
| --- | --- |
| `architecture.md` | This file — purpose, principles, components, row lifecycle, table, aging policy, verdict contract, installer and verifier, Telegram, environment, phases, verdict diagnostics and audit |
| [`wf1-poller.md`](wf1-poller.md) | WF1 "HASS Updates 1 · Poll HA" — the poller |
| [`wf2-evaluator.md`](wf2-evaluator.md) | WF2 "HASS Updates 2 · AI verdict" — evaluator, agent, Telegram, verdict write-back |
| [`wf3-buttons.md`](wf3-buttons.md) | WF3 "HASS Updates 3 · Verdict buttons" — buttons of the verdict messages |
| [`wf4-installer.md`](wf4-installer.md) | WF4 "HASS Updates 4 · Install and verify" — installer and verifier |
| [`wf5-audit.md`](wf5-audit.md) | WF5 "HASS Updates 5 · Monthly audit" — verdict audit |
| [`history.md`](history.md) | How the design got here, incident of 01.09, run results, rejected alternatives, decisions; open work is in GitHub Issues |

---

## 1. Purpose

The agent decides whether a specific Home Assistant update is safe to install on this specific system, and takes
the decision through to installation and verification.

- **Scope:** add-ons, `core` / `os` / `supervisor`, HACS integrations, cards and themes. Since HA 2026.11 the
  Marketplace, a core integration, replaced HACS with the same update entities; the class stays `hacs` and covers both
  (`history.md` §8 item 90).
- **Out of scope:** device firmware (Shelly, Zigbee, …).
- **Inventory:** HA has 47 `update.*` entities: 20 from the `hassio` integration (3 system + 17 add-ons), 7 from
  `hacs`, 20 firmware. 27 are tracked.
- **Environment:** HAOS with Supervisor, n8n as an HA add-on, Claude through the n8n AI Agent, Telegram.

Target mode: add-ons are installed automatically when the signals are clean; everything else goes through a button
in Telegram.

---

## 2. Principles

1. **Stateless runs.** All state lives in the Data Table `HassUpdates`. A host reboot kills the n8n add-on together
   with the running execution, and a core update takes HA away for minutes (Supervisor restarts only the Core
   container, the add-on keeps running); the next run picks the work up from the table.
2. **Scheduled polling, not events.** Updates are aged for days, instant delivery adds nothing. Polling catches new
   updates, version changes during aging and manual installs outside the pipeline in one go. No webhook — no
   inbound port.
3. **One transition — one writer.** WF1 writes the transitions dictated by the HA state (`superseded`,
   `resolved_externally`, `skipped_externally`). WF2 writes the transitions from its own verdict (`waiting`,
   `awaiting_approval`), WF3 those from the buttons (`approved`, `skipped`, back to `discovered`, and `verifying` after
   «🔄 Reboot» or «🔄 Restart HA»). WF4 (installer and verifier) writes `installing` / `verifying` / `awaiting_reboot` / `done` /
   `failed`.
4. **The model advises, the code decides.** The model's verdict answers only "should this be applied now?". Who
   presses the button is decided by the class matrix in code.
5. **Deterministic signals are collected before the model.** A failed call yields `null`, not `0`: "no data" must
   never look like "checked, all clean".
6. **A noisy failure beats a silent one.** The Telegram message is sent before the status is written: a crash means a
   duplicate message tomorrow, never an `awaiting_approval` row without a message.
7. **No long-running executions.** No "Send message and wait for response"; a core install is fired without waiting,
   a separate verifier run checks the result.
8. **No automatic rollback.** Restoring a backup is a human decision.

---

## 3. Components

```text
                 ┌──────────────────────────────────────────────┐
                 │   n8n Data Table HassUpdates                 │
                 │   the only carrier of pipeline state         │
                 └──────────────────────────────────────────────┘
          ▲                        ▲                         ▲
   ┌──────┴───────┐     ┌──────────┴───────────┐     ┌───────┴──────────┐
   │ WF1 Poller   │     │ WF2 Evaluator        │     │ WF4 Installer +  │
   │ 21:00        │     │ 21:30; WF3 buttons   │     │ Verifier, 20 min │
   └──────┬───────┘     └──────────┬───────────┘     └───────┬──────────┘
          │                        │                         │
     HA /api/states      HA, Supervisor, GitHub,       HA /api/services/
     HA /api/template    Claude, Telegram              update/install
     HA heartbeat                  │
                                   ▼
                     Data Table HassVerdicts — append-only verdict log,
                     not state (§12)
```

| Component | Workflow | Trigger | Implementation state |
| --- | --- | --- | --- |
| Poller | HASS Updates 1 · Poll HA | `Trigger: daily poll`, daily 21:00 (08:00 until 18.09) | built, active; heartbeat into HA (§10) |
| Evaluator — evaluation branch | HASS Updates 2 · AI verdict | `Trigger: daily evaluate`, daily 21:30 (08:30 until 22.09) | built: Telegram, verdict log `HassVerdicts`, verdict write-back into `HassUpdates`; **active** since 17.09 |
| Buttons | HASS Updates 3 · Verdict buttons | `Trigger: poll buttons`, every minute, fetches the presses (`HASS_UPDATES_BUTTONS: poll`, the default) or keeps the webhook of `Trigger: button webhook` registered (`webhook`); `Trigger: press` handles one press | built and published 17.09; poll or webhook since item 91 ([`wf3-buttons.md`](wf3-buttons.md) §2.1) |
| Installer + Verifier | HASS Updates 4 · Install and verify | `Trigger: every 20 min`; installs 10:00–19:59 | built 22.09 for add-ons, core added 30.09, os 05.11, hacs 12.11 (§8); **active** since 22.09 |
| Verdict audit | HASS Updates 5 · Monthly audit | `Trigger: monthly audit`, 1st of the month 22:00; a manual run uses the same trigger | built 27.09 (§12), **active** since 29.09; reads `HassVerdicts` and `HassUpdates`, writes only `HassAudits` and a Telegram digest |

Error Workflow: Global Error Handler, assigned to WF1–WF5.

Details: [`wf1-poller.md`](wf1-poller.md), [`wf2-evaluator.md`](wf2-evaluator.md), [`wf3-buttons.md`](wf3-buttons.md),
[`wf4-installer.md`](wf4-installer.md), [`wf5-audit.md`](wf5-audit.md). Installer and Verifier: §8.

---

## 4. Row lifecycle

One row = one (entity, target version) pair. A new target version starts a new row; the old one is closed as
`superseded`.

```text
                 WF1 insert
                     │
                     ▼
               ┌────────────┐   WF2: verdict sent        ┌───────────────────┐
               │ discovered │ ─────────────────────────► │ awaiting_approval │
               └────────────┘                            └─────────┬─────────┘
                  ▲      ▲                                         │ buttons (WF3)        
     snooze7:     │      │ re-analysis                ┌────────────┼──────────────┐
     SnoozeUntil  │      │ after 7 days               ▼            ▼              ▼
     = now + 7 d  │   ┌─────────┐              ┌──────────┐  ┌──────────┐   ┌─────────┐
                  └───│ waiting │              │ approved │  │ skipped  │   │ snooze7 │
                      └─────────┘              └────┬─────┘  └──────────┘   └─────────┘
                                                    │ WF4 (add-ons, core, os, hacs)
                                                    ▼
                                              ┌────────────┐     ┌───────────┐     ┌──────┐
                                              │ installing │ ──► │ verifying │ ──► │ done │
                                              └────────────┘     └──┬─────▲──┘     └──────┘
                                                                    │     │ «🔄 Reboot» / «🔄 Restart HA» (WF3)
                                            os: written, not booted │     │
                        hacs: an integration downloaded, no restart ▼     │
                                                             ┌─────────────────┐
                                                             │ awaiting_reboot │ ──► done / failed (by hand)
                                                             └─────────────────┘
                                              verifying ──► failed

Side transitions (WF1 only), from the open statuses discovered / waiting / awaiting_approval / approved:
  → superseded            HA offers a different target version
  → resolved_externally   the entity is explicitly off (installed outside the pipeline)
  → skipped_externally    the entity is off because this version was skipped in the HA UI (skipped_version)
  → gone                  the entity is no longer in HA at all (add-on removed, entity renamed)
```

| Transition | Writer | Condition |
| --- | --- | --- |
| — → `discovered` | WF1 | no row of the pair `EntityId|TargetVersion` is live (open, `installing`, `verifying`, `awaiting_reboot`) or `skipped` (§5) |
| open → `superseded` / `resolved_externally` / `skipped_externally` / `gone` | WF1 | see above; a Skip in the HA UI closes the row of the skipped version as `skipped_externally` and an open row of an older target as `superseded`; rows in `installing` / `verifying` / `awaiting_reboot` are not touched; the write is compare-and-set (§5) |
| `discovered` / `waiting` / `awaiting_approval` → `awaiting_approval` | WF2 `Table: write verdict` | verdict `install`, sent to Telegram; compare-and-set (§5); an `awaiting_approval` row nobody pressed is analysed again 14 days after `AnalyzedAt` |
| `discovered` / `waiting` / `awaiting_approval` → `waiting` | WF2 `Table: write verdict` | verdict `wait`, sent to Telegram; re-analysed 7 days after `AnalyzedAt` |
| `awaiting_approval` → `approved` | WF3 button `install` | `DecisionBy = user`; compare-and-set. Only for a class WF4 installs (`addon`, `core`, `os`, `hacs`); on another class nothing is written and the row waits for a manual install ([`wf3-buttons.md`](wf3-buttons.md) §4) |
| `approved` → `awaiting_approval` / `waiting` | WF3 button `cancel` | back to the status of the row's verdict, `DecisionBy` cleared; compare-and-set, so it cannot undo an install WF4 has started |
| `awaiting_approval` → `skipped` | WF3 button `skip` | terminal, no confirmation; compare-and-set |
| `awaiting_approval` → `discovered` | WF3 button `snooze7` | `SnoozeUntil = now + 7 days`; the gate skips the row until that date |
| `waiting` → `approved` / `skipped` / `discovered` | WF3 buttons | the owner overrides a `wait` verdict with the same three buttons (decided 25.09; before it a press on a `waiting` row answered "no longer relevant" and recorded nothing) |
| `done` → `done`, `VerifyResult = problem` | WF3 button «💥 Problem» | under WF4's «✅ Installed»; a label for the verdict audit, no rollback (decided 25.09) |
| `approved` → `installing` | WF4 `Table: mark installing` | status written **before** calling `update.install`; compare-and-set |
| `installing` → `verifying` / `failed` | WF4 `Table: write install result` | call answered or timed out / refused |
| `installing` / `verifying` → `done` / `failed` | WF4 `Table: write verify result` | see §8 |
| `installing` / `verifying` → `awaiting_reboot` | WF4 `Table: write verify result` | `os`: the new system is written, the host still runs the old one; the 🔄 message with «Reboot». `hacs`: an integration is downloaded, HA still runs the old code; the 🔄 message with «Restart HA» (§8) |
| `awaiting_reboot` → `verifying`, `VerifyResult = reboot` | WF3 button «🔄 Reboot» / «🔄 Restart HA» | compare-and-set; then WF3 asks HA to reboot the host (`hassio.host_reboot`) for an `os` row, to restart (`homeassistant.restart`) for a `hacs` row |
| `awaiting_reboot` → `done` / `failed` | WF4 `Table: write verify result` | the owner rebooted by hand: the host runs the new system, or booted the old one again; or restarted HA by hand: HACS reports the target, or another version |

- `analyzing` is retired and no longer written. It stays in WF1's open set so that old rows can still be closed.
- A verdict that was not obtained (agent error, unusable answer) and a failed Telegram send write nothing: the row stays
  as it was and is analysed again on the next run ([`history.md`](history.md) §7, item 2).
- `approved` is an open status for WF1 (decision of 16.09): if HA moves to another version or the update is installed
  by hand while the row waits for the Installer, WF1 closes the row on its next run.
- A row of an entity that disappeared from HA is closed as `gone` — only when at least 10 entities are tracked and the
  row's class still has live entities: an integration that failed to load must not close all of its rows.
- A closed row does not freeze its version for ever: after `done`, `failed`, `resolved_externally`,
  `skipped_externally`, `superseded` or `gone` the same pair may be inserted again (rollback from a backup, an undone
  skip in the HA UI). Only a live row or `skipped` blocks it.
- A row WF1 closes may already have a Telegram message with buttons. WF3 checks the row status before acting; on a
  row that moved on it writes nothing, answers "no longer relevant" and removes the buttons (§9).

---

## 5. Table `HassUpdates`

Data Table `HassUpdates`. Every Data Table node of WF1–WF5 picks its table **by name**
(`mode: name`, since 23.10): n8n looks the name up in the project of the workflow at run time, so an import on
another instance finds its own tables. The three tables must therefore keep their names and sit in the project of
the workflows; a renamed table fails every node that uses it (Global Error Handler). Empty a table with *Clear a
data table* (keeps schema and id) rather than recreating it: the column schema of the update nodes lists the
columns, and a new table needs the same 28. 28 columns plus the system columns `id` (number),
`createdAt`, `updatedAt`. Dates come back as ISO strings.

| Column | Type | Written by | Meaning |
| --- | --- | --- | --- |
| `EntityId` | string | WF1 | `update.xxx` |
| `FriendlyName` | string | WF1 | for messages |
| `UpdateClass` | string | WF1 | `addon` / `core` / `os` / `supervisor` / `hacs` |
| `Slug` | string | WF1 | add-on slug from the device registry (`('hassio', <slug>)`), `entity_picture` (`/addons/<slug>/`) as the fallback; empty for the other classes |
| `InstalledVersion` | string | WF1 | at discovery |
| `TargetVersion` | string | WF1 | `latest_version` |
| `SemverDelta` | string | WF1 | `patch` / `minor` / `major` / `revision` / `same` / `unknown` |
| `SupportsBackup` | boolean | WF1 | `supported_features & 8` |
| `ReleaseUrl` | string | WF1 | `release_url` from HA; empty for add-ons |
| `FirstSeen` | date | WF1 | when this exact version first showed up |
| `AgingFrom` | date | WF1 | start of the release line (§6); empty on rows inserted before 16.09 |
| `AutoUpdate` | boolean | WF1 | Supervisor auto-update of the entity at discovery |
| `Status` | string | see §4 | lower case |
| `AnalysisAttempts` | number | — | unused: the attempt limit was dropped, failures show up in the Error Workflow; WF1 wrote `0` until 16.09 |
| `SourcesCount` | number | WF2 `Table: write verdict` | number of verdict sources; WF1 wrote `0` until 16.09 |
| `Signals` | string (JSON) | WF2 `Table: write verdict` | deterministic signals |
| `Verdict` | string | WF2 `Table: write verdict` | `install` / `wait` |
| `Confidence` | string | WF2 `Table: write verdict` | `high` / `medium` / `low` |
| `Risk` | string | WF2 `Table: write verdict` | `low` / `medium` / `high` |
| `Reasons` | string (JSON) | WF2 `Table: write verdict` | up to 6 items |
| `AnalyzedAt` | date | WF2 `Table: write verdict` | time of the verdict; re-analysis of `waiting` counts from it |
| `TgMessageId` | number | WF2 `Table: write verdict` | id of the verdict message; WF1 wrote `0` until 16.09 |
| `SnoozeUntil` | date | WF3 button `snooze7` | the gate skips the row until this date |
| `DecisionBy` | string | WF3 buttons `install`, `skip`; auto-install (**target**, phase 4) | `user` / `auto` |
| `InstalledAt` | date | WF4 `Table: mark installing` | install start |
| `BackupSlug` | string | WF4 `Table: write verify result` | pre-install backup; written empty: Supervisor answers `/backups` with 403 (§8) |
| `VerifyResult` | string | WF4; WF3 «💥 Problem», «🔄 Reboot», «🔄 Restart HA» | `ok` / `ok_not_running` (installed; the add-on was not running before and is not now) / `failed` (call refused) / `timeout`; for core also `rolled_back` (HA restarted on the old version) and `recovery_mode`, for os `rolled_back` (the host booted the old system again) and `recovery_mode`, for hacs `recovery_mode` and `failed` (HACS reports another version after the restart, or the download is gone while the row waits); `problem` — the owner reported a problem after a `done` install, the date is `updatedAt`; `reboot` — on a `verifying` os or hacs row: the owner pressed «🔄 Reboot» or «🔄 Restart HA», the date is `updatedAt` |
| `Error` | string | WF4 | ≤ 500 characters. `failed`: the error text. The log check of `Table: write verify result` (§8), on a `done` row alone, on a `failed` row after `; `: `log: new=N repeated=M lines=L window=Wm[ \| <line> ‖ <line>]` (N / M distinct error lines of the new container never / also logged before it, L its log lines, W minutes since its start, up to two new lines, masked) or `log: not read (<reason>)` / `log: unparsed` / `log: window short`. A `done` core or os row carries the integration check instead: `ha: missing=N loaded=M[ \| <domain>, <domain>, …]` (N integration domains loaded at analysis and not loaded now, M domains loaded now, sorted) or `ha: no baseline` / `ha: safe mode` / `ha: not read (<reason>)`. A `done` hacs row that needed the restart (an integration, HACS itself, a category that could not be read) carries the config entries that did not set up: `ha: entries failed=N of M[ \| <domain> (<state>), …]` (N entries not disabled in `setup_error`, `setup_retry`, `migration_error` or `failed_unload`, all of them, not only the repository's; M all entries; sorted) or `ha: safe mode` / `ha: not read (<reason>)`. One check per row: `log:` for an add-on, `ha:` for core, os and a hacs integration. Empty on a row that was not checked. WF3 does not write it, so a «💥» press keeps it |

Write rules:

- the dedup key is the pair `EntityId|TargetVersion`. A pair is blocked while a row of it is live (open, `installing`,
  `verifying`) or `skipped` — a declined version does not come back. Rows in `done`, `failed`, `resolved_externally`,
  `skipped_externally`, `superseded`, `gone` do not block: after a rollback HA offers the same version again and the
  pipeline has to see it;
- every update node maps only its own columns: by default n8n maps every schema column and overwrites other fields
  (WF1 updates exactly `Status`). The node's column schema lists every other column as not mapped, new columns
  included;
- every status write is **compare-and-set**: the filter is `id` **and** `Status` equal to the status the writer read.
  A button press or an Installer transition between the read and the write is then not overwritten — the write matches
  no row. Every writer does this: WF1, WF2 write-back, WF3 buttons, WF4;
- a filter on the default column `id` with the default condition `eq` loses both fields in the JSON export after a UI
  save; other columns (`Status`) stay. After editing a Data Table node, check the filter in the UI.

The second table of the project, `HassVerdicts`, is an append-only log of model calls, not state:
the pipeline never reads it back; only the verdict audit reads it (§12). Columns:
[`wf2-evaluator.md`](wf2-evaluator.md) §9. The third table, `HassAudits`, holds one row per
audit run and is read only by the audit itself ([`wf5-audit.md`](wf5-audit.md) §7).

A new column in `HassUpdates` has to be added as not mapped to the column schema of every update node: WF1
`Table: mark superseded`, `Table: mark resolved`, `Table: mark gone`; WF2 `Table: write verdict`; WF3
`Table: write decision`; WF4 `Table: mark installing`, `Table: write install result`, `Table: write verify result`.

---

## 6. Aging policy

**Problem:** counted from `FirstSeen` alone, every new target version starts a new row and restarts the timer. For core
and the fast-moving add-ons this is starvation: core 2026.9.0 → 9.1 → 9.2 arrived 3–6 days apart, nginxproxymanager
4.0.0 → 4.0.2 within 3 days ([`history.md`](history.md) §7, item 1).

**Built (decided 16.09; WF1 half 16.09, gate 17.09):** two clocks.

- WF1 writes `AgingFrom` — the start of the release line: the oldest row of the entity in the same `major.minor`
  (for `os` in the same major). A hotfix inside the line continues the window instead of restarting it.
- The gate checks the line age from `AgingFrom` against the thresholds below **and** a minimum age of the exact version
  from `FirstSeen` — 2 days (`MIN_VERSION_AGE_DAYS`, owner decision 17.09): a quick hotfix is itself a sign that the
  previous release was broken, and it must not be installed the day it appears.
- Rows inserted before 16.09 have no `AgingFrom`; the gate falls back to `FirstSeen` for them. The line age is never
  taken smaller than the version age.
- When more rows pass than the run takes (5), the oldest lines go first.

| Class | Threshold, days | Additionally |
| --- | --- | --- |
| `addon` | 7 | |
| `core` | 7 | `x.y.0` is never installed |
| `os` | 7 | `x.y.0` is never installed |
| `supervisor` | 7 | |
| `hacs` | 14 | noisy class, evidence accumulates slowly |
| unknown | 7 | |

- **Per-entity overrides** take precedence over the class: `update.nginx_proxy_manager_update` — 3,
  `update.zigbee2mqtt_update` — 3. The reason is release cadence (a version every 1–2 days), not policy: with 7 days
  such a row never survives to analysis.
- **The `x.y.0` rule** checks the last numeric component of the version, however many there are: HAOS uses
  two-component versions (`16.1`), betas (`2026.9.0b3`) are cut by the same rule.
- **Re-analysis** of a `waiting` row — 7 days after `AnalyzedAt`; of an `awaiting_approval` row nobody pressed — 14 days
  after it ([`history.md`](history.md) §8 item 60).
- **Days are calendar days** in the time zone of n8n: a stamp or a snooze counts from its date, so a week is seven
  runs of the gate (§8 item 57).
- **`update.n8n_update`** has no override: the add-on has Supervisor auto-update on, its rows close as
  `resolved_externally`. If auto-update hangs, the row ages out and reaches Telegram. Auto-install is forbidden for
  it in the matrix (§7).
- **`supervisor`** is in scope with the common rule: it updates itself, the row closes before aging ends.

`core` had a threshold of 0 while the pipeline was tuned; 7 since 17.09.

---

## 7. Verdict contract and auto-install matrix

`AI: verdict agent` returns the verdict through `Parser: verdict schema`; all eight fields are required:

```json
{
  "verdict":             "install | wait",
  "blocker":             "one sentence, the decisive fact",
  "confidence":          "high | medium | low",
  "risk":                "low | medium | high",
  "reasons":             ["at most 6 items, dismissed issues folded into one 'Dismissed: …' item"],
  "sources":             ["url"],
  "affected_components": ["only from loaded_components"],
  "manual_steps":        ["what to do by hand"]
}
```

`blocker`, `reasons` and `manual_steps` are in the language of `HASS_UPDATES_LOCALE`: the last line of the prompt
names it ([`locales/README.md`](../../locales/README.md)). Quoted issue titles, product, add-on and integration names, entity ids, versions, config keys and
paths stay verbatim; field names, enum values and the `Dismissed:` marker stay in English. A summary field was
required until 22.10 and never shown or checked.

`Code: validate verdict` lowers, never raises:

- value outside the enum, unparsable JSON, agent error → `wait` / `low` / risk `high`, no blocker and no manual
  step, but the code `_fallback: no_verdict` with the reason in `_fallbackReason`; an empty blocker gets
  `_fallback: no_blocker`. `Code: format telegram` words both from `fallback.*` of the locale: the validator holds
  no display text, because its code is a hashed configuration part (§12) and a fixed translation must not look
  like a model change;
- empty `sources` + `install` → `wait` with confidence `low`; empty `sources` + `high` → `medium`;
- `sources` entries that are not `http(s)` URLs are dropped and recorded as a correction; a quote, a full stop or
  similar punctuation at the end of a URL, and a closing bracket without an opening one, are not part of it
  ([`history.md`](history.md) §8 item 58);
- `install` → `wait` with confidence `low` when the same version failed to install here before or had a problem
  reported (`previous_outcomes`, §8 item 52), recorded as a correction; the owner can still press «Install»;
- `blocker` over 200 characters is cut, `reasons` beyond 6 are dropped — both recorded (the prompt and the parser set
  these limits but do not enforce them);
- components outside `loaded_components` are removed — only for `core` / `os`, where the list exists. For add-ons
  and HACS the model's `affected_components` pass unchecked;
- `_foreignRepo` — sources pointing to a repository that is neither ours nor an upstream: sign of data leaking
  between rows or of a search that left its repository; recorded as a correction, and it removes auto-install. A
  page of GitHub itself (owners `apps`, `sponsors`, `orgs`, `users`, `marketplace`, `advisories`) is no repository;
- `_offDomain` — links outside the trusted hosts (`github.com`, `raw.githubusercontent.com`, `home-assistant.io`,
  `community.home-assistant.io`): a label only, not a filter; shown in Telegram by host with 🌐.

**Detectors of explicit failures** run after that on a valid verdict. They too only lower: any finding removes
auto-install; a rule violation also caps confidence at `medium`; unverified sources are dropped, and when none is
left `install` becomes `wait` / `low` and `high` becomes `medium`.

| Detector | Field | Catches |
| --- | --- | --- |
| Tool misuse | `_toolMisuse` | a search without `repo:`; the first `repo:` of the query (where the node searches), or the repository of any result, outside `repo` / `repo_requested` for `github_search_issues` and outside `upstream_repos` for `github_search_upstream` (a search that left its repository is caught by what it returned; a second `repo:` or a `-repo:` only narrows it); the results of such a search do not count as evidence |
| Unverified sources | `_unverifiedSources` | a source found neither in the signals nor in the results of allowed searches (only a list of issues counts, not the text of an error or of another answer; a repository root seen inside a longer URL counts). It is removed; with no sources left `install` → `wait` / `low` |
| Rule violations | `_ruleViolations` | `install` against the hard prompt rules: `repo_unknown`, `release_not_found`, `addon_not_started`, `addon_not_stable`, `addon_detached`, `repo_inactive`, `notes_truncated` (core / os), `upstream_not_checked` (no search of an upstream repository that got an answer and is no misuse); for any verdict, `bundled_bump_unverified` — `high` on notes that bump a bundled product while `upstream_repos` is empty |

The detectors read the tool calls from the agent's intermediate steps (`_toolCalls`). Every correction and finding
goes into `_adjusted`, which reaches the Telegram message as a line with ⚠️ and the verdict log (§12).

**Output language** (after the detectors): `_languageDrift` compares the share of letters in the script of the
locale (Latin, Cyrillic, Greek, …) in `blocker`, `reasons` and `manual_steps`, quoted text and URLs left out. Below
half is a drift: `_adjusted` gets "Answer not in the expected language (<locale>)", nothing else changes and the
model is not called again. Two Latin-script languages cannot be told apart this way, so a Latin answer to a
Latin-script locale is `null`, as is a text under 20 letters.

**Matrix** (decided 16.09, [`history.md`](history.md) §7 item 3). Auto-install needs the model and the deterministic
rule to agree:

```js
autoAllowed = verdict === 'install' && confidence === 'high' && risk === 'low'
           && class === 'addon' && entity !== 'update.n8n_update'
           && _dataComplete && _shortcut && AutoUpdate !== true
           && no detector findings
```

`_shortcut` is computed in `Code: build signals` before the model, from deterministic signals only: add-on, `patch`,
release, repository and search all obtained, repository active, issue tracker enabled, zero post-release issues,
stage `stable`, not detached, not `update.n8n_update`. Release notes are untrusted text, so the model alone must never
trigger an install. An add-on with Supervisor auto-update on would race the Installer and stays manual; rows inserted
before 16.09 (`AutoUpdate` empty) are not excluded.

Until phase 4 `autoAllowed` is a measuring instrument: it shows how often the pipeline would have installed on its own.

---

## 8. Installation and verification

**Built 22.09** as one workflow, HASS Updates 4 · Install and verify, every 20 minutes ([`wf4-installer.md`](wf4-installer.md)). Owner
decisions of 22.09: one workflow instead of two, installs only 10:00–19:59, add-ons only, `backup: true` where
supported. **Published 22.09** by the owner. **Core added 30.09** (owner decision, [`history.md`](history.md) §8 item 40).
**OS added 05.11** (owner decision, [`history.md`](history.md) §8 item 72): the host reboots when the owner presses
«🔄 Reboot». **HACS added 12.11** (owner decision 09.11, [`history.md`](history.md) §8 item 74): an integration starts
when the owner presses «🔄 Restart HA».

**Every run** reads the rows in `approved` / `installing` / `verifying` / `awaiting_reboot`, and the rows installed in
the last day, and does one thing:

1. **Lock.** A row in `installing` / `verifying` / `awaiting_reboot` → the run only verifies. The lock sits right before
   `update.install`, not in the evaluator.
2. **Install**, one `approved` row of an installable class (`addon`, `core`, `os`, `hacs`) per run, oldest first,
   inside the window. Core and OS are not installed within a day after each other: if something breaks, it is clear
   which update did it. HACS keeps no such day (owner decision 09.11): one install at a time is enough. HACS goes
   first among the approved rows (owner decision 13.11, [`history.md`](history.md) §8 item 88): an integration from
   HACS may need its update to run on a new core, and its wait in `awaiting_reboot` holds core back until HA has
   restarted on the new code.
   - re-read the entity: if HA offers a different version or the update is already installed, do not install and
     do not write — WF1 closes the row on its next run (decision of 16.09) — and take the next approved row in the
     same order, so one stale row does not hold back the others ([`history.md`](history.md) §8 item 54); an
     approved row HA already installs stops the run, for four hours at most;
   - write `installing` and `InstalledAt` **before** the call, compare-and-set from `approved` (§5);
   - `POST /api/services/update/install` with `backup: true` where supported, timeout 30 s. HA blocks until the
     update is done (plex: 27 s); a timeout counts as "sent" → `verifying`, another error → `failed`. A core update
     restarts HA, so for core a dropped or refused connection also counts as "sent"; an HTTP error status stays a
     refusal, except 502, 503 and 504, which the Supervisor proxy answers when it loses Core: "sent", for every class.
3. **Verify** every busy row:
   - success: `installed_version == TargetVersion`, not `in_progress`, the entity `off`; for an add-on also `started`
     → `done`, confirmation in Telegram;
   - core: also the running HA itself (`/api/config`) reports the target version and `RUNNING`, and has been up 10
     minutes. Then the integrations loaded at analysis are compared with those loaded now — the missing ones are a ⚠️
     line and the `ha:` value of `Error` (§5), advice only. HA back on the old version after a restart → `failed` /
     `rolled_back` at once (Supervisor rolls a core update back when the new version does not start; nothing to
     restore); recovery mode → `failed` / `recovery_mode`;
   - OS: Supervisor writes the new system next to the running one and waits for a reboot; the entity already shows the
     target, so `Code: read os info` decides (`/os/info`: the running and the pending system; `/host/info`: when the
     host booted). Written and the host on the old system → `awaiting_reboot` and the 🔄 message with «Reboot»; the
     owner presses it (WF3 reboots the host) or reboots by hand, and nothing times out meanwhile. The host on the new
     system and HA up 10 minutes → `done` with the integration check of core; the host booted after the ask and runs
     the old system → `failed` / `rolled_back` (the bootloader went back); not written 90 minutes after `InstalledAt`,
     or not on the new system 4 hours after the press → `failed` / `timeout`;
   - HACS: HACS downloads the new version at once and the entity shows it; an integration runs it only after HA
     restarts, a card or a theme at once. `Code: read hacs info` reads the category of the repository (the model of the
     entity's device), when HA started (the oldest `last_changed` of all states) and the config entries. A category
     that needs no restart → `done` once the target is installed. An integration, HACS itself or a category that could
     not be read → `awaiting_reboot` and the 🔄 message with «Restart HA»; the owner presses it (WF3 restarts HA, n8n
     keeps running) or restarts by hand, and nothing times out meanwhile. HA started after the ask, `RUNNING`, up 10
     minutes and HACS still on the target → `done`; the config entries that did not set up are a ⚠️ line and the `ha:`
     value of `Error` (§5), advice only. Recovery mode → `failed` / `recovery_mode`; another version after the restart,
     or the download gone while the row waits → `failed`; not downloaded 60 minutes after `InstalledAt`, or HA not
     restarted 4 hours after the press → `failed` / `timeout`;
   - the add-on log of the new container (read through the HA core proxy, §10): new error lines since its start are a
     ⚠️ line in the confirmation and the `log:` value of `Error` (§5). Advice only — status unchanged, start-up errors
     only; later breakage is «💥 Problem» ([`wf4-installer.md`](wf4-installer.md) §5, [`history.md`](history.md) §8 item 67);
   - not done 60 minutes after `InstalledAt` (90 for core) → `failed`, Telegram alert with the backup and rollback
     instructions. The timeout does not run while HA reports the installation in progress or cannot be asked; 4 hours
     end the wait in any case. A stuck `installing` is cured by this timeout. It matters: WF1 never touches a busy row, so a stuck row blocks its
     entity completely, new versions included. WF1's heartbeat still counts such rows (`stuck_busy`, older than 6
     hours) as a second signal;
   - otherwise wait for the next run, nothing is written.
4. A rollback from a backup makes HA offer the same version again; WF1 inserts the pair anew (§5).

**Window.** Installs never start between 20:00 and 10:00: WF1 runs at 21:00, WF2 at 21:30. A core install restarts
HA; inside the WF1/WF2 window WF1 would either fail on `HTTP POST: HA classify entities` or skip every entity as
unstable. Verification runs around the clock. Core keeps the add-on window (owner decision 30.09; the design review
proposed an earlier end): a core install started at 19:59 with a slow backup can still be restarting HA at 21:00.

**`BackupSlug`.** Supervisor answers `/backups` with 403 for the n8n add-on (`hassio_role: default`), so WF4 no
longer asks and writes the column empty; the backup itself is requested from HA. Not pursued (owner decision
26.09): HA makes the backup, and automatic backups run on a schedule — [`history.md`](history.md) §8 item 31.

**Class not installed** — `supervisor`: WF2 labels the first button «🖐 By hand» instead of «Install», a press on it
is not written, WF3 answers "install by hand" and the row waits until WF1 sees the update installed
([`wf3-buttons.md`](wf3-buttons.md) §4). It updates itself; its rows close as `resolved_externally` before the aging
gate. `hacs` was out until 12.11 for what its verification now handles: the entity shows the new version once the
files are downloaded, an integration runs the new code only after an HA restart, and HACS keeps no backup
([`history.md`](history.md) §8 item 74).

**Target, not built:** auto-install with `DecisionBy = auto` (phase 4, off by default: [#16](https://github.com/brusini/hass-update-agent/issues/16)).

---

## 9. Telegram

The message is **a notification, not a report**: name and versions, divider, verdict line, class and ages, blocker. Reasons and
manual steps sit in `<blockquote expandable>`. The texts and the button labels come from the catalogue in the
language of `HASS_UPDATES_LOCALE` ([`locales/README.md`](../../locales/README.md)). Details:
[`wf2-evaluator.md`](wf2-evaluator.md) §8.

- Bot: credential `Updates Bot`; chat `HASS_UPDATES_CHAT_ID` from the n8n environment. The same chat gets the
  hardware reminder and the security alert of WF2, without buttons ([`wf2-evaluator.md`](wf2-evaluator.md) §2).
- A 🔒 line under the name says that an update fixes a security problem: an alert of Home Assistant that a core update
  closes, or a security fix named in the release notes (§7 item 100 of [`history.md`](history.md)).
- Buttons: ✅ / ⏭ / 😴 with the labels `button.install` / `button.skip` / `button.snooze7` («Install» / «Skip» /
  «+7 days» in English), `callback_data` `<row id>:install|skip|snooze7`. The doubled
  `=` in the expression was removed on 17.09; live run 3037 confirmed the data (`2925:install`).
- No `details` button — details are folded into the message itself.
- The buttons are drawn under every verdict, `wait` included; WF3 acts on `awaiting_approval` and on `waiting`, so the
  owner can override a `wait` (§4). A verdict that was not obtained goes without buttons: the row keeps the
  status it had, and from the third such run in a row the run fails, so the alert chat hears of it (§8 item 55).
- Under a core verdict a ⚠️ line names the HACS updates still waiting in the table (`card.hacs_pending`; §8 item 88 of
  [`history.md`](history.md)).
- After «Install» WF3 leaves one button under the message, «↩️ Cancel» (`<row id>:cancel`): it takes the approval
  back until WF4 starts. Under a class WF4 does not install the first button is «🖐 By hand» (`button.by_hand`, the
  same `<row id>:install`): its press answers "install by hand" and leaves «Skip» and «+7 days». WF3 labels the
  buttons it draws from the same keys as WF2 (`tests/contracts/buttons.test.js`).
- «🔄 Reboot» under WF4's message about a new OS that waits for a reboot (`<row id>:reboot`), and «🔄 Restart HA»
  (`button.restart`, the same `<row id>:reboot`) under its message about a downloaded HACS integration: WF3 answers,
  writes `verifying` with `VerifyResult = reboot`, takes the button away and then asks HA to reboot the host, or to
  restart (§8).
- «💥 Problem» under WF4's «✅ Installed» reply: WF3 sets
  `VerifyResult = problem` on the `done` row (§5, §12).
- Operation *Send a text message*: the execution is not kept open.
- A row can be closed by WF1 (`superseded`, `resolved_externally`, `skipped_externally`, `gone`) while its message
  still shows buttons. WF3 answers the press first, so a query id Telegram did not issue stops a press posted to its
  webhook before any write ([`wf3-buttons.md`](wf3-buttons.md) §5), then writes compare-and-set from the status it read (`awaiting_approval` /
  `waiting`, `done` for «💥»); if the row has moved on, it removes the buttons instead of acting.
- Button presses are handled by HASS Updates 3 · Verdict buttons ([`wf3-buttons.md`](wf3-buttons.md)): it fetches them from
  Telegram every minute (`poll`, the default; nothing has to reach n8n from the internet) or Telegram delivers them to
  its webhook (`webhook`, with a public `WEBHOOK_URL`). The keyboard under the message changes, the message text stays;
  the answer comes as a popup for a webhook press, while the query of a fetched press has mostly expired.
- Error alerts come from Global Error Handler, whose Telegram node may use a bot of its own. HASS Updates 0 · Setup check
  sends a test alert through it (`Execute: alert test` → its `Trigger: alert test`), so the check covers its node,
  credential and chat.

---

## 10. Environment

| Item | Value |
| --- | --- |
| n8n | latest version: the add-on updates itself (Supervisor auto-update on) |
| HA from inside the n8n add-on | `http://supervisor/core/api`: the Supervisor proxy to the HA REST API, header `Authorization: Bearer {{ $env.SUPERVISOR_TOKEN }}` (the add-on has `homeassistant_api: true`); HA sees the calls as its admin user Supervisor. Since 27.10; before, `https://homeassistant:8123` with `HA (local)` ([`history.md`](history.md) §8 item 84). Two nodes read HA directly, both for logs — WF4 `HTTP GET: HA addon log` and WF0 `HTTP GET: HA core log`: `$env.HASS_UPDATES_HA_URL`, default `https://homeassistant:8123`, *Ignore SSL Issues* |
| HA services | WF4 calls `POST /api/services/update/install` through the same proxy; the call blocks until the add-on is updated. WF3 calls `hassio.host_reboot` for an OS and `homeassistant.restart` for a HACS integration the same way; WF4 reads the config entries there too (`GET /api/config/config_entries/entry`, probe run 10773) |
| HA auth | the proxy acts as the admin user Supervisor, so `update.install` (admin-only since HA 2026.9) passes. Credential `HA (local)` (Bearer Auth, long-lived token of an admin user; Header Auth did not work) is left on two nodes: WF4 `HTTP GET: HA addon log`, as the proxy answers 403 for add-on logs (probe 27.10), and WF0 `HTTP GET: HA core log`, the setup check's test that the token reads logs |
| Supervisor | `http://supervisor/...`, header `Authorization: Bearer {{ $env.SUPERVISOR_TOKEN }}`, Authentication = None. The n8n add-on has `hassio_role: default`: `/addons/{slug}/info` → 200 (since Supervisor 2026.07.0 with empty `options` for any add-on but n8n itself), `/addons/{slug}/changelog` → 403, `/backups` → 403 (WF4, 22.09); `/addons/{slug}/logs` is outside the role too. `/core/info`, `/os/info` and `/resolution/info` → 200 (probe run 4416, 30.09) — and 401 through the HA core proxy, which passes only a few paths such as the add-on and core logs. The role opens every `/<something>/info`: `/host/info`, `/hardware/info`, `/network/info`, `/supervisor/info` → 200, `/mounts` → 403 (probe run 7137, 21.10); WF2 reads the hardware from four of them ([`wf2-evaluator.md`](wf2-evaluator.md) §4) |
| HA core proxy to Supervisor | `<HASS_UPDATES_HA_URL>/api/hassio/...` with `HA (local)`: HA forwards its admin paths with its own Supervisor token. Add-on logs `GET /api/hassio/addons/{slug}/logs` → 200, `text/plain`, the last 100 journal entries by default; `?verbose` (each line prefixed with the journal time and the container, e.g. `app_core_mosquitto[700]`; the time is local with its offset since the end of October, `11:57:30.272+01:00`, UTC without one before — [`history.md`](history.md) §8 item 89), `?no_colors`, `Range: entries=:-N:` and `Range: realtime=<since>::0:<N>` (seconds; `realtime=<since>:` alone → 400) pass through (probe runs 4291, 4292, 4297). The journal keeps about 5 days. Used by WF4 `HTTP GET: HA addon log` (§8) |
| GitHub | credential `GitHub PAT`, Bearer Auth; fine-grained token, public repositories (WF5 reads `architecture.md` and `history.md` from `main` of the repository in `HASS_UPDATES_DOCS_REPO`, default `brusini/hass-update-agent`; a private one needs Contents: read). 5000 requests/hour, 30 searches/minute |
| Claude | credential `Anthropic account` |
| Telegram | credential `Updates Bot`; the owner's chat is `HASS_UPDATES_CHAT_ID` and the alert chat (the error group) `HASS_UPDATES_ALERT_CHAT_ID`, both in the environment of the n8n add-on; no chat id is written into a workflow (`tests/contracts/buttons.test.js`) |
| Security alerts | `https://alerts.home-assistant.io/alerts.json`, public, no credential. WF2 compares it with the installed Home Assistant Core every evening and writes to the owner chat while an alert applies, or when the feed could not be read ([`wf2-evaluator.md`](wf2-evaluator.md) §2) |
| Hardware note | `HASS_UPDATES_HARDWARE_NOTE` in the environment of the n8n add-on: the parts the Supervisor cannot see (HATs, adapters, network radios), read by WF2 into `system_hardware.not_visible_to_api`; what to write and when to update it — [`wf2-evaluator.md`](wf2-evaluator.md) §5, "The hardware note"; WF2 says in the owner chat when the hardware the Supervisor reports changes (§2 there) |
| Error Workflow | Global Error Handler: assigned to WF1–WF5 |
| Time zone | the time zone of n8n (`GENERIC_TIMEZONE`): schedules, the install window and `$now` follow it; no workflow pins its own (until 22.10 WF1–WF5 pinned one) |
| Heartbeat | WF1 writes `input_datetime.hass_updates_last_poll` (survives restarts) and `sensor.hass_updates_poller` (REST API state with the run counters, lost on an HA restart until the next run). WF2 writes `input_datetime.hass_updates_last_evaluate` at the start of every run, WF4 `input_datetime.hass_updates_last_install_check` every 20 minutes. The three helpers come from the package `ha/packages/hass_update_agent.yaml` (below) |
| Buttons liveness | WF3 runs every minute; after 60 minutes without reaching Telegram it fails once (`Fail: buttons unreachable`, Global Error Handler), and again only after it got through. WF2 reads Telegram `getWebhookInfo` of the updates bot every run and alerts into the error group: in `poll` when the bot has a webhook or presses wait at Telegram; in `webhook` when no webhook is registered, when it is not `<WEBHOOK_URL>webhook/hass-update-agent/buttons`, or when a delivery failed within 24 hours and presses are still waiting (since 26.09; both modes since item 91) |
| Silence alert | HA automation "HASS updates workflows are silent" (package, below): hourly; WF1 or WF2 silent for more than 26 hours, WF4 for more than 1 hour; a notification in HA, gone once all three ran again, and optionally a push through a notify action. Until 26.09 "HASS updates poller is silent" watched WF1 only |

**GitHub PAT expiry is loud** (since 26.09; [`history.md`](history.md) §8 item 47). The token is
fine-grained and expires. WF2 starts with `HTTP GET: GitHub rate limit` (`/rate_limit`, not counted against the quota):
a 401 or GitHub being down stops the run after 3 tries, before any model call, and the Global Error Handler alerts.
Before, the GitHub nodes failed softly and every verdict silently degraded to `wait`.

**The Home Assistant package** `ha/packages/hass_update_agent.yaml` holds the HA side: the three helpers and the
automation "HASS updates workflows are silent" (`id: hass_update_agent_silent`). Copy it to `/config/packages/`
(`configuration.yaml`: `homeassistant: packages: !include_dir_named packages`) and restart HA; with packages already
enabled, reloading *Input datetimes* and *Automations* (Settings → Tools → YAML) is enough. The automation runs
hourly and builds the list of silent workflows as a string, so the check does not depend on HA's native-type
rendering; WF4 runs at :00 / :20 / :40, so it alerts only after three missed runs. A helper that was never stamped
counts as silent. It keeps one notification (`notification_id`), replaced every hour while the silence lasts and
dismissed in the first hourly run after all three helpers are fresh again, so a fresh installation clears the
notification its unstamped helpers raised. A fourth helper, `input_text.hass_updates_notify` (no initial value, so
it survives restarts and package updates), may name a notify action such as `notify.mobile_app_<phone>`: it gets
the alarm when a workflow falls silent and once a day while the silence lasts (the hour since the limit passed,
modulo a day), with `continue_on_error`, so a wrong action does not stop the automation. Empty, only the
notification shows — which nobody sees on an unattended instance.
`tests/contracts/ha-package.test.js` holds the package to the workflows: the helpers they stamp, a date and a time
on each, the workflow names and limits longer than their schedules, the dismiss and the notify helper. Until 23.10
the helpers and the automation were made by hand in the HA UI (26.09), the automation with a new
notification every hour ([`history.md`](history.md) §8 item 83).

**The heartbeat does not cover a dead host.** HA and n8n run on the same machine; when it is down, nobody sends the
alert. That needs an external uptime monitor, outside this pipeline; an OS install reboots the host only when the
owner presses «🔄 Reboot», so the owner is there when it does not come back (§8 item 72). What the heartbeat does
cover: n8n down, the workflow unpublished, a run that crashed or never started —
cases the Error Workflow cannot see.

**Add-on auto-update is left on** (decision of 07.09) — a deliberate deviation from phase 0. Some add-ons update
outside the pipeline, their rows close as `resolved_externally`.

---

## 11. Phases and status

| Phase | Goal | State |
| --- | --- | --- |
| 0. Preparation | tokens, table, entity classification | done; add-on auto-update left on (§10) |
| 1. Observation | WF1 reliably catches new updates and version changes | done, WF1 active; reviewed and extended on 16.09 ([`history.md`](history.md) §9, 16.09) |
| 2. Dry run | WF2 sends verdicts, a human compares them with their own judgement | in progress: WF2 active since 17.09; verdicts reach Telegram, `HassVerdicts` and `HassUpdates` (`awaiting_approval` / `waiting`) |
| 3. Human-in-the-loop | everything installed by button, first install and first verification | in progress: WF4 built 22.09 for add-ons; first install and verification live (plex 4.1.1, executions 3330/3331); WF4 active since 22.09; core added 30.09, installed live on 16.10 and 28.10 ([`history.md`](history.md) §8 item 82); os added 05.11, HACS 12.11, no live install of either yet (§8) |
| 4. Add-on autopilot | auto-install by the rule from §7 | not started; `_shortcut` has not been true once so far ([`history.md`](history.md) §8 item 35); the go-ahead comes from the verdict history (§12), threshold not decided |
| 5. Extension | HACS allowlist, aging tuned on collected statistics | not started |

Phase 2 must not be skipped: it measures how far the model's judgement can be trusted on the real update stream.

---

## 12. Verdict diagnostics and audit

Goal: see over months whether the model's advice is effective, whether it drifts, and where it fails outright —
without reading every Telegram message.

**Built**

- **Verdict log** `HassVerdicts`: one row per model call with the model id, prompt hash, signals and their hash,
  the verdict after validation, corrections, tool queries and failure counters
  ([`wf2-evaluator.md`](wf2-evaluator.md) §9).
- **Detectors of explicit failures** in `Code: validate verdict` (§7): invented sources, searches in the wrong
  repository, `install` against the hard rules. They act on the verdict at once and leave counters in the log.
- **Search guard** in the tool nodes: a query without `repo:` cannot search all of GitHub, and the rest of the query
  is one group without parentheses of its own, so neither an `OR` nor a parenthesis leaves the repository
  ([`history.md`](history.md) §8 items 36, 95). Behind it the tool-misuse detector checks the `repo:` the node searches
  and the repository of every result.

**What the log answers**

| Question | From |
| --- | --- |
| Instability | same `EntityId` + `TargetVersion` + `SignalsHash`, different `Verdict` / `Confidence` / `Risk` |
| Drift after a change | distributions of verdicts and counters before and after a new `PromptHash` or `Model` |
| Explicit failures | `UnverifiedSourceCount`, `ToolMisuseCount`, `ForeignRepoCount`, `RuleViolations`, `AgentError`, `Valid = false` |
| Effectiveness | `AutoAllowed` / `Shortcut` rates; later joined with the outcome in `HassUpdates` (`VerifyResult`, `skipped`) |
| Owner agreement | the verdict (`HassVerdicts`, joined by `RowId`) against the owner's button (`HassUpdates.Status`, `DecisionBy`, `SnoozeUntil`) |
| Cost | `ToolCalls` per row |

Joining a decision to its verdict needs no extra column: a press answers the last verdict of the row before it;
`snooze7` is visible in `SnoozeUntil`. A `waiting` row (override) is re-analysed every 7 days, an `awaiting_approval`
row nobody pressed after 14 days; a press on the older message of such a row is joined to the newer verdict — close
enough, since it is rare.

**What counts as right.** There is no true label for "safe". Three proxies: the owner's button (agreement or not),
the install outcome (`VerifyResult`, «💥 Problem» later), and hindsight — did a hotfix in the same line follow soon,
which WF1 records for free as `superseded` chains with `FirstSeen`. An `install` was right if it was installed and
nothing broke; a `wait` was right if a hotfix or complaints followed. The `log:` value of `Error` (§5) is a machine
signal, not a label: whether new log errors predict a «💥» press is itself a question for the audit, and the owner sees
the ⚠️ before pressing, so a press after a warning is not independent evidence. The audit does not read it yet
([`history.md`](history.md) §8 item 68).

**Volume** (25.09): about one verdict a day, 4–15 KB per log row, some 3 MB a year. Percentages need dozens of owner
decisions, i.e. months; a structural failure (a rule that never fires, a data source missing for a whole group of
add-ons) shows on one to three cases. The audit reads cases, it does not score the model.

**Built in three steps** (decided 25.09; replaces the audit and export targets of 16.09)

- **Storage:** the Data Tables are the only store (`HassAudits` joined them on 27.09). No export to Google Drive or
  git; the n8n add-on data is in the HA backup. Revisit only if the tables approach the n8n Data Tables size limit.
- **Log additions in WF2** — **built and published 25.09** (`b32f9b1e`)
  ([`wf2-evaluator.md`](wf2-evaluator.md) §9):
  - a **compact trace** (`ToolResults`): per tool call the results the model saw (number, title, URL, state, date),
    capped at 12 000 characters; the model's answer before the validator (`ModelAnswer`). n8n prunes executions after
    about 14 days (on 25.09 the oldest kept one was from the evening of 11.09), the audit runs monthly — the trace
    must be in the table. Tokens are not logged: they exist only per LLM call in the model sub-node;
  - a **self-describing configuration**: `ConfigParts` hashes the behaviour fields of agent, model, parser, tools,
    `Code: build signals` and `Code: validate verdict`, `ConfigHash` is the version key, and the first row after a
    change carries the text of the changed parts in `ConfigText` (tracked in the workflow static data), so the log
    itself records what ran — `hash(text)` equals the part hash ([`history.md`](history.md) §8 item 30). The audit
    takes "what ran" from the log and "why it changed" from `history.md`;
  - `ExecutionMode` separates test runs; `N8nVersion` stays empty, the add-on does not set `N8N_VERSION`;
  - a failed insert no longer stops the run: it is noted and fails the run at the end, after every verdict was sent.
- **Labels** — **built and published 25.09:** WF3 accepts presses on `waiting` rows (§4); «💥 Problem»
  after an install writes `VerifyResult = problem` (§5, §9). The new-column variant was dropped: it would have touched
  the schema of all eight update nodes.
- **Audit workflow HASS Updates 5 · Monthly audit** — **built 27.09** ([`wf5-audit.md`](wf5-audit.md),
  [`history.md`](history.md) §6.10, §8 item 66). The design of 25.09 was reviewed by a board and the prompt by three
  experts before the build; what changed on the way:
  - **The code counts, the model interprets.** `Code: build audit facts` computes flat fact sheets per case and per
    verdict: what the owner decided and what happened afterwards (two labels, a snooze is not a decision, an auto-update
    is not the owner's), agreement, verdict flips only on the same signals and the same logged configuration, the
    release rhythm of the entity, detector counts, rows closed before any verdict. "Why `_shortcut` failed" is not
    recomputed: that would copy WF2's rule.
  - **Case and window:** a case is a row with a logged verdict; the decisive verdict is the one whose `AnalyzedAt`
    the row carries. The window runs since the last production audit with a usable answer, so a failed model call or a
    missed month is caught up by the next run.
  - **Findings are checked as claims:** each cites `{ref, key, value}` from the fact sheets; `Code: check findings`
    drops a finding whose claim does not match, and the digest says it checks facts, not conclusions. Known items of
    history §7–§8 and repeats of the previous audit are folded into one line.
  - **The auditor knows the rules and the closed questions:** the configuration that produced each verdict comes from
    `ConfigText` in the log itself; this document and [`history.md`](history.md) come from `main` of the repository in
    `HASS_UPDATES_DOCS_REPO` (default `brusini/hass-update-agent`) through `GitHub PAT`. No commit messages: `history.md` records every WF2 change with its reason.
  - **Call shape:** Basic LLM Chain without tools or parser, Fable 5.1 with streaming (probe 3998: no sampling
    parameters sent, braces in the system message pass). **Advice only**; if the model fails, the digest carries the
    facts alone.
  - Cost: September 2026 (9 cases, ~76 k tokens in) took 2.5 minutes, about $1.
  - **Checkpoint** ([`history.md`](history.md) §7 item 66): after three production digests the owner decides whether the
    model part pays off ([#29](https://github.com/brusini/hass-update-agent/issues/29)).
- **Canary** (not part of the audit): recorded inputs re-run on a prompt or model change and compared with the
  recorded verdicts. Not built; prompt changes are checked by one paid call ([#20](https://github.com/brusini/hass-update-agent/issues/20)).
