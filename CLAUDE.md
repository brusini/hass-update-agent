# HASS Update Agent — n8n workflows on Home Assistant

Home Assistant OS, n8n as an HA add-on (always the latest version — the add-on updates itself). Git holds exported
copies of the workflows; the live versions are in n8n, accessed via the n8n MCP server.

The facts of one instance — its addresses, the ids of its workflows and tables, SSH access — are not in this file. They go in a file of the checkout that this repository does not carry: a
`CLAUDE.local.md` or a file in `.claude/rules/`, both of which load with this file.

Documentation, code comments and log output are in English.

## Project

**HASS Update Agent** analyses and installs Home Assistant updates: six workflows, HASS Updates 0 · Setup check (WF0)
to HASS Updates 5 · Monthly audit (WF5), and Global Error Handler, the error workflow of WF1–WF5. It keeps its records
in three Data Tables: `HassUpdates`, the verdict log `HassVerdicts` and the audit log `HassAudits` (columns:
`deploy/data-tables.json`). Documentation: `docs/hass-update-agent/`; setting up a new instance:
`docs/hass-update-agent/deploy.md`.

Where documentation and workflows disagree, the workflows are right — fix the documents to match the nodes.
The reference documents (`architecture.md`, `wf*.md`) describe behaviour and name no versions, draft/published
labels or test counts: the deployed version is the `versionId` in `workflows/*.json`, and `history.md` is the
timeline with its version ids (`tests/contracts/docs.test.js` checks this).

## Workflows

| File | Workflow | Role |
|---|---|---|
| `workflows/hass-updates-0.json` | HASS Updates 0 · Setup check | setup check, run by hand: creates the Data Tables when missing, 28 checks (settings, tables, HA, the Marketplace, GitHub, Anthropic, Telegram) with a fix for every gap, red at `Fail: setup gaps`; a test alert through Global Error Handler, a «Test the buttons» button under the report, which HASS Updates 3 answers in the chat; no error workflow |
| `workflows/hass-updates-1.json` | HASS Updates 1 · Poll HA | poller, daily 21:00; heartbeat into HA (`input_datetime.hass_updates_last_poll`) |
| `workflows/hass-updates-2.json` | HASS Updates 2 · AI verdict | evaluator + AI agent + Telegram + verdict write-back, daily 21:30; checks the GitHub token and the WF3 webhook, heartbeat into HA (`input_datetime.hass_updates_last_evaluate`) |
| `workflows/hass-updates-3.json` | HASS Updates 3 · Verdict buttons | buttons of the verdict messages → decision in `HassUpdates`; every minute fetches the presses from Telegram (`HASS_UPDATES_BUTTONS: poll`, the default) or keeps its webhook registered (`webhook`), one run per press through `Trigger: press`; «Install» only for the classes WF4 installs, «↩️ Cancel» after it; «🔄 Reboot» under a new OS reboots the host, «🔄 Restart HA» under a HACS integration restarts HA |
| `workflows/hass-updates-4.json` | HASS Updates 4 · Install and verify | installer + verifier of `approved` add-on, core, OS and HACS rows, every 20 min, installs 10:00–19:59, then checks the add-on log or, for core and OS, the loaded integrations, for a HACS integration the config entries; a new OS waits in `awaiting_reboot` for «🔄 Reboot», a HACS integration for «🔄 Restart HA»; heartbeat into HA (`input_datetime.hass_updates_last_install_check`) |
| `workflows/hass-updates-5.json` | HASS Updates 5 · Monthly audit | verdict audit, 1st of the month 22:00: facts in code, Claude Fable 5.1 reads the cases, findings checked against the facts → `HassAudits` + Telegram digest; advice only |
| `workflows/global-error-handler.json` | Global Error Handler | Telegram alert into the alert chat; error workflow of WF1–WF5; `Trigger: alert test` takes the test alert of WF0 |

## Working rules

1. **Change nothing without explicit consent.** First show exactly what changes and in which node.
2. **One node at a time**; after every edit verify it (re-read the workflow through MCP).
3. **Executions only with a node filter.** Heavy nodes: HASS Updates 2 · AI verdict → `HTTP GET: GitHub releases` (~0.5 MB
   for core), `HTTP GET: HA blog post` (~80 KB) and `HTTP GET: Supervisor hardware info` (~74 KB, every run). For example `HTTP GET: HA states` (HASS Updates 1 · Poll HA) returns ~466
   entities — never pull it whole. An execution of HASS Updates 2 · AI verdict also returns, whatever the filter, the
   loop's rows with `Signals` and the raw answers of the search tools (tens of KB a row); `Code: build verdict log`
   and the rows of `HassVerdicts` carry `ConfigText` on top. For a verdict read `Code: format telegram` of one run,
   and `HassUpdates` rather than `HassVerdicts`. In general an execution read returns, outside the filter
   (`executionData.contextData`), the whole response body of every HTTP Request node that ran for real — a probe that
   reads `/api/config` or a log returns all of it (30.09); pinned nodes leave nothing there.
4. **Edits go into the unpublished version**; the published one runs on schedule.
   Offer publishing as a separate step, never publish yourself.
5. **Node names in Latin script, format `<Type>: <what it does>`.** The prefix is the node type or the system,
   followed by 2–3 lower-case words. Example: `Code: check entity`.
   - Prefixes: `Code`, `IF`, `Switch`, `Loop`, `Skip` (No Op), `Fail` (Stop and Error), `Trigger`,
     `Set` (Edit Fields), `File` (Extract from File), `XML`, `Image` (Edit Image), `Aggregate`,
     `Merge`, `AI` / `Model` / `Parser` for AI nodes, `Telegram` for Telegram (not `TG`); Data Table — `Table`.
   - HTTP Request — `HTTP <METHOD>: <System> <what it does>`, the method as set in the node, the system name keeps its
     capital: `HTTP POST: HA setup template`, `HTTP GET: GitHub releases`.
   - Exception: **AI agent tool nodes** (`github_search_issues`) — the model sees their name as the tool name;
     keep snake_case without a prefix.
   - Renaming an existing node is a separate edit under rule 2: the name is used in `$('<name>')` in the code and
     expressions of other nodes. After renaming, make sure the old name is gone everywhere.
   - Code comments and log output — English only.
   - The HASS Updates workflows follow this rule. Global Error Handler still has legacy names (`Send a text message`);
     rename only on explicit request.
6. **Data Table nodes:** a filter on the default column `id` with the default condition `eq` loses both fields in the
   JSON export once the UI saves the node; other columns stay. After any edit of such a node, remind the user to check
   the filter in the UI. Status writes are compare-and-set (`id` + expected `Status`), and an update node's column
   schema lists every column it does not write as not mapped — `docs/hass-update-agent/architecture.md` §5.
7. **Every fresh read of any workflow from n8n is a check against git.** Always, not only before an edit,
   and mandatory before any edit, so as not to overwrite someone else's changes:
   - `git status` clean, `git pull` — the local copy matches origin;
   - `versionId` from n8n matches `versionId` in `workflows/*.json`
     (exact check: `normalize-export.js --check`);
   - on a mismatch — export the current version from n8n to git (see "Export") and **commit before editing**
     (`Sync from n8n: <what changed>`), show the user what came in;
   - a workflow that is not in git yet — offer to add it to `workflows/`.
8. **After changes — commit.** Export the edited workflow from n8n to git, commit, and remind the user
   (and about publishing if the workflow is active). Push only when the user says so.
   Before pushing to a branch with a PR, check that the PR is still open.
9. **Node always together with its workflow.** In messages to the user write every node name with the workflow name,
   e.g. **HASS Updates 4 · Install and verify → Code: plan run**. UI instructions — short: workflow, node, what to
   change; no long explanations.
10. **A documentation task changes files only.** Do not change workflows in n8n, even if the list of findings
    contained node fixes: those need separate explicit consent. Reading n8n to check facts is fine.
11. **Never check out the branch of someone else's pull request in the working checkout or a worktree of it**, run no
    `node --test` or script on it and open no Claude session on it: read its diff on GitHub.
    Why: the tests run the code of the exports and of `tests/`, and a branch can bring `.claude/settings.json` hooks.

## Export n8n → git

1. `get_workflow_details` (full) → save the JSON response to a temporary file (scratchpad). A response too large for
   the context is saved to a file by the harness — pass that file to the script as is.
2. `node scripts/normalize-export.js <raw.json> workflows/<file>.json` — converts to the n8n export format
   (keys and order as with Download in the UI). The script keeps a fixed list of fields — MCP-only fields are
   dropped — always writes `pinData: {}`, and fills `meta: null`, `nodeGroups: []`, `tags: []` when missing.
3. `--check` only compares and exits 1 on drift (also when the target file is missing), 2 on a usage error or a raw
   file without nodes. It compares `versionId`, `nodes`, `connections`, `settings`, `name`, `active` — not `meta`,
   `tags`, `pinData`, `id`. Node order and object key order are ignored; the order of other array items (e.g. the
   targets inside `connections`) still counts.

`--public`, with or without `--check`, leaves out what belongs to one instance: the workflow, credential and webhook
ids, the error workflow, the target of `Execute: alert test`, and the name of a second Telegram credential. n8n gives
an import new ids. It is the form of the files in a public repository.

Difference from Download in the UI: no `meta.instanceId` (MCP does not return it) — irrelevant for import,
n8n fills in its own. Verified 2026-09-11 against a UI export: nodes, connections, settings identical.

## Update an instance through the n8n API

For an instance that n8n MCP does not reach, `scripts/update-workflow.js` replaces a workflow in place with a file
of `workflows/` (`push`, a version that is not published), publishes a chosen version (`publish`) and compares
(`status`); with `--ssh` it runs `curl` on a host that reaches n8n, and the API key stays there. Publishing follows
rule 4. Observed on n8n 3.2 (16.12.2026, a throwaway workflow):

- **`PUT /api/v1/workflows/{id}` republishes** a published workflow at once unless the query says
  `publishIfActive=false`; the script always sends it. A version whose nodes changed then leaves the published one
  running.
- **Settings have no versions:** a changed setting is in effect at once, and n8n restarts the triggers of the
  published version. `binaryMode` cannot be set through the API; settings the body leaves out stay.
- A credential `{ id: null, name }` is bound by its name and type in the workflow's project; `staticData` stays when
  the body leaves it out; n8n gives a node with a webhook (a Telegram node too) a `webhookId` of its own.
- The CLI is no substitute: `import:workflow` unpublishes a workflow with the same id and replaces its settings.
- From Git Bash set `MSYS_NO_PATHCONV=1`: it rewrites an argument such as `/data/…` into a Windows path.

## Tests

Code nodes are tested locally, without n8n and without model calls: `node --test "tests/**/*.test.js"`. How the
harness runs a node, the layout and every contract test: [`tests/README.md`](tests/README.md).

- After changing a Code node in n8n and exporting it, run the tests before committing. CI
  (`.github/workflows/tests.yml`, on every pull request and on `main`) does not replace that run.
- `coverage.test.js` fails when a Code node has no test file. Known gaps are `todo` tests: reported, but they do not
  fail the run; when a gap is fixed, drop its `todo`.
- A change that a contract test in `tests/contracts/` sees updates that test in the same commit: a new or changed
  `HassUpdates` status → the table of `statuses.test.js`; the installable classes → `classes.test.js`; a credential
  a Code node names → step 4 of `docs/hass-update-agent/deploy.md` (`docs.test.js`).
- Texts: `locales/*.json` → `node scripts/build-locales.js` → `dist/pick-locale.js`, the code of `Code: pick locale`
  (`locales/README.md`). A local-only locale (git-ignored) is never committed or pushed;
  its tests skip where it is absent.

## n8n MCP behaviour

Observed in real work (2026-09-11); unverified points are marked.

- **Visibility:** only workflows with `availableInMCP: true` (currently every workflow in the table).
- **`get_workflow_details` with `detailLevel: execution`** returns `versionId` but no nodes: fine for a version
  check, not for verifying content after an edit.
- **A small workflow comes back inline**, not as a file (HASS Updates 3 · Verdict buttons, 30.09; since the locale
  build it is large enough to come as a file, 23.10): there is no raw
  file for `normalize-export.js`. Read each edit back with `get_workflow_versions_diff` (it prints the old and the
  new value of every changed field), run a mock, and write the export as the local draft with the new `versionId`,
  normalised by the script; say so in the commit (`docs/hass-update-agent/history.md` §8 item 76).
  Byte-exact instead (27.10, HASS Updates 0 · Setup check): run `n8n export:workflow --id=<id> --output=/tmp/x.json`
  inside the n8n container on the Home Assistant host (`sudo docker exec app_6560bdea_hass-n8n …`) with the environment of the main
  `n8n` process (`/proc/<pid>/environ`: the CLI needs its DB settings), print the file and delete it; the export is
  an array of one workflow, `verify.js` / `normalize-export.js --check` take its element.
- **`update_workflow`** saves the batch atomically; every save is a new version in the history, author
  "… (via MCP)". Always pass `versionName` and `versionDescription`.
- **No "unbind credential" operation.** `setNodeCredential` only binds. Workaround in one batch:
  `removeNode` + `addNode` with the same `id`, name, parameters, position and the needed credentials + `addConnection`
  for every input and output.
- **`addNode` loses node-level settings.** `onError` is lost for sure; treat `alwaysOutputData`, `executeOnce`,
  `retryOnFail` as at risk too (unverified). After re-creating, restore them with `setNodeSettings` and re-read the
  node. Sign of a lost `onError`: warning `INVALID_OUTPUT_INDEX` in the `update_workflow` response.
- **Order in JSON:** a re-created node moves to the end of `nodes`, its keys in `connections` to the end of the object;
  the same happens to `connections` keys after `renameNode`. In a git diff this is noise, not a logic change;
  `normalize-export.js --check` ignores node and key order.
- **`meta`:** MCP edits add `aiBuilderAssisted` and `builderVariant` — harmless.
- **The note "credentials must be configured manually"** after `addNode` of an HTTP Request concerns only automatic
  credential assignment; credentials passed explicitly in the node object are kept (verified).
- **Version history is trimmed by retention.** `get_workflow_versions_diff` from an old `versionId` (e.g. from git)
  may return "not found". Then: `get_workflow_history` (who saved) + a diff between the surviving versions.
- **`renameNode` does not rewrite `$('<name>')` references** in Code-node code (verified 2026-09-11: after renaming
  `Check entity` the code of `Resolve repo` kept `$('Check entity')` and broke). For `={{ $('<name>') }}` expressions in
  parameters unverified — always set them explicitly. It does rewrite connections of every type (`main`,
  `ai_languageModel`, `ai_outputParser`, `ai_tool`) (verified).
  So renaming a referenced node is **one atomic batch**: `renameNode` + `setNodeParameter` for every referencing node;
  before that find every `$('<old name>')` in the workflow, afterwards make sure none is left.
  The old name in comments and `console.log` inside code stays — harmless.
- **Version diff** (`get_workflow_versions_diff`) matches nodes by `id`: a rename is `changes.name`, and
  `connectionsAdded/Removed` stay empty.
- **`setNodeParameter` paths** (verified 2026-09-16): appending to an array (index = length, or `-`) fails — set the
  whole array (e.g. a Data Table `columns/schema`). A new key in an object works (`/columns/value/<NewColumn>`).
- **`versionName`** is limited to 80 characters; a longer one rejects the whole call.
- **Data Table filter via MCP:** `keyName` (default `id`) and `condition` (default `eq`) are real parameters and can be
  set; the UI strips them from the saved node when they equal the defaults (verified 2026-09-16). The same happens to
  `matchType: anyCondition` of a Get node (default; `allConditions` of the update nodes stays) — verified 2026-09-26
  on HASS Updates 4 · Install and verify → `Table: get busy rows`, no behaviour change. Likewise the Schedule Trigger's
  `triggerAtDayOfMonth: 1` and the `SystemMessagePromptTemplate` type of a Basic LLM Chain message (2026-09-27,
  HASS Updates 5 · Monthly audit), and the column type `string` of a Data Table create node, while the workflow
  settings gain `binaryMode: separate` (2026-12-07, HASS Updates 0 · Setup check).
- **Creating a workflow** (`create_workflow_from_code`, 2026-09-27, HASS Updates 5 · Monthly audit): build and test a
  local draft in `workflows/` first, create a skeleton, then set node settings, extra connections and long texts
  (code, prompts) with `update_workflow`, and compare every node by name with the draft before the export —
  `normalize-export.js --check` compares by node id, which a new workflow does not share with a draft.
- **UI autosaves** create versions authored by the user with `autosaved: true`, e.g. when nodes are moved.
  `get_workflow_versions_diff` does not report position changes — the git diff after export does.
- **A stale editor tab overwrites MCP edits** (2026-09-17): a tab opened before MCP edits autosaves its whole old
  state as soon as a node is moved, silently reverting them. Before the user touches a workflow in the UI after MCP
  edits, ask them to reload the tab. Right after such editing `unpublish_workflow` was refused ("being edited by a
  user in the editor") until the tab was closed; MCP edits the day before went through with the tab open.
- **Publish activates.** Publishing a workflow with a schedule trigger turns the schedule on.
- **`test_workflow`:** a pinned node does not evaluate its own parameters, so expressions in a pinned HTTP body stay
  untested — evaluate them locally. Branches run in Switch output order (verified 2026-09-16).
  `prepare_workflow_pin_data` lists Data Table nodes and the AI Agent under `nodesSkipped`: they run for real unless
  pinned — pin them explicitly (verified 2026-09-25). A node's error output cannot be reached with pins.
- **Code node runtime** (verified 2026-09-25, HASS Updates 2 · AI verdict mock run 3729): `$('<node>').params` returns the
  fields set in the workflow exactly as in the export (a hash of chosen fields matched the one computed from git);
  `$execution.customData` and `$getWorkflowStaticData('global')` work; `$env.N8N_VERSION` is not set in the add-on.
- **Code node sandbox has no `URL`** (verified 2026-10-27 in the task runner of n8n 2.45.3): the code runs in
  a `vm` context with the JavaScript built-ins plus `Buffer`, timers, `btoa`/`atob`, `TextEncoder`/`TextDecoder` (and
  their streams) and `FormData` — no `URL`, `URLSearchParams`, `fetch`, `structuredClone`, `crypto`. `new URL()`
  throws, so a `try { new URL(…) } catch` silently takes the fallback (HASS Updates 2 · AI verdict's off-domain
  detector never fired). `tests/n8n-code-harness.js` runs the code in a vm context with the same globals, and
  `tests/contracts/lint.test.js` rejects these globals in every Code node.
- **Supervisor `/addons/<slug>/info` returns the add-on's `options` in plain text** (verified 2026-10-27, setup check
  run 7962, `/addons/self/info`): for n8n that is `env_vars_list` with every token and password. An HTTP Request node
  that calls it stores the whole body in the execution — readable in the UI and in every execution read. HASS
  Updates 2 and 4 read it in `Code: read addon info` (`this.helpers.httpRequest`, which the task runner exposes),
  which passes on only the fields they use; `tests/contracts/lint.test.js` keeps HTTP Request nodes off `/addons/`.
- **Several connections from one output** run one branch after another, top to bottom by canvas position (execution
  order v1, verified 2026-09-17, HASS Updates 2 · AI verdict mock runs 3034/3036): moving nodes can change the order. Where the
  order matters, keep a sticky note next to the nodes.
- **`execute_workflow` with `executionMode: production`** runs the published version; the execution shows mode
  `trigger` and uses the Error Workflow.
- **Renaming a workflow** (`setWorkflowMetadata` `name` / `description`, verified 2026-09-22) keeps `versionId` and
  `activeVersionId`: nothing to publish. The name is in the export (`name`), the description is not.
- **Workflow settings are not versioned** (`setWorkflowSettings`, verified 2026-10-22 when the pinned time zone was
  removed): the change takes effect on the live workflow at once and keeps `versionId` and `activeVersionId`, so there
  is no draft and nothing to publish. Treat a settings change as a live change; `timezone: "DEFAULT"` removes the key.
- **Restoring a draft:** `restore_workflow_version` to the published version creates a new draft with the same content
  (verified 2026-09-11). The UI then shows Publish because n8n compares version ids; publishing such a draft changes
  nothing — update `versionId` in git afterwards.

## Known, do not touch

- **Data Table nodes pick their table by name** (`mode: name`, 23.10; mock run 7422 resolved all three): do not
  rename `HassUpdates`, `HassVerdicts`, `HassAudits` or move them out of the project of the workflows.
  `tests/contracts/lint.test.js` keeps table and project ids out of the exports.
- **WF2 buttons are handled by HASS Updates 3 · Verdict buttons** (needs `TELEGRAM_UPDATES_BOT_TOKEN` in the n8n add-on environment).
  `HASS_UPDATES_BUTTONS` says how the presses come (`docs/hass-update-agent/history.md` §8 item 91): `poll`, the
  default, fetches them with `getUpdates` and removes any webhook of the bot; `webhook` registers
  `<WEBHOOK_URL>webhook/hass-update-agent/buttons` with the secret token `<workflow id>_buttons`. One bot per
  installation: a second reader of the bot takes its presses. No Telegram Trigger on the updates bot: n8n registers its
  webhook on publishing, which stops the poll. `Execute: each press` calls this workflow by `={{ $workflow.id }}`: a
  manual run calls the unpublished version.
- **HASS Updates 4 · Install and verify installs add-ons, core, the OS and HACS**, one row per run, 10:00–19:59; core
  and OS never within a day of each other, HACS with no day apart (owner, 09.11) and first among the approved rows
  (owner, 13.11: an integration from HACS may need its update for a new core; a core verdict lists the HACS updates
  still waiting). The OS update does not reboot the host by itself: the row waits in `awaiting_reboot` until the
  owner presses «🔄 Reboot» (HASS Updates 3 · Verdict buttons → `hassio.host_reboot`) or reboots by hand — WF4 never
  reboots on its own (owner, 05.11). A HACS integration waits the same way for «🔄 Restart HA» (→
  `homeassistant.restart`) or a restart by hand; a card or a theme needs none (owner, 09.11). `supervisor` is
  installed by hand: HASS Updates 3 · Verdict buttons does not approve it, HASS Updates 2 · AI verdict labels its
  first button «🖐 By hand» (the class list is in all three workflows; `docs/hass-update-agent/history.md` §8 items
  72, 74, 88).
- **HACS is the Marketplace since HA 2026.11** (a core integration, `marketplace`, same update entities): the class
  stays `hacs`; WF1 classifies `integration_entities('hacs') + integration_entities('marketplace')`. The Marketplace
  installs only for a user who accepted its warning, and WF4 calls as the system user Supervisor: accepted once from
  the terminal of an SSH app (`deploy.md` step 2), checked by HASS Updates 0 · Setup check → `Code: probe marketplace`
  (owner, 03.12; `docs/hass-update-agent/history.md` §8 item 90).
  Supervisor answers `/backups` with 403 for n8n, so `BackupSlug` is written empty — not needed (owner, 26.09): HA makes
  the backup itself; `docs/hass-update-agent/history.md` §8 item 31.
- **HA calls go through the Supervisor proxy** (`http://supervisor/core/api`, `$env.SUPERVISOR_TOKEN`, 27.10): no HA
  address or HA token in WF1, WF2 and WF4 except the add-on log (`tests/contracts/lint.test.js`).
- **Add-on logs come through the HA core proxy**, not Supervisor (role `default` sees only `/…/info`, and the
  Supervisor proxy answers 403): `<HASS_UPDATES_HA_URL>/api/hassio/addons/<slug>/logs` (default
  `https://homeassistant:8123`) with the admin credential `HA (local)` — HASS Updates 4 · Install and verify →
  `HTTP GET: HA addon log`. Journal times carry the local offset since the end of October (`11:57:30.272+01:00`),
  UTC without one before: `Code: check verify` reads both, with `Date.UTC` and the offset taken off
  (`docs/hass-update-agent/history.md` §8 item 89).
- **Open work is tracked in GitHub Issues** (https://github.com/brusini/hass-update-agent/issues): defects `bug`, features `enhancement`, owner decisions
  `decision`, security `security`. Do not write an open question, a TODO or a "later" into a file: open an issue
  (public: technical facts only, nothing of one instance) and cite it. `history.md` §7–§8 keep the decided and
  closed items; an open one is a single line with its number and its issue, as the audit of HASS Updates 5 reads
  the item numbers. A known gap in the tests stays a `todo` test and names its issue.
- **No secrets in node parameters.** Updates bot token → `$env.TELEGRAM_UPDATES_BOT_TOKEN` (Telegram accepts the
  token only in the URL path); chat ids → `$env.HASS_UPDATES_CHAT_ID` (the owner) and
  `$env.HASS_UPDATES_ALERT_CHAT_ID` (the error group, also Global Error Handler), the hardware the Supervisor cannot see
  → `$env.HASS_UPDATES_HARDWARE_NOTE` (HASS Updates 2 · AI verdict → `Code: build signals`); Supervisor →
  `$env.SUPERVISOR_TOKEN` (header in every HTTP node to `http://supervisor/`: the HA calls of WF1, WF2 and WF4 and the
  `HTTP GET: Supervisor … info` nodes; read in the code of `Code: read addon info`, WF2 and WF4); every other key is a
  credential (`docs/hass-update-agent/deploy.md` step 4). Scan for secrets before every workflow commit.
