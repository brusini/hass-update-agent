'use strict';
// HASS Updates 4 · Install and verify from the schedule to the end: the timestamp branch first, then one install, a
// lost race, an install that is not current any more, a quiet run, a verification, an unknown action, and the calls
// to HA that may fail without costing the row (tests/n8n-flow.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { runFlow } = require('../n8n-flow');
const { WF, NOW, row, entity, addonInfo, haConfig, coreRow, osRow, osEntity, osInfo, hacsRow, hacsEntity, hacsInfo } = require('./fixtures');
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
    'Telegram: send reboot': (items) => { calls.push('send reboot'); return [{ ok: true }]; },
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

// History §8 item 54: a row HA moved past does not hold back the next approved one until WF1 closes it.
test('two approved rows, the first no longer offered: the second is marked, installed and written', async () => {
  const second = row({ id: 2990, EntityId: 'update.glances_update', FriendlyName: 'Glances Update', TargetVersion: '0.23.1' });
  const glances = { ...entity({ installed: '0.23.0', latest: '0.23.1' }), entity_id: 'update.glances_update' };
  const reads = [], written = [];
  const r = await flow({ rows: [row(), second], marked: [{ ...second, Status: 'installing' }], extra: {
    'HTTP GET: HA check entity': (items) => items.map(i => { reads.push(i.id); return i.id === 2990 ? glances : entity({ latest: '4.1.2' }); }),
    'Table: write install result': (items) => { written.push(items[0]); return [{ ...second, ...items[0], id: items[0]._rowId }]; },
  } });
  assert.deepEqual(reads, [2925, 2990]);
  assert.ok(r.ran('Table: mark installing'));
  assert.match(r.calls.find(c => c.startsWith('install ')), /"entity_id":"update\.glances_update"/);
  assert.deepEqual(written.map(x => [x._rowId, x.Status]), [[2990, 'verifying']]);
  assert.ok(r.calls.includes('send result'));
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

// The calls to HA that may fail without stopping the run: each one costs at most this run, never the row.
const down = (message = 'connect ECONNREFUSED') => [{ error: { message } }];
const verifying = (extra) => ({ rows: [row({ Status: 'verifying', InstalledAt: STARTED })], extra: {
  'HTTP GET: HA verify entity': [entity({ state: 'off', installed: '4.1.1' })],
  'Code: read addon info': [addonInfo('started')],
  'HTTP GET: HA addon log': [install(STARTED, { after: ['[11:40:25] INFO: Starting the Plex Media Server...'] })],
  'HTTP GET: HA config': [haConfig({ version: '2026.9.4' })],
  ...extra,
} });

test('HA does not take the timestamp: the install goes ahead', async () => {
  const r = await flow({ extra: { 'HTTP POST: HA installer timestamp': down() } });
  assert.equal(r.failed, null);
  assert.deepEqual(r.calls.map(c => c.replace(/ \{.*$/, '')), ['busy rows', 'mark installing', 'install', 'install result verifying', 'send result']);
});

test('HA does not answer for the entity before the install: nothing is marked, the row waits for the next run', async () => {
  const r = await flow({ extra: { 'HTTP GET: HA check entity': down() } });
  assert.equal(r.failed, null);
  assert.ok(r.ran('Skip: install not current'));
  assert.ok(!r.ran('Table: mark installing'));
  assert.ok(!r.ran('HTTP POST: HA update install'));
});

test('HA does not answer for the entity after the install: nothing is written, the next run looks again', async () => {
  const r = await flow(verifying({ 'HTTP GET: HA verify entity': down() }));
  assert.equal(r.failed, null);
  assert.ok(r.ran('Skip: still installing'));
  assert.ok(!r.calls.some(c => c.startsWith('verify result') || c.startsWith('send')));
});

test('the add-on log cannot be read: the update is done all the same, and the note says the log was not read', async () => {
  const r = await flow(verifying({ 'HTTP GET: HA addon log': down('401 - Unauthorized') }));
  assert.equal(r.failed, null);
  assert.ok(r.calls.includes('verify result done'));
  assert.match(JSON.stringify(r.output('Code: check verify')), /log: not read \(401 - Unauthorized\)/);
  assert.ok(r.calls.includes('send done'));
});

test('the verify write that matched nothing: no message about it', async () => {
  const r = await flow(verifying({ 'Table: write verify result': () => [] }));
  assert.ok(r.ran('Code: build message'));
  assert.ok(r.ran('Skip: nothing to send'));
  assert.ok(!r.calls.some(c => c.startsWith('send')));
});

// ── OS (history §8 item 72) ──
const osVerify = (over, info) => ({ rows: [osRow({ Status: 'verifying', InstalledAt: STARTED, ...over })], extra: {
  'HTTP GET: HA verify entity': [osEntity({ state: 'off', installed: '18.4' })],
  'Code: read addon info': [{ error: { message: 'No add-on slug: not an add-on row.' } }],
  'HTTP GET: HA addon log': [{ error: { message: '404 - Not Found' } }],
  'Code: read os info': [info],
  'HTTP GET: HA config': [haConfig({ version: '2026.10.4' })],
} });

test('an approved OS row: installed like core, the "installing" message says a button will ask for the reboot', async () => {
  const r = await flow({ rows: [osRow()], ent: osEntity() });
  assert.equal(r.failed, null);
  assert.deepEqual(r.calls.slice(2).map(c => c.replace(/ \{.*$/, '')), ['mark installing', 'install', 'install result verifying', 'send result']);
  assert.match(r.calls.find(c => c.startsWith('install ')), /"entity_id":"update\.home_assistant_operating_system_update","backup":true/);
});

test('an OS written next to the running one: awaiting_reboot, and the message with the Reboot button', async () => {
  const r = await flow(osVerify({}, osInfo({ pending: '18.4' })));
  assert.equal(r.failed, null);
  assert.ok(r.calls.includes('verify result awaiting_reboot'));
  assert.ok(r.calls.includes('send reboot'));
  assert.ok(!r.ran('Telegram: send done'));
  assert.ok(!r.ran('Telegram: send result'));
});

test('an OS that waits for the owner: nothing written, nothing sent, run after run', async () => {
  const r = await flow(osVerify({ Status: 'awaiting_reboot', updatedAt: STARTED }, osInfo({ pending: '18.4' })));
  assert.equal(r.failed, null);
  assert.ok(r.ran('Skip: still installing'));
  assert.ok(!r.calls.some(c => c.startsWith('verify result') || c.startsWith('send')));
});

test('core waits a day after an OS install: the run is idle', async () => {
  const osDone = osRow({ Status: 'done', InstalledAt: '2026-09-22T06:00:00.000Z' });
  const r = await flow({ rows: [coreRow(), osDone] });
  assert.ok(r.ran('Skip: nothing to do'));
  assert.ok(!r.ran('HTTP GET: HA check entity'));
});

// ── HACS (history §8 item 74) ──
const hacsVerify = (info) => ({ rows: [hacsRow({ Status: 'verifying', InstalledAt: STARTED, updatedAt: STARTED })], extra: {
  'HTTP GET: HA verify entity': [hacsEntity({ state: 'off', installed: 'v3.13.3' })],
  'Code: read addon info': [{ error: { message: 'No add-on slug: not an add-on row.' } }],
  'HTTP GET: HA addon log': [{ error: { message: '404 - Not Found' } }],
  'Code: read hacs info': [info],
  'HTTP GET: HA config': [haConfig({ version: '2026.10.4' })],
} });

test('an approved HACS row: installed without a backup, the "installing" message says a restart may be asked', async () => {
  const r = await flow({ rows: [hacsRow()], ent: hacsEntity() });
  assert.equal(r.failed, null);
  assert.deepEqual(r.calls.slice(2).map(c => c.replace(/ \{.*$/, '')), ['mark installing', 'install', 'install result verifying', 'send result']);
  assert.match(r.calls.find(c => c.startsWith('install ')), /"entity_id":"update\.sonoff_lan_update","backup":false/);
  assert.match(r.output('Code: build message')[0].text, /An integration starts only after Home Assistant restarts/);
});

test('a HACS integration downloaded: awaiting_reboot, and the message with the Restart HA button', async () => {
  const r = await flow(hacsVerify(hacsInfo()));
  assert.equal(r.failed, null);
  assert.ok(r.calls.includes('verify result awaiting_reboot'));
  assert.ok(r.calls.includes('send reboot'));
  assert.equal(r.output('Code: build message')[0].rebootLabel, '🔄 Restart HA');
  assert.ok(!r.ran('Telegram: send done'));
});

test('a HACS card downloaded: done at once, the "installed" message with the Problem button', async () => {
  const r = await flow(hacsVerify(hacsInfo({ category: 'plugin' })));
  assert.equal(r.failed, null);
  assert.ok(r.calls.includes('verify result done'));
  assert.ok(r.calls.includes('send done'));
  assert.ok(!r.calls.includes('send reboot'));
});

test('an action no rule knows ends at Fail: unknown action', async () => {
  const r = await runFlow({ workflow: WF, start: 'Switch: route action', input: [{ _action: 'reinstall' }], now: NOW });
  assert.match(r.failed, /^Fail: unknown action: Code: plan run produced an unknown _action\./);
});
