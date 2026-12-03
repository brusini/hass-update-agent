'use strict';
// HTTP POST: HA classify entities asks HA which entities belong to the Supervisor and to HACS, and which add-on slug is
// behind each Supervisor update entity. The template is rendered here with Jinja2 and stand-ins for the functions of
// HA (tests/contracts/ha-jinja.js), and its answer must be the one every test of Code: build rows starts from: the
// classify() fixture.
const test = require('node:test');
const assert = require('node:assert/strict');
const { render, skip } = require('../contracts/ha-jinja');
const { WF, CORE, OS, SUPERVISOR, classify } = require('./fixtures');

const body = JSON.parse(WF.nodes.find(n => n.name === 'HTTP POST: HA classify entities').parameters.jsonBody);
const hassio = (slug) => ({ identifiers: [['hassio', slug]] });

// The HA behind the classify() fixture, with what the template must leave out: a sensor of an add-on device, an
// identifier of another integration, and a Supervisor entity without a device.
const HA = {
  integrations: {
    hassio: [CORE, OS, SUPERVISOR, 'update.n8n_update', 'update.glances_update', 'update.hdd_tools_update',
      'sensor.n8n_cpu_percent'],
    hacs: ['update.sonoff_lan_update'],
  },
  devices: {
    [CORE]: { identifiers: [['mqtt', 'not-a-slug'], ['hassio', 'core']] },
    [OS]: hassio('OS'),
    [SUPERVISOR]: hassio('supervisor'),
    'update.n8n_update': hassio('6560bdea_hass-n8n'),
    'update.glances_update': hassio('a0d7b954_glances'),
    'update.hdd_tools_update': hassio('7ad98f9c_hddtools'),
    'sensor.n8n_cpu_percent': hassio('6560bdea_hass-n8n'),
    'update.sonoff_lan_update': { identifiers: [['hacs', '123']] },
  },
};

test('the template asks for the entities of both integrations and the slug of every Supervisor update entity', { skip }, () => {
  const out = render({ ...HA, steps: [['classify', body.template]] }).classify;
  assert.deepEqual(JSON.parse(out), JSON.parse(classify().data));
});

test('an update entity without a device has no slug, and nothing breaks', { skip }, () => {
  const devices = { ...HA.devices };
  delete devices['update.glances_update'];
  const out = JSON.parse(render({ ...HA, devices, steps: [['classify', body.template]] }).classify);
  assert.ok(!out.slugs.some(([e]) => e === 'update.glances_update'));
  assert.equal(out.slugs.length, 5);
});

// Home Assistant 2026.11 replaced HACS with its built-in Marketplace: the update entities of the repositories moved to
// the integration marketplace with their entity ids. Both belong to the class hacs, so an HA before and after 2026.11
// gives the same rows.
test('the update entities of the Marketplace join those of HACS', { skip }, () => {
  const integrations = { ...HA.integrations, hacs: [], marketplace: ['update.sonoff_lan_update', 'update.alarmo_update'] };
  const out = JSON.parse(render({ ...HA, integrations, steps: [['classify', body.template]] }).classify);
  assert.deepEqual(out.hacs, ['update.sonoff_lan_update', 'update.alarmo_update']);
  const both = { ...HA.integrations, marketplace: ['update.alarmo_update'] };
  assert.deepEqual(JSON.parse(render({ ...HA, integrations: both, steps: [['classify', body.template]] }).classify).hacs,
    ['update.sonoff_lan_update', 'update.alarmo_update']);
});
