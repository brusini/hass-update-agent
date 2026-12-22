'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, daysAgo, row, coreRow, hacsRow, ghRelease, ghReleases, ghRepo, ghSearch, httpError,
  LEAKS, supOs, supHardware, supNetwork, supervisorAll } = require('./fixtures');

// A row as it leaves 'Code: resolve repo'.
const resolved = (over = {}) => ({
  ...row(),
  _ageDays: 8,
  _minAgeDays: 7,
  _repo: 'hassio-addons/addon-glances',
  _repoSource: 'addon_info',
  _releaseUrl: '',
  _addonInfoOk: true,
  _addonUrl: 'https://github.com/hassio-addons/addon-glances',
  _addonState: 'started',
  _addonStage: 'stable',
  _addonDetached: false,
  _addonAutoUpdate: false,
  ...over,
});

/** refs: only the nodes given are "run"; the others are missing, as on the IF: repo known false branch. */
// The owner's note of what the Supervisor cannot see (HASS_UPDATES_HARDWARE_NOTE).
const HARDWARE_NOTE = 'A UPS HAT with a battery pack on the GPIO header (I2C). The NVMe drive sits on a PCIe adapter.';

function build(resolvedRow, gh = {}, env = { HASS_UPDATES_HARDWARE_NOTE: HARDWARE_NOTE }) {
  const refs = { 'Code: resolve repo': [resolvedRow] };
  for (const [name, json] of Object.entries(gh)) refs[name] = [json];
  return runCode({ workflow: WF, node: 'Code: build signals', input: [{}], refs, env }).then(r => r.items[0]);
}

const fullGh = (over = {}) => ({
  'HTTP GET: GitHub release': httpError(),
  'HTTP GET: GitHub release v-tag': ghRelease(),
  'HTTP GET: GitHub releases': ghReleases(),
  'HTTP GET: GitHub repo meta': ghRepo(),
  'HTTP GET: GitHub search issues': ghSearch([]),
  'HTTP GET: HA config': { version: '2026.6.3', components: ['mqtt', 'sonoff.sensor'] },
  ...over,
});

test('clean add-on patch with complete data is shortcut-eligible', async () => {
  const out = await build(resolved(), fullGh());
  const s = out._signals;
  assert.equal(s.release_found, true);
  assert.equal(s.release_tag, 'v0.22.2');
  assert.equal(s.release_age_days, 5);
  assert.equal(s.repo_active, true);
  assert.equal(s.issue_search_ok, true);
  assert.equal(s.post_release_issues, 0);
  assert.equal(s.ha_core_version, '2026.6.3');
  assert.equal(out._dataComplete, true);
  assert.equal(out._shortcut, true);
});

test('failed calls yield null, never 0 or false-as-clean', async () => {
  const out = await build(resolved({ _repo: null, _repoSource: 'none' }), {});
  const s = out._signals;
  assert.equal(s.release_found, false);
  for (const k of ['release_tag', 'release_published_at', 'release_age_days', 'release_prerelease',
    'release_notes_text', 'release_notes_truncated', 'repo_archived', 'repo_pushed_days_ago', 'repo_active',
    'repo_has_issues', 'post_release_issues', 'ha_core_version']) {
    assert.equal(s[k], null, k);
  }
  assert.equal(s.issue_search_ok, false);
  assert.deepEqual(s.issue_titles, []);
  assert.equal(out._dataComplete, false);
  assert.equal(out._shortcut, false);
});

test('HTTP error items count as missing data', async () => {
  const out = await build(resolved(), fullGh({ 'HTTP GET: GitHub release v-tag': httpError(), 'HTTP GET: GitHub repo meta': httpError(),
    'HTTP GET: GitHub search issues': httpError('403 rate limit') }));
  assert.equal(out._signals.release_found, false);
  assert.equal(out._signals.repo_found, false);
  assert.equal(out._signals.issue_search_ok, false);
  assert.equal(out._signals.post_release_issues, null);
});

test('plain tag wins over the v-prefixed one', async () => {
  const out = await build(resolved(), fullGh({ 'HTTP GET: GitHub release': ghRelease({ tag_name: '0.22.2' }) }));
  assert.equal(out._signals.release_tag, '0.22.2');
});

test('release notes are cut at 12 000 characters, at a line end, and flagged; the marker of the cut stays', async () => {
  const body = 'line of notes\n'.repeat(1000);   // 14 000 characters
  const out = await build(resolved({ InstalledVersion: '0.22.1' }), fullGh({ 'HTTP GET: GitHub release v-tag': ghRelease({ body }) }));
  const text = out._signals.release_notes_text;
  // the marker counts against the limit: before, the final cut took it away (history §8 item 12)
  assert.ok(text.length <= 12000 && text.length > 11900, String(text.length));
  assert.ok(text.endsWith('line of notes\n… (cut here; full notes: https://github.com/hassio-addons/addon-glances/releases/tag/v0.22.2)'),
    text.slice(-120));
  assert.equal(out._signals.release_notes_truncated, true);
  assert.equal(out._dataComplete, true, 'cut notes are still complete data; the hard rule acts on core / os');
});

test('upstream repositories: own repo, GitHub service owners and duplicates are dropped', async () => {
  const body = [
    'Bumped https://github.com/nicolargo/glances to 4.3.1',
    'see https://github.com/NicolarGo/Glances/releases/tag/v4.3.1',
    'own: https://github.com/hassio-addons/addon-glances/pull/12',
    'bot: https://github.com/apps/renovate',
    'deps: https://github.com/foo/bar.git',
  ].join('\n');
  const out = await build(resolved(), fullGh({ 'HTTP GET: GitHub release v-tag': ghRelease({ body }) }));
  assert.deepEqual(out._signals.upstream_repos, ['nicolargo/glances', 'foo/bar']);
  assert.ok(out._signals.upstream_note);
});

// A link that ends a sentence brought its full stop into the name: `foo/bar.` searched nothing (422), and a search of
// the real `foo/bar` was tool misuse (PR #1 review, finding 3). An advisory is a page of GitHub, not a project.
test('upstream repositories: a full stop after the link and an advisory are not part of a repository', async () => {
  const body = [
    'Updated to the fix of https://github.com/foo/bar.',
    'See https://github.com/baz/qux.git. for the build.',
    'Security: https://github.com/advisories/GHSA-xxxx-yyyy-zzzz',
    'Odd link: https://github.com/only/...',
  ].join('\n');
  const out = await build(resolved(), fullGh({ 'HTTP GET: GitHub release v-tag': ghRelease({ body }) }));
  assert.deepEqual(out._signals.upstream_repos, ['foo/bar', 'baz/qux']);
});

test('loaded components only for core and os, collapsed to base domains', async () => {
  const conf = { version: '2026.6.3', components: ['zha.light', 'mqtt', 'sonoff.sensor', 'sonoff', 'default_config'] };
  const core = await build(resolved({ ...coreRow(), _repo: 'home-assistant/core', _repoSource: 'static' }),
    fullGh({ 'HTTP GET: HA config': conf }));
  assert.deepEqual(core._signals.loaded_components, ['default_config', 'mqtt', 'sonoff', 'zha']);
  assert.equal(core._signals.loaded_components_count, 4);
  const addon = await build(resolved(), fullGh({ 'HTTP GET: HA config': conf }));
  assert.equal(addon._signals.loaded_components, null);
  assert.match(addon._signals.loaded_components_note, /Deliberately omitted/);
});

test('renamed repository: the canonical name from repo meta is used', async () => {
  const out = await build(resolved({ _repo: 'hassio-addons/addon-nginx-proxy-manager' }),
    fullGh({ 'HTTP GET: GitHub repo meta': ghRepo({ full_name: 'hassio-addons/app-nginx-proxy-manager' }) }));
  assert.equal(out._signals.repo, 'hassio-addons/app-nginx-proxy-manager');
  assert.equal(out._signals.repo_requested, 'hassio-addons/addon-nginx-proxy-manager');
  assert.equal(out._signals.repo_renamed, true);
});

test('inactive or archived repository is not active', async () => {
  const stale = await build(resolved(), fullGh({ 'HTTP GET: GitHub repo meta': ghRepo({ pushed_at: daysAgo(120) }) }));
  assert.equal(stale._signals.repo_active, false);
  const archived = await build(resolved(), fullGh({ 'HTTP GET: GitHub repo meta': ghRepo({ archived: true }) }));
  assert.equal(archived._signals.repo_active, false);
});

test('shortcut needs every condition', async () => {
  const cases = {
    'issues after release': [resolved(), fullGh({ 'HTTP GET: GitHub search issues': ghSearch(['Crash on start']) })],
    'n8n add-on': [resolved({ EntityId: 'update.n8n_update' }), fullGh()],
    'detached add-on': [resolved({ _addonDetached: true }), fullGh()],
    'experimental stage': [resolved({ _addonStage: 'experimental' }), fullGh()],
    'minor delta': [resolved({ SemverDelta: 'minor' }), fullGh()],
    'issue tracker off': [resolved(), fullGh({ 'HTTP GET: GitHub repo meta': ghRepo({ has_issues: false }) })],
    'core class': [resolved({ ...coreRow(), SemverDelta: 'patch' }), fullGh()],
  };
  for (const [name, [r, gh]] of Object.entries(cases)) {
    const out = await build(r, gh);
    assert.equal(out._shortcut, false, name);
  }
});

test('issue titles keep title, url, state, date — at most 20', async () => {
  const titles = Array.from({ length: 25 }, (_, i) => `Issue ${i}`);
  const out = await build(resolved(), fullGh({ 'HTTP GET: GitHub search issues': ghSearch(titles) }));
  assert.equal(out._signals.issue_titles.length, 20);
  assert.deepEqual(Object.keys(out._signals.issue_titles[0]), ['title', 'url', 'state', 'created_at']);
  assert.equal(out._signals.post_release_issues, 25);
});

test('the single HTTP GET: HA config item, read once at the start of the run, serves every row', async () => {
  const core = resolved({ ...coreRow(), _repo: 'home-assistant/core', _repoSource: 'static' });
  const refs = {
    'Code: resolve repo': [core, { ...core, id: 2 }],
    'HTTP GET: HA config': [{ version: '2026.6.3', components: ['mqtt', 'zha.light'] }],
  };
  const r = await runCode({ workflow: WF, node: 'Code: build signals', input: [{}, {}], refs });
  assert.equal(r.items.length, 2);
  for (const out of r.items) {
    assert.deepEqual(out._signals.loaded_components, ['mqtt', 'zha']);
    assert.equal(out._signals.ha_core_version, '2026.6.3');
  }
});

test('line age and version age are both passed on', async () => {
  const out = await build(resolved({ _ageDays: 20, _versionAgeDays: 3 }), fullGh());
  assert.equal(out._signals.age_days, 20);
  assert.equal(out._signals.version_age_days, 3);
  const old = await build(resolved({ _versionAgeDays: undefined }), fullGh());
  assert.equal(old._signals.version_age_days, null);
});

test('SupportsBackup accepts the string form', async () => {
  const out = await build(resolved({ SupportsBackup: 'true' }), fullGh());
  assert.equal(out._signals.supports_backup, true);
});

// ── CHANGELOG.md of an add-on in a folder of a larger repository (history §8 item 34) ──

// The real file of home-assistant/addons/mosquitto, as the contents API returns it raw (25.09.2026).
const MOSQUITTO_CHANGELOG = require('fs')
  .readFileSync(require('path').join(__dirname, 'mosquitto-CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n');

const mosquitto = (over = {}) => resolved({
  EntityId: 'update.mosquitto_broker_update', Slug: 'core_mosquitto',
  InstalledVersion: '7.1.0', TargetVersion: '7.1.1', SemverDelta: 'patch',
  _repo: 'home-assistant/addons', _addonUrl: 'https://github.com/home-assistant/addons/tree/master/mosquitto',
  _addonRef: 'master', _addonPath: 'mosquitto', ...over,
});
// The monorepo has no releases: both release lookups fail, the changelog answers.
const monorepoGh = (changelog = { data: MOSQUITTO_CHANGELOG }, over = {}) => fullGh({
  'HTTP GET: GitHub release': httpError(),
  'HTTP GET: GitHub release v-tag': httpError(),
  'HTTP GET: GitHub addon changelog': changelog,
  'HTTP GET: GitHub repo meta': ghRepo({ full_name: 'home-assistant/addons' }),
  ...over,
});

test('no release: the notes are the target section of the add-on CHANGELOG.md', async () => {
  const out = await build(mosquitto(), monorepoGh());
  const s = out._signals;
  assert.equal(s.release_found, true);
  assert.equal(s.release_source, 'changelog');
  assert.match(s.release_source_note, /CHANGELOG\.md/);
  assert.equal(s.release_tag, '7.1.1');
  assert.equal(s.release_notes_text,
    '## 7.1.1\n\n- Fix nil pointer dereference panic in go-auth ttlcache ACL check ([#4606](https://github.com/home-assistant/addons/issues/4606), [#4655](https://github.com/home-assistant/addons/issues/4655))');
  assert.equal(s.release_notes_truncated, false);
  assert.equal(s.release_notes_url, 'https://github.com/home-assistant/addons/blob/master/mosquitto/CHANGELOG.md');
  assert.equal(s.release_published_at, null);
  assert.equal(s.release_age_days, null);
  assert.equal(s.release_prerelease, null);
  assert.deepEqual(s.upstream_repos, []);
  assert.equal(out._dataComplete, true, 'the release_not_found gap is closed');
  assert.equal(out._shortcut, true, 'a clean patch with notes can now be a shortcut');
});

test('skipped versions: every section from the target down to the installed one', async () => {
  const out = await build(mosquitto({ InstalledVersion: '6.5.2', SemverDelta: 'major' }), monorepoGh());
  const notes = out._signals.release_notes_text;
  const heads = notes.match(/^## .+$/gm);
  assert.deepEqual(heads, ['## 7.1.1', '## 7.1.0', '## 7.0.1', '## 7.0.0']);
  assert.ok(notes.includes('Update mosquitto to 2.1.2'));
  assert.ok(!notes.includes('## 6.5.2'));
});

test('the installed version not in the file: everything below the target, cut like any release', async () => {
  const out = await build(mosquitto({ InstalledVersion: '1.0.0' }), monorepoGh());
  const s = out._signals;
  assert.ok(s.release_notes_text.startsWith('## 7.1.1'));
  assert.ok(s.release_notes_text.includes('## 6.2.0'));
  const long = { data: MOSQUITTO_CHANGELOG + '\n## 0.0.1\n\n' + '- x\n'.repeat(4000) };
  const cut = await build(mosquitto({ InstalledVersion: '1.0.0' }), monorepoGh(long));
  assert.ok(cut._signals.release_notes_text.length <= 12000);
  assert.equal(cut._signals.release_notes_truncated, true);
});

test('heading variants: [version] - date, v-prefix, suffixes', async () => {
  const text = '# Changelog\n\n## [v2.0.1] - 2026-09-10\n\n- Fix\n\n## v2.0.0 (2026-08-01)\n\n- Big\n\n## 1.9.0\n\n- Old\n';
  const out = await build(mosquitto({ InstalledVersion: 'v1.9.0', TargetVersion: 'v2.0.1' }), monorepoGh({ data: text }));
  const heads = out._signals.release_notes_text.match(/^## .+$/gm);
  assert.deepEqual(heads, ['## [v2.0.1] - 2026-09-10', '## v2.0.0 (2026-08-01)']);
  const rev = await build(mosquitto({ InstalledVersion: '2.14.1-1', TargetVersion: '2.14.1-2' }),
    monorepoGh({ data: '## 2.14.1-2\n\n- Rebuild\n\n## 2.14.1-1\n\n- First\n' }));
  assert.equal(rev._signals.release_notes_text, '## 2.14.1-2\n\n- Rebuild');
});

test('target version not in the file, no file, or an error: no release as before', async () => {
  for (const changelog of [{ data: MOSQUITTO_CHANGELOG }, httpError('Not Found'), { data: '' }, undefined]) {
    const gh = monorepoGh(changelog);
    if (changelog === undefined) delete gh['HTTP GET: GitHub addon changelog'];
    const out = await build(mosquitto({ TargetVersion: changelog && changelog.data ? '9.9.9' : '7.1.1' }), gh);
    const s = out._signals;
    assert.equal(s.release_found, false);
    assert.equal(s.release_source, null);
    assert.equal(s.release_source_note, null);
    assert.equal(s.release_notes_text, null);
    assert.equal(out._dataComplete, false);
  }
});

test('a GitHub release wins over the changelog', async () => {
  const out = await build(resolved(), fullGh({ 'HTTP GET: GitHub addon changelog': { data: '## 0.22.2\n\n- From the changelog\n' } }));
  const s = out._signals;
  assert.equal(s.release_source, 'release');
  assert.equal(s.release_source_note, null);
  assert.equal(s.release_tag, 'v0.22.2');
  assert.ok(!s.release_notes_text.includes('From the changelog'));
});

// ── system_hardware: the machine itself, from four Supervisor info calls ────

const osRow = () => resolved({ ...coreRow(), UpdateClass: 'os', EntityId: 'update.home_assistant_operating_system_update',
  InstalledVersion: '18.2', TargetVersion: '18.3', _repo: 'home-assistant/operating-system', _repoSource: 'static' });

test('system hardware: board, kernel, storage, links and USB radios with their role', async () => {
  const out = await build(osRow(), fullGh(supervisorAll()));
  assert.deepEqual(out._signals.system_hardware, {
    board: 'rpi5-64',
    os_version: '18.2',
    kernel: '6.18.34-haos-raspi',
    chassis: 'embedded',
    virtualization: null,
    storage: [{ model: 'Example NVMe 2TB', bus: 'nvme', size_gb: 2000, system_disk: true }],
    network: [
      { interface: 'wlan0', type: 'wireless', enabled: false, connected: false, primary: false },
      { interface: 'end0', type: 'ethernet', enabled: true, connected: true, primary: true },
    ],
    usb_devices: [
      { id: '1a86:55d4', vendor: 'ITEAD', product: 'SONOFF Zigbee 3.0 USB Dongle Plus V2', role: 'serial port', serial_driver: 'cdc_acm' },
      { id: '2550:8761', vendor: 'Realtek', product: 'Bluetooth Radio', role: 'bluetooth adapter', serial_driver: null },
    ],
    not_visible_to_api: HARDWARE_NOTE,
  });
  assert.match(out._signals.system_hardware_note, /read from the Supervisor/);
});

test('system hardware: serial numbers, host name, addresses, MACs and SSIDs never reach the signals', async () => {
  const out = await build(osRow(), fullGh(supervisorAll()));
  const text = JSON.stringify(out._signals);
  for (const leak of LEAKS) assert.ok(!text.includes(leak), leak);
});

test('system hardware goes to every class, the component list stays core and os only', async () => {
  for (const r of [resolved(), resolved({ ...hacsRow(), _repo: 'foo/bar' }), osRow()]) {
    const out = await build(r, fullGh(supervisorAll()));
    assert.equal(out._signals.system_hardware.board, 'rpi5-64', r.UpdateClass);
  }
});

test('system hardware: all four calls failed or missing is null, with a note not to guess', async () => {
  const failed = {
    'HTTP GET: Supervisor os info': httpError('403 - Forbidden'),
    'HTTP GET: Supervisor host info': httpError('403 - Forbidden'),
    'HTTP GET: Supervisor hardware info': httpError('403 - Forbidden'),
    'HTTP GET: Supervisor network info': httpError('403 - Forbidden'),
  };
  for (const gh of [fullGh(failed), fullGh()]) {
    const out = await build(osRow(), gh);
    assert.equal(out._signals.system_hardware, null);
    assert.match(out._signals.system_hardware_note, /unknown.*Do not infer/);
  }
});

test('system hardware: one failed call leaves only its fields null', async () => {
  const out = await build(osRow(), fullGh({ ...supervisorAll(), 'HTTP GET: Supervisor hardware info': httpError('502') }));
  const h = out._signals.system_hardware;
  assert.equal(h.board, 'rpi5-64');
  assert.equal(h.kernel, '6.18.34-haos-raspi');
  assert.equal(h.storage, null);
  assert.equal(h.usb_devices, null);
  assert.equal(h.network.length, 2);
});

test('system hardware: SD card and USB disks are told apart, a device without children has no role', async () => {
  const hw = supHardware({
    drives: [
      { model: 'SD_SC64G', size: 63864569856, filesystems: [{ device: '/dev/mmcblk0p1', system: true }] },
      { model: 'Extreme_SSD', size: 1000204886016, connection_bus: 'usb', filesystems: [{ device: '/dev/sda1', system: false }] },
    ],
    devices: [{ name: '1-1', sysfs: '/sys/x/usb1/1-1', subsystem: 'usb', children: [],
      attributes: { DEVTYPE: 'usb_device', ID_VENDOR_ID: '0781', ID_MODEL_ID: '558c', ID_VENDOR: 'SanDisk', ID_MODEL: 'Extreme_SSD' } }],
  });
  const out = await build(osRow(), fullGh({ 'HTTP GET: Supervisor os info': supOs(), 'HTTP GET: Supervisor hardware info': hw,
    'HTTP GET: Supervisor network info': supNetwork() }));
  const h = out._signals.system_hardware;
  assert.deepEqual(h.storage, [
    { model: 'SD SC64G', bus: 'sd card', size_gb: 64, system_disk: true },
    { model: 'Extreme SSD', bus: 'usb or sata', size_gb: 1000, system_disk: false },
  ]);
  assert.deepEqual(h.usb_devices, [{ id: '0781:558c', vendor: 'SanDisk', product: 'Extreme SSD', role: null, serial_driver: null }]);
  assert.equal(h.kernel, null);
});

test('system hardware: the note of what the Supervisor cannot see comes from the environment, or is null', async () => {
  const note = async (env) => (await build(osRow(), fullGh(supervisorAll()), env))._signals.system_hardware.not_visible_to_api;
  assert.equal(await note({ HASS_UPDATES_HARDWARE_NOTE: '  Two NVMe drives on a PCIe switch.  ' }), 'Two NVMe drives on a PCIe switch.');
  for (const env of [{}, { HASS_UPDATES_HARDWARE_NOTE: '   ' }]) assert.equal(await note(env), null);
  assert.equal((await note({ HASS_UPDATES_HARDWARE_NOTE: 'x'.repeat(800) })).length, 500);
});

// ── this exact version installed here before (history §8 item 52) ──

// Table: get all is every row of HassUpdates, one item each.
const withTable = (resolvedRow, table) => runCode({ workflow: WF, node: 'Code: build signals', input: [{}],
  refs: { 'Code: resolve repo': [resolvedRow], 'Table: get all': table,
    ...Object.fromEntries(Object.entries(fullGh()).map(([k, v]) => [k, [v]])) } }).then(r => r.items[0]);

test('previous_outcomes: the earlier done and failed rows of the same pair, oldest first', async () => {
  const table = [
    row({ id: 2900, TargetVersion: '0.22.2', Status: 'failed', VerifyResult: 'failed', InstalledAt: '2026-09-01T10:00:00.000Z',
      Error: 'update.install failed: 500 - {"message":"boom"}' }),
    row({ id: 2910, TargetVersion: '0.22.2', Status: 'done', VerifyResult: 'problem', InstalledAt: '2026-09-05T10:00:00.000Z',
      Error: 'log: new=2 repeated=0 lines=40 window=10m | ERROR no route to host 10.0.0.5' }),
    row({ id: 2920, TargetVersion: '0.22.1', Status: 'done', VerifyResult: 'ok' }),          // another version
    row({ id: 2930, EntityId: 'update.other_update', TargetVersion: '0.22.2', Status: 'failed' }), // another entity
    row({ id: 2940, TargetVersion: '0.22.2', Status: 'superseded' }),                        // never installed
    row(),                                                                                   // this row
  ];
  const s = (await withTable(resolved(), table.reverse()))._signals;
  assert.deepEqual(s.previous_outcomes, [
    { status: 'failed', verify_result: 'failed', installed_at: '2026-09-01T10:00:00.000Z', error: 'update.install failed: 500 - {"message":"boom"}' },
    { status: 'done', verify_result: 'problem', installed_at: '2026-09-05T10:00:00.000Z', error: 'log: new=2 repeated=0 lines=40 window=10m' },
  ], 'lines of the add-on log stay out of the signals: they can hold addresses');
  assert.match(s.previous_outcomes_note, /installed here before and is offered again/);
});

test('previous_outcomes_note: a refused install is not called a rollback', async () => {
  const s = (await withTable(resolved(), [row(), row({ id: 2900, TargetVersion: '0.22.2', Status: 'failed', VerifyResult: 'failed' })]))._signals;
  assert.match(s.previous_outcomes_note, /^An earlier attempt to install this exact version here failed\. .*means wait\.$/);
  assert.doesNotMatch(s.previous_outcomes_note, /rolled back/);
});

test('previous_outcomes: empty when never installed, null when the table was not read', async () => {
  const never = (await withTable(resolved(), [row(), row({ id: 1, TargetVersion: '0.22.1', Status: 'done' })]))._signals;
  assert.deepEqual(never.previous_outcomes, []);
  assert.equal(never.previous_outcomes_note, null);
  const unread = (await build(resolved(), fullGh()))._signals;
  assert.equal(unread.previous_outcomes, null);
});

test('a revision carries a note for the model; other deltas none (history §8 item 19)', async () => {
  const note = async (SemverDelta) => (await build(resolved({ SemverDelta }), fullGh()))._signals.semver_delta_note;
  assert.match(await note('revision'), /first three version numbers are the same/);
  for (const delta of ['patch', 'unknown']) assert.equal(await note(delta), null, delta);
});
