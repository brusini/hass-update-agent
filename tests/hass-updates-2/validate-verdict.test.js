'use strict';
// Code: validate verdict against mocked agent outputs. No model is called: every "model answer" here is a
// fixture, including the broken shapes seen in real runs (wrapper level, JSON string, agent error).
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, verdict, agentOutput, loopRow, coreRow } = require('./fixtures');

function validate(agent, loop = loopRow()) {
  return runCode({ workflow: WF, node: 'Code: validate verdict', input: [agent], refs: { 'Loop: per row': [loop] } })
    .then(r => r.items[0]);
}

// A bailed verdict carries the code no_verdict and the reason; Code: format telegram words it.
const bailed = (v) => v._valid === false && v.verdict === 'wait' && v.confidence === 'low' && v.risk === 'high'
  && v.autoAllowed === false && v.blocker === null && v._fallback === 'no_verdict' && Boolean(v._fallbackReason)
  && v.manual_steps.length === 0 && v._languageDrift === null;

// ── accepted answers ────────────────────────────────────────────────────────

test('clean install/high for an add-on is auto-allowed', async () => {
  const out = await validate(agentOutput());
  const v = out._verdict;
  assert.equal(v._valid, true);
  assert.equal(v.verdict, 'install');
  assert.equal(v.autoAllowed, true);
  assert.deepEqual(v._adjusted, []);
  assert.equal(out.id, 2946);
  assert.ok(v._analyzedAt);
});

test('auto-install is for add-ons only, never for n8n, never below high confidence', async () => {
  const core = await validate(agentOutput(), { ...coreRow(), _signals: { repo: 'home-assistant/core' } });
  assert.equal(core._verdict.autoAllowed, false);
  const n8n = await validate(agentOutput(), loopRow({ EntityId: 'update.n8n_update' }));
  assert.equal(n8n._verdict.autoAllowed, false);
  const medium = await validate(agentOutput(verdict({ confidence: 'medium' })));
  assert.equal(medium._verdict.autoAllowed, false);
});

test('an extra output wrapper level is stripped', async () => {
  const out = await validate({ output: { output: verdict() } });
  assert.equal(out._verdict._valid, true);
  assert.equal(out._verdict.verdict, 'install');
});

test('output as a JSON string is parsed', async () => {
  const out = await validate({ output: JSON.stringify(verdict({ verdict: 'wait' })) });
  assert.equal(out._verdict._valid, true);
  assert.equal(out._verdict.verdict, 'wait');
});

// ── unusable answers degrade to wait ────────────────────────────────────────

test('agent error degrades to wait/low/high', async () => {
  const out = await validate({ error: 'Max iterations (10) reached' });
  assert.ok(bailed(out._verdict));
  assert.match(out._verdict._fallbackReason, /Agent node failed: Max iterations/);
});

test('output that is not JSON degrades', async () => {
  const out = await validate({ output: 'I think you should install it.' });
  assert.ok(bailed(out._verdict));
  assert.match(out._verdict.reasons[0], /not valid JSON/);
});

test('values outside the enums degrade', async () => {
  for (const bad of [{ verdict: 'manual' }, { confidence: 'very high' }, { risk: 'none' }]) {
    const out = await validate(agentOutput(verdict(bad)));
    assert.ok(bailed(out._verdict), JSON.stringify(bad));
  }
});

test('no usable object degrades', async () => {
  for (const agent of [{ output: [] }, { output: null }, {}]) {
    const out = await validate(agent);
    assert.equal(out._verdict._valid, false, JSON.stringify(agent));
  }
});

// ── corrections ─────────────────────────────────────────────────────────────

test('install without sources becomes wait/low', async () => {
  const out = await validate(agentOutput(verdict({ sources: [] })));
  const v = out._verdict;
  assert.equal(v.verdict, 'wait');
  assert.equal(v.confidence, 'low');
  assert.equal(v.autoAllowed, false);
  assert.ok(v._adjusted.some(a => /downgraded to "wait"/.test(a)));
});

test('high confidence without sources is lowered to medium', async () => {
  const out = await validate(agentOutput(verdict({ verdict: 'wait', sources: [] })));
  assert.equal(out._verdict.confidence, 'medium');
  assert.ok(out._verdict._adjusted.some(a => /confidence lowered/.test(a)));
});

test('sources are trimmed and de-duplicated', async () => {
  const url = 'https://github.com/hassio-addons/addon-glances/releases/tag/v0.22.2';
  const out = await validate(agentOutput(verdict({ sources: [url, ` ${url} `] })));
  assert.deepEqual(out._verdict.sources, [url]);
});

test('source from an unrelated repository is recorded; own and upstream repos are not', async () => {
  const out = await validate(agentOutput(verdict({ sources: [
    'https://github.com/Hassio-Addons/Addon-Glances/issues/1',
    'https://github.com/nicolargo/glances/issues/2',
    'https://github.com/someone/other-project/issues/3',
  ] })), loopRow({}, { upstream_repos: ['nicolargo/glances'] }));
  assert.deepEqual(out._verdict._foreignRepo, ['https://github.com/someone/other-project/issues/3']);
  assert.ok(out._verdict._adjusted.some(a => /unrelated repository/.test(a)));
});

test('off-domain label is independent of verification: a known off-domain link stays', async () => {
  const link = 'https://www.reddit.com/r/homeassistant/abc';
  const out = await validate(agentOutput(verdict({ sources: [
    'https://github.com/hassio-addons/addon-glances/releases/tag/v0.22.2', link,
  ] })), loopRow({}, { release_notes_text: `See ${link} for details` }));
  assert.deepEqual(out._verdict._offDomain, [link]);
  assert.equal(out._verdict.sources.length, 2);
  assert.deepEqual(out._verdict._adjusted, []);
});

// The Code node has no URL class: the host is read with a pattern (CLAUDE.md "Code node sandbox has no URL").
test('off-domain hosts: case, port and credentials do not hide the host', async () => {
  const foreign = ['https://user@forum.example.com:8443/t/1', 'http://Blog.Example.org/post'];
  const out = await validate(agentOutput(verdict({ sources: [
    'https://GitHub.com/hassio-addons/addon-glances/releases/tag/v0.22.2', 'https://www.home-assistant.io/blog/x/',
    ...foreign,
  ] })), loopRow({}, { release_notes_text: foreign.join(' ') }));
  assert.deepEqual(out._verdict._offDomain, foreign);
});

test('core: components not loaded on this system are dropped', async () => {
  const loop = { ...coreRow(), _signals: { repo: 'home-assistant/core', loaded_components: ['mqtt', 'zha'] } };
  const out = await validate(agentOutput(verdict({
    verdict: 'wait', sources: ['https://github.com/home-assistant/core/issues/178284'],
    affected_components: ['mqtt', 'zwave_js'],
  })), loop);
  assert.deepEqual(out._verdict.affected_components, ['mqtt']);
  assert.ok(out._verdict._adjusted.some(a => /zwave_js/.test(a)));
});

test('add-on: components pass unchecked, there is no component list (architecture §7)', async () => {
  const out = await validate(agentOutput(verdict({ affected_components: ['anything'] })));
  assert.deepEqual(out._verdict.affected_components, ['anything']);
});

test('an empty blocker becomes the code no_blocker; empty reasons are dropped', async () => {
  const out = await validate(agentOutput(verdict({ blocker: '  ', reasons: ['ok', '', 42, '  '] })));
  assert.equal(out._verdict.blocker, null);
  assert.equal(out._verdict._fallback, 'no_blocker');
  assert.equal((await validate(agentOutput()))._verdict._fallback, null);
  assert.deepEqual(out._verdict.reasons, ['ok']);
});

test('non-URL sources are dropped and recorded as a correction', async () => {
  const out = await validate(agentOutput(verdict({
    sources: ['https://github.com/hassio-addons/addon-glances/releases/tag/v0.22.2', 'release notes'],
  })));
  assert.equal(out._verdict.sources.length, 1);
  assert.deepEqual(out._verdict._adjusted, ['Sources that are not URLs, dropped: release notes']);
});

// ── auto-install matrix: model and deterministic shortcut must agree ────────

test('auto-install needs risk low, complete data, the shortcut and no Supervisor auto-update', async () => {
  const cases = {
    'risk medium': [verdict({ risk: 'medium' }), loopRow()],
    'risk high': [verdict({ risk: 'high' }), loopRow()],
    'no shortcut': [verdict(), loopRow({ _shortcut: false })],
    'incomplete data': [verdict(), loopRow({ _dataComplete: false })],
    'Supervisor auto-update on': [verdict(), loopRow({ AutoUpdate: true })],
  };
  for (const [name, [v, loop]] of Object.entries(cases)) {
    const out = await validate(agentOutput(v), loop);
    assert.equal(out._verdict.autoAllowed, false, name);
    assert.equal(out._verdict.verdict, 'install', `${name}: the verdict itself is untouched`);
  }
  const rowsBefore16_09 = await validate(agentOutput(), loopRow({ AutoUpdate: null }));
  assert.equal(rowsBefore16_09._verdict.autoAllowed, true);
});

// ── limits the prompt sets and the parser does not enforce ──────────────────

test('blocker is limited to 200 characters', async () => {
  const out = await validate(agentOutput(verdict({ blocker: 'é'.repeat(400) })));
  assert.equal(out._verdict.blocker.length, 200);
  assert.ok(out._verdict.blocker.endsWith('…'));
  assert.ok(out._verdict._adjusted.includes('Blocker longer than 200 characters, shortened.'));
});

test('at most 6 reasons', async () => {
  const out = await validate(agentOutput(verdict({ reasons: Array.from({ length: 9 }, (_, i) => `r${i}`) })));
  assert.deepEqual(out._verdict.reasons, ['r0', 'r1', 'r2', 'r3', 'r4', 'r5']);
  assert.ok(out._verdict._adjusted.includes('9 reasons given, only the first 6 kept.'));
});

// ── tool calls and agent error, for the verdict log ─────────────────────────

test('tool calls are extracted from intermediate steps', async () => {
  const { agentSteps } = require('./fixtures');
  const out = await validate({ ...agentOutput(), intermediateSteps: agentSteps() });
  const [upstream, own] = out._verdict._toolCalls;
  assert.deepEqual(upstream, {
    tool: 'github_search_upstream', query: 'repo:nicolargo/glances "4.3.1" regression', repo: 'nicolargo/glances',
    results: 1, urls: ['https://github.com/nicolargo/glances/issues/3001'],
    items: [{ number: 3001, title: 'Crash on start with 4.3.1', state: 'closed', created: '2026-09-13',
      url: 'https://github.com/nicolargo/glances/issues/3001' }],
  });
  assert.equal(own.tool, 'github_search_issues');
  assert.equal(own.query, 'repo:hassio-addons/addon-glances crash');
  assert.equal(own.repo, 'hassio-addons/addon-glances');
  assert.equal(own.results, null);
  assert.deepEqual(own.urls, []);
  assert.equal(own.text, 'There was an error: "403 API rate limit exceeded"');
  assert.equal(own.items, undefined);
  assert.equal(out._verdict._agentError, null);
});

test('no intermediate steps and malformed steps do not break validation', async () => {
  const none = await validate(agentOutput());
  assert.deepEqual(none._verdict._toolCalls, []);
  const bad = await validate({ ...agentOutput(), intermediateSteps: [null, { action: { tool: 'x', toolInput: { q: 1 } } }] });
  assert.equal(bad._verdict._valid, true);
  assert.deepEqual(bad._verdict._toolCalls[0], { tool: null, query: 'null', repo: null, results: null, urls: [], text: 'null' });
  assert.equal(bad._verdict._toolCalls[1].query, '{"q":1}');
});

test('an empty search answer counts as 0 results, not as unreadable', async () => {
  const step = (observation) => ({ action: { tool: 'github_search_issues', toolInput: { query: 'repo:a/b x' } }, observation });
  const out = await validate({ ...agentOutput(), intermediateSteps: [step('""'), step(''), step([])] });
  for (const c of out._verdict._toolCalls) {
    assert.equal(c.results, 0);
    assert.deepEqual(c.items, []);
    assert.equal(c.text, undefined);
  }
});

// Run 3877: the model called the search with {}, GitHub answered 422 and the tool returned [{ error }].
test('a failed tool call is an error text, not one result', async () => {
  const error = 'Your request is invalid or could not be processed by the service';
  const out = await validate({ ...agentOutput(), intermediateSteps: [
    { action: { tool: 'github_search_issues', toolInput: {} }, observation: JSON.stringify([{ error }]) },
    { action: { tool: 'github_search_issues', toolInput: { query: 'repo:a/b x' } }, observation: [{ error: { code: 422 } }] },
    { action: { tool: 'github_search_issues', toolInput: { query: 'repo:a/b error' } }, observation: JSON.stringify([
      { title: 'error on start', html_url: 'https://github.com/a/b/issues/2', state: 'open', created_at: '2026-09-01T10:00:00Z', number: 2, error: 'x' },
    ]) },
  ] });
  const [noQuery, object, issue] = out._verdict._toolCalls;
  assert.deepEqual(noQuery, { tool: 'github_search_issues', query: '{}', repo: null, results: null, urls: [], text: error });
  assert.equal(object.results, null);
  assert.equal(object.text, '{"code":422}');
  assert.equal(object.items, undefined);
  assert.equal(issue.results, 1, 'an issue that happens to carry an error field is still a result');
  assert.equal(issue.items[0].number, 2);
  assert.equal(out._verdict._toolMisuse[0].problem, 'no repo: qualifier');
});

test('search items are kept compactly; a long plain-text answer is cut', async () => {
  const long = 'x'.repeat(500);
  const out = await validate({ ...agentOutput(), intermediateSteps: [
    { action: { tool: 'github_search_issues', toolInput: { query: 'repo:a/b x' } }, observation: JSON.stringify([
      { title: 't'.repeat(200), html_url: 'https://github.com/a/b/issues/1', state: 'open', created_at: '2026-09-01T10:00:00Z', number: 1, body: 'dropped' },
      'a bare string',
    ]) },
    { action: { tool: 'github_search_issues', toolInput: { query: 'repo:a/b y' } }, observation: long },
  ] });
  const [list, text] = out._verdict._toolCalls;
  assert.equal(list.results, 2);
  assert.deepEqual(list.items[0], { number: 1, title: 't'.repeat(120), state: 'open', created: '2026-09-01',
    url: 'https://github.com/a/b/issues/1' });
  assert.deepEqual(list.items[1], { text: 'a bare string' });
  assert.equal(text.text.length, 300);
});

test('the model answer is kept as given, before any correction', async () => {
  const blocker = 'é'.repeat(250);
  const out = await validate(agentOutput(verdict({ verdict: 'wait', blocker, confidence: 'high', sources: [] })));
  const v = out._verdict;
  assert.ok(v.blocker.length <= 201, 'the verdict blocker is cut');
  assert.equal(v.confidence, 'medium', 'the verdict is lowered');
  assert.equal(v._modelAnswer.blocker, blocker);
  assert.equal(v._modelAnswer.confidence, 'high');
  const failed = await validate({ error: 'Max iterations (10) reached' });
  assert.equal(failed._verdict._modelAnswer, null);
  const str = await validate({ output: 'not json' });
  assert.equal(str._verdict._modelAnswer, 'not json');
});

test('run 3143 replayed: the recorded tool calls, plus the items that were missing from the log', async () => {
  const run = require('./replay-nginx-proxy-manager');
  const out = await runCode({
    workflow: WF, node: 'Code: validate verdict', input: [run.agentOutput()], refs: { 'Loop: per row': [run.loopRow()] },
  }).then(r => r.items[0]);
  const calls = out._verdict._toolCalls;
  const recorded = run.recordedToolCalls();
  recorded[1].results = 0;   // the empty search: null before, 0 now
  assert.deepEqual(calls.map(({ items, text, ...c }) => c), recorded);
  assert.deepEqual(calls.map(c => c.items.length), [1, 0, 1, 20, 20]);
  // The OR queries: every item comes from another repository than the query's repo:.
  const repoOf = (url) => url.split('/').slice(3, 5).join('/');
  assert.ok(calls[3].items.every(i => repoOf(i.url) !== run.REPO));
  assert.ok(calls[4].items.every(i => repoOf(i.url) !== run.REPO));
  // Their query names only the add-on repository; the repositories of the results give the escape away (§8 item 95).
  assert.deepEqual(out._verdict._toolMisuse.map(m => [m.query, m.problem]),
    [calls[3], calls[4]].map(c => [c.query, 'results from another repository']));
  assert.equal(calls[0].items[0].number, 507);
  assert.equal(out._verdict.verdict, 'wait');
  assert.equal(out._verdict._adjusted.length, 2);
  assert.equal(out._verdict._adjusted[0], 'Blocker longer than 200 characters, shortened.');
  assert.match(out._verdict._adjusted[1], /^Tool searches outside the allowed repositories: /);
  assert.equal(out._verdict._languageDrift, null);   // English (translated) on en: Latin script, not judged
  assert.equal(out._verdict._modelAnswer.blocker.length > 200, true);
});

test('agent error is kept as text, also on the bail path', async () => {
  const str = await validate({ error: 'Max iterations (10) reached' });
  assert.equal(str._verdict._agentError, 'Max iterations (10) reached');
  assert.deepEqual(str._verdict._toolCalls, []);
  const obj = await validate({ error: { message: 'Request timed out', name: 'NodeApiError' } });
  assert.equal(obj._verdict._agentError, 'Request timed out');
});


// ── output language (Code: pick locale) ─────────────────────────────────────

const inLocale = (locale, over, agent) => runCode({ workflow: WF, node: 'Code: validate verdict',
  input: [agent || agentOutput(verdict(over))],
  refs: { 'Loop: per row': [loopRow()], 'Code: pick locale': [{ _i18n: { locale } }] } }).then(r => r.items[0]._verdict);
// The check counts letters by script and reads no words: the Cyrillic answer is built from code points.
const cyr = n => String.fromCodePoint(...Array.from({ length: n }, (_, i) => 0x430 + (i * 7) % 32));
const CYRILLIC = {
  blocker: `${cyr(4)}-${cyr(5)}: ${cyr(9)} ${cyr(6)} ${cyr(10)} ${cyr(6)} Glances, ${cyr(5)} ${cyr(8)}.`,
  reasons: [`${cyr(9)} ${cyr(10)} ${cyr(11)} Glances ${cyr(2)} 4.3.1.`, `Dismissed: «Crash on start with 4.3.1» ${cyr(6)} ${cyr(1)} ${cyr(9)}.`],
};

test('an answer in another script than the locale is noted for the owner and the audit, nothing else changes', async () => {
  const v = await inLocale('en', CYRILLIC);
  assert.equal(v._languageDrift, true);
  assert.deepEqual(v._adjusted, ['Answer not in the expected language (en).']);
  assert.equal(v.verdict, 'install');
  assert.equal(v.autoAllowed, true);
});

test('a Latin answer to a Latin-script locale cannot be told apart by script: null', async () => {
  for (const locale of ['en', 'de', 'pt-BR']) {
    const v = await inLocale(locale, {});
    assert.equal(v._languageDrift, null, locale);
    assert.deepEqual(v._adjusted, [], locale);
  }
});

test('Cyrillic locale: a Cyrillic answer passes, an English one drifts; quoted titles and URLs do not count', async () => {
  assert.equal((await inLocale('bg', CYRILLIC))._languageDrift, false);
  assert.equal((await inLocale('bg', {}))._languageDrift, true);
  const quoted = { reasons: [], blocker: `${cyr(7)} ${cyr(6)} «Crash on start with 4.3.1 after upgrading the add-on from 4.2» `
    + `(https://github.com/hassio-addons/addon-glances/issues/321), ${cyr(11)} ${cyr(3)} ${cyr(2)} ${cyr(5)}.` };
  assert.equal((await inLocale('bg', quoted))._languageDrift, false);
});

test('too little text to judge, or no verdict at all: null', async () => {
  assert.equal((await inLocale('bg', { blocker: 'OK.', reasons: [], manual_steps: [] }))._languageDrift, null);
  assert.equal((await inLocale('bg', {}, { error: 'Max iterations (10) reached' }))._languageDrift, null);
});

// Greek has a script of its own; German is in Latin script like English.
const GREEK = {
  blocker: 'Μικρή έκδοση: ενημερώθηκε μόνο η ενσωματωμένη έκδοση του Glances, το πρόσθετο λειτουργεί.',
  reasons: ['Οι αλλαγές περιορίζονται στην ενημέρωση του Glances σε 4.3.1.', 'Dismissed: «Crash on start with 4.3.1» έκλεισε και διορθώθηκε.'],
};
const GERMAN = {
  blocker: 'Ein Patch-Release: nur die mitgelieferte Glances-Version wurde aktualisiert, das Add-on ist intakt.',
  reasons: ['Die Änderungen beschränken sich auf das Update von Glances auf 4.3.1.',
    'Dismissed: «Crash on start with 4.3.1» ist geschlossen und behoben.'],
};

test('Greek locale: a Greek answer passes, an English one drifts; quoted titles and URLs do not count', async () => {
  assert.equal((await inLocale('el', GREEK))._languageDrift, false);
  const english = await inLocale('el', {});
  assert.equal(english._languageDrift, true);
  assert.deepEqual(english._adjusted, ['Answer not in the expected language (el).']);
  const quoted = { reasons: [], blocker: 'Ανοιχτό σφάλμα «Crash on start with 4.3.1 after upgrading the add-on from 4.2» '
    + '(https://github.com/hassio-addons/addon-glances/issues/321), η διόρθωση δεν έχει κυκλοφορήσει ακόμη.' };
  assert.equal((await inLocale('el', quoted))._languageDrift, false);
  assert.equal((await inLocale('en', GREEK))._languageDrift, true);
});

test('German locale: by script German and English look alike, so neither is judged; an answer in another script drifts', async () => {
  for (const [locale, over] of [['de', GERMAN], ['de', {}], ['en', GERMAN], ['de-AT', GERMAN]]) {
    const v = await inLocale(locale, over);
    assert.equal(v._languageDrift, null, locale);
    assert.deepEqual(v._adjusted, [], locale);
  }
  const cyrillic = await inLocale('de', CYRILLIC);
  assert.equal(cyrillic._languageDrift, true);
  assert.deepEqual(cyrillic._adjusted, ['Answer not in the expected language (de).']);
  assert.equal((await inLocale('de-AT', GREEK))._languageDrift, true);
});

// ── a URL ending in the punctuation of its sentence (history §8 item 58) ────────

test('a quote, a full stop or an unbalanced bracket after a URL is not part of it; a balanced one stays', async () => {
  const rel = 'https://github.com/hassio-addons/addon-glances/releases/tag/v0.22.2';
  const out = await validate(agentOutput(verdict({ sources: [`${rel}"`, `${rel}.`, `(${rel})`.slice(1), `${rel}'",`] })));
  assert.deepEqual(out._verdict.sources, [rel]);
  assert.deepEqual(out._verdict._unverifiedSources, []);
  const wiki = 'https://www.home-assistant.io/integrations/mqtt_(legacy)';
  const kept = await validate(agentOutput(verdict({ sources: [rel, wiki] })),
    loopRow({}, { release_notes_text: `see ${wiki}` }));
  assert.ok(kept._verdict.sources.includes(wiki), JSON.stringify(kept._verdict.sources));
});

// ── facts that always mean wait (history §8 items 26, 52) ────────────────────────

test('a downgrade is never an install: wait, no auto-install, the card says why', async () => {
  const out = await validate(agentOutput(), loopRow({ SemverDelta: 'downgrade' }, { semver_delta: 'downgrade' }));
  const v = out._verdict;
  assert.equal(v._valid, true);
  assert.equal(v.verdict, 'wait');
  assert.equal(v.autoAllowed, false);
  assert.ok(v._adjusted.includes('The offered version is lower than the installed one — "install" downgraded to "wait".'), v._adjusted.join('\n'));
});

test('a version that failed here before, or had a problem reported, is not installed again on the model\'s word', async () => {
  for (const o of [{ status: 'failed', verify_result: 'failed' }, { status: 'done', verify_result: 'problem' }]) {
    const out = await validate(agentOutput(), loopRow({}, { previous_outcomes: [{ installed_at: null, error: null, ...o }] }));
    assert.equal(out._verdict.verdict, 'wait', JSON.stringify(o));
    assert.equal(out._verdict.autoAllowed, false);
    assert.ok(out._verdict._adjusted.some(a => /failed here before or a problem was reported/.test(a)));
  }
});

test('an earlier install that went well, a wait verdict and no earlier install are left as they are', async () => {
  const ok = await validate(agentOutput(), loopRow({}, { previous_outcomes: [{ status: 'done', verify_result: 'ok', installed_at: null, error: null }] }));
  assert.equal(ok._verdict.verdict, 'install');
  assert.equal(ok._verdict.autoAllowed, true);
  const wait = await validate(agentOutput(verdict({ verdict: 'wait' })), loopRow({}, { semver_delta: 'downgrade' }));
  assert.deepEqual(wait._verdict._adjusted, [], 'nothing was corrected');
  const none = await validate(agentOutput(), loopRow({}, { previous_outcomes: [] }));
  assert.equal(none._verdict.autoAllowed, true);
});
