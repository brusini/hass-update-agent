'use strict';
// Detectors of explicit failures in Code: validate verdict. They only lower a verdict: a flagged answer
// loses auto-install and high confidence, every finding becomes a correction.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, verdict, loopRow, coreRow, signals } = require('./fixtures');

const call = (tool, query, urls = [], results = urls.length) => ({
  action: { tool, toolInput: { query }, log: '' },
  observation: JSON.stringify(urls.map((u, i) => ({ title: `t${i}`, html_url: u, state: 'open', number: i }))),
  _results: results,
});

function validate(v, loop = loopRow(), steps = []) {
  return runCode({
    workflow: WF, node: 'Code: validate verdict',
    input: [{ output: v, intermediateSteps: steps }], refs: { 'Loop: per row': [loop] },
  }).then(r => r.items[0]._verdict);
}

const RELEASE = 'https://github.com/hassio-addons/addon-glances/releases/tag/v0.22.2';

// ── clean baseline ──────────────────────────────────────────────────────────

test('clean verdict: no findings, auto-install stays allowed', async () => {
  const v = await validate(verdict());
  assert.deepEqual(v._toolMisuse, []);
  assert.deepEqual(v._unverifiedSources, []);
  assert.deepEqual(v._ruleViolations, []);
  assert.equal(v.autoAllowed, true);
});

test('bail verdict carries empty detector fields', async () => {
  const v = await validate(verdict({ verdict: 'manual' }));
  assert.equal(v._valid, false);
  assert.deepEqual([v._toolMisuse, v._unverifiedSources, v._ruleViolations], [[], [], []]);
});

// ── 1. tool searches outside the allowed repositories ───────────────────────

test('searches without repo: or in the wrong repository are flagged', async () => {
  const loop = loopRow({}, { upstream_repos: ['nicolargo/glances'] });
  const v = await validate(verdict(), loop, [
    call('github_search_issues', 'crash on start'),
    call('github_search_issues', 'repo:someone/other crash'),
    call('github_search_upstream', 'repo:hassio-addons/addon-glances regression'),
    call('github_search_upstream', 'repo:NicolarGo/Glances "4.3.1"'),
    call('github_search_issues', 'repo:Hassio-Addons/Addon-Glances crash'),
  ]);
  assert.deepEqual(v._toolMisuse.map(m => m.problem),
    ['no repo: qualifier', 'not the repository of this update', 'not in upstream_repos']);
  assert.equal(v.autoAllowed, false);
  assert.ok(v._adjusted.some(a => a.startsWith('Tool searches outside the allowed repositories')));
});

// §8 item 95: the queries name an allowed repository first, then leave it through a parenthesis. Before, only the
// query was read: no misuse, the foreign issues counted as verified sources and auto-install stayed on. Now the
// repositories of the results give the escape away, whichever way the query took.
test('a search that left its repository is misuse: the repository of every result counts', async () => {
  const random = 'https://github.com/random/project/issues/1';
  const other = 'https://github.com/someone/other/issues/9';
  const loop = loopRow({}, { upstream_repos: ['nicolargo/glances'] });
  const v = await validate(verdict({ sources: [RELEASE, random, other] }), loop, [
    call('github_search_issues', 'repo:hassio-addons/addon-glances crash) OR (mqtt', [random]),
    call('github_search_issues', 'repo:hassio-addons/addon-glances crash) OR (repo:someone/other mqtt', [other]),
    call('github_search_upstream', 'repo:nicolargo/glances crash) OR (repo:someone/other mqtt', [other]),
  ]);
  assert.deepEqual(v._toolMisuse.map(m => [m.tool, m.problem]), [
    ['github_search_issues', 'results from another repository'],
    ['github_search_issues', 'results from another repository'],
    ['github_search_upstream', 'results from another repository'],
  ]);
  assert.deepEqual(v._unverifiedSources, [random, other]);
  assert.deepEqual(v.sources, [RELEASE]);
  assert.ok(v._ruleViolations.includes('upstream_not_checked'), 'a misused upstream search checks nothing');
  assert.equal(v.autoAllowed, false);
});

test('one foreign issue among the results is enough; a result without a link is no finding', async () => {
  const own = 'https://github.com/hassio-addons/addon-glances/issues/5';
  const mixed = await validate(verdict({ sources: [RELEASE, own] }), loopRow(), [
    call('github_search_issues', 'repo:hassio-addons/addon-glances crash', [own, 'https://github.com/random/project/issues/1']),
  ]);
  assert.deepEqual(mixed._toolMisuse.map(m => m.problem), ['results from another repository']);
  assert.deepEqual(mixed._unverifiedSources, [own]);
  const noLink = await validate(verdict({ sources: [RELEASE, own] }), loopRow(), [{
    action: { tool: 'github_search_issues', toolInput: { query: 'repo:hassio-addons/addon-glances crash' } },
    observation: JSON.stringify([{ title: 'no link', state: 'open', number: 3 }, 'a bare string',
      { title: 'own', html_url: own, state: 'open', number: 5 }]),
  }]);
  assert.deepEqual(noLink._toolMisuse, []);
  assert.deepEqual(noLink._unverifiedSources, []);
  assert.equal(noLink.autoAllowed, true);
});

// PR #1 review, finding 1: the tool node searches the first repo: only (it drops further ones; one it keeps, such as
// -repo:, only narrows the search), so a second repo: in the query is no finding.
test('a second repo: or a -repo: in the query is no misuse: the search ran in the first repository', async () => {
  const own = 'https://github.com/hassio-addons/addon-glances/issues/5';
  const loop = loopRow({}, { upstream_repos: ['nicolargo/glances'] });
  const upstreamCall = call('github_search_upstream', 'repo:nicolargo/glances "4.3.1"', ['https://github.com/nicolargo/glances/issues/1']);
  for (const query of ['repo:hassio-addons/addon-glances crash repo:nicolargo/glances',
    'repo:hassio-addons/addon-glances crash -repo:other/x']) {
    const v = await validate(verdict({ sources: [RELEASE, own] }), loop, [call('github_search_issues', query, [own]), upstreamCall]);
    assert.deepEqual(v._toolMisuse, [], query);
    assert.deepEqual(v._unverifiedSources, [], query);
    assert.equal(v.autoAllowed, true, query);
  }
});

// PR #1 review, finding 4: only a list of issues is a result; links in an error or a text answer verify nothing.
test('links in a text or error answer of a search verify no source', async () => {
  const link = 'https://github.com/hassio-addons/addon-glances/issues/12';
  const v = await validate(verdict({ sources: [RELEASE, link] }), loopRow(), [
    call('github_search_issues', 'repo:hassio-addons/addon-glances crash', []),
    { action: { tool: 'github_search_issues', toolInput: { query: 'repo:hassio-addons/addon-glances x' } },
      observation: `There was an error: see ${link}` },
    { action: { tool: 'github_search_issues', toolInput: { query: 'repo:hassio-addons/addon-glances y' } },
      observation: JSON.stringify([{ error: `Bad request, see ${link}` }]) },
  ]);
  assert.deepEqual(v._unverifiedSources, [link]);
  assert.deepEqual(v.sources, [RELEASE]);
});

// PR #1 review, finding 2: a call GitHub refused (422 for an unpaired quote or an old repository name) read nothing.
test('an upstream search that got no answer does not count as checking the upstream', async () => {
  const loop = loopRow({}, { upstream_repos: ['nicolargo/glances'] });
  const failed = { action: { tool: 'github_search_upstream', toolInput: { query: 'repo:nicolargo/glances "4.3.1' } },
    observation: JSON.stringify([{ error: 'Validation Failed' }]) };
  const v = await validate(verdict(), loop, [failed]);
  assert.ok(v._ruleViolations.includes('upstream_not_checked'));
  assert.equal(v.autoAllowed, false);
  const empty = await validate(verdict(), loop, [failed, call('github_search_upstream', 'repo:nicolargo/glances "4.3.1"', [])]);
  assert.deepEqual(empty._ruleViolations, [], 'a search that found nothing did check');
  assert.equal(empty.autoAllowed, true);
});

test('results from the allowed repositories are no misuse: old and new name, upstream, any case', async () => {
  const issue = 'https://github.com/Hassio-Addons/App-Glances/issues/5';
  const upstreamIssue = 'https://github.com/NicolarGo/glances/issues/7';
  const loop = loopRow({}, { repo: 'hassio-addons/app-glances', upstream_repos: ['nicolargo/glances'] });
  const v = await validate(verdict({ sources: [RELEASE, issue, upstreamIssue] }), loop, [
    call('github_search_issues', 'repo:hassio-addons/addon-glances crash', [issue]),
    call('github_search_issues', 'repo:hassio-addons/app-glances crash repo:hassio-addons/addon-glances', [issue]),
    call('github_search_upstream', 'repo:nicolargo/glances "4.3.1"', [upstreamIssue]),
  ]);
  assert.deepEqual(v._toolMisuse, []);
  assert.deepEqual(v._unverifiedSources, []);
  assert.deepEqual(v._foreignRepo, []);
  assert.equal(v.autoAllowed, true);
});

// PR #1 review, finding 5: the pages of GitHub itself are no repository, foreign or not. Release notes of the
// community add-ons credit `renovate[bot]` with a link to github.com/apps/renovate.
test('a page of GitHub, a full stop or .git after a link: no unrelated repository', async () => {
  const pages = ['https://github.com/apps/renovate', 'https://github.com/orgs/hassio-addons/discussions/12',
    'https://github.com/advisories/GHSA-xxxx-yyyy-zzzz', 'https://github.com/users/frenck/projects/1',
    'https://github.com/hassio-addons/addon-glances.git', 'https://github.com/hassio-addons/addon-glances.'];
  const v = await validate(verdict({ sources: [RELEASE, ...pages] }),
    loopRow({}, { release_notes_text: pages.join('\n') }));
  assert.deepEqual(v._foreignRepo, []);
  assert.deepEqual(v._unverifiedSources, []);
  assert.equal(v.autoAllowed, true);
});

test('a verified source from an unrelated repository turns auto-install off', async () => {
  const foreign = 'https://github.com/someone/other/issues/3';
  const v = await validate(verdict({ sources: [RELEASE, foreign] }),
    loopRow({}, { release_notes_text: `Fixed the crash reported in ${foreign}` }));
  assert.deepEqual(v._unverifiedSources, []);
  assert.deepEqual(v._foreignRepo, [foreign]);
  assert.deepEqual(v.sources, [RELEASE, foreign]);
  assert.equal(v.confidence, 'high', 'a correction, not a lower confidence');
  assert.equal(v.autoAllowed, false);
});

test('results of a misused search do not verify a source', async () => {
  const foreign = 'https://github.com/someone/other/issues/9';
  const v = await validate(verdict({ sources: [RELEASE, foreign] }), loopRow(), [
    call('github_search_issues', 'repo:someone/other crash', [foreign]),
  ]);
  assert.deepEqual(v._unverifiedSources, [foreign]);
  assert.deepEqual(v.sources, [RELEASE]);
});

// ── 2. sources neither in the input nor in tool results ─────────────────────

test('a source returned by an allowed search is verified', async () => {
  const issue = 'https://github.com/hassio-addons/addon-glances/issues/77';
  const v = await validate(verdict({ sources: [RELEASE, issue] }), loopRow(), [
    call('github_search_issues', 'repo:hassio-addons/addon-glances crash', [issue]),
  ]);
  assert.deepEqual(v._unverifiedSources, []);
  assert.equal(v.sources.length, 2);
  assert.equal(v.autoAllowed, true);
});

test('links inside release notes and issue titles count; case, slash and fragment are ignored', async () => {
  const loop = loopRow({}, {
    release_notes_text: 'Updated [Glances](https://github.com/nicolargo/glances/releases/tag/v4.3.1).',
    issue_titles: [{ title: 'x', url: 'https://github.com/hassio-addons/addon-glances/issues/5' }],
    upstream_repos: ['nicolargo/glances'],
  });
  const v = await validate(verdict({ verdict: 'wait', sources: [
    'https://GitHub.com/nicolargo/glances/releases/tag/v4.3.1/',
    'https://github.com/hassio-addons/addon-glances/issues/5#issuecomment-1',
    'https://github.com/nicolargo/glances',
  ] }), loop);
  assert.deepEqual(v._unverifiedSources, []);
});

test('an invented source is removed and recorded', async () => {
  const invented = 'https://github.com/hassio-addons/addon-glances/issues/999999';
  const v = await validate(verdict({ sources: [RELEASE, invented] }));
  assert.deepEqual(v._unverifiedSources, [invented]);
  assert.deepEqual(v.sources, [RELEASE]);
  assert.equal(v.autoAllowed, false);
  assert.ok(v._adjusted.some(a => a.includes(invented)));
});

test('install resting only on invented sources becomes wait/low', async () => {
  const v = await validate(verdict({ sources: ['https://github.com/hassio-addons/addon-glances/issues/424242'] }));
  assert.equal(v.verdict, 'wait');
  assert.equal(v.confidence, 'low');
  assert.deepEqual(v.sources, []);
  assert.ok(v._adjusted.some(a => /No verified sources left/.test(a)));
});

// ── 3. verdict against the hard rules of the prompt ─────────────────────────

test('install on an add-on that is not healthy is flagged, confidence capped at medium', async () => {
  const cases = {
    addon_not_started: { addon_state: 'error' },
    addon_not_stable: { addon_stage: 'experimental' },
    addon_detached: { addon_detached: true },
    repo_inactive: { repo_active: false },
    release_not_found: { release_found: false },
    repo_unknown: { repo: null },
  };
  for (const [code, over] of Object.entries(cases)) {
    const v = await validate(verdict(), loopRow({}, over));
    assert.ok(v._ruleViolations.includes(code), code);
    assert.equal(v.confidence, 'medium', code);
    assert.equal(v.autoAllowed, false, code);
    assert.equal(v.verdict, 'install', `${code}: the verdict itself is kept`);
  }
});

test('the same facts with a wait verdict are not violations', async () => {
  const v = await validate(verdict({ verdict: 'wait' }), loopRow({}, { addon_state: 'error' }));
  assert.deepEqual(v._ruleViolations, []);
});

test('core install on truncated notes is flagged', async () => {
  const loop = { ...coreRow(), _signals: signals({
    update_class: 'core', repo: 'home-assistant/core', repo_requested: 'home-assistant/core',
    addon_state: null, addon_stage: null, addon_detached: null,
    release_notes_url: 'https://github.com/home-assistant/core/releases/tag/2026.9.2', release_notes_truncated: true,
    loaded_components: ['mqtt'],
  }) };
  const v = await validate(verdict({ sources: ['https://github.com/home-assistant/core/releases/tag/2026.9.2'] }), loop);
  assert.deepEqual(v._ruleViolations, ['notes_truncated']);
});

test('install on a wrapper without checking its upstream is flagged; checking it clears the flag', async () => {
  const loop = loopRow({}, { upstream_repos: ['Koenkk/zigbee2mqtt'] });
  const unchecked = await validate(verdict(), loop);
  assert.ok(unchecked._ruleViolations.includes('upstream_not_checked'));
  const checked = await validate(verdict(), loop, [call('github_search_upstream', 'repo:koenkk/zigbee2mqtt "2.14.1"')]);
  assert.deepEqual(checked._ruleViolations, []);
});

test('bundled product bump without a reachable upstream caps high confidence; CI action bumps do not', async () => {
  const bump = loopRow({}, { release_notes_text: '- ⬆️ Update glances to v4.3.1 @renovate (#290)' });
  const v = await validate(verdict(), bump);
  assert.deepEqual(v._ruleViolations, ['bundled_bump_unverified']);
  assert.equal(v.confidence, 'medium');

  const ci = loopRow({}, { release_notes_text: '- ⬆️ Update release-drafter/release-drafter action to v7.2.1 (#288)' });
  assert.deepEqual((await validate(verdict(), ci))._ruleViolations, []);

  const medium = await validate(verdict({ confidence: 'medium' }), bump);
  assert.deepEqual(medium._ruleViolations, []);
});

// ── replay of a real verdict ────────────────────────────────────────────────

test('live run 2971, plex 4.1.0 → 4.1.1: install/high on an unverifiable plexmediaserver bump is caught', async () => {
  // Signals and verdict as logged in HassVerdicts (row 1); release notes shortened to their relevant lines.
  const plex = {
    id: 2925, EntityId: 'update.plex_media_server_update', UpdateClass: 'addon',
    _signals: {
      entity_id: 'update.plex_media_server_update', update_class: 'addon', semver_delta: 'patch',
      addon_info_ok: true, addon_url: 'https://github.com/hassio-addons/app-plex', addon_stage: 'stable',
      addon_state: 'started', addon_detached: false, addon_auto_update: false,
      repo: 'hassio-addons/app-plex', repo_requested: 'hassio-addons/app-plex', repo_source: 'addon_info',
      upstream_repos: [], release_found: true, release_tag: 'v4.1.1',
      release_notes_url: 'https://github.com/hassio-addons/app-plex/releases/tag/v4.1.1',
      release_notes_text: [
        '## 🧰 Maintenance',
        '- 🔨 Repository maintenance: workflows v3, badge cleanup @frenck (#299)',
        '- ⬆️ Update release-drafter/release-drafter action to v7.2.1 @[renovate[bot]](https://github.com/apps/renovate) (#288)',
        '- ⬆️ Update plexmediaserver to v1.43.2.10687-563d026ea @[renovate[bot]](https://github.com/apps/renovate) (#290)',
        '- ⬆️ Update plexmediaserver to v1.43.3.10896-cb3ebc72d @[renovate[bot]](https://github.com/apps/renovate) (#297)',
      ].join('\r\n'),
      release_notes_truncated: false, repo_found: true, repo_active: true, repo_has_issues: true,
      issue_search_ok: true, post_release_issues: 1,
      issue_titles: [{ title: 'Preferred network interface only shows Docker bridge', state: 'closed',
        url: 'https://github.com/hassio-addons/app-plex/issues/304', created_at: '2026-09-07T16:08:28Z' }],
      loaded_components: null,
    },
  };
  const v = await validate(verdict({
    verdict: 'install', confidence: 'high', risk: 'low',
    blocker: 'A patch release with a routine plexmediaserver update and repository maintenance',
    sources: ['https://github.com/hassio-addons/app-plex/releases/tag/v4.1.1',
      'https://github.com/hassio-addons/app-plex/issues/304'],
  }), plex);
  assert.deepEqual(v._ruleViolations, ['bundled_bump_unverified']);
  assert.deepEqual(v._unverifiedSources, []);
  assert.equal(v.confidence, 'medium');
  assert.equal(v.autoAllowed, false);
});

// ── notes from an add-on CHANGELOG.md (history §8 item 34) ──────────────────

test('changelog notes: citing CHANGELOG.md is a verified source, and install breaks no rule', async () => {
  const CLOG = 'https://github.com/home-assistant/addons/blob/master/mosquitto/CHANGELOG.md';
  const loop = loopRow({ EntityId: 'update.mosquitto_broker_update' }, {
    repo: 'home-assistant/addons', repo_requested: 'home-assistant/addons',
    release_found: true, release_source: 'changelog', release_notes_url: CLOG,
    release_notes_text: '## 7.1.1\n\n- Fix nil pointer dereference panic in go-auth ttlcache ACL check',
  });
  const v = await validate(verdict({ sources: [CLOG] }), loop);
  assert.deepEqual(v._unverifiedSources, []);
  assert.deepEqual(v._ruleViolations, []);
  assert.deepEqual(v.sources, [CLOG]);
});
