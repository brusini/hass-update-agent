'use strict';
// HASS Updates 3 · Verdict buttons from the trigger to the end: which nodes run, in which order, for a press that is
// not ours, a written press, a press that lost its write, and a press that is no longer current (tests/n8n-flow.js).
// A press arrives at Trigger: button webhook (HASS_UPDATES_BUTTONS webhook) or, fetched by Code: sync buttons, at
// Trigger: press (poll); both lead to the same chain.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runFlow } = require('../n8n-flow');
const { WF, NOW, ENV, SECRET, press, row, delivered, fetched } = require('./fixtures');

const EXPIRED = 'Bad Request: query is too old and response timeout expired or query ID is invalid';
const WEBHOOK_ENV = { ...ENV, HASS_UPDATES_BUTTONS: 'webhook' };

// source: 'webhook' starts at Trigger: button webhook, 'poll' at Trigger: press. answered: false makes Telegram refuse
// the answer, as for an expired query (Telegram: answer press continues on error with { error }).
function flow({ data = '2925:install', chatId, read = row(), written, reread, reboot = [{}], restart = [{}],
  source = 'webhook', late = false, answered = true, secret = SECRET, env = source === 'webhook' ? WEBHOOK_ENV : ENV }) {
  const calls = [];
  const keyboards = [];
  const update = press({ data, ...(chatId ? { chatId } : {}) });
  const start = source === 'webhook' ? 'Trigger: button webhook' : 'Trigger: press';
  const pins = {
    [start]: [source === 'webhook' ? delivered(update, secret) : fetched(update, late)],
    'Telegram: answer unknown': (items) => { calls.push('answer unknown'); return [answered ? { ok: true, result: true } : { error: EXPIRED }]; },
    'Telegram: answer press': (items) => { calls.push(`answer: ${items[0].text}`); return [answered ? { ok: true, result: true } : { error: EXPIRED }]; },
    'Telegram: test reply': (items, run) => { calls.push(`test reply: ${run.param('Telegram: test reply', 'text', items[0])}`); return [{ ok: true, result: { message_id: 16 } }]; },
    'Table: get row': read ? [read] : [],
    'Table: write decision': (items) => { calls.push(`write ${items[0].Status}`); return written === undefined ? [row({ Status: items[0].Status })] : written; },
    'Table: reread row': reread ? [reread] : [],
    // What Telegram receives: the body the POST would send.
    'HTTP POST: Telegram remove buttons': (items, run) => {
      keyboards.push(JSON.parse(run.param('HTTP POST: Telegram remove buttons', 'jsonBody', items[0])));
      return [{ ok: true, result: { message_id: 14 } }];
    },
    'Telegram: press lost': (items, run) => { calls.push('press lost'); return [{ ok: true, result: { message_id: 15 } }]; },
    'HTTP POST: HA host reboot': (items) => { calls.push('reboot'); return reboot; },
    'HTTP POST: HA core restart': (items) => { calls.push('restart'); return restart; },
  };
  return runFlow({ workflow: WF, start, pins, env, now: NOW }).then(r => ({ ...r, calls, keyboards }));
}
const keyboard = (r) => r.output('Code: build reply')[0].telegramBody.reply_markup.inline_keyboard.flat().map(b => b.callback_data);

test('a press from another chat is answered as unknown and goes no further', async () => {
  const r = await flow({ chatId: 555 });
  assert.deepEqual(r.calls, ['answer unknown']);
  assert.ok(r.ran('Skip: press ignored'));
  assert.ok(!r.ran('Table: get row'));
});

test('Install: answered, then written, then the row is read again and Cancel stays', async () => {
  const r = await flow({ reread: row({ Status: 'approved' }) });
  assert.equal(r.failed, null);
  assert.equal(r.calls.length, 2);
  assert.match(r.calls[0], /^answer: Approved for install/);
  assert.equal(r.calls[1], 'write approved');
  // The keyboard of the message that was pressed, in its chat, now with Cancel only.
  assert.equal(r.keyboards.length, 1);
  const [sent] = r.keyboards;
  assert.deepEqual({ chat: String(sent.chat_id), message: sent.message_id }, { chat: '100000001', message: 14 });
  assert.deepEqual(sent.reply_markup.inline_keyboard.flat().map(b => b.callback_data), ['2925:cancel']);
  const at = (n) => r.order.indexOf(n);
  assert.ok(at('Telegram: answer press') < at('Table: write decision'));
  assert.ok(at('Table: write decision') < at('Table: reread row'));
  assert.ok(at('Table: reread row') < at('Code: build reply'));
  assert.deepEqual(keyboard(r), ['2925:cancel']);
  assert.ok(r.ran('HTTP POST: Telegram remove buttons'));
  assert.ok(r.ran('Skip: press handled'));
  assert.ok(!r.ran('Telegram: press lost'));
  assert.ok(!r.calls.includes('reboot'));
});

// History §8 item 72: «🔄 Reboot» under the message of HASS Updates 4 · Install and verify about a new OS.
const osWaiting = (over = {}) => row({ UpdateClass: 'os', Status: 'awaiting_reboot', DecisionBy: 'user', TargetVersion: '18.4',
  FriendlyName: 'Home Assistant Operating System Update', ...over });

test('Reboot: answered, written verifying, the button gone, and only then the host reboots', async () => {
  const r = await flow({ data: '2925:reboot', read: osWaiting(), reread: osWaiting({ Status: 'verifying', VerifyResult: 'reboot' }) });
  assert.equal(r.failed, null);
  assert.match(r.calls[0], /^answer: Rebooting the host for Home Assistant Operating System Update 18\.4/);
  assert.deepEqual(r.calls.slice(1), ['write verifying', 'reboot']);
  assert.deepEqual(keyboard(r), []);
  const at = (n) => r.order.indexOf(n);
  assert.ok(at('HTTP POST: Telegram remove buttons') < at('HTTP POST: HA host reboot'));
  assert.ok(r.ran('Code: check reboot'));
  assert.ok(r.ran('Skip: press handled'));
});

test('Reboot that lost its write: the chat is told, the button stays, nothing reboots', async () => {
  const r = await flow({ data: '2925:reboot', read: osWaiting(), written: [], reread: osWaiting() });
  assert.deepEqual(r.calls.slice(1), ['write verifying', 'press lost']);
  assert.deepEqual(keyboard(r), ['2925:reboot']);
  assert.ok(!r.calls.includes('reboot'));
  assert.ok(r.ran('Skip: press handled'));
});

test('Reboot on a row that no longer waits for it: nothing written, nothing rebooted', async () => {
  const r = await flow({ data: '2925:reboot', read: osWaiting({ Status: 'verifying', VerifyResult: 'reboot' }) });
  assert.match(r.calls[0], /^answer: No longer relevant: status verifying/);
  assert.equal(r.calls.length, 1);
  assert.ok(!r.ran('HTTP POST: HA host reboot'));
});

test('HA refuses the reboot: the run fails after the button is gone, so Global Error Handler alerts', async () => {
  const r = await flow({ data: '2925:reboot', read: osWaiting(), reread: osWaiting({ Status: 'verifying', VerifyResult: 'reboot' }),
    reboot: [{ error: { message: '401 - "Unauthorized"' } }] }).catch(e => ({ thrown: e }));
  const failure = r.thrown ? r.thrown.message : r.failed;
  assert.match(String(failure), /Home Assistant refused to reboot the host for row 2925/);
});

// History §8 item 74: «🔄 Restart HA» under the message of HASS Updates 4 · Install and verify about a HACS integration.
const hacsWaiting = (over = {}) => row({ UpdateClass: 'hacs', Status: 'awaiting_reboot', DecisionBy: 'user',
  TargetVersion: 'v3.13.3', FriendlyName: 'Sonoff LAN Update', EntityId: 'update.sonoff_lan_update', ...over });

test('Restart HA for HACS: answered, written verifying, the button gone, then HA restarts and the host does not', async () => {
  const r = await flow({ data: '2925:reboot', read: hacsWaiting(), reread: hacsWaiting({ Status: 'verifying', VerifyResult: 'reboot' }) });
  assert.equal(r.failed, null);
  assert.match(r.calls[0], /^answer: Restarting Home Assistant for Sonoff LAN Update v3\.13\.3/);
  assert.deepEqual(r.calls.slice(1), ['write verifying', 'restart']);
  assert.deepEqual(keyboard(r), []);
  const at = (n) => r.order.indexOf(n);
  assert.ok(at('HTTP POST: Telegram remove buttons') < at('HTTP POST: HA core restart'));
  assert.ok(!r.ran('HTTP POST: HA host reboot'));
  assert.ok(r.ran('Code: check reboot'));
  assert.ok(r.ran('Skip: press handled'));
});

test('Restart HA that lost its write: the chat is told in the words of the button, nothing restarts', async () => {
  const r = await flow({ data: '2925:reboot', read: hacsWaiting(), written: [], reread: hacsWaiting() });
  assert.deepEqual(r.calls.slice(1), ['write verifying', 'press lost']);
  assert.deepEqual(keyboard(r), ['2925:reboot']);
  assert.equal(r.output('Code: build reply')[0].telegramBody.reply_markup.inline_keyboard[0][0].text, '🔄 Restart HA');
  assert.match(r.output('Code: build reply')[0].lostText, /“Restart HA” did not go through/);
  assert.ok(!r.calls.includes('restart'));
});

test('HA refuses the restart: the run fails with its words after the button is gone', async () => {
  const r = await flow({ data: '2925:reboot', read: hacsWaiting(), reread: hacsWaiting({ Status: 'verifying', VerifyResult: 'reboot' }),
    restart: [{ error: { message: '500 - "The system cannot restart because the configuration is not valid"' } }] })
    .catch(e => ({ thrown: e }));
  const failure = String(r.thrown ? r.thrown.message : r.failed);
  assert.match(failure, /Home Assistant refused to restart for row 2925 \(Sonoff LAN Update v3\.13\.3\): 500 - "The system cannot restart/);
  assert.match(failure, /ha core restart/);
});

test('Cancel that lost to the Installer: no buttons, and the chat is told', async () => {
  const r = await flow({ data: '2925:cancel', read: row({ Status: 'approved', DecisionBy: 'user' }), written: [],
    reread: row({ Status: 'installing' }) });
  assert.equal(r.failed, null);
  assert.deepEqual(r.calls.slice(1), ['write awaiting_approval', 'press lost']);
  assert.deepEqual(keyboard(r), []);
  assert.ok(r.ran('Skip: press handled'));
});

test('a press on a row that is no longer current: answered, nothing written, the keyboard of its status', async () => {
  const r = await flow({ data: '2925:skip', read: row({ Status: 'superseded' }) });
  assert.equal(r.calls.length, 1);
  assert.match(r.calls[0], /^answer: No longer relevant: status superseded/);
  assert.ok(!r.ran('Table: write decision'));
  assert.ok(!r.ran('Table: reread row'));
  assert.deepEqual(keyboard(r), []);
  assert.ok(!r.ran('Telegram: press lost'));
});

test('a press on a row that does not exist: answered as not current, nothing written', async () => {
  const r = await flow({ read: null });
  assert.match(r.calls[0], /^answer: No longer relevant: status not found/);
  assert.ok(!r.ran('Table: write decision'));
});

test('Telegram refuses the answer to a webhook press: the run stops before anything is written', async () => {
  const calls = [];
  const pins = {
    'Trigger: button webhook': [delivered(press())],
    'Table: get row': [row()],
    'Telegram: answer press': () => [{ error: EXPIRED }],
    'Table: write decision': () => { calls.push('write'); return [row()]; },
  };
  await assert.rejects(runFlow({ workflow: WF, start: 'Trigger: button webhook', pins, env: WEBHOOK_ENV, now: NOW }),
    /Telegram refused the answer to the press \(Bad Request: query is too old.*query ID is invalid\): nothing was written/);
  assert.deepEqual(calls, []);
});

// Poll mode (history §8 item 91): the press comes from Telegram itself, and its query has mostly expired by the time it
// is fetched.
test('a fetched press whose answer expired is still written, and the keyboard shows it', async () => {
  const r = await flow({ source: 'poll', answered: false, reread: row({ Status: 'approved' }) });
  assert.equal(r.failed, null);
  assert.deepEqual(r.calls.slice(1), ['write approved']);
  assert.deepEqual(keyboard(r), ['2925:cancel']);
  assert.ok(r.ran('Skip: press handled'));
});

test('a late fetched press: nothing written, nothing rebooted, the chat asks to press again, the button stays', async () => {
  const r = await flow({ source: 'poll', late: true, answered: false, data: '2925:reboot', read: osWaiting() });
  assert.equal(r.failed, null);
  assert.match(r.calls[0], /^answer: Not applied: the press arrived late/);
  assert.deepEqual(r.calls.slice(1), ['press lost']);
  assert.ok(!r.ran('Table: write decision'));
  assert.ok(!r.ran('HTTP POST: HA host reboot'));
  assert.deepEqual(keyboard(r), ['2925:reboot']);
  assert.equal(r.output('Code: build reply')[0].lostText, '⚠️ “Reboot” for Home Assistant Operating System Update 18.4 '
    + 'was not applied: n8n had not fetched button presses for a while, so the press may be old. Press it again if it still applies.');
});

test('a fetched press from another chat is ignored, also when its answer expired', async () => {
  const r = await flow({ source: 'poll', answered: false, chatId: 555 });
  assert.equal(r.failed, null);
  assert.deepEqual(r.calls, ['answer unknown']);
  assert.ok(r.ran('Skip: press ignored'));
});

test('the button under the setup check report: a reply in the chat, no row read', async () => {
  for (const source of ['webhook', 'poll']) {
    const r = await flow({ source, data: 'setup:test', answered: false });
    assert.equal(r.failed, null, source);
    assert.deepEqual(r.calls, ['test reply: HASS Updates setup check: your button press reached n8n.'], source);
    assert.ok(!r.ran('Table: get row'), source);
    assert.equal(r.output('Code: parse press')[0].action, 'test');
  }
});

test('a webhook request with another secret token, or while the mode is poll, starts nothing after the check', async () => {
  for (const [secret, env] of [['someone_else', WEBHOOK_ENV], [SECRET, ENV], [SECRET, { ...ENV, HASS_UPDATES_BUTTONS: 'poll' }]]) {
    const r = await flow({ secret, env });
    assert.deepEqual(r.order, ['Trigger: button webhook', 'Code: check webhook press'], `${secret} ${env.HASS_UPDATES_BUTTONS}`);
    assert.deepEqual(r.calls, []);
  }
});
