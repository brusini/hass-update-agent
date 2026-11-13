'use strict';
// HASS Updates 3 · Verdict buttons from the trigger to the end: which nodes run, in which order, for a press that is
// not ours, a written press, a press that lost its write, and a press that is no longer current (tests/n8n-flow.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { runFlow } = require('../n8n-flow');
const { WF, NOW, ENV, press, row } = require('./fixtures');

function flow({ data = '2925:install', chatId, read = row(), written, reread, reboot = [{}], restart = [{}] }) {
  const calls = [];
  const keyboards = [];
  const pins = {
    'Trigger: button press': [press({ data, ...(chatId ? { chatId } : {}) })],
    'Telegram: answer unknown': (items) => { calls.push('answer unknown'); return [{ ok: true, result: true }]; },
    'Telegram: answer press': (items) => { calls.push(`answer: ${items[0].text}`); return [{ ok: true, result: true }]; },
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
  return runFlow({ workflow: WF, start: 'Trigger: button press', pins, env: ENV, now: NOW }).then(r => ({ ...r, calls, keyboards }));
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

test('Telegram refuses the answer: the run stops before anything is written', async () => {
  const pins = {
    'Trigger: button press': [press()],
    'Table: get row': [row()],
    'Telegram: answer press': () => { throw new Error('Bad Request: query is too old and response timeout expired or query ID is invalid'); },
  };
  await assert.rejects(runFlow({ workflow: WF, start: 'Trigger: button press', pins, env: ENV, now: NOW }), /query ID is invalid/);
});
