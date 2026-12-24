# Tests

Local tests of the HASS Update Agent: the code of every Code node, the contracts between the workflows, and static
checks of the exports. They need no n8n, no network, no credentials, and they never call a model.

## Run the tests

You need Node.js 24, the version CI uses. In the folder of the repository, run:

```bash
node --test "tests/**/*.test.js"
```

To run one file, pass its path, for example `node --test tests/hass-updates-4/plan-run.test.js`.

`ha-package-render.test.js` and `hass-updates-1/classify-template.test.js` render Home Assistant templates with Python
and Jinja2 (`pip install jinja2`), through `contracts/ha-jinja.js`. Without them these tests are skipped here; CI
installs Jinja2 and sets `HASS_REQUIRE_JINJA`, so there they run or fail.

CI (`.github/workflows/tests.yml`) runs the same command on every pull request and on `main`. Run the tests yourself
before you commit too: after you change a Code node in n8n, export the workflow to `workflows/` first, because the
tests read the code from there.

## What is where

| Path | What it holds |
|---|---|
| `tests/n8n-code-harness.js` | Runs the code of one Code node outside n8n (see below). |
| `tests/n8n-flow.js` | Runs a workflow from one node onwards: the routes between the nodes (see below). |
| `tests/hass-updates-<n>/` | The tests of HASS Updates *n*: one test file per Code node, `flow.test.js` for the routes, `fixtures.js` with the shared inputs, and `coverage.test.js`. |
| `tests/contracts/` | What a test of one node can't see: the contracts between the workflows and the checks of the exports. |
| `tests/scripts/` | `scripts/create-tables.js` and `scripts/update-workflow.js` against a fake n8n API, `deploy/data-tables.json` against the columns the workflows write, and `scripts/normalize-export.js`, with what `--public` leaves out. |

Some fixtures are recorded data, kept because n8n deletes executions after about 14 days:

- `hass-updates-2/replay-nginx-proxy-manager.js`: one full verdict run, the answer of the agent included.
- `hass-updates-2/release-notes/`: GitHub and npm releases, an HA blog post and the list of HA components, as
  recorded.
- `hass-updates-2/alerts.json`: the alert feed of Home Assistant with the alert fixed in Core 2026.12.2.
- `hass-updates-4/logs.js`: add-on journal lines in the formats Home Assistant returns.
- `hass-updates-5/hass-tables-2026-09-27.json`: the verdict log and the update table of one instance, for the audit.

Fixtures hold no real address, chat ID or token.

## How a Code node runs here

`runCode()` in `tests/n8n-code-harness.js` reads the `jsCode` of the node from the export in `workflows/`, so a test
always runs what is in git. It runs the code in its own vm context with the same globals that n8n's task runner gives
a Code node: `URL`, `URLSearchParams`, `fetch`, `structuredClone` and `crypto` don't exist there, and using one fails
here as it does in n8n. The vm context is not a security boundary: a test runs the code of the exports and of
`tests/` with your rights, so don't run the tests on a branch you haven't read.

```js
const { loadWorkflow, runCode } = require('../n8n-code-harness');

const { row } = require('./fixtures');           // in tests/hass-updates-4/

const WF = loadWorkflow('hass-updates-4.json');
const { items, logs } = await runCode({
  workflow: WF,
  node: 'Code: plan run',
  input: [row()],                    // the items that reach the node: one approved add-on row
  now: '2026-09-22T08:00:00.000Z',   // Date is frozen at this time
});
// items[0]._action === 'install': 10:00 in Europe/Berlin, inside the install window
```

The harness emulates the parts of the Code node API that the workflows use:

| In the code | In the test |
|---|---|
| `$input`, `$json` | `input` |
| `$('<node>').item`, `.first()`, `.all()` | `refs`; `.item` is the item with the same index as the current input item. A node missing from `refs` throws, as a node that didn't run does in n8n. |
| `$('<node>').params` | the parameters of that node in the export |
| `$execution.id`, `.mode`, `.customData` | `execution`, `customData` |
| `$getWorkflowStaticData('global')` | `staticData` (changed in place, as in n8n) |
| `$env` | `env` |
| `$runIndex` | `runIndex` |
| `$now` | `now` and `timezone` (default `Europe/Berlin`) |
| `this.helpers.httpRequest()` | `http`: a function that gets the request options and returns the answer or throws |
| `Code: pick locale` | `locale` (default `en`): a node that reads it gets its output without listing it in `refs` |

`runCode()` returns the output items, the lines the code logged, and the static and custom data after the run.

## How a flow runs here

A test of one Code node can't see what lies between the nodes: an IF whose branches are swapped, a connection that
leads elsewhere, a branch that runs before the one it depends on. `runFlow()` in `tests/n8n-flow.js` runs the export
from one node onwards:

- Code nodes run through `runCode()`, and `$('<node>')` gets what the nodes before them returned.
- IF and Switch are evaluated from their conditions in the export.
- Every other node — HTTP Request, Data Table, Telegram, the AI nodes — answers from `pins`, as a pinned node does in a
  test run of n8n. A node without a pin stops the run with an error, so a test names every outside call it expects.
- A pinned answer with `error` is a failed call: it stops the run unless the node continues on error, as in n8n, and
  goes to the error output where the node has one. A pin given as a function gets the items and the run, and
  `run.param(node, key, item)` evaluates a parameter of that node, such as the body or the address it would send.
- Always Output Data and Execute Once work as in n8n. The Code nodes of one run share `$execution.customData`, and
  the static data of the workflow if the test passes it. A Loop goes on only while its branch brings the items back.
- The branches of one output run top to bottom by canvas position, as n8n runs them.

```js
const r = await runFlow({ workflow: WF, start: 'Trigger: press', env: ENV, now: NOW, pins: {
  'Trigger: press': [fetched(press())],
  'Table: get row': [row()],
  // … every node outside n8n that the run reaches
} });
r.ran('Table: write decision');   // true or false
r.order;                          // the nodes in the order they ran
r.output('Code: build reply');    // the items a node returned
r.failed;                         // the message of a Stop and Error node, or null
```

## Rules

- **Every Code node has a test file.** `coverage.test.js` of each workflow lists its Code nodes and fails when one is
  missing from the list.
- **A known gap is a `todo` test.** It is reported but doesn't fail the run, and it names its GitHub issue. When the gap is fixed, remove `todo`.
- **Model answers are fixtures.** No test calls a model or any other service.
- **A change a contract sees updates the contract in the same commit**, for example a new `HassUpdates` status in the
  table of `statuses.test.js`.

## Contract tests

| File | What it checks |
|---|---|
| `buttons.test.js` | The buttons that HASS Updates 2 and 4 send, and the keyboards HASS Updates 3 redraws, parse in HASS Updates 3 → `Code: parse press`, fit Telegram's 64 bytes, and come from the one chat HASS Updates 3 accepts. The test button of HASS Updates 0 is answered as unknown, without a write. |
| `error-handler.test.js` | The alert text of Global Error Handler renders for an error of a run, an error of a trigger, and the test alert of HASS Updates 0. |
| `statuses.test.js` | One table of how each workflow treats each `HassUpdates` status, measured by running the real Code nodes. A new status or a changed status list means updating the table. |
| `classes.test.js` | «Install» in HASS Updates 3 approves exactly the update classes HASS Updates 4 installs. |
| `lint.test.js` | The exports: `$('<node>')` references, expression syntax, raw `{{` only in the two template calls to HA (the classify template of WF1, the setup template of WF0), whose bodies stay plain JSON, never an expression, the `HassUpdates` write nodes, Switch rules against the actions the code emits, no secrets, no table or project IDs, HA calls through the Supervisor proxy, no sandbox-missing globals in Code nodes, no HTTP Request node asking the Supervisor about an add-on. |
| `addon-info.test.js` | `Code: read addon info` (HASS Updates 2 and 4) passes on only the fields the workflows use, never the add-on options. |
| `ha-package.test.js` | `ha/packages/hass_update_agent.yaml` has the helpers the workflows stamp, with settings that match how often they run. |
| `ha-package-render.test.js` | The templates of the silence automation, rendered with Jinja2: fresh stamps, a silent workflow, a stamp never set, the once-a-day push. |
| `outside-calls.test.js` | Every call outside n8n: the method, the address and the timeout of each HTTP node; the credential of the guide for each service; the messages and run-stopping GitHub reads of an unattended run tried three times. |
| `key-parameters.test.js` | Parameters that decide a run and that no test of a Code node sees: the install call, error workflows, the edges of Global Error Handler, the trigger and the table filters of HASS Updates 3, what the setup check asks, the schedules, the verdict schema against the validator, execution order v1. |
| `table-mappings.test.js` | Every Data Table write copies the field of the same name into a column of its table; the logs write every column. |
| `locales.test.js` | The message catalogues in `locales/`, that every `Code: pick locale` is the current build, and how the node picks a language. |
| `docs.test.js` | The reference docs name no versions or test counts, and no Code node names a credential that step 4 of `docs/hass-update-agent/deploy.md` doesn't create. |

## Texts and languages

Message texts live in `locales/<language>.json`. After you change one, run `node scripts/build-locales.js`, then
paste the new `dist/pick-locale.js` into `Code: pick locale` of every workflow that has it; `locales.test.js` fails
until the exports carry the new build. How to add a language: `locales/README.md`.

A locale that is only on your computer (listed in `.gitignore`) is never committed. Its tests run where the file
exists and are skipped elsewhere, for example in CI.
