'use strict';
// Code: read addon info (HASS Updates 2 and 4) asks the Supervisor for /addons/<slug>/info and passes on only the
// fields the workflow reads: the answer also holds the add-on options (passwords, tokens), and an HTTP Request node
// would keep them in the execution (CLAUDE.md "Supervisor /addons/<slug>/info returns the add-on's options").
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadWorkflow, runCode } = require('../n8n-code-harness');

const NODE = 'Code: read addon info';
const WF2 = loadWorkflow('hass-updates-2.json');
const WF4 = loadWorkflow('hass-updates-4.json');
const ENV = { SUPERVISOR_TOKEN: 'supervisor-token' };
const URL_OF_ADDON = 'https://github.com/home-assistant/addons/tree/master/mosquitto';
const ANSWER = {
  result: 'ok',
  data: {
    name: 'Mosquitto broker', slug: 'core_mosquitto', url: URL_OF_ADDON, changelog: true, state: 'started',
    stage: 'stable', detached: false, auto_update: false, version: '6.5.1', version_latest: '6.5.2',
    options: { logins: [{ username: 'mqtt', password: 'secret-password' }] },
  },
};

// One row through the node: HASS Updates 2 reads the slug from its input row, HASS Updates 4 from Code: plan run.
async function read(wf, slug, answer) {
  const calls = [];
  const row = { id: 1, Slug: slug, EntityId: 'update.mosquitto_broker_update' };
  const r = await runCode({
    workflow: wf, node: NODE, env: ENV,
    input: [wf === WF2 ? row : { entity_id: row.EntityId }],
    refs: wf === WF4 ? { 'Code: plan run': [row] } : {},
    http: async (options) => { calls.push(options); return answer(options); },
  });
  return { out: r.items[0], calls };
}

for (const [label, wf] of [['HASS Updates 2', WF2], ['HASS Updates 4', WF4]]) {
  test(`${label}: only the fields the workflow reads pass on, never the options`, async () => {
    const { out, calls } = await read(wf, 'core_mosquitto', async () => ANSWER);
    assert.deepEqual(out, { result: 'ok', data: { url: URL_OF_ADDON, changelog: true, state: 'started',
      stage: 'stable', detached: false, auto_update: false, version_latest: '6.5.2' } });
    assert.equal(JSON.stringify(out).includes('secret-password'), false);
    assert.deepEqual(calls, [{ method: 'GET', url: 'http://supervisor/addons/core_mosquitto/info',
      headers: { Authorization: 'Bearer supervisor-token' }, json: true, timeout: 30000 }]);
  });

  test(`${label}: a failed call and a row without an add-on become { error }`, async () => {
    const failed = await read(wf, 'core_mosquitto', async () => { throw new Error('Request failed with status code 403'); });
    assert.deepEqual(failed.out, { error: { message: 'Request failed with status code 403' } });
    const none = await read(wf, '', async () => ANSWER);
    assert.deepEqual(none.calls, []);
    assert.deepEqual(none.out, { error: { message: 'No add-on slug: not an add-on row.' } });
  });
}

test('both workflows run the same code apart from the header and where the slug comes from', () => {
  const lines = (wf) => wf.nodes.find(n => n.name === NODE).parameters.jsCode.split('\n')
    .filter(l => !/^\/\/ ── WF\d · /.test(l) && !/^const slug = /.test(l));
  assert.deepEqual(lines(WF2), lines(WF4));
  for (const wf of [WF2, WF4]) {
    const n = wf.nodes.find(x => x.name === NODE);
    assert.equal(n.parameters.mode, 'runOnceForEachItem', wf.name);
    assert.equal(n.onError, 'continueRegularOutput', wf.name);
  }
});

test('the readers use only the fields the node passes on', () => {
  const code = (wf, name) => wf.nodes.find(n => n.name === name).parameters.jsCode;
  const FIELDS = JSON.parse(/const FIELDS = (\[[^\]]*\])/.exec(code(WF2, NODE))[1].replace(/'/g, '"'));
  const used = (text, re) => [...new Set([...text.matchAll(re)].map(m => m[1]))];
  const resolve = used(code(WF2, 'Code: resolve repo'), /\binfo\.(\w+)/g);
  const verify = used(code(WF4, 'Code: check verify'), /\binfo\.data\.(\w+)/g);
  assert.deepEqual(resolve.filter(f => !FIELDS.includes(f)), []);
  assert.deepEqual(verify.filter(f => !FIELDS.includes(f)), []);
  assert.ok(resolve.length >= 5 && verify.includes('state'), `${resolve} / ${verify}`);
});
