'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, NOW, row, coreRow, osRow } = require('./fixtures');

const plan = (rows, now = NOW, timezone) => runCode({ workflow: WF, node: 'Code: plan run', input: rows, now, timezone })
  .then(r => r.items);

test('one approved add-on inside the window is installed', async () => {
  const out = await plan([row()]);
  assert.equal(out.length, 1);
  assert.equal(out[0]._action, 'install');
  assert.equal(out[0].id, 2925);
  assert.equal(out[0].EntityId, 'update.plex_media_server_update');
});

// Every row that may go is passed on, the oldest id first: Code: check install installs the first one HA still
// offers, one per run (history §8 item 54).
test('every eligible row goes on as a candidate, the oldest id first', async () => {
  const out = await plan([row({ id: 3001 }), row({ id: 2990 }), row({ id: 3100 })]);
  assert.deepEqual(out.map(i => [i._action, i.id]), [['install', 2990], ['install', 3001], ['install', 3100]]);
});

test('a busy row is the lock: the run only verifies', async () => {
  const out = await plan([row(), row({ id: 2930, Status: 'installing' }), row({ id: 2931, Status: 'verifying' })]);
  assert.deepEqual(out.map(i => [i._action, i.id]), [['verify', 2930], ['verify', 2931]]);
});

test('verification runs outside the install window', async () => {
  const out = await plan([row({ Status: 'verifying' })], '2026-09-22T21:40:00.000Z');
  assert.equal(out[0]._action, 'verify');
});

test('the window is 10:00-19:59 in the time zone of n8n (Europe/Berlin in the tests)', async () => {
  const at = async (iso) => (await plan([row()], iso))[0];
  assert.equal((await at('2026-09-22T07:59:00.000Z'))._action, 'idle');   // 09:59 CEST
  assert.equal((await at('2026-09-22T08:00:00.000Z'))._action, 'install'); // 10:00 CEST
  assert.equal((await at('2026-09-22T17:59:00.000Z'))._action, 'install'); // 19:59 CEST
  const late = await at('2026-09-22T18:00:00.000Z');                      // 20:00 CEST
  assert.equal(late._action, 'idle');
  assert.match(late.reason, /outside the install window \(hour 20\)/);
  // Winter time: 10:00 CET is 09:00 UTC.
  assert.equal((await at('2026-12-01T08:59:00.000Z'))._action, 'idle');
  assert.equal((await at('2026-12-01T09:00:00.000Z'))._action, 'install');
});

test('approved rows of other classes wait', async () => {
  for (const UpdateClass of ['supervisor', '']) {
    const out = await plan([row({ UpdateClass, EntityId: 'update.other' })]);
    assert.equal(out[0]._action, 'idle', UpdateClass);
    assert.match(out[0].reason, /none of an installable class/);
    assert.equal(out[0].approved, 1);
  }
});

test('an add-on is picked over an older row of a class that is not installed', async () => {
  const out = await plan([row({ id: 2800, UpdateClass: 'supervisor' }), row({ id: 2925 })]);
  assert.equal(out[0]._action, 'install');
  assert.equal(out[0].id, 2925);
});

// History §8 item 74: a HACS row is installed like an add-on, and keeps no day apart from core and OS (owner, 09.11).
test('an approved HACS row is installed like an add-on, the day after core or OS does not hold it', async () => {
  const hacs = row({ id: 3011, UpdateClass: 'hacs', EntityId: 'update.sonoff_lan_update' });
  const out = await plan([hacs]);
  assert.equal(out[0]._action, 'install');
  assert.equal(out[0].id, 3011);
  const recentCore = row({ id: 2970, UpdateClass: 'core', Status: 'done', InstalledAt: '2026-09-22T08:00:00.000Z' });
  assert.equal((await plan([recentCore, hacs]))[0].id, 3011);
});

// History §8 item 40.
test('an approved core row is installed like an add-on: same window, oldest id first', async () => {
  const out = await plan([coreRow()]);
  assert.equal(out.length, 1);
  assert.equal(out[0]._action, 'install');
  assert.equal(out[0].EntityId, 'update.home_assistant_core_update');
  assert.equal((await plan([coreRow()], '2026-09-22T18:00:00.000Z'))[0]._action, 'idle');   // 20:00 CEST
  const both = await plan([row({ id: 2980 }), coreRow()]);
  assert.deepEqual(both.map(i => i.id), [2970, 2980]);
});

// ── OS (history §8 item 72) ──

test('an approved OS row is installed like core: same window, one per run', async () => {
  const out = await plan([osRow()]);
  assert.deepEqual(out.map(i => [i._action, i.id]), [['install', 3005]]);
  assert.equal((await plan([osRow()], '2026-09-22T18:00:00.000Z'))[0]._action, 'idle');   // 20:00 CEST
});

test('a new OS that waits for a reboot holds the lock and is verified on every run, at any hour', async () => {
  for (const at of [NOW, '2026-09-22T23:40:00.000Z']) {
    const out = await plan([row(), osRow({ Status: 'awaiting_reboot', InstalledAt: '2026-09-21T10:00:00.000Z' })], at);
    assert.deepEqual(out.map(i => [i._action, i.id]), [['verify', 3005]], at);
  }
});

// Core and OS restart HA or the host: one does not follow the other within a day (owner, 05.11).
const ago = (hours) => new Date(Date.parse(NOW) - hours * 3600000).toISOString();

test('an OS row waits a day after a core install, and core waits after an OS install; add-ons do not', async () => {
  const coreDone = coreRow({ Status: 'done', InstalledAt: ago(10) });
  const held = await plan([osRow(), coreDone]);
  assert.equal(held[0]._action, 'idle');
  assert.equal(held[0].reason, 'row 3005 (os) waits: core row 2970 was installed less than 24 h ago');
  assert.deepEqual((await plan([osRow(), coreDone, row({ id: 3010 })])).map(i => [i._action, i.id]), [['install', 3010]]);
  const osDone = osRow({ Status: 'done', InstalledAt: ago(3) });
  assert.match((await plan([coreRow(), osDone]))[0].reason, /^row 2970 \(core\) waits: os row 3005 was installed/);
  // A failed install counts as well: it restarted something all the same.
  assert.equal((await plan([osRow(), coreRow({ Status: 'failed', InstalledAt: ago(23) })]))[0]._action, 'idle');
});

test('after a day, or after an install of the same class, the next one goes ahead', async () => {
  assert.equal((await plan([osRow(), coreRow({ Status: 'done', InstalledAt: ago(25) })]))[0]._action, 'install');
  assert.equal((await plan([coreRow(), coreRow({ id: 2960, Status: 'done', InstalledAt: ago(2) })]))[0]._action, 'install');
  assert.equal((await plan([osRow(), row({ id: 2990, Status: 'done', InstalledAt: ago(1) })]))[0]._action, 'install');
});

test('a busy core row is the lock for every other install', async () => {
  const out = await plan([row(), coreRow({ Status: 'verifying' })]);
  assert.deepEqual(out.map(i => [i._action, i.id]), [['verify', 2970]]);
});

test('nothing approved is idle', async () => {
  const out = await plan([]);
  assert.equal(out.length, 1);
  assert.equal(out[0]._action, 'idle');
  assert.equal(out[0].reason, 'nothing approved');
});

test('an empty Data Table item ({}) is ignored', async () => {
  const out = await plan([{}]);
  assert.equal(out[0]._action, 'idle');
});

test('the window follows the time zone of n8n, not a zone of its own', async () => {
  // 08:00 UTC is 10:00 in Berlin, 04:00 in New York; 14:00 UTC is 10:00 in New York.
  assert.equal((await plan([row()], '2026-09-22T08:00:00.000Z', 'America/New_York'))[0]._action, 'idle');
  assert.equal((await plan([row()], '2026-09-22T14:00:00.000Z', 'America/New_York'))[0]._action, 'install');
});

// History §8 item 88 (owner, 13.11): HACS goes first among the approved rows, before older ones of any other class, so
// an integration that needs its update for a new core gets it before core.
test('an approved HACS row is installed before older approved rows of other classes', async () => {
  const hacs = row({ id: 3011, UpdateClass: 'hacs', EntityId: 'update.sonoff_lan_update' });
  const out = await plan([coreRow({ id: 2990 }), row({ id: 2995 }), osRow({ id: 2999 }), hacs]);
  assert.deepEqual(out.map(i => [i._action, i.id]), [['install', 3011], ['install', 2990], ['install', 2995], ['install', 2999]]);
  // Two HACS rows: the older first; without HACS the oldest of the rest, as before.
  assert.equal((await plan([hacs, row({ id: 3005, UpdateClass: 'hacs' }), coreRow({ id: 2990 })]))[0].id, 3005);
  assert.equal((await plan([coreRow({ id: 2990 }), row({ id: 2995 })]))[0].id, 2990);
});

test('a HACS integration waiting for the restart holds an approved core row', async () => {
  const out = await plan([coreRow({ id: 2990 }), row({ id: 3011, UpdateClass: 'hacs', Status: 'awaiting_reboot' })]);
  assert.deepEqual(out.map(i => [i._action, i.id]), [['verify', 3011]]);
});
