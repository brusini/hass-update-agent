# WF3 "HASS Updates 3 · Verdict buttons" — Buttons

**Status:** active since 17.09; presses fetched from Telegram or delivered by webhook, as
`HASS_UPDATES_BUTTONS` says (§2.1).
The deployed version is the `versionId` in `workflows/hass-updates-3.json`; what changed when is in
[`history.md`](history.md).
**Built:** the handler of the three buttons under the verdict messages of HASS Updates 2 · AI verdict, of
«↩️ Cancel» that it draws itself after «Install», and of «💥 Problem» under the "installed" messages, «🔄 Reboot»
under the messages about a new OS and «🔄 Restart HA» under those about a downloaded HACS integration of HASS
Updates 4 · Install and verify, and of «Test the buttons» under the report of HASS Updates 0 · Setup check. The
answers and the labels come from the
catalogue in the language of
`HASS_UPDATES_LOCALE` ([`locales/README.md`](../../locales/README.md)); the English ones are quoted here.

Related: [`architecture.md`](architecture.md) · [`wf2-evaluator.md`](wf2-evaluator.md) · [`history.md`](history.md)

---

## 1. Why a separate workflow

The buttons were first planned as a second trigger inside WF2. The owner chose a separate workflow (17.09): editing and
saving WF2 no longer touches the way presses come in, so a press cannot be lost while the evaluator is being worked on.
WF2 draws the buttons, WF3 handles them; the contract between them is `callback_data` (§3).

---

## 2. Flow

```text
Trigger: poll buttons (Schedule, every minute)
 → Code: sync buttons             (poll: fetch the presses; webhook: keep the webhook registered; §2.1)
 → IF: buttons fault ─ true → Fail: buttons unreachable   (Global Error Handler, once per outage)
      └─ false → Execute: each press   (this workflow, one run per press, waits for it; continues on error)

Trigger: button webhook (Webhook POST /webhook/hass-update-agent/buttons, no response body, Only Run If: §2.1)
 → Code: check webhook press ─┐
Trigger: press (Execute Workflow Trigger, passthrough) ─┤
 → Code: pick locale ◄──────────────────────────────────┘   (texts of the answers and the buttons, locales/README.md)
 → Code: parse press
 → IF: press valid ─ false → Telegram: answer unknown → Skip: press ignored
 → IF: test press ─ true → Telegram: test reply       («Test the buttons» of HASS Updates 0 · Setup check)
 → Table: get row                 (Always Output Data)
 → Code: plan decision
 → Code: build answer
 → Telegram: answer press         (a refusal stops the run: nothing is written)
 → Code: restore plan
 → IF: row actionable ─┬─ true  → Table: write decision (Always Output Data) ─┐
                       └─ false ──────────────────────────────────────────────┤
 → Code: build reply ◄────────────────────────────────────────────────────────┘
 → HTTP POST: Telegram remove buttons
 → IF: press lost ─ true → Telegram: press lost ─┐
 → IF: reboot press ◄────────────────────────────┘
      ├─ true  → IF: host reboot ─┬─ true (os)    → HTTP POST: HA host reboot ───┬─→ Code: check reboot ─┐
      │                           └─ false (hacs) → HTTP POST: HA core restart ──┘   (15 s, errors as      │
      │                                                                               items)              │
      └─ false ───────────────────────────────────────────────────────────────────────────────────────────┤
 → Skip: press handled ◄──────────────────────────────────────────────────────────────────────────────────┘
```

Settings: Error Workflow Global Error Handler, the time zone of n8n, execution order v1, successful executions not
saved (the schedule runs every minute; a failed run is kept).

### 2.1 How the presses arrive

`HASS_UPDATES_BUTTONS` in the environment of the n8n add-on chooses the way ([`history.md`](history.md) §8 item 91):

| | `poll` (the default) | `webhook` |
| --- | --- | --- |
| Way of a press | `Code: sync buttons` fetches it with `getUpdates` and hands it to `Execute: each press` | Telegram posts it to `<WEBHOOK_URL>webhook/hass-update-agent/buttons` |
| Delay | up to `HASS_UPDATES_BUTTON_POLL_MINUTES` (whole minutes 1–60, default 1) | none |
| Needs | nothing reachable from the internet | `WEBHOOK_URL`, a public HTTPS address with `/webhook/` passed through to n8n |
| Answer bubble («Approved for install …») | mostly not shown: the query of a fetched press has expired | shown |

The visible result of a press is the same either way: the keyboard under the message changes (§5).

**`Code: sync buttons`** runs every minute.

- **poll:** on the minutes that are a multiple of the interval (counted from the epoch, so any value keeps an even
  pace) it calls `getUpdates` (`allowed_updates: callback_query`). Telegram refuses it with 409 while the bot has a
  webhook, so the node first removes the webhook (`deleteWebhook`, pending presses kept) and fetches again. Fetched
  presses are confirmed (`getUpdates` with the next `offset`) **before** they are handled: a press is handled once at
  most, even when its run ends in the host reboot it asked for. Each press becomes one item `{ update_id,
  callback_query, _source: 'poll', _late }`.
- **webhook:** it registers the webhook — `<WEBHOOK_URL>webhook/hass-update-agent/buttons`, secret token
  `<workflow id>_buttons`, `allowed_updates: callback_query` — on its first run, whenever that address or secret
  changes (another `WEBHOOK_URL`, the workflow imported with a new id), and when the check every 10 minutes
  (`getWebhookInfo`) finds another address at Telegram. It returns no items.
- **Late press.** A fetched press is late when the last successful fetch was longer ago than the interval plus 10
  minutes, or when there was none: n8n was away, and the press may be hours old. `Code: plan decision` does nothing
  with it — a reboot pressed while n8n was away must not happen hours later — and `Code: build reply` asks in the chat
  to press again (§5).
- **Faults.** A setting it cannot use (`HASS_UPDATES_BUTTONS` other than `poll` or `webhook`, an interval outside
  1–60, no bot token, `WEBHOOK_URL` not `https://` in webhook mode, `$env` blocked) or a Telegram call that fails is
  logged, and the next minute tries again. After 60 minutes without success it returns one item `{ _fault }`:
  `Fail: buttons unreachable` fails the run with "No button press handled for <n> min: <why>. HASS Updates 0 ·
  Setup check shows what to fix…", and Global Error Handler alerts. That alert is not repeated until a call succeeds
  again (static data `buttons`: `lastPoll`, `faultSince`, `alerted`, `webhook`).
- The bot token is in the address of every call; the node cuts it from everything it logs or returns.

**`Execute: each press`** calls this same workflow (`={{ $workflow.id }}`), mode *each*, waiting for every run: the
chain after `Code: parse press` reads `.first()` and handles one press per run. A manual run calls the unpublished
version; the schedule calls the published one. It continues on error: a run that fails has its own execution and goes
to Global Error Handler, and the next press is still handled.

**`Trigger: button webhook`** (Webhook node, POST, path `hass-update-agent/buttons`, no response body) takes a request
only when `HASS_UPDATES_BUTTONS` is `webhook` and the header `X-Telegram-Bot-Api-Secret-Token` is
`<workflow id>_buttons` (*Only Run If*); anything else gets 200 and starts nothing. n8n lets a request through when that
expression cannot be evaluated, so **`Code: check webhook press`** checks both again and ends the run quietly on a
mismatch; a press that passes goes on as Telegram sent it, with `_source: 'webhook'` and `_late: false`. The secret is
defence in depth: Telegram refuses an answer to a query id it did not issue (§5).

**`Telegram: test reply`** answers «Test the buttons» (`setup:test`) with `setup.buttons.test` («HASS Updates setup
check: your button press reached n8n.») as a reply to the report, in HTML. Nothing is read or written: the reply is the proof
that presses arrive, in either mode.

---

## 3. Press

**`Code: parse press`** accepts a press only when all of these hold:

- the update carries a `callback_query` with an id;
- the chat is `HASS_UPDATES_CHAT_ID` from the n8n environment; without it the node fails (Global Error Handler)
  rather than trust any press. (The Telegram Trigger this workflow had until item 91 could not restrict the chat:
  *Restrict to Chat IDs* dropped every press, apparently because it looks for the chat of a message, not of a
  callback query);
- `data` matches `^<row id>:(install|skip|snooze7)$`, as written by `Telegram: send verdict` in WF2,
  `<row id>:problem`, as written by `Telegram: send done` in WF4, `<row id>:reboot`, as written by
  `Telegram: send reboot` in WF4, or `<row id>:cancel`, as drawn by `Code: build reply` here (§5); or it is
  `setup:test`, written by `Telegram: send report` of HASS Updates 0 · Setup check: action `test`, which
  `IF: test press` sends to `Telegram: test reply` (§2.1).

It passes `_source` (`poll` or `webhook`) and `_late` on; a press without `_source` counts as a webhook press, the
stricter of the two (§5). Anything else goes to `Telegram: answer unknown` (`toast.unknown`, «Button not recognised»,
read from `Code: pick locale` in the node's expression): the press is answered so the client stops its spinner, and
nothing is read or written. The node continues on error: a fetched press whose query has expired is still ignored
quietly.

---

## 4. Decision

**`Table: get row`** reads the row by `id`. **`Code: plan decision`** acts only on a row in the status the button is
for (compared case-insensitively; owner decisions 25.09). The plan carries no text: `Code: build answer` words the
answer (§5).

| Button | Acts on | `Status` | `DecisionBy` | `SnoozeUntil` | `VerifyResult` | Answer |
| --- | --- | --- | --- | --- | --- | --- |
| `install` | `awaiting_approval`, `waiting` | `approved` | `user` | empty | as read | `toast.approved`: «Approved for install: <name> <version>. I will install it between 10:00 and 19:59; you can cancel until then» |
| `skip` | `awaiting_approval`, `waiting` | `skipped` | `user` | empty | as read | `toast.skipped` |
| `snooze7` | `awaiting_approval`, `waiting` | `discovered` | empty | now + 7 days | as read | `toast.snoozed` |
| `cancel` | `approved` | `awaiting_approval`, or `waiting` when the row's `Verdict` is `wait` | empty | as read | as read | `toast.cancelled` |
| `problem` | `done` | `done` | as read | as read | `problem` | `toast.problem` |
| `reboot` | `awaiting_reboot` | `verifying` | as read | as read | `reboot` | `toast.rebooting`: «Rebooting the host for <name> <version>. Home Assistant and n8n will be away for a few minutes; the result follows in this chat»; on a HACS row `toast.restarting`: «Restarting Home Assistant for <name> <version>. It will be away for a minute or two, n8n keeps running; the result follows in this chat» |

- **Classes.** `install` approves only a class HASS Updates 4 · Install and verify installs — `INSTALL_CLASSES`
  (`addon`, `core`, `os`, `hacs`), the same list as in its `Code: plan run` (`tests/contracts/classes.test.js`). On
  another class (`supervisor`, or none; WF2 labels that button «🖐 By hand») nothing is written: the answer is `toast.manual_class` («<name> <version>: this class is
  installed by hand in HA (Settings → System → Updates)…»), and the row keeps its status — WF1
  closes it as `resolved_externally` once the update is installed. Before, such a row went to `approved` and hung
  ([`history.md`](history.md) §8 item 40). `skip` and `snooze7` work on every class.
- **Cancel.** `approved` could not be taken back ([`history.md`](history.md) §8 item 56); with core in the Installer
  a press may schedule an HA restart for the next morning. `cancel` returns the row to where its verdict left it and
  clears `DecisionBy`. It races the Installer safely: both write compare-and-set from `approved`, the first one wins,
  and a cancel that comes too late answers `toast.stale` with the status `installing`.
- A press under a `wait` verdict overrides it: the owner disagrees with the model, which is the label the verdict
  audit needs most ([`architecture.md`](architecture.md) §12).
- «💥 Problem» marks a finished install as having caused a problem. The row stays `done`; the date of the report is
  the row's `updatedAt` — nothing else writes a `done` row. No rollback is triggered.
- «🔄 Reboot» (owner decision 05.11, [`history.md`](history.md) §8 item 72) acts on a new OS that HASS Updates 4 has
  written and that waits for the host to reboot. The row goes back to `verifying` with `VerifyResult = reboot`, whose
  `updatedAt` is the moment of the press; HASS Updates 4 then waits for the host to come back on the new system.
- «🔄 Restart HA» (owner decision 09.11, [`history.md`](history.md) §8 item 74) is the same `reboot` action under a
  HACS integration that HASS Updates 4 has downloaded and that waits for HA to restart: the same write, then HA
  restarts instead of the host, and HASS Updates 4 waits for HA to come back with the new version. `Code: plan decision`
  passes the class of the row on as `_class`; the answer, the label of the button and what restarts follow it.

- `approved` installs nothing here: HASS Updates 4 · Install and verify picks the row up ([`wf4-installer.md`](wf4-installer.md)).
- `skipped` is terminal: the pair `EntityId|TargetVersion` is never inserted again. A misclick is fixed by hand in the
  table (`Status` → `discovered`). Skip is written without confirmation (owner decision 17.09).
- `snooze7` returns the row to the gate of WF2; after `SnoozeUntil` it is analysed and sent again.

**`Table: write decision`** updates `Status`, `DecisionBy`, `SnoozeUntil` and `VerifyResult` (every
other column is not mapped); whatever a press does not change is written back as it was read.
Filter: `id` **and** `Status` equal to the status just read — compare-and-set
([`architecture.md`](architecture.md) §5).

**Not current.** A press does nothing when:

- the row is gone or in another status — WF1 closed it (`superseded`, `resolved_externally`, `skipped_externally`, `gone`), or an earlier
  press already decided it: `toast.stale` with the status;
- the status changed between the read and the write, so the update matched no row (the empty item of *Always Output
  Data*). The answer has said the press worked by then, so `Telegram: press lost` corrects it in the chat (§5);
- the press is late (§2.1): nothing is written, the answer is `toast.late` («Not applied: the press arrived late.
  Press it again»), and `Telegram: press lost` says the same in the chat, since the answer of a fetched press is
  mostly not shown.

---

## 5. Reply

- **`Telegram: answer press`** — `answerCallbackQuery` with the text from `Code: build answer` (at most 200 characters),
  **before anything is written**; it continues on error. `Code: restore plan` reads the answer:
  - a **webhook press** whose answer Telegram refuses fails the run (Global Error Handler) before
    `Table: write decision`. Telegram refuses a query id it did not issue, so this is what proves a press posted to the
    webhook is real: the secret token `<workflow id>_buttons` can be derived from the export, and whoever knows it,
    the host and the chat id could post a press. A press Telegram delivers too late fails the same way: nothing is
    written, the buttons stay, and the owner presses again;
  - a **fetched press** came from Telegram itself, and its query has mostly expired by the time it is fetched: the
    refusal is logged and the run goes on.

  `Code: restore plan` then puts the plan back on the item, for `IF: row actionable` and `Table: write decision`. The
  answer says what the press is about to do: if the status changes between the read and the write, the write matches
  nothing and the answer turns out wrong.
- **`Table: reread row`** — after the write, the status the row has now. `Code: build reply` draws the keyboard from it,
  and on the path without a write from the status the press read: a second press of the same button, or a press that
  lost to WF4, does not take away a button that still counts.
- **`IF: press lost`, `Telegram: press lost`** — a write that matched nothing and a row that did not end up where the
  press wanted it: a reply to the message (HTML, the text escaped), `alert.press_lost` with the button, the name and the status. Cancel losing to
  `Table: mark installing` of WF4 says `installing` right after the answer "cancelled"; a double tap, whose second press
  loses to the first, says nothing. A late press (§2.1) gets `alert.press_late` («“Install” for <name> <version> was
  not applied: n8n had not fetched button presses for a while, so the press may be old. Press it again if it still
  applies.»), and its keyboard stays as the status is.
- **`HTTP POST: Telegram remove buttons`** — Bot API `editMessageReplyMarkup` with the keyboard `Code: build reply`
  decided on (the node keeps its name from the time it only removed them):

  | Status of the row now | Keyboard left under the message |
  | --- | --- |
  | `approved` | «↩️ Cancel» (`<row id>:cancel`) |
  | `awaiting_approval`, `waiting` | the three verdict buttons, as WF2 sent them; «⏭ Skip» and «😴 +7 days» for a class installed by hand |
  | `awaiting_reboot` | «🔄 Reboot» (`<row id>:reboot`); «🔄 Restart HA» on a HACS row |
  | anything else | none |

  The labels are `button.*` with the icons in front, the same as HASS Updates 2 · AI verdict → `Code: format telegram`
  draws (`tests/contracts/buttons.test.js`). The message text stays as WF2 sent it. The node continues on error: a
  second press that leaves the same buttons gets 400 "message is not modified" from Telegram.
  «↩️ Cancel» stays under the message after
  the Installer has started; a press then is answered as not current and removes it. The token comes from
  `$env.TELEGRAM_UPDATES_BOT_TOKEN` (Telegram accepts it only in the URL path; the n8n Telegram node has no
  "edit reply markup" operation; owner decision 17.09).

- **`IF: reboot press`, `IF: host reboot`, `HTTP POST: HA host reboot`, `HTTP POST: HA core restart`,
  `Code: check reboot`** — a written reboot press (`_reboot` of `Code: build reply`) on an OS row (`IF: host reboot`:
  `_class` of `Code: plan decision` is `os`) asks HA to reboot the host:
  `POST http://supervisor/core/api/services/hassio/host_reboot`, an admin action that HA accepts through the
  Supervisor proxy (probe run 9835). On a HACS row it asks HA to restart:
  `POST http://supervisor/core/api/services/homeassistant/restart`; HA checks its configuration first and refuses
  when the check fails. It comes last, after the answer, the write and the keyboard, because the reboot takes HA, n8n
  and this run down, and the restart HA. Both nodes continue on error, without retries. `Code: check reboot` takes an
  answer, a timeout, a dropped connection and 502/503/504 of the proxy as sent; any other HTTP status is a refusal of
  HA: the run fails with "Home Assistant refused to reboot the host … Reboot it by hand: `ha host reboot` …", for HACS
  "Home Assistant refused to restart … Restart it by hand: `ha core restart` …, after fixing what the configuration
  check reports", Global Error Handler alerts, and the row waits in `verifying` until the host runs the new OS, or HA
  the new version — a reboot or restart by hand counts — or HASS Updates 4 gives up after 4 hours.

The answer goes first also because Telegram expects it within seconds.

---

## 6. Environment

- `TELEGRAM_UPDATES_BOT_TOKEN` (token of `Updates Bot`) and `HASS_UPDATES_CHAT_ID` (the owner's chat) in the
  environment of the n8n add-on.
- `HASS_UPDATES_BUTTONS`: `poll` (default) or `webhook`; `HASS_UPDATES_BUTTON_POLL_MINUTES`: the interval of `poll`,
  whole minutes 1–60 (default 1); `WEBHOOK_URL`: the public address, needed only for `webhook`. HASS Updates 0 ·
  Setup check checks all three.
- **One bot per installation.** A bot has either one webhook or one `getUpdates` reader: two installations on one bot
  take each other's presses (poll removes the webhook of the other; webhook sets its own again within 10 minutes). No
  other workflow may read the updates of `Updates Bot` (a Telegram Trigger with this credential included).
- Presses made while n8n was away: Telegram keeps them for 24 hours. In `poll` they are fetched late and not applied
  (§2.1); in `webhook` Telegram retries the delivery for a while, and a press that arrives after its query expired
  is not applied either (§5). Either way the buttons stay until pressed again.
- Switching the mode needs a restart of the add-on (the environment) and nothing else: within a minute
  `Code: sync buttons` removes the webhook (`poll`) or sets it (`webhook`).

---

## 7. Tests

- **Local:** `tests/hass-updates-3/` — `Code: sync buttons` (both modes, faults, late presses, the confirmation
  before handling), `Code: check webhook press`, `Code: parse press`, `Code: plan decision`, `Code: build answer`,
  `Code: restore plan`, `Code: build reply`, `Code: check reboot`, and the flow from each trigger; the press fixture
  follows the verdict message of WF2 live run 3037. `Code: pick locale`: `tests/contracts/locales.test.js`.
- **Mock run 3756** (25.09): «💥 Problem» on a `done` row — planned `VerifyResult = problem`, `DecisionBy`
  kept, answer «Problem after the install noted: Plex Media Server Update 4.1.1».
- **Mock runs** (every Telegram and Data Table node pinned): 3039 (`install` written), 3040 (row `superseded`, no
  write), 3041 (`snooze7`, write matched no row), 3042 (`=2925:install`, rejected before the table).
- **Live presses** (17.09, version `c699a7ec`): 3043 — plex `install` → `approved`, `DecisionBy = user`; 3044 —
  zigbee2mqtt `skip` → `skipped`. Both answered and both messages lost their buttons (`editMessageReplyMarkup` ok, the
  `$env` token works); other columns kept their values. Presses on the first published version (with *Restrict to
  Chat IDs*) produced no execution at all. Both presses were tests and were reverted: rows back to
  `awaiting_approval`, buttons restored (temporary workflows, executions 3046 and 3047, archived).
- **Mock runs of 30.09** (the trigger, the table and Telegram pinned): 4419 — `install` on a core row → `approved`,
  the answer with the window, keyboard «↩️ Cancel»; 4420 — `cancel` on the `approved` row → `awaiting_approval`, the
  three verdict buttons back; 4421 — `install` on a HACS row → nothing written, "install by hand", skip and snooze
  stay.
- **Mock runs of 22.10** (texts from the locale; the trigger, the table and Telegram pinned): 7275 — `install`
  → «Approved for install: … between 10:00 and 19:59…», keyboard «↩️ Cancel»; 7276 — `cancel` → «Install cancelled: …»,
  the three verdict buttons back in English; 7277 — unknown data → `Telegram: answer unknown`, no table read.
- **Mock runs of 05.11** (the trigger, the table, Telegram and the reboot pinned): 9840 — «🔄 Reboot» on an
  `awaiting_reboot` row → `verifying` with `VerifyResult = reboot`, the answer «Rebooting the host…», no buttons left,
  then the reboot call (a dropped connection counts as sent); 9841 — the reboot refused with 401 → the run fails with
  the message to reboot by hand.
- **Mock runs of 12.11** (the trigger, the table, Telegram, the reboot and the restart pinned): 11460 —
  «🔄 Restart HA» on a HACS `awaiting_reboot` row → `verifying` with `VerifyResult = reboot`, the answer «Restarting
  Home Assistant…», no buttons left, `IF: host reboot` false → the restart call; 11461 — the restart refused with 400
  (invalid config) → the run fails with the message to restart by hand; 11462 — «🔄 Reboot» on an OS row still goes to
  the host reboot; 11463 — a late Skip on a HACS `awaiting_reboot` row → «No longer relevant», «🔄 Restart HA» drawn
  again.
- **Mock runs of 04.12** (item 91, the press triggers; Telegram, the table and HA pinned, `HASS_UPDATES_BUTTONS` not
  set, so `poll`): 16340 — `install` fetched in time → `approved`, «Approved for install…», keyboard «↩️ Cancel»;
  16341 — the same press late, its answer refused → nothing written, `toast.late`, `alert.press_late`, the three
  verdict buttons stay; 16342 — `setup:test` → `Telegram: test reply`, no table read; 16343 — a press posted to
  `Trigger: button webhook` with the right secret → ended in `Code: check webhook press` (mode `poll`); 16344 —
  `Trigger: poll buttons` with `Code: sync buttons` pinned to a press from a foreign chat → `Execute: each press` ran the
  unpublished version, `Telegram: answer unknown` got Telegram's refusal of the made-up query and continued; 16346 —
  `Code: sync buttons` pinned to a fault → `Fail: buttons unreachable`.
- **Live, `waiting` rows:** «+7 days» under a `wait` verdict, since 27.09 ([`history.md`](history.md) §8 item 41).
- **Live, a class installed by hand:** 8320 (29.10) — «Install» under OS 18.4 and 10131 (06.11) — «🖐 By hand» under
  Sonoff LAN 3.13.3, while `os` and `hacs` were still installed by hand → nothing written, `toast.manual_class`, the
  row kept its status ([`history.md`](history.md) §8 items 72, 74). The same path answers `supervisor` now.
- Not verified live: «💥 Problem», a press on a row that is no longer current, a write that matches no row, `cancel`,
  «🔄 Reboot», «🔄 Restart HA», a fetched press, the webhook this workflow registers.
