'use strict';
// Code: check reboot — after a written «🔄 Reboot» press, HTTP POST: HA host reboot asks HA to reboot the host, which
// takes HA, n8n and the run down with it (history §8 item 72). Only an HTTP status that HA itself sent is a refusal.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF } = require('./fixtures');

const plan = { _actionable: true, _action: 'reboot', _rowId: 3005, name: 'Home Assistant Operating System Update',
  targetVersion: '18.4' };
const check = (answer) => runCode({ workflow: WF, node: 'Code: check reboot', input: [answer],
  refs: { 'Code: plan decision': [plan] } });

test('an answer, a timeout, a dropped connection or a gateway status of the proxy: the reboot went out', async () => {
  for (const answer of [
    {},
    { error: { message: 'timeout of 15000ms exceeded', code: 'ECONNABORTED' } },
    { error: { message: 'socket hang up', code: 'ECONNRESET' } },
    { error: { message: 'connect ECONNREFUSED 172.30.32.2:80', code: 'ECONNREFUSED' } },
    { error: { message: '502 - "Bad Gateway"', status: 502 } },
    { error: { message: '504 - "Gateway Timeout"' } },
  ]) {
    const { items } = await check(answer);
    assert.deepEqual(items, [{ _rowId: 3005, rebootAsked: true }], JSON.stringify(answer));
  }
});

test('an HTTP status of HA itself is a refusal: the run fails and says how to reboot by hand', async () => {
  for (const error of [{ message: '401 - "Unauthorized"' }, { message: '500 - {"message":"Failed to reboot the host"}', status: 500 },
    { message: '400 - {"message":"Service hassio.host_reboot not found."}' }]) {
    await assert.rejects(check({ error }), (e) => {
      assert.match(e.message, /^Home Assistant refused to reboot the host for row 3005 \(Home Assistant Operating System Update 18\.4\): /);
      assert.match(e.message, /Reboot it by hand: ha host reboot in the terminal of Home Assistant/);
      return true;
    });
  }
});
