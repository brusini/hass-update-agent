'use strict';
// HASS Updates 1 · Poll HA from the schedule to the end: every action of Code: diff rows reaches its own table node,
// the heartbeat goes to HA, and an action no rule knows fails the run (tests/n8n-flow.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { runFlow } = require('../n8n-flow');
const { WF, NOW, classify, state, addonIcon, tableRow } = require('./fixtures');

// Ten add-ons HA reports with nothing to install, so the orphan check runs (it needs ten tracked entities).
const QUIET = Array.from({ length: 10 }, (_, i) => `update.quiet_${i}`);

function flow(rows) {
  const got = {};
  const echo = (name) => (items) => { got[name] = items; return items.map((x, i) => ({ id: 9000 + i, ...x })); };
  const pins = {
    'Trigger: daily poll': [{}],
    'HTTP POST: HA classify entities': [classify({ hassio: ['update.glances_update', 'update.hdd_tools_update', ...QUIET],
      hacs: [], slugs: [['update.glances_update', 'a0d7b954_glances'], ['update.hdd_tools_update', '7ad98f9c_hddtools']] })],
    'Table: get all': rows,
    // Every row of the table is an item here; HA is asked once all the same.
    'HTTP GET: HA states': (items) => { got.statesAsked = items.length; return [
      state('update.glances_update', { entity_picture: addonIcon('a0d7b954_glances'), installed_version: '0.22.0', latest_version: '0.23.0' }),
      state('update.hdd_tools_update', { installed_version: '2.1.0', latest_version: '2.1.0' }, 'off'),
      ...QUIET.map(e => state(e, { installed_version: '1.0.0', latest_version: '1.0.0' }, 'off')),
    ]; },
    'Table: insert new': echo('insert'),
    'Table: mark superseded': echo('supersede'),
    'Table: mark resolved': echo('resolve'),
    'Table: mark gone': echo('gone'),
    // What HA receives: the body each POST would send for its item.
    'HTTP POST: HA poller timestamp': (items, run) => {
      got.timestamp = items.map(i => JSON.parse(run.param('HTTP POST: HA poller timestamp', 'jsonBody', i)));
      return [{ state: 'stamped' }];
    },
    'HTTP POST: HA poller heartbeat': (items, run) => {
      got.heartbeat = items.map(i => JSON.parse(run.param('HTTP POST: HA poller heartbeat', 'jsonBody', i)));
      return [{ state: 'ok' }];
    },
  };
  return runFlow({ workflow: WF, start: 'Trigger: daily poll', pins, now: NOW }).then(r => ({ ...r, got }));
}

test('every action reaches its table node, the heartbeat goes to HA, nothing fails', async () => {
  const r = await flow([
    tableRow({ id: 1, EntityId: 'update.glances_update', TargetVersion: '0.22.5', Status: 'waiting' }),   // overtaken
    tableRow({ id: 2, EntityId: 'update.hdd_tools_update', UpdateClass: 'addon', TargetVersion: '2.1.0', Status: 'awaiting_approval' }),   // installed by hand
    tableRow({ id: 3, EntityId: 'update.removed_addon', UpdateClass: 'addon', Status: 'waiting' }),   // left HA
  ]);
  assert.equal(r.failed, null);
  assert.deepEqual(r.got.insert.map(x => [x.EntityId, x.TargetVersion]), [['update.glances_update', '0.23.0']]);
  assert.deepEqual(r.got.supersede.map(x => x._rowId), [1]);
  assert.deepEqual(r.got.resolve.map(x => x._rowId), [2]);
  assert.deepEqual(r.got.gone.map(x => x._rowId), [3]);
  assert.equal(r.got.statesAsked, 1);
  assert.equal(r.got.timestamp.length, 1);
  assert.ok(r.ran('HTTP POST: HA poller heartbeat'));
  for (const s of ['Skip: row inserted', 'Skip: row superseded', 'Skip: row resolved', 'Skip: row gone', 'Skip: heartbeat sent']) {
    assert.ok(r.ran(s), s);
  }
});

// The package watches the helper and reads the sensor (ha/packages/hass_update_agent.yaml): the stamp says when the
// poller last ran, the sensor what it found.
test('HA gets the time of the poll in its helper, and the counts of this run in the poller sensor', async () => {
  const r = await flow([tableRow({ id: 3, EntityId: 'update.removed_addon', UpdateClass: 'addon', Status: 'waiting' })]);
  const [stamp] = r.got.timestamp;
  assert.equal(stamp.entity_id, 'input_datetime.hass_updates_last_poll');
  assert.ok(Number.isInteger(stamp.timestamp) && Math.abs(stamp.timestamp - Date.now() / 1000) < 60, String(stamp.timestamp));
  const [beat] = r.got.heartbeat;
  const last = r.output('Code: diff rows').at(-1);
  assert.equal(beat.state, last.ts);
  assert.equal(beat.state, NOW);
  assert.equal(beat.attributes.device_class, 'timestamp');
  assert.equal(beat.attributes.friendly_name, 'HASS updates poller');
  assert.deepEqual({ inserted: beat.attributes.inserted, gone: beat.attributes.gone, tracked: beat.attributes.tracked },
    { inserted: 1, gone: 1, tracked: 12 });
});

test('an empty table: the rows of HA are inserted, only the heartbeat besides', async () => {
  const r = await flow([]);
  assert.deepEqual(r.got.insert.map(x => x.EntityId), ['update.glances_update']);
  assert.equal(r.got.supersede, undefined);
  assert.equal(r.got.resolve, undefined);
  assert.equal(r.got.gone, undefined);
  assert.ok(r.ran('Skip: heartbeat sent'));
});

test('an action no rule knows ends at Fail: unknown action', async () => {
  const r = await runFlow({ workflow: WF, start: 'Switch: route action', input: [{ _action: 'reopen' }], now: NOW });
  assert.match(r.failed, /^Fail: unknown action/);
  assert.ok(!r.ran('Table: insert new'));
});
