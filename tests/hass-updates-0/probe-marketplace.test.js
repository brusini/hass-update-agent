'use strict';
// Code: probe marketplace — whether the Marketplace (HACS until Home Assistant 2026.11) installs for HASS Updates 4,
// which calls as the user Supervisor: it asks to install the version an update entity has installed already, which the
// Marketplace refuses either for its warning or as installed, and installs nothing (history §8 item 90).
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, NOW } = require('./fixtures');

const NODE = 'Code: probe marketplace';
const ENV = { SUPERVISOR_TOKEN: 'supervisor-token' };
// What HA answered on 03.12: the template as text, and the two refusals of update.install with their HTTP 500.
const PAIR = '["update.flex_slider_card_update","v3.1.0"]';
const INSTALLED = { message: 'Version v3.1.0 of marsoupilami25/flex-slider-card is already installed' };
const WARNING = { message: 'Open the Marketplace and read the warning first, installing and updating work once it is accepted' };

async function probe(answer) {
  const calls = [];
  const out = await runCode({ workflow: WF, node: NODE, env: ENV, now: NOW, input: [{}],
    http: async (o) => { calls.push(o); return answer(o); } });
  return { out: out.items[0], calls };
}
const ha = (install, pair = PAIR) => async (o) => (o.url.endsWith('/template')
  ? { statusCode: 200, body: pair } : { statusCode: 500, body: install });

test('accepted: the installed version is refused as installed, through the Supervisor proxy', async () => {
  const { out, calls } = await probe(ha(INSTALLED));
  assert.deepEqual(out, { result: 'ok', data: { entity: 'update.flex_slider_card_update', version: 'v3.1.0', status: 500,
    accepted: true, message: INSTALLED.message } });
  assert.deepEqual(calls.map(c => `${c.method} ${c.url}`),
    ['POST http://supervisor/core/api/template', 'POST http://supervisor/core/api/services/update/install']);
  for (const c of calls) {
    assert.deepEqual(c.headers, { Authorization: 'Bearer supervisor-token' });
    assert.equal(c.json, true);
    assert.equal(c.timeout, 15000);
    // the refusal is the answer: a status error must not throw it away
    assert.equal(c.ignoreHttpStatusErrors, true);
    assert.equal(c.returnFullResponse, true);
  }
  // the version that is installed already, so nothing can be installed
  assert.deepEqual(calls[1].body, { entity_id: 'update.flex_slider_card_update', version: 'v3.1.0' });
  assert.match(calls[0].body.template, /integration_entities\('marketplace'\)/);
  assert.match(calls[0].body.template, /state_attr\(e, 'installed_version'\)/);
});

test('refused: the warning is not accepted for the user Supervisor', async () => {
  const { out } = await probe(ha(WARNING));
  assert.equal(out.data.accepted, false);
  assert.equal(out.data.message, WARNING.message);
});

test('the template parsed already, an odd answer, no entity of the Marketplace, a failed call', async () => {
  const parsed = await probe(async (o) => (o.url.endsWith('/template')
    ? { statusCode: 200, body: ['update.alarmo_update', 'v1.10.19'] } : { statusCode: 500, body: INSTALLED }));
  assert.equal(parsed.out.data.entity, 'update.alarmo_update');
  const odd = await probe(ha({ message: 'Version x is not valid' }));
  assert.equal(odd.out.data.accepted, null);
  const none = await probe(ha(INSTALLED, '[]'));
  assert.deepEqual(none.out, { result: 'ok', data: { entity: null, accepted: null } });
  assert.equal(none.calls.length, 1);
  const refused = await probe(async () => ({ statusCode: 401, body: '401: Unauthorized' }));
  assert.deepEqual(refused.out, { error: { message: 'template API answered 401' } });
  const down = await probe(async () => { throw new Error('connect ECONNREFUSED 172.30.32.2:80'); });
  assert.deepEqual(down.out, { error: { message: 'connect ECONNREFUSED 172.30.32.2:80' } });
});

test('the node runs once, between the package template and the core log, and passes its errors on', () => {
  const n = WF.nodes.find(x => x.name === NODE);
  assert.equal(n.parameters.mode, undefined);
  assert.equal(n.onError, 'continueRegularOutput');
  assert.deepEqual(WF.connections['HTTP POST: HA setup template'].main[0].map(t => t.node), [NODE]);
  assert.deepEqual(WF.connections[NODE].main[0].map(t => t.node), ['HTTP GET: HA core log']);
});
