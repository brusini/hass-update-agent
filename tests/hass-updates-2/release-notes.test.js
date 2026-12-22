'use strict';
// Release notes of every version an update crosses (history §8 items 62, 63): Code: find blog post and the notes part of
// Code: build signals, on real GitHub data of 29.09.2026 (release-notes/): the core release list, the 2026.9 release
// blog post, the Nginx Proxy Manager releases, and the integrations loaded on the owner's system.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { runCode } = require('../n8n-code-harness');
const { WF, row, coreRow, ghRelease, ghReleases, ghRepo, ghSearch, httpError } = require('./fixtures');

const DIR = path.join(__dirname, 'release-notes');
const CORE = JSON.parse(fs.readFileSync(path.join(DIR, 'core-releases.json'), 'utf8'));
const NPM = JSON.parse(fs.readFileSync(path.join(DIR, 'npm-releases.json'), 'utf8'));
const BLOG = fs.readFileSync(path.join(DIR, 'blog-2026.9.markdown'), 'utf8');
const DOMAINS = JSON.parse(fs.readFileSync(path.join(DIR, 'components.json'), 'utf8'));
const list = (releases) => ({ data: JSON.stringify(releases) });
const coreTag = (tag) => CORE.find(r => r.tag_name === tag);

const coreResolved = (installed, target) => ({
  ...coreRow({ InstalledVersion: installed, TargetVersion: target }), _repo: 'home-assistant/core', _repoSource: 'static',
});

function findBlog(resolvedRow, releasesItem) {
  return runCode({ workflow: WF, node: 'Code: find blog post', input: [releasesItem],
    refs: { 'Code: resolve repo': [resolvedRow] } }).then(r => r.items[0]);
}

// The fetch chain of one core row, as far as the notes need it.
async function core(installed, target, { releases = list(CORE), blog = { data: BLOG }, components = DOMAINS } = {}) {
  const r = coreResolved(installed, target);
  const plan = await findBlog(r, releases);
  const refs = {
    'Code: resolve repo': [r],
    'HTTP GET: GitHub release': [coreTag(target) || httpError()],
    'HTTP GET: GitHub release v-tag': [httpError()],
    'HTTP GET: GitHub addon changelog': [httpError()],
    'HTTP GET: GitHub releases': [releases],
    'Code: find blog post': [plan],
    'HTTP GET: HA blog post': [plan._blogPath ? blog : httpError('Invalid URL')],
    'HTTP GET: GitHub repo meta': [ghRepo({ full_name: 'home-assistant/core' })],
    'HTTP GET: GitHub search issues': [ghSearch([])],
    'HTTP GET: HA config': [{ version: installed, components }],
  };
  const out = await runCode({ workflow: WF, node: 'Code: build signals', input: [{}], refs }).then(x => x.items[0]);
  return { out, s: out._signals, plan };
}

// ── Code: find blog post ─────────────────────────────────────────────────────

test('find blog post: the post of the target minor, from the link in its x.y.0 release', async () => {
  const plan = await findBlog(coreResolved('2026.8.3', '2026.9.4'), list(CORE));
  assert.deepEqual(plan, {
    _blogMinor: '2026.9',
    _blogUrl: 'https://www.home-assistant.io/blog/2026/09/02/release-20269/',
    _blogPath: 'source/_posts/2026-09-02-release-20269.markdown',
  });
});

test('find blog post: nothing when no minor is crossed, for other classes, or without the list', async () => {
  const none = { _blogMinor: null, _blogUrl: null, _blogPath: null };
  assert.deepEqual(await findBlog(coreResolved('2026.9.3', '2026.9.4'), list(CORE)), none);
  assert.deepEqual(await findBlog({ ...row(), _repo: 'hassio-addons/addon-glances' }, list(NPM)), none);
  assert.deepEqual(await findBlog(coreResolved('2026.8.3', '2026.9.4'), httpError()), { ...none, _blogMinor: '2026.9' });
  const noLink = CORE.map(r => (r.tag_name === '2026.9.0' ? { ...r, body: 'See the blog.' } : r));
  assert.deepEqual(await findBlog(coreResolved('2026.8.3', '2026.9.4'), list(noLink)), { ...none, _blogMinor: '2026.9' });
});

// ── core ────────────────────────────────────────────────────────────────────

test('core, one minor crossed: the blog post\'s backward-incompatible changes, then the patch notes, complete', async () => {
  const { s, out } = await core('2026.8.3', '2026.9.4');
  const text = s.release_notes_text;
  assert.deepEqual(text.match(/^# .+$/gm), ['# 2026.9.0: backward-incompatible changes (release blog post)',
    '# 2026.9.4', '# 2026.9.3', '# 2026.9.2', '# 2026.9.1']);
  // blocks of loaded integrations, and those that name none, stay; the others are only named
  for (const kept of ['## LLM APIs', '## Persistent Notification', '## Update', '## Vacuum']) assert.ok(text.includes(kept), kept);
  assert.ok(text.includes('Not shown, integration not loaded here: Flexit Nordic (BACnet); KNX; UniFi Protect; Z-Wave JS.'));
  assert.ok(text.includes('## Integrations removed in 2026.9') && text.includes('**VLC** has been removed'));
  assert.ok(!/\{%/.test(text), 'Liquid tags are gone');
  assert.ok(text.includes('The following integrations are no longer available'), '{% term "integration" "integrations" %} → integrations');
  // patch lines of loaded integrations or of none; attribution and link-reference lines gone
  assert.ok(text.includes('- Log the entity ID in the MQTT group member update message ([mqtt docs])'));
  assert.ok(text.includes('- Purge unreachable deleted devices on device registry load\n'));
  assert.ok(!text.includes('EnergyZero'), 'energyzero is not loaded');
  assert.ok(!/\[@|^\[#\d+\]:/m.test(text));
  assert.equal(s.release_notes_truncated, false);
  assert.deepEqual(s.release_notes_missing, []);
  assert.equal(out._dataComplete, true);
  assert.ok(text.length < 4000, String(text.length));
  assert.match(s.release_notes_note, /filtered to the integrations loaded on this system/);
});

test('core: every part names its source, so the validator can verify what the model cites', async () => {
  const { s } = await core('2026.8.3', '2026.9.4');
  assert.deepEqual(s.release_notes_versions.map(v => [v.version, v.url]), [
    ['2026.9.0', 'https://www.home-assistant.io/blog/2026/09/02/release-20269/'],
    ['2026.9.4', 'https://github.com/home-assistant/core/releases/tag/2026.9.4'],
    ['2026.9.3', 'https://github.com/home-assistant/core/releases/tag/2026.9.3'],
    ['2026.9.2', 'https://github.com/home-assistant/core/releases/tag/2026.9.2'],
    ['2026.9.1', 'https://github.com/home-assistant/core/releases/tag/2026.9.1'],
  ]);
});

test('core, a patch in the same minor: only its filtered lines, no blog post', async () => {
  const { s, plan } = await core('2026.9.3', '2026.9.4');
  assert.equal(plan._blogPath, null);
  assert.equal(s.release_notes_text, '# 2026.9.4\n- Make HTTP security filter scan cost track request target length ([http docs])\n'
    + '- Log the entity ID in the MQTT group member update message ([mqtt docs])');
  assert.deepEqual(s.release_notes_missing, []);
  assert.equal(s.release_notes_truncated, false);
});

test('core, more than one minor crossed: the skipped minors are missing, the notes incomplete', async () => {
  const { s, out } = await core('2026.6.3', '2026.9.4');
  assert.deepEqual(s.release_notes_missing, [
    '2026.8: backward-incompatible changes not read — the update crosses more than one minor; install the minors in between by hand',
    '2026.7: backward-incompatible changes not read — the update crosses more than one minor; install the minors in between by hand',
  ]);
  assert.equal(s.release_notes_truncated, true, 'the hard rule notes_truncated keeps install away');
  assert.equal(out._dataComplete, false);
  // the patches of skipped minors are bug fixes: listed, not read, not missing; the later patch of the installed
  // minor was not skipped and says so
  assert.deepEqual(s.release_notes_versions.filter(v => v.part.startsWith('left out')).map(v => `${v.version} ${v.part}`), [
    '2026.8.3 left out: bug fixes of a skipped minor', '2026.8.2 left out: bug fixes of a skipped minor',
    '2026.8.1 left out: bug fixes of a skipped minor', '2026.7.4 left out: bug fixes of a skipped minor',
    '2026.7.3 left out: bug fixes of a skipped minor', '2026.7.2 left out: bug fixes of a skipped minor',
    '2026.7.1 left out: bug fixes of a skipped minor', '2026.6.4 left out: bug fixes of the installed minor']);
});

test('core, one minor crossed from an older patch: the later patches of the installed minor are not a skipped minor', async () => {
  const { s } = await core('2026.8.1', '2026.9.4');
  assert.deepEqual(s.release_notes_versions.filter(v => v.part.startsWith('left out')).map(v => `${v.version} ${v.part}`),
    ['2026.8.3 left out: bug fixes of the installed minor', '2026.8.2 left out: bug fixes of the installed minor']);
  assert.deepEqual(s.release_notes_missing, []);
  assert.match(s.release_notes_note, /Later patch releases of the installed minor and patch releases of a skipped minor/);
});

test('core: the blog post missing or not parsable leaves the notes incomplete', async () => {
  const missing = '2026.9: backward-incompatible changes of the release blog post not read';
  for (const blog of [httpError('404 Not Found'), { data: BLOG.replace('## Backward-incompatible changes', '## Breaking') },
    { data: BLOG.replace(/\{% details/g, '{% note') }, { data: BLOG.replace('title: "2026.9:', 'title: "2026.8:') }]) {
    const { s } = await core('2026.8.3', '2026.9.4', { blog });
    assert.deepEqual(s.release_notes_missing, [missing]);
    assert.equal(s.release_notes_truncated, true);
    assert.ok(s.release_notes_text.startsWith('# 2026.9.4'), 'the patch notes are still there');
  }
});

test('core: the release list unreadable — the target\'s filtered notes, marked incomplete', async () => {
  const { s, out } = await core('2026.9.3', '2026.9.4', { releases: httpError('502 Bad Gateway') });
  assert.ok(s.release_notes_text.includes('([mqtt docs])'));
  assert.ok(!s.release_notes_text.includes('[#'));
  assert.deepEqual(s.release_notes_missing, ['the release list could not be read: skipped releases and the blog post were not checked']);
  assert.equal(s.release_notes_truncated, true);
  assert.equal(out._dataComplete, false);
});

test('core: a full list that no longer reaches the installed version is incomplete', async () => {
  const recent = CORE.filter(r => !/^2026\.[1-6]\./.test(r.tag_name));
  const padded = [...recent, ...Array.from({ length: 100 - recent.length }, (_, i) => ({ tag_name: `2026.7.0b${50 + i}`, prerelease: true }))];
  const { s } = await core('2026.6.3', '2026.7.1', { releases: list(padded) });
  assert.ok(s.release_notes_missing.includes('releases before 2026.7.0 are not in the list'), JSON.stringify(s.release_notes_missing));
});

test('core without loaded_components: nothing is filtered', async () => {
  const { s } = await core('2026.8.3', '2026.9.4', { components: null });
  assert.ok(s.release_notes_text.includes('## KNX'));
  assert.ok(s.release_notes_text.includes('EnergyZero'));
  assert.ok(!s.release_notes_text.includes('Not shown'));
});

// ── add-ons ─────────────────────────────────────────────────────────────────

async function npm(installed, target, releases = list(NPM)) {
  const r = { ...row({ EntityId: 'update.nginx_proxy_manager_update', InstalledVersion: installed, TargetVersion: target, SemverDelta: 'major' }),
    _repo: 'hassio-addons/app-nginx-proxy-manager', _repoSource: 'addon_info' };
  const refs = {
    'Code: resolve repo': [r],
    'HTTP GET: GitHub release': [httpError()],
    'HTTP GET: GitHub release v-tag': [NPM.find(x => x.tag_name === `v${target}`)],
    'HTTP GET: GitHub releases': [releases],
    'Code: find blog post': [{ _blogMinor: null, _blogUrl: null, _blogPath: null }],
    'HTTP GET: HA blog post': [httpError('Invalid URL')],
    'HTTP GET: GitHub repo meta': [ghRepo({ full_name: 'hassio-addons/app-nginx-proxy-manager' })],
    'HTTP GET: GitHub search issues': [ghSearch([])],
  };
  return runCode({ workflow: WF, node: 'Code: build signals', input: [{}], refs }).then(x => x.items[0]);
}

test('add-on across majors: every skipped release, newest first, a long one from its beginning', async () => {
  const out = await npm('2.1.0', '4.0.3');
  const s = out._signals;
  assert.deepEqual(s.release_notes_text.match(/^# .+$/gm),
    ['# Release v4.0.3', '# Release v4.0.2', '# Release v4.0.1', '# Release v4.0.0', '# Release v3.0.0']);
  assert.ok(s.release_notes_text.includes('## 🚨 Breaking changes'), 'the v3.0.0 breaking changes are at its beginning');
  assert.match(s.release_notes_text, /… \(cut here; full notes: https:\/\/github\.com\/hassio-addons\/app-nginx-proxy-manager\/releases\/tag\/v3\.0\.0\)$/);
  assert.deepEqual(s.release_notes_versions.map(v => `${v.version} ${v.part}`),
    ['v4.0.3 notes', 'v4.0.2 notes', 'v4.0.1 notes', 'v4.0.0 notes', 'v3.0.0 notes, beginning only']);
  assert.equal(s.release_notes_truncated, false, 'the target is whole');
  assert.deepEqual(s.release_notes_missing, []);
  assert.equal(out._dataComplete, true);
  assert.match(s.release_notes_note, /newest first/);
});

test('add-on patch with nothing skipped: the target\'s notes as before, no headers', async () => {
  const s = (await npm('4.0.2', '4.0.3'))._signals;
  assert.equal(s.release_notes_text, NPM.find(x => x.tag_name === 'v4.0.3').body.replace(/\r\n/g, '\n').trim(), 'line ends normalised');
  assert.equal(s.release_notes_note, null);
});

test('add-on: the release list unreadable — target only, incomplete, no shortcut', async () => {
  const out = await npm('4.0.2', '4.0.3', httpError('502 Bad Gateway'));
  assert.deepEqual(out._signals.release_notes_missing, ['the release list could not be read: skipped releases were not checked']);
  assert.equal(out._dataComplete, false);
  assert.equal(out._shortcut, false);
});

test('add-on: prereleases and drafts in the range are not read', async () => {
  const withPre = [ghRelease({ tag_name: 'v0.22.2' }), ghRelease({ tag_name: 'v0.22.2-beta.1', prerelease: true, body: 'BETA' }),
    ghRelease({ tag_name: 'v0.22.1b3', body: 'BETA' }), ghRelease({ tag_name: 'v0.22.1', body: '- One fix\n' }),
    ghRelease({ tag_name: 'v0.22.0', body: 'installed' })];
  const r = { ...row(), _repo: 'hassio-addons/addon-glances', _repoSource: 'addon_info', _addonStage: 'stable', _addonDetached: false };
  const out = await runCode({ workflow: WF, node: 'Code: build signals', input: [{}], refs: {
    'Code: resolve repo': [r], 'HTTP GET: GitHub release v-tag': [ghRelease()], 'HTTP GET: GitHub releases': [ghReleases(withPre)],
    'HTTP GET: GitHub repo meta': [ghRepo()], 'HTTP GET: GitHub search issues': [ghSearch([])] } }).then(x => x.items[0]);
  const s = out._signals;
  assert.deepEqual(s.release_notes_versions.map(v => v.version), ['v0.22.2', 'v0.22.1']);
  assert.ok(!s.release_notes_text.includes('BETA'));
  assert.ok(!s.release_notes_text.includes('installed'));
  assert.equal(out._shortcut, true, 'a clean patch that skipped a patch, with both notes read');
});

test('versions: a packaging revision is newer, not a prerelease', async () => {
  const z = [ghRelease({ tag_name: 'v2.14.1-2', body: 'second build' }), ghRelease({ tag_name: 'v2.14.1-1', body: 'first build' })];
  const r = { ...row({ EntityId: 'update.zigbee2mqtt_update', InstalledVersion: '2.14.1-1', TargetVersion: '2.14.1-2' }),
    _repo: 'zigbee2mqtt/hassio-zigbee2mqtt', _repoSource: 'addon_info' };
  const s = (await runCode({ workflow: WF, node: 'Code: build signals', input: [{}], refs: {
    'Code: resolve repo': [r], 'HTTP GET: GitHub release v-tag': [z[0]], 'HTTP GET: GitHub releases': [ghReleases(z)],
    'HTTP GET: GitHub repo meta': [ghRepo()], 'HTTP GET: GitHub search issues': [ghSearch([])] } })).items[0]._signals;
  assert.equal(s.release_notes_text, 'second build');
  assert.deepEqual(s.release_notes_missing, []);
});
