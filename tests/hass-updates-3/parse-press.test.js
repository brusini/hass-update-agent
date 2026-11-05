'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, ENV, press } = require('./fixtures');

const parse = (input, env = ENV) => runCode({ workflow: WF, node: 'Code: parse press', input: [input], env })
  .then(r => r.items[0]);

test('each of the six buttons is accepted with row id, query id and message', async () => {
  for (const action of ['install', 'skip', 'snooze7', 'problem', 'cancel', 'reboot']) {
    const out = await parse(press({ data: `2925:${action}` }));
    assert.equal(out._valid, true, action);
    assert.equal(out.action, action);
    assert.equal(out.rowId, 2925);
    assert.equal(out.queryId, '1000000000000000002');
    assert.equal(out.chatId, '100000001');
    assert.equal(out.messageId, 14);
  }
});

test('a press from another chat is rejected', async () => {
  const out = await parse(press({ chatId: 123456 }));
  assert.equal(out._valid, false);
  assert.equal(out._problem, 'foreign chat');
  assert.equal(out.rowId, null);
});

test('unknown actions and malformed data are rejected, the query id is kept for the answer', async () => {
  for (const data of ['2925:delete', '=2925:install', 'status:4:123', '2925', 'abc:install', '']) {
    const out = await parse(press({ data }));
    assert.equal(out._valid, false, data);
    assert.match(out._problem, /unknown button data/, data);
    assert.equal(out.queryId, '1000000000000000002');
    assert.equal(out.action, null);
  }
});

test('an update without a callback query is not a press', async () => {
  const out = await parse({ update_id: 1, message: { text: 'hi' } });
  assert.equal(out._valid, false);
  assert.equal(out._problem, 'not a button press');
});

test('the owner\'s chat comes from the environment; without it no press is trusted', async () => {
  const other = await parse(press({ chatId: 123456 }), { HASS_UPDATES_CHAT_ID: ' 123456 ' });
  assert.equal(other._valid, true);
  assert.equal(other.chatId, '123456');
  for (const env of [{}, { HASS_UPDATES_CHAT_ID: '  ' }]) {
    await assert.rejects(parse(press(), env), /HASS_UPDATES_CHAT_ID is not set/);
  }
});
