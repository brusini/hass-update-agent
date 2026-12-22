# WF4 "HASS Updates 4 · Install and verify" — Installer and Verifier

**Status:** September 2026 · **active** since 22.09, every 20 minutes.
The deployed version is the `versionId` in `workflows/hass-updates-4.json`; what changed when is in
[`history.md`](history.md).
**Built:** installs the `approved` rows (add-ons, core, the OS and HACS) and verifies every installation; reports in
Telegram. A new OS waits for the owner's «🔄 Reboot», a HACS integration for «🔄 Restart HA» (§5).

Related: [`architecture.md`](architecture.md) §8 · [`wf3-buttons.md`](wf3-buttons.md) · [`history.md`](history.md)

---

## 1. Why one workflow

Architecture v1 planned two workflows. The owner chose one (22.09): every run first looks for busy rows and only
installs when there are none. The busy row is the lock itself, so there is no second schedule to coordinate and two
installations can never overlap.

| Owner decision (22.09) | Value |
| --- | --- |
| Structure | one workflow, every 20 minutes |
| Install window | 10:00–19:59 in the time zone of n8n; verification runs around the clock |
| Classes | `addon` only; `core`, `os`, `supervisor`, `hacs` later, once the chain has proven itself |
| Backup | `backup: true` where supported |

| Owner decision (30.09, [`history.md`](history.md) §8 item 40) | Value |
| --- | --- |
| Classes | `addon` and `core`. `os` is the next step (the update does not reboot the host by itself, [`history.md`](history.md) §8 item 72); `hacs` and `supervisor` stay manual |
| Window for core | the same as for add-ons |
| Core verification | version, `RUNNING`, and the integrations compared with those loaded at analysis |
| A class the Installer does not handle | «Install» is not written: HASS Updates 3 · Verdict buttons answers "install by hand" ([`wf3-buttons.md`](wf3-buttons.md) §4) |

| Owner decision (05.11, [`history.md`](history.md) §8 item 72) | Value |
| --- | --- |
| Classes | `addon`, `core` and `os`; `hacs` and `supervisor` stay manual, their first button says «🖐 By hand» |
| Reboot after an OS install | by a button: the owner presses «🔄 Reboot» under the message when it suits him; nothing times out while the row waits |
| Core and OS | never within a day after each other |
| An alert for a host that does not come back | an outside watchdog; the reboot happens only on his press |

| Owner decision (09.11, [`history.md`](history.md) §8 item 74) | Value |
| --- | --- |
| Classes | `addon`, `core`, `os` and `hacs`; `supervisor` stays manual, its first button says «🖐 By hand» |
| HA restart after a HACS integration | by a button: the owner presses «🔄 Restart HA» under the message when it suits him; nothing times out while the row waits; a card or a theme needs no restart |
| HACS and core / OS | no day apart: one install at a time, in the order of approval |

| Owner decision (13.11, [`history.md`](history.md) §8 item 88) | Value |
| --- | --- |
| Order | HACS first among the approved rows, before older rows of any other class: an integration from HACS may need its update to run on a new core |
| Under a core verdict | the HACS updates still waiting ([`wf2-evaluator.md`](wf2-evaluator.md) §8) |

The window keeps installs away from WF1 (21:00) and WF2 (21:30), and makes sure the
owner is around when something breaks.

---

## 2. Flow

```text
Trigger: every 20 min
 → Code: pick locale                (texts of the messages, locales/README.md)
 ├─ first: HTTP POST: HA installer timestamp (continue on error) → Skip: installer timestamp sent
 └─ then:
 → Table: get busy rows            (Status approved / installing / verifying / awaiting_reboot, or InstalledAt in the
                                    last 24 h; any condition)
 → Code: plan run
 → Switch: route action ─┬─ install → HTTP GET: HA check entity (one read per candidate, errors as items)
                         │            → Code: check install
                         │            → IF: install current ─ false → Skip: install not current
                         │            → Table: mark installing (Always Output Data)
                         │            → IF: installing written ─ false → Skip: install lost race
                         │            → HTTP POST: HA update install (30 s, errors as items)
                         │            → Code: install result
                         │            → Table: write install result (Always Output Data) ──────┐
                         ├─ verify  → HTTP GET: HA verify entity (errors as items)               │
                         │            → Code: read addon info (errors as items, state only)     │
                         │            → HTTP GET: HA addon log (30 s, errors as items)           │
                         │            → Code: read os info (errors as items, os rows only)       │
                         │            → Code: read hacs info (errors as items, hacs rows only)   │
                         │            → HTTP GET: HA config (15 s, errors as items)              │
                         │            → Code: check verify                                       │
                         │            → IF: verify decided ─ false → Skip: still installing      │
                         │            → Table: write verify result (Always Output Data) ────────┤
                         ├─ idle    → Skip: nothing to do                                        │
                         └─ other   → Fail: unknown action                                       │
 Code: build message ◄───────────────────────────────────────────────────────────────────────────┘
 → IF: message needed ─ false → Skip: nothing to send
 → IF: done message ─┬─ true  → Telegram: send done (retry, «💥 Problem») ─────────┐
                     └─ false → IF: reboot message ─┬─ true  → Telegram: send reboot │
                                                    │          (retry, «🔄 Reboot» │
                                                    │          or «🔄 Restart HA») ──┤
                                                    └─ false → Telegram: send result │
                                                               (retry) ─────────────┴─→ Skip: message sent
```

The timestamp branch writes `input_datetime.hass_updates_last_install_check` on every run; an HA automation alerts
after 1 hour of silence ([`architecture.md`](architecture.md) §10, [`history.md`](history.md) §8 item 46). It stays
above `Table: get busy rows` (two sticky notes): execution order v1 runs it first. Mock run 3891.

Settings: Error Workflow Global Error Handler, the time zone of n8n, execution order v1,
`saveDataSuccessExecution: none` — successful runs are not saved (owner decision, 26.09: 72 empty runs a day would
clutter the list); failed runs are.

---

## 3. Plan

**`Code: plan run`** makes one decision per run:

1. Any row in `installing` / `verifying` / `awaiting_reboot` → `verify`, one item per busy row. Nothing is installed
   in this run. A new OS or a HACS integration waiting for the owner's press holds the lock as long as it waits.
2. Otherwise the `approved` rows of the classes in `INSTALL_CLASSES` (`addon`, `core`, `os`, `hacs`), oldest `id`
   first → `install`, one item per row that may go, in that order, if the hour of `$now` (the time zone of n8n) is
   within `[10, 20)`. `Code: check install` installs the first of them that HA still offers (§4), so one install per
   run, and a row HA moved past does not hold back the others until WF1 closes it ([`history.md`](history.md) §8
   item 54). A `core`
   or `os` row is held while a row of the other of the two has an `InstalledAt` less than 24 hours old (owner decision
   05.11): the table read returns those rows too, by `InstalledAt`, whatever their status. A `hacs` row is never held
   and holds nothing (owner decision 09.11), and it goes first: the approved `hacs` rows, oldest first, before the
   rows of every other class (`FIRST_CLASSES`, owner decision 13.11). Installed, a HACS integration waits in
   `awaiting_reboot` and holds the lock, so a core row approved with it follows only after HA has restarted.
3. Otherwise `idle` with the reason: nothing approved, no installable class, a restart class held ("row 3005 (os)
   waits: core row 2970 was installed less than 24 h ago"), or outside the window.

An empty table read gives no items and the run ends after `Table: get busy rows`.

`INSTALL_CLASSES` is repeated in HASS Updates 3 · Verdict buttons → `Code: plan decision`, which does not approve a row
of another class, and in HASS Updates 2 · AI verdict → `Code: format telegram`, which labels the first button by it;
`tests/contracts/classes.test.js` keeps the three lists equal. A busy core, OS or HACS row locks every other install,
like any busy row.

---

## 4. Install

- **`Code: check install`** reads the result of `HTTP GET: HA check entity` for every candidate, in the order of
  `Code: plan run` (one item each), and installs the first row whose entity is `on`, offers exactly its target version
  and has not installed it yet. A row whose read failed, whose target is already installed, whose entity is not `on`
  or that HA offers another version of is passed over, with no write. WF1 closes such a row on its next run when the
  entity is `off` or offers a newer version (decision of 16.09); while the entity is `unavailable` or cannot be read,
  the row stays `approved`, and no message says so ([`history.md`](history.md) §8 item 98). A candidate HA already
  installs (`in_progress`) stops the run, wherever it stands in the order: nothing is installed. HA drops that mark
  only when the installed version changes or the call fails, so after 240 minutes without a change of the entity
  (`last_updated`; `STUCK_MINUTES`) it holds back its own row only. A `core` row is passed over while an approved
  `hacs` row ahead of it was passed over for another reason than "already installed": HACS goes before core. An `os`
  row behind such a `core` row waits with it: installed first, it would hold core back for a day. With no row left, `_reason` names every row and its reason, and
  the run ends at `Skip: install not current`. The output carries the class of the chosen row (`_updateClass`),
  which `Code: install result` reads.
- `backup` is `true` only when both `SupportsBackup` of the row and bit 8 of the entity's `supported_features` say so.
- **`Table: mark installing`** writes `Status = installing` and `InstalledAt`, compare-and-set from the status just
  read (`approved`). A write that matches nothing ends the run (`Skip: install lost race`), so a press or a WF1 close
  in between wins.
- **`HTTP POST: HA update install`** — `POST /api/services/update/install` with `{entity_id, backup}`, timeout 30 s.
  HA blocks until the update is done. **`Code: install result`**: an answer, a timeout, or 502, 503 or 504 from the Supervisor proxy
  → `verifying` (the call went out, HA carries on, or the proxy lost Core; the verify branch decides); any other error → `failed`, `VerifyResult = failed`, `Error` = the error text (≤ 500).
  Written by **`Table: write install result`**, compare-and-set from `installing`.
- **Core.** The update restarts HA, so the call never answers normally: it times out, or the connection drops. For a
  core row a connection-level error (no HTTP status: `ECONNRESET`, `ECONNREFUSED`, …) therefore also means "went out"
  → `verifying`; an error with an HTTP status (`error.status`, message `"400 - …"`) stays a refusal. If the call never
  reached HA, the verify branch ends the row with a timeout and says that HA still runs the old version. Supervisor
  restarts only the Core container, so the n8n add-on keeps running: «⏳ Installing» is sent and the next runs verify
  (from the Supervisor source; not seen live yet).

- **OS.** HA asks for a backup, then the Supervisor downloads the new system and writes it to the other slot; the call
  times out after 30 s and the row goes to `verifying`. Supervisor does not reboot the host: the verify branch finds
  the new system waiting and asks the owner (§5).

- **HACS.** HACS downloads the new version during the call; its update entities offer no backup
  (`supported_features` 23), so `backup` is `false`. The row goes to `verifying` whether the call answers or times
  out. An integration runs the new code only after HA restarts: the verify branch asks the owner (§5). Mock run 11459.

A row stuck in `installing` (n8n died during the call, e.g. an update of the n8n add-on itself) is picked up by the
verify branch exactly like `verifying`.

---

## 5. Verify

**`Code: check verify`** pairs the answers of the six nodes before it with the rows by index (every node of the
branch runs once per busy row and passes its error through as an item). For an add-on:

| Decision | Condition | Write |
| --- | --- | --- |
| `done` | `installed_version == TargetVersion`, not `in_progress`, entity `off` (or HA already offers a newer version); an add-on with a `Slug` must be `started` | `Status = done`, `VerifyResult = ok`, `Error` = the log check |
| `done_not_running` | installed as above, the add-on is not `started` and was not `started` before the update either (`Signals.addon_state`, recorded by WF2 at analysis) — Supervisor restarts only an add-on that was running | `Status = done`, `VerifyResult = ok_not_running` |
| `failed` | installed, the add-on is known not to be `started` and was `started` before (or its state before is unknown) `NOT_STARTED_TIMEOUT_MIN` = 20 minutes after `InstalledAt`; or the timeout below | `Status = failed`, `VerifyResult = timeout`, `Error` with the reason and the last state seen; for "not started" followed by `; ` and the log check |
| `wait` | anything else — HA restarting, still installing, add-on not started yet within 20 minutes, Supervisor unreadable | nothing |

**Timeout.** A row that is not done `TIMEOUT_MIN` = 60 minutes after `InstalledAt` (`updatedAt` when empty) — 90 for
core — fails, unless HA reports the installation `in_progress` or cannot be asked at all (the entity or, for core,
`/api/config` unreadable): then the row waits, up to `HARD_CAP_MIN` = 240 minutes. Before, a slow install was failed
while it was still running ([`history.md`](history.md) §8 item 53).

### Core

A core update restarts HA, so the update entity's `last_changed` is the start of the new process (probe run 4415).
**`HTTP GET: HA config`** reads `/api/config` (`state`, `version`, `recovery_mode`, `safe_mode`, `components`).

| Decision | Condition | Write |
| --- | --- | --- |
| `done` | the entity as for an add-on **and** the running HA reports `version == TargetVersion` and `state == RUNNING`, and HA has been up `SETTLE_MIN` = 10 minutes (30 minutes after `InstalledAt` when the start time is unknown) | `Status = done`, `VerifyResult = ok`, `Error` = the integration check |
| `failed` | HA started in recovery mode | `VerifyResult = recovery_mode` |
| `failed` | HA restarted after `InstalledAt`, is `RUNNING`, and both the entity and HA report the old `InstalledVersion`: Supervisor rolled the update back | `VerifyResult = rolled_back`, at once |
| `failed` | the timeout above | `VerifyResult = timeout` |
| `wait` | anything else — HA down or starting, the backup or the pull still running, up for less than 10 minutes | nothing |

The old version without a restart is the backup phase, not a rollback: the row waits. The add-on nodes of the branch
are called with the slug `-` for a core row and their errors are ignored.

### OS

Supervisor writes the new system next to the running one and reports it as `version_pending` until the host reboots
(Supervisor source, `os/manager.py`; history §8 item 72). The update entity already shows it installed, so the entity
decides nothing: **`Code: read os info`** reads, for an OS row only, the Supervisor's `/os/info` (the running and the
pending system, the boot slot) and `/host/info` (`boot_timestamp`, the end of the last boot in microseconds — probe
run 9835) and passes those four fields on; other rows make no call.

| Decision | Condition | Write |
| --- | --- | --- |
| `awaiting_reboot` | not pressed yet, the new system is written (`version_pending` = target), the host runs the old one | `Status = awaiting_reboot`; the 🔄 message with «Reboot» |
| `wait` | `awaiting_reboot`, the new system still waits: the owner decides when, nothing times out | nothing |
| `done` | the host runs the target and HA is `RUNNING` and up `SETTLE_MIN` = 10 minutes — after the press or a reboot by hand | `Status = done`, `VerifyResult = ok`, `Error` = the integration check below |
| `failed` | the host booted after the ask or the press and runs another system: the new one did not start and the bootloader went back | `VerifyResult = rolled_back`, at once |
| `failed` | HA in recovery mode on the new system | `VerifyResult = recovery_mode` |
| `failed` | not written `OS_TIMEOUT_MIN` = 90 minutes after `InstalledAt` (4 hours while the Supervisor cannot be asked); the written system gone from `awaiting_reboot` without a reboot; not on the new system 4 hours after the press | `VerifyResult = timeout` |
| `wait` | anything else — still writing, pressed and the host not back yet | nothing |

"After the ask" is the row's `updatedAt`: nothing writes an `awaiting_reboot` row but the press, and nothing writes a
pressed row (`verifying`, `VerifyResult = reboot`, written by HASS Updates 3) but the verdict. The reboot itself is
HASS Updates 3's: [`wf3-buttons.md`](wf3-buttons.md) §5.

**Integration check.** Once `done`, the integration domains loaded at analysis (`Signals.loaded_components`, written
by WF2 for core and OS rows) are compared with those loaded now, both reduced to domains the way WF2 does it
(`sonoff.switch` → `sonoff`). The missing ones go into `Error` — `ha: missing=N loaded=M | a, b` — and into the
message as a ⚠️ line. `ha: no baseline` when the row has no list, `ha: safe mode` when HA runs in safe mode. Advice
only, and a narrow one: it sees an integration that did not load at all (import or `async_setup` failed), not one
whose config entry failed later; the list may be days old, so an integration the owner removed meanwhile shows as
missing. The core log is not read ([`history.md`](history.md) §8 item 73).

`BackupSlug` is written `null`: Supervisor answers `/backups` with 403 for the n8n add-on (`hassio_role: default`,
live run 3331), and the owner does not need the slug ([`history.md`](history.md) §8 item 31) — HA makes the backup
requested with `backup: true`; whether it exists is checked in the HA UI.

### HACS

The class `hacs` covers the update entities of HACS and, since Home Assistant 2026.11, of the Marketplace, the core
integration that replaced HACS with the same entity ids, categories and features ([`history.md`](history.md) §8
item 90). "HACS" below stands for either. The Marketplace installs only for a user who has accepted its warning, and
WF4 calls as the user Supervisor: without that acceptance `update.install` answers `warning_not_accepted` and the row
fails ([`deploy.md`](deploy.md) step 2; HASS Updates 0 · Setup check → `Code: probe marketplace` checks it).
HACS downloads the new version during the install, and the update entity shows it installed at once; an integration
runs the new code only after Home Assistant restarts, a dashboard card or a theme at once ([`history.md`](history.md)
§8 item 74). The Marketplace leaves the release summary empty and asks for the restart in a repair instead; the
installed version reaching the target is enough for `awaiting_reboot`. **`Code: read hacs info`** reads, for a HACS row only, through the Supervisor proxy:

- the category of the repository: HACS sets it as the model of the device of its update entity — `integration`,
  `plugin` (a dashboard card), `theme`, `template`, `python_script`, `appdaemon`, `netdaemon`; HACS itself has none
  (template `device_attr(device_id(<entity>), 'model')`, probe run 10772);
- when HA started: HA has no start time of its own in the API, but every state is created anew when it starts, so the
  oldest `last_changed` of all states is the start (probe run 10776). It comes from HA, not from the entity: a newer
  release that appears meanwhile changes the entity too;
- the config entries, `GET /api/config/config_entries/entry` (probe run 10773).

Other rows make no call. The entity id goes into the template only when it is a plain `update.<id>`.

| Decision | Condition | Write |
| --- | --- | --- |
| `done` | a category that needs no restart (`plugin`, `theme`, `template`, `python_script`, `appdaemon`, `netdaemon`), the target installed and not `in_progress` | `Status = done`, `VerifyResult = ok` |
| `awaiting_reboot` | not pressed yet; an integration, HACS itself or a category that could not be read; downloaded: HACS reports the target, or its release summary asks for a restart | `Status = awaiting_reboot`; the 🔄 message with «Restart HA» |
| `wait` | `awaiting_reboot`, the download still there: the owner decides when, nothing times out | nothing |
| `done` | HA started after the ask or the press, is `RUNNING`, up `SETTLE_MIN` = 10 minutes, and HACS still reports the target — after the press or a restart by hand | `Status = done`, `VerifyResult = ok`, `Error` = the config entry check below |
| `failed` | HA started in recovery mode after the ask | `VerifyResult = recovery_mode` |
| `failed` | after the restart HACS reports another version; or the download gone while the row waits in `awaiting_reboot` | `VerifyResult = failed` |
| `failed` | not downloaded `TIMEOUT_MIN` = 60 minutes after `InstalledAt`; HA not restarted 4 hours after the press | `VerifyResult = timeout` |
| `wait` | anything else — still downloading, pressed and HA not back yet or up less than 10 minutes | nothing |

"After the ask" is the row's `updatedAt`, as for an OS. The restart itself is HASS Updates 3's:
[`wf3-buttons.md`](wf3-buttons.md) §5.

**Config entry check.** Once a HACS integration is `done`, every config entry that is not disabled and stands in
`setup_error`, `setup_retry`, `migration_error` or `failed_unload` goes into `Error` —
`ha: entries failed=N of M | domain (state), …` — and into the message as a ⚠️ line; `ha: not read (…)` when the read
failed, `ha: safe mode` in safe mode. All failed entries are listed, not only those of the repository: HACS does not
say which domain it installs. Advice only. Unlike the integration check of core it sees an entry whose setup failed,
and it needs no list from the analysis: WF2 gives HACS rows none (rule 9 of its prompt). A card or a theme gets no
check.

### Log check

The last gap of the verifier: an add-on that is `started` but broken inside — a service looping in a running
container, an integration that cannot connect. **`HTTP GET: HA addon log`** reads the add-on journal through the HA core
proxy: `GET <HASS_UPDATES_HA_URL>/api/hassio/addons/<Slug>/logs?verbose&no_colors` (default `https://homeassistant:8123`)
with `HA (local)` — the one node of the installer that reads HA directly: the Supervisor proxy, which its other HA
calls use, answers 403 for add-on logs. Header
`Range: realtime=<InstalledAt − 30 min>::0:3000` (the first 3000 entries from then). Every busy row is read; only a
`done` add-on and one that `failed` by not starting are checked. Not checked: no `Slug`, the n8n add-on itself (its
update stops the run), `done_not_running`, the 60-minute timeout.

1. **Parse.** `?verbose` lines are `<time> <host> <ident>[<pid>]: <message>`. The Supervisor writes the time as local
   time with its offset since the end of October (`2026-11-17 11:57:30.272+01:00`), as UTC without one before
   (`2026-09-24 08:00:57.955`); both are read: the time is built with `Date.UTC` (`Date.parse` would read it as n8n's
   local time) and the offset taken off ([`history.md`](history.md) §8 item 89). `\r` and ANSI codes are removed; a line
   without the prefix belongs to the previous entry.
2. **The new container.** `InstalledAt` is stamped before the backup and the image pull, so the old container stops
   after it. The check starts at the first start marker after `InstalledAt` — s6-overlay `preinit` or
   `s6rc-oneshot-runner: starting`, or the banner line ` App version:` — else at `InstalledAt`. Everything earlier is
   "before".
3. **Errors** by log format, case-sensitive: bashio `[hh:mm:ss] ERROR:`, Zigbee2MQTT `[date time] error:`, Mosquitto
   `Error:`, Python and Go levels, uvicorn `ERROR:`, `error:` at the start (logrotate), nginx `[error|crit|alert|emerg]`,
   Nginx Proxy Manager `› ✖  error`, `: fatal:`, `level=error`, JSON `"level":"error"`, `panic:`, `fatal error:`. Also
   an s6 service exit other than code 0 or signal 15 (a service dying inside a `started` container is logged at INFO),
   a second container start (`container started again`), and a traceback, named by its exception line. A level word
   elsewhere in the text is not an error: Mosquitto logs `Protocol error` on every healthy start, NPM's
   `› ⚠  warning   CommandError: error: …` is a warning.
4. **New or repeated.** An error whose normalized text (no time, numbers, ids) was also logged before is repeated.
   The owner is warned about new ones only (owner decision 29.09); both counts are kept. Equal lines collapse to `×N`.
5. **Write.** Masked (URL credentials, `token=` / `secret` / `password` / `authSig` values, `Bearer`, bot tokens,
   JWTs, 32+ character hex/base64), at most two lines of 150 characters, `Error` ≤ 500 — grammar in
   [`architecture.md`](architecture.md) §5. The log check is advice: `Status` and `VerifyResult` do not change.

It sees start-up errors only: one read, 20–60 minutes after the install, on the run that decides the row. Later
breakage is what the Problem button is for.

The 20-minute rule and `ok_not_running` are [`history.md`](history.md) §8 item 33 (27.09): before, a
stopped add-on (Glances in `error`, run 3877) ended `failed` after 60 minutes with rollback advice. The "installed"
message then says that the add-on is not running, as before the update, with the state it had (`result.not_running_was`).
Mock run 3980.

**`Table: write verify result`** writes compare-and-set from the status just read (`installing` / `verifying`).

---

## 6. Messages

**`Code: build message`** reads the row returned by the table write; an empty item (the write matched nothing) sends
nothing. Every message replies to the verdict message (`TgMessageId`) and is sent by `Updates Bot` to chat `HASS_UPDATES_CHAT_ID`.
The texts are the `result.*` keys of the catalogue in the language `Code: pick locale` chose; the code adds the icons,
the markup and the escaping.

| Status | Message (keys) |
| --- | --- |
| `verifying` | ⏳ `result.installing` (name, from → to) + `result.backup_requested` or `result.no_backup`; for core also `result.core_restart` — HA restarts, worry when no ✅ comes within 2 hours; for an OS `result.os_reboot` — a button will ask for the reboot; for HACS `result.hacs_restart` — an integration needs a restart, a button will ask for it |
| `awaiting_reboot` | 🔄 `result.os.reboot_ready` with the button «🔄 Reboot» (`button.reboot`, `<row id>:reboot`) through `Telegram: send reboot`; for HACS `result.hacs.restart_ready` with «🔄 Restart HA» (`button.restart`, the same callback). `Code: build message` labels the button (`rebootLabel`) |
| `done` | ✅ `result.installed` + ⚠️ `result.log.new_errors` with up to two lines, or `result.log.unchecked`; for core and OS ⚠️ `result.ha.missing_integrations` with the domains, or why they were not compared (`result.ha.*`); for a HACS integration ⚠️ `result.ha.failed_entries` with the entries + the backup line (`result.backup.*`); for an OS also the way back, `result.os.rollback` with `ha os boot-slot other`; for a HACS integration `result.hacs.rollback` (HACS → the repository → Redownload), for a card or a theme `result.hacs.no_restart` |
| `failed` | ❌ `result.failed`, `result.reason`, `result.from_log` with up to two lines, the backup line and the manual rollback path `result.addon.restore` (no automatic rollback — [`architecture.md`](architecture.md) §2) |

A failed core update gets its own advice instead of "restore only this add-on": `rolled_back` — HA runs the old
version again, nothing to restore, the reason is in Repairs and the Supervisor log; `recovery_mode` — check
`configuration.yaml`, then how to go back; `timeout` — nothing to restore if HA runs the old version, else the backup
made before the update (restore only Home Assistant) or `ha core update --version <old>` (`result.core.*`). A failed
OS: `rolled_back` — the host runs the old system again, nothing to restore (`result.os.rolled_back`);
`recovery_mode` — check `configuration.yaml`, then `ha os boot-slot other`; `timeout` — the old system runs until the
host boots the new one, `ha host reboot` if Repairs asks for a reboot (`result.os.timeout`). A failed HACS row:
`recovery_mode` — check `configuration.yaml`, then the way back through the Marketplace (`result.hacs.rollback`); otherwise
`result.hacs.no_rollback` — Settings → Marketplace → the repository → menu → Install another version, then
`ha core restart`.

**The Problem button** (owner decisions 25.09): `Code: build message` marks a `done` message
(`_problemButton`) and labels the button (`problemLabel`: 💥 and `button.problem`); `IF: done message` sends it through
`Telegram: send done` — a copy of `Telegram: send result` with one inline button, text `={{ $json.problemLabel }}`,
`callback_data` `<row id>:problem`. HASS Updates 3 · Verdict buttons turns the press into
`VerifyResult = problem` on the `done` row — a label for the verdict audit ([`architecture.md`](architecture.md) §12).
Other messages go through `Telegram: send result` as before. Mock run 3757: a verified row ended `done` and went out
through `Telegram: send done`.

---

## 7. Tests

- **Local:** `tests/hass-updates-4/` — every Code node: window in summer and winter time, lock, class
  filter, stale entity, backup flag, timeout vs refusal vs dropped connection, done / wait / timeout, the core rules
  (settling, rollback, recovery mode, the integration check), the OS rules (awaiting_reboot, a reboot by hand or by
  the button, the old system booted again, the day between core and OS, `Code: read os info`), the HACS rules (the
  category, awaiting_reboot, a restart by hand or by the button, the config entry check, no day to core and OS,
  `Code: read hacs info`), message texts. The log check on the
  formats of the probe runs 4291, 4292, 4297 (`tests/hass-updates-4/logs.js`), including the real Duck DNS install of
  24.09: the new container, error formats and non-errors, new vs repeated, masking, tracebacks, a second start, the
  banner, `\r`, an empty body, unparsed lines, a short window, journal times read in another time zone.
- **Log check mock runs** (29.09): 4299 — every node pinned: a clean log, a new Zigbee2MQTT error (⚠️), Mosquitto not
  started with an error line («From the log»); 4300 — the log read live: Mosquitto `new=0` after a real container start,
  the Duck DNS install of 24.09 `container started again ×2` (two host restarts on 29.09), an unknown slug → `log: not
  read (404 …)`, still `done`.
- **Journal time with an offset** (18.11, [`history.md`](history.md) §8 item 89): the journal of the TimescaleDB install
  of 17.11, read again over SSH, gave `log: unparsed` before the fix and `new=1 … | container started again` after it
  (the add-on restarts once after upgrading its databases); mock run 12762 — a journal with `+01:00`, a new error after
  the start and a repeated one → `log: new=1 repeated=1 lines=5`.
- **Mock runs** (every Data Table, HTTP and Telegram node pinned): 3323 (install, call timed out → `verifying`, core row
  ignored), 3324 (three busy rows: done, timeout, still installing; an `approved` row not installed; a write that
  matched nothing sends nothing), 3325 (`update.install` refused → `failed`, HTML escaped), 3326 (HA offers 4.1.2 →
  nothing written). 3327: only the trigger pinned, the real table read returned no rows.
- **Live** (22.09, version `0978e66e`, manual mode): owner pressed «Install» on plex 4.1.0 → 4.1.1 (row 2925).
  - 3330: `approved → installing → verifying`; HA answered `update.install` after 27 s, before the timeout, with the
    changed states; «⏳ Installing» sent as a reply to message 14.
  - 3331: entity `off` with 4.1.1, add-on `started` → `done`, `VerifyResult = ok`; `/backups` 403 → `BackupSlug`
    empty; «✅ Installed» sent.
- **Core** (30.09): probe runs 4415 / 4416 (temporary workflow, archived) — `/api/config` keys, the core entity
  (`supported_features` 15, `last_changed` = the start of HA), the error items of a refused connection and of an HTTP
  status, Supervisor `core/info`, `os/info`, `resolution/info` (readable with the add-on token, 401 through the HA
  proxy), the core log format. Mock runs, everything pinned: 4417 — a core row is planned, the call ends in
  `socket hang up` → `verifying`, «⏳ Installing … will restart»; 4418 — four busy rows pair through the five lists:
  core `done` with one missing integration, core rolled back, core in recovery mode, an add-on `done` with a clean log.
- **OS** (05.11): probe run 9835 (temporary workflow, archived) — `/os/info` after the owner's manual install of 18.4
  (version 18.4 in slot A, 18.2 left in slot B, nothing pending), `/host/info` `boot_timestamp` in microseconds, and
  an admin action of HA called through the Supervisor proxy reaches the Supervisor (`hassio.addon_stdin` to Mosquitto:
  500 "does not support writing to stdin", not 401). Mock runs, everything outside pinned: 9837 — a written system,
  the host on the old one → `awaiting_reboot`, the 🔄 message through `Telegram: send reboot`; 9838 — pressed, the host
  on 18.4 → `done` with the integration check and the way back; 9839 — the real table read with the new filter (no row
  in it today; the `InstalledAt` "greater than" filter checked on the table: it returned only the install of 30.10 of
  the last week).
- **HACS** (09.11–12.11): probe runs 10772, 10773, 10776 (temporary workflows, archived) — the category in the model
  of the device (Sonoff LAN, Alarmo → `integration`, cards → `plugin`, themes → `theme`, HACS itself → none;
  `supported_features` 23 on every HACS entity), the config entries through the Supervisor proxy (42, none failed),
  the start of HA from the oldest `last_changed`, the code of `Code: read hacs info` as a whole. Mock runs, everything
  outside pinned, `Code: read hacs info` live: 11458 — five busy HACS rows: an integration downloaded →
  `awaiting_reboot`, the 🔄 message with «🔄 Restart HA»; an integration after the restart → `done`,
  `ha: entries failed=0 of 42`; a card → `done` without a restart; the download gone while waiting → `failed`; no
  restart 4 hours after the press → `failed` / `timeout`. 11459 — an `approved` HACS row is installed 2 hours after a
  core install, without a backup, «⏳» with `result.hacs_restart`. 11685 (13.11) — three approved rows: an add-on, a
  core row and the newest of the three, a HACS row; the HACS row is installed.
- **Core live:** 2026.10.1 on 16.10 (row 2984) and 2026.10.4 on 28.10 (row 3003), both `done` / `ok` with the
  integration check ([`history.md`](history.md) §8 item 82).
- Not verified live: a refused call, a timeout, a stuck row, a compare-and-set that matches nothing, an OS install
  with the reboot press, a HACS install with the restart press.
