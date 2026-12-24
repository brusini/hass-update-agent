'use strict';
// Contract between the workflows that send buttons (HASS Updates 2 · AI verdict, HASS Updates 4 · Install and verify)
// and the one that handles them (HASS Updates 3 · Verdict buttons): rendered callback_data must parse, fit Telegram's
// 64 bytes and come from the chat HASS Updates 3 accepts (history §8 item 49; the doubled "=" of 17.09, item 6).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadWorkflow, runCode, otherLocales } = require('../n8n-code-harness');
const { press, ENV } = require('../hass-updates-3/fixtures');

const WF0 = loadWorkflow('hass-updates-0.json');
const WF2 = loadWorkflow('hass-updates-2.json');
const WF3 = loadWorkflow('hass-updates-3.json');
const WF4 = loadWorkflow('hass-updates-4.json');
const WF5 = loadWorkflow('hass-updates-5.json');
const node = (wf, name) => {
  const n = wf.nodes.find(x => x.name === name);
  assert.ok(n, `${wf.name}: node ${name} not found`);
  return n;
};
const parsePressCode = node(WF3, 'Code: parse press').parameters.jsCode;

// Renders the only expression form the buttons use, "={{ $json.<path> }}" with an optional ":<action>", as n8n
// would: the callback_data, and the labels that come from the Code node before the Telegram node.
function render(expr, json) {
  const m = /^=\{\{ \$json\.([\w.]+) \}\}((?::[a-z0-9]+)?)$/.exec(expr);
  assert.ok(m, `unexpected button expression: ${expr}`);
  return `${m[1].split('.').reduce((o, k) => o[k], json)}${m[2]}`;
}
const buttons = n => n.parameters.inlineKeyboard.rows.flatMap(r => r.row.buttons);
const parse = data => runCode({ workflow: WF3, node: 'Code: parse press', input: [press({ data })], env: ENV })
  .then(r => r.items[0]);

const SENDERS = [
  { wf: WF2, name: 'Telegram: send verdict', item: { id: 2925 }, actions: ['install', 'skip', 'snooze7'] },
  { wf: WF4, name: 'Telegram: send done', item: { rowId: 2925 }, actions: ['problem'] },
  { wf: WF4, name: 'Telegram: send reboot', item: { rowId: 2925 }, actions: ['reboot'] },
];

test('every button renders to data that HASS Updates 3 · Verdict buttons accepts', async () => {
  for (const s of SENDERS) {
    const seen = [];
    for (const b of buttons(node(s.wf, s.name))) {
      const data = render(b.additionalFields.callback_data, s.item);
      assert.ok(Buffer.byteLength(data) <= 64, `${s.name}: "${data}" is over 64 bytes`);
      const out = await parse(data);
      assert.equal(out._valid, true, `${s.name}: "${data}" rejected (${out._problem})`);
      assert.equal(out.rowId, 2925);
      seen.push(out.action);
    }
    assert.deepEqual(seen, s.actions, s.name);
  }
});

// HASS Updates 3 redraws the keyboard itself after a press (Code: build reply → HTTP POST: Telegram remove buttons):
// Cancel after Install, the verdict buttons after a cancel, skip and snooze on a class that is installed by hand,
// Reboot while a new OS waits for it.
// Both workflows label the buttons from the locale: the labels must agree in every locale.
const f2 = require('../hass-updates-2/fixtures');
const f3 = require('../hass-updates-3/fixtures');
const LOCALES = ['en', ...otherLocales()];   // every language that has a file here, local-only ones too
const planOut = (over = {}) => ({
  _actionable: true, _manual: false, _installable: true, _action: 'install', _rowId: 2925,
  _expectedStatus: 'awaiting_approval', _currentStatus: 'awaiting_approval', Status: 'approved', name: 'Plex',
  targetVersion: '4.1.1', ...over,
});
async function redrawn(planOver, written, locale) {
  const plan = planOut(planOver);
  const { items } = await runCode({ workflow: WF3, node: 'Code: build reply', locale, input: [written ? f3.row({ Status: plan.Status }) : plan],
    refs: { 'Code: parse press': [f3.parsed()], 'Code: plan decision': [plan],
      ...(written ? { 'Table: write decision': [f3.row()] } : {}) } });
  return items[0].telegramBody.reply_markup.inline_keyboard.flat();
}
const REDRAWN = [
  { name: 'after Install', plan: {}, written: true, actions: ['cancel'] },
  { name: 'after Cancel', plan: { _action: 'cancel', Status: 'awaiting_approval' }, written: true, actions: ['install', 'skip', 'snooze7'] },
  { name: 'manual class', plan: { _actionable: false, _manual: true, _installable: false, _currentStatus: 'awaiting_approval' }, written: false, actions: ['skip', 'snooze7'] },
  { name: 'OS waits for a reboot', plan: { _actionable: false, _action: 'reboot', Status: 'verifying', _currentStatus: 'awaiting_reboot' }, written: false, actions: ['reboot'] },
];

// What HASS Updates 2 sends: Code: format telegram labels the buttons, Telegram: send verdict renders them.
async function sent(locale) {
  const verdict = { verdict: 'install', confidence: 'high', risk: 'low', _valid: true };
  const { items } = await runCode({ workflow: WF2, node: 'Code: format telegram', locale,
    input: [{ ...f2.row({ id: 2925 }), _signals: f2.signals(), _verdict: verdict }] });
  return buttons(node(WF2, 'Telegram: send verdict'))
    .map(b => ({ text: render(b.text, items[0]), callback_data: render(b.additionalFields.callback_data, items[0]) }));
}

test('every button HASS Updates 3 redraws parses, and the verdict buttons equal those HASS Updates 2 sends', async () => {
  for (const locale of LOCALES) {
    const verdict = await sent(locale);
    assert.deepEqual(verdict.map(b => b.callback_data), ['2925:install', '2925:skip', '2925:snooze7'], locale);
    for (const r of REDRAWN) {
      const name = `${r.name} (${locale})`;
      const keys = await redrawn(r.plan, r.written, locale);
      const seen = [];
      for (const b of keys) {
        assert.ok(Buffer.byteLength(b.callback_data) <= 64, `${name}: "${b.callback_data}" is over 64 bytes`);
        const out = await parse(b.callback_data);
        assert.equal(out._valid, true, `${name}: "${b.callback_data}" rejected (${out._problem})`);
        assert.equal(out.rowId, 2925);
        seen.push(out.action);
        if (['install', 'skip', 'snooze7'].includes(out.action)) {
          assert.deepEqual(b, verdict.find(s => s.callback_data === b.callback_data), name);
        }
      }
      assert.deepEqual(seen, r.actions, name);
    }
  }
});

test('the buttons sent are exactly the actions HASS Updates 3 knows', () => {
  const m = /const ACTIONS = \[([^\]]*)\]/.exec(parsePressCode);
  assert.ok(m, 'ACTIONS not found in Code: parse press');
  const known = m[1].match(/'(\w+)'/g).map(s => s.slice(1, -1)).sort();
  const drawn = [...SENDERS.flatMap(s => s.actions), ...REDRAWN.flatMap(r => r.actions)];
  assert.deepEqual(known, [...new Set(drawn)].sort());
});

// The chat ids are settings of the instance: HASS_UPDATES_CHAT_ID (the owner) and HASS_UPDATES_ALERT_CHAT_ID (alerts).
const OWNER = '={{ $env.HASS_UPDATES_CHAT_ID }}';
const ALERTS = '={{ $env.HASS_UPDATES_ALERT_CHAT_ID }}';

test('every message of the updates bot goes to the chat HASS Updates 3 accepts presses from', () => {
  assert.match(parsePressCode, /\$env\.HASS_UPDATES_CHAT_ID/, 'Code: parse press reads the owner chat');
  let checked = 0;
  for (const wf of [WF0, WF2, WF3, WF4, WF5]) {
    for (const n of wf.nodes) {
      const cred = n.credentials && n.credentials.telegramApi;
      if (n.type !== 'n8n-nodes-base.telegram' || !cred || cred.name !== 'Updates Bot') continue;
      if (n.parameters.chatId === undefined) continue;   // answers to a callback query carry no chat
      if (n.parameters.chatId === ALERTS) continue;      // the webhook alert, where an instance has one bot for both
      assert.equal(n.parameters.chatId, OWNER, `${wf.name} → ${n.name}`);
      checked++;
    }
  }
  assert.equal(checked, 11);   // setup report, send verdict, send no verdict, hardware alert, security alert, press lost, test reply, send result, send done, send reboot, audit digest
});

test('the webhook alert of HASS Updates 2 goes where the Global Error Handler sends, and the setup check tests that very node', () => {
  const geh = loadWorkflow('global-error-handler.json');
  const target = geh.nodes.find(n => n.type === 'n8n-nodes-base.telegram');
  assert.equal(target.parameters.chatId, ALERTS);
  const alert = node(WF2, 'Telegram: webhook alert');
  assert.equal(alert.parameters.chatId, ALERTS, alert.name);
  assert.deepEqual(alert.credentials, target.credentials, alert.name);
  // HASS Updates 0 · Setup check → Execute: alert test runs Global Error Handler through its second trigger
  assert.equal(node(WF0, 'Execute: alert test').parameters.workflowId.cachedResultName, geh.name);
  const trigger = geh.nodes.find(n => n.type === 'n8n-nodes-base.executeWorkflowTrigger');
  assert.equal(trigger.parameters.inputSource, 'passthrough');
  assert.deepEqual(geh.connections[trigger.name].main, [[{ node: target.name, type: 'main', index: 0 }]]);
  assert.equal(WF0.nodes.some(n => n.type === 'n8n-nodes-base.telegram' && n.parameters.chatId === ALERTS), false,
    'no Telegram node of its own for the alert test');
});

// The button under the report of HASS Updates 0 · Setup check tests that presses arrive: HASS Updates 3 knows no such
// action, answers it with the toast for unknown buttons and writes nothing (history §8 item 86 (9)).
// History §8 item 91: a fetched press seldom shows a toast, so the test is answered in the chat, in both modes.
test('the test button of the setup check is answered by HASS Updates 3 in the chat, without a row', async () => {
  const [b] = buttons(node(WF0, 'Telegram: send report'));
  assert.equal(b.additionalFields.callback_data, 'setup:test');
  const out = await parse(b.additionalFields.callback_data);
  assert.equal(out._valid, true);
  assert.equal(out.action, 'test');
  assert.equal(out.rowId, null);
  const next = n => WF3.connections[n].main.map(o => (o || []).map(t => t.node));
  assert.deepEqual(next('IF: press valid')[0], ['IF: test press']);
  assert.deepEqual(next('IF: test press'), [['Telegram: test reply'], ['Table: get row']]);
  const reply = node(WF3, 'Telegram: test reply');
  assert.equal(reply.parameters.chatId, OWNER);
  assert.equal(reply.parameters.additionalFields.reply_to_message_id, '={{ $json.messageId }}');
});

test('no chat id is written into the workflows of the update agent and the error handler', () => {
  const files = ['hass-updates-0.json', 'hass-updates-1.json', 'hass-updates-2.json', 'hass-updates-3.json', 'hass-updates-4.json',
    'hass-updates-5.json', 'global-error-handler.json'];
  const found = [];
  for (const f of files) {
    for (const n of loadWorkflow(f).nodes) {
      if ('chatId' in n.parameters && !String(n.parameters.chatId).includes('$env.')) found.push(`${f} → ${n.name}: chatId`);
      if (/CHAT_ID\s*=\s*'-?\d+'/.test(String(n.parameters.jsCode || ''))) found.push(`${f} → ${n.name}: CHAT_ID`);
    }
  }
  assert.deepEqual(found, []);
});
