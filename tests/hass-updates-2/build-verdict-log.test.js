'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, row, signals } = require('./fixtures');

const verdictOut = (over = {}) => ({
  verdict: 'install', confidence: 'high', risk: 'low', autoAllowed: true, _valid: true,
  blocker: 'A patch release.', reasons: ['r1'], sources: ['https://github.com/hassio-addons/addon-glances/releases/tag/v0.22.2'],
  affected_components: [], manual_steps: [],
  _adjusted: [], _offDomain: ['https://www.reddit.com/x'], _foreignRepo: [], _analyzedAt: '2026-09-16T08:31:00.000Z',
  _toolCalls: [{ tool: 'github_search_upstream', query: 'repo:nicolargo/glances x', repo: 'nicolargo/glances', results: 2,
    urls: ['https://github.com/nicolargo/glances/issues/1'] }],
  _agentError: null,
  ...over,
});

const input = (vOver = {}, sOver = {}, extra = {}) => ({
  ...row(), _signals: signals(sOver), _dataComplete: true, _shortcut: false, _verdict: verdictOut(vOver), ...extra,
});

const log = (item, workflow = WF, staticData = {}) => runCode({
  workflow, node: 'Code: build verdict log', input: [item], execution: { id: '4711' }, staticData,
}).then(r => r.items[0]);

test('one flat log row per verdict', async () => {
  const out = await log(input());
  assert.equal(out.RowId, 2946);
  assert.equal(out.ExecutionId, '4711');
  assert.equal(out.AnalyzedAt, '2026-09-16T08:31:00.000Z');
  assert.equal(out.EntityId, 'update.glances_update');
  assert.equal(out.UpdateClass, 'addon');
  assert.equal(out.TargetVersion, '0.22.2');
  assert.equal(out.Verdict, 'install');
  assert.equal(out.Valid, true);
  assert.equal(out.AutoAllowed, true);
  assert.equal(out.Shortcut, false);
  assert.equal(out.DataComplete, true);
  assert.deepEqual(JSON.parse(out.Reasons), ['r1']);
  assert.equal(JSON.parse(out.Sources).length, 1);
  assert.deepEqual(JSON.parse(out.Signals), signals());
  assert.equal(out.ToolCalls, 1);
  assert.deepEqual(JSON.parse(out.ToolQueries),
    [{ tool: 'github_search_upstream', query: 'repo:nicolargo/glances x', repo: 'nicolargo/glances', results: 2 }]);
  assert.equal(out.OffDomainCount, 1);
  assert.equal(out.ForeignRepoCount, 0);
  assert.equal(out.AgentError, null);
});

test('the row has exactly the columns of HassVerdicts', async () => {
  const out = await log(input());
  assert.deepEqual(Object.keys(out), ['RowId', 'ExecutionId', 'AnalyzedAt', 'EntityId', 'UpdateClass',
    'InstalledVersion', 'TargetVersion', 'SemverDelta', 'Model', 'PromptHash', 'Language', 'SignalsHash', 'Signals', 'Verdict',
    'Confidence', 'Risk', 'Blocker', 'Reasons', 'Sources', 'AffectedComponents', 'Valid', 'Adjusted', 'AutoAllowed',
    'Shortcut', 'DataComplete', 'ToolCalls', 'ToolQueries', 'ForeignRepoCount', 'OffDomainCount', 'AgentError',
    'UnverifiedSourceCount', 'ToolMisuseCount', 'RuleViolations', 'ToolResults', 'ModelAnswer', 'ConfigHash',
    'ConfigParts', 'ConfigText', 'ExecutionMode', 'N8nVersion']);
});

test('Table: log verdict maps exactly the columns the code returns, and has an error output', async () => {
  const out = await log(input());
  const table = WF.nodes.find(n => n.name === 'Table: log verdict');
  const { value, schema } = table.parameters.columns;
  assert.deepEqual(Object.keys(value).sort(), Object.keys(out).sort());
  for (const [k, expr] of Object.entries(value)) assert.equal(expr, `={{ $json.${k} }}`);
  assert.deepEqual(schema.map(c => c.id).sort(), Object.keys(out).sort());
  assert.ok(schema.every(c => c.removed === false));
  assert.equal(table.onError, 'continueErrorOutput');
  assert.deepEqual(WF.connections['Table: log verdict'].main[1], [{ node: 'Code: note log failure', type: 'main', index: 0 }]);
});

test('model and prompt hash come from the node parameters', async () => {
  const out = await log(input());
  assert.equal(out.Model, 'claude-sonnet-5');
  assert.match(out.PromptHash, /^[0-9a-f]{14}$/);

  const changed = JSON.parse(JSON.stringify(WF));
  changed.nodes.find(n => n.name === 'AI: verdict agent').parameters.options.systemMessage += '\nOne more rule.';
  const other = await log(input(), changed);
  assert.notEqual(other.PromptHash, out.PromptHash);
});

test('signals hash ignores the fields that change every day', async () => {
  const a = await log(input({}, { age_days: 8, version_age_days: 3, release_age_days: 5, repo_pushed_days_ago: 5 }));
  const b = await log(input({}, { age_days: 15, version_age_days: 10, release_age_days: 12, repo_pushed_days_ago: 1 }));
  assert.equal(a.SignalsHash, b.SignalsHash);
  const c = await log(input({}, { post_release_issues: 3 }));
  assert.notEqual(a.SignalsHash, c.SignalsHash);
});

test('a bail verdict with an agent error is logged, nothing throws', async () => {
  const out = await log(input({
    verdict: 'wait', confidence: 'low', risk: 'high', autoAllowed: false, _valid: false,
    _toolCalls: [], _agentError: 'Max iterations (10) reached', _offDomain: [],
  }));
  assert.equal(out.Valid, false);
  assert.equal(out.ToolCalls, 0);
  assert.equal(out.AgentError, 'Max iterations (10) reached');
});

test('missing verdict, signals or nodes give nulls, not an exception', async () => {
  const bare = JSON.parse(JSON.stringify(WF));
  bare.nodes = bare.nodes.filter(n => !['AI: verdict agent', 'Model: claude sonnet'].includes(n.name));
  const out = await log({ id: 1, EntityId: 'update.x' }, bare);
  assert.equal(out.Model, null);
  assert.equal(out.PromptHash, null);
  assert.equal(out.Verdict, null);
  assert.equal(out.Valid, false);
  assert.equal(out.ToolCalls, 0);
  assert.equal(out.Reasons, '[]');
  assert.match(out.AnalyzedAt, /^2026-09-16T08:30:00/);
});

// ── trace, model answer, configuration (step 1 of the verdict audit, 25.09) ──

const run = require('./replay-nginx-proxy-manager');

// The same cyrb53 as the node: the log must let the audit check hash(text) == part hash.
function cyrb53(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

async function replay3143(opts = {}) {
  const validated = await runCode({
    workflow: WF, node: 'Code: validate verdict', input: [run.agentOutput()], refs: { 'Loop: per row': [run.loopRow()] },
  }).then(r => r.items[0]);
  return runCode({
    workflow: WF, node: 'Code: build verdict log', input: [validated], execution: { id: '3143', mode: 'production' }, ...opts,
  });
}

test('run 3143: the trace keeps what every search returned, in the order of ToolQueries', async () => {
  const { items: [out] } = await replay3143();
  const queries = JSON.parse(out.ToolQueries);
  const trace = JSON.parse(out.ToolResults);
  assert.equal(trace.v, 1);
  assert.equal(trace.truncated, false);
  assert.equal(trace.calls.length, queries.length);
  assert.deepEqual(trace.calls.map(c => c.results), [1, 0, 1, 20, 20]);
  assert.deepEqual(queries.map(q => q.results), [1, 0, 1, 20, 20]);
  assert.equal(trace.calls[3].items[0].url, 'https://github.com/BerriAI/litellm/issues/40317');
  assert.ok(out.ToolResults.length <= 12000, `ToolResults ${out.ToolResults.length} characters`);
  const answer = JSON.parse(out.ModelAnswer);
  assert.equal(answer.verdict, 'wait');
  assert.equal(answer.manual_steps.length, 4);
  assert.ok(answer.blocker.length > 200, 'the answer as given, before the validator cut the blocker');
  assert.equal(out.ExecutionMode, 'production');
});

test('the trace is capped as a whole and stays valid JSON', async () => {
  const item = (i) => ({ number: i, title: 'x'.repeat(120), state: 'open', created: '2026-09-01', url: `https://github.com/a/b/issues/${i}` });
  const calls = Array.from({ length: 9 }, (_, c) => ({ tool: 'github_search_issues', query: `repo:a/b q${c}`, repo: 'a/b',
    results: 20, urls: [], items: Array.from({ length: 20 }, (_, i) => item(i)) }));
  const out = await log(input({ _toolCalls: calls }));
  assert.ok(out.ToolResults.length <= 12000);
  const trace = JSON.parse(out.ToolResults);
  assert.equal(trace.truncated, true);
  assert.equal(trace.calls.length, 9);
  assert.ok(trace.calls.every(c => c.results === 20 && c.items.length < 20));
});

test('a plain-text tool answer and a missing trace are logged without failing', async () => {
  const out = await log(input({ _toolCalls: [{ tool: 't', query: 'q', repo: null, results: null, urls: [], text: 'rate limit' }] }));
  assert.deepEqual(JSON.parse(out.ToolResults).calls, [{ results: null, text: 'rate limit' }]);
  const none = await log(input({ _toolCalls: undefined, _modelAnswer: undefined }));
  assert.deepEqual(JSON.parse(none.ToolResults).calls, []);
  assert.equal(none.ModelAnswer, null);
});

test('a huge model answer is shortened field by field and stays valid JSON', async () => {
  const out = await log(input({ _modelAnswer: { verdict: 'wait', reasons: Array.from({ length: 20 }, () => 'é'.repeat(1000)) } }));
  assert.ok(out.ModelAnswer.length <= 8000);
  const a = JSON.parse(out.ModelAnswer);
  assert.equal(a.verdict, 'wait');
  assert.equal(a.reasons[0].length, 300);

  const huge = await log(input({ _modelAnswer: { verdict: 'wait', reasons: Array.from({ length: 60 }, () => 'é'.repeat(1000)) } }));
  assert.ok(huge.ModelAnswer.length <= 8000);
  const h = JSON.parse(huge.ModelAnswer);
  assert.equal(h.truncated, true);
  assert.ok(h.text.startsWith('{"verdict":"wait"'));
});

test('configuration: every part is read from the workflow, hash(text) equals the part hash', async () => {
  const { items: [out], staticData } = await replay3143();
  const parts = JSON.parse(out.ConfigParts);
  assert.deepEqual(Object.keys(parts).sort(), ['agent', 'language', 'model', 'parser', 'signals', 'tools', 'v', 'validator']);
  for (const [name, h] of Object.entries(parts)) if (name !== 'v') assert.match(h, /^[0-9a-f]{14}$/, name);
  assert.match(out.ConfigHash, /^[0-9a-f]{14}$/);
  const text = JSON.parse(out.ConfigText);
  assert.equal(text.v, 1);
  assert.deepEqual(Object.keys(text.parts).sort(), ['agent', 'language', 'model', 'parser', 'signals', 'tools', 'validator']);
  assert.equal(text.parts.language, '"en"');
  for (const [name, t] of Object.entries(text.parts)) assert.equal(cyrb53(t), parts[name], name);
  assert.ok(text.parts.agent.includes('Hard rules'), 'the system prompt is in the agent part');
  assert.ok(!text.parts.model.includes('cachedResultName'), 'display names are not configuration');
  assert.deepEqual(Object.keys(staticData.verdictLogParts).sort(),
    ['agent', 'language', 'model', 'parser', 'signals', 'tools', 'validator']);
});

test('configuration text is logged once per new part hash, then only hashes', async () => {
  const staticData = {};
  const first = (await replay3143({ staticData })).items[0];
  const second = (await replay3143({ staticData })).items[0];
  assert.ok(first.ConfigText);
  assert.equal(second.ConfigText, null);
  assert.equal(second.ConfigHash, first.ConfigHash);

  const changed = JSON.parse(JSON.stringify(WF));
  changed.nodes.find(n => n.name === 'github_search_issues').parameters.toolDescription += ' Changed.';
  const third = await log(input(), changed, staticData);
  const parts1 = JSON.parse(first.ConfigParts);
  const parts3 = JSON.parse(third.ConfigParts);
  for (const name of ['agent', 'language', 'model', 'parser', 'signals', 'validator']) assert.equal(parts3[name], parts1[name], name);
  assert.notEqual(parts3.tools, parts1.tools);
  assert.notEqual(third.ConfigHash, first.ConfigHash);
  assert.deepEqual(Object.keys(JSON.parse(third.ConfigText).parts), ['tools']);
});

test('configuration hash ignores key order and display names, not behaviour', async () => {
  const base = await log(input());
  const shuffled = JSON.parse(JSON.stringify(WF));
  const agent = shuffled.nodes.find(n => n.name === 'AI: verdict agent');
  agent.parameters.options = Object.fromEntries(Object.entries(agent.parameters.options).reverse());
  const model = shuffled.nodes.find(n => n.name === 'Model: claude sonnet');
  model.parameters.model.cachedResultName = 'Another display name';
  model.parameters.options.promptCaching = '1h';
  assert.equal((await log(input(), shuffled)).ConfigHash, base.ConfigHash);

  const shorter = JSON.parse(JSON.stringify(WF));
  shorter.nodes.find(n => n.name === 'Model: claude sonnet').parameters.options.maxTokensToSample = 4096;
  assert.notEqual((await log(input(), shorter)).ConfigHash, base.ConfigHash);
});

test('a part that cannot be read is MISSING and leaves ConfigHash empty', async () => {
  const renamed = JSON.parse(JSON.stringify(WF));
  renamed.nodes.find(n => n.name === 'Parser: verdict schema').name = 'Parser: renamed';
  const out = await log(input(), renamed);
  assert.equal(JSON.parse(out.ConfigParts).parser, 'MISSING');
  assert.equal(out.ConfigHash, null);
  assert.ok(!('parser' in JSON.parse(out.ConfigText).parts));
});

test('execution mode and n8n version are logged when available', async () => {
  const run1 = await runCode({ workflow: WF, node: 'Code: build verdict log', input: [input()],
    execution: { id: '1', mode: 'test' }, env: { N8N_VERSION: '2.14.3' } });
  assert.equal(run1.items[0].ExecutionMode, 'test');
  assert.equal(run1.items[0].N8nVersion, '2.14.3');
  const run2 = await runCode({ workflow: WF, node: 'Code: build verdict log', input: [input()], execution: { id: '2' } });
  assert.equal(run2.items[0].N8nVersion, null);
});

test('the configuration of the exported workflow has no MISSING part', async () => {
  const out = await log(input());
  assert.ok(!out.ConfigParts.includes('MISSING'));
});

test('the language of the run: a column, and a configuration part of its own', async () => {
  const en = await log(input());
  assert.equal(en.Language, 'en');
  const de = (await runCode({ workflow: WF, node: 'Code: build verdict log', input: [input()], execution: { id: '4711' },
    refs: { 'Code: pick locale': [{ _i18n: { locale: 'de' } }] } })).items[0];
  assert.equal(de.Language, 'de');
  const [pe, pd] = [JSON.parse(en.ConfigParts), JSON.parse(de.ConfigParts)];
  assert.notEqual(pd.language, pe.language);
  for (const name of ['agent', 'model', 'parser', 'signals', 'tools', 'validator']) assert.equal(pd[name], pe[name], name);
  assert.notEqual(de.ConfigHash, en.ConfigHash);
  assert.equal(de.PromptHash, en.PromptHash, 'the prompt hash is the template, whatever the language');
});
