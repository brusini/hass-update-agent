'use strict';
// Code: final report — the two test messages join the report; one row per check for the table view; the message of
// Fail: setup gaps says what failed and how to fix it, also when Telegram is unreachable.
const test = require('node:test');
const assert = require('node:assert/strict');
const { WF, httpError, finalReport } = require('./fixtures');

test('all delivered: 21 rows, all passed', async () => {
  const rows = await finalReport();
  assert.equal(rows.length, 21);
  assert.deepEqual(Object.keys(rows[0]), ['Area', 'Check', 'Status', 'Detail', 'Fix', '_allPassed', '_message']);
  assert.ok(rows.every(r => r._allPassed === true && r._message === 'All 21 checks passed.'));
  assert.deepEqual(rows.slice(-2).map(r => [r.Check, r.Status]),
    [['Message to HASS_UPDATES_CHAT_ID', '✓ ok'], ['Message to HASS_UPDATES_ALERT_CHAT_ID', '✓ ok']]);
});

test('an alert chat the bot is not in: the run fails with the reason and the fix', async () => {
  const rows = await finalReport({ 'Telegram: send alert test': httpError('Bad Request: chat not found') });
  assert.ok(rows.every(r => r._allPassed === false));
  assert.equal(rows[0]._message, '1 check failed:\n• Telegram · Message to HASS_UPDATES_ALERT_CHAT_ID: Not delivered: ' +
    'Bad Request: chat not found. Fix: The chat ID in HASS_UPDATES_ALERT_CHAT_ID is wrong, or the bot never got a message ' +
    'there: open the chat with the bot and press Start (for a group, add the bot to it), then check HASS_UPDATES_ALERT_CHAT_ID.');
});

test('Telegram unreachable: nothing arrives, and n8n still shows every gap with its fix', async () => {
  const offline = httpError('getaddrinfo EAI_AGAIN api.telegram.org');
  const rows = await finalReport({ 'HTTP GET: Telegram get me': offline, 'HTTP GET: Telegram webhook info': offline,
    'Telegram: send report': offline, 'Telegram: send alert test': offline });
  const failed = rows.filter(r => r.Status === '✗ failed');
  assert.deepEqual(failed.map(r => r.Check), ['Bot', 'Button presses', 'Message to HASS_UPDATES_CHAT_ID',
    'Message to HASS_UPDATES_ALERT_CHAT_ID']);
  assert.match(rows[0]._message, /^4 checks failed:\n• Telegram · Bot: Telegram did not accept the bot: getaddrinfo EAI_AGAIN api\.telegram\.org\. Fix: n8n cannot reach api\.telegram\.org\./);
  assert.ok(failed.every(r => r.Fix), 'every failure has a fix');
});

test('a credential not selected in a Telegram node names the node and the credential', async () => {
  const rows = await finalReport({ 'Telegram: send report': httpError('Node does not have any credentials set') });
  assert.equal(rows.find(r => r.Check === 'Message to HASS_UPDATES_CHAT_ID').Fix,
    'Open the node Telegram: send report and select the credential Updates Bot.');
});

test('the alert test without a credential points at the bot of Global Error Handler, whatever it is called', async () => {
  // a bot of its own, or Updates Bot on an instance set up by the deployment guide
  const rows = await finalReport({ 'Telegram: send alert test': httpError('Node does not have any credentials set') });
  assert.equal(rows.find(r => r.Check === 'Message to HASS_UPDATES_ALERT_CHAT_ID').Fix,
    'Open the node Telegram: send alert test and select the credential that Global Error Handler uses.');
});

test('a wrong bot token points at the credential selected in the node', async () => {
  const unauthorized = httpError('401 - {"ok":false,"error_code":401,"description":"Unauthorized"}');
  const rows = await finalReport({ 'Telegram: send report': unauthorized, 'Telegram: send alert test': unauthorized });
  assert.deepEqual(rows.slice(-2).map(r => r.Fix), [
    'The credential selected in Telegram: send report holds a wrong bot token: paste the token from @BotFather.',
    'The credential selected in Telegram: send alert test holds a wrong bot token: paste the token from @BotFather.',
  ]);
});

test('wiring: the run ends red on a gap, with the message of the report', () => {
  const node = name => WF.nodes.find(n => n.name === name);
  const next = name => (WF.connections[name].main || []).map(o => (o || []).map(t => t.node));
  assert.deepEqual(next('Code: final report'), [['IF: all passed']]);
  assert.deepEqual(next('IF: all passed'), [['Skip: setup complete'], ['Fail: setup gaps']]);
  assert.equal(node('IF: all passed').executeOnce, true);
  assert.equal(node('Fail: setup gaps').parameters.errorMessage, '={{ $json._message }}');
  // every check runs on: its failure is a row, not a stop
  for (const n of WF.nodes.filter(x => /^(HTTP|Table|Telegram): /.test(x.name))) assert.equal(n.onError, 'continueRegularOutput', n.name);
  // a manual check only: no schedule, no error workflow that would need Telegram
  assert.deepEqual(WF.nodes.filter(n => /Trigger/i.test(n.type)).map(n => n.type), ['n8n-nodes-base.manualTrigger']);
  assert.equal(WF.settings.errorWorkflow, undefined);
});
