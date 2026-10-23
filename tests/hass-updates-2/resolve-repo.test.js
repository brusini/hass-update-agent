'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, row, coreRow, hacsRow, addonInfo, httpError } = require('./fixtures');

// Input of the node is the HTTP response of 'HTTP GET: Supervisor addon info'; the row comes from 'Code: check entity'.
function resolve(checked, info) {
  const refs = { 'Code: check entity': [checked] };
  if (info !== undefined) refs['HTTP GET: Supervisor addon info'] = [info];
  return runCode({ workflow: WF, node: 'Code: resolve repo', input: [info ?? {}], refs }).then(r => r.items[0]);
}

test('system classes use fixed repositories', async () => {
  for (const [cls, repo] of [['core', 'home-assistant/core'], ['os', 'home-assistant/operating-system'],
    ['supervisor', 'home-assistant/supervisor']]) {
    const out = await resolve(coreRow({ UpdateClass: cls }), httpError());
    assert.equal(out._repo, repo, cls);
    assert.equal(out._repoSource, 'static');
    assert.equal(out._addonInfoOk, false);
  }
});

test('add-on repository and facts come from Supervisor', async () => {
  const out = await resolve(row(), addonInfo({ state: 'error', auto_update: true }));
  assert.equal(out._repo, 'hassio-addons/addon-glances');
  assert.equal(out._repoSource, 'addon_info');
  assert.equal(out._addonInfoOk, true);
  assert.equal(out._addonState, 'error');
  assert.equal(out._addonStage, 'stable');
  assert.equal(out._addonDetached, false);
  assert.equal(out._addonAutoUpdate, true);
});

test('.git suffix is stripped, non-GitHub URLs give no repository', async () => {
  const git = await resolve(row(), addonInfo({ url: 'https://github.com/foo/bar.git' }));
  assert.equal(git._repo, 'foo/bar');
  const gitlab = await resolve(row(), addonInfo({ url: 'https://gitlab.com/foo/bar' }));
  assert.equal(gitlab._repo, null);
  assert.equal(gitlab._repoSource, 'none');
});

test('failed Supervisor call falls back to the release URL', async () => {
  const out = await resolve({ ...row(), _releaseUrl: 'https://github.com/hassio-addons/addon-glances/releases/tag/v0.22.2' },
    httpError('403 Forbidden'));
  assert.equal(out._repo, 'hassio-addons/addon-glances');
  assert.equal(out._repoSource, 'release_url');
  assert.equal(out._addonInfoOk, false);
  assert.equal(out._addonState, null);
});

test('HACS repository comes from the release URL, since its Slug is empty (history §8 item 8)', async () => {
  const h = hacsRow();
  const out = await resolve({ ...h, _releaseUrl: h.ReleaseUrl }, httpError());
  assert.equal(out._repo, 'RomRider/apexcharts-card');
  assert.equal(out._repoSource, 'release_url');
});

test('a Slug of the form owner/repo is used directly', async () => {
  const out = await resolve(hacsRow({ Slug: 'RomRider/apexcharts-card' }), httpError());
  assert.equal(out._repoSource, 'slug');
});

test('no Supervisor data at all and no URL leaves the repository unknown', async () => {
  const out = await resolve({ ...row(), _releaseUrl: '' });
  assert.equal(out._repo, null);
  assert.equal(out._repoSource, 'none');
  assert.equal(out._addonInfoOk, false);
  assert.equal(out._addonPath, null);
  assert.equal(out._addonRef, null);
});

// ── add-ons in a folder of a larger repository (history §8 item 34) ──────────

test('an add-on in a folder of a larger repository gets its branch and folder', async () => {
  const mosquitto = await resolve(row({ Slug: 'core_mosquitto' }),
    addonInfo({ url: 'https://github.com/home-assistant/addons/tree/master/mosquitto' }));
  assert.equal(mosquitto._repo, 'home-assistant/addons');
  assert.equal(mosquitto._addonRef, 'master');
  assert.equal(mosquitto._addonPath, 'mosquitto');
  const nested = await resolve(row(), addonInfo({ url: 'https://github.com/alexbelgium/hassio-addons/tree/main/addons/sabnzbd/' }));
  assert.equal(nested._addonRef, 'main');
  assert.equal(nested._addonPath, 'addons/sabnzbd');
});

test('an add-on with its own repository, or a repository not from Supervisor, has no folder', async () => {
  const own = await resolve(row(), addonInfo());
  assert.equal(own._addonPath, null);
  assert.equal(own._addonRef, null);
  const tree = await resolve(row(), addonInfo({ url: 'https://github.com/foo/bar/tree/main' }));
  assert.equal(tree._addonPath, null, 'a branch without a folder is the repository itself');
  const core = await resolve(coreRow(), httpError());
  assert.equal(core._addonPath, null);
});
