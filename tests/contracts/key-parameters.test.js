'use strict';
// Parameters that decide what a run does and that no test of a Code node can see: where the install goes, which errors
// stop a run, where an error ends up, which presses reach the workflow. The mutation review of 30.10 changed each of
// them without a test failing (history §8 item 87).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadWorkflow } = require('../n8n-code-harness');

const fs = require('fs');
const path = require('path');

const WF0 = loadWorkflow('hass-updates-0.json');
const WF2 = loadWorkflow('hass-updates-2.json');
const WF3 = loadWorkflow('hass-updates-3.json');
const WF4 = loadWorkflow('hass-updates-4.json');
const GEH = loadWorkflow('global-error-handler.json');
const PACKAGE = fs.readFileSync(path.join(__dirname, '..', '..', 'ha', 'packages', 'hass_update_agent.yaml'), 'utf8')
  .replace(/\r\n/g, '\n');
const node = (wf, name) => {
  const n = wf.nodes.find(x => x.name === name);
  assert.ok(n, `${wf.name} → ${name}`);
  return n;
};
const next = (wf, name) => wf.connections[name].main[0].map(c => c.node);

test('HASS Updates 4 · Install and verify → HTTP POST: HA update install: the call and how its errors go on', () => {
  const n = node(WF4, 'HTTP POST: HA update install');
  assert.equal(n.parameters.method, 'POST');
  assert.equal(n.parameters.url, 'http://supervisor/core/api/services/update/install');
  // Code: install result reads a timeout as "HA carries on" and takes every error as an item.
  assert.equal(n.parameters.options.timeout, 30000);
  assert.equal(n.onError, 'continueRegularOutput');
  assert.deepEqual(next(WF4, n.name), ['Code: install result']);
});

test('HASS Updates 4 · Install and verify → Table: get busy rows: any of the four statuses, or installed within a day', () => {
  const p = node(WF4, 'Table: get busy rows').parameters;
  assert.deepEqual(p.filters.conditions, [
    { keyName: 'Status', keyValue: 'approved' },
    { keyName: 'Status', keyValue: 'installing' },
    { keyName: 'Status', keyValue: 'verifying' },
    { keyName: 'Status', keyValue: 'awaiting_reboot' },
    { keyName: 'InstalledAt', condition: 'gt', keyValue: '={{ $now.minus({ hours: 24 }).toISO() }}' },
  ]);
  // Any condition is the default of a Get node, and the UI strips it (CLAUDE.md). All of them would match no row.
  assert.ok(p.matchType === undefined || p.matchType === 'anyCondition', String(p.matchType));
  assert.equal(p.returnAll, true);
});

test('HASS Updates 3 · Verdict buttons → HTTP POST: HA host reboot: after the reply, its errors to Code: check reboot', () => {
  const n = node(WF3, 'HTTP POST: HA host reboot');
  assert.equal(n.parameters.method, 'POST');
  assert.equal(n.parameters.url, 'http://supervisor/core/api/services/hassio/host_reboot');
  assert.equal(n.parameters.jsonBody, '{}');
  // The reboot takes the run down with it: every error is an item, Code: check reboot tells a refusal from that.
  assert.equal(n.onError, 'continueRegularOutput');
  assert.notEqual(n.retryOnFail, true, 'one reboot, never a second one');
  assert.deepEqual(next(WF3, n.name), ['Code: check reboot']);
  assert.deepEqual(next(WF3, 'IF: reboot press'), ['IF: host reboot']);
  assert.equal(node(WF3, 'IF: reboot press').parameters.conditions.conditions[0].leftValue,
    "={{ $('Code: build reply').first().json._reboot }}");
  // The same press restarts Home Assistant for a HACS row (history §8 item 74): only an OS row reboots the host.
  assert.deepEqual(next(WF3, 'IF: host reboot'), ['HTTP POST: HA host reboot']);
  assert.deepEqual(WF3.connections['IF: host reboot'].main[1].map(c => c.node), ['HTTP POST: HA core restart']);
  assert.equal(node(WF3, 'IF: host reboot').parameters.conditions.conditions[0].leftValue,
    "={{ $('Code: plan decision').first().json._class === 'os' }}");
});

test('HASS Updates 3 · Verdict buttons → HTTP POST: HA core restart: like the host reboot, for a HACS row', () => {
  const n = node(WF3, 'HTTP POST: HA core restart');
  const reboot = node(WF3, 'HTTP POST: HA host reboot');
  assert.equal(n.parameters.url, 'http://supervisor/core/api/services/homeassistant/restart');
  assert.deepEqual({ ...n.parameters, url: null }, { ...reboot.parameters, url: null });
  assert.equal(n.onError, 'continueRegularOutput');
  assert.notEqual(n.retryOnFail, true, 'one restart, never a second one');
  assert.deepEqual(next(WF3, n.name), ['Code: check reboot']);
});

// History §8 item 91: presses arrive at Trigger: button webhook (HASS_UPDATES_BUTTONS webhook) or are fetched by Code:
// sync buttons and handed one by one to Trigger: press (poll, the default). Code: parse press checks the chat.
test('HASS Updates 3 · Verdict buttons → Trigger: button webhook: POST on a fixed path, answered at once, only with the secret', () => {
  const n = node(WF3, 'Trigger: button webhook');
  assert.equal(n.type, 'n8n-nodes-base.webhook');
  const p = n.parameters;
  assert.equal(p.httpMethod, 'POST');
  assert.equal(p.path, 'hass-update-agent/buttons');
  // Telegram waits for nothing: a long run (a reboot) must not make it deliver the press again.
  assert.equal(p.responseMode || 'onReceived', 'onReceived');
  assert.equal(p.authentication || 'none', 'none');
  assert.equal(p.options.onlyRunIf, "={{ String($env.HASS_UPDATES_BUTTONS || '').trim().toLowerCase() === 'webhook' && "
    + "($json.headers || {})['x-telegram-bot-api-secret-token'] === $workflow.id + '_buttons' }}");
  assert.deepEqual(next(WF3, n.name), ['Code: check webhook press']);
  assert.deepEqual(next(WF3, 'Code: check webhook press'), ['Code: pick locale']);
  assert.deepEqual(next(WF3, 'Trigger: press'), ['Code: pick locale']);
  assert.equal(node(WF3, 'Trigger: press').parameters.inputSource, 'passthrough');
  assert.ok(!WF3.nodes.some(x => x.type === 'n8n-nodes-base.telegramTrigger'), 'no Telegram Trigger: it would set its own webhook');
});

test('HASS Updates 3 · Verdict buttons → the poll: every minute, one run of this workflow per press, an outage fails once', () => {
  const t = node(WF3, 'Trigger: poll buttons');
  assert.deepEqual(t.parameters.rule.interval, [{ field: 'minutes', minutesInterval: 1 }]);
  assert.deepEqual(next(WF3, t.name), ['Code: sync buttons']);
  assert.deepEqual(next(WF3, 'Code: sync buttons'), ['IF: buttons fault']);
  assert.deepEqual(WF3.connections['IF: buttons fault'].main.map(o => o.map(c => c.node)),
    [['Fail: buttons unreachable'], ['Execute: each press']]);
  assert.equal(node(WF3, 'Fail: buttons unreachable').parameters.errorMessage, '={{ $json._fault }}');
  const e = node(WF3, 'Execute: each press');
  assert.deepEqual(e.parameters.workflowId, { __rl: true, value: '={{ $workflow.id }}', mode: 'id' });
  assert.equal(e.parameters.mode, 'each');
  // One press after the other, in the order pressed: an Install and its Cancel must not race.
  assert.notEqual((e.parameters.options || {}).waitForSubWorkflow, false);
  // A failed press fails its own run, which alerts through Global Error Handler; a second alert from here would repeat it.
  assert.equal(e.onError, 'continueRegularOutput');
  assert.equal(WF3.connections[e.name], undefined);
  // A run every minute must not be kept: n8n keeps 10000 executions in all (CLAUDE.md, history §8 item 91).
  assert.equal(WF3.settings.saveDataSuccessExecution, 'none');
});

test('HASS Updates 3 · Verdict buttons → Table: get row: the one row of the press, and an item when it is gone', () => {
  const n = node(WF3, 'Table: get row');
  assert.deepEqual(n.parameters.filters.conditions, [{ keyValue: '={{ $json.rowId }}' }]);   // default column id, eq
  assert.equal(n.alwaysOutputData, true);   // Code: plan decision reads {} as "not found"
});

test('HASS Updates 3 · Verdict buttons → Table: write decision: an item when the compare-and-set matches nothing', () => {
  assert.equal(node(WF3, 'Table: write decision').alwaysOutputData, true);   // Code: build reply reads {} as a lost write
});

test('HASS Updates 3 · Verdict buttons → Table: reread row: the row of the press, and an item when it is gone', () => {
  const n = node(WF3, 'Table: reread row');
  assert.deepEqual(n.parameters.filters.conditions, [{ keyValue: "={{ $('Code: plan decision').first().json._rowId }}" }]);
  assert.equal(n.alwaysOutputData, true);   // Code: build reply reads {} as "not found"
});

test('HASS Updates 3 · Verdict buttons → Telegram: press lost: only when the reply says so, with its text', () => {
  const p = node(WF3, 'Telegram: press lost').parameters;
  assert.equal(p.text, "={{ $('Code: build reply').first().json.lostText }}");
  const condition = node(WF3, 'IF: press lost').parameters.conditions.conditions[0];
  assert.equal(condition.leftValue, "={{ $('Code: build reply').first().json._lost }}");
  assert.equal(condition.operator.operation, 'true');
});

test('HASS Updates 1 to 5 report their errors to Global Error Handler; the setup check shows its own', () => {
  // A public export has neither id: the deployer selects the error workflow (deploy.md step 5).
  for (const i of [1, 2, 3, 4, 5]) {
    assert.equal(loadWorkflow(`hass-updates-${i}.json`).settings.errorWorkflow, GEH.id, `HASS Updates ${i}`);
  }
  assert.equal(loadWorkflow('hass-updates-0.json').settings.errorWorkflow, undefined);
});

// v1 runs one branch to its end before the next, top to bottom on the canvas: the sticky notes that ask for an order
// and the flow tests (tests/n8n-flow.js) count on it. v0 runs the nodes breadth first.
test('every workflow runs in execution order v1', () => {
  for (const file of ['hass-updates-0.json', 'hass-updates-1.json', 'hass-updates-2.json', 'hass-updates-3.json',
    'hass-updates-4.json', 'hass-updates-5.json', 'global-error-handler.json']) {
    assert.equal(loadWorkflow(file).settings.executionOrder, 'v1', file);
  }
});

test('Global Error Handler: both triggers lead to the message, and the message goes to the alert chat', () => {
  const error = GEH.nodes.find(n => n.type === 'n8n-nodes-base.errorTrigger');
  assert.ok(error);
  assert.deepEqual(next(GEH, error.name), ['Send a text message']);
  assert.deepEqual(next(GEH, 'Trigger: alert test'), ['Send a text message']);
  assert.equal(node(GEH, 'Send a text message').parameters.chatId, '={{ $env.HASS_UPDATES_ALERT_CHAT_ID }}');
});

// The setup check answers "Closed" for the 502 of the proxy of the guide at this address (history §8 items 86, 87):
// pointed anywhere else, it would report a closed editor that it never asked about.
test('HASS Updates 0 · Setup check → HTTP GET: n8n public editor asks WEBHOOK_URL for rest/settings', () => {
  assert.equal(node(WF0, 'HTTP GET: n8n public editor').parameters.url,
    "={{ String($env.WEBHOOK_URL || '').trim().replace(/\\/*$/, '/') + 'rest/settings' }}");
});

test('HASS Updates 0 · Setup check → HTTP POST: HA setup template looks for the helpers and the automation of the package', () => {
  const template = JSON.parse(node(WF0, 'HTTP POST: HA setup template').parameters.jsonBody).template;
  const asked = /\{% set ids = \[([^\]]*)\] %\}/.exec(template)[1].split(',').map(s => s.trim().replace(/^'|'$/g, '')).sort();
  const section = /^input_datetime:\n([\s\S]*?)(?=^\S)/m.exec(PACKAGE)[1];
  const helpers = [...section.matchAll(/^ {2}(\w+):$/gm)].map(m => `input_datetime.${m[1]}`).sort();
  assert.deepEqual(asked, helpers);
  const automation = /^ {2}- id: (\w+)$/m.exec(PACKAGE)[1];
  assert.ok(template.includes(`selectattr('attributes.id', 'eq', '${automation}')`), automation);
});

// The schedules of CLAUDE.md, the guide and the silence limits of the package (tests/contracts/ha-package.test.js).
test('the schedules: WF1 21:00, WF2 21:30, WF4 every 20 minutes, WF5 on the 1st at 22:00', () => {
  const rule = (file) => loadWorkflow(file).nodes.find(n => n.type === 'n8n-nodes-base.scheduleTrigger').parameters.rule.interval;
  assert.deepEqual(rule('hass-updates-1.json'), [{ triggerAtHour: 21 }]);
  assert.deepEqual(rule('hass-updates-2.json'), [{ triggerAtHour: 21, triggerAtMinute: 30 }]);
  assert.deepEqual(rule('hass-updates-4.json'), [{ field: 'minutes', minutesInterval: 20 }]);
  // triggerAtDayOfMonth 1 is the default, which the UI strips (CLAUDE.md "Data Table filter via MCP")
  const audit = rule('hass-updates-5.json');
  assert.deepEqual(audit.map(({ triggerAtDayOfMonth, ...r }) => r), [{ field: 'months', triggerAtHour: 22 }]);
  assert.ok([undefined, 1].includes(audit[0].triggerAtDayOfMonth));
});

test('the verdict schema the model gets allows exactly the values Code: validate verdict accepts', () => {
  const schema = JSON.parse(node(WF2, 'Parser: verdict schema').parameters.inputSchema);
  const code = node(WF2, 'Code: validate verdict').parameters.jsCode;
  const list = (name) => JSON.parse(new RegExp(`const ${name}\\s*=\\s*(\\[[^\\]]*\\])`).exec(code)[1].replace(/'/g, '"'));
  assert.deepEqual(schema.properties.verdict.enum, list('VERDICTS'));
  assert.deepEqual([...schema.properties.confidence.enum].sort(), [...list('CONFIDENCES')].sort());
  assert.deepEqual([...schema.properties.risk.enum].sort(), [...list('RISKS')].sort());
});

// Every message the agent sends: the field its Code node builds, sent as HTML, which that node escapes. Without a parse
// mode the Telegram node of n8n sends Markdown, where one _ or * of a setting name, an error body or a status fails the
// whole message (history §8 item 92). Callback answers (resource callback) carry no text field of their own here.
const MESSAGES = {
  'HASS Updates 0 · Setup check → Telegram: send report': ['={{ $json.text }}', 'HTML'],
  'HASS Updates 2 · AI verdict → Telegram: send verdict': ['={{ $json._tg.text }}', 'HTML'],
  'HASS Updates 2 · AI verdict → Telegram: send no verdict': ['={{ $json._tg.text }}', 'HTML'],
  'HASS Updates 2 · AI verdict → Telegram: webhook alert': ['={{ $json.text }}', 'HTML'],
  'HASS Updates 2 · AI verdict → Telegram: hardware alert': ['={{ $json.text }}', 'HTML'],
  'HASS Updates 2 · AI verdict → Telegram: security alert': ['={{ $json.text }}', 'HTML'],
  'HASS Updates 3 · Verdict buttons → Telegram: press lost': ["={{ $('Code: build reply').first().json.lostText }}", 'HTML'],
  'HASS Updates 3 · Verdict buttons → Telegram: test reply': ["={{ $('Code: pick locale').first().json._i18n.strings['setup.buttons.test'].replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }}", 'HTML'],
  'HASS Updates 4 · Install and verify → Telegram: send result': ['={{ $json.text }}', 'HTML'],
  'HASS Updates 4 · Install and verify → Telegram: send done': ['={{ $json.text }}', 'HTML'],
  'HASS Updates 4 · Install and verify → Telegram: send reboot': ['={{ $json.text }}', 'HTML'],
  'HASS Updates 5 · Monthly audit → Telegram: audit digest': ["={{ $('Code: build digest').first().json.Digest }}", 'HTML'],
  'Global Error Handler → Send a text message': [null, 'HTML'],   // its text is rendered in error-handler.test.js
};

test('every Telegram message sends the text its Code node built, in the parse mode that text is made for', () => {
  const seen = [];
  for (const file of ['hass-updates-0.json', 'hass-updates-1.json', 'hass-updates-2.json', 'hass-updates-3.json',
    'hass-updates-4.json', 'hass-updates-5.json', 'global-error-handler.json']) {
    const wf = loadWorkflow(file);
    for (const n of wf.nodes.filter(x => x.type === 'n8n-nodes-base.telegram' && (x.parameters.resource || 'message') === 'message')) {
      const at = `${wf.name} → ${n.name}`;
      seen.push(at);
      assert.ok(MESSAGES[at], `${at} is listed here`);
      const [text, mode] = MESSAGES[at];
      if (text !== null) assert.equal(n.parameters.text, text, at);
      assert.equal((n.parameters.additionalFields || {}).parse_mode, mode, at);
    }
  }
  assert.deepEqual(seen.sort(), Object.keys(MESSAGES).sort());
  assert.deepEqual(Object.entries(MESSAGES).filter(([, [, mode]]) => mode !== 'HTML').map(([at]) => at), []);
  // The correction of a lost press answers the message it corrects.
  assert.equal(node(WF3, 'Telegram: press lost').parameters.additionalFields.reply_to_message_id,
    "={{ $('Code: build reply').first().json.telegramBody.message_id }}");
});
