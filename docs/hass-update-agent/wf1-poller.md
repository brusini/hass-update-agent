# WF1 "HASS Updates 1 · Poll HA" — Poller

**Status:** September 2026 · active, trigger 21:00 (since 18.09).
The deployed version is the `versionId` in `workflows/hass-updates-1.json`; what changed when is in
[`history.md`](history.md).
**The built state is the target state.**

Related: [`architecture.md`](architecture.md) · [`wf2-evaluator.md`](wf2-evaluator.md) · [`history.md`](history.md)

---

## 1. Purpose

Once a day, compares the `update.*` entities in HA with the table `HassUpdates` and performs four actions: insert a
new row, close a row as `superseded`, as `resolved_externally` / `skipped_externally` or as `gone`. Every run ends with a heartbeat in HA.
It makes no decisions and sends nothing to Telegram.

Error Workflow: Global Error Handler. Time zone: that of n8n (`GENERIC_TIMEZONE`); the workflow pins none.

---

## 2. Nodes

```text
Trigger: daily poll → HTTP POST: HA classify entities → Table: get all → HTTP GET: HA states
  → Code: build rows → Code: diff rows
  → Switch: route action ─┬─ insert    → Table: insert new      → Skip: row inserted
                          ├─ supersede → Table: mark superseded → Skip: row superseded
                          ├─ resolve   → Table: mark resolved   → Skip: row resolved
                          ├─ orphan    → Table: mark gone       → Skip: row gone
                          ├─ heartbeat → HTTP POST: HA poller timestamp
                          │                → HTTP POST: HA poller heartbeat → Skip: heartbeat sent
                          └─ fallback  → Fail: unknown action
```

| Node | Type | Role |
| --- | --- | --- |
| `Trigger: daily poll` | Schedule | daily 21:00 (08:00 until 18.09) |
| `HTTP POST: HA classify entities` | HTTP POST `/api/template` | entity lists of the `hassio` integration and of `hacs` with `marketplace` (the Marketplace of HA 2026.11 that replaced HACS) and the add-on slugs (`slugs`: `[entity, slug]`) in one template; the body is plain JSON with the Jinja of HA, never an n8n expression, which would read its `{{ … }}` as JavaScript (`tests/contracts/lint.test.js`) |
| `Table: get all` | Data Table Get, Return All, **Always Output Data** | the whole table |
| `HTTP GET: HA states` | HTTP GET `/api/states`, **Execute Once** | ~466 entities |
| `Code: build rows` | Code | `update.*` filter, class, version delta, slug |
| `Code: diff rows` | Code | HA vs. table, outputs actions and one heartbeat item |
| `Switch: route action` | Switch on `_action`, Fallback Output | `insert` / `supersede` / `resolve` / `orphan` / `heartbeat` |
| `Table: insert new` | Data Table Insert | new row, `Status = discovered` |
| `Table: mark superseded` | Data Table Update | only `Status = superseded` |
| `Table: mark resolved` | Data Table Update | only `Status`: `_resolvedStatus` from `Code: diff rows` (`resolved_externally` / `skipped_externally`), `resolved_externally` when missing |
| `Table: mark gone` | Data Table Update | only `Status = gone` |
| `HTTP POST: HA poller timestamp` | HTTP POST `/api/services/input_datetime/set_datetime` | run time into the helper |
| `HTTP POST: HA poller heartbeat` | HTTP POST `/api/states/sensor.hass_updates_poller` | run time and counters into the sensor |
| `Skip: row …`, `Skip: heartbeat sent` | No Op | explicit end of every branch |
| `Fail: unknown action` | Stop and Error | unknown `_action`: "Code: diff rows produced an unknown _action." |

HTTP nodes to HA: `http://supervisor/core/api` with the Supervisor token of the add-on in the header, no credential
([`architecture.md`](architecture.md) §10).

---

## 3. `Code: build rows`

- **Class** — by integration membership, not by the shape of the version:
  - `core` / `os` / `supervisor` — first, by three fixed `entity_id`s
    (`update.home_assistant_core_update`, `…_operating_system_update`, `…_supervisor_update`);
  - `hacs` — entity in `integration_entities('hacs')` or `integration_entities('marketplace')`: since HA 2026.11
    the Marketplace, a core integration, replaced HACS with the same entity ids ([`history.md`](history.md) §8
    item 90); the class keeps its name;
  - `addon` — entity in `integration_entities('hassio')`;
  - everything else is device firmware and is dropped. Filtering by `installed_version = -1` would be wrong: a device
    with a normal version string would slip into the pipeline.
- **Classification guard.** If `HTTP POST: HA classify entities` returned both lists empty — `throw`. Without it every
  add-on and HACS entity would be dropped silently as firmware; only the three system entities would survive.
- **Version delta.**
  - `core` and `supervisor` use calendar versions (`YEAR.MONTH.patch`): one month apart — `minor`, two or more —
    `major` (the breaking changes of several releases accumulate).
  - `os`: HAOS versions are `major.minor`, where the minor is the bugfix level: `18.2 → 18.3` is `patch`, a new
    first number `major`.
  - Add-ons and HACS — semver on the first three numbers.
  - A version is its leading numbers and the suffix after them; the first number that differs decides. When the first
    three numbers are the same, it is a `revision`: a packaging revision (`2.14.1-1 → 2.14.1-2`), a fourth number
    (`2.63.23 → 2.63.23.1`) or the release of an installed prerelease (`v3.13.0b2 → v3.13.0`).
  - `unknown`: a version that does not start with a number (`dev`, `latest`); one lone number with a suffix, which is
    a commit hash (HACS shows one for a repository without releases) or a date (`2024-10-31`); a number lower than the
    installed one. HA turns an update entity on only when the offered version is higher or the two cannot be compared,
    so a lower number is a scheme this node does not understand, not a step back
    ([`history.md`](history.md) §8 item 26).
  - Result values: `patch` / `minor` / `major` / `revision` / `same` / `unknown`. Only `patch` lets an add-on take the
    shortcut of HASS Updates 2.
- **Slug** — add-ons only. First from the device registry: the classify template returns `[entity, slug]` for every
  `hassio` update entity whose device carries the identifier `('hassio', <slug>)` (`device_attr(e, 'identifiers')`;
  an entity without a device yields nothing, not an error). The fallback is `entity_picture` (`/addons/<slug>/`),
  which an add-on without an icon lacks (`update.hdd_tools_update`, [`history.md`](history.md) §8 item 22). Core,
  OS and Supervisor also have registry ids (`core`, `OS`, `supervisor`), but they are not add-on slugs: those rows,
  like HACS, keep an empty `Slug`. The log line `add-on slugs` counts the sources (`registry` / `picture` / `none`)
  and lists registry/picture disagreements; the registry wins.
- **`SupportsBackup`** — `supported_features & 8`.
- **Internal fields** (not written to the table as such): `_pending` (`state = on`), `_gone` (explicit `off`),
  `_skipped` (`off`, `skipped_version = latest_version`, not installed: a Skip in the HA UI), `_state` (for the
  heartbeat's `unstable_entities`), `_inProgress`, `_autoUpdate` (becomes the column `AutoUpdate`).

---

## 4. `Code: diff rows`

**Status sets**

| Set | Statuses | Meaning |
| --- | --- | --- |
| open | `discovered`, `analyzing`, `waiting`, `awaiting_approval`, `approved` | WF1 may close the row |
| busy | `installing`, `verifying`, `awaiting_reboot` | owned by WF4 (installer and verifier); the entity is skipped entirely. `awaiting_reboot`: a new OS waits for the owner's reboot, and HA already reports it installed |
| blocking | open + busy + `skipped` | a row in one of these blocks inserting its pair again |

`analyzing` is legacy (no longer written). `approved` is open by the owner decision of 16.09.

**Per HA entity**

- A busy row exists, or HA reports `in_progress` → nothing.
- Not offered:
  - explicit `off` → every open row of the entity → `resolve` as `resolved_externally`;
  - explicit `off` after a Skip in the HA UI (`_skipped`) → the row of the skipped version → `resolve` as
    `skipped_externally` (the owner's "no"; not blocking, so an undone skip brings the update back), an open row of an
    older target → `supersede` ([`history.md`](history.md) §8 item 21);
  - `unavailable` / `unknown` (HA or Supervisor restarting) → nothing, counted as `unstable`.
- Offered (`on`):
  - open rows with another target version → `supersede`;
  - the pair `EntityId|TargetVersion` has no blocking row → `insert` with `Status = discovered`, `FirstSeen = now`,
    `AgingFrom`, `AutoUpdate`. If a non-blocking row of the same pair exists (`done`, `failed`, `resolved_externally`,
    `skipped_externally`, `superseded`, `gone`), the insert is also counted as `reopened` — usually a rollback.

**`AgingFrom`** — start of the release line. The line is `major.minor`; for `os` only the major (HAOS `18.2 → 18.3`
is a bugfix). The value is the oldest `AgingFrom` (else `FirstSeen`) among the entity's rows in the same line, of any
status; with no such row — now. A hotfix inside the line continues the aging window; a new line starts a new one.

**Orphans.** Open rows whose entity is not in the HA input at all → `orphan` → `gone`. Two guards:

- at least 10 tracked entities (`MIN_TRACKED_FOR_ORPHANS`), otherwise the check is off (`orphan_check: false`);
- the row's class has at least one live entity in this run. An integration that failed to load takes all its
  entities with it; such rows are held (`orphan_held`), not closed.

**Compare-and-set.** Every closing action carries `_rowId` and `_expectedStatus` (the status as read).

**Action dedup at the output** distinguishes the types: `insert` by `EntityId|TargetVersion`, the closing actions by
row id. One key for all would suppress the closing of duplicates.

**Heartbeat item** — always the last item, never deduplicated: `{ _action: 'heartbeat', ts, attributes }`.

| Attribute | Meaning |
| --- | --- |
| `tracked` | HA entities after classification |
| `rows_total` | table rows read |
| `inserted` / `superseded` / `resolved` / `gone` | actions emitted; `resolved` counts `resolved_externally` only |
| `skipped_externally` | rows closed after a Skip in the HA UI |
| `unchanged` | entities with nothing to do |
| `unstable`, `unstable_entities` | entities skipped as `unavailable` / `unknown`, up to 10 as `entity=state` |
| `reopened` | inserts of a pair that had a closed row |
| `stuck_busy` | rows in `installing` / `verifying` whose `updatedAt` is older than 6 hours; a second signal — WF4 fails such a row after 60 minutes. `awaiting_reboot` waits for the owner on purpose and is not counted |
| `orphan_check`, `orphan_held` | whether orphans were checked; rows held back by the class guard |

---

## 5. Heartbeat

`Switch: route action` sends the heartbeat item down its fifth output, after the four write outputs; with execution
order v1 it runs after the table writes (verified in the test run of 16.09). If a write fails, the run stops and no
heartbeat is written.

1. `HTTP POST: HA poller timestamp` — `input_datetime.set_datetime` on `input_datetime.hass_updates_last_poll` with
   the Unix `timestamp`. The helper comes from the HA package (`ha/packages/hass_update_agent.yaml`) and survives HA
   restarts: it is the source for the alert.
2. `HTTP POST: HA poller heartbeat` — `sensor.hass_updates_poller`: state = run time (`device_class: timestamp`),
   the counters as attributes. A state created through the REST API disappears on an HA restart until the next run;
   it is a display, not the alert source. The body reads `$('Code: diff rows').last()`, because the item arriving
   from the first HTTP node is HA's response.

HA automation **"HASS updates workflows are silent"** (the same package): every hour; fires when the helper's
`timestamp` attribute is more than 26 hours old (an empty helper counts as old), and watches WF2 and WF4 the same way
([`architecture.md`](architecture.md) §10).

The heartbeat catches "n8n or the workflow is broken or did not run". It does not catch a dead host: HA and n8n run
on the same machine.

---

## 6. Decisions that must not be broken

1. **Order `HTTP POST: HA classify entities` → `Table: get all` → `HTTP GET: HA states` plus Execute Once on
   `HTTP GET: HA states`.** The shared-context calls run before the stream fans out into hundreds of items. Without
   Execute Once the node runs once per table row — the incident of 01.09 ([`history.md`](history.md) §3).
2. **Always Output Data on `Table: get all`.** On an empty table the node returns zero items and cuts the branch;
   the empty item is filtered out in `Code: diff rows` by the missing `EntityId`.
3. **A pair is blocked only by a blocking row** (§4), not by any row in history.
4. **Action dedup by type** (§4).
5. **Close only on explicit `off`**; `gone` only with both orphan guards.
6. **Never touch `installing` / `verifying` / `awaiting_reboot`.**
7. **Update nodes map exactly one column, `Status`**, and their column schema lists every other column (including
   `AgingFrom`, `AutoUpdate`) as not mapped. **Filter:** `id` Equals `{{ $json._rowId }}` **and** `Status` Equals
   `{{ $json._expectedStatus }}`. A UI save drops the default `id` / `eq` from the export — check the filter in the UI
   after editing.
8. **The heartbeat stays the last Switch output and the last item** of `Code: diff rows`; `Code: diff rows` always
   emits it, even when there is nothing to do.
9. **WF1 does not write WF2 columns.** `AnalysisAttempts`, `SourcesCount`, `TgMessageId` stay empty (until 16.09 WF1
   wrote `0`, which read as "checked, nothing found").

---

## 7. Telling a duplicate from a version chain

Rows of one entity follow each other with the same `Slug`, `FriendlyName`, `InstalledVersion` and look like
duplicates. A real duplicate has the same **pair** `EntityId|TargetVersion` and a `FirstSeen` identical to the
millisecond. Since 16.09 the same pair can legitimately appear twice after a rollback — the earlier row is then
closed (`done`, `failed`, `resolved_externally`, …) and the run counted it as `reopened`.

---

## 8. Tests

- **Local:** `tests/hass-updates-1/` — both Code nodes. `Code: build rows`: classes, the classification
  guard, slug sources (registry, picture, none, disagreement, the old template), version deltas, the skip flag.
  `Code: diff rows`: insert, the aging window per line (os by major), supersede, resolve, unstable states, the busy
  freeze, blocking and reopened pairs, orphans with the class guard, dedup, stuck busy rows, the heartbeat, a Skip in
  the HA UI.
- **Mock runs** (every write to the table and to HA pinned): 3849 (the two HA reads and `Table: get all` real: slugs
  from the device registry), 3853 (`HTTP GET: HA states` pinned with a skipped, an overtaken and an installed
  version: `skipped_externally`, `supersede`, `resolved_externally`) — [`history.md`](history.md) §8 items 21, 22.
