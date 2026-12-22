'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, NOW, CORE, OS, SUPERVISOR, classify, state, states, addonIcon } = require('./fixtures');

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

// SemverDelta decides whether a row may take the shortcut of HASS Updates 2. Several pairs give a different answer
// under the other rule, so a class that changes its rule shows (mutation review of 30.10, history §8 item 87).
test('version delta per class: each pair, and which rule decides it', async () => {
  const cases = [
    // core and supervisor: YEAR.MONTH.patch, two or more monthly releases are major
    [CORE, '2026.9.1', '2026.9.3', 'patch'],
    [CORE, '2026.9.3', '2026.9.3', 'same'],
    [CORE, '2026.9.3', '2026.10.0', 'minor'],
    [CORE, '2026.8.3', '2026.10.0', 'major'],          // semver would say minor
    [CORE, '2025.12.4', '2026.1.0', 'minor'],          // across the new year: one month; semver would say major
    [CORE, 'dev', '2026.10.0', 'unknown'],
    [SUPERVISOR, '2026.08.0', '2026.10.2', 'major'],   // semver would say minor
    [SUPERVISOR, '2026.09.1', '2026.10.0', 'minor'],
    // every other class: semver
    ['update.glances_update', '0.22.0', '0.24.0', 'minor'],   // calver would say major
    ['update.glances_update', '1.9.3', '2.0.0', 'major'],
    ['update.glances_update', '1.2.3', '1.2.3', 'same'],
    ['update.glances_update', '1.2', '1.2.1', 'patch'],        // missing parts count as 0
    ['update.glances_update', 'latest', '1.0.0', 'unknown'],
    ['update.sonoff_lan_update', 'v3.12.2', 'v3.13.1', 'minor'],
    // os: HAOS major.minor, the minor is the bugfix level (history §8 item 20); semver would say minor
    [OS, '16.2', '16.3', 'patch'],
    [OS, '17.3', '18.0', 'major'],
    [OS, '18.0.rc1', '18.0', 'revision'],
    // the same numbers with another suffix: a packaging revision, or the release of an installed prerelease (item 19)
    ['update.glances_update', '2.14.1-1', '2.14.1-2', 'revision'],
    ['update.glances_update', '2.14.1', '2.14.1-1', 'revision'],
    ['update.sonoff_lan_update', 'v3.13.0b2', 'v3.13.0', 'revision'],
    [CORE, '2026.10.0b3', '2026.10.0', 'revision'],
    ['update.glances_update', '2.63.23', '2.63.23.1', 'revision'],     // a fourth number
    ['update.sonoff_lan_update', 'v3.13.0', 'v3.13.1b1', 'patch'],
    ['update.sonoff_lan_update', 'v1.0.0-beta9', 'v1.0.0-rc1', 'revision'],
    ['update.sonoff_lan_update', '1.0.0-nightly', '1.0.0', 'revision'],
    // not a version: a commit hash (HACS, a repository without releases), a date with hyphens
    ['update.sonoff_lan_update', '9f8e7d6', '3a1b2c4', 'unknown'],
    ['update.sonoff_lan_update', '3a1b2c4', '9f8e7d6', 'unknown'],
    ['update.sonoff_lan_update', '9f8e7d6', '1.2.0', 'unknown'],
    ['update.sonoff_lan_update', '2024-10-31', '2024-11-01', 'unknown'],
    // lower than installed: HA offers it only when it cannot compare the two (item 26); never a patch
    ['update.glances_update', '1.2.3', '1.2.2', 'unknown'],
    ['update.glances_update', '2023.12.1', '1.0.0', 'unknown'],
    [CORE, '2026.9.3', '2026.8.5', 'unknown'],
    [CORE, '2026.9.3', '2026.9.2', 'unknown'],
    [SUPERVISOR, '2026.10.0', '2026.09.1', 'unknown'],
    [OS, '18.3', '18.2', 'unknown'],
  ];
  for (const [entity, from, to, delta] of cases) {
    const r = await rowsOf([state(entity, { installed_version: from, latest_version: to })]);
    assert.equal(r[entity].SemverDelta, delta, `${entity}: ${from} → ${to}`);
  }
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
