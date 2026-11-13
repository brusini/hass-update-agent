# WF3 "HASS Updates 3 · Verdict buttons" — Buttons

**Status:** September 2026 · **active** since 17.09, Telegram trigger.
The deployed version is the `versionId` in `workflows/hass-updates-3.json`; what changed when is in
[`history.md`](history.md).
**Built:** the handler of the three buttons under the verdict messages of HASS Updates 2 · AI verdict, of
«↩️ Cancel» that it draws itself after «Install», and of «💥 Problem» under the "installed" messages, «🔄 Reboot»
under the messages about a new OS and «🔄 Restart HA» under those about a downloaded HACS integration of HASS
Updates 4 · Install and verify. The answers and the labels come from the
catalogue in the language of
`HASS_UPDATES_LOCALE` ([`locales/README.md`](../../locales/README.md)); the English ones are quoted here.

Related: [`architecture.md`](architecture.md) · [`wf2-evaluator.md`](wf2-evaluator.md) · [`history.md`](history.md)

---

## 1. Why a separate workflow

The buttons were first planned as a second trigger inside WF2. The owner chose a separate workflow (17.09): editing and
saving WF2 no longer restarts the Telegram Trigger, so a press cannot be lost while the evaluator is being worked on.
WF2 draws the buttons, WF3 handles them; the contract between them is `callback_data` (§3).

---

## 2. Flow

```text
Trigger: button press (Telegram Trigger, credential Updates Bot, updates: callback_query)
 → Code: pick locale            (texts of the answers and the buttons, locales/README.md)
 → Code: parse press
 → IF: press valid ─ false → Telegram: answer unknown → Skip: press ignored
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

Settings: Error Workflow Global Error Handler, the time zone of n8n, execution order v1.

---

## 3. Press

**`Code: parse press`** accepts a press only when all of these hold:

- the update carries a `callback_query` with an id;
- the chat is `HASS_UPDATES_CHAT_ID` from the n8n environment; without it the node fails (Global Error Handler)
  rather than trust any press. The trigger has no chat restriction: *Restrict to Chat IDs* dropped every press (no
  execution at all), apparently because it looks for the chat of a message, not of a callback query;
- `data` matches `^<row id>:(install|skip|snooze7)$`, as written by `Telegram: send verdict` in WF2,
  `<row id>:problem`, as written by `Telegram: send done` in WF4, `<row id>:reboot`, as written by
  `Telegram: send reboot` in WF4, or `<row id>:cancel`, as drawn by `Code: build reply` here (§5).

Anything else goes to `Telegram: answer unknown` (`toast.unknown`, «Button not recognised», read from
`Code: pick locale` in the node's expression): the press is answered so the client stops
its spinner, and nothing is read or written.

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
  Data*). The answer has said the press worked by then, so `Telegram: press lost` corrects it in the chat (§5).

---

## 5. Reply

- **`Telegram: answer press`** — `answerCallbackQuery` with the text from `Code: build answer` (at most 200 characters),
  **before anything is written**. Telegram refuses a query id it did not issue, so this is what proves a press is real:
  the secret token of the Telegram Trigger is the workflow id and the node id, both in the export, and whoever knows
  the host and the chat id could post a press to the webhook. A refusal fails the run (Global Error Handler) before
  `Table: write decision`. A press Telegram delivers too late fails the same way: nothing is written, the buttons
  stay, and the owner presses again. `Code: restore plan` then puts the plan back on the item, for
  `IF: row actionable` and `Table: write decision`. The answer says what the press is about to do: if the status changes
  between the read and the write, the write matches nothing and the answer turns out wrong.
- **`Table: reread row`** — after the write, the status the row has now. `Code: build reply` draws the keyboard from it,
  and on the path without a write from the status the press read: a second press of the same button, or a press that
  lost to WF4, does not take away a button that still counts.
- **`IF: press lost`, `Telegram: press lost`** — a write that matched nothing and a row that did not end up where the
  press wanted it: a reply to the message, `alert.press_lost` with the button, the name and the status. Cancel losing to
  `Table: mark installing` of WF4 says `installing` right after the answer "cancelled"; a double tap, whose second press
  loses to the first, says nothing.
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
- Publishing registers the Telegram webhook of `Updates Bot`; a bot has exactly one webhook, so no other workflow may
  use a Telegram Trigger with this credential.
- Presses made while the workflow was not receiving them are not redelivered: their buttons stay until pressed again.

---

## 7. Tests

- **Local:** `tests/hass-updates-3/` — `Code: parse press`, `Code: plan decision`, `Code: build answer`, `Code: restore plan`, `Code: build reply`, `Code: check reboot`; the
  press fixture follows the verdict message of WF2 live run 3037. `Code: pick locale`: `tests/contracts/locales.test.js`.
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
- Not verified live: a press on a row that is no longer current, a write that matches no row, `cancel`, a press on a
  class installed by hand, «🔄 Reboot», «🔄 Restart HA».
