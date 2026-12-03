'use strict';
// Code: final report — the two test messages and the one-bot check join the report; one row per check for the table
// view; the message of Fail: setup gaps says what failed and how to fix it, also when Telegram is unreachable.
const test = require('node:test');
const assert = require('node:assert/strict');
const { WF, httpError, finalReport } = require('./fixtures');

test('all delivered: 27 rows, all passed', async () => {
  const rows = await finalReport();
  assert.equal(rows.length, 27);
  assert.deepEqual(Object.keys(rows[0]), ['Area', 'Check', 'Status', 'Detail', 'Fix', '_allPassed', '_message']);
  assert.ok(rows.every(r => r._allPassed === true && r._message === 'All 27 checks passed.'));
  assert.deepEqual(rows.slice(-3).map(r => [r.Check, r.Status, r.Detail]), [
    ['Message to HASS_UPDATES_CHAT_ID', '✓ ok', 'Delivered.'],
    ['Message to HASS_UPDATES_ALERT_CHAT_ID', '✓ ok', 'Delivered by Global Error Handler.'],
    ['One bot', '✓ ok', 'TELEGRAM_UPDATES_BOT_TOKEN and the credential Updates Bot are the same bot, @example_updates_bot.'],
  ]);
});

test('an alert chat the bot is not in: the run fails with the reason and the fix', async () => {
  const rows = await finalReport({ 'Execute: alert test': httpError('Bad Request: chat not found') });
  assert.ok(rows.every(r => r._allPassed === false));
  assert.equal(rows[0]._message, '1 check failed:\n• Telegram · Message to HASS_UPDATES_ALERT_CHAT_ID: Not delivered: ' +
    'Bad Request: chat not found. Fix: The chat ID in HASS_UPDATES_ALERT_CHAT_ID is wrong, or the bot never got a message ' +
    'there: open the chat with the bot and press Start (for a group, add the bot to it), then check HASS_UPDATES_ALERT_CHAT_ID.');
});

test('Telegram unreachable: nothing arrives, and n8n still shows every gap with its fix', async () => {
  const offline = httpError('getaddrinfo EAI_AGAIN api.telegram.org');
  const rows = await finalReport({ 'HTTP GET: Telegram get me': offline, 'HTTP GET: Telegram webhook info': offline,
    'Telegram: send report': offline, 'Execute: alert test': offline });
  const failed = rows.filter(r => r.Status === '✗ failed');
  assert.deepEqual(failed.map(r => r.Check), ['Bot', 'Button presses', 'Message to HASS_UPDATES_CHAT_ID',
    'Message to HASS_UPDATES_ALERT_CHAT_ID']);
  assert.equal(rows.find(r => r.Check === 'One bot').Status, '! check');
  assert.match(rows[0]._message, /^4 checks failed:\n• Telegram · Bot: Telegram did not accept the bot: getaddrinfo EAI_AGAIN api\.telegram\.org\. Fix: n8n cannot reach api\.telegram\.org\./);
  assert.ok(failed.every(r => r.Fix), 'every failure has a fix');
});

test('a credential not selected in a Telegram node names the node and the credential', async () => {
  const rows = await finalReport({ 'Telegram: send report': httpError('Node does not have any credentials set') });
  assert.equal(rows.find(r => r.Check === 'Message to HASS_UPDATES_CHAT_ID').Fix,
    'Open the node Telegram: send report and select the credential Updates Bot.');
});

test('the alert test runs Global Error Handler: its credential, its token, and the workflow to select', async () => {
  const fix = async (message) => (await finalReport({ 'Execute: alert test': httpError(message) }))
    .find(r => r.Check === 'Message to HASS_UPDATES_ALERT_CHAT_ID').Fix;
  assert.equal(await fix('Node does not have any credentials set'),
    'Open the node Global Error Handler → Send a text message and select the credential Updates Bot.');
  assert.equal(await fix('401 - {"ok":false,"error_code":401,"description":"Unauthorized"}'),
    'The credential selected in Global Error Handler → Send a text message holds a wrong bot token: paste the token from @BotFather.');
  // after an import the node still points at the error handler of another instance, or at none
  for (const message of ['Workflow does not exist.', 'No information about the workflow to execute found. Please provide either the "id" or "code"!']) {
    assert.match(await fix(message), /^Open the node Execute: alert test and select the workflow Global Error Handler\./, message);
  }
});

test('one bot: the token in the environment and the credential Updates Bot must be the same bot', async () => {
  const rows = await finalReport({ 'Telegram: send report': { ok: true, result: { message_id: 11,
    from: { id: 2, is_bot: true, username: 'other_bot' }, chat: { id: 100000001 } } } });
  const r = rows.find(x => x.Check === 'One bot');
  assert.equal(r.Status, '✗ failed');
  assert.equal(r.Detail, 'TELEGRAM_UPDATES_BOT_TOKEN is the bot @example_updates_bot, the credential Updates Bot is @other_bot: ' +
    'the workflows would talk to two bots.');
  assert.match(r.Fix, /^Paste the token of one bot into TELEGRAM_UPDATES_BOT_TOKEN/);
});

test('wiring: the run ends red on a gap, with the message of the report', () => {
  const node = name => WF.nodes.find(n => n.name === name);
  const next = name => (WF.connections[name].main || []).map(o => (o || []).map(t => t.node));
  assert.deepEqual(next('Telegram: send report'), [['Code: build alert test']]);
  assert.deepEqual(next('Code: build alert test'), [['Execute: alert test']]);
  assert.deepEqual(next('Execute: alert test'), [['Code: final report']]);
  assert.deepEqual(next('Code: final report'), [['IF: all passed']]);
  assert.deepEqual(next('IF: all passed'), [['Skip: setup complete'], ['Fail: setup gaps']]);
  assert.equal(node('IF: all passed').executeOnce, true);
  assert.equal(node('Fail: setup gaps').parameters.errorMessage, '={{ $json._message }}');
  // every check runs on: its failure is a row, not a stop
  for (const n of WF.nodes.filter(x => /^(HTTP|Table|Telegram|Execute): /.test(x.name))) assert.equal(n.onError, 'continueRegularOutput', n.name);
  // a manual check only: no schedule, no error workflow that would need Telegram
  assert.deepEqual(WF.nodes.filter(n => /Trigger/i.test(n.type)).map(n => n.type), ['n8n-nodes-base.manualTrigger']);
  assert.equal(WF.settings.errorWorkflow, undefined);
  // the alert test runs Global Error Handler, chosen from the list by the deployer; it waits for the alert
  const exec = node('Execute: alert test');
  assert.equal(exec.parameters.workflowId.cachedResultName, 'Global Error Handler');
  assert.notEqual(exec.parameters.options.waitForSubWorkflow, false);
});