'use strict';
// Parameters that decide what a run does and that no test of a Code node can see: where the install goes, which errors
// stop a run, where an error ends up, which presses reach the workflow. The mutation review of 30.10 changed each of
// them without a test failing (history §8 item 87).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadWorkflow } = require('../n8n-code-harness');

const WF3 = loadWorkflow('hass-updates-3.json');
const WF4 = loadWorkflow('hass-updates-4.json');
const GEH = loadWorkflow('global-error-handler.json');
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

test('HASS Updates 4 · Install and verify → Table: get busy rows: any of the three statuses', () => {
  const p = node(WF4, 'Table: get busy rows').parameters;
  assert.deepEqual(p.filters.conditions, [
    { keyName: 'Status', keyValue: 'approved' },
    { keyName: 'Status', keyValue: 'installing' },
    { keyName: 'Status', keyValue: 'verifying' },
  ]);
  // Any condition is the default of a Get node, and the UI strips it (CLAUDE.md). All of them would match no row.
  assert.ok(p.matchType === undefined || p.matchType === 'anyCondition', String(p.matchType));
  assert.equal(p.returnAll, true);
});

test('HASS Updates 3 · Verdict buttons → Trigger: button press: only presses, and no chat restriction', () => {
  const p = node(WF3, 'Trigger: button press').parameters;
  assert.deepEqual(p.updates, ['callback_query']);
  // Restrict to Chat IDs drops every press (CLAUDE.md "Known, do not touch"); Code: parse press checks the chat.
  assert.deepEqual(p.additionalFields, {});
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

test('Global Error Handler: both triggers lead to the message, and the message goes to the alert chat', () => {
  const error = GEH.nodes.find(n => n.type === 'n8n-nodes-base.errorTrigger');
  assert.ok(error);
  assert.deepEqual(next(GEH, error.name), ['Send a text message']);
  assert.deepEqual(next(GEH, 'Trigger: alert test'), ['Send a text message']);
  assert.equal(node(GEH, 'Send a text message').parameters.chatId, '={{ $env.HASS_UPDATES_ALERT_CHAT_ID }}');
});
