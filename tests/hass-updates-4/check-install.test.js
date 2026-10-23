'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, NOW, row, entity, httpError } = require('./fixtures');

const check = (entityJson, rowOver = {}) => runCode({
  workflow: WF, node: 'Code: check install', input: [entityJson], now: NOW,
  refs: { 'Code: plan run': [{ _action: 'install', ...row(rowOver) }] },
}).then(r => r.items[0]);

test('the offered target version is installed, with a backup', async () => {
  const out = await check(entity());
  assert.equal(out._go, true);
  assert.equal(out._reason, null);
  assert.equal(out._rowId, 2925);
  assert.equal(out._expectedStatus, 'approved');
  assert.equal(out.Status, 'installing');
  assert.equal(out.InstalledAt, NOW);
  assert.deepEqual(out.serviceBody, { entity_id: 'update.plex_media_server_update', backup: true });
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
  assert.equal(out._reason, 'target version already installed');
});

test('an installation already running', async () => {
  const out = await check(entity({ inProgress: true }));
  assert.equal(out._go, false);
  assert.equal(out._reason, 'an installation is already running');
});

test('entity unavailable during an HA restart', async () => {
  const out = await check(entity({ state: 'unavailable' }));
  assert.equal(out._go, false);
  assert.equal(out._reason, 'entity is unavailable');
});

test('a failed HA read installs nothing', async () => {
  const out = await check(httpError('connect ECONNREFUSED 172.30.32.1:8123', 'ECONNREFUSED'));
  assert.equal(out._go, false);
  assert.equal(out._reason, 'HA entity read failed');
});
