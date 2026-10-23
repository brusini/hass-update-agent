'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, NOW, CORE, classify, state, states, addonIcon } = require('./fixtures');

const build = (input = states(), cls = classify()) => runCode({
  workflow: WF, node: 'Code: build rows', input, refs: { 'HTTP POST: HA classify entities': [cls] }, now: NOW,
});
const rowsOf = async (...a) => Object.fromEntries((await build(...a)).items.map(r => [r.EntityId, r]));

test('classes come from integration membership; firmware and non-update entities are dropped', async () => {
  const r = await rowsOf();
  assert.deepEqual(Object.keys(r).sort(), ['update.glances_update', 'update.hdd_tools_update', CORE,
    'update.n8n_update', 'update.sonoff_lan_update']);
  assert.equal(r[CORE].UpdateClass, 'core');
  assert.equal(r['update.n8n_update'].UpdateClass, 'addon');
  assert.equal(r['update.sonoff_lan_update'].UpdateClass, 'hacs');
});

test('empty classification lists throw instead of dropping every add-on', async () => {
  await assert.rejects(build(states(), classify({ hassio: [], hacs: [], slugs: [] })), /classification is unreliable/);
});

test('an add-on without entity_picture gets its slug from the device registry (item 22)', async () => {
  const r = await rowsOf();
  assert.equal(r['update.hdd_tools_update'].Slug, '7ad98f9c_hddtools');
});

test('add-ons with an icon: registry and picture agree', async () => {
  const { items, logs } = await build();
  const r = Object.fromEntries(items.map(i => [i.EntityId, i]));
  assert.equal(r['update.n8n_update'].Slug, '6560bdea_hass-n8n');
  assert.equal(r['update.glances_update'].Slug, 'a0d7b954_glances');
  assert.ok(logs.includes('Build rows: add-on slugs {"registry":3,"picture":0,"none":0,"mismatch":[]}'), logs.join('\n'));
});

test('the registry wins over the picture; a disagreement is logged', async () => {
  const input = [state('update.glances_update', { entity_picture: addonIcon('local_glances') })];
  const { items, logs } = await build(input);
  assert.equal(items[0].Slug, 'a0d7b954_glances');
  assert.match(logs.join('\n'), /"mismatch":\["update\.glances_update: a0d7b954_glances vs local_glances"\]/);
});

test('without registry pairs (old template) the picture is used, as before', async () => {
  const { items, logs } = await build(states(), classify({ slugs: null }));
  const r = Object.fromEntries(items.map(i => [i.EntityId, i]));
  assert.equal(r['update.n8n_update'].Slug, '6560bdea_hass-n8n');
  assert.equal(r['update.hdd_tools_update'].Slug, '');
  assert.ok(logs.includes('Build rows: add-on slugs {"registry":0,"picture":2,"none":1,"mismatch":[]}'), logs.join('\n'));
});

test('malformed registry pairs are ignored', async () => {
  const slugs = [['update.hdd_tools_update', ''], 'update.glances_update', ['update.n8n_update'], null,
    ['update.hdd_tools_update', 42]];
  const r = await rowsOf(states(), classify({ slugs }));
  assert.equal(r['update.hdd_tools_update'].Slug, '');
  assert.equal(r['update.glances_update'].Slug, 'a0d7b954_glances');   // picture fallback
  assert.equal(r['update.n8n_update'].Slug, '6560bdea_hass-n8n');
});

test('system and HACS rows keep an empty slug: registry ids core / OS / supervisor are not add-on slugs', async () => {
  const r = await rowsOf();
  assert.equal(r[CORE].Slug, '');
  assert.equal(r['update.sonoff_lan_update'].Slug, '');
});

test('version delta: calver for core, semver for the rest', async () => {
  const r = await rowsOf();
  assert.equal(r[CORE].SemverDelta, 'major');                        // 2026.6 → 2026.9: three monthly releases
  assert.equal(r['update.glances_update'].SemverDelta, 'minor');
  assert.equal(r['update.n8n_update'].SemverDelta, 'patch');
});

test('internal fields and the backup flag', async () => {
  const r = await rowsOf();
  const n8n = r['update.n8n_update'];
  assert.equal(n8n.SupportsBackup, true);
  assert.equal(n8n._pending, true);
  assert.equal(n8n._gone, false);
  assert.equal(n8n._autoUpdate, true);
  assert.equal(r['update.sonoff_lan_update'].SupportsBackup, false);
  assert.equal(r['update.sonoff_lan_update'].ReleaseUrl, 'https://github.com/AlexxIT/SonoffLAN/releases/v3.13.1');
});

test('Skip in the HA UI: off, skipped_version = latest_version, not installed (item 21)', async () => {
  const skipped = state('update.glances_update', { entity_picture: addonIcon('a0d7b954_glances'),
    installed_version: '0.22.0', latest_version: '0.23.0', skipped_version: '0.23.0' }, 'off');
  const installed = state('update.n8n_update', { installed_version: '4.4.28', latest_version: '4.4.28',
    skipped_version: null }, 'off');
  const stale = state('update.hdd_tools_update', { installed_version: '1.1.0', latest_version: '1.1.0',
    skipped_version: '1.1.0' }, 'off');
  const offered = state('update.duck_dns_update', { installed_version: '2.0.1', latest_version: '2.0.2',
    skipped_version: '2.0.0' });
  const r = await rowsOf([skipped, installed, stale, offered],
    classify({ hassio: ['update.glances_update', 'update.n8n_update', 'update.hdd_tools_update',
      'update.duck_dns_update'] }));
  assert.equal(r['update.glances_update']._skipped, true);
  assert.equal(r['update.glances_update']._gone, true);
  assert.equal(r['update.n8n_update']._skipped, false);
  assert.equal(r['update.hdd_tools_update']._skipped, false);   // installed: a leftover skip does not count
  assert.equal(r['update.duck_dns_update']._skipped, false);    // offered again
});
