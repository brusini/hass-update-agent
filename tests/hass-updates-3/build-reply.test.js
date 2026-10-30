'use strict';
// Code: build reply — after the press was answered and the row written: the keyboard the message is left with.
const test = require('node:test');
const assert = require('node:assert/strict');
const EN = require('../../locales/en.json');
const { runCode } = require('../n8n-code-harness');
const { WF, row, parsed } = require('./fixtures');

const planOut = (over = {}) => ({
  _actionable: true, _manual: false, _action: 'install', _rowId: 2925, _expectedStatus: 'awaiting_approval',
  _currentStatus: 'awaiting_approval',
  Status: 'approved', DecisionBy: 'user', SnoozeUntil: null,
  name: 'Plex Media Server Update', targetVersion: '4.1.1', ...over,
});

// `i18n` replaces the output of Code: pick locale outright.
const run = (input, planOver = {}, i18n = null) => runCode({
  workflow: WF, node: 'Code: build reply', input: [input],
  refs: { 'Code: parse press': [parsed()], 'Code: plan decision': [planOut(planOver)],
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

test('Cancel written: the three verdict buttons come back', async () => {
  const out = await reply(row({ Status: 'awaiting_approval', DecisionBy: null }),
    { _action: 'cancel', _expectedStatus: 'approved', _currentStatus: 'approved', Status: 'awaiting_approval',
      DecisionBy: null });
  assert.equal(out._written, true);
  assert.deepEqual(out.telegramBody.reply_markup, { inline_keyboard: [VERDICT_BUTTONS] });
});

test('skip, snooze and Problem written: no buttons left', async () => {
  for (const _action of ['skip', 'snooze7', 'problem']) {
    const out = await reply(row(), { _action });
    assert.equal(out._written, true, _action);
    assert.deepEqual(out.telegramBody.reply_markup, { inline_keyboard: [] }, _action);
  }
});

// History §8 item 40.
test('Install on a class the Installer does not handle: nothing written, skip and snooze stay', async () => {
  const manual = planOut({ _actionable: false, _manual: true, name: 'Sonoff LAN Update', targetVersion: 'v3.13.1' });
  const out = await reply(manual, manual);   // the false branch of IF: row actionable passes the plan itself
  assert.equal(out._written, false);
  assert.deepEqual(out.telegramBody.reply_markup, { inline_keyboard: [VERDICT_BUTTONS.slice(1)] });
});

test('a write that matched no row (status changed meanwhile): the buttons go away and the log says why', async () => {
  for (const _action of ['install', 'cancel', 'skip']) {
    const { items, logs } = await run({}, { _action });
    assert.equal(items[0]._written, false);
    assert.deepEqual(items[0].telegramBody.reply_markup, { inline_keyboard: [] });
    assert.deepEqual(logs, [`Row 2925, ${_action}: No longer relevant: the status changed during the press`]);
  }
});

test('a row that was not actionable: the buttons still go away, nothing to log', async () => {
  const notActionable = planOut({ _actionable: false, _currentStatus: 'superseded' });
  const { items, logs } = await run(notActionable, notActionable);
  assert.equal(items[0]._written, false);
  assert.equal(items[0].telegramBody.message_id, 14);
  assert.deepEqual(items[0].telegramBody.reply_markup, { inline_keyboard: [] });
  assert.deepEqual(logs, []);
});

test('the node that sets the keyboard does not fail the run when Telegram has nothing to change', () => {
  // A second Install on a manual class sets the same two buttons: Telegram answers 400 "message is not modified".
  assert.equal(WF.nodes.find(n => n.name === 'HTTP POST: Telegram remove buttons').onError, 'continueRegularOutput');
});

// A pseudo-locale wraps every catalogue text in ⟦…⟧: the labels are the catalogue's, the icons the code's.
test('every button label comes from Code: pick locale', async () => {
  const strings = Object.fromEntries(Object.entries(EN).filter(([k]) => k !== '_meta').map(([k, v]) => [k, `⟦${v}⟧`]));
  const i18n = { locale: 'xx', requested: 'xx', language_name: 'Pseudo', quotes: ['‹', '›'], strings };
  const installed = await reply(row(), {}, i18n);
  assert.deepEqual(installed.telegramBody.reply_markup.inline_keyboard, [[{ text: '↩️ ⟦Cancel⟧', callback_data: '2925:cancel' }]]);
  const cancelled = await reply(row(), { _action: 'cancel' }, i18n);
  assert.deepEqual(cancelled.telegramBody.reply_markup.inline_keyboard[0].map(b => b.text), ['✅ ⟦Install⟧', '⏭ ⟦Skip⟧', '😴 ⟦+7 days⟧']);
});
