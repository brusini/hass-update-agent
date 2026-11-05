'use strict';
// Code: read os info — for an OS row, what the host runs, what waits for a reboot and when the host last booted, from
// the Supervisor's /os/info and /host/info (history §8 item 72). Other rows make no call.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, row, osRow } = require('./fixtures');

const NODE = 'Code: read os info';
const ENV = { SUPERVISOR_TOKEN: 'supervisor-token' };
// The Supervisor answers, as its API builds them; the boot time is systemd's FinishTimestamp in microseconds.
const OS_INFO = { result: 'ok', data: { version: '18.2', version_latest: '18.4', version_pending: '18.4', update_available: false,
  board: 'rpi5-64', boot: 'A', data_disk: 'nvme0n1', boot_slots: { A: { state: 'booted', status: 'good', version: '18.2' },
    B: { state: 'inactive', status: 'good', version: '18.4' } } } };
const HOST_INFO = { result: 'ok', data: { hostname: 'homeassistant', kernel: '6.18.34-haos-raspi', boot_timestamp: 1790056800123456,
  startup_time: 21.4, operating_system: 'Home Assistant OS 18.2' } };

async function read(r, answer) {
  const calls = [];
  const out = await runCode({ workflow: WF, node: NODE, env: ENV, input: [{ entity_id: r.EntityId }],
    refs: { 'Code: plan run': [r] }, http: async (o) => { calls.push(o); return answer(o); } });
  return { out: out.items[0], calls };
}
const supervisor = async (o) => (o.url.endsWith('/os/info') ? OS_INFO : HOST_INFO);

test('an OS row: the running and the pending system, the slot and the boot time, nothing else', async () => {
  const { out, calls } = await read(osRow(), supervisor);
  assert.deepEqual(out, { result: 'ok', data: { version: '18.2', version_pending: '18.4', boot_slot: 'A',
    booted_at: '2026-09-22T06:00:00.123Z' } });
  assert.deepEqual(calls.map(c => c.url), ['http://supervisor/os/info', 'http://supervisor/host/info']);
  for (const c of calls) {
    assert.deepEqual({ ...c, url: undefined }, { method: 'GET', url: undefined,
      headers: { Authorization: 'Bearer supervisor-token' }, json: true, timeout: 15000 });
  }
});

test('nothing pending, no boot time: null fields', async () => {
  const { out } = await read(osRow(), async (o) => (o.url.endsWith('/os/info')
    ? { result: 'ok', data: { version: '18.4', version_pending: null, boot: 'B' } } : { result: 'ok', data: {} }));
  assert.deepEqual(out.data, { version: '18.4', version_pending: null, boot_slot: 'B', booted_at: null });
});

test('another class makes no call; a failed call becomes { error }', async () => {
  const other = await read(row(), supervisor);
  assert.deepEqual(other.calls, []);
  assert.deepEqual(other.out, { error: { message: 'Not an OS row.' } });
  const failed = await read(osRow(), async () => { throw new Error('connect ECONNREFUSED 172.30.32.2:80'); });
  assert.deepEqual(failed.out, { error: { message: 'connect ECONNREFUSED 172.30.32.2:80' } });
});

test('the node runs per busy row and passes its errors on', () => {
  const n = WF.nodes.find(x => x.name === NODE);
  assert.equal(n.parameters.mode, 'runOnceForEachItem');
  assert.equal(n.onError, 'continueRegularOutput');
});
