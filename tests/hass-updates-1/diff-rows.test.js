'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, NOW, current, tableRow } = require('./fixtures');

// Table: get all returns a single {} on an empty table.
const diff = (input, rows = []) => runCode({
  workflow: WF, node: 'Code: diff rows', input, refs: { 'Table: get all': rows.length ? rows : [{}] }, now: NOW,
}).then(r => r.items);
const actions = items => items.filter(i => i._action !== 'heartbeat');
const heartbeat = items => items[items.length - 1];
const hoursAgo = h => new Date(Date.parse(NOW) - h * 3600000).toISOString();

// Filler entities that are tracked but need no action: explicit "no update", no rows.
const quiet = n => Array.from({ length: n }, (_, i) => current({
  EntityId: `update.quiet_${i}`, _pending: false, _gone: true, _state: 'off',
}));

test('a new offered update is inserted as discovered with the table columns only', async () => {
  const out = await diff([current({ _autoUpdate: true })]);
  assert.deepEqual(actions(out), [{
    _action: 'insert',
    EntityId: 'update.glances_update',
    FriendlyName: 'Glances Update',
    UpdateClass: 'addon',
    Slug: 'a0d7b954_glances',
    InstalledVersion: '0.22.0',
    TargetVersion: '0.23.0',
    SemverDelta: 'minor',
    SupportsBackup: true,
    ReleaseUrl: '',
    Status: 'discovered',
    FirstSeen: NOW,
    AgingFrom: NOW,
    AutoUpdate: true,
  }]);
});

test('aging: a hotfix in the same release line continues the window of the oldest row', async () => {
  const rows = [
    tableRow({ id: 1, TargetVersion: '0.22.1', Status: 'superseded', FirstSeen: '2026-09-24T19:00:00.000Z',
      AgingFrom: '2026-09-01T13:05:23.606Z' }),
    tableRow({ id: 2, TargetVersion: '0.22.2', Status: 'superseded', FirstSeen: '2026-09-10T06:00:00.000Z',
      AgingFrom: null }),
  ];
  const [ins] = actions(await diff([current({ TargetVersion: '0.22.3' })], rows));
  assert.equal(ins._action, 'insert');
  assert.equal(ins.AgingFrom, '2026-09-01T13:05:23.606Z');
  assert.equal(ins.FirstSeen, NOW);
});

test('aging: a new release line starts a new window', async () => {
  const rows = [tableRow({ TargetVersion: '0.22.2', Status: 'superseded', FirstSeen: '2026-09-14T06:00:03.262Z' })];
  const [ins] = actions(await diff([current({ TargetVersion: '0.23.0' })], rows));
  assert.equal(ins.AgingFrom, NOW);
});

test('aging: for os the line is the major version (18.2 → 18.3 is a bugfix)', async () => {
  const os = { EntityId: 'update.home_assistant_operating_system_update', UpdateClass: 'os' };
  const rows = [tableRow({ ...os, TargetVersion: '18.2', Status: 'done', FirstSeen: '2026-09-05T06:00:00.000Z',
    AgingFrom: null })];
  const [ins] = actions(await diff([current({ ...os, InstalledVersion: '18.2', TargetVersion: '18.3' })], rows));
  assert.equal(ins.AgingFrom, '2026-09-05T06:00:00.000Z');
  // The same versions on an add-on are two lines.
  const [addon] = actions(await diff([current({ TargetVersion: '18.3' })], [tableRow({ TargetVersion: '18.2',
    Status: 'done', FirstSeen: '2026-09-05T06:00:00.000Z', AgingFrom: null })]));
  assert.equal(addon.AgingFrom, NOW);
});

test('a new target version supersedes the open row of the old one', async () => {
  const rows = [tableRow({ id: 2946, TargetVersion: '0.22.2', Status: 'waiting' })];
  const out = actions(await diff([current()], rows));
  assert.deepEqual(out.map(a => a._action), ['supersede', 'insert']);
  assert.deepEqual(out[0], { _action: 'supersede', _rowId: 2946, _expectedStatus: 'waiting',
    EntityId: 'update.glances_update', FriendlyName: 'Glances Update', TargetVersion: '0.22.2' });
});

test('explicit off resolves every open row of the entity, approved included', async () => {
  const rows = [
    tableRow({ id: 1, Status: 'approved' }),
    tableRow({ id: 2, TargetVersion: '0.22.2', Status: 'waiting' }),
    tableRow({ id: 3, TargetVersion: '0.22.0', Status: 'done' }),
  ];
  const gone = current({ InstalledVersion: '0.23.0', _pending: false, _gone: true, _state: 'off' });
  const out = actions(await diff([gone], rows));
  assert.deepEqual(out, [
    { _action: 'resolve', _rowId: 1, _expectedStatus: 'approved', _resolvedStatus: 'resolved_externally',
      EntityId: 'update.glances_update',
      FriendlyName: 'Glances Update', TargetVersion: '0.23.0' },
    { _action: 'resolve', _rowId: 2, _expectedStatus: 'waiting', _resolvedStatus: 'resolved_externally',
      EntityId: 'update.glances_update',
      FriendlyName: 'Glances Update', TargetVersion: '0.22.2' },
  ]);
});

test('off without open rows changes nothing', async () => {
  const out = await diff([current({ _pending: false, _gone: true, _state: 'off' })],
    [tableRow({ Status: 'done' })]);
  assert.deepEqual(actions(out), []);
  assert.equal(heartbeat(out).attributes.unchanged, 1);
});

test('unavailable / unknown is not "gone": nothing is closed, the entity is reported as unstable', async () => {
  const out = await diff([current({ _pending: false, _gone: false, _state: 'unavailable' })],
    [tableRow({ Status: 'waiting' })]);
  assert.deepEqual(actions(out), []);
  const hb = heartbeat(out).attributes;
  assert.equal(hb.unstable, 1);
  assert.deepEqual(hb.unstable_entities, ['update.glances_update=unavailable']);
});

test('the unstable list is capped at 10, the count is not', async () => {
  const input = Array.from({ length: 12 }, (_, i) => current({ EntityId: `update.u${i}`, _pending: false,
    _gone: false, _state: 'unknown' }));
  const hb = heartbeat(await diff(input)).attributes;
  assert.equal(hb.unstable, 12);
  assert.equal(hb.unstable_entities.length, 10);
});

test('a running installation freezes the entity: no supersede, no insert', async () => {
  const busy = await diff([current({ TargetVersion: '0.23.1' })], [tableRow({ Status: 'installing' })]);
  assert.deepEqual(actions(busy), []);
  const inProgress = await diff([current({ TargetVersion: '0.23.1', _inProgress: true })],
    [tableRow({ Status: 'waiting' })]);
  assert.deepEqual(actions(inProgress), []);
});

test('a live or declined pair is not offered again', async () => {
  for (const Status of ['discovered', 'waiting', 'awaiting_approval', 'approved', 'skipped']) {
    const out = await diff([current()], [tableRow({ Status })]);
    assert.deepEqual(actions(out), [], Status);
  }
});

test('a closed pair may come back (rollback) and is counted as reopened', async () => {
  for (const Status of ['done', 'failed', 'resolved_externally', 'superseded', 'gone']) {
    const out = await diff([current()], [tableRow({ Status })]);
    assert.deepEqual(actions(out).map(a => a._action), ['insert'], Status);
    assert.equal(heartbeat(out).attributes.reopened, 1, Status);
  }
});

test('rows of entities that left HA are closed as gone, guarded per class', async () => {
  const rows = [
    tableRow({ id: 10, EntityId: 'update.removed_addon', FriendlyName: 'Removed', Status: 'waiting' }),
    tableRow({ id: 11, EntityId: 'update.some_hacs', UpdateClass: 'hacs', Status: 'discovered' }),
  ];
  const out = await diff(quiet(10), rows);
  assert.deepEqual(actions(out), [{ _action: 'orphan', _rowId: 10, _expectedStatus: 'waiting',
    EntityId: 'update.removed_addon', FriendlyName: 'Removed', TargetVersion: '0.23.0' }]);
  const hb = heartbeat(out).attributes;
  assert.equal(hb.orphan_check, true);
  assert.equal(hb.orphan_held, 1);   // no hacs entity in this run: the integration may have failed to load
});

test('the orphan check closes only the open rows of entities that left HA', async () => {
  const rows = [
    tableRow({ id: 10, Status: 'waiting' }),                                   // open, its entity is live
    tableRow({ id: 11, EntityId: 'update.removed_done', Status: 'done' }),     // left HA, already closed
    tableRow({ id: 12, EntityId: 'update.removed_open', Status: 'waiting' }),  // left HA, still open
  ];
  const out = await diff([current(), ...quiet(9)], rows);
  assert.deepEqual(actions(out).map(a => [a._action, a._rowId]), [['orphan', 12]]);
});

test('no orphan check on a short state list (fewer than 10 tracked)', async () => {
  const out = await diff(quiet(9), [tableRow({ EntityId: 'update.removed_addon', Status: 'waiting' })]);
  assert.deepEqual(actions(out), []);
  assert.equal(heartbeat(out).attributes.orphan_check, false);
});

test('duplicate HA entities collapse to one insert; row actions stay one per row', async () => {
  const rows = [
    tableRow({ id: 1, TargetVersion: '0.22.1', Status: 'waiting' }),
    tableRow({ id: 2, TargetVersion: '0.22.2', Status: 'discovered' }),
  ];
  const out = actions(await diff([current(), current()], rows));
  assert.deepEqual(out.map(a => [a._action, a._rowId ?? a.TargetVersion]),
    [['supersede', 1], ['supersede', 2], ['insert', '0.23.0']]);
});

test('installing / verifying rows older than 6 hours are counted as stuck', async () => {
  const rows = [
    tableRow({ id: 1, EntityId: 'update.a', Status: 'installing', updatedAt: hoursAgo(7) }),
    tableRow({ id: 2, EntityId: 'update.b', Status: 'verifying', updatedAt: hoursAgo(1) }),
  ];
  assert.equal(heartbeat(await diff([], rows)).attributes.stuck_busy, 1);
});

// History §8 item 72: a new OS waits for the owner to reboot the host, for as long as he likes.
test('awaiting_reboot is left alone, however old, and is not counted as stuck', async () => {
  const rows = [tableRow({ id: 1, EntityId: 'update.home_assistant_operating_system_update', UpdateClass: 'os',
    InstalledVersion: '18.2', TargetVersion: '18.4', Status: 'awaiting_reboot', updatedAt: hoursAgo(50) })];
  assert.equal(heartbeat(await diff([], rows)).attributes.stuck_busy, 0);
});

test('empty table and no entities: only the heartbeat, always last', async () => {
  const out = await diff([]);
  assert.deepEqual(out, [{ _action: 'heartbeat', ts: NOW, attributes: {
    tracked: 0, rows_total: 0, inserted: 0, superseded: 0, resolved: 0, skipped_externally: 0, gone: 0, unchanged: 0,
    unstable: 0, unstable_entities: [], reopened: 0, stuck_busy: 0, orphan_check: false, orphan_held: 0,
  } }]);
});

test('Skip in the HA UI: the row of the skipped version becomes skipped_externally (item 21)', async () => {
  const skipped = current({ _pending: false, _gone: true, _state: 'off', _skipped: true });
  const rows = [
    tableRow({ id: 1, Status: 'waiting' }),
    tableRow({ id: 2, TargetVersion: '0.22.2', Status: 'discovered' }),
    tableRow({ id: 3, TargetVersion: '0.22.0', Status: 'done' }),
  ];
  const out = await diff([skipped], rows);
  assert.deepEqual(actions(out), [
    { _action: 'resolve', _rowId: 1, _expectedStatus: 'waiting', _resolvedStatus: 'skipped_externally',
      EntityId: 'update.glances_update', FriendlyName: 'Glances Update', TargetVersion: '0.23.0' },
    // overtaken by the skipped version
    { _action: 'supersede', _rowId: 2, _expectedStatus: 'discovered',
      EntityId: 'update.glances_update', FriendlyName: 'Glances Update', TargetVersion: '0.22.2' },
  ]);
  const hb = heartbeat(out).attributes;
  assert.equal(hb.skipped_externally, 1);
  assert.equal(hb.resolved, 0);
  assert.equal(hb.superseded, 1);
});

test('without a skip, off still resolves as resolved_externally', async () => {
  const out = await diff([current({ _pending: false, _gone: true, _state: 'off', _skipped: false })],
    [tableRow({ id: 1, Status: 'approved' })]);
  assert.equal(actions(out)[0]._resolvedStatus, 'resolved_externally');
  assert.equal(heartbeat(out).attributes.resolved, 1);
  assert.equal(heartbeat(out).attributes.skipped_externally, 0);
});

test('skipped_externally does not block the pair: undoing the skip brings the update back', async () => {
  const out = await diff([current()], [tableRow({ Status: 'skipped_externally' })]);
  assert.deepEqual(actions(out).map(a => a._action), ['insert']);
  assert.equal(heartbeat(out).attributes.reopened, 1);
});
