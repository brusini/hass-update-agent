'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, NOW, row, entity, httpError, coreRow, coreEntity, hacsRow, hacsEntity, osRow, osEntity } = require('./fixtures');

const check = (entityJson, rowOver = {}) => runCode({
  workflow: WF, node: 'Code: check install', input: [entityJson], now: NOW,
  refs: { 'Code: plan run': [{ _action: 'install', ...row(rowOver) }] },
}).then(r => r.items[0]);

/** Several candidates of Code: plan run, each with the entity HTTP GET: HA check entity read for it. */
const checkAll = (pairs) => runCode({
  workflow: WF, node: 'Code: check install', input: pairs.map(p => p[1]), now: NOW,
  refs: { 'Code: plan run': pairs.map(p => ({ _action: 'install', ...p[0] })) },
}).then(r => r.items);

test('the offered target version is installed, with a backup', async () => {
  const out = await check(entity());
  assert.equal(out._go, true);
  assert.equal(out._reason, null);
  assert.equal(out._rowId, 2925);
  assert.equal(out._expectedStatus, 'approved');
  assert.equal(out.Status, 'installing');
  assert.equal(out.InstalledAt, NOW);
  assert.deepEqual(out.serviceBody, { entity_id: 'update.plex_media_server_update', backup: true });
  assert.equal(out._updateClass, 'addon');
});

test('no backup when the entity does not support it', async () => {
  const out = await check(entity({ features: 17 }));
  assert.equal(out._go, true);
  assert.equal(out.serviceBody.backup, false);
});

test('no backup when the row says it is not supported', async () => {
  const out = await check(entity(), { SupportsBackup: false });
  assert.equal(out.serviceBody.backup, false);
});

test('HA offers another version: nothing is written, WF1 closes the row', async () => {
  const out = await check(entity({ latest: '4.1.2' }));
  assert.equal(out._go, false);
  assert.match(out._reason, /HA offers 4\.1\.2/);
});

test('already installed by hand', async () => {
  const out = await check(entity({ state: 'off', installed: '4.1.1' }));
  assert.equal(out._go, false);
  assert.equal(out._reason, 'row 2925: target version already installed');
});

test('an installation already running', async () => {
  const out = await check(entity({ inProgress: true }));
  assert.equal(out._go, false);
  assert.equal(out._reason, 'row 2925: an installation is already running');
});

test('entity unavailable during an HA restart', async () => {
  const out = await check(entity({ state: 'unavailable' }));
  assert.equal(out._go, false);
  assert.equal(out._reason, 'row 2925: entity is unavailable');
});

test('a failed HA read installs nothing', async () => {
  const out = await check(httpError('connect ECONNREFUSED 172.30.32.1:8123', 'ECONNREFUSED'));
  assert.equal(out._go, false);
  assert.equal(out._reason, 'row 2925: HA entity read failed');
});

// ── several approved rows (history §8 item 54) ──

test('the first row HA moved past does not hold back the next one: the next one is installed', async () => {
  const out = await checkAll([[row(), entity({ latest: '4.1.2' })], [row({ id: 2990, EntityId: 'update.glances_update',
    TargetVersion: '0.23.1' }), { ...entity({ installed: '0.23.0', latest: '0.23.1' }), entity_id: 'update.glances_update' }]]);
  assert.equal(out.length, 1);
  assert.equal(out[0]._go, true);
  assert.equal(out[0]._rowId, 2990);
  assert.deepEqual(out[0].serviceBody, { entity_id: 'update.glances_update', backup: true });
});

test('no row HA still offers: nothing is installed, every reason is named', async () => {
  const [out] = await checkAll([[row(), entity({ latest: '4.1.2' })], [row({ id: 2990 }), entity({ state: 'unavailable' })]]);
  assert.equal(out._go, false);
  assert.equal(out._reason, 'row 2925: HA offers 4.1.2, row targets 4.1.1; row 2990: entity is unavailable');
});

test('a candidate HA already installs stops the run, wherever it stands in the order', async () => {
  const [first] = await checkAll([[row(), entity({ inProgress: true })], [row({ id: 2990 }), entity()]]);
  assert.equal(first._go, false);
  assert.equal(first._reason, 'row 2925: an installation is already running');
  const [later] = await checkAll([[row(), entity()], [row({ id: 2990 }), entity({ inProgress: true })]]);
  assert.equal(later._go, false);
  assert.equal(later._reason, 'row 2990: an installation is already running');
});

test('core waits behind an approved HACS row HA does not offer as approved; a HACS row installed by hand does not hold it', async () => {
  const [held] = await checkAll([[hacsRow(), hacsEntity({ latest: 'v3.13.4' })], [coreRow(), coreEntity()]]);
  assert.equal(held._go, false);
  assert.match(held._reason, /row 2970: waits for HACS row 3011$/);
  const [goes] = await checkAll([[hacsRow(), hacsEntity({ installed: 'v3.13.3', latest: 'v3.13.3', state: 'off' })], [coreRow(), coreEntity()]]);
  assert.equal(goes._go, true);
  assert.equal(goes._rowId, 2970);
  assert.equal(goes._updateClass, 'core');
  // the OS behind the waiting core waits with it: installed first, it would hold core back for a day
  const hacsOff = [hacsRow(), hacsEntity({ state: 'unavailable' })];
  const [os] = await checkAll([hacsOff, [coreRow(), coreEntity()], [osRow(), osEntity()]]);
  assert.equal(os._go, false);
  assert.match(os._reason, /row 2970: waits for HACS row 3011; row 3005: waits for core row 2970$/);
  assert.equal((await checkAll([hacsOff, [osRow(), osEntity()]]))[0]._rowId, 3005, 'without a waiting core the OS goes');
  // an add-on behind the HACS row is not held
  const [addon] = await checkAll([[hacsRow(), hacsEntity({ latest: 'v3.13.4' })], [row(), entity()]]);
  assert.equal(addon._rowId, 2925);
});

test('a mark of a running install that has not moved for four hours holds back its own row only', async () => {
  const minutesAgo = (m) => new Date(Date.parse(NOW) - m * 60000).toISOString();
  const marked = (at) => ({ ...entity({ inProgress: true }), last_updated: at });
  const pick = async (at) => (await checkAll([[row(), marked(at)], [row({ id: 2990 }), entity()]]))[0];
  assert.equal((await pick(minutesAgo(239)))._go, false, 'still running');
  const stuck = await pick(minutesAgo(241));
  assert.equal(stuck._go, true);
  assert.equal(stuck._rowId, 2990);
  for (const at of [undefined, 'not a date']) assert.equal((await pick(at))._go, false, 'unknown age counts as running');
  const alone = await check(marked(minutesAgo(600)));
  assert.equal(alone._reason, 'row 2925: marked as installing for more than 240 minutes');
});
