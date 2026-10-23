'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const EN = require('../../locales/en.json');
const { runCode, loadWorkflow } = require('../n8n-code-harness');
const { WF, row, parsed } = require('./fixtures');

const planOut = (over = {}) => ({
  _actionable: true, _manual: false, _action: 'install', _rowId: 2925, _expectedStatus: 'awaiting_approval',
  _currentStatus: 'awaiting_approval',
  Status: 'approved', DecisionBy: 'user', SnoozeUntil: null,
  name: 'Plex Media Server Update', targetVersion: '4.1.1', ...over,
});

// `i18n` replaces the output of Code: pick locale outright.
const reply = (input, planOver = {}, i18n = null) => runCode({
  workflow: WF, node: 'Code: build reply', input: [input],
  refs: { 'Code: parse press': [parsed()], 'Code: plan decision': [planOut(planOver)],
    ...(i18n ? { 'Code: pick locale': [{ _i18n: i18n }] } : {}) },
}).then(r => r.items[0]);

const VERDICT_BUTTONS = [
  { text: '✅ Install', callback_data: '2925:install' },
  { text: '⏭ Skip', callback_data: '2925:skip' },
  { text: '😴 +7 days', callback_data: '2925:snooze7' },
];

test('Install written: the answer names the window, the message keeps one button — cancel', async () => {
  const out = await reply(row({ Status: 'approved', DecisionBy: 'user' }));
  assert.equal(out._written, true);
  assert.equal(out.queryId, '1000000000000000002');
  assert.equal(out.text, 'Approved for install: Plex Media Server Update 4.1.1. I will install it between 10:00 and 19:59; '
    + 'you can cancel until then');
  assert.deepEqual(out.telegramBody, { chat_id: '100000001', message_id: 14,
    reply_markup: { inline_keyboard: [[{ text: '↩️ Cancel', callback_data: '2925:cancel' }]] } });
});

test('Cancel written: the three verdict buttons come back', async () => {
  const out = await reply(row({ Status: 'awaiting_approval', DecisionBy: null }),
    { _action: 'cancel', _expectedStatus: 'approved', _currentStatus: 'approved', Status: 'awaiting_approval',
      DecisionBy: null });
  assert.equal(out._written, true);
  assert.equal(out.text, 'Install cancelled: Plex Media Server Update 4.1.1');
  assert.deepEqual(out.telegramBody.reply_markup, { inline_keyboard: [VERDICT_BUTTONS] });
});

test('skip, snooze and Problem written: the decision, no buttons left', async () => {
  for (const [_action, text] of [['skip', 'Skipped, this version will not be offered again: Plex Media Server Update 4.1.1'],
    ['snooze7', 'Postponed for 7 days: Plex Media Server Update 4.1.1'],
    ['problem', 'Problem after the install noted: Plex Media Server Update 4.1.1']]) {
    const out = await reply(row(), { _action });
    assert.equal(out.text, text);
    assert.deepEqual(out.telegramBody.reply_markup, { inline_keyboard: [] }, _action);
  }
});

// History §8 item 40.
test('Install on a class the Installer does not handle: nothing written, skip and snooze stay', async () => {
  const manual = planOut({ _actionable: false, _manual: true, name: 'Sonoff LAN Update', targetVersion: 'v3.13.1' });
  const out = await reply(manual, manual);   // the false branch of IF: row actionable passes the plan itself
  assert.equal(out._written, false);
  assert.equal(out.text, 'Sonoff LAN Update v3.13.1: this class is installed by hand in HA (Settings → System → Updates). '
    + 'The row closes by itself after the install');
  assert.deepEqual(out.telegramBody.reply_markup, { inline_keyboard: [VERDICT_BUTTONS.slice(1)] });
});

test('a write that matched no row (status changed meanwhile) is reported as no longer current', async () => {
  for (const _action of ['install', 'cancel', 'skip']) {
    const out = await reply({}, { _action });
    assert.equal(out._written, false);
    assert.equal(out.text, 'No longer relevant: the status changed during the press');
    assert.deepEqual(out.telegramBody.reply_markup, { inline_keyboard: [] });
  }
});

test('a row that was not actionable names its current status; the buttons still go away', async () => {
  const notActionable = planOut({ _actionable: false, _currentStatus: 'superseded' });
  const out = await reply(notActionable, notActionable);
  assert.equal(out._written, false);
  assert.equal(out.text, 'No longer relevant: status superseded');
  assert.equal(out.telegramBody.message_id, 14);
  assert.deepEqual(out.telegramBody.reply_markup, { inline_keyboard: [] });
});

test('the answer stays within the 200 characters Telegram allows', async () => {
  const out = await reply(row(), { name: 'x'.repeat(300) });
  assert.equal(out.text.length, 200);
  assert.ok(out.text.endsWith('…'));
});

test('the node that sets the keyboard does not fail the run when Telegram has nothing to change', () => {
  // A second Install on a manual class sets the same two buttons: Telegram answers 400 "message is not modified".
  assert.equal(WF.nodes.find(n => n.name === 'HTTP POST: Telegram remove buttons').onError, 'continueRegularOutput');
});

// A pseudo-locale wraps every catalogue text in ⟦…⟧: the answers and the labels are the catalogue's, the icons and
// the names are the code's.
test('every answer and button label comes from Code: pick locale', async () => {
  const strings = Object.fromEntries(Object.entries(EN).filter(([k]) => k !== '_meta').map(([k, v]) => [k, `⟦${v}⟧`]));
  const i18n = { locale: 'xx', requested: 'xx', language_name: 'Pseudo', quotes: ['‹', '›'], strings };
  const installed = await reply(row(), {}, i18n);
  assert.equal(installed.text, '⟦Approved for install: Plex Media Server Update 4.1.1. I will install it between 10:00 and '
    + '19:59; you can cancel until then⟧');
  assert.deepEqual(installed.telegramBody.reply_markup.inline_keyboard, [[{ text: '↩️ ⟦Cancel⟧', callback_data: '2925:cancel' }]]);
  const cancelled = await reply(row(), { _action: 'cancel' }, i18n);
  assert.deepEqual(cancelled.telegramBody.reply_markup.inline_keyboard[0].map(b => b.text), ['✅ ⟦Install⟧', '⏭ ⟦Skip⟧', '😴 ⟦+7 days⟧']);
  const stale = await reply({}, {}, i18n);
  assert.equal(stale.text, '⟦No longer relevant: the status changed during the press⟧');
});

test('the answer to Install names the install window of HASS Updates 4 · Install and verify', () => {
  const plan = loadWorkflow('hass-updates-4.json').nodes.find(n => n.name === 'Code: plan run').parameters.jsCode;
  const from = Number(/const WINDOW_FROM_HOUR = (\d+);/.exec(plan)[1]);
  const to = Number(/const WINDOW_TO_HOUR = (\d+);/.exec(plan)[1]);
  const code = WF.nodes.find(n => n.name === 'Code: build reply').parameters.jsCode;
  const pad = n => String(n).padStart(2, '0');
  assert.ok(code.includes(`from: '${pad(from)}:00', to: '${pad(to - 1)}:59'`), 'window of Code: build reply');
});
