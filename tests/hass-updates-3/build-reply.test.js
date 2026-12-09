'use strict';
// Code: build reply — after the press was answered and the row written: the keyboard the message is left with follows
// the status the row has now, and a write the press lost is said in the chat.
const test = require('node:test');
const assert = require('node:assert/strict');
const EN = require('../../locales/en.json');
const { runCode } = require('../n8n-code-harness');
const { WF, row, parsed } = require('./fixtures');

const planOut = (over = {}) => ({
  _actionable: true, _manual: false, _installable: true, _action: 'install', _rowId: 2925, _expectedStatus: 'awaiting_approval',
  _currentStatus: 'awaiting_approval',
  Status: 'approved', DecisionBy: 'user', SnoozeUntil: null,
  name: 'Plex Media Server Update', targetVersion: '4.1.1', ...over,
});

// `i18n` replaces the output of Code: pick locale outright. The input is what the node gets: Table: reread row after a
// write, the plan itself on the false branch of IF: row actionable. `write` is the answer of Table: write decision, the
// row by default and {} for a lost write; that node did not run on the false branch.
const run = (input, planOver = {}, i18n = null, write = input) => runCode({
  workflow: WF, node: 'Code: build reply', input: [input],
  refs: { 'Code: parse press': [parsed()], 'Code: plan decision': [planOut(planOver)],
    ...(planOut(planOver)._actionable ? { 'Table: write decision': [write] } : {}),
    ...(i18n ? { 'Code: pick locale': [{ _i18n: i18n }] } : {}) },
});
const reply = (...a) => run(...a).then(r => r.items[0]);

const VERDICT_BUTTONS = [
  { text: '✅ Install', callback_data: '2925:install' },
  { text: '⏭ Skip', callback_data: '2925:skip' },
  { text: '😴 +7 days', callback_data: '2925:snooze7' },
];

test('Install written: the message keeps one button — cancel', async () => {
  const out = await reply(row({ Status: 'approved', DecisionBy: 'user' }));
  assert.equal(out._written, true);
  assert.deepEqual(out.telegramBody, { chat_id: '100000001', message_id: 14,
    reply_markup: { inline_keyboard: [[{ text: '↩️ Cancel', callback_data: '2925:cancel' }]] } });
});

// History §8 item 72: the Reboot button of HASS Updates 4 · Install and verify → Telegram: send reboot.
test('Reboot written: no buttons left, and the reboot follows the reply', async () => {
  const out = await reply(row({ UpdateClass: 'os', Status: 'verifying', VerifyResult: 'reboot' }),
    { _action: 'reboot', _expectedStatus: 'awaiting_reboot', _currentStatus: 'awaiting_reboot', Status: 'verifying',
      VerifyResult: 'reboot' });
  assert.equal(out._written, true);
  assert.equal(out._reboot, true);
  assert.equal(out._lost, false);
  assert.deepEqual(out.telegramBody.reply_markup, { inline_keyboard: [] });
});

test('Reboot lost, or a row that still waits for it: the button stays, nothing reboots', async () => {
  const plan = { _action: 'reboot', _expectedStatus: 'awaiting_reboot', _currentStatus: 'awaiting_reboot',
    Status: 'verifying', VerifyResult: 'reboot' };
  const lost = await reply(row({ UpdateClass: 'os', Status: 'awaiting_reboot' }), plan, null, {});
  assert.equal(lost._written, false);
  assert.equal(lost._reboot, false);
  assert.deepEqual(lost.telegramBody.reply_markup,
    { inline_keyboard: [[{ text: '🔄 Reboot', callback_data: '2925:reboot' }]] });
  // A second press, after the first one was written: the row is verifying, the press is not current.
  const second = await reply({ ...planOut(plan), _actionable: false, _currentStatus: 'verifying' },
    { ...plan, _actionable: false, _currentStatus: 'verifying' });
  assert.equal(second._reboot, false);
  assert.deepEqual(second.telegramBody.reply_markup, { inline_keyboard: [] });
});

test('every press but a written Reboot leaves _reboot false', async () => {
  const out = await reply(row({ Status: 'approved', DecisionBy: 'user' }));
  assert.equal(out._reboot, false);
});

test('Cancel written: the three verdict buttons come back', async () => {
  const out = await reply(row({ Status: 'awaiting_approval', DecisionBy: null }),
    { _action: 'cancel', _expectedStatus: 'approved', _currentStatus: 'approved', Status: 'awaiting_approval',
      DecisionBy: null });
  assert.equal(out._written, true);
  assert.deepEqual(out.telegramBody.reply_markup, { inline_keyboard: [VERDICT_BUTTONS] });
});

test('skip, snooze and Problem written: no buttons left', async () => {
  for (const [_action, Status] of [['skip', 'skipped'], ['snooze7', 'discovered'], ['problem', 'done']]) {
    const out = await reply(row({ Status }), { _action, Status });
    assert.equal(out._written, true, _action);
    assert.deepEqual(out.telegramBody.reply_markup, { inline_keyboard: [] }, _action);
  }
});

// History §8 item 40.
test('Install on a class the Installer does not handle: nothing written, skip and snooze stay', async () => {
  const manual = planOut({ _actionable: false, _manual: true, _installable: false, name: 'Sonoff LAN Update',
    targetVersion: 'v3.13.1' });
  const out = await reply(manual, manual);   // the false branch of IF: row actionable passes the plan itself
  assert.equal(out._written, false);
  assert.deepEqual(out.telegramBody.reply_markup, { inline_keyboard: [VERDICT_BUTTONS.slice(1)] });
});

// The press was answered as a success, then lost the compare-and-set (history §8 item 87).
test('Cancel loses to the Installer: no buttons, and the chat is told the install goes on', async () => {
  const { items, logs } = await run(row({ Status: 'installing' }),
    { _action: 'cancel', _expectedStatus: 'approved', _currentStatus: 'approved', Status: 'awaiting_approval' }, null, {});
  assert.equal(items[0]._written, false);
  assert.equal(items[0]._lost, true);
  assert.equal(items[0].lostText, '⚠️ “Cancel” did not go through: the status of Plex Media Server Update 4.1.1 changed at ' +
    'the same moment and is now installing.');
  assert.deepEqual(items[0].telegramBody.reply_markup, { inline_keyboard: [] });
  assert.deepEqual(logs, ['Row 2925, cancel: No longer relevant: the status changed during the press (installing)']);
});

test('Install loses to the Poller: the chat is told nothing will be installed', async () => {
  const out = await reply(row({ Status: 'superseded' }), {}, null, {});
  assert.equal(out._lost, true);
  assert.equal(out.lostText, '⚠️ “Install” did not go through: the status of Plex Media Server Update 4.1.1 changed at the ' +
    'same moment and is now superseded.');
  assert.deepEqual(out.telegramBody.reply_markup, { inline_keyboard: [] });
});

test('a double tap: the second press loses to the first, nothing is reported and the keyboard is the first one', async () => {
  const install = await run(row({ Status: 'approved' }), {}, null, {});
  assert.equal(install.items[0]._written, false);
  assert.equal(install.items[0]._lost, false);
  assert.equal(install.items[0].lostText, null);
  assert.deepEqual(install.items[0].telegramBody.reply_markup,
    { inline_keyboard: [[{ text: '↩️ Cancel', callback_data: '2925:cancel' }]] });
  assert.deepEqual(install.logs, []);
  const cancel = await run(row({ Status: 'awaiting_approval' }),
    { _action: 'cancel', _expectedStatus: 'approved', _currentStatus: 'approved', Status: 'awaiting_approval' }, null, {});
  assert.equal(cancel.items[0]._lost, false);
  assert.deepEqual(cancel.items[0].telegramBody.reply_markup, { inline_keyboard: [VERDICT_BUTTONS] });
});

test('a row deleted between the write and the reread: no buttons, and the chat is told', async () => {
  const out = await reply({}, {}, null, {});
  assert.equal(out._lost, true);
  assert.match(out.lostText, /is now not found\.$/);
  assert.deepEqual(out.telegramBody.reply_markup, { inline_keyboard: [] });
});

test('a press that was not current: the keyboard is the one of the status just read, nothing to log', async () => {
  const expected = [
    ['superseded', []],
    ['not found', []],
    ['done', []],
    ['installing', []],
    // A second Install reads the status of the first: Cancel must stay.
    ['approved', [[{ text: '↩️ Cancel', callback_data: '2925:cancel' }]]],
    // A second Cancel reads the status of the first: the row must not be left without buttons.
    ['awaiting_approval', [VERDICT_BUTTONS]],
    ['waiting', [VERDICT_BUTTONS]],
  ];
  for (const [status, keyboard] of expected) {
    const notActionable = planOut({ _actionable: false, _currentStatus: status });
    const { items, logs } = await run(notActionable, notActionable);
    assert.equal(items[0]._written, false, status);
    assert.equal(items[0]._lost, false, status);
    assert.equal(items[0].telegramBody.message_id, 14);
    assert.deepEqual(items[0].telegramBody.reply_markup, { inline_keyboard: keyboard }, status);
    assert.deepEqual(logs, [], status);
  }
});

test('the status of a row is read in any case', async () => {
  const notActionable = planOut({ _actionable: false, _currentStatus: 'APPROVED' });
  const out = await reply(notActionable, notActionable);
  assert.deepEqual(out.telegramBody.reply_markup, { inline_keyboard: [[{ text: '↩️ Cancel', callback_data: '2925:cancel' }]] });
});

test('the node that sets the keyboard does not fail the run when Telegram has nothing to change', () => {
  // A second press that leaves the same buttons: Telegram answers 400 "message is not modified".
  assert.equal(WF.nodes.find(n => n.name === 'HTTP POST: Telegram remove buttons').onError, 'continueRegularOutput');
});

// A pseudo-locale wraps every catalogue text in ⟦…⟧: the labels are the catalogue's, the icons the code's.
test('every button label comes from Code: pick locale', async () => {
  const strings = Object.fromEntries(Object.entries(EN).filter(([k]) => k !== '_meta').map(([k, v]) => [k, `⟦${v}⟧`]));
  const i18n = { locale: 'xx', requested: 'xx', language_name: 'Pseudo', quotes: ['‹', '›'], strings };
  const installed = await reply(row({ Status: 'approved' }), {}, i18n);
  assert.deepEqual(installed.telegramBody.reply_markup.inline_keyboard, [[{ text: '↩️ ⟦Cancel⟧', callback_data: '2925:cancel' }]]);
  const cancelled = await reply(row(), { _action: 'cancel' }, i18n);
  assert.deepEqual(cancelled.telegramBody.reply_markup.inline_keyboard[0].map(b => b.text), ['✅ ⟦Install⟧', '⏭ ⟦Skip⟧', '😴 ⟦+7 days⟧']);
  const lost = await reply(row({ Status: 'installing' }), { _action: 'cancel', Status: 'awaiting_approval' }, i18n, {});
  assert.equal(lost.lostText, '⚠️ ⟦‹⟦Cancel⟧› did not go through: the status of Plex Media Server Update 4.1.1 changed at the ' +
    'same moment and is now installing.⟧');
});

// History §8 item 91: a late press changed nothing; the chat is asked to press again and the keyboard stays.
test('a late press: the keyboard of the status as it is, and the chat asked to press again', async () => {
  const late = { _actionable: false, _late: true, _action: 'reboot', _class: 'os', _currentStatus: 'awaiting_reboot',
    name: 'Home Assistant Operating System Update', targetVersion: '18.4' };
  const out = await reply(late, late);
  assert.equal(out._lost, true);
  assert.equal(out._written, false);
  assert.equal(out._reboot, false);
  assert.deepEqual(out.telegramBody.reply_markup.inline_keyboard, [[{ text: '🔄 Reboot', callback_data: '2925:reboot' }]]);
  assert.equal(out.lostText, '⚠️ “Reboot” for Home Assistant Operating System Update 18.4 was not applied: n8n had not '
    + 'fetched button presses for a while, so the press may be old. Press it again if it still applies.');
});

// Telegram: press lost sends HTML (history §8 item 92). As Markdown, the _ of a status such as awaiting_reboot made
// Telegram refuse the correction. The name of an update may hold & or <.
test('the correction of a lost press is escaped for HTML', async () => {
  const out = await reply(row({ Status: 'awaiting_reboot' }), { name: 'Advanced SSH & Web <Terminal>' }, null, {});
  assert.equal(out._lost, true);
  assert.equal(out.lostText, '⚠️ “Install” did not go through: the status of Advanced SSH &amp; Web &lt;Terminal&gt; ' +
    '4.1.1 changed at the same moment and is now awaiting_reboot.');
});
