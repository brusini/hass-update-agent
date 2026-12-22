'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, NOW, daysAgo, row, coreRow, hacsRow } = require('./fixtures');

const gate = (rows) => runCode({ workflow: WF, node: 'Code: aging gate', input: rows, now: NOW });
const ids = (r) => r.items.map(i => i.id);

test('add-on older than 7 days passes with line age and version age attached', async () => {
  const r = await gate([row({ FirstSeen: daysAgo(8), AgingFrom: daysAgo(8) })]);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0]._ageDays, 8);
  assert.equal(r.items[0]._versionAgeDays, 8);
  assert.equal('_minAgeDays' in r.items[0], false, 'no field nobody reads (history §8 item 61)');
});

test('add-on seen 6 days ago is held back', async () => {
  const r = await gate([row({ FirstSeen: daysAgo(6), AgingFrom: daysAgo(6) })]);
  assert.equal(r.items.length, 0);
  assert.match(r.logs.join('\n'), /0 rows passed, 0 deferred to the next run; rejected — 0 by status, 0 snoozed, 1 line too young, 0 version too young, 0 on x\.y\.0/);
});

test('per-entity override beats the class threshold', async () => {
  const r = await gate([row({ id: 1, EntityId: 'update.zigbee2mqtt_update', FirstSeen: daysAgo(3), AgingFrom: null }),
    row({ id: 2, EntityId: 'update.zigbee2mqtt_update', FirstSeen: daysAgo(2), AgingFrom: null })]);
  assert.deepEqual(ids(r), [1]);
});

test('HACS needs 14 days', async () => {
  const r = await gate([hacsRow({ id: 1, FirstSeen: daysAgo(13), AgingFrom: null }), hacsRow({ id: 2, FirstSeen: daysAgo(14), AgingFrom: null })]);
  assert.deepEqual(ids(r), [2]);
});

test('core needs 7 days like the other classes (architecture §6)', async () => {
  const r = await gate([coreRow({ id: 1, FirstSeen: daysAgo(6), AgingFrom: null }), coreRow({ id: 2, FirstSeen: daysAgo(7), AgingFrom: null })]);
  assert.deepEqual(ids(r), [2]);
});

test('x.y.0 is never passed for core and os, the last numeric component decides', async () => {
  const r = await gate([
    coreRow({ id: 1, TargetVersion: '2026.10.0' }),
    coreRow({ id: 2, TargetVersion: '2026.10.1' }),
    row({ id: 3, UpdateClass: 'os', EntityId: 'update.home_assistant_operating_system_update', TargetVersion: '17.0' }),
    row({ id: 4, UpdateClass: 'os', EntityId: 'update.home_assistant_operating_system_update', TargetVersion: '16.1' }),
    row({ id: 5, TargetVersion: '1.0.0' }),
  ]);
  assert.deepEqual(ids(r), [2, 4, 5]);
});

test('waiting row is re-analysed 7 days after AnalyzedAt', async () => {
  const r = await gate([
    row({ id: 1, Status: 'waiting', AnalyzedAt: daysAgo(8) }),
    row({ id: 2, Status: 'waiting', AnalyzedAt: daysAgo(3) }),
  ]);
  assert.deepEqual(ids(r), [1]);
});

test('waiting row without AnalyzedAt never passes — known dead end (history §8 item 5)', async () => {
  const r = await gate([row({ Status: 'waiting', AnalyzedAt: null })]);
  assert.equal(r.items.length, 0);
});

test('snooze holds a row until SnoozeUntil', async () => {
  const r = await gate([
    row({ id: 1, SnoozeUntil: daysAgo(-1) }),
    row({ id: 2, SnoozeUntil: daysAgo(1) }),
  ]);
  assert.deepEqual(ids(r), [2]);
});

test('only discovered, waiting and awaiting_approval are eligible; status is case-insensitive', async () => {
  const statuses = ['approved', 'superseded', 'resolved_externally', 'gone',
    'skipped', 'installing', 'verifying', 'done', 'failed', 'analyzing'];
  const rows = statuses.map((s, i) => row({ id: i + 1, Status: s }));
  rows.push(row({ id: 99, Status: 'Discovered' }));
  const r = await gate(rows);
  assert.deepEqual(ids(r), [99]);
});

// ── calendar days in the time zone of n8n (history §8 item 57); NOW is 10:30 in Berlin ──

test('a verdict stamped half a minute after the gate time is re-analysed 7 days later, not 8', async () => {
  const at = new Date(Date.parse(NOW) - 7 * 86400000 + 30000).toISOString();
  const r = await gate([row({ id: 1, Status: 'waiting', AnalyzedAt: at }),
    row({ id: 2, Status: 'waiting', AnalyzedAt: daysAgo(6) })]);
  assert.deepEqual(ids(r), [1]);
});

test('a snooze pressed after the gate time comes back on its day, a snooze until tomorrow waits', async () => {
  const later = new Date(Date.parse(NOW) + 30 * 60000).toISOString();   // 7 days after a press 30 min after the gate
  const r = await gate([row({ id: 1, SnoozeUntil: later }), row({ id: 2, SnoozeUntil: daysAgo(-1) })]);
  assert.deepEqual(ids(r), [1]);
});

test('the day of a stamp is its date in the time zone of n8n, not in UTC', async () => {
  // 22:30 UTC on 09.09 is 00:30 on 10.09 in Berlin: 6 days before NOW there, 7 in UTC
  const at = '2026-09-09T22:30:00.000Z';
  const berlin = await gate([row({ Status: 'waiting', AnalyzedAt: at })]);
  const utc = await runCode({ workflow: WF, node: 'Code: aging gate', input: [row({ Status: 'waiting', AnalyzedAt: at })], now: NOW, timezone: 'UTC' });
  assert.equal(berlin.items.length, 0);
  assert.equal(utc.items.length, 1);
});

test('the ages handed on are whole calendar days', async () => {
  const r = await gate([row({ FirstSeen: '2026-09-08T21:59:00.000Z', AgingFrom: '2026-09-01T05:00:00.000Z' })]);
  assert.equal(r.items[0]._versionAgeDays, 8);   // 23:59 on 08.09 in Berlin
  assert.equal(r.items[0]._ageDays, 15);
});

// ── an install verdict nobody pressed is analysed again after 14 days (history §8 item 60) ──

test('awaiting_approval is analysed again 14 days after AnalyzedAt, not before', async () => {
  const r = await gate([
    row({ id: 1, Status: 'awaiting_approval', AnalyzedAt: daysAgo(14) }),
    row({ id: 2, Status: 'awaiting_approval', AnalyzedAt: daysAgo(13) }),
    row({ id: 3, Status: 'awaiting_approval', AnalyzedAt: null }),
    row({ id: 4, Status: 'awaiting_approval', AnalyzedAt: daysAgo(20), SnoozeUntil: daysAgo(-2) }),
  ]);
  assert.deepEqual(ids(r), [1]);
});

test('placeholder item of an empty table and a row without FirstSeen are skipped', async () => {
  const r = await gate([{}, row({ id: 1, FirstSeen: null })]);
  assert.equal(r.items.length, 0);
});

test('at most 5 rows per run, the oldest first; the rest are deferred', async () => {
  const rows = [10, 30, 8, 25, 12, 40, 9].map((d, i) => row({ id: i + 1, FirstSeen: daysAgo(d), AgingFrom: null }));
  const r = await gate(rows);
  assert.deepEqual(ids(r), [6, 2, 4, 5, 1]);
  assert.match(r.logs.join('\n'), /5 rows passed, 2 deferred to the next run/);
});

// ── two clocks: line age from AgingFrom, minimum version age from FirstSeen (architecture §6) ──

test('a hotfix inside an aged line passes on the line age', async () => {
  const r = await gate([row({ FirstSeen: daysAgo(3), AgingFrom: daysAgo(20) })]);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0]._ageDays, 20);
  assert.equal(r.items[0]._versionAgeDays, 3);
});

test('a version younger than 2 days is held back even in an aged line', async () => {
  const r = await gate([row({ id: 1, FirstSeen: daysAgo(1), AgingFrom: daysAgo(30) }), row({ id: 2, FirstSeen: daysAgo(2), AgingFrom: daysAgo(30) })]);
  assert.deepEqual(ids(r), [2]);
  assert.match(r.logs.join('\n'), /0 line too young, 1 version too young/);
});

test('rows inserted before 16.09 without AgingFrom count from FirstSeen', async () => {
  const r = await gate([row({ id: 1, FirstSeen: daysAgo(6), AgingFrom: null }), row({ id: 2, FirstSeen: daysAgo(8), AgingFrom: null })]);
  assert.deepEqual(ids(r), [2]);
});

test('an AgingFrom later than FirstSeen never shortens the age', async () => {
  const r = await gate([row({ FirstSeen: daysAgo(8), AgingFrom: daysAgo(1) })]);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0]._ageDays, 8);
});

test('the row cap takes the oldest lines first, not the oldest versions', async () => {
  const rows = [
    row({ id: 1, FirstSeen: daysAgo(20), AgingFrom: daysAgo(20) }),
    row({ id: 2, FirstSeen: daysAgo(3), AgingFrom: daysAgo(60) }),
    ...[10, 11, 12, 13].map((d, i) => row({ id: 10 + i, FirstSeen: daysAgo(d), AgingFrom: daysAgo(d) })),
  ];
  const r = await gate(rows);
  assert.deepEqual(ids(r), [2, 1, 13, 12, 11]);
});
