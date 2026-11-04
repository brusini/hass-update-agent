'use strict';
// HASS Updates 4 · Install and verify from the schedule to the end: the timestamp branch first, then one install, a
// lost race, an install that is not current any more, a quiet run, a verification, and an unknown action
// (tests/n8n-flow.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { runFlow } = require('../n8n-flow');
const { WF, NOW, row, entity, addonInfo, haConfig } = require('./fixtures');
const { install } = require('./logs');

const STARTED = '2026-09-22T09:40:00.000Z';

function flow({ rows = [row()], ent = entity(), marked, installAnswer = [{}], now = NOW, extra = {} }) {
  const calls = [];
  const pins = {
    'Trigger: every 20 min': [{ timestamp: now }],
    'HTTP POST: HA installer timestamp': () => { calls.push('timestamp'); return [{ state: 'stamped' }]; },
    'Table: get busy rows': () => { calls.push('busy rows'); return rows; },
    'HTTP GET: HA check entity': [ent],
    'Table: mark installing': (items) => { calls.push(`mark ${items[0].Status}`); return marked === undefined ? [{ ...rows[0], Status: 'installing' }] : marked; },
    'HTTP POST: HA update install': (items, run) => {
      calls.push(`install ${run.param('HTTP POST: HA update install', 'jsonBody', items[0])}`);
      return installAnswer;
    },
    'Table: write install result': (items) => { calls.push(`install result ${items[0].Status}`); return [{ ...rows[0], ...items[0], id: items[0]._rowId }]; },
    'Table: write verify result': (items) => { calls.push(`verify result ${items[0].Status}`); return [{ ...rows[0], ...items[0], id: items[0]._rowId }]; },
    'Telegram: send result': (items) => { calls.push('send result'); return [{ ok: true }]; },
    'Telegram: send done': (items) => { calls.push('send done'); return [{ ok: true }]; },
    ...extra,
  };
  return runFlow({ workflow: WF, start: 'Trigger: every 20 min', pins, now }).then(r => ({ ...r, calls }));
}

test('the timestamp branch runs before the table is read (the order the sticky note asks for)', async () => {
  const r = await flow({});
  assert.deepEqual(r.calls.slice(0, 2), ['timestamp', 'busy rows']);
});

test('one approved add-on: marked installing, installed, written verifying, the "installing" message sent', async () => {
  const r = await flow({});
  assert.equal(r.failed, null);
  assert.deepEqual(r.calls.slice(2).map(c => c.replace(/ \{.*$/, '')), ['mark installing', 'install', 'install result verifying', 'send result']);
  assert.match(r.calls.find(c => c.startsWith('install ')), /"entity_id":"update\.plex_media_server_update"/);
  assert.ok(r.ran('Skip: message sent'));
  assert.ok(!r.ran('HTTP GET: HA verify entity'));
});

test('a refusal of HA: written failed, the failure message sent', async () => {
  const r = await flow({ installAnswer: [{ error: { message: '400 - {"message":"refused"}', status: 400 } }] });
  assert.ok(r.calls.includes('install result failed'));
  assert.ok(r.calls.includes('send result'));
});

test('the row changed between the read and the mark: no install, the lost race is skipped', async () => {
  const r = await flow({ marked: [] });
  assert.ok(r.ran('Skip: install lost race'));
  assert.ok(!r.ran('HTTP POST: HA update install'));
  assert.ok(!r.calls.some(c => c.startsWith('send')));
});

test('the update is no longer offered: nothing is marked or installed', async () => {
  const r = await flow({ ent: entity({ state: 'off', installed: '4.1.1', latest: '4.1.1' }) });
  assert.ok(r.ran('Skip: install not current'));
  assert.ok(!r.ran('Table: mark installing'));
});

test('outside the install window: the run is idle', async () => {
  const r = await flow({ now: '2026-09-22T19:00:00.000Z' });   // 21:00 CEST
  assert.ok(r.ran('Skip: nothing to do'));
  assert.ok(!r.ran('HTTP GET: HA check entity'));
});

test('a verifying add-on that started cleanly: written done, the "installed" message goes out with its button', async () => {
  const busy = row({ Status: 'verifying', InstalledAt: STARTED });
  const r = await flow({ rows: [busy], extra: {
    'HTTP GET: HA verify entity': [entity({ state: 'off', installed: '4.1.1' })],
    'Code: read addon info': [addonInfo('started')],
    'HTTP GET: HA addon log': [install(STARTED, { after: ['[11:40:25] INFO: Starting the Plex Media Server...'] })],
    'HTTP GET: HA config': [haConfig({ version: '2026.9.4' })],
  } });
  assert.equal(r.failed, null);
  assert.ok(r.calls.includes('verify result done'));
  assert.ok(r.calls.includes('send done'));
  assert.ok(!r.ran('Telegram: send result'));
  assert.ok(!r.ran('HTTP POST: HA update install'));
});

test('a verifying add-on that HA still installs: nothing is written, nothing is sent', async () => {
  const busy = row({ Status: 'verifying', InstalledAt: STARTED });
  const r = await flow({ rows: [busy], extra: {
    'HTTP GET: HA verify entity': [entity({ inProgress: true })],
    'Code: read addon info': [addonInfo('started')],
    'HTTP GET: HA addon log': [install(STARTED)],
    'HTTP GET: HA config': [haConfig({ version: '2026.9.4' })],
  } });
  assert.ok(r.ran('Skip: still installing'));
  assert.ok(!r.calls.some(c => c.startsWith('verify result')));
  assert.ok(!r.calls.some(c => c.startsWith('send')));
});

test('the result write that matched nothing: no message about it', async () => {
  const r = await flow({ extra: { 'Table: write install result': (items) => [] } });
  assert.ok(r.ran('Code: build message'));
  assert.ok(r.ran('Skip: nothing to send'));
  assert.ok(!r.calls.some(c => c.startsWith('send')));
});

test('an action no rule knows ends at Fail: unknown action', async () => {
  const r = await runFlow({ workflow: WF, start: 'Switch: route action', input: [{ _action: 'reinstall' }], now: NOW });
  assert.match(r.failed, /^Fail: unknown action: Code: plan run produced an unknown _action\./);
});
