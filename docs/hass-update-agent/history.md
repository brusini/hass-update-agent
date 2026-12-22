# HASS Update Agent — Architecture Decision Records

Why the HASS Update Agent looks the way it does, what was rejected, what is open, and when each change reached
production. Behaviour is in [`architecture.md`](architecture.md) and the `wf*.md` documents; this file holds the
reasons. HASS Updates 5 · Monthly audit sends it whole to its model every month: keep it short. WF1–WF5 are HASS
Updates 1–5.

**Items** of §6–§8 have one shape; empty fields are left out, and a closed technical item is one or two lines
(``N. **Title.** `closed` · date — how it was closed``).

```
N. **Title.** `status` · dd.mm.yyyy
   Context: the problem or question.
   Decision: what was decided or done; for a rejected alternative, why not.
   Consequences: limits, side effects, what to revisit.
   Evidence: published versions, PRs, runs, probes.
```

**Status:** `open`, `decided`, `closed`, `rejected`, `postponed`, dated by the last status change.

**Numbering is load-bearing:** code, tests and documents cite "§6.N", "§7 item N" and "§8 item N", and the audit
parses the item numbers of §7 and §8. Never renumber. §7 and §8 share one numbering; a new item takes the next free
number, in §7 if it needs the owner, in §8 otherwise. No other line there starts with a number and a dot.

**Timeline:** §9 lists every change that reached production with its published version id; the reference documents
name no versions (`tests/contracts/docs.test.js`).

---

## 1. Source documents

- Four project files of 14.08–11.09.2026: the analysis of the initial flow (→ §2, §6), architecture and
  rollout plan v1.0 (→ [`architecture.md`](architecture.md), §4), the status logs of WF1 (→ §3) and WF2 (→ §5); the
  originals are not in this repository.
- The dated narrative of 16.09–22.10.2026 (the former §9–§29: reviews, probes, mock and live runs) was folded into
  §6–§9 on 22.10.2026; its full text is not in this repository.

---

## 2. Initial flow and decisions of 14.08

Proposed flow: HA reports an update → n8n records it → it ages for a week → Claude with web search assesses it →
wait, install automatically or ask a human. Decided: HAOS (Supervisor available); n8n as an HA add-on, deliberately —
hence a cron-and-table architecture without long-running executions; scope add-ons, Core/OS and HACS; Telegram with
inline buttons.

Existing tools did not cover it: **ha-upgrade-advisor** (HACS) only advises (our delta: aging, auto-install, n8n
orchestration, a human in the loop); the blueprint "Scheduled auto-update" has no analysis and its minimum update age
does not work; Supervisor's per-add-on auto-update has neither analysis nor delay.

---

## 3. Incident of 01.09.2026 — row multiplication

Context: ~2920 rows instead of dozens. `HTTP GET: HA states` sat after `Table: get all` and ran once per table row;
every copy of an entity was equally "new" and was inserted, so a new record got as many copies as the table had rows.
Decision: Execute Once on `HTTP GET: HA states`; dedup of the actions at the output of `Code: diff rows`, keyed by
action type (a dedup by pair suppressed the closing of duplicates); a row closes only on an explicit `off` (during an
HA restart entities report `unavailable`); a fallback output of `Switch: route action` → `Fail: unknown action`. The
table was emptied — it held no human decision, so no declined version could come back; the aging windows restarted.
Consequences: WF1 still depends on node order and Execute Once ([`wf1-poller.md`](wf1-poller.md) §6; §8 item 23).
Evidence: the runs of 02–07.09 — no duplicates, version chains intact.

---

## 4. Deviations from architecture v1

| v1 (14.08) | Built | Why |
| --- | --- | --- |
| WF1 every 6 hours | daily; WF1 21:00, WF2 21:30 since 18.09 / 22.09 | aging is measured in days |
| WF2 also handles the buttons | separate WF3 (17.09) | saving WF2 never restarts the button intake |
| Install lock in the evaluator | a busy row blocks installing in WF4, right before `update.install` | the lock protects an installer invariant (§6.2) |
| Status `analyzing` | none; a failed run leaves `discovered`, redone next day | idempotency; failures reach the Error Workflow |
| Button `install` → `installing` | `install` → `approved` (18.08), picked up by WF4 | the installer re-checks HA before installing |
| Button `details` | none; details in `<blockquote expandable>` | no second request |
| `snooze7`: `first_seen = now + 7d` | column `SnoozeUntil`, honoured by the gate | `FirstSeen` stays the start of aging |
| Verdict `install / wait / manual` | `install / wait` (08.09), class matrix in code | the verdict mixed "what to do" with "who presses"; core always got `manual` |
| No `blocker` field | one sentence with the decisive fact | answer to "the analysis says nothing" |
| `major` → `manual` without the model | every row goes through the agent; `_shortcut` is a condition of `autoAllowed` | the model and the rule must agree (§7 item 3) |
| Core threshold: patch ≥ `.1` via semver | the last numeric component | HAOS uses two-component versions |
| Add-on changelog via Supervisor | GitHub; monorepo add-ons from `CHANGELOG.md` (§8 item 34) | Supervisor: 403 for role `default` |
| Phase 0: add-on auto-update off | left on (07.09) | deliberate |
| One threshold per class | plus per-entity overrides (07.09) | release cadence of nginxproxymanager and zigbee2mqtt |
| WF2 writes `superseded` when HA diverges | WF2 skips the row, WF1 closes it | one transition — one writer (§6.3) |

---

## 5. Verdict quality (phase 2)

- **Works:** the agent finds in skipped releases what the input lacks (core 2026.6.3 → 2026.9.1: a reverse-proxy
  HTTP change #178284, device merging #178332, Supervisor containers on aarch64 #179692; through the upstream tool,
  that Zigbee2MQTT 2.14.1 fixes a regression of the skipped 2.14.0); `loaded_components` is matched per component.
- **Does not:** `affected_components` and the risk estimate drift on unchanged data; the per-component argument is
  given half the time (§8 item 10).
- The run of 11.09 was the first that looked like a product. Glances, in `error` before its update, is the model case
  of prompt rule 10: fix it first.

---

## 6. Rejected alternatives

Not to be proposed again without new evidence.

1. **Event-driven intake (HA automation → webhook into n8n).** `rejected` · 14.08.2026
   Decision: HA state triggers have no domain wildcard, a webhook needs an inbound port, and instant delivery is
   pointless with multi-day aging.
   Revisit if: security hotfixes need an immediate reaction — a webhook can feed the same table as a second input.
2. **Install lock in the evaluator.** `rejected` · 11.09.2026
   Decision: the lock protects an installer invariant, so it sits in WF4 right before `update.install` (§4).
3. **`Table: mark superseded` / `Table: mark resolved` in WF2.** `rejected` · 11.09.2026
   Decision: one rule would live in two workflows; WF2 skips a row whose entity moved on, WF1 closes it.
4. **"Message a Model" with Web Search instead of the AI Agent.** `rejected` · 11.09.2026
   Decision: it returns only `encrypted_content`, no structured output.
5. **"Send message and wait for response".** `rejected` · 11.09.2026
   Decision: it keeps the execution open; a core update kills it together with n8n.
6. **Filtering firmware by `installed_version = -1`.** `rejected` · 11.09.2026
   Decision: a device with a normal version would slip through.
7. **Pinning the search repository in the tool node by an expression.** `rejected` · 11.09.2026
   Decision: a tool sub-node does not see workflow data — `$('Code: build signals').item` gave a wrong result,
   `.first()` an empty query. The node only pins a query without `repo:` (§8 item 16).
8. **Excluding `supervisor` from scope.** `rejected` · 11.09.2026
   Decision: kept; its row closes as `resolved_externally` before aging ends.
9. **Review findings of 26.09 not pursued.** `rejected` · 26.09.2026
   Context: the owner triaged 34 findings by how often the situation occurs here (one owner, ~20 add-ons, daily runs), whether it happened, and the cost of a fix; the kept ones are §8 items 46–61.
   Decision: unlikely here or more complexity than value — a dropped connection while HA restarts during an install
   (handled for core since 30.09); a deleted verdict message breaking WF4's reply; the 5-row cap applied before the HA
   re-read (WF1 at 21:00 closes stale rows first); alerts from late or double presses; a forged press through the
   webhook (reopened 28.10: the secret token of the Telegram Trigger is the workflow id and the node id, both in a
   public export; §8 item 86); a Data Table write interleaved in the same millisecond; a full restore rewinding
   `HassUpdates`; a stricter test harness, explicit timeouts, re-running the mocks after every n8n update; an
   append-only `HassEvents` table; `update.skip` from the Telegram skip (an extra side effect).
10. **Verdict audit as a local script, a raw API call or without the model.** `rejected` · 27.09.2026
    Decision: a local review script in Claude Code — the owner prefers automation; asking about problems in the review
    instead of the «💥» button; the Messages API by HTTP instead of the n8n AI nodes; the verdict configuration from
    git instead of the log — git can be ahead of the published version; a token and a heartbeat of its own for WF5 —
    the digest is the sign of life; no model for the first 2–3 months — the checkpoint of §8 item 66 instead.
11. **Add-on log check through Dozzle, a new column or a later `done`.** `rejected` · 29.09.2026
    Decision: Dozzle needs `docker_api` and protection mode off and has no documented API, while the HA core proxy
    gives the log with WF4's own credential; a new column touches the shared schema of the update nodes;
    `VerifyResult` is overwritten by «💥»; a later `done` holds the busy row, the install lock; a ⚠️ for repeated
    errors too — only new ones get it.
12. **Core installs: other rollback signals, an earlier window.** `rejected` · 30.09.2026
    Decision: `resolution/info` as the rollback signal — an old undismissed issue would fail every later install, the
    restart time is enough; an earlier window end for core — the owner kept the add-on window; safe mode as `failed`
    — it is the owner's own restart; a class-independent "connection error → verifying" — it would change add-on
    behaviour without need (502, 503 and 504 of the Supervisor proxy are class-independent since 30.10, §8 item 86).
13. **Release notes: every crossed minor in one run, GraphQL, an agent tool.** `rejected` · 29.09.2026
    Decision: one blog post per verdict, the target's minor (owner, option B), not a run-level branch for every
    crossed minor — more crossed minors mark the notes incomplete; no GraphQL, no agent tool, no validator change (the
    incomplete flag reuses `notes_truncated`); the release list is read as text — as JSON every release would split
    into ~30 items and an empty list would drop the row.
14. **Texts at run time: fetched files, a table, `/share`, a sub-workflow, HA's language.** `rejected` · 21.10.2026
    Decision: locale files fetched from GitHub — a new runtime dependency, WF4 alone would ask 72 times a day; a Data
    Table copy — not in the export, drifts on every upgrade; files on `/share` — `N8N_RESTRICT_FILE_ACCESS_TO`, two
    more nodes per workflow, Samba or SSH to edit; a shared sub-workflow — four workflow-ID bindings per instance, 72
    more executions a day; HA's `language` as the default — WF3 and WF5 have no HA credential, and the language of the
    HA UI need not be that of the chat (§7 item 80).

---

## 7. Open decisions

Owner decisions, open and taken. §7 and §8 share one numbering.

1. **Core starvation.** `decided` · 17.09.2026
   Context: core patches come every 3–7 days; with 7 days of aging and a timer restart on every version the core row
   never survived to analysis.
   Decision: two clocks — the line age from `AgingFrom` (a new patch within `major.minor` updates the target but keeps
   the timer) plus a minimum age of the exact version, 2 days ([`architecture.md`](architecture.md) §6); core
   threshold 0 → 7 days.
   Consequences: a fast-moving entity can still be held back by the version clock (§8 item 39).
   Evidence: WF1 writes `AgingFrom` since 16.09 (`9d991c51`), the gate reads it since 17.09 (`afe75401`); live run 3037
   passed exactly the two predicted rows.
2. **Status after a `wait` verdict.** `decided` · 17.09.2026
   Context: the spec of `Table: write verdict` wrote `awaiting_approval` for every verdict, while the gate re-analyses
   only `waiting`.
   Decision: `waiting` — re-analysed after 7 days without a human; a verdict that was not obtained is not written and
   the row is retried on the next run.
   Consequences: the buttons under `wait` did nothing until WF3 accepted `waiting` (§8 item 37); a verdict not obtained
   sent dead buttons until 22.12 (§8 item 55).
   Evidence: `afe75401`; live run 3037, the first write-back.
3. **Which rule enables auto-install.** `decided` · 16.09.2026
   Context: `autoAllowed` (after the model) or `_shortcut` (deterministic, before the model)?
   Decision: both must agree, plus risk `low`, complete data, no Supervisor auto-update and no detector findings
   ([`architecture.md`](architecture.md) §7).
   Consequences: `_shortcut` has never been true (§8 item 35); until phase 4 `autoAllowed` only measures.
4. **An `approved` row when the version changes.** `decided` · 16.09.2026
   Decision: WF1 closes it: `approved` is in WF1's open set. Safe because every status write is compare-and-set; the
   Installer only re-reads the entity and skips the row, it does not write.
38. **When phase 4 (add-on autopilot) may start.** `open` · 25.09.2026
    Context: auto-install by the rule of item 3 needs evidence that the rule picks safe updates.
    Decision: proposal of 25.09 — once the verdict history holds some 15–20 rows where `AutoAllowed` would have been
    true, the owner installed and no problem was reported.
    Consequences: there are none so far (§8 item 35); a failed version that comes back must be remembered first (§8
    item 52).
80. **Telegram texts out of the code.** `decided` · 21.10.2026
    Context: the project is to become a public repository, English by default and any language by one setting; the
    owner's second instance deploys from it. The texts of WF2–WF5 were strings in the Code nodes, in one language.
    Decision (owner, after a five-expert panel): a catalogue per language, built into one identical pass-through
    `Code: pick locale` right after the trigger of every workflow that sends text, so the texts travel inside the
    export ([`locales/README.md`](../../locales/README.md)); `HASS_UPDATES_LOCALE`, `en` when unset, HA's language not
    read (§6.14). The summary field of the verdict is dropped: required from the model, never shown, never checked. A local,
    git-ignored catalogue of the old texts proves byte for byte that moving a text changes no output.
    Consequences: the home instance changes over workflow by workflow as each change is published (the first
    digest from the catalogue: 1.11). Own wording that survives an upgrade comes later (an override table, selected By Name). WF2 and
    WF3 changed over together on 22.10 (the button contract); until the prompt step the card came from the catalogue
    around the model's own text. The verdict prompt in the output language, the fallback codes, the language check and the
    `Language` columns were built on 22.10; a bailed verdict lost its English "Review this update by hand" step.
    Design of the remaining steps (panel 21.10, owner-approved):
    - WF2 (built 22.10): `Code: pick locale` right after `Trigger: daily evaluate`, before the fork (the webhook branch runs first);
      card texts `card.*`, `level.confidence.*` / `level.risk.*` (some languages agree the adjective with the noun);
      `card.dismissed` labels the model's "Dismissed:" marker; the verdict buttons take their labels from the Code
      node before them (`$json`), `callback_data` unchanged — WF2 and WF3 change together (the button contract).
    - WF3 (built 22.10): `Code: plan decision` drops its labels; `Code: build reply` renders whole-sentence `toast.*` texts with the
      install window `{from}`–`{to}` from code; `Telegram: answer unknown` reads `toast.unknown`.
    - Verdict prompt (built 22.10): English, with one last line "Output language: …" (English stated too); quoted issue titles,
      product, add-on and integration names, entity ids, versions, config keys and paths stay verbatim.
      The summary field leaves the prompt, the schema and the validator.
    - `Code: validate verdict` (built 22.10) writes a fallback code (`_fallback: no_verdict | no_blocker`) instead of a text and
      `Code: format telegram` renders it, so no catalogue text sits in a hashed configuration part: fixing a
      translation must not look like a model change to the audit.
    - Storage (built 22.10): a `Language` column in `HassVerdicts` and `HassAudits` and a `language` part in `ConfigParts`; `PromptHash`
      stays the template hash; an empty `Language` means a row from before the change.
    - Drift (built 22.10): a cheap script check (the share of letters in the expected script) sets `_languageDrift` and logs it; no
      paid retry; null between two Latin-script languages.
    - Kept out: plurals (none needed; CLDR suffixes if ever), `Intl` date formatting (full ICU in the n8n image is
      unverified; date patterns stay in the catalogue).
    Evidence: the catalogue (98 keys); WF5 `49f934ad` (mock runs 7255–7257); WF4 `e6a7a5fd` (mock
    runs 7259, 7260); WF2 `6318b473` and WF3 `1035b234` (mock runs 7275–7278); WF2 `096dc86c` and
    WF5 `e3f7e5d0` (mock runs 7291, 7293, 7294).
81. **Hardware of the system in the verdict.** `decided` · 21.10.2026
    Context: the HAOS 18.2 → 18.3 verdict (run 7050, 20.10) guessed "a Raspberry Pi" from integration names: the
    signals carried no machine facts, and prompt rule 9 judged os issues by `loaded_components`, while they concern
    boards, kernel drivers and attached devices.
    Decision (owner): Supervisor's `os`, `host`, `hardware` and `network` info once per run plus a hand-kept note of
    what it cannot see (UPS HAT, NVMe adapter), as `system_hardware` for every class (the Zigbee coordinator matters to
    Zigbee2MQTT); a whitelist — no serial, host name, address, MAC or SSID. Rule 9 sends board, driver and device
    issues of os updates to it; rule 12: a hardware issue applies only if that hardware is present, the match is
    named, absent or disabled hardware is dismissed.
    Consequences: every `SignalsHash` and the `ConfigHash` changed once; every WF2 execution carries ~74 KB more
    (CLAUDE.md rule 3). Follow-ups: §8 items 77–79.
    Evidence: probe run 7137, mock run 7140, `0773d076`.
93. **The version an installation runs.** `decided` · 09.12.2026
    Context: an update replaces the workflows that changed since the version an installation runs
    ([`deploy.md`](deploy.md), "Update to a new version"), and nothing told which version that is. An import gives
    the workflow a new `versionId`, takes the nodes, the connections, the tags and the name of the file, and not its
    settings; a setting of n8n describes the instance and stays as it was when a workflow is replaced.
    Decision (owner, by form): a sticky note in each workflow, «HASS Update Agent · <date>», with the date of the
    newest row of §9 that names that workflow; a contract test holds the note to §9. The note comes with the import and
    shows on the canvas, so each workflow tells its own version. Built as the first change of the public repository.
    Until then the guide asks to write down the date of the newest row of §9 in the files imported (step 5).
    Not chosen: a setting in `env_vars_list` (typed by hand, wrong after a forgotten update); a release with a tag for
    every row of §9 (a step outside the repository for every change); only the date of §9 (lost when not written
    down).

---

## 8. Open questions

Technical items: to check or fix, no owner decision needed (some name a step of the owner).

5. **Gate dead end: `waiting` with an empty `AnalyzedAt`.** `closed` · 17.09.2026 — the only writer of `waiting`,
   `Table: write verdict`, always writes `AnalyzedAt`.
6. **`callback_data` started with `==`.** `closed` · 17.09.2026 — fixed in `afe75401`; live run 3037 sent
   `2925:install`.
7. **WF2 had no Error Workflow.** `closed` · 17.09.2026 — Global Error Handler assigned (`afe75401`).
8. **HACS: `Slug` is empty.** `closed` · 21.12.2026 — the repository comes from `release_url`: every HACS verdict so
   far resolved it there and found the release and the issues.
   Context: `Code: build rows` fills `Slug` for add-ons only, so the "`Slug` of the form `owner/repo`" branch of
   `Code: resolve repo` never fires for HACS; the repository comes only from `release_url`. That branch stays unused;
   see items 24, 74.
   Evidence: rows 2990 and 3011 (Sonoff LAN 3.13.2 and 3.13.3, a release URL without `/tag/`) and 3029 (Alarmo
   1.10.20): `Slug` empty, `repo_source: release_url`, `release_found: true`, the issue search answered.
9. **Upstream not on GitHub** (Plex). `open` · 11.09.2026
   Context: `upstream_repos` is empty, so the wrapper rule does not fire.
   Consequences: partly covered by the prompt rule on `confidence ≤ medium`, which the detector
   `bundled_bump_unverified` enforces since the model ignored it (plex `install` / `high`, run 2971).
10. **Unstable `affected_components` and risk.** `open` · 16.09.2026
    Context: on unchanged signals the components and the risk estimate drift (§5).
    Decision: candidate — Thinking Mode.
    Consequences: measurable since 16.09 (equal `SignalsHash`, different verdict); the audit counts a flip only on the
    same `ConfigHash`, and a change of risk or confidence alone belongs to this item.
    Evidence: plex 4.1.1 on one `SignalsHash`: `high` in run 2971, `medium` in 2982 and 3037 — across a validator
    change, so not attributable.
11. **Discourse API of the HA forum as an agent tool.** `open` · 11.09.2026
    Context: `community.home-assistant.io/search.json?q=` is free; not tested.
12. **`release_notes_text` length off by escaping.** `closed` · 22.12.2026 — the 97 characters were the marker of the
    cut, added behind the limit, not escaping; the marker counts against the limit now, so a single release that is
    cut keeps it (WF2 `786ea132`).
13. **`<blockquote expandable>` on older clients.** `closed` · 21.12.2026 — not reproducible: the Telegram clients
    that read the agent's messages update themselves and are newer than the quote.
    Context: it came with Bot API 7.4 (May 2024); an older client shows a plain quote, so the text is there in full
    either way. The verdicts (`card.why`, `card.manual`) and the alerts of Global Error Handler use it.
14. **Rows of entities that left HA were never closed.** `closed` · 16.09.2026 — WF1 closes them as `gone`, with a
    per-class liveness guard and a minimum of 10 tracked entities (`9d991c51`).
15. **Validator gaps.** `closed` · 16.09.2026 — `blocker` ≤ 200 characters and `reasons` ≤ 6 enforced, non-URL
    `sources` recorded, off-domain hosts shown with 🌐.
16. **Tool repository not enforced in the node.** `closed` · 21.12.2026 — enforced: both search tools keep a search
    in the first `repo:` of the query, and a wrong but well-formed `repo:` is the tool-misuse detector's.
    Decision: a query without `repo:` is pinned to an empty repository by the node expression (16.09), the whole query
    is scoped `is:issue repo:X (rest)` (item 36) with the rest's parentheses dropped (item 95), a call without query
    or qualifier is rejected (item 28).
    Consequences: a wrong but well-formed `repo:` is still allowed and caught only afterwards by the tool-misuse
    detector, which since item 95 also checks the repository of every result. The node cannot check the repository
    itself: a tool sub-node does not see the row (§6.7).
    Evidence: the `q` expression of `github_search_issues` and `github_search_upstream` and
    `tests/hass-updates-2/tool-guard.test.js` (the scope, `OR`, parentheses, a missing qualifier);
    `tests/hass-updates-2/detectors.test.js` (a search without `repo:` or in the wrong repository is flagged).
17. **Time zone not pinned.** `closed` · 17.09.2026 — WF1 (16.09) and WF2 (17.09) pin the time zone.
18. **Stale "Core included" comment in `Code: build rows`.** `closed` · 16.09.2026 — fixed.
19. **`SemverDelta = same` for a real revision bump.** `closed` · 22.12.2026 — new value `revision`: the first three
    numbers are the same (a packaging revision, a fourth number, the release of an installed prerelease); never the
    shortcut (WF1 `a39d6956`).
20. **`os` delta one level too high.** `closed` · 22.12.2026 — the HAOS minor is a `patch`, as in the release line
    (WF1 `a39d6956`).
21. **`resolved_externally` mixed two cases.** `closed` · 26.09.2026 — a Skip in the HA UI (`off`, `skipped_version`
    set) closes the row as the new terminal status `skipped_externally`, not `skipped`, which blocks the pair: an
    undone skip would never come back (`5c380080`, mock run 3853).
22. **Slug from `entity_picture` was fragile.** `closed` · 26.09.2026 — the classify template also returns
    `[entity, slug]` from the device registry, `entity_picture` is the fallback (`cd0bd2c1`; mock run 3849).
23. **Two HA calls where one would do.** `open` · 16.09.2026
    Context: one template over `states.update` could return classes and attributes, removing the node-order and
    Execute Once dependency behind the incident of 01.09 (§3). Optional refactor.
24. **HACS `Slug` as `owner/repo`.** `postponed` · 16.09.2026
    Context: taken from `release_url`, it would feed the untested branch of `Code: resolve repo` (item 8).
    Decision: deferred until WF2 is worked on.
25. **Raw Jinja in `HTTP POST: HA classify entities`.** `closed` · 22.12.2026 — accepted: the bodies stay plain JSON;
    `tests/contracts/lint.test.js` checks that both template calls (WF1, WF0) are no n8n expression.
26. **Downgrades are not recognised.** `closed` · 22.12.2026 — a lower number is `unknown`, so it never takes the
    shortcut (WF1 `a39d6956`). No value for a step back: HA turns an update entity on only when the version is higher
    or not comparable, so a label fired only on hashes, dates with hyphens and prerelease suffixes.
27. **Auto-updated add-ons are noise.** `open` · 16.09.2026
    Context: 9 of 20 `hassio` entities update themselves; WF1 records `AutoUpdate`, and since 16.09 such add-ons are
    excluded from auto-install.
    Consequences: open whether the gate should skip them — they still cost a model call.
28. **Search guard fallback.** `closed` · 30.09.2026 — a call with `{}` (run 3877) now logs GitHub's 422 as an error
    with `results: null`, and the tool descriptions say it is rejected; not an empty list, which would read as
    "searched, nothing found" (`bbf0e7e3`, mock run 4402).
29. **`HassVerdicts` grows without export.** `closed` · 25.09.2026 — no export (owner): the Data Tables are the store
    and the HA backup keeps them; about 3 MB a year.
30. **`PromptHash` covered only the system prompt.** `closed` · 25.09.2026 — one configuration hash over prompt, user
    message, tool descriptions, parser schema and validator code: `ConfigParts` / `ConfigHash` / `ConfigText`
    (`b32f9b1e`; baseline `146cca382bbee4` in live run 3748).
31. **`BackupSlug` is never found.** `closed` · 26.09.2026 — not needed (owner): Supervisor answers `GET /backups` with
    403 for role `default`; HA makes the pre-install backup itself and automatic backups run on a schedule.
32. **Stale Verifier comment in WF1.** `closed` · 26.09.2026 — the comment at `STUCK_BUSY_HOURS` in `Code: diff rows`
    fixed (`5c380080`).
33. **A stopped add-on after an install.** `closed` · 27.09.2026 — such rows do reach WF4 (the owner can override
    `wait`); not running before and after → `done` / `ok_not_running`, running before but not after → `failed` after
    20 minutes (`1c2068d6`).
34. **Official add-ons have no GitHub releases.** `closed` · 25.09.2026 — the `core_*` add-ons live in the
    `home-assistant/addons` monorepo, so each had `DataComplete = false` (Mosquitto 7.1.1 got `wait` for that alone);
    without a release the notes come from the add-on folder's `CHANGELOG.md` (`a306801e`, mock run 3758).
35. **`_shortcut` has never been true.** `open` · 25.09.2026
    Context: 12 of 12 log rows up to 25.09 (plex: one post-release issue; `core_*` add-ons: no release); `AutoAllowed`
    was true once, in run 2971, before the strict matrix.
    Consequences: phase 4 in its current form would never install anything (§7 item 38).
36. **`OR` in a search query escaped `repo:`.** `closed` · 25.09.2026 — run 3143 got 20 unrelated issues per query;
    queries go out as `is:issue repo:X (rest)`, which finds 8 issues where the old form found 25 057 (`c852a931`;
    live run 3748 stayed in `home-assistant/addons`).
37. **Buttons under a `wait` verdict did nothing.** `closed` · 25.09.2026 — WF3 accepts `waiting` rows: the owner can
    override a `wait` (`ba8e0a06`, mock run 3756).
39. **A stuck auto-update of n8n never reaches review.** `open` · 25.09.2026
    Context: [`architecture.md`](architecture.md) §6 says a hanging auto-update ages out into Telegram, but n8n
    releases almost daily and every new target restarts the 2-day version clock.
    Consequences: theoretical so far — Supervisor installs n8n in steps of 5–6 days. Low priority; candidate: a
    line-age exception for rows with `AutoUpdate = true`.

Items 40–45 were gathered on 26.09 from notes made in passing.

40. **An `approved` row of a class WF4 did not install hung.** `closed` · 30.09.2026 — WF4 installs core; the Install button on
    `os`, `supervisor` or `hacs` is not written, WF3 answers "install by hand" and keeps skip and snooze (WF4
    `4d0437ef`, WF3 `dfde17a5`). Owner decision 30.09: core now, OS next (item 72), HACS later (item 74).
41. **Live presses on the button paths of 25.09 never tested.** `closed` · 21.12.2026 — the verdict buttons on
    `waiting` rows ran live: «+7 days» under a `wait` verdict on 12 rows since 27.09; «💥 Problem» was never pressed
    and stays checked by mock run 3756 only.
    Context: the verdict buttons on `waiting` rows and the Problem button under an "installed" message ran only in mock runs
    3756 / 3757.
    Consequences: a live press changes a real row — agree the row and the revert with the owner first.
    Evidence: rows 2950, 2956, 2958, 2975, 2991, 3009, 3014, 3016, 3023, 3025, 3029 and 3033 — a `wait` verdict
    (`waiting`), then `discovered` with a `SnoozeUntil` seven days after the press; only WF3 `Table: write decision`
    writes `SnoozeUntil`, compare-and-set from `waiting`. No `waiting` row was approved or skipped, and no row carries
    `VerifyResult = problem`. WF3 keeps no successful execution (`saveDataSuccessExecution: none`): the table is
    the record.
42. **Compare-and-set against the real table is not verified by mocks.** `closed` · 21.12.2026 — not reproducible:
    no write is known to have missed, and a miss would leave no record.
    Context: pinned Data Table nodes do not evaluate their filter, so every mock run skips the `id` + expected `Status`
    condition. Live writes went through without a mismatch; a write that should miss has not happened yet.
    Evidence: no live status write is known to have missed up to 21.12: the verdicts of WF2, the presses of WF3, the
    installs of WF4 (20 rows `done` since 22.09) all reached their status. The writers of one row rarely run at the
    same moment: WF1 at 21:00, done within seconds, WF2 at 21:30, WF4 every 20 minutes counted from the start of its
    trigger, WF3 on a press, after reading the row. WF3 and WF4 keep no successful execution, and WF3 rereads the row
    after its write and corrects a lost press in the chat (item 87). An empty result of the update node is covered by
    mock runs 3041 (WF3) and 3324 (WF4).
43. **A write that matches no row was never seen live.** `closed` · 21.12.2026 — not reproducible, as item 42.
    Context: WF1 closes the row between the read and the compare-and-set write of WF2, WF3 or WF4.
    Evidence: checked by a mock only for WF4 (run 3324: nothing is sent) and WF3 (run 3041: the write matched no
    row).
44. **Canary.** `postponed` · 30.09.2026
    Context: re-run recorded cases through the real agent before a prompt, model, tool or validator change is
    published (decided 16.09, deferred 17.09; not part of the audit).
    Decision: postponed by the owner; prompt changes stay checked by one paid call (run 4403). A build in WF2 was
    rejected by the adversarial senior: no regression so far would have been caught by it, its worst case is silent (a
    production row routed to the canary branch), three cases have a known truth (none a `wait`), and recorded signals
    go stale in about two weeks.
    Consequences: the smallest version needs no n8n change — cases as files in git with the expected verdict and the
    `signals` part hash, `test_workflow` with `Code: build signals` pinned and the agent live, two mismatches of two
    make a finding; never 21:00–22:30 (the GitHub search limit is shared with the nightly run).
45. **Exports of WF1 of 26.09 were assembled, not downloaded.** `closed` · 21.12.2026 — a full read of WF1 matches
    git: `normalize-export.js --check --public` is in sync on `4f387486`.
    Context: MCP returned the workflow inline, so the exports of `cd0bd2c1` and `5c380080` are the previous export plus
    the `get_workflow_versions_diff` values. Run `normalize-export.js --check` at the next full export.
    Evidence: `get_workflow_details` still returns WF1 inline; the response, written to a file as returned, is the raw
    file of the check.

Items 46–61 come from the design and test review of 26.09 (reviewer in brackets): 46–51 real (seen already or bound to
happen), 52–61 real but rare — fix when cheap. What was not pursued is §6.9.

46. **Only WF1 reported that it is alive.** `closed` · 26.09.2026 — WF2 and WF4 write their own `input_datetime`
    helpers, checked by one HA automation (WF1 / WF2 silent over 26 hours, WF4 over 1 hour); WF2 checks the WF3
    webhook daily. Derived counters in WF1 were not taken: they duplicate the WF2 gate and fire a day later (WF2
    `208e1144`, WF4 `303b6ad7`).
47. **An expired GitHub token turned every verdict into `wait`, silently.** `closed` · 26.09.2026 —
    `HTTP GET: GitHub rate limit` at the start of WF2 stops the run on a rejected token (`208e1144`).
48. **The docs drifted from the published workflows.** `closed` · 27.09.2026 — the reference docs name no versions,
    draft labels or test counts, `tests/contracts/docs.test.js` keeps it so, and this file holds the timeline.
49. **No contract tests between workflows and no CI.** `closed` · 27.09.2026 — `tests/contracts/` and a GitHub Action
    on every pull request and `main`.
50. **The Global Error Handler did not retry.** `closed` · 27.09.2026 — `Send a text message` retries 3 times, 5 s
    apart, n8n's maximum wait (`07bbe7ae`).
51. **The changes published 25–26.09 ran only pinned.** `closed` · 30.09.2026 — checked live: WF1 run 4317 closed four
    rows through `Table: mark resolved`, WF3 run 4330 wrote `approved`, rows 2950 and 2958 carry a `SnoozeUntil`; WF4
    `Telegram: send done` cannot be read back (successful WF4 runs are not saved), the row ended `done` / `ok`.
52. **A reported problem or a failed install is forgotten when the version comes back.** `closed` · 22.12.2026 — the
    signal `previous_outcomes` names the earlier `done` and `failed` rows of the pair; after a failure or a reported
    problem an `install` becomes `wait` with confidence `low`, the owner can still press «Install» (WF2 `786ea132`).
53. **WF4 failed an install that was still running.** `closed` · 30.09.2026 — the timeout waits while HA reports
    `in_progress` or cannot be asked; 90 minutes for core, 4 hours at most (`4d0437ef`).
54. **WF4 head-of-line blocking.** `closed` · 22.12.2026 — `Code: plan run` passes on every approved row that may go,
    `Code: check install` installs the first one HA still offers; a running install of a candidate stops the run for
    240 minutes at most, core waits behind an approved HACS row and the OS with it (WF4 `b5d166f7`).
55. **A verdict that was not obtained keeps dead buttons and retries every night.** `closed` · 22.12.2026 — the card
    goes without buttons (`IF: verdict valid` → `Telegram: send no verdict`); the row is still analysed every run, and
    from the third failure in a row the run ends red, so the alert chat hears of it (WF2 `786ea132`).
56. **An Install press could not be taken back.** `closed` · 30.09.2026 — after an Install press the message keeps one button,
    Cancel, which returns the row to the status of its verdict (WF3 `dfde17a5`).
57. **"7 days" is 8.** `closed` · 22.12.2026 — the gate counts calendar days in the time zone of n8n (WF2 `786ea132`).
58. **A source ending in `"` breaks the message.** `closed` · 22.12.2026 — punctuation after a cited URL is cut and
    `"` is escaped in the `href` (WF2 `786ea132`).
59. **The `ConfigText` marker is set before the insert.** `closed` · 22.12.2026 — `Code: note log failure` clears the
    marks, so the next run logs the texts again (WF2 `786ea132`).
60. **`awaiting_approval` never expires.** `closed` · 22.12.2026 — analysed again 14 days after `AnalyzedAt`; the
    buttons of the older card keep acting on the row, as under `waiting` (WF2 `786ea132`).
61. **Dead code and stale comments.** `closed` · 22.12.2026 — the unused fields and the stale comments are gone (WF2
    `786ea132`, WF4 `b5d166f7`). Left: `Code: read addon info` (WF2 and WF4, one code) still passes `changelog` and
    `version_latest`, which nobody reads.
62. **Core never got `install` while its notes were truncated.** `closed` · 29.09.2026 — found by the first audit:
    link-reference lines (~60% of a core patch) are dropped, core notes filtered to the loaded integrations, limit
    12 000 (`ace3f593`).
63. **Skipped releases: the notes in between were missing.** `closed` · 29.09.2026 — found by the first audit (nginx
    2.1.0 → 4.0.3); now every skipped release's notes, for core the blog post of the target's minor, one minor per
    verdict (§6.13) (`ace3f593`).
64. **Glances in `error` since before its update.** `closed` · 30.09.2026 — after the host restarts of the core update
    the add-on was `started`; 0.23.1 got `install`, WF4 installed it and verified `ok` with the first live log check.
65. **Issues already present in the installed version held back a patch.** `closed` · 30.09.2026 — hard rule 11: such
    an issue is no reason for `wait`, a fix for it is a reason for `install`; it judges by issue titles, the tools
    return no bodies (`bbf0e7e3`; paid run 4403: Mosquitto 7.1.1 `install`).
66. **Checkpoint of the audit.** `decided` · 27.09.2026
    Context: the adversarial senior advised starting the audit without the model; the owner kept the model (§6.10).
    Decision: after three production digests (1.10, 1.11, 1.12), if no new finding has led to a change, switch the
    model off at `IF: cases found` and keep the facts digest.
67. **The add-on log after an install was not read.** `closed` · 29.09.2026 — the verify branch reads the log of the
    new container through the HA core proxy (Supervisor refuses role `default`), counts error lines by log format and
    shows new ones as ⚠️; `Status` and `VerifyResult` stay — advice, no rollback (`7df9c46f`; probe runs 4291,
    4292, 4297). Alternatives: §6.11.
68. **The audit does not read the log check.** `open` · 29.09.2026
    Context: `Code: build audit facts` (WF5) knows `Status` and `VerifyResult` only, not the `log:` value of `Error`.
    Decision: candidate — case keys `log_check`, `log_new`, `log_repeated` with a legend entry and a tally; a prompt
    note that the owner sees the ⚠️ before any «💥» press, so a press after a warning is not independent evidence; a
    producer/consumer test in `tests/contracts/`. About three add-on installs a month: case reading. (architect)
69. **Nginx Proxy Manager logs real errors every day.** `open` · 29.09.2026
    Context: logrotate `unknown user 'npm'` every morning, and at a host start `nginx: [emerg] host not found in
    upstream` for n8n until it is up (probe run 4297).
    Decision: not a pipeline issue; the owner's step — the add-on's logrotate config, and whether the proxy host for
    n8n should wait for it. They show as ⚠️ after an NPM install only if new inside the check window.
70. **The core path of the release notes has not run live.** `closed` · 21.12.2026 — ran live from the first core row
    on: the model got the backward-incompatible changes of the target's minor from the blog post and the patch notes of
    the minor, filtered to the loaded integrations.
    Context: the first production run with the new notes (4322) had one add-on row; the blog post of the target's minor
    and the patch lines filtered by `loaded_components` ran only in tests and mock run 4270.
    Decision: check the first core row — 2026.9.5 or 2026.10.1 (an `x.y.0` is never offered). (e2e)
    Evidence: row 2984 (2026.9.4 → 2026.10.1, analysed 15.10): `release_notes_versions` names the blog post of
    2026.10.0 and the notes of 2026.10.1 (`patch notes, integrations loaded here`); 18 blocks of integrations not
    loaded are named, not shown; three of the reasons cite the post (MQTT, Telegram bot, authentication). Every core
    verdict since carries the same parts (rows 3016, 3020, 3030 with a minor, 2991, 3003, 3023, 3033 patches only);
    row 3030 (2026.11.2 → 2026.12.1) leaves out 2026.11.3, a patch outside the target's minor.
71. **Glances always loses `high`.** `open` · 30.09.2026
    Context: its notes bump the bundled Glances (`Update glances to v4.5.7`) without a link to the upstream project, so
    `upstream_repos` is empty and `bundled_bump_unverified` caps the confidence at `medium` (run 4322); one such line
    anywhere in the skipped releases is enough.
    Decision: correct by the rule; the cost is no auto-install for this add-on. Candidate: a static upstream for
    add-ons whose notes never link it (`hassio-addons/app-glances` → `nicolargo/glances`).
72. **OS through the Installer — the next step after core.** `closed` · 05.11.2026 — built: WF4 installs `os`, and the
    owner reboots the host with «🔄 Reboot».
    Context: owner decision 30.09 — core now, OS next. The update does not reboot the host: Supervisor writes the image
    to the other slot, sets `version_pending` and asks for a reboot; the entity goes `off` with the target while the
    old OS runs, so today's verify would say `done` (probe run 4416).
    Decision: WF4 would reboot the host itself (a second action the owner has not approved) and verify the booted slot
    through `http://supervisor/os/info`; never core and os on one day.
    Consequences: a host that does not come back takes n8n with it and Telegram stays silent, so an alert that does not
    depend on n8n comes first (adversarial senior). Preconditions: one clean live core install (item 82), the reboot
    decision, that alert.
    Outcome (owner, 05.11): on 29.10 the owner pressed «Install» under OS 18.4 (WF3 run 8320) and got only the toast
    "installed by hand"; he expects «Install» to install. Decisions in the form of 05.11: the reboot comes from a
    button, not from WF4 itself; core and OS are never installed within a day of each other; under `supervisor` and
    `hacs` the first button says «🖐 By hand» (removing it would need another send node: `Telegram: send verdict`
    always draws three); a host that does not come back is an outside watchdog's, and the host reboots
    only on his press. Built: the status `awaiting_reboot` (busy and not stuck for WF1, the lock for WF4, open for WF5);
    WF4 `Code: read os info` (`/os/info`, `/host/info`), the OS path of `Code: check verify`, `IF: reboot message` →
    `Telegram: send reboot`, the day between core and OS in `Code: plan run` and `Table: get busy rows`; WF3 the action
    `reboot`, `IF: reboot press` → `HTTP POST: HA host reboot` (`hassio.host_reboot`) → `Code: check reboot`; WF2
    «By hand»; the new texts in `Code: pick locale` (WF0, WF2–WF5). Item 82 was met by then.
    Evidence: probe run 9835 (an admin action of HA called through the Supervisor proxy reaches the Supervisor;
    `boot_timestamp` in microseconds; 18.4 installed by hand that day, 18.2 left in the other slot); mock runs
    9837–9839 (WF4) and 9840, 9841 (WF3). The first OS install with the press is the live test (18.5.rc1 out 03.11).
73. **The core log after a core update is not read.** `open` · 30.09.2026
    Context: the integration check sees only an integration that did not load at all; a custom integration whose
    setup fails logs `ERROR (MainThread) [homeassistant.setup] Setup failed for custom integration …`.
    Decision: candidate — the log check of item 67 for core rows: the core journal reads the same way
    (`/api/hassio/core/logs`, probe run 4416), with the same start marker. (adversarial senior)
74. **HACS through the Installer.** `closed` · 12.11.2026 — built: WF4 installs `hacs`, and the owner restarts HA
    with «🔄 Restart HA».
    Context: `update.install` works, but the entity shows the new version once the files are downloaded, an
    integration runs the new code only after an HA restart, and there is no backup.
    Decision: an honest `done` is installed + HA restarted after `InstalledAt` + the domain loaded. It needs the
    repository category and domain in the row (the device `model` of the update entity is the category; items 8, 24)
    and the owner's decision whether WF4 may restart HA. Phase 5.
    Outcome (owner, 09.11): on 06.11 the owner pressed «🖐 By hand» under the Sonoff LAN v3.13.3 verdict (row 3011, WF3
    run 10131), got "installed by hand" and then skipped the row (run 10132): he read the missing «Install» as a fault.
    Decisions in the form of 09.11: WF4 installs `hacs`, `supervisor` keeps «🖐 By hand»; HA restarts from a button,
    «🔄 Restart HA», as the host reboots for an OS, never from WF4 itself; a card or a theme needs no restart; no day
    between HACS and core / OS, one install at a time. Built: WF4 `Code: read hacs info` (the category from the model of
    the device, the start of HA from the oldest `last_changed` of all states, the config entries), the HACS path of
    `Code: check verify` on the status `awaiting_reboot`, the HACS texts of `Code: build message`; WF3 `_class` in
    `Code: plan decision`, `IF: host reboot` → `HTTP POST: HA core restart` (`homeassistant.restart`), the answer, the
    label and the refusal by class; WF2 «Install» under `hacs`; new texts in `Code: pick locale` (WF0, WF2–WF5). Instead
    of "the domain loaded" the check after the restart lists the config entries that did not set up, so neither the
    domain nor the category is kept in the row: WF2 gives HACS rows no `loaded_components` (rule 9 of its prompt), and
    the owner kept the prompt as it is (12.11).
    Evidence: probe runs 10772 (the category: Sonoff LAN, Alarmo → `integration`, cards → `plugin`, themes → `theme`,
    none for HACS itself; `supported_features` 23 on every HACS entity), 10773 (42 config entries through the
    Supervisor proxy, none failed), 10776 (the start of HA, 15:09:10 UTC after a restart; the code as a whole); mock
    runs 11458, 11459 (WF4) and 11460–11463 (WF3). The first HACS install with the press is the live test.
75. **The Supervisor issue `no_current_backup` is not a pipeline check.** `open` · 30.09.2026
    Context: `resolution/info` can report `no_current_backup` and suggest `create_full_backup`; the pipeline leaves
    backups to HA (item 31).
    Decision: not a pipeline issue; the owner's step — check that the automatic backups are full and recent. A core
    install asks HA for a backup of its own either way.
76. **The WF3 export of 30.09 was assembled, not downloaded.** `closed` · 23.10.2026 — the export of 23.10 came as
    a file: against the assembled one only the key order and the new `Code: pick locale` differ.
    Context: as in item 45, the export is the local draft with the new `versionId`, the edits read back with
    `get_workflow_versions_diff` (mock runs 4419–4421). Check with `normalize-export.js --check` at the next export
    that comes as a file.
77. **The first live verdict with `system_hardware`.** `closed` · 21.12.2026 — the OS verdict of 29.10 (18.2 → 18.4)
    named the matching hardware and dismissed the absent; 18.3 was superseded before a verdict with the signal.
    Context: since `0773d076` (§7 item 81) only mock run 7140 used the signal.
    Decision: check that the model names the matching hardware and dismisses the absent one (on 18.3: #5098 matches
    board and storage, #5094 is dismissed for the disabled `wlan0`) and that no `Dismissed:` entry still argues from
    integration names. (e2e)
    Consequences: the rows analysed on 20.10 are snoozed until 27.10; unless a new update comes in, the first such
    verdict is the run of 28.10.
    Evidence: row 3005 (18.4): the board, the NVMe system disk and the wired interface named; a Wi-Fi issue dismissed
    for the disabled `wlan0`, issues of x86-64, of virtual machines and of a Z-Wave stick dismissed as absent hardware,
    the Bluetooth fix for another USB id held neutral. Row 3014 (18.5, 13.12) ties four issues to the board, the wired
    interface and the USB stack of the Zigbee stick. No `Dismissed:` entry infers hardware from integration names.
78. **Hand-kept hardware note.** `closed` · 23.10.2026
    Context: the parts the Supervisor cannot see — the UPS HAT, its battery, the NVMe adapter — are in
    `HASS_UPDATES_HARDWARE_NOTE` of the add-on environment since 23.10 (`43f9cea3`), in `Code: build signals`
    before. What to write and when to update it: [`wf2-evaluator.md`](wf2-evaluator.md) §5, "The hardware note".
    A part missing from it reads as absent to prompt rule 12.
    Decision (owner, 23.10): WF2 compares what the Supervisor reports with the last production run and sends one
    message to the owner chat when it changes (`Code: check hardware`, [`wf2-evaluator.md`](wf2-evaluator.md) §2),
    the moment invisible parts usually change too; a part added while nothing visible changes stays the owner's to
    remember.
    Evidence: mock run 7408.
79. **OS notes by board.** `open` · 21.10.2026
    Context: the notes of an OS release are grouped by board (Raspberry Pi, Yellow, Green, OVA, generic x86-64, …).
    Decision: candidate — with `system_hardware.board` known, `Code: build signals` keeps only the general part and
    this board's section, as core notes are filtered to the loaded integrations.
82. **The first live core install is untested.** `closed` · 05.11.2026 — core installed live twice: 2026.10.1 on
    16.10 (row 2984) and 2026.10.4 on 28.10 (row 3003), both `done` / `ok` with the integration check (`history_stats`
    missing on 28.10, for reference).
    Context: WF4 installs core since 30.09 (item 40); mock runs 4417 and 4418 cannot reproduce an HA restart.
    Decision: the first core row is the test — a manual run of WF4 at a chosen minute (manual runs are saved,
    scheduled successes are not), the owner present.
    Consequences: unknown until then — how the entity reports `in_progress` during the backup and how long the chain
    takes on this machine. A precondition of item 72.
83. **Home on the HA package.** `closed` · 23.10.2026
    Context: the helpers and the silence automation were made by hand in the HA UI on 26.09; since 23.10 they are
    the package `ha/packages/hass_update_agent.yaml`, so a new instance gets them from one file.
    Decision (owner, 23.10): home moves onto the package too, so the second instance gets what runs at home.
    Done 23.10 over SSH on the home instance, without a restart: packages were already
    enabled; copies of `automations.yaml` and `.storage/input_datetime` kept;
    the package in `/config/packages/`, `/core/check` ok; the UI automation deleted (REST), the three UI helpers
    deleted (WebSocket `input_datetime/delete`); `input_datetime.reload` and `automation.reload`; the last stamps
    set back (WF1 22.10 21:00:03, WF2 22.10 21:30:52, WF4 23.10 16:40:39). The automation is now
    `automation.hass_updates_workflows_are_silent` (the UI one was `automation.hass_updates_poller_is_silent`).
    Evidence: the helpers report `editable: false` with their stamps; the template renders empty, and with a 60 s
    limit names "HASS Updates 4 · Install and verify"; WF4 stamped the new helper at 17:00:39; no notification.
84. **HA calls through the Supervisor proxy.** `closed` · 27.10.2026
    Context: 13 HTTP nodes of WF1, WF2 and WF4 called `https://homeassistant:8123` with the admin token `HA (local)`:
    on an instance whose HA serves plain HTTP every call fails, and the deployment guide had to ask for HTTPS on HA.
    Decision (owner, 27.10): 12 of them call `http://supervisor/core/api` with the add-on's `$env.SUPERVISOR_TOKEN`;
    the proxy acts as the admin user Supervisor, so `update.install` passes. The add-on log stays on HA, where the
    proxy answers 403: `HTTP GET: HA addon log` keeps `HA (local)` and takes the base URL from
    `HASS_UPDATES_HA_URL` (default `https://homeassistant:8123`).
    Consequences: the HA logbook shows the agent's service calls (stamps, installs) as the user Supervisor; an
    instance without HTTPS on HA loses only the log check unless it sets `HASS_UPDATES_HA_URL`.
    Evidence: probe 27.10 on the home instance (WebSocket `auth/current_user`: Supervisor, admin; `update.install` on a missing
    entity 200; the add-on log 403), mock runs 7949 (WF2), 7950 (WF1), 7951 (WF4); `lint.test.js`.
85. **Add-on options in executions; no `URL` in the Code node.** `closed` · 27.10.2026
    Context: the first run of HASS Updates 0 · Setup check (7962) showed two faults. `/addons/self/info` returns the
    add-on's `options` — for n8n `env_vars_list` with every token and password — and n8n kept the whole answer of
    the HTTP Request node in the execution. WF2 and WF4 call `/addons/<slug>/info` the same way and keep those answers
    too (kept runs: 7050 Zigbee2MQTT, 7182 Mosquitto, 7715 Plex, 7848 Glances; WF4 keeps only its pinned mock runs);
    the `options` of another add-on come empty, see Evidence. And the Code node sandbox has no `URL` class:
    `new URL()` threw, so the setup check failed `WEBHOOK_URL` falsely, and WF2's `hostOf()` returned null — the
    off-domain detector never fired and the card labelled source links "link".
    Decision (owner, 27.10): the setup check no longer asks the Supervisor about itself and tries the log access on
    the HA core log (`e6fa435c`); WF0 and WF2 read hosts with a pattern (WF2 `bda0c41d`); WF2 and WF4 read the add-on
    info in `Code: read addon info` (`this.helpers.httpRequest`; WF2 `2d8f7fae`, WF4 `a8d3dba6`), which passes on
    only the seven fields they use —
    the Supervisor store API has no `options` but lacks `state`, `auto_update` and `changelog`. The test harness
    runs code in a vm context with the globals of the task runner; the lint bans `URL`, `URLSearchParams`, `fetch`,
    `structuredClone`, `crypto` in Code nodes and HTTP Request calls to `/addons/`.
    Closed: published 27.10 (WF2 `2d8f7fae`, WF4 `a8d3dba6`). The runs with those answers (7962, 7050,
    7182, 7715, 7848) are left to the 14-day pruning of n8n, the last by 10.11 (owner, 27.10).
    Evidence: runs 7962, 7971 (setup check 21 of 21), 7972 (WF2 mock: `_offDomain` and the card), 7976 and 7977
    (WF2 and WF4 mocks: `Code: read addon info` called the Supervisor for Glances and passed on the seven fields,
    no `contextData`; the core row got `{ error }` without a call); the task runner
    source on the home instance (n8n 2.45.3: `getNativeVariables`, `EXPOSED_RPC_METHODS` with `helpers.httpRequest`);
    `/addons/core_mosquitto/info` with an `options` key and `/store/addons/core_mosquitto/info` without one, called
    as n8n. Corrected 14.12: since 2026.07.0 the Supervisor leaves that key empty when an add-on of role `default`
    asks about another one (Supervisor `api/apps.py`): for such a role only its own info carries options, which still
    covers the row of n8n itself.
86. **Public-readiness review.** `closed` · 09.12.2026 — built: the fifteen fixes in the workflows, the guide and the
    HA package; a second instance runs from the public files, set up by the guide alone.
    Context: four reviewers (solution architect, sceptical senior, n8n, security and clean install) read WF0–WF5,
    Global Error Handler and the docs against the public repository, a deployment by hand on a clean instance and
    unattended runs; a committee of three checked every finding against the repository: 33 findings, 18 after
    merging, 15 confirmed.
    Decision (owner, 28.10), gap → fix:
    - (1) the guide put all of n8n on the internet → the proxy passes only `/webhook/` to the add-on's port 8081, so
      the editor stays inside HA (ingress) for the internet, 2FA; WF0 warns about a public editor.
    - (2) the Telegram Trigger's secret token is the workflow id and the node id, both in the export, and WF3 writes
      before it answers → WF3 answers the press first and writes after: Telegram rejects a forged query id.
    - (3) WF5 reads its documents from one fixed repository → `HASS_UPDATES_DOCS_REPO`, default
      `brusini/hass-update-agent`;
      WF0 checks the read.
    - (4) the exports carry the ids of the instance they come from → exports without the ids of an
      instance (`normalize-export.js --public`).
    - (5) a group as the update chat lets every member press → WF0 fails a group chat id, the guide asks for a
      personal chat (owner; the committee preferred checking `from.id` in WF3 as well).
    - (6) the webhook checks do not match the URL to the instance → WF0 and WF2 require `WEBHOOK_URL` + `webhook/`,
      WF0 compares the bot; the guide: one bot per instance.
    - (7) through the Supervisor proxy a dropped install call answers 502 → WF4 `Code: install result` counts
      502/503/504 as a dropped connection, every class.
    - (8) nothing checks the time zone of n8n → WF0 compares it with HA's.
    - (9) WF0 says presses arrive before any did → a Test button in the WF0 report, answered by WF3 without a write.
    - (10) no upgrade procedure → a guide section: replace each workflow's content in place; §9 names new settings and
      columns.
    - (11) nothing tests the alert path of a new instance → WF0 fires a synthetic error into Global Error Handler
      through an Execute Workflow Trigger.
    - (12) the silence alarm shows only in the HA UI → an optional push through a notify action; an external
      heartbeat later, with item 72.
    - (13) the GitHub token expires after the default 30 days → the guide sets the longest expiry and lists
      `Bad credentials`; WF0 warns before the expiry.
    - (14) no README and LICENSE → both before the repository is public, Apache-2.0 (owner).
    - (15) the silence notification was never dismissed → the automation dismisses it.
    Not pursued (committee): Global Error Handler failing on trigger errors (with (11)), an n8n version line in the
    guide (next guide edit), the HA state dump in executions (item 23).
    Consequences: the first pull request does the files — (1), (5), (6) and (13) in the guide, (10), (12), (14), (15), and §6.9; the
    home runs the new package since 29.10.
    The second does the workflows of (1), (3), (5), (6), (8), (9), (11) and (13): WF0 (26 checks), Global Error Handler
    (`Trigger: alert test`, an alert that survives a trigger error), WF5 (`HASS_UPDATES_DOCS_REPO`) and WF2 (`Code: check webhook`). Two findings of live run 8266 went in too: the contents listing of a
    private repository carries download links with a temporary token, kept in the execution, so WF0 reads the git tree
    of the folder instead; and a delivery error within 24 hours fails WF0 and alerts in WF2 only while presses wait,
    since Telegram retries (with nothing pending: a warning in WF0, a log line in WF2). The third does (2) in WF3 and (7) in
    WF4, and adds `normalize-export.js --public` (owner, 30.10:
    no id of an instance in the public repository). The proxy recipe of the guide is tested live since 27.10 (run 8476: `Closed`). Untested then: the upgrade procedure.
    Closed (09.12): a second instance set up from the `--public` files by the guide alone. The alert test (11) and «Test
    the buttons» (9) answer, and the upgrade in place (10), tried on HASS Updates 3 with the file it ran, kept the
    workflow, its settings, the data of the poll and the credential, bound by name. (1) and (6) hold for the webhook
    only: the presses come by poll by default, and the guide keeps the proxy in its Appendix C (item 91). (3) names the
    public repository; until it is open the setup check of a new instance fails the audit documents.
    (4): 732 tests pass on the `--public` exports. The n8n version line stays out of the guide: step 3 installs the app, which brings the
    current n8n.
    Evidence: the add-on's `nginx.conf` read 28.10, the reading corrected 14.12: port 8081 passes `/rest/`, the
    editor's back end with the n8n sign-in, next to the webhook, form, API and MCP paths, so on the home network it is
    reachable without the HA sign-in, which guards ingress only; the package templates rendered on the home instance
    (`/api/template`);
    WF0 mock runs 8263 (26 rows, the editor warning, `$now.zoneName` in the task runner) and 8264 (five
    gaps with their fixes: time zone, documents 404, webhook-test, no workflow selected, two bots); published 29.10,
    live run 8266 and Global Error Handler run 8267; WF2 mock runs 8470 (an error with nothing waiting: no alert) and
    8471 (test address, presses waiting: the alert), WF0 mock runs 8472 (green with the tree and that warning) and 8473
    (presses waiting, no `history.md`: two gaps); WF3 mock runs 8486 (press answered, then written), 8487 (not current:
    answered, no write), 8488 (a real answerCallbackQuery with a made-up query id: Telegram refused it, the run stopped
    before `Table: write decision`); WF4 mock runs 8489 (the proxy's 502: verifying), 8490 (500: failed).

87. **Second review of the public readiness.** `closed` · 09.12.2026 — built: the fixes of WF0, WF2, WF3 and WF4, the
    guide and the tests; a second instance set up by the guide alone confirmed the guide.
    Context: three reviewers read main after these changes (the workflows, the guide, the tests); their main claims
    were checked by hand and 11 mutations run again. All of it worked; 30 findings remained, in five groups:
    - WF3: a press that lost the compare-and-set kept its success answer, and a second press took the buttons away.
    - WF0, WF2: "delivered later" was inferred from nothing waiting, though Telegram gives up after some attempts.
    - WF4: `timedOut` outranked a real HTTP answer, so `500 - …timed out…` went to `verifying` for an hour.
    - The guide: the labels of HA before 2026.2, no `HASS_UPDATES_HA_URL` for a new installation, a split table. Renaming this
      file breaks WF5.
    - The tests: what lies between the nodes is mostly unchecked: 25 of 26 changes to an IF node, 12 of 12 to a Switch
      and 121 of 143 to an edge went unnoticed.
    Decision (owner, 02.11 and 03.11): first the guide, the key parameters, the orphan check and the fixes of WF0, WF2,
    WF3 and WF4; the rest of the tests in a separate pull request.
    WF3 keeps its answer before the write (item 86 (2)): the toast stays optimistic and a message corrects it.
    The 2FA of item 86 (1) was dropped on 03.11 as a feature of the paid plans. That was wrong (corrected 14.12):
    personal two-factor authentication is part of n8n Community, only enforcing it on all users is paid. The guide asks
    for it on the n8n account, which port 8081 exposes to the home network (item 86), and for multi-factor
    authentication on the Home Assistant sign-in. A separate n8n user for the MCP token was not pursued: the Community
    licence has no sharing and no team projects, so such a user would see none of the workflows.
    Consequences: `Code: build reply` draws the keyboard from the status the row has now, read again by `Table: reread
    row` after a write, so the keyboard no longer depends on which press it follows. A write lost to something else
    than the same press gets a reply in the chat (`IF: press lost`, `Telegram: press lost`) with the new text
    `alert.press_lost`, more direct than `toast.stale_race` (owner, 03.11), so `Code: pick locale` changes in WF0 and
    WF2–WF5. An error delivering a press within a day is an alert in
    WF2 and a warning in WF0 that the press may be lost: it happens only when a press was in flight, so it stays rare.
    `history.md` keeps its name
    (owner, 03.11): WF5 and WF0 read it by path.
    The tests (03.11, items 22, 24, 26–30): `tests/n8n-flow.js` runs a workflow from one node onwards — Code nodes
    through the harness, IF and Switch from their conditions, everything outside n8n from pins, branches in canvas
    order — and each workflow has `flow.test.js` for its routes. Contract tests pin the Data Table mappings, what the
    setup check asks, the schedules and the verdict schema against the validator; the templates of the HA package are
    rendered with Jinja2 (CI installs it); the version delta of WF1 has a table of pairs per class; `--check` of
    `normalize-export.js` is tested field by field. The same mutation sweep as in the review, survivors before → after:
    connections 121/143 → 0/146, IF 25/26 → 0/28, Switch 12/12 → 0/12, table mappings 48/92 → 0/92, schedules 4/4 →
    0/4, Telegram parameters 8/23 → 0/26. The rest followed on 04.11: `outside-calls.test.js` holds the address and
    timeout of every HTTP call, the credential of the guide for each service and the retries of an unattended run;
    the flow tests let each service fail in turn (a failed check is one gap of the setup report, GitHub down still
    gives a verdict, HA down costs the installer one run, a lost audit row fails WF5 after the digest) and read the
    bodies HA and Telegram get; the classify template of WF1 is rendered with Jinja2; every workflow must run v1.
    The flow runner now ends a loop whose branch brings nothing back, as n8n does, which showed that the Always
    Output Data of WF2 `Table: write verdict` keeps the other rows of the evening going after a lost write. Survivors
    before → after: onError 26/45 → 0/45, HTTP URLs and bodies 47/60 → 0/60, credentials 20/31 → 0/31, retries 8/10
    → 0/10, Always Output Data and Execute Once 8/16 → 2/18, execution order 7/7 → 0/7; of 498 mutants 4 survive,
    and none of them changes a run (WF2 `Table: get all` on an empty table, WF5 `HTTP GET: GitHub history doc` after
    a node that runs once, the match type of the one-condition filters of WF3). Found on the way, fixed 04.11: HASS Updates 5 · Monthly audit →
    `Table: get verdicts` and `Table: get updates` had no Always Output Data, so on an instance without a single
    verdict the audit ended green at the first empty table, without a digest or a `HassAudits` row. Both have it now;
    `Code: build audit facts` already dropped rows without an `id`, and a flow test runs the audit on empty tables.
    The low findings (owner, 05.11): the public address check of WF0 asked the address from inside the network and
    called any HTTP status closed, though a router without NAT loopback or a CDN rule can answer this host alone. It
    now passes only the 502 of the proxy of the guide, says it is seen from this host, and turns any other answer, and
    a page that is not the editor, into a warning that asks for the test from a phone (WF0 mock runs 9801, 9802). Left
    as they are: the Telegram summary of WF0 goes out before its last three checks (the summary itself, the test alert,
    one bot), so it can say that everything is ready while the run turns red, but WF0 is run by hand in n8n, where the
    red run shows; the first push of the HA package comes a day late when no hourly run falls into the first hour of a
    silence, while the notification in Home Assistant comes on time. A refused press still alerts once per POST, as the
    review recommended.
    Closed (09.12): a second instance, Home Assistant 2026.9 without the Marketplace, set up from the `--public` files
    by the guide alone. The labels of the guide match its screens, and so does the path in `toast.manual_class`. What
    the guide lacked went into it: the n8n app of the right store section, where each credential value comes from,
    the credentials before the import, the settings an import leaves out (`saveDataSuccessExecution`), the week before
    the first verdict; the setup check then failed only the audit documents, whose repository was not public yet.
    The tests run on the public exports: a workflow without an id gets a stand-in id in the test harness, as n8n gives
    one on import.
    Evidence: the labels are the frontend strings of HA 2026.10.4 (`hass_frontend/static/translations`) and the screens
    of HA 2026.9.4; no "add-on" is left in the settings strings.
88. **HACS before core.** `closed` · 13.11.2026 — built: WF4 installs an approved HACS row first, and a core verdict
    names the HACS updates still waiting.
    Context: core 2026.11 broke Sonoff LAN before 3.13.3, a HACS integration (item 74). Since WF4 installs HACS
    (12.11) it took the approved rows by id, so a core row older than the HACS fix went first. The core verdict saw
    `hacs` and `sonoff` loaded, not which HACS updates wait: on 12.11 it found issues about HACS integrations failing
    on 2026.11.x without knowing whether one of them waited here (row 3016).
    Decision (owner, 13.11, by form): WF4 `Code: plan run` takes the approved `hacs` rows first (`FIRST_CLASSES`); a
    HACS integration in `awaiting_reboot` holds core until HA has restarted on it. WF2 `Code: format telegram` adds a
    ⚠️ line under a core verdict with the HACS rows still live in the table (`card.hacs_pending`). Not chosen: the same
    list as a signal for the model (testable only on live verdicts, changes `SignalsHash`), and holding core while any
    HACS update waits, approved or not (one unwanted HACS update would hold core for ever).
    Evidence: mock runs 11685 (WF4: an add-on, a core row and a newer HACS row approved; the HACS row is installed)
    and 11688 (WF2: inside the real loop, the line under a core verdict names the two waiting HACS rows, not the
    skipped one or the add-on).
89. **The journal time carries an offset.** `closed` · 18.11.2026 — fixed: WF4 reads the journal time with and without
    an offset.
    Context: the log check (item 67) read the `?verbose` journal line as UTC without a zone. Between 27.10 (Nginx
    Proxy Manager, read) and 30.10 (Mosquitto 7.1.3, `log: unparsed`) the Supervisor began to write local time with its
    offset (`2026-11-17 11:57:30.272+01:00`); Supervisor 2026.10.5 came out on 28.10, its notes do not name the change.
    From then on no line was read and every log check said `log: unparsed`: Mosquitto 7.1.3 (30.10, its journal no
    longer kept) and TimescaleDB 6.1.1 (17.11, 941 lines, row 3017; the owner asked about «Log not checked: format not
    recognised»). Both installs stayed `done` / `ok`: the add-ons started; their logs went unchecked.
    Decision (owner, 18.11): the line takes an optional `Z` or `±hh:mm` after the time, and the offset is taken off the
    instant; a line without one is UTC as before. Not chosen now: reading PostgreSQL error lines (`… UTC [pid] FATAL:`),
    which would have shown the `no pg_hba.conf entry` lines of the migration window of TimescaleDB, transient there; and,
    for later, a cheap model (Claude Haiku 5.5) that reads the masked log instead of per-format patterns.
    Evidence: the TimescaleDB journal of 17.11, read again over SSH: `log: unparsed` before, `new=1 … | container
    started again` after (one restart after the database upgrade; no error after it, the add-on `started`); tests with
    `+01:00`, `+02:00`, `-05:00`, `+0530` and `Z` give the result of UTC; mock run 12762.
90. **HACS became the Marketplace.** `closed` · 03.12.2026 — fixed: WF1 classifies the update entities of the
    Marketplace as `hacs`, the Marketplace warning is accepted for the user Supervisor, and WF0 checks that it is.
    Context: Home Assistant 2026.11 ships the Marketplace, a core integration (`marketplace`) that takes over HACS on
    the first start and removes it with its files from `custom_components`. The update entities keep their ids and
    what WF2–WF4 read from them: the release URL on GitHub, the category as the model of the device,
    `supported_features` 23 (no backup). What changed: `integration_entities('hacs')` is empty, the release summary
    is empty (a `restart_required` repair asks for the restart instead), and `update.install` answers
    `warning_not_accepted` until the calling user has accepted the warning the Marketplace shows on its first opening
    (`marketplace/warning/accept`, kept per user in the config entry). WF4 calls through the Supervisor proxy as the
    system user Supervisor, which cannot open the UI. On the home instance the Marketplace took over on 20.11 with core 2026.11;
    WF1 then classified its nine update entities as firmware and dropped them, so Alarmo 1.10.20 (out 28.11) got no
    verdict.
    Decision (owner, 03.12, by form): WF1 `HTTP POST: HA classify entities` takes `integration_entities('hacs') +
    integration_entities('marketplace')`; the class stays `hacs`, so WF2–WF5, the table and the class lists keep it.
    The warning is accepted once for Supervisor over the websocket of HA, from the terminal of an app whose token
    the Supervisor proxy passes on as that user ([`deploy.md`](deploy.md) step 2, Python without extra packages:
    the `curl` of the SSH app sends binary frames, which HA rejects), and WF0 `Code: probe marketplace` checks it: it asks to install the version an update entity of the
    Marketplace has installed already, which the Marketplace refuses either for the warning (a gap) or as installed
    (passes), and installs nothing. `card.hacs_pending`, `result.hacs.rollback` and `result.hacs.no_rollback` name the
    Marketplace and its menu item «Install another version». WF4 verifies as before: the installed version reaches the
    target at once, an integration waits in `awaiting_reboot` for «🔄 Restart HA».
    Not chosen: renaming the class to `marketplace` (a change of every class list, the table rows and the tests for a
    name only), and calling `update.install` as an admin user with a token of its own (a second HA credential in WF4).
    Evidence: the template API of the home instance on 2026.11.2 — 0 entities of `hacs`, 9 of `marketplace`, the categories in
    the device model; the probe before the acceptance answered `warning_not_accepted`, after it `already installed`;
    mock run 16143 of WF0 (`Marketplace installs` ✓, the probe live, everything else pinned).

91. **Button presses without a public address.** `closed` · 04.12.2026 — fixed: HASS Updates 3 fetches the presses
    from Telegram (`poll`, the default) or takes them by webhook (`webhook`), as `HASS_UPDATES_BUTTONS` says.
    Context: a press reached WF3 only through the webhook of its Telegram Trigger, so every installation needed a public
    HTTPS address, port forwarding, a certificate and a proxy that passes only `/webhook/` (item 86 (1)). An
    installation behind a carrier NAT, or without a router of its own, cannot get one. The secret token of the Telegram Trigger was the workflow id and the node id,
    both in the export (item 86 (2)).
    Decision (owner, by form): one WF3 for both ways. `Trigger: poll buttons` runs every minute; `Code: sync buttons`
    fetches the presses with `getUpdates` every `HASS_UPDATES_BUTTON_POLL_MINUTES` (whole minutes 1–60, default 1),
    confirms them before they are handled (a press is handled once at most, even one that reboots the host), removes a
    webhook it finds (Telegram answers `getUpdates` with 409 while there is one), and hands each press to
    `Execute: each press`, which runs this workflow from `Trigger: press`. With `webhook` it registers
    `<WEBHOOK_URL>webhook/hass-update-agent/buttons` with the secret token `<workflow id>_buttons` itself and checks it
    every 10 minutes; `Trigger: button webhook` (a Webhook node, *Only Run If* mode and secret) and `Code: check
    webhook press` replace the Telegram Trigger. A fetched press is late when no fetch succeeded for the interval plus
    10 minutes: nothing is written (`toast.late`, `alert.press_late`), so a reboot pressed while n8n was away does
    not happen hours later. After 60 minutes without Telegram `Fail: buttons unreachable` alerts once, and again only
    after a success. Successful executions of WF3 are not saved. The setup check reads both settings, checks
    `WEBHOOK_URL` and the public address only for `webhook`, judges **Button presses** by the mode (a webhook or
    waiting presses hold `poll` back), and its «Test the buttons» press is answered in the chat
    (`setup.buttons.test`): 28 checks. WF2 `Code: check webhook` alerts in either mode (in `poll` on a webhook or
    on waiting presses). The answer bubble of a fetched press is mostly not shown, its query having expired: the
    keyboard under the message shows the result, and a webhook press still stops when Telegram refuses its answer
    (`Code: restore plan`). The guide makes the webhook an appendix ([`deploy.md`](deploy.md) Appendix C).
    Not chosen: polling in a workflow of its own (two workflows to publish and to keep in step for one setting); a
    heartbeat helper or a toast duplicating the reply of «Test the buttons» (the reply in the chat is the proof);
    keeping the Telegram Trigger next to the poll (n8n registers its webhook on publishing, which stops `getUpdates`).
    Evidence: the local tests of `Code: sync buttons` and `Code: check webhook press` and the flow from each trigger;
    WF3 mock runs 16340 (install), 16341 (late press), 16342 (button test), 16343 (webhook press in `poll`), 16344
    (poll chain into a run of the unpublished version), 16346 (fault).
92. **Telegram messages as HTML.** `closed` · 07.12.2026 — fixed: every message the agent sends names its parse mode,
    HTML, and escapes its text.
    Context: the Telegram node sends `parse_mode: Markdown` (the legacy one) when the node sets none, and one unpaired
    `_` or `*` in the text makes Telegram refuse the message with `can't parse entities`. The verdicts, the digest and
    Global Error Handler set HTML; five messages set nothing: WF0 `Telegram: send report`, WF2 `Telegram: hardware
    alert` and `Telegram: webhook alert`, WF3 `Telegram: press lost` and `Telegram: test reply`. On a new instance the
    setup check failed so: the report quoted the JSON body of a GitHub 404 (`documentation_url`), Telegram refused it,
    and the check went red at **Message to HASS_UPDATES_CHAT_ID** as well. The two WF2 alerts continue on an error, so
    a hardware note, a setting or an address with `_` would have lost its alert without a trace.
    Decision (owner, by form): the five nodes send HTML, the Code node that builds each text escapes `&`, `<` and `>`
    (`Telegram: test reply` does it in its expression), and `tests/contracts/key-parameters.test.js` requires HTML of
    every message. The 404 of the audit documents now says what it means, that the token sees no
    `docs/hass-update-agent` in that repository, instead of quoting the body, and its fix names the setting without
    the `<owner>/<name>` placeholder, which the error view of n8n strips as a tag.
    Not chosen: escaping Markdown in the code (the other messages are HTML already, and legacy Markdown has no escape
    for every character).
    Evidence: the setup check of the new instance (`Bad Request: can't parse entities`, byte offset 263); the local
    tests send `<`, `&`, `_` and `*` through each Code node.
94. **A Home Assistant user of its own for the `HA (local)` token.** `closed` · 16.12.2026 — checked on both
    installations: both log nodes read with the token of a local-only user.
    Context: the guide had the reader create the token as the user they sign in with. HA has no scoped tokens: an
    administrator's long-lived token works for years, from the internet too, without password or second factor, and
    reads every log and downloads backups.
    Decision: the guide asks for a separate administrator with **Local access only** ([`deploy.md`](deploy.md) step 2);
    HA refuses its token from outside as long as it sees the real address of the client.
    Consequences: an installation set up before keeps its token until it is replaced: new user, new token in the
    credential, the old token deleted.
    Evidence: HA takes the token of a local-only user from a private address (`http/auth_util.py`), and the n8n
    container calls from one. `HTTP GET: HA core log` and `HTTP GET: HA addon log` answered 200 with such a token on
    the second instance (HA 2026.9) and at home (HA 2026.12), where HA's record of the token's last use names the
    address of the n8n container.
95. **A parenthesis in a search query escapes `repo:`.** `closed` · 16.12.2026 — fixed: the search tools of WF2 drop
    the parentheses of a query, and `Code: validate verdict` judges a search by the repository it ran in and by its results.
    Context: the search tools of WF2 grouped the rest of the query (item 36) but left the parentheses in it:
    `repo:X a) OR (b` went out as `is:issue repo:X (a) OR (b)` and searched all of GitHub, `repo:X a) OR (repo:Y b`
    searched Y too. The detectors of `Code: validate verdict` read only the first `repo:` of a query, so the results
    of such a search counted as checked sources; a source from an unrelated repository added a correction and kept
    `AutoAllowed`.
    Decision (owner, by form): both tool nodes turn every parenthesis of the query into a space before they take the
    `repo:` out, and their descriptions say so. The tool-misuse detector checks the first `repo:` of a query, where the
    node searches, and the repository of every result (`results from another repository`), so a search that left its
    repository verifies nothing, whichever way it left; a source from an unrelated repository removes auto-install.
    `_toolCalls` and the verdict log keep their shape. After the review of the pull request (owner, by form, 16.12): a
    second `repo:` or a `-repo:` is no misuse, as it only narrows the search; a page of GitHub itself (owners `apps`,
    `sponsors`, `orgs`, `users`, `marketplace`, `advisories`) is no repository, for the detector and for
    `upstream_repos`, and a full stop after a link is not part of a name; only a list of issues verifies sources;
    `upstream_not_checked` needs an upstream search that got an answer and is no misuse; both tool descriptions say
    that AND binds tighter than OR, so each alternative is a search of its own. Not chosen: rejecting a query with a
    parenthesis (one more tool call), checking only the `repo:` of the query (blind to the first form), checking every
    `repo:` of the query (a narrowing `repo:` counts as misuse).
    Consequences: the model's grouping is lost (`repo:X (a OR b) c` searches `a OR b c`, still in X). The detector also
    flags the two `OR` searches of run 3143 (item 36) by their results. Published before auto-install starts (§7 item
    38).
    Evidence: GitHub search with a token, as the nodes send it: 224 625 issues of unrelated projects for the first
    form, only issues of Y for the second (15.12); inside one group a `repo:`, `org:` or `user:` keeps the search in
    X, an unpaired `"` gives 422 (16.12). Without a token GitHub ignores `advanced_search=true`, and the search stays
    in X. No verdict so far had a parenthesis in a tool query or a source from an unrelated repository. In `home-assistant/core`
    `mqtt OR zha "2026.7"` finds 5 315 issues, `(mqtt OR zha) "2026.7"` 112 (16.12). Local tests of both forms and of
    every review finding (`tool-guard.test.js`, `detectors.test.js`, `build-signals.test.js`, the replay of run 3143).
    WF2 mock runs: 31882 (a search with parentheses inside the add-on repository: no finding, auto-install stays),
    32014 (both forms, caught by their results: two tool misuses, the foreign source removed, no auto-install) and
    32015 (a `-repo:` search, an upstream search and a `github.com/apps/renovate` source: no finding, auto-install
    stays).
96. **The later patches of the installed minor were labelled as a skipped minor.** `closed` · 22.12.2026 — labelled
    `left out: bug fixes of the installed minor`, and named so in `release_notes_note` (WF2 `786ea132`).
97. **A press while its row is analysed again.** `open` · 22.12.2026
    Context: the gate reads a `waiting` or `awaiting_approval` row at the start of the run; an «Install» pressed on its
    earlier card before the verdict is written makes it `approved`. The write then matches nothing (compare-and-set, as
    meant), but the new card has gone out: it can say `wait` under a row that will be installed, and nothing tells the
    owner. Reproduced locally in the review of the fixes of items 52–61.
    Decision: candidate — read the row again before the card is sent and leave the card out when `Status` changed.
    Consequences: a window of minutes a day; since item 60 it also covers `awaiting_approval` rows.
98. **An approved row can wait without a word.** `open` · 22.12.2026
    Context: WF4 leaves an approved row alone while its entity is `unavailable` or its read fails, and core waits behind
    such a HACS row. WF1 closes a row only on an explicit `off`, on a newer version or as an orphan, so this can last,
    and no message says so: a successful run of WF4 is not saved, and `_reason` with it.
    Decision: candidate — one Telegram line when a row stays `approved` for more than a day inside the install window.
99. **A verdict can run out of output tokens.** `open` · 22.12.2026
    Context: on 16.12 a second instance got no verdict for HAOS 18.3 → 18.5: "The AI model returned an empty response
    to the Structured Output Parser". The first answer of the model used all 8192 tokens of `Model: claude sonnet`.
    The node sets no Thinking Mode, so n8n sends no `thinking`, and Claude Sonnet 5 then thinks by default, inside the
    same limit; nothing was left for the answer.
    Decision: wait (owner, 17.12); if it comes back, raise the limit to 16 000, which still needs no streaming.
    Consequences: the row is analysed again on the next run, its card goes without buttons, and the third failure in a
    row alerts (item 55). A change of the limit changes `ConfigHash` once.
    Evidence: run 12337 there; the next evening the same row got a verdict. One failure in the 9 verdicts of that
    instance so far; the largest answer on the first instance took 5601 tokens.

---

## 9. Changelog

Oldest first: every change that reached production, with the version the owner published, and the docs-only
milestones (workflow "—"). The reasons are in the items cited. A change that brings a new setting, table column or
package version names it: an upgrade needs it ([`deploy.md`](deploy.md), "Update to a new version").

| Date | Workflow | Change | Published version |
| --- | --- | --- | --- |
| 01.09.2026 | WF1 | Incident fix: Execute Once, action dedup, close only on `off`, `Fail: unknown action`; table emptied (§3) | — (before git) |
| 11.09.2026 | — | Repository: exports, `normalize-export.js`, working rules, node naming (WF1 / WF2 renames), docs reconciled and in English | — |
| 16.09.2026 | WF1 | Poller review: `AgingFrom`, `AutoUpdate`, comeback rule, `gone`, compare-and-set, heartbeat, time zone (§7 items 1, 4; §8 item 14) | `9d991c51` |
| 17.09.2026 | WF2 | Activated with the work of 16.09 (verdict log, detectors, strict auto-install rule, row cap 5, search guard, renames), restored after a stale-tab autosave | `a663a9a4` |
| 17.09.2026 | WF2 | Verdict write-back, two clocks, core threshold 7, Error Workflow, a pinned time zone (§7 items 1, 2) | `afe75401` |
| 17.09.2026 | WF3 | Verdict buttons, new workflow; trigger without *Restrict to Chat IDs* | `c699a7ec` |
| 18.09.2026 | WF1 | Schedule 08:00 → 21:00 (owner, in the UI) | `5a141a81` |
| 22.09.2026 | WF2 | Schedule 08:30 → 21:30 (owner); verdict header with the name in monospace first | `c4f7eb9e`, `0caa85b4` |
| 22.09.2026 | WF4 | Installer and Verifier, new workflow, add-ons only; first live install (plex 4.1.1, runs 3330 / 3331) | `0978e66e` |
| 22.09.2026 | all | Workflows renamed `HASS Updates 1 · Poll HA` … `4 · Install and verify` | — |
| 23.09.2026 | Global Error Handler | Every HTML field of the alert escaped | `4105f230` |
| 25.09.2026 | — | Docs: verdict history and audit decided (§6.10) | — |
| 25.09.2026 | WF2 | Verdict trace and self-describing configuration in the log; search scoped to `repo:` (§8 items 30, 36) | `b32f9b1e`, `c852a931` |
| 25.09.2026 | WF2 | Notes of monorepo add-ons from `CHANGELOG.md` (item 34) | `a306801e` |
| 25.09.2026 | WF3 | Buttons on `waiting` rows; the Problem button → `VerifyResult = problem` (item 37) | `ba8e0a06` |
| 25.09.2026 | WF4 | The "installed" message with the Problem button | `592d7abc` |
| 26.09.2026 | WF1 | Add-on slug from the device registry (item 22) | `cd0bd2c1` |
| 26.09.2026 | WF1 | Skip in the HA UI → `skipped_externally` (item 21) | `5c380080` |
| 26.09.2026 | — | Docs: open gaps (items 40–45), design and test review (items 46–61, §6.9) | — |
| 26.09.2026 | WF2, WF4 | Liveness timestamps, WF3 webhook check, GitHub token check (items 46, 47) | WF2 `208e1144`, WF4 `303b6ad7` |
| 27.09.2026 | WF4 | Stopped add-ons: `ok_not_running`, 20-minute not-started timeout (item 33) | `1c2068d6` |
| 27.09.2026 | — | Contract tests and CI (item 49) | — |
| 27.09.2026 | Global Error Handler | Alert retried 3 times, 5 s apart (item 50); reference docs without version labels (item 48) | `07bbe7ae` |
| 29.09.2026 | WF5 | Monthly audit, new workflow, active; test run 4262 → items 62–65 | `37065a9a` |
| 29.09.2026 | WF2 | Release notes of every crossed version (items 62, 63) | `ace3f593` |
| 29.09.2026 | WF4 | Add-on log check after an install (item 67); first live check 30.09 | `7df9c46f` |
| 30.09.2026 | WF2 | Hard rule 11, failed tool calls as errors (items 65, 28) | `bbf0e7e3` |
| 30.09.2026 | WF4, WF3 | Core installs, timeout waits while HA works; manual classes, the Cancel button (items 40, 53, 56) | WF4 `4d0437ef`, WF3 `dfde17a5` |
| 30.09.2026 | — | Docs: canary postponed (item 44) | — |
| 21.10.2026 | WF2 | Hardware of the system in the verdict (§7 item 81) | `0773d076` |
| 22.10.2026 | — | Locale catalogue and the `Code: pick locale` build (§7 item 80) | — |
| 22.10.2026 | WF5 | Locale pilot: digest texts and output language from the locale | `49f934ad` |
| 22.10.2026 | WF4 | Message texts from the locale (n8n draft `4831ed57`, mock runs 7259, 7260) | `e6a7a5fd` |
| 22.10.2026 | WF2, WF3 | Verdict card, buttons and answers from the locale; confidence and risk in words (n8n drafts `cd1c9b97`, `ee5c1e55`, mock runs 7275–7278) | WF2 `6318b473`, WF3 `1035b234` |
| 22.10.2026 | WF2, WF5 | The verdict in the output language, fallback codes, the language check, the summary field gone, `Language` in `HassVerdicts` and `HassAudits` (mock runs 7291, 7293, 7294); `ConfigHash` and `PromptHash` changed once | WF2 `096dc86c`, WF5 `e3f7e5d0` |
| 22.10.2026 | WF1–WF5, Global Error Handler | Chat ids from the environment (`HASS_UPDATES_CHAT_ID`, `HASS_UPDATES_ALERT_CHAT_ID`); the time zone of n8n instead of a pinned one, WF4 reads the hour from `$now` (mock runs 7305, 7308, 7309). Workflow settings are not versioned: the zone change took effect at once, WF1 kept `5c380080` | WF2 `80b77b20`, WF3 `6f8e0e29`, WF4 `b5d60a4e`, WF5 `3c259a41`, Global Error Handler `96722ba0` |
| 23.10.2026 | WF2 | The hardware note from the environment, `HASS_UPDATES_HARDWARE_NOTE` (§8 item 78; mock run 7401); `ConfigHash` changed once, `SignalsHash` did not (the same text) | `43f9cea3` |
| 23.10.2026 | — | Docs: what to write in the hardware note and when to update it (§8 item 78) | — |
| 23.10.2026 | WF2–WF5 | Hardware reminder: WF2 `Code: check hardware` tells the owner chat when the hardware the Supervisor reports changes (§8 item 78; mock run 7408); `alert.hardware.*` in the catalogue, `Code: pick locale` of WF2–WF5 rebuilt; `ConfigHash` and `SignalsHash` unchanged | WF2 `62839be0`, WF3 `ee128d16`, WF4 `ecbe6b7b`, WF5 `1a65b28f` |
| 23.10.2026 | WF1–WF5 | Data Table nodes pick their table by name: `HassUpdates`, `HassVerdicts`, `HassAudits` (mock run 7422); no table or project id in the exports | WF1 `fd610e4b`, WF2 `01ec68fd`, WF3 `b587e710`, WF4 `3f278387`, WF5 `0357228e` |
| 23.10.2026 | — | HA package: the three helpers and the silence automation in one file, one notification instead of a new one every hour (§8 item 83) | — |
| 27.10.2026 | WF1, WF2, WF4 | HA calls through the Supervisor proxy (12 nodes, `$env.SUPERVISOR_TOKEN`); the add-on log keeps `HA (local)` with `HASS_UPDATES_HA_URL` (§8 item 84; mock runs 7949–7951) | WF1 `7c7f2a95`, WF2 `d5f3b1b5`, WF4 `1231ca07` |
| 27.10.2026 | — | Deployment guide `deploy.md`; `scripts/create-tables.js` creates the Data Tables through the n8n API from `deploy/data-tables.json` | — |
| 27.10.2026 | WF0 | New: HASS Updates 0 · Setup check, run by hand: creates the tables and checks the settings, HA, GitHub, Anthropic and Telegram, 21 rows with a fix for every gap (§8 item 85; run 7971) | — (run by hand; `e6fa435c`) |
| 27.10.2026 | WF2–WF5 | `Code: pick locale` with the `setup.*` texts; WF2 reads hosts without `URL`, so the off-domain detector fires and the card labels links by host (§8 item 85; mock run 7972); `ConfigHash` changed (`Code: validate verdict`) | WF2 `bda0c41d`, WF3 `792f6976`, WF4 `4bbe367f`, WF5 `780e2ac7` |
| 27.10.2026 | WF2, WF4 | `Code: read addon info` replaces `HTTP GET: Supervisor addon info`: only seven fields pass on, the add-on options no longer land in the executions (§8 item 85; mock runs 7976, 7977) | WF2 `2d8f7fae`, WF4 `a8d3dba6` |
| 27.10.2026 | — | Deployment guide: HASS Updates 0 · Setup check is the step that creates the data tables and checks the setup; the script and the manual way are fallbacks in Appendix A | — |
| 28.10.2026 | WF0 | `Code: final report` names no credential of the home instance: the alert test fix names the credential Global Error Handler uses (a bot of its own or, by the guide, Updates Bot), a wrong token points at the credential selected in the node (mock run 8066; live run 8072 green, both messages delivered) | — (run by hand; `53663713`) |
| 28.10.2026 | — | `CLAUDE.md` holds only the generic HASS Update Agent part; the facts of the home instance move out of it; `tests/README.md` for people who run the tests | — |
| 28.10.2026 | — | Review of 28.10 (§8 item 86), the files: the guide passes only `/webhook/` to the add-on's port 8081 and keeps the editor inside HA with 2FA, asks for one bot per instance and a personal chat, sets the GitHub token expiry and adds "Update to a new version"; the HA package dismisses its notification and can push through a notify action (new helper `input_text.hass_updates_notify`: copy the package to HA); `README.md`, `LICENSE` (Apache-2.0) | — |
| 29.10.2026 | WF0, WF5, Global Error Handler | Review of 28.10 (§8 item 86), the workflows: WF0 fails a group as the update chat and checks the time zone, the expiry of the GitHub token, the audit documents, that the webhook points at `WEBHOOK_URL`, that the public address does not answer as the editor (a warning) and that one bot is behind the token and the credential; the button «Test the buttons»; the alert test runs Global Error Handler (`Execute: alert test`), whose alert text survives a trigger error; WF5 reads the documents from `HASS_UPDATES_DOCS_REPO`. New setting `HASS_UPDATES_DOCS_REPO` (default `brusini/hass-update-agent`); after an upgrade select Global Error Handler in WF0 → `Execute: alert test` (mock runs 8263, 8264; live run 8266: 25 of 26, red only on a delivery error of 28.10 22:18 inside the 24 hours of Button presses; the test button answered; Global Error Handler run 8267 delivered the test alert) | WF0 — (run by hand; `cbd21917`), WF5 `57210b39`, Global Error Handler `e821cd69` |
| 30.10.2026 | WF0, WF2 | WF0 reads the audit documents from the git tree, without download links; a delivery error within 24 hours is a gap or an alert only while presses wait; WF2 `Code: check webhook` compares the webhook with `WEBHOOK_URL`; an unset `WEBHOOK_URL` no longer reads as `/` (§8 item 86; mock runs 8470–8473) | WF0 — (run by hand; `4ed3eeb0`), WF2 `36b40691` |
| 30.10.2026 | WF3, WF4 | WF3 answers the press before it writes, so a query id Telegram did not issue stops the run before the write (`Code: build answer`, `Code: restore plan`; an expired press is not applied either); WF4 takes 502, 503 and 504 of the Supervisor proxy as a dropped connection, every class (§8 item 86; mock runs 8486–8490) | WF3 `099e62bf`, WF4 `4282a9de` |
| 30.10.2026 | WF0 | Any HTTP status at the public address counts as closed, so a proxy that answers 502 for everything but `/webhook/` no longer reads as "Not checked"; the guide takes a recipe for the UI of Nginx Proxy Manager (§8 item 86; live run 8476, mock run 8493) | — (run by hand; `2f9ab3ea`) |
| 03.11.2026 | WF0, WF2–WF5 | Review of 30.10 (§8 item 87): WF3 draws the keyboard from the status the row has now (`Table: reread row`) and corrects a press that lost its write in the chat (`IF: press lost`, `Telegram: press lost`, new text `alert.press_lost`, so `Code: pick locale` changes in WF0 and WF2–WF5); after a delivery error with nothing waiting WF2 alerts and WF0 warns that the press may be lost; WF4 takes a timeout only when no HTTP answer came. The guide takes the labels of HA 2026.2 and later, `HASS_UPDATES_HA_URL` in step 3, a whole settings table and multi-factor authentication on the HA sign-in instead of 2FA in n8n, then taken for a paid feature (§8 item 87); tests of key parameters and of the orphan check of WF1 (mock runs 9360–9364) | WF0 — (run by hand; `08a26ee0`), WF2 `f090096a`, WF3 `714a6c61`, WF4 `48474330`, WF5 `4383dfea` |
| 04.11.2026 | WF5 | `Table: get verdicts` and `Table: get updates` pass an empty table on (Always Output Data), so a new instance gets its first digest, with no cases, instead of a silent green run (§8 item 87) | WF5 `0506bffa` |
| 05.11.2026 | WF0 | The public address passes only the 502 of the proxy of the guide, seen from this host; any other answer warns and asks for the test from a phone (§8 item 87; mock runs 9801, 9802) | WF0 — (run by hand; `c7f80e66`) |
| 05.11.2026 | WF0–WF5 | WF4 installs the OS: the new system is written, the row waits in the new status `awaiting_reboot` with «🔄 Reboot», WF3 reboots the host on the press, WF4 checks the booted system (`Code: read os info`); core and OS a day apart; WF2 labels «🖐 By hand» under `supervisor` and `hacs`; WF1 and WF5 know the new status; new texts in `Code: pick locale` (§8 item 72; probe run 9835, mock runs 9837–9841) | WF0 — (run by hand; `ced546b7`), WF1 `c1761ca5`, WF2 `fde06cd8`, WF3 `4f6cd34b`, WF4 `ef395b83`, WF5 `3e489ece` |
| 12.11.2026 | WF0, WF2–WF5 | WF4 installs HACS: a card or a theme is done once downloaded, an integration waits in `awaiting_reboot` with «🔄 Restart HA», WF3 restarts HA on the press (`IF: host reboot` → `HTTP POST: HA core restart`), WF4 checks the version after the restart and lists the config entries that did not set up (`Code: read hacs info`); no day between HACS and core / OS; WF2 labels «Install» under `hacs` again, «🖐 By hand» stays under `supervisor`; new texts in `Code: pick locale` (§8 item 74; probe runs 10772, 10773, 10776, mock runs 11458–11463) | WF0 — (run by hand; `11bc86ba`), WF2 `c911e6eb`, WF3 `b64503a7`, WF4 `d138357c`, WF5 `441d0f6d` |
| 13.11.2026 | WF0, WF2–WF5 | WF4 installs an approved HACS row before the other classes; under a core verdict WF2 names the HACS updates still waiting (`card.hacs_pending`, so `Code: pick locale` changes in WF0 and WF2–WF5) (§8 item 88; mock runs 11685, 11688) | WF0 — (run by hand; `57d06f86`), WF2 `35085fc0`, WF3 `7ec87e12`, WF4 `fbb0a865`, WF5 `edc2acba` |
| 18.11.2026 | WF4 | The log check reads the journal time with its offset, which the Supervisor writes since the end of October; from 30.10 every log check had said `log: unparsed` (§8 item 89; mock run 12762) | `5a9802e8` |
| 03.12.2026 | WF0–WF5 | HACS became the Marketplace in HA 2026.11: WF1 classifies the update entities of `marketplace` as `hacs`; WF0 checks that the Marketplace installs for the user Supervisor (`Code: probe marketplace`, 27 checks); the HACS texts of `Code: pick locale` name the Marketplace (WF0, WF2–WF5). Upgrade: accept the Marketplace warning for Supervisor ([`deploy.md`](deploy.md) step 2) (§8 item 90; mock run 16143) | WF0 — (run by hand; `40a66959`), WF1 `4f387486`, WF2 `37382d7d`, WF3 `df2b923f`, WF4 `695d939c`, WF5 `85aaca88` |
| 04.12.2026 | WF0, WF2–WF5 | Button presses without a public address: WF3 fetches them from Telegram every minute (`HASS_UPDATES_BUTTONS: poll`, the default; `HASS_UPDATES_BUTTON_POLL_MINUTES`) or registers its own webhook (`webhook`); a press fetched late is not applied; one alert after 60 minutes without Telegram; WF0 checks both settings and answers «Test the buttons» in the chat (28 checks); WF2 alerts in either mode; new texts in `Code: pick locale` (WF0, WF2–WF5) (§8 item 91; mock runs 16340–16346). Upgrade: to keep receiving the presses by webhook, add `HASS_UPDATES_BUTTONS: webhook` before publishing WF3; otherwise WF3 removes the webhook, and the `/webhook/` location of the proxy can go ([`deploy.md`](deploy.md) Appendix C) | WF0 — (run by hand; `1f1fadc8`), WF2 `3d4c5bc3`, WF3 `58c9301f`, WF4 `2515973c`, WF5 `c1b8180e` |
| 07.12.2026 | WF0, WF2, WF3 | Every message sends HTML and escapes its text: the setup check report, the hardware and webhook alerts of WF2, the press-lost correction and the reply to «Test the buttons» of WF3 had no parse mode, so Telegram read them as Markdown and refused a text with `_`; WF0 says what a 404 of the audit documents means instead of quoting its body (§8 item 92) | WF0 — (run by hand; `384aaf2d`), WF2 `894860ce`, WF3 `93827292` |
| 09.12.2026 | — | Items 86 and 87 closed on a second instance set up by the guide alone, the upgrade in place tried on it; the guide asks to write down the version an installation runs, the date of the newest row of this changelog (§7 item 93); the tests give a workflow without an id a stand-in id, so they run on the public exports | — |
| 15.12.2026 | WF2, WF5 | A comment in `Code: build verdict log` (WF2) and `Code: build audit facts` (WF5); no behaviour change, `ConfigHash` unchanged | WF2 `bb551ffb`, WF5 `063fed9a` |
| 16.12.2026 | WF2 | Search guard: both search tools drop the parentheses of a query and say that AND binds tighter than OR; `Code: validate verdict` checks the repository a search ran in and the repository of every result, a source from an unrelated repository removes auto-install, an upstream search counts only with an answer; `upstream_repos` skips pages of GitHub and a full stop after a link (§8 item 95) | `0980d3b1` |
| 16.12.2026 | — | `scripts/update-workflow.js` replaces a workflow in place through the n8n public API: `push` saves a file as a new version that isn't published and keeps the credentials, the error workflow, the target of `Execute: alert test` and the static data; `publish` puts a chosen version live ([`deploy.md`](deploy.md), "Update to a new version"); Appendix D of the guide says how Claude Code reaches n8n | — |
| 22.12.2026 | WF1, WF2, WF4 | WF1: `SemverDelta` by the first number that differs, new value `revision`, a HAOS minor is a `patch`, a version that cannot be read or is lower is `unknown`. WF2: the gate counts calendar days and analyses an unpressed `awaiting_approval` row again after 14 days; the signals `previous_outcomes` and `semver_delta_note`; `wait` after an earlier failure of the same version; a card without a verdict has no buttons, and the third such run in a row alerts (`IF: verdict valid`, `Telegram: send no verdict`); URLs trimmed and escaped. WF4: installs the first approved row HA still offers. `ConfigHash` and every `SignalsHash` change once (§8 items 12, 19, 20, 25, 26, 52, 54, 55, 57–61, 96; mock runs 40478, 40480, 40481, 41904, 41905, 41931, 41938, 41940) | WF1 `a39d6956`, WF2 `786ea132`, WF4 `b5d166f7` |
