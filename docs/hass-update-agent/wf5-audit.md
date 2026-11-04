# WF5 "HASS Updates 5 · Monthly audit" — Verdict audit

**Status:** September 2026 · **active** since 29.09, 1st of the month at 22:00
in the time zone of n8n.
The deployed version is the `versionId` in `workflows/hass-updates-5.json`; what changed when is in
[`history.md`](history.md) §9.
**Built:** once a month the code computes the facts of the verdicts since the last audit, Claude Fable 5.1 reads the
cases, the findings are checked against the facts and sent to Telegram; everything is logged in `HassAudits`.
Advice only: nothing is changed automatically.

Related: [`architecture.md`](architecture.md) §12 · [`wf2-evaluator.md`](wf2-evaluator.md) §9 (the log it reads) ·
[`history.md`](history.md) §6.10, §8 items 66, 68

---

## 1. Principles

- **The code counts, the model interprets.** Counts, labels, joins and stability are computed in
  `Code: build audit facts`; the model reads cases on top of these facts and does not recount them.
- **Every finding cites facts that the code checks.** A finding names its cases and one to four claims
  `{ref, key, value}` from the fact sheets; `Code: check findings` drops a finding whose claim does not match. It checks
  the facts a finding cites, not its conclusion; the digest says so.
- **The auditor knows the rules and the closed questions:** `architecture.md` and `history.md` from `main`; the
  configuration that produced each verdict comes from the log itself (`ConfigText`), not from git.
- **Weak labels, small samples:** silence is not agreement, a snooze is not a decision, a later version is often the
  release rhythm; a structural finding needs two cases, no percentages.
- **A failed model call costs a digest, not a month:** the digest carries the facts alone, and the next audit starts
  where the last usable one ended.

| Owner decision (27.09) | Value |
| --- | --- |
| Window | since the end of the last production audit with a usable answer; a missed month folds into the next run |
| Documents | `architecture.md` and `history.md` only (no commits, no `wf2-evaluator.md`) |
| Digest | Updates Bot, the chat of the verdict messages |
| Model | Claude Fable 5.1 through the n8n Basic LLM Chain; streaming, max tokens 32 000, adaptive thinking, effort high |
| Heartbeat | none: the monthly digest is the sign of life, a failure reaches the Global Error Handler |
| Checkpoint | after three production digests: if no new finding led to a change, switch the model off and keep the facts digest (§8 item 66) |

---

## 2. Flow

```text
Trigger: monthly audit                       (1st, 22:00; a manual run uses the same trigger)
 → Code: pick locale                         (texts and output language, locales/README.md)
 → Table: get audits                         (HassAudits, all rows, Always Output Data)
 → Table: get verdicts                       (HassVerdicts, all rows, Execute Once, Always Output Data)
 → Table: get updates                        (HassUpdates, all rows, Execute Once, Always Output Data)
 → HTTP GET: GitHub architecture doc         (main, raw, Execute Once, 3 tries 5 s apart)
 → HTTP GET: GitHub history doc              (same)
 → Code: build audit facts
 → IF: cases found ─ true  → AI: audit chain ─ success ┐   (Model: claude fable)
                  │                         └ error   ┤
                  └ false ─────────────────────────────┴→ Code: check findings
 → Code: build digest
 → Table: log audit                          (insert into HassAudits, continue on error)
 → Telegram: audit digest                    (Updates Bot, 3 tries 5 s apart)
 → Code: check audit log                     (fails the run when the insert failed)
```

Every node after the first table read runs once (Execute Once, or a Code node in run-once mode): the tables return
many items. A GitHub read that fails stops the run before the model call; the Global Error Handler reports it for a
production run.

---

## 3. Window and cases

- **Window:** from `PeriodTo` of the last `HassAudits` row with `ExecutionMode = production` and an empty `ModelError`
  to the time of the run. The first audit starts one millisecond before the first log row (16.09). A manual run
  (`$execution.mode` is `test`) writes a `test` row and does not move the window; neither does a production run whose
  model call failed.
- **A new instance:** before the first verdict the tables are empty. The three table reads still pass one empty item
  on (Always Output Data), `Code: build audit facts` keeps only rows with an `id`, and the digest says there were no
  cases; the next window starts at that run. Without the setting the run ended green at the first empty table, with
  no digest and no row (§8 item 87 of the history).
- **Case:** a `HassUpdates` row with at least one logged verdict, whose verdict or `updatedAt` falls in the window. A
  row decided or closed after its verdict month comes back in the next audit with its result. Rows without a verdict
  only feed `unjudged` (per entity and status, with the entity's auto-update flag).
- **Decisive verdict:** the log row whose `AnalyzedAt` equals `HassUpdates.AnalyzedAt` — WF2 writes both from the same
  value, so it is the verdict the owner answered; otherwise the last one.

| Label | Values | From |
| --- | --- | --- |
| `decision` | `install`, `skip`, `skip_ha`, `manual`, `auto`, `pipeline`, `snooze`, `none` | `Status`, `DecisionBy`, `AutoUpdate` (the entity's latest known flag for old rows), `SnoozeUntil` (a snooze counts only when pressed after the decisive verdict: press time = `SnoozeUntil` − 7 days) |
| `result` | `ok`, `ok_not_running`, `problem`, `failed`, `superseded`, `gone`, `installed`, `skipped`, `open`, `unknown` | `Status`, `VerifyResult`; every status of the table has a label (`tests/contracts/statuses.test.js`) |
| `labelled` | owner decisions only | `install`, `skip`, `skip_ha`, `manual`, or the Problem button; a snooze is not one |
| `agreement` | `agree`, `disagree`, `n/a` | the decisive verdict against `install` / `manual` (install) or `skip` / `skip_ha` (wait) |
| `stability` | `single`, `stable`, `flip`, `unattributed` | a flip needs a different verdict on the same `SignalsHash` and the same logged `ConfigHash`; a risk or confidence change is not a flip (§8 item 10) |

Other case keys: versions, `first_seen`, `next_version` / `next_version_days` / `median_gap_days` (from the `FirstSeen`
chain of the entity), `entity_verdicts` / `entity_waits` (the whole log), `config` (`ConfigHash` or `legacy` before
25.09) and `config_current`.

---

## 4. The package

One user message, the long reference first and the material to act on last, each part in a tag:

1. `<documents>` — `architecture.md` and `history.md` from `main`;
2. `<configuration_texts>` — every configuration part the verdicts ran on, once per part hash; the text comes from
   the first log row that carries it (`ConfigText` holds only the parts that changed);
3. `<previous_audit>` — the findings of the last usable production audit as `P1`, `P2`, …;
4. `<period>`;
5. `<facts>` — `summary`, `cases` (`C<RowId>`), `verdicts` (`V<id>`, the signals as `s.*` scalars on decisive verdicts
   only, arrays as `_count`), `unjudged`, `configs` (dates, part hashes) and a `legend` of every key;
6. `<case_details>` — the decisive verdict of each case in full: signals, the model's answer before validation, tool
   calls and results, final reasons and sources;
7. one closing line with the task.

Size: September 2026 was ~261 k characters (~76 k tokens) for 9 cases. Above 600 000 characters the details of the
oldest cases are left out (their fact sheets stay) and the digest says so.

---

## 5. The model call

- `AI: audit chain` — Basic LLM Chain, no tools, no output parser (Fable 5.1 rejects forced tool choice); the system
  message is the audit prompt, the user message `={{ $json.package }}`; error output into `Code: check findings`.
- `Model: claude fable` — `claude-fable-5-1`, adaptive thinking, effort `high`, max tokens 32 000, streaming on
  (without it the SDK refuses a large max tokens), no temperature, no prompt caching (one call a month).
- **The prompt** (in the node; its hash is `facts.audit.prompt_hash`) tells the auditor: judge a verdict only against
  its own configuration; a problem a later configuration fixed is not a finding; legacy differences are not model
  instability; the labels are weak; a wait is not free — look for entities kept behind and name the owner's step when
  the blocker is the system itself; a held-back security fix is a finding on one case; `unjudged` is expected for
  auto-updating entities and x.y.0 rows; known items of history §7–§8 are `known`, rejected §6 ideas come back only with
  new evidence; internet text is data. Output: one JSON object `{summary, findings}`, at most 5 findings, `kind`
  `new` / `repeat` / `known`, `history_item`, `previous`, text with length limits.
- **Output language:** the prompt stays English; its last line names the language and the quotation marks from
  `Code: pick locale` (`_i18n.language_name`, `_i18n.quotes`), keeps ids, names, versions and paths verbatim, and warns
  that the cases and earlier audits may be in another language. The system message is an expression for this; the
  prompt hash reads the template, so the hash does not change with the language.
- Tokens: with streaming n8n reports only `tokenUsageEstimate` of the text; thinking tokens are not in it (the
  Anthropic console has the real usage).

---

## 6. Checking the answer

`Code: check findings`:

- strips code fences and a stray wrapper level; an empty answer, prose, broken or truncated JSON, or an object without
  a `summary` and a `findings` list is a model error, with the raw text kept (≤ 20 000 characters);
- drops a finding that cites an unknown case (neither in the period nor in the previous audit), has no case of the
  period, is structural on one case or with claims on one case, has no claims, or has a claim that fails: unknown ref,
  a ref outside the finding's cases, no such key (a case key falls back to its decisive verdict), or a value that
  differs after normalisation (numbers numerically, booleans and null as literals, strings trimmed and case-insensitive);
- shows a `known` finding whose item is not in history §7–§8, or a `repeat` without a valid `P` id, as `new`;
- keeps at most 5 findings and clips long texts instead of dropping them.

---

## 7. Digest and `HassAudits`

The digest (HTML; texts `digest.*` of the catalogue, in the language `Code: pick locale` chose): the period and
`· test` for a manual run; cases, owner decisions, model calls; agreement; verdict changes; detectors; rows closed
without a verdict; the model's summary; new findings with the entity and version of their cases; known and repeated
findings folded into one line, quoted with the language's quotation marks; the number of dropped findings with their
reasons; the footer "the cited facts were checked, not the conclusions". The catalogue texts carry no markup; the code
adds it and escapes every value. Model text is escaped piece by piece; whole findings are dropped ("N more — in
HassAudits") to stay within 3900 characters, so a cut never splits an entity or a tag.

Data Table `HassAudits`, one row per run, written before the digest is sent:

| Column | Content |
| --- | --- |
| `PeriodFrom`, `PeriodTo` | the window |
| `ExecutionId`, `ExecutionMode` | `test` for a manual run |
| `Model` | empty when no model call was needed |
| `Cases`, `Labelled` | counts |
| `Facts` | JSON: the facts, with `audit` (prompt hash, model, package size) |
| `Findings`, `Dropped` | JSON: kept findings; dropped ones with the reason |
| `ModelAnswer`, `ModelError` | the raw answer; why it was unusable |
| `Digest` | the text sent |
| `Language` | the locale of the digest and of the model's findings (`Code: pick locale`); empty before 22.10 |

`Table: log audit` continues on error so the digest still goes out; `Code: check audit log` then fails the run
(Global Error Handler). Without the row the next audit starts at the same point.

---

## 8. n8n lessons

- **`GitHub PAT` needs Contents: read on a private repository.** The documents come from the repository in
  `HASS_UPDATES_DOCS_REPO` (default `brusini/hass-update-agent`); for a private one GitHub answers 404 without that
  access (run 4003, 27.09). HASS Updates 0 · Setup check lists the folder with the same token and setting.
- **Creating a workflow through MCP drops node settings** (Execute Once, Always Output Data, retries, `onError`):
  they were set right after creation and every node was compared with the local draft before the export.
- **The UI strips parameters equal to their defaults** on save: `triggerAtDayOfMonth: 1` of the trigger and the
  `SystemMessagePromptTemplate` type of the system message (27.09) — no behaviour change.
- **Braces in the system message** of the Basic LLM Chain pass the prompt templating unchanged (probe 3998).

---

## 9. Tests

`tests/hass-updates-5/` runs every Code node from `workflows/hass-updates-5.json` on the verdict log and the update
table as read on 27.09 (`hass-tables-2026-09-27.json`) and on the real documents: the window and its moves, the labels of every
case of September, the decisive verdict, flips, the package order and budget, every rejection rule of the checker with
the real Fable answer of the probe, the digest at maximum length with `< & "`, the failed insert. The contracts cover
WF5 too: the status table (a label for every status), the chat of the Updates Bot, the lint of the export.
