'use strict';
// Fixtures for HASS Updates 1 · Poll HA. Entities follow /api/states of the live HA (September 2026); the add-on
// entity_picture is /api/hassio/addons/<slug>/icon, present only when the add-on has an icon.

const { loadWorkflow } = require('../n8n-code-harness');

const WF = loadWorkflow('hass-updates-1.json');
const NOW = '2026-09-26T19:00:00.000Z';

const CORE = 'update.home_assistant_core_update';
const OS = 'update.home_assistant_operating_system_update';
const SUPERVISOR = 'update.home_assistant_supervisor_update';

// Answer of HTTP POST: HA classify entities (responseFormat text → { data: '<json>' }).
function classify({
  hassio = [CORE, OS, SUPERVISOR, 'update.n8n_update', 'update.glances_update', 'update.hdd_tools_update',
    'sensor.n8n_cpu_percent'],
  hacs = ['update.sonoff_lan_update'],
  slugs = [
    [CORE, 'core'], [OS, 'OS'], [SUPERVISOR, 'supervisor'],
    ['update.n8n_update', '6560bdea_hass-n8n'],
    ['update.glances_update', 'a0d7b954_glances'],
    ['update.hdd_tools_update', '7ad98f9c_hddtools'],
  ],
} = {}) {
  const body = { hassio, hacs };
  if (slugs !== null) body.slugs = slugs;   // null: the old template without slugs
  return { data: JSON.stringify(body) };
}

function state(entityId, attributes = {}, st = 'on') {
  return {
    entity_id: entityId,
    state: st,
    attributes: {
      friendly_name: entityId,
      installed_version: '1.0.0',
      latest_version: '1.0.1',
      supported_features: 29,
      ...attributes,
    },
  };
}

const addonIcon = slug => `/api/hassio/addons/${slug}/icon`;

function states() {
  return [
    state('update.n8n_update', { entity_picture: addonIcon('6560bdea_hass-n8n'), installed_version: '4.4.26',
      latest_version: '4.4.27', auto_update: true }),
    state('update.glances_update', { entity_picture: addonIcon('a0d7b954_glances'), installed_version: '0.22.0',
      latest_version: '0.23.0' }),
    // No icon → no entity_picture (history §8 item 22).
    state('update.hdd_tools_update', { installed_version: '2.0.0', latest_version: '2.1.0' }),
    state(CORE, { entity_picture: 'https://brands.home-assistant.io/homeassistant/icon.png',
      installed_version: '2026.6.3', latest_version: '2026.9.2' }),
    state('update.sonoff_lan_update', { entity_picture: 'https://brands.home-assistant.io/_/sonoff/icon.png',
      installed_version: 'v3.12.2', latest_version: 'v3.13.1', supported_features: 23,
      release_url: 'https://github.com/AlexxIT/SonoffLAN/releases/v3.13.1' }),
    state('update.hallway_sensor_firmware', { installed_version: '1.2', latest_version: '1.3' }),
    state('sensor.n8n_cpu_percent', {}, '3'),
  ];
}

// An item of Code: build rows (input of Code: diff rows): Glances 0.22.0 → 0.23.0, offered by HA.
function current(over = {}) {
  return {
    EntityId: 'update.glances_update',
    FriendlyName: 'Glances Update',
    UpdateClass: 'addon',
    Slug: 'a0d7b954_glances',
    InstalledVersion: '0.22.0',
    TargetVersion: '0.23.0',
    SemverDelta: 'minor',
    SupportsBackup: true,
    ReleaseUrl: '',
    _pending: true,
    _gone: false,
    _state: 'on',
    _inProgress: false,
    _autoUpdate: false,
    ...over,
  };
}

// A HassUpdates row (output of Table: get all), after row 2958.
function tableRow(over = {}) {
  return {
    id: 2958,
    EntityId: 'update.glances_update',
    FriendlyName: 'Glances Update',
    UpdateClass: 'addon',
    TargetVersion: '0.23.0',
    Status: 'discovered',
    FirstSeen: '2026-09-19T19:00:03.253Z',
    AgingFrom: '2026-09-19T19:00:03.253Z',
    createdAt: '2026-09-19T19:00:03.552Z',
    updatedAt: '2026-09-19T19:00:03.552Z',
    ...over,
  };
}

module.exports = { WF, NOW, CORE, OS, SUPERVISOR, classify, state, states, addonIcon, current, tableRow };
