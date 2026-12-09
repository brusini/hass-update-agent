'use strict';
// Code: build answer and Code: restore plan — the press is answered before anything is written. Telegram refuses a
// query id it did not issue, and the secret token of the webhook is made of the workflow id, so the answer is what
// proves a webhook press is real (history §8 item 86). A press Code: sync buttons fetched came from Telegram itself; its
// answer has mostly expired, and the run goes on (item 91).
const test = require('node:test');
const assert = require('node:assert/strict');
const EN = require('../../locales/en.json');
const { runCode, loadWorkflow } = require('../n8n-code-harness');
const { WF, parsed } = require('./fixtures');

const planOut = (over = {}) => ({
  _actionable: true, _manual: false, _action: 'install', _rowId: 2925, _expectedStatus: 'awaiting_approval',
  _currentStatus: 'awaiting_approval', Status: 'approved', DecisionBy: 'user', SnoozeUntil: null,
  name: 'Plex Media Server Update', targetVersion: '4.1.1', ...over,
});
const answer = (planOver = {}, i18n = null) => runCode({
  workflow: WF, node: 'Code: build answer', input: [planOut(planOver)],
  refs: { 'Code: parse press': [parsed()], ...(i18n ? { 'Code: pick locale': [{ _i18n: i18n }] } : {}) },
}).then(r => r.items[0]);

test('each press that will be written: the answer says what it does, for the query id of the press', async () => {
  const out = await answer();
  assert.deepEqual(Object.keys(out).sort(), ['queryId', 'text']);
  assert.equal(out.queryId, '1000000000000000002');
  assert.equal(out.text, 'Approved for install: Plex Media Server Update 4.1.1. I will install it between 10:00 and 19:59; '
    + 'you can cancel until then');
  for (const [_action, text] of [['skip', 'Skipped, this version will not be offered again: Plex Media Server Update 4.1.1'],
    ['snooze7', 'Postponed for 7 days: Plex Media Server Update 4.1.1'],
    ['cancel', 'Install cancelled: Plex Media Server Update 4.1.1'],
    ['problem', 'Problem after the install noted: Plex Media Server Update 4.1.1'],
    ['reboot', 'Rebooting the host for Plex Media Server Update 4.1.1. Home Assistant and n8n will be away for a few '
      + 'minutes; the result follows in this chat']]) {
    assert.equal((await answer({ _action })).text, text);
  }
});

// History §8 item 40.
test('Install on a class the Installer does not handle: installed by hand', async () => {
  const out = await answer({ _actionable: false, _manual: true, name: 'Sonoff LAN Update', targetVersion: 'v3.13.1' });
  assert.equal(out.text, 'Sonoff LAN Update v3.13.1: this class is installed by hand in HA (Settings → System → Updates). '
    + 'The row closes by itself after the install');
});

test('a row that is not actionable names its current status', async () => {
  const out = await answer({ _actionable: false, _currentStatus: 'superseded' });
  assert.equal(out.text, 'No longer relevant: status superseded');
});

test('the answer stays within the 200 characters Telegram allows', async () => {
  const out = await answer({ name: 'x'.repeat(300) });
  assert.equal(out.text.length, 200);
  assert.ok(out.text.endsWith('…'));
});

// A pseudo-locale wraps every catalogue text in ⟦…⟧: the answers are the catalogue's, the names the code's.
test('every answer comes from Code: pick locale', async () => {
  const strings = Object.fromEntries(Object.entries(EN).filter(([k]) => k !== '_meta').map(([k, v]) => [k, `⟦${v}⟧`]));
  const i18n = { locale: 'xx', requested: 'xx', language_name: 'Pseudo', quotes: ['‹', '›'], strings };
  assert.equal((await answer({}, i18n)).text, '⟦Approved for install: Plex Media Server Update 4.1.1. I will install it between '
    + '10:00 and 19:59; you can cancel until then⟧');
  assert.equal((await answer({ _actionable: false, _currentStatus: 'done' }, i18n)).text, '⟦No longer relevant: status done⟧');
});

test('the answer to Install names the install window of HASS Updates 4 · Install and verify', () => {
  const plan = loadWorkflow('hass-updates-4.json').nodes.find(n => n.name === 'Code: plan run').parameters.jsCode;
  const from = Number(/const WINDOW_FROM_HOUR = (\d+);/.exec(plan)[1]);
  const to = Number(/const WINDOW_TO_HOUR = (\d+);/.exec(plan)[1]);
  const code = WF.nodes.find(n => n.name === 'Code: build answer').parameters.jsCode;
  const pad = n => String(n).padStart(2, '0');
  assert.ok(code.includes(`from: '${pad(from)}:00', to: '${pad(to - 1)}:59'`), 'window of Code: build answer');
});

const restore = (answerItem, source = 'webhook') => runCode({ workflow: WF, node: 'Code: restore plan', input: [answerItem],
  refs: { 'Code: plan decision': [planOut()], 'Code: parse press': [parsed({ _source: source })] } });
const EXPIRED = 'Bad Request: query is too old and response timeout expired or query ID is invalid';

test('Code: restore plan gives IF: row actionable and Table: write decision the plan, not the answer of Telegram', async () => {
  for (const source of ['webhook', 'poll']) {
    const { items } = await restore({ ok: true, result: true }, source);
    assert.deepEqual(items, [planOut()], source);
  }
});

test('Code: restore plan: a refused answer stops a webhook press, a fetched press goes on', async () => {
  await assert.rejects(restore({ error: EXPIRED }, 'webhook'),
    /^Error: Telegram refused the answer to the press \(Bad Request: query is too old.*\): nothing was written\. Press the button again\.$/);
  const { items, logs } = await restore({ error: EXPIRED }, 'poll');
  assert.deepEqual(items, [planOut()]);
  assert.match(logs[0], /^Answer not shown \(Bad Request: query is too old/);
});

test('a late press is answered as late, whatever its row', async () => {
  assert.equal((await answer({ _late: true, _actionable: false })).text, 'Not applied: the press arrived late. Press it again');
});

test('wiring: nothing is written before Telegram was asked to answer, and Code: restore plan reads its answer', () => {
  const next = name => (WF.connections[name].main || []).map(o => (o || []).map(t => t.node));
  assert.deepEqual(next('IF: press valid'), [['IF: test press'], ['Telegram: answer unknown']]);
  assert.deepEqual(next('IF: test press'), [['Telegram: test reply'], ['Table: get row']]);
  assert.deepEqual(next('Code: plan decision'), [['Code: build answer']]);
  assert.deepEqual(next('Code: build answer'), [['Telegram: answer press']]);
  assert.deepEqual(next('Telegram: answer press'), [['Code: restore plan']]);
  assert.deepEqual(next('Code: restore plan'), [['IF: row actionable']]);
  assert.deepEqual(next('IF: row actionable'), [['Table: write decision'], ['Code: build reply']]);
  assert.deepEqual(next('Table: write decision'), [['Table: reread row']]);
  assert.deepEqual(next('Table: reread row'), [['Code: build reply']]);
  assert.deepEqual(next('Code: build reply'), [['HTTP POST: Telegram remove buttons']]);
  assert.deepEqual(next('HTTP POST: Telegram remove buttons'), [['IF: press lost']]);
  assert.deepEqual(next('IF: press lost'), [['Telegram: press lost'], ['IF: reboot press']]);
  assert.deepEqual(next('Telegram: press lost'), [['IF: reboot press']]);
  // The reboot comes last: it takes the run down, so the answer, the write and the keyboard come first. The host
  // reboots for an OS row, Home Assistant restarts for a HACS row (history §8 item 74).
  assert.deepEqual(next('IF: reboot press'), [['IF: host reboot'], ['Skip: press handled']]);
  assert.deepEqual(next('IF: host reboot'), [['HTTP POST: HA host reboot'], ['HTTP POST: HA core restart']]);
  assert.deepEqual(next('HTTP POST: HA host reboot'), [['Code: check reboot']]);
  assert.deepEqual(next('HTTP POST: HA core restart'), [['Code: check reboot']]);
  assert.deepEqual(next('Code: check reboot'), [['Skip: press handled']]);
  const press = WF.nodes.find(n => n.name === 'Telegram: answer press');
  assert.equal(press.onError, 'continueRegularOutput', 'a refused answer reaches Code: restore plan, which stops a webhook press');
  assert.equal(press.parameters.queryId, '={{ $json.queryId }}');
  assert.equal(press.parameters.additionalFields.text, '={{ $json.text }}');
  // every path to the write goes through the answer
  const before = name => Object.entries(WF.connections).filter(([, v]) => (v.main || []).flat().some(t => t && t.node === name)).map(([k]) => k);
  const seen = new Set();
  const walk = (name) => { for (const p of before(name)) if (!seen.has(p)) { seen.add(p); walk(p); } };
  walk('Table: write decision');
  assert.ok(seen.has('Telegram: answer press'));
  assert.deepEqual(before('IF: row actionable'), ['Code: restore plan']);
});
