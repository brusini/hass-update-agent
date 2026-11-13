'use strict';
// Code: read hacs info — for a HACS row, the category of the repository, when Home Assistant started and the config
// entries that failed to set up, through the Supervisor proxy (history §8 item 74). Other rows make no call.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, row, hacsRow } = require('./fixtures');

const NODE = 'Code: read hacs info';
const ENV = { SUPERVISOR_TOKEN: 'supervisor-token' };
// What HA answers: the rendered template as text (probe run 10772), and the config entries as the frontend gets them
// (probe run 10773; a few of its 42 entries, fields cut).
const TEMPLATE = '{"category": "integration", "started_at": "2026-11-09T15:09:13.680227+00:00"}';
const ENTRIES = [
  { entry_id: 'a1', domain: 'sonoff', title: 'Sonoff', state: 'loaded', disabled_by: null },
  { entry_id: 'a2', domain: 'zha', title: 'SONOFF Zigbee 3.0 USB Dongle Plus V2', state: 'not_loaded', disabled_by: null },
  { entry_id: 'a3', domain: 'radio_browser', title: 'Radio Browser', state: 'not_loaded', disabled_by: 'user' },
  { entry_id: 'a4', domain: 'met', title: 'Home', state: 'setup_retry', disabled_by: null },
  { entry_id: 'a5', domain: 'alarmo', title: 'Alarmo', state: 'setup_error', disabled_by: null },
  { entry_id: 'a6', domain: 'sql', title: 'Select SQL Query', state: 'setup_error', disabled_by: 'user' },
];

async function read(r, answer) {
  const calls = [];
  const out = await runCode({ workflow: WF, node: NODE, env: ENV, input: [{ entity_id: r.EntityId }],
    refs: { 'Code: plan run': [r] }, http: async (o) => { calls.push(o); return answer(o); } });
  return { out: out.items[0], calls };
}
const ha = async (o) => (o.url.endsWith('/template') ? TEMPLATE : ENTRIES);

test('a HACS row: the category, the start of HA and the failed entries that are not disabled, sorted', async () => {
  const { out, calls } = await read(hacsRow(), ha);
  assert.deepEqual(out, { result: 'ok', data: { category: 'integration', started_at: '2026-11-09T15:09:13.680227+00:00',
    entries: 6, failed_entries: ['alarmo (setup_error)', 'met (setup_retry)'] } });
  assert.deepEqual(calls.map(c => `${c.method} ${c.url}`),
    ['POST http://supervisor/core/api/template', 'GET http://supervisor/core/api/config/config_entries/entry']);
  for (const c of calls) {
    assert.deepEqual(c.headers, { Authorization: 'Bearer supervisor-token' });
    assert.equal(c.json, true);
    assert.equal(c.timeout, 15000);
  }
  // The device model of the entity is the category; the oldest last_changed of all states is the start of HA.
  assert.equal(calls[0].body.template, "{% set d = device_id('update.sonoff_lan_update') %}"
    + "{{ {'category': device_attr(d, 'model') if d else none,"
    + " 'started_at': (states | map(attribute='last_changed') | min).isoformat()} | tojson }}");
});

test('the answer of the template parsed already, HACS itself without a category, no device at all', async () => {
  const parsed = await read(hacsRow(), async (o) => (o.url.endsWith('/template')
    ? { category: '', started_at: '2026-11-09T15:09:13+00:00' } : []));
  assert.deepEqual(parsed.out.data, { category: '', started_at: '2026-11-09T15:09:13+00:00', entries: 0, failed_entries: [] });
  const none = await read(hacsRow(), async (o) => (o.url.endsWith('/template') ? '{"category": null, "started_at": null}' : ENTRIES));
  assert.equal(none.out.data.category, null);
  assert.equal(none.out.data.started_at, null);
});

test('config entries that are not a list: no count, no failed list', async () => {
  const { out } = await read(hacsRow(), async (o) => (o.url.endsWith('/template') ? TEMPLATE : { message: 'Unauthorized' }));
  assert.deepEqual(out.data, { category: 'integration', started_at: '2026-11-09T15:09:13.680227+00:00', entries: null,
    failed_entries: null });
});

test('another class, or an entity id that is not a plain update entity, makes no call; a failed call becomes { error }', async () => {
  const other = await read(row(), ha);
  assert.deepEqual(other.calls, []);
  assert.deepEqual(other.out, { error: { message: 'Not a HACS row.' } });
  const odd = await read(hacsRow({ EntityId: "update.x') }}{{ states" }), ha);
  assert.deepEqual(odd.calls, []);
  assert.match(odd.out.error.message, /^Not an update entity: /);
  const failed = await read(hacsRow(), async () => { throw new Error('connect ECONNREFUSED 172.30.32.2:80'); });
  assert.deepEqual(failed.out, { error: { message: 'connect ECONNREFUSED 172.30.32.2:80' } });
});

test('the node runs per busy row, between the OS read and the HA config, and passes its errors on', () => {
  const n = WF.nodes.find(x => x.name === NODE);
  assert.equal(n.parameters.mode, 'runOnceForEachItem');
  assert.equal(n.onError, 'continueRegularOutput');
  assert.deepEqual(WF.connections['Code: read os info'].main[0].map(t => t.node), [NODE]);
  assert.deepEqual(WF.connections[NODE].main[0].map(t => t.node), ['HTTP GET: HA config']);
});
