# WF2 "HASS Updates 2 · AI verdict" — Evaluator

**Status:** September 2026 · **active** since 17.09, trigger 21:30.
The deployed version is the `versionId` in `workflows/hass-updates-2.json`; what changed when is in
[`history.md`](history.md).
**Built:** the evaluation branch from the schedule to Telegram, the verdict log `HassVerdicts` (§9), the verdict
write-back (§10). **Buttons:** handled by HASS Updates 3 · Verdict buttons (§11).

Related: [`architecture.md`](architecture.md) · [`wf1-poller.md`](wf1-poller.md) · [`history.md`](history.md)

---

## 1. Shape of the workflow

One trigger, `Trigger: daily evaluate`. The buttons under its messages are handled by HASS Updates 3 · Verdict buttons (§11); the
earlier target of a second trigger inside WF2 was dropped on 17.09, so saving WF2 never restarts the button intake.

---

## 2. Evaluation branch

**Liveness and the token check** (26.09; [`history.md`](history.md) §8 items 46–47). The trigger, through
`Code: pick locale` (the language of the texts, [`locales/README.md`](../../locales/README.md)), has two branches;
execution order v1 runs them top to bottom by canvas position, so the liveness branch stays above
`HTTP GET: GitHub rate limit` (two sticky notes say so).

- `HTTP POST: HA evaluator timestamp` writes the run time into `input_datetime.hass_updates_last_evaluate`; an HA
  automation alerts after 26 hours of silence ([`architecture.md`](architecture.md) §10).
- `HTTP GET: Telegram webhook info` asks Telegram for the updates bot's webhook (`getWebhookInfo`, token from
  `$env.TELEGRAM_UPDATES_BOT_TOKEN`). `Code: check webhook` judges the answer by `HASS_UPDATES_BUTTONS`, the way the
  presses reach HASS Updates 3 · Verdict buttons ([`wf3-buttons.md`](wf3-buttons.md) §2.1), and returns an alert item:
  - in both modes when the call failed, or when `HASS_UPDATES_BUTTONS` is neither `poll` nor `webhook` (HASS Updates 3
    then handles no press);
  - **`poll`** (the default): when the bot has a webhook — Telegram holds the presses back while it has one, and HASS
    Updates 3 removes it when it runs, so it does not run yet or another installation uses the bot — or when presses
    wait at Telegram (HASS Updates 3 does not fetch them; a press made within the last interval waits too, so a rare
    alert can be a false one);
  - **`webhook`**: when no webhook is registered (HASS Updates 3 not active); when the webhook is another address of
    this n8n than `<WEBHOOK_URL>webhook/hass-update-agent/buttons` (HASS Updates 3 sets its own within 10 minutes
    when it runs); when it points at another host (another installation uses the bot); when a delivery failed within
    24 hours and presses are still waiting; with nothing waiting that press may still be lost, since Telegram gives up
    after some attempts, so the alert says to check that its message changed. Without `WEBHOOK_URL` the address is
    not compared.

  The undelivered press count is added; the text is `alert.webhook.*`, the problems stay in English. `Telegram: webhook
  alert` sends it to the alert chat (`HASS_UPDATES_ALERT_CHAT_ID`, the error group).
- Every node of the branch continues on error: it never blocks the verdicts.
- `HTTP GET: GitHub rate limit` (`/rate_limit`, GitHub PAT, 3 tries) comes before `HTTP GET: HA config`: a rejected
  token or GitHub being down stops the run before any model call and the Global Error Handler alerts.
- Mock runs: 3890 (real `/rate_limit` 200 and real `getWebhookInfo`: webhook registered, no errors, no alert; the
  liveness branch ran first), 3892 (a broken webhook pinned: alert text built, the main chain continued).

**Security alerts** ([`history.md`](history.md) §7 item 100). `HTTP GET: HA config` has two branches: the alert check
first (two sticky notes keep `HTTP GET: HA alerts` above `HTTP GET: Supervisor os info`), then the evaluation. It looks
at the installed Home Assistant Core, not at an update, so it depends on no row, aging period or verdict.

- `HTTP GET: HA alerts` reads `https://alerts.home-assistant.io/alerts.json`, the feed behind the alerts of Home
  Assistant itself, as text (n8n would turn the array into one item per alert); 15 s, 3 tries, continues on error.
- `Code: check alerts` keeps an alert that names Core (`homeassistant`), and one whose title speaks of security and whose
  integration is loaded here, when the installed version is in its range: from `affected_from_version`, below
  `resolved_in_version`. Other integration alerts (a cloud service that shut down) and Supervisor alerts (it updates
  itself) stay out. It returns one item, or none when no alert applies:
  - `state: active` with the alerts and the message: title, fixed version, link;
  - `state: unknown` when the check did not happen; the message names the reason and what to do:
    - `cause: no_answer`: the feed or Home Assistant did not answer. This can be temporary; when it comes again the
      next day, the message names the node to check;
    - `cause: format`: the feed is no longer a JSON list, is empty, or no entry names an integration. The message says
      that `Code: check alerts` needs a fix and links the alerts to read until then.
- `Telegram: security alert` sends the text as HTML to the owner chat (`HASS_UPDATES_CHAT_ID`) through Updates Bot, 3
  tries, and continues on error.
- Nothing is stored: the message repeats every evening until the installed version carries the fix. An alert without a
  fixed version has no such end: it goes out on the first two evenings, then once a week from its publication.
- `Code: format telegram` reads the same item for a core card (§8).
- Not covered: Home Assistant OS, add-ons and HACS have no feed with affected versions; their cards rely on the release
  notes (§8). When GitHub is down the run stops before this branch, and the Global Error Handler alerts.
- The texts are English, in the code, not in `Code: pick locale`.

**Hardware reminder** ([`history.md`](history.md) §8 item 78). `HTTP GET: Supervisor network info` has two branches
as well: `Code: check hardware` first (two sticky notes keep it above `Table: get all`), then the evaluation.

- `Code: check hardware` lists what the four Supervisor calls report — board, chassis and virtualization, drives
  (model and size), USB devices by `vendor:product` (root hubs left out), network interfaces with their type — and
  compares the list with the last production run (static data `hardware`). Versions, states and udev names are not
  compared; two identical devices are two parts. A failed call keeps its stored part; the first run only records.
- On a change it returns one item: the added parts with `+`, the removed ones with `−`, the current note
  (`alert.hardware.note`, or `alert.hardware.no_note` when unset) and what to do (`alert.hardware.check`); the parts
  stay in English. `Telegram: hardware alert` sends it as HTML, the text escaped, to the owner chat
  (`HASS_UPDATES_CHAT_ID`) through Updates Bot, 3 tries, and continues on error. `Telegram: webhook alert`, the alert of
  `Code: check webhook`, is HTML and escaped too.
- n8n keeps static data between production runs only: a manual run records nothing.
- Mock run 7408: the branch ran before `Table: get all`, recorded the machine, sent nothing.

```text
Trigger: daily evaluate (21:30; 08:30 until 22.09)
 → Code: pick locale (texts of the card and the alert, locales/README.md)
 ├─ first (liveness): HTTP POST: HA evaluator timestamp → HTTP GET: Telegram webhook info
 │        → Code: check webhook → Telegram: webhook alert → Skip: webhook alert sent
 └─ then: HTTP GET: GitHub rate limit
 → HTTP GET: HA config
 ├─ first (security alerts): HTTP GET: HA alerts → Code: check alerts → Telegram: security alert
 └─ then: HTTP GET: Supervisor os info → HTTP GET: Supervisor host info
 → HTTP GET: Supervisor hardware info → HTTP GET: Supervisor network info
 ├─ first (hardware): Code: check hardware → Telegram: hardware alert → Skip: hardware alert sent
 └─ then: Table: get all → Code: aging gate
 → HTTP GET: HA read entity ─┬─ Success → Code: check entity → IF: row is fresh ─┬─ true  → (next line)
                             └─ Error   → Skip: HA error                        └─ false → Skip: stale row
 → Code: read addon info → Code: resolve repo → IF: repo known
     ├─ true  → HTTP GET: GitHub release → HTTP GET: GitHub release v-tag → HTTP GET: GitHub addon changelog
     │           → HTTP GET: GitHub releases → Code: find blog post → HTTP GET: HA blog post
     │           → HTTP GET: GitHub repo meta → HTTP GET: GitHub search issues ─→ input 0 ┐
     └─ false ─────────────────────────────────────────────────────────────────→ input 1 ┤
                                                                                          ▼
 → Merge: repo branches → Code: build signals → Loop: per row ─loop→ AI: verdict agent ─(Success+Error)→
                                                    ▲             Code: validate verdict
                                                    │               ├─ 1st: Code: build verdict log → Table: log verdict
                                                    │               │        ├─ Success → Skip: verdict logged
                                                    │               │        └─ Error   → Code: note log failure
                                                    │               └─ 2nd: Code: format telegram → IF: verdict valid
                                                    │                  ├─ true  → Telegram: send verdict (with buttons)
                                                    │                  └─ false → Telegram: send no verdict (without buttons)
                                                    │                  each: ├─ Success → Code: build verdict write → IF: verdict obtained
                                                    │                        │              ├─ true  → Table: write verdict ─┐
                                                    │                        │              └─ false ────────────────────────┤
                                                    │                        └─ Error ───────────────────────────────────────┤
                                                    └──────────────────────────────────────────────────────────────────┘
                                                  done → IF: send failed ─┬─ true  → Fail: telegram send failed
                                                                          └─ false → Code: check verdict log → Skip: all sent
```

`AI: verdict agent` has `Model: claude sonnet`, `Parser: verdict schema` and the tools `github_search_issues`,
`github_search_upstream` attached.

- **One pass.** `Merge: repo branches` (append) joins both branches of `IF: repo known`; it runs even when one input
  is empty, so `Code: build signals` and everything below run once per execution.
- **`HTTP GET: HA config` runs first**, once per execution, before the table is read. Its single item serves every
  row (`$('HTTP GET: HA config').first()`). It must not sit in the row stream with *Execute Once*: that passes one
  item on and silently drops the other rows (found in a mock run, §7). The four Supervisor info calls behind it
  (`os`, `host`, `hardware`, `network`) are built the same way: one item each, read with `first()`.
- **The log goes before Telegram.** `Code: validate verdict` has two connections on one output; with execution order
  v1 n8n runs such branches top to bottom by canvas position, so `Code: build verdict log` must stay **higher** than
  `Code: format telegram` (two sticky notes on the canvas say so). Then the verdict is in `HassVerdicts` even when the
  send fails. With the log below, both logs ran only after the whole loop and after `IF: send failed` (mock run 3034),
  so `Fail: telegram send failed` would have stopped the run before any log was written; restored in mock run 3036.
- **A failed send does not stop the run.** `Telegram: send verdict` and `Telegram: send no verdict` retry (3 tries,
  3 s apart), then leave through their error output, which also returns into the loop. After the last row `IF: send failed` looks for an `error` item and
  fails the run with the execution id; the other rows have been analysed, logged and sent by then.
- **A failed log write does not stop the run either** (owner decision 25.09). `Table: log verdict`
  continues on its error output into `Code: note log failure`, which counts the failure in the execution's custom data
  (`verdictLogFailed`, `verdictLogError`) and ends the branch; Telegram and the write-back go on. After the loop, on the
  false branch of `IF: send failed`, `Code: check verdict log` fails the run when a failure was noted, so the Global
  Error Handler reports it. When Telegram failed too, only the Telegram failure is reported.

---

## 3. Selection and re-read

**`Code: aging gate`** passes a row when all of these hold:

- status `discovered`, `waiting` with `AnalyzedAt` at least 7 days ago (`REANALYZE_AFTER_DAYS`), or
  `awaiting_approval` with `AnalyzedAt` at least 14 days ago (`REANALYZE_APPROVAL_AFTER_DAYS`): an install verdict
  nobody pressed is analysed again, and its new card replaces the old one; the buttons of the old card act on the row
  with its new verdict, as under a `waiting` card ([`history.md`](history.md) §8 item 60);
- `SnoozeUntil` empty or not after today: a snoozed row comes back on the date of `SnoozeUntil`;
- **line age** ≥ threshold: per-entity override, else class threshold, else 7. The line age counts from `AgingFrom`
  (start of the release line, written by WF1), from `FirstSeen` on rows inserted before 16.09, and is never smaller
  than the version age ([`architecture.md`](architecture.md) §6);
- **version age** from `FirstSeen` ≥ 2 days (`MIN_VERSION_AGE_DAYS`): a hotfix continues its line's window but does not
  go out the day it appears;
- for `core` / `os` the last numeric component of `TargetVersion` ≥ 1.

Every age and wait is counted in calendar days in the time zone of n8n (`$now`), not in periods of 24 hours: the gate
runs once a day, and a stamp written half a minute after the gate (`AnalyzedAt` is set after the model answered), or a
snooze pressed after it, counts from its date. A week is seven runs of the gate, not eight ([`history.md`](history.md)
§8 item 57).

Of the rows that pass, at most 5 go on (`MAX_ROWS_PER_RUN`), the oldest line first. Each row costs a paid model
call and up to five GitHub searches (limit 30 per minute); the rest stay untouched and pass again the next day. The log
line reports passed, deferred and rejected counts (line too young and version too young separately). Rows get
`_ageDays` (line) and `_versionAgeDays`, in whole days.

Statuses WF1 writes since 16.09 need nothing from the gate: `gone` does not pass it, and `approved` (now closed by
WF1 when HA moves on) never did.

**`HTTP GET: HA read entity`** (`GET /api/states/<EntityId>`, *On Error → error output* → `Skip: HA error`).
**`Code: check entity`** compares the answer with the row:

| `_flow` | Condition | Next |
| --- | --- | --- |
| `error` | no usable answer: no state, or an `error` field | `Skip: stale row` |
| `resolved` | the entity is not `on` — any other state, `unavailable` / `unknown` included | `Skip: stale row` |
| `superseded` | HA reports a different `latest_version` | `Skip: stale row` |
| `ok` | otherwise (also when `latest_version` is missing) | analysis |

WF2 **does not write** `superseded` / `resolved_externally`: it skips a row that diverged from HA, and WF1 closes it
on its next run (21:00). Otherwise one rule would live in two workflows.

---

## 4. Data sources

| Node | Call | Why |
| --- | --- | --- |
| `Code: read addon info` | Supervisor `/addons/{Slug}/info` through `helpers.httpRequest`; passes on only `url`, `changelog`, `state`, `stage`, `detached`, `auto_update`, `version_latest` — before Supervisor 2026.07.0, and still for n8n itself, the answer also holds the add-on's options (passwords, tokens), which an HTTP Request node would keep in the execution | add-on repository (`url`), `state`, `stage`, `detached`, `auto_update` |
| `Code: resolve repo` | — | repository: system classes are constants (`home-assistant/core`, `/operating-system`, `/supervisor`); a `Slug` of the form `owner/repo`; `url` from Supervisor; `release_url` from HA |
| `IF: repo known` | — | no GitHub call without a repository |
| `HTTP GET: GitHub release`, `HTTP GET: GitHub release v-tag` | `/repos/{repo}/releases/tags/{v}` and `/tags/v{v}` | `published_at`, notes. Core tags without a prefix (`2026.9.1`), `hassio-addons` and Zigbee2MQTT with `v`. Both are called, the one with `tag_name` wins |
| `HTTP GET: GitHub addon changelog` | `/repos/{repo}/contents/{folder}/CHANGELOG.md?ref={branch}`, raw text | notes of add-ons that live in a folder of a larger repository (`home-assistant/addons`), which publish no release; folder and branch come from Supervisor's `url` (`…/tree/master/mosquitto`) via `Code: resolve repo`; without a folder the repository root. Used only when there is no release (§5) |
| `HTTP GET: GitHub releases` | `/repos/{repo}/releases?per_page=100`, response as text | the releases between the installed and the target version (§5); for core also the x.y.0 release that links the blog post. Text, not JSON: the array would split the row into one item per release (§7) |
| `Code: find blog post` | — | core only, when the update crosses into a new minor: the source path of that minor's release blog post, from the link in its x.y.0 release; nulls otherwise |
| `HTTP GET: HA blog post` | `home-assistant/home-assistant.io` `/contents/source/_posts/<post>.markdown?ref=current`, raw text | the "Backward-incompatible changes" of the target's minor, which exist only in the blog post; rows without a post get an empty URL, the call fails and is ignored |
| `HTTP GET: GitHub repo meta` | `/repos/{repo}` | canonical name, `archived`, `pushed_at`, `has_issues` |
| `HTTP GET: GitHub search issues` | `/search/issues` | issues created since the release date that mention the version; the date falls back from `HTTP GET: GitHub release` to `HTTP GET: GitHub release v-tag` to `FirstSeen`; the query uses the canonical name |
| `HTTP GET: HA config` | `/api/config`, once at the start of the run | `components` and `version` |
| `HTTP GET: Supervisor os info` | Supervisor `/os/info`, once at the start of the run | `board`, OS `version` |
| `HTTP GET: Supervisor host info` | Supervisor `/host/info`, once | `kernel`, `chassis`, `virtualization` |
| `HTTP GET: Supervisor hardware info` | Supervisor `/hardware/info`, once (~74 KB) | `drives` (model, size, the device of a partition gives the bus), `devices` (USB devices, the `tty` or `bluetooth/hci` below them) |
| `HTTP GET: Supervisor network info` | Supervisor `/network/info`, once | per interface: `interface`, `type`, `enabled`, `connected`, `primary` |

The GitHub nodes, `HTTP GET: HA config` and the four Supervisor info nodes run with *On Error → Continue*, and
`Code: read addon info` turns a failed call into `{ error }` itself: a failed call becomes `null` in the signals (for
`HTTP GET: HA config`: `ha_core_version` and `loaded_components` of every row; for a Supervisor info node: its fields
of `system_hardware`). `Code: read addon info` runs for every fresh row; a row whose `Slug` is empty (`core` / `os` /
HACS) gets `{ error }` without a call. An add-on row has a `Slug` from the device registry even
without an icon (HASS Updates 1 · Poll HA `cd0bd2c1`, published 26.09, [`history.md`](history.md) §8 item 22).

Why it is built like this:

- **The add-on changelog is not available** through Supervisor (role `default`, 403) — GitHub is left. Official
  add-ons (`core_*`) have no GitHub release at all; until 25.09 they always had `release_found = false`
  ([`history.md`](history.md) §8 item 34).
- **Search does not follow repository renames** (422 "repositories cannot be searched"), so the query is built from
  `full_name` of `HTTP GET: GitHub repo meta`.
- **Without `IF: repo known`** the query went out with `repo:null`, GitHub ignored the broken qualifier and searched
  all of GitHub. Missing data must look like missing data, not like plausible garbage.
- **`/api/config` is never passed to the model whole**: it carries coordinates, `external_url`, `location_name`.
  Neither are the Supervisor info answers: serial numbers sit in the drive ids, in `os/info` `data_disk` and in every
  `by_id`, and the answers carry the host name, addresses, MACs and SSIDs. `system_hardware` is a whitelist (§5).
- **The hardware comes from the Supervisor**, not from integration names: on 20.10 the model inferred "a Raspberry Pi"
  from integration names in `loaded_components` ([`history.md`](history.md) §7 item 81). The add-on
  role `default` opens every `/<something>/info`; `/mounts` answers 403, so network shares are not known.

Split rule: a result read by **code** is fetched by a node; a result read only by **the model** is fetched by an agent
tool.

---

## 5. `Code: build signals`

Collects every deterministic fact into `_signals`. A failed call yields `null`, never `0`; exceptions: `issue_titles`
is `[]` when the search failed, `repo_renamed` is `false` when unknown, `addon_info_ok` is `false` for non-add-ons.

| Group | Fields |
| --- | --- |
| row | `entity_id`, `friendly_name`, `update_class`, `slug`, `installed_version`, `target_version`, `semver_delta`, `semver_delta_note` (for `revision`), `supports_backup`, `age_days` (line), `version_age_days`, `ha_core_version` |
| earlier installs | `previous_outcomes` (`[{status, verify_result, installed_at, error}]`), `previous_outcomes_note` |
| add-on (Supervisor) | `addon_info_ok`, `addon_url`, `addon_stage`, `addon_state`, `addon_detached`, `addon_auto_update` |
| repository | `repo` (canonical), `repo_requested`, `repo_renamed`, `repo_source`, `repo_found`, `repo_archived`, `repo_pushed_days_ago`, `repo_active` (not archived and pushed within 90 days), `repo_has_issues` |
| upstream | `upstream_repos`, `upstream_note` |
| release | `release_found`, `release_source`, `release_source_note`, `release_tag`, `release_published_at`, `release_age_days`, `release_prerelease`, `release_notes_url`, `release_notes_text` (up to 12 000 characters), `release_notes_truncated` (cut, or a crossed version not read), `release_notes_versions` (`[{version, url, part}]`), `release_notes_missing`, `release_notes_note` |
| issues | `issue_search_ok`, `post_release_issues`, `issue_search_note`, `issue_titles` (up to 20) |
| system | `loaded_components`, `loaded_components_count`, `loaded_components_note`, `system_hardware`, `system_hardware_note` |

- **`previous_outcomes`** ([`history.md`](history.md) §8 item 52) — the earlier rows of the same pair (entity and
  target version) in `done` or `failed`, oldest first, from `Table: get all`, which every run reads whole. After a
  rollback HA offers a version again that was installed before, and WF1 inserts a new row for it; the old rows stay.
  Empty when the version was never installed here, `null` when the table could not be read. A failed install or a
  reported problem (`verify_result` `problem`) makes `Code: validate verdict` answer `wait` (§6);
  `previous_outcomes_note` tells the model so, and says whether the version was installed and rolled back (`done`) or
  the attempt failed. `error` stops at ` | `: the lines of the add-on log behind it can hold addresses.
- **Notes from `CHANGELOG.md`** (since 25.09, [`history.md`](history.md) §8 item 34): without a GitHub release
  the notes are the sections of the add-on's `CHANGELOG.md` from the target version down to the installed one, skipped
  versions included; headings `## 7.1.1`, `## [7.1.1] - date`, `## v7.1.1 (…)`. The installed version not listed —
  everything below the target, cut to the notes limit. Then `release_found = true`, `release_source = changelog`, a
  `release_source_note` for the model (no date: the version age is `version_age_days`), `release_tag` = target,
  `release_notes_url` = the file on GitHub (`…/blob/master/mosquitto/CHANGELOG.md`, a verified source for the
  validator), release date and age empty. A GitHub release always wins (`release_source = release`). Mock run 3758
  (Mosquitto 7.1.0 → 7.1.1): notes = the 7.1.1 section, `_dataComplete` and `_shortcut` true, no rule violation.
- **Notes of every version the update crosses** ([`history.md`](history.md) §8 items 62, 63, §6.13):
  - link-reference lines (`[#123]: https://…`, ~60% of a core patch body) are dropped;
  - **core:** the "Backward-incompatible changes" of the target's minor from the release blog post, then the patch
    notes of the target's minor, newest first. Both are filtered to `loaded_components`: a blog block is left out only
    when it links integrations and none is loaded (its title is still named), a patch line stays when one of its
    `([domain docs])` tags is loaded or it has none; the post's "Farewell" (removed integrations) is kept whole. The
    later patch releases of the installed minor and the patch releases of a skipped minor are bug fixes and are left
    out, listed in `release_notes_versions` as `left out: bug fixes of the installed minor` or `… of a skipped
    minor`. One minor per
    verdict: a jump across more than one minor lists the others in `release_notes_missing` ("install the minors in
    between by hand");
  - **other classes:** every stable release after the installed version from `HTTP GET: GitHub releases`, newest
    first; the target whole (up to the limit), a skipped release from its beginning up to 4000 characters, where its
    breaking changes are. A single release keeps today's shape (no header);
  - versions: a leading `v` is dropped, numeric groups compared left to right; a prerelease is GitHub's flag or a
    trailing `a`/`b`/`rc`/`alpha`/`beta`/`dev` (`2.14.1-1` is a packaging revision, not a prerelease). A full list
    (100) that no longer reaches the installed version is a missing part;
  - whatever the range needs but could not be read — the list, the blog post, a crossed minor — goes into
    `release_notes_missing` and sets `release_notes_truncated`, so the hard rule `notes_truncated` (core / os) and prompt
    rule 7 act as for cut notes; `_dataComplete` requires `release_notes_missing` to be empty. The limit is 12 000
    characters, cut at a line end; a release cut ends with `… (cut here; full notes: <url>)`, which counts against
    its limit, so a target cut alone keeps it ([`history.md`](history.md) §8 item 12). `release_notes_versions` carries the URL of every part (blog post, release pages),
    so the validator can verify what the model cites.
- **`upstream_repos`** — links to other GitHub projects found in the release notes, extracted by code (pages of
  GitHub itself — owners `apps`, `sponsors`, `orgs`, `users`, `marketplace`, `advisories` — and the own repository
  are dropped; a full stop after a link at the end of a sentence is not part of the name). Most add-ons are wrappers;
  the real complaints live upstream.
- **`post_release_issues` is inflated:** the issue form of `home-assistant/core` puts the HA version into the body,
  so every issue from someone on that version matches. Safe for the shortcut (it needs zero), harmful for the model —
  hence `issue_search_note`.
- **`loaded_components`** — only for `core` / `os`: base domains of `components` (platform entries such as
  `sonoff.sensor` collapse, ~144 domains). For add-ons and HACS it is `null`, explained in `loaded_components_note`
  so the model does not read it as missing evidence.
- **`system_hardware`** — the machine, for every class (a Zigbee coordinator matters to Zigbee2MQTT as much as a
  board to an OS update): `board`, `os_version`, `kernel`, `chassis`, `virtualization`; `storage` — per drive `model`,
  `bus` (`nvme`, `sd card`, `usb or sata` from the device of its partitions), `size_gb`, `system_disk`; `network` — per
  interface `interface`, `type`, `enabled`, `connected`, `primary`; `usb_devices` — `id` (`vendor:product`), `vendor`,
  `product`, `role` (`bluetooth adapter` when an `hci` hangs below it, `serial port` when a `tty` does) and
  `serial_driver`, root hubs (`1d6b`) left out; `not_visible_to_api` — what the Supervisor cannot see (a UPS HAT, an NVMe
  adapter), from `HASS_UPDATES_HARDWARE_NOTE` in the n8n environment, kept by hand ("The hardware note" below),
  at most 500 characters; `null` when unset. A failed call leaves its fields `null`; all four failed →
  `system_hardware` is `null` and `system_hardware_note` tells the model not to infer
  the hardware from integration or add-on names.
- **`age_days`** is the age of the release line, **`version_age_days`** the age of this exact version (both from the
  gate). **`release_age_days`** differs from `version_age_days` by the time between release and discovery.
- Also on the row: `_dataComplete` (release, repository and search all obtained) and `_shortcut`
  ([`architecture.md`](architecture.md) §7).

### The hardware note

`HASS_UPDATES_HARDWARE_NOTE` fills `not_visible_to_api`, the one part of `system_hardware` written by hand. It
matters because of prompt rule 12: a hardware issue applies only to hardware that is present, and absent hardware is
grounds for dismissal. A part missing from the note reads as absent, so an issue about it can be dismissed; a part that
is gone keeps issues that no longer apply and costs needless waits. Unset is a valid state: the model then judges by
what the Supervisor reports.

**What goes in** — the parts without a USB id or a block device of their own, and what the whitelist above leaves out
of the visible ones:

- boards on the GPIO header — UPS, PoE, fan or RTC HATs, a radio HAT on the UART (seen only as `ttyAMA0` or `ttyS0`,
  without a model) — with the bus they use (I2C, UART, SPI);
- PCIe adapters: the M.2 HAT or base of a Pi 5 (the drive is visible, the adapter is not), a PCIe generation forced in
  `config.txt`;
- cases with electronics (a fan controller, a power button) and the cooling;
- power: the supply, a UPS without a data cable, PoE;
- radios on the network instead of USB, such as an Ethernet Zigbee coordinator, with their chip and firmware;
- the chip and firmware of a USB radio whose id belongs to its USB-serial bridge (`10c4:ea60` CP210x, `1a86:55d4`
  CH9102): the id does not tell an EFR32 from a CC2652;
- what changes how a radio behaves: a USB extension cable, a powered hub;
- on x86, where `board` is only `generic-x86-64`: the machine, its CPU, RAM and network chip; in a VM: the
  hypervisor, the machine type and how USB is passed through;
- for each part, the integration or add-on that uses it: issues are filed against those, and the match needs the name.

**What stays out**

- what `system_hardware` already carries (board, OS, kernel, drive model and size, network interfaces, USB devices):
  it only spends the 500 characters;
- serial numbers, addresses, MACs, host names, places, credentials: the note goes to the model provider with every
  update it analyses and is stored in every `HassVerdicts` row (`Signals`);
- instructions to the model ("ignore Bluetooth issues"): the note lists facts, the rules are in the prompt.

**Format**

- One item of the add-on option `env_vars_list`: `HASS_UPDATES_HARDWARE_NOTE: <text>` — one line, a space after the
  colon (the option's pattern is `^[A-Z_0-9]+: .*$`); the key ends at the first colon, so colons in the text are fine.
- English, plain sentences, like the rest of the signals. At most 500 characters: the rest is cut without a warning.
- No `'`, `"` or `\`. The add-on passes every value through `xargs` (its `n8n-exports.sh`): an apostrophe cuts the
  text before the word it stands in (`fan of the case's board` arrives as `fan of the`), quotes and backslashes
  are dropped, runs of spaces become one (GNU xargs, tried 23.10; the add-on image may carry another `xargs` — avoid
  them either way).
- A change takes a restart of the add-on. At start the add-on logs every variable it exports
  (`exported HASS_UPDATES_HARDWARE_NOTE=…`), so its log shows what arrived — and the bot token too: do not paste that
  log anywhere.

**When to update** — then restart the add-on:

- before the first run of a new instance, or leave it unset;
- after adding, removing or replacing a part of the list above;
- after flashing a radio whose firmware the note names;
- after moving HA to another machine or restoring a backup onto other hardware: the add-on options are in the backup,
  and the note of the old machine comes back with them;
- after copying the add-on configuration to another instance;
- after a hypervisor upgrade or a change of USB passthrough.

When what the Supervisor reports changes — a new board, drive, USB device or network interface — WF2 sends one
message to the owner chat to read the note again (§2, "Hardware reminder"). A part it cannot see, added while
nothing visible changes, leaves no trace there: that one stays yours to remember.

**After a change** the next run uses the new note; verdicts already given are not redone. The `SignalsHash` of every
update changes once, so WF5 does not count a different verdict across the change as a flip
([`wf5-audit.md`](wf5-audit.md)). `ConfigHash` stays: it hashes the code, not the environment.

**Examples** — invented machines, each within 500 characters and free of quotes.

Raspberry Pi 4 (`board` `rpi4-64`), booting from a SATA SSD:

```
HASS_UPDATES_HARDWARE_NOTE: Argon ONE M.2 case: its fan is driven over I2C by the Argon One Active Cooling add-on; the M.2 SATA SSD sits behind the USB bridge of the case. Z-Wave: RaZberry 7 HAT on the GPIO UART (ttyAMA0), onboard Bluetooth disabled in config.txt to free the UART. Official 15 W power supply. Zigbee: SONOFF ZBDongle-P (CC2652P, Z-Stack 20230507) on a 1 m USB extension cable.
```

Raspberry Pi 5 (`rpi5-64`) with an NVMe drive:

```
HASS_UPDATES_HARDWARE_NOTE: Raspberry Pi M.2 HAT+ carries the NVMe drive, PCIe Gen 3 forced in config.txt (dtparam=pciex1_gen=3). Official Active Cooler on the fan header, official 27 W USB-C supply, RTC battery on the J5 connector. Zigbee: SMLIGHT SLZB-06 on Ethernet with PoE (CC2652P, Z-Stack 20240710), used by Zigbee2MQTT over TCP, not over USB.
```

Mini PC (`generic-x86-64`):

```
HASS_UPDATES_HARDWARE_NOTE: Mini PC on bare metal: Intel N100, 16 GB RAM, one 2.5 GbE port (Intel I226-V). BIOS: power on after power loss, Secure Boot off. Zigbee: SONOFF ZBDongle-E (EFR32MG21, EmberZNet 7.4.4) on a 1.5 m USB extension cable, used by Zigbee2MQTT with the ember adapter. Z-Wave: Aeotec Z-Stick 7 (800 series). Mains through a UPS without a data cable.
```

Virtual machine (`chassis` `vm`, `virtualization` `kvm`):

```
HASS_UPDATES_HARDWARE_NOTE: HAOS VM on Proxmox VE 9, the host an Intel i5-1235U mini PC; machine type q35, UEFI, CPU type host, 4 cores, 8 GB. USB: the Zigbee dongle (SONOFF ZBDongle-P, CC2652P) is passed through by vendor and product id, so a port change does not lose it; the Bluetooth adapter of the host is not passed through. Disk: a virtio-scsi image on the NVMe of the host.
```

Not like this — an address and a place, facts the Supervisor already reports, an instruction to the model, and an
apostrophe: everything from `Don't` on is lost on the way.

```
HASS_UPDATES_HARDWARE_NOTE: Raspberry Pi 5 at 192.168.1.20 in the boiler room, 2 TB NVMe drive, SONOFF dongle on USB. Don't trust Bluetooth issues.
```

---

## 6. Agent

- **`Loop: per row`** (Loop Over Items, one row per batch) around the agent. With several items per execution, tool
  results leaked between rows. Every iteration returns into the loop — through `Table: write verdict`, the false branch
  of `IF: verdict obtained` or the error output of `Telegram: send verdict`; the `done` output goes into
  `IF: send failed` (§2).
- **`AI: verdict agent`**: *On Error → error output*, both outputs into `Code: validate verdict`;
  `Max Iterations` = 10; the prompt allows at most 4 tool calls; *Return Intermediate Steps* on — the tool calls
  (`[{action: {tool, toolInput: {query}}, observation}]`) feed the detectors and the log.
- **`Model: claude sonnet`**: `claude-sonnet-5`, `Maximum Number of Tokens` = 8192, `Prompt Caching` = 5m.
  No temperature (deprecated for the model). Thinking Mode is not set, so n8n sends no `thinking` and the model thinks
  by default; the thinking counts against the same limit ([`history.md`](history.md) §8 item 99).
- **Tools** (HTTP Request Tool, `/search/issues`, return `title`, `html_url`, `state`, `created_at`, `number`; names
  stay snake_case because the model sees them):
  - `github_search_issues` — only the repository from the `repo` field;
  - `github_search_upstream` — only a repository from `upstream_repos`.

  **Search guard.** The query `q` comes from `$fromAI`. The node expression first turns every parenthesis of it into a
  space, then takes the first `repo:owner/name` qualifier out and sends `is:issue repo:<owner/name> (<the rest>)`: the
  rest is one group with no parenthesis of its own, so neither a plain `OR` nor a parenthesis can leave the repository
  ([`history.md`](history.md) §8 items 36, 95). Without the group, `repo:X "v3.0.0" OR "3.0.0" release` searched all
  of GitHub — run 3143 got 2 × 20 issues of unrelated projects; the same query against the GitHub API finds 25 057
  issues in the old form and 8, all in the add-on repository, in the new one. With the model's parentheses kept,
  `repo:X a) OR (b` went out as `is:issue repo:X (a) OR (b)` and searched all of GitHub, and `repo:X a) OR (repo:Y b`
  searched Y too. Further `repo:` qualifiers are dropped. Inside the group GitHub joins everything to `repo:X` with
  AND, so a `repo:`, `org:` or `user:` left there narrows the search and never widens it; an unpaired `"` makes GitHub
  answer 422. A query without the qualifier is pinned to `repo:hass-updates-agent/repo-qualifier-missing`, a
  repository that does not exist (the organization is held so that nobody else can create it): GitHub answers 422 and
  the tool returns `[{"error": "…"}]` — an error, not an empty list, which the model would read as "searched, nothing
  found". Both tool descriptions say that a call without a query or without the qualifier is rejected, that
  parentheses are dropped, and that AND binds tighter than OR: `a OR b c` is `a OR (b c)` (in `home-assistant/core`,
  `mqtt OR zha "2026.7"` finds 5 315 issues, `(mqtt OR zha) "2026.7"` 112), so each alternative is a search of its own.
  Which repository the model names is still up to the prompt. The detectors ([`architecture.md`](architecture.md) §7)
  read the first `repo:` of each query, the repository the node searches, and the repository of every result: they
  catch a search in a wrong repository, and a search that left its repository in any other way, by the issues it
  returned. A second `repo:` or a `-repo:` only narrows the search and is no finding; a link to a page of GitHub
  itself (`github.com/apps/…`, `/orgs/…`, `/advisories/…`) belongs to no repository.

**Why AI Agent, not "Message a Model".** The Chat Model sub-node has no Web Search. The Anthropic node
"Message a Model" with Web Search returns only `encrypted_content` and has no structured output.

### Prompt rules

1. Never invent facts; missing input is grounds for `wait`.
2. `sources` — only URLs from the input or from tool results.
3. No sources — the verdict must not be `install`.
4. `affected_components` — only from `loaded_components`, each one argued in `reasons`.
5. The verdict answers only "apply now?"; who presses the button is the pipeline's business.
6. `post_release_issues` is inflated — judge by titles.
7. `release_notes_truncated` — say so, do not claim to have assessed invisible breaking changes.
8. Skipped intermediate releases — account for the breaking changes of all of them.
9. For `core` / `os` an issue about an integration is relevant only if the integration is in `loaded_components`;
   board, driver and device issues of `os` updates are judged by `system_hardware` (rule 12); for add-ons and HACS an
   issue is relevant if it concerns the add-on itself, its configuration or its devices.
10. `addon_stage` not `stable`, `addon_detached`, `addon_state` not `started`, `repo_active: false` — negative
    signals by themselves.
11. An issue that already applies to the installed version — it names that version, an earlier one or its release
    line, or was created before the first newer release — is no reason for `wait`; a fix for it in the notes is a
    reason for `install`. Such issues go to `Dismissed:`. Problems introduced inside the range still count (rule 8).
    The model judges by titles and dates: the tools return no issue bodies ([`history.md`](history.md) §8 item 65).
12. A hardware issue applies only if that hardware is in `system_hardware`: the same board, the same storage bus, an
    enabled link of that kind, a USB device with the same `vendor:product` id or chipset. The model names the match;
    absent or disabled hardware goes to `Dismissed:`; with `system_hardware: null` it says the hardware is unknown and
    does not guess ([`history.md`](history.md) §7 item 81).

Plus: `reasons` at most 6, dismissed issues in one final `Dismissed:` item; every tool result accounted for; with
`repo: null` do not call the first tool and return `wait` / `low`; for wrappers check the upstream first; if the notes
describe bumping a bundled product but `upstream_repos` is empty, keep `confidence` at `medium` or below; `blocker`,
`reasons` and `manual_steps` in the output language the last line names (`Output language:` with the
`language_name` and the quotation marks of `Code: pick locale`; the prompt is an expression for that), quoted titles,
names, ids, versions, keys and paths verbatim, enum values and the `Dismissed:` marker in English; do not wrap the
schema in an extra object.

Contract and validation: [`architecture.md`](architecture.md) §7.

---

## 7. n8n lessons

- **A tool sub-node does not see workflow data.** In an HTTP Request Tool `$('Node').item`, `.first()` and `$json`
  silently evaluate to `undefined` and the parameter vanishes from the request. The only source is `$fromAI`; the
  guard is the prompt context.
- **The agent needs exactly one item per execution** (§6).
- **`.item` does not survive the loop.** Inside the loop the row is taken as `$('Loop: per row').first().json`.
- **`Max Iterations` counts per item.**
- **The Telegram node does not accept a ready keyboard JSON** — only its Inline Keyboard builder.
- **The Telegram node replaces the item** with its API response: the next node has to restore the row itself.
- **An HTTP Request with *On Error → error output*** has two outputs; failed items leave through `Error`.
- **An HTTP Request whose answer is a JSON array emits one item per element** — inside the row chain that would turn
  one row into many (and `[]` into none). `HTTP GET: GitHub releases` therefore reads the answer as text, and
  `Code: build signals` parses it.
- **"Model output doesn't fit required format"** — the model wrapped the answer in `{"output": {...}}` when both the
  prompt and the parser dictated the schema. The JSON skeleton was removed from the prompt; `Code: validate verdict`
  also strips a stray wrapper level.
- **"The AI model returned an empty response"** — not enough output tokens.
- **Execute Once inside the row stream** passes only the first item on; the other rows vanish without an error
  (mock run 2979). A call needed once per run goes before the row stream, as `HTTP GET: HA config` now does.
- **Two branches joined by one node run that node twice.** `Merge: repo branches` (append, v3.2) runs even with one
  input empty and restores a single pass.
- **Branch order under v1** follows canvas position (top first), not the order of the connections.
- **A Telegram error on send** (ECONNRESET, run 2971) stopped the whole run before the fix: without retries and an
  error output the loop never returned. The error item is `{error}`; n8n replaces an ECONNRESET message with its own
  generic text.
- **`$('Node').params`** in a Code node returns the node parameters — the log reads the model id and the system prompt
  this way.
- **Every loop iteration must return an item** into `Loop: per row`, otherwise the loop stops and the remaining rows
  are never analysed. A Data Table update that matches no row outputs nothing, hence *Always Output Data* on
  `Table: write verdict`.
- **`$('Node').first()` inside the loop** reads that node's output of the current iteration (mock run 3031: the write
  of each iteration took its own row).
- **`$('Table: get all').all()` inside the loop** reads the one run of that node before the loop: every row of the
  table (mock run 11688, `Code: format telegram`).

---

## 8. Telegram message

`Code: format telegram` → `IF: verdict valid` → `Telegram: send verdict`, or `Telegram: send no verdict` for a verdict
that was not obtained (*Send a text message*, credential `Updates Bot`, chat
`HASS_UPDATES_CHAT_ID` from the n8n environment, Parse Mode `HTML`, *Disable WebPage Preview*, *Append n8n Attribution* off; *Retry On Fail* 3 tries 3 s
apart, *On Error → error output*, §2). The texts are the `card.*` and `level.*` keys in the language
`Code: pick locale` chose; the code adds the icons, the markup and the escaping
([`locales/README.md`](../../locales/README.md)). The model's own text (`blocker`, `reasons`, `manual_steps`) is
shown as written.

- First line: 🧩 and the name as `<code>` (monospace, set apart from the text; the « Update» suffix of
  `FriendlyName` dropped, `EntityId` when empty), then `InstalledVersion → TargetVersion` — owner decision 22.09
  (sample C of four sent to Telegram; plain bold merged with the text).
- Under the name, when it applies, one line on security ([`history.md`](history.md) §7 item 100), in English, set in the
  code. It changes neither the verdict nor the buttons, and the model does not get it:
  - 🔒 "Closes a security alert: …" on a core card, when an alert that `Code: check alerts` found is fixed in a version
    above the installed one and not above the target;
  - 🔒 "Release notes name a security fix", with up to three CVE or GHSA ids, for every class, when
    `release_notes_text` names an id or speaks of a security release, update, fix or vulnerability. The tag
    `[SECURITY]` that bots put on library updates does not count;
  - ⚠️ "Home Assistant security alerts could not be checked" on a core card, when the check did not happen.
  No line means that nothing was found, not that the update fixes nothing.
- Divider, then the verdict: ✅ `card.head.install` / ⏳ `card.head.wait` / ⛔ `card.head.invalid` (invalid verdict),
  confidence and risk in words (`card.confidence`, `card.risk`, `level.*`), `card.auto` when `autoAllowed`.
- One line: class, delta; ages — `card.age.queue`, or `card.age.version` · `card.age.line` for a hotfix in an older
  line; `card.age.release`, issue count.
- `blocker`; affected components (`card.affected`); validator and detector corrections with ⚠️; hosts of off-domain
  sources with 🌐 (`card.foreign_sources`).
- Under a core verdict, ⚠️ `card.hacs_pending`: the HACS updates (class `hacs`, the Marketplace since HA 2026.11;
  the text names the Marketplace, [`history.md`](history.md) §8 item 90) still waiting in the table (`Table: get all`, every
  live status from `discovered` to `awaiting_reboot`, one row per entity, the newest; `skipped` and closed rows
  left out), as `name installed → target`. An integration from HACS may need its update to run on the new core, as
  Sonoff LAN 3.13.3 did for core 2026.11; approved, HACS is installed before core (HASS Updates 4 · Install and
  verify → `Code: plan run`). The line sits in the always visible part, so a shortened message keeps it
  ([`history.md`](history.md) §8 item 88). The model does not get the list.
- In `<blockquote expandable>`: `card.why` (`reasons`) and `card.manual` (`manual_steps`). The reason the model starts
  with the prompt's marker "Dismissed:" shows `card.dismissed` in its place.
- Sources: up to 5 links, the URL escaped for the attribute (`"` too: a quote in a URL broke the message,
  [`history.md`](history.md) §8 item 58). Labels: `/issues/N` and `/pull/N` → `repo #N`, `/releases/tag/X` → `release X`, anything
  else → host name.
- Length limit 3900: on overflow whole blocks are dropped (details first, then sources) with the note
  `card.shortened`. The full analysis is in `HassVerdicts` (§9); `HassUpdates` keeps the verdict, reasons and
  signals (§10). As a last resort, text still above 4096 characters is cut at 4080; the cut never splits an
  HTML entity or a tag.

Buttons: ✅ / ⏭ / 😴 with `button.install`, `button.skip`, `button.snooze7`. `Code: format telegram` returns the labels
in `_tg.buttons`; the button texts are `={{ $json._tg.buttons.install }}` (`skip`, `snooze7`). `callback_data` is
`={{ $json.id }}:install` (`skip`, `snooze7`), so the data is `<row id>:install`. HASS Updates 3 · Verdict buttons
draws the same labels when it redraws the keyboard (`tests/contracts/buttons.test.js`). Under a class HASS Updates 4 ·
Install and verify does not install (`supervisor`; `hacs` too until 12.11) the first button is «🖐 By hand» (`button.by_hand`, the same
`<row id>:install`): `Telegram: send verdict` always draws three buttons, and HASS Updates 3 answers that press with
where to install it. A verdict that was not obtained (⛔ `card.head.invalid`) goes without buttons, through
`Telegram: send no verdict`, the same node without the keyboard: the row keeps the status it had, and on a `discovered`
row HASS Updates 3 acts on no verdict button ([`history.md`](history.md) §8 item 55). A `waiting` or
`awaiting_approval` row that was analysed again keeps its earlier verdict, and the buttons of its earlier card work. The list of installable classes is `INSTALL_CLASSES`, the same as in HASS Updates 4 → `Code: plan
run` (`tests/contracts/classes.test.js`; owner decisions 05.11 and 09.11, [`history.md`](history.md) §8 items 72, 74). The doubled `=` of earlier
versions was removed on 17.09; live run 3037 confirmed the real data (`2925:install`). The presses are handled by
HASS Updates 3 · Verdict buttons (§11).

---

## 9. Verdict log `HassVerdicts`

Data Table `HassVerdicts`, append-only: `Code: build verdict log` → `Table: log verdict` → `Skip: verdict logged`,
one row per model call — the bail path of an agent error included. It is a measuring instrument, not pipeline state:
the pipeline never reads it back (only the monthly audit does, [`wf5-audit.md`](wf5-audit.md)), and `HassUpdates` stays
the only state carrier.
Purpose: effectiveness, drift and explicit failures of the model over months ([`architecture.md`](architecture.md)
§12).

`Code: build verdict log` must never break the run: whatever it cannot read becomes `null`. A failed insert does not
stop the run either (§2).

| Group | Columns |
| --- | --- |
| row | `RowId` (id in `HassUpdates`), `ExecutionId`, `AnalyzedAt`, `EntityId`, `UpdateClass`, `InstalledVersion`, `TargetVersion`, `SemverDelta`, `ExecutionMode` (`test` / `production`)* |
| what the model saw | `Model` (from `Model: claude sonnet`), `PromptHash` (system prompt of `AI: verdict agent`), `Language`†, `SignalsHash`, `Signals` (JSON) |
| configuration* | `ConfigParts` (JSON), `ConfigHash`, `ConfigText` (JSON), `N8nVersion` |
| what the model answered* | `ModelAnswer` (JSON, the answer before the validator) |
| verdict after validation | `Verdict`, `Confidence`, `Risk`, `Blocker`, `Reasons`, `Sources`, `AffectedComponents` (JSON arrays), `Valid`, `Adjusted` (JSON) |
| decision rules | `AutoAllowed`, `Shortcut`, `DataComplete` |
| tools | `ToolCalls`, `ToolQueries` (JSON: tool, query, repo, number of results), `ToolResults`* (JSON) |
| failures | `AgentError`, `ForeignRepoCount`, `OffDomainCount`, `UnverifiedSourceCount`, `ToolMisuseCount`, `RuleViolations` (JSON) |

\* Since 25.09 (verdict audit step 1, [`architecture.md`](architecture.md) §12); rows written before it
have these columns empty. † Since 22.10: the locale the model was asked to write in (`Code: pick locale`); empty
means a row from before.

- **`ToolResults`** — `{v: 1, truncated, calls: [...]}`, one entry per tool call in the order of `ToolQueries`: the
  number of results and the items the search returned (`number`, `title` ≤ 120 characters, `state`, `created` date,
  `url`), or the first 300 characters of a text answer. The column is capped at 12 000 characters; the cut drops items
  from the end of each call, never text inside one, and sets `truncated`. The items are built in
  `Code: validate verdict` (`_toolCalls[].items`), the only node that sees the agent answer on both of its outputs.
  An empty answer `""` counts as 0 results (it was `null` before 25.09). A failed call — the tool answers
  `[{"error": "…"}]` — is a text answer with `results: null` (before 30.09 it was one result with every field null,
  run 3877). Run 3143 (nginxproxymanager) came to
  8 060 characters with two `OR` searches of 20 foreign issues each.
- **`ModelAnswer`** — the answer as the model gave it, copied in `Code: validate verdict` before any check or
  correction (the checks edit the parsed object in place); `null` on an agent error. ≤ 8 000 characters: longer
  answers have every string cut to 300 characters, and in the last resort become `{truncated, text}`.
- **`ConfigParts`** — `{v: 1, agent, model, parser, tools, signals, validator, language}`: a cyrb53 hash per part, of fields set
  in the workflow only — agent `text` and `options` (system prompt, max iterations), model id and options without
  `promptCaching`, parser schema, both tool nodes (description, URL, query, response fields), the code of
  `Code: build signals` and `Code: validate verdict`, and the locale (`language`, since 22.10). Display names and run-time defaults are left out, so key order or
  an n8n update changes nothing; mock run 3729 gave the same hashes as the export in git. A part that cannot be read
  (a renamed node) is `MISSING` and leaves `ConfigHash` empty.
- **`ConfigHash`** — the hash of `ConfigParts`, the version key for grouping.
- **`ConfigText`** — the self-describing log: the text of every part whose hash the workflow has not logged before
  (kept in the workflow static data, `verdictLogParts`), so `hash(text)` of a part equals its hash in `ConfigParts`.
  The marks are set before the insert: when `Table: log verdict` fails, `Code: note log failure` clears them all, so
  the next run logs the texts again ([`history.md`](history.md) §8 item 59).
  Written on the first row after a change, about 31 KB; empty otherwise. n8n keeps static data between production
  runs only: a manual run writes the text again.
- **`N8nVersion`** — `$env.N8N_VERSION`; empty in the n8n add-on, which does not set it (mock run 3729).
- Tokens are not logged: they exist only per LLM call in the run data of `Model: claude sonnet`, not in the agent
  answer.

- **`SignalsHash`** — cyrb53 of the signals without `age_days`, `version_age_days`, `release_age_days`,
  `repo_pushed_days_ago`, which change daily while the evidence stays the same. Equal hashes with a different verdict
  mean model instability, not new data. Adding a stable signal changes every hash; a volatile one does not —
  `version_age_days` (17.09) kept the hashes of earlier rows (live run 3037: plex and zigbee2mqtt unchanged).
- **`PromptHash`** covers only the system prompt, as a template: the output language is an expression in it, so the
  hash does not depend on the language; a change of the user message, tool descriptions or the parser schema does not
  change it ([`history.md`](history.md) §8 item 30). Kept for comparison with the rows before `ConfigParts`.
- The Code node sandbox has no `crypto` module, hence the hand-written hash.
- `Verdict` / `Confidence` are the values **after** the validator and the detectors; what the model originally said
  is in `ModelAnswer` (before 25.09 only recoverable from `Adjusted`).

---

## 10. Verdict write-back

`Telegram: send verdict` or `Telegram: send no verdict` (Success) → `Code: build verdict write` → `IF: verdict obtained`
→ `Table: write verdict` → `Loop: per row`.

- **`Code: build verdict write`** reads the row and the verdict from `$('Code: format telegram').first().json` (the
  Telegram node replaced the item) and `message_id` from the Telegram answer.
- **`IF: verdict obtained`** (`_write`): a valid verdict of a row with an id. An invalid verdict (⛔ `card.head.invalid`) is
  not written — the row stays as it was and is analysed again on the next run (owner decision 17.09).
- **Verdicts not obtained in a row** ([`history.md`](history.md) §8 item 55): `Code: build verdict write` counts them per
  row in the workflow static data (`verdictFailures`; production runs only) and clears the count when a verdict comes
  or the row leaves `discovered` / `waiting` / `awaiting_approval`. From the third in a row it notes the row in the
  execution's custom data (`verdictMissing`: the number of such rows, then as many of them as fit), and after the loop `Code: check verdict log` fails the run, so the
  Global Error Handler alerts in the alert chat every run until a verdict comes. The row keeps its place in the queue:
  it is analysed every run, as before.
- **`Table: write verdict`** (update, *Always Output Data*, §7): filter — the row `id` **and** `Status` equal to the
  status the gate read, exactly as stored (compare-and-set, [`architecture.md`](architecture.md) §5). WF1 may close the
  row between its run (21:00) and the write; the verdict must not resurrect it, so such a write matches nothing. The column
  schema maps only the written columns, every other column is not mapped.

| Column | Value |
| --- | --- |
| `Status` | `install` → `awaiting_approval`, `wait` → `waiting` (re-analysed after 7 days; owner decision 17.09) |
| `Verdict`, `Confidence`, `Risk` | after the validator and the detectors |
| `Reasons` | JSON array |
| `SourcesCount` | number of sources after validation |
| `Signals` | JSON of the signals |
| `AnalyzedAt` | time of the verdict |
| `TgMessageId` | `message_id` of the verdict message; empty when Telegram answered without it |

- **A failed send is not written**: the error output of `Telegram: send verdict` returns straight into the loop, the
  row stays open and is sent again tomorrow. "Telegram first, then the write" is deliberate
  ([`architecture.md`](architecture.md) §2, item 6).
- **Verified live** (run 3037): both rows written as `awaiting_approval` with all nine columns and the message id;
  the unmapped columns kept their values. Not verified: a write that matches no row because WF1 closed it meanwhile.

---

## 11. Buttons

WF2 only draws the buttons. Presses are handled by a separate workflow, HASS Updates 3 · Verdict buttons
([`wf3-buttons.md`](wf3-buttons.md)); the contract is `callback_data` `<row id>:install|skip|snooze7` (§8).

---

## 12. Settings and open items

Built on 17.09: `core` threshold 7, two clocks in the gate (§3), verdict write-back (§10), Error Workflow Global Error
Handler, `settings.timezone` (removed 22.10: the time zone of n8n), `callback_data` without the
doubled `=`.

Open items are kept in [`history.md`](history.md) §7–§8. (An earlier note here said `Max Iterations` 6; the node has
10, §5.)

---

## 13. Tests

- **Local:** every Code node of WF2 runs from `workflows/hass-updates-2.json` in `tests/hass-updates-2/`
  (`node --test "tests/**/*.test.js"`). Model answers are fixtures, including the broken shapes and the plex verdict of
  run 2971. The search guard expression is evaluated as plain JavaScript. `replay-nginx-proxy-manager.js` replays live run 3143
  (nginxproxymanager, five searches, two of them escaping `repo:` with `OR`), kept because n8n prunes executions:
  the validator reproduces the recorded tool calls exactly. The harness emulates `$getWorkflowStaticData`,
  `$execution.mode` / `customData` and `$env`.
- **Mock runs** (`test_workflow`, every external node pinned: HA, Supervisor, GitHub, agent, Telegram, Data Tables):
  2970, 2974, 2975, 2977, 2980 (two rows, one pass), 2981 (empty `IF: repo known` false branch), 2985 (after the renames, both branches),
  3031 (two clocks: hotfix passed on line age, a 1-day version held back, a `waiting` row re-analysed; write-back of
  `awaiting_approval` and `waiting` per iteration), 3032 (agent error: nothing written, the loop completes),
  3034 and 3036 (branch order of the log and Telegram after the owner moved nodes, §2), 3729 (verdict trace, run
  3143 replayed: the log row carried the trace, 8 060 characters, the model answer and `ConfigText`; `ConfigHash`
  `0fe5cc33f48df3` equal to the hash computed from the export, `SignalsHash` equal to the live row of 3143,
  `ExecutionMode` `test`, `N8nVersion` empty; `Code: check verdict log` passed the run). The failure path of the log
  (error output → note → check) cannot be pinned and is covered by the local tests only. 3758
  (Mosquitto with both releases 404 and the real `CHANGELOG.md`: notes from the changelog, §5). 7140 (an os row, the
  four Supervisor info nodes pinned with probe-shaped answers and fake identifiers: one item through
  `Code: build signals`, `system_hardware` as in the local tests, no identifier leaked, §5). 11688 (a core verdict with
  two waiting HACS rows, a skipped one and an add-on in `Table: get all`: the ⚠️ line names the two waiting ones, §8;
  every node but the IF nodes, the loop, `Code: pick locale` and `Code: format telegram` pinned).
- **First production run with the log additions:** 3748 (25.09, `c852a931`, Mosquitto `wait`): the log row carried the
  trace, the model answer, `ExecutionMode = production` and the full `ConfigText`; `ConfigHash` `146cca382bbee4`
  equal to the hash computed from the export; both searches stayed in `home-assistant/addons` (7 and 1 results).
- **Live runs:** 2971 (Telegram ECONNRESET stopped the run), 2982 (success, 3 rows;
  [`history.md`](history.md) §8 item 10), 3037 (production mode, first write-back, [`history.md`](history.md) §7
  item 2). The no-`repo:` branch of the search guard fired live once, in run 3877 ([`history.md`](history.md) §8
  item 28).
