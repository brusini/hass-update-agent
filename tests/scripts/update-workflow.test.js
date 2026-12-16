'use strict';
// scripts/update-workflow.js against a fake n8n public API: push saves the file as a version that is not published and
// keeps what belongs to the instance; publish puts a chosen version live; status compares.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const { loadWorkflow } = require('../n8n-code-harness');
const { parseArgs, remoteCommand, buildUpdate, compare, run } = require('../../scripts/update-workflow');

const KEY = 'test-key';
const file = (name) => path.join(__dirname, '..', '..', 'workflows', name);
const clone = (v) => JSON.parse(JSON.stringify(v));

// The workflow as an instance holds it after an import: its own credential ids, webhook ids, error workflow, the
// target of an Execute Workflow node, other node ids and positions, and static data.
function installed(wf, { id = 'wf1' } = {}) {
  const w = clone(wf);
  w.id = id;
  w.versionId = 'v1';
  w.activeVersionId = 'v1';
  w.isArchived = false;
  w.settings = { ...w.settings, errorWorkflow: 'geh', callerPolicy: 'workflowsFromSameOwner' };
  w.staticData = { global: { offset: 42 } };
  for (const n of w.nodes) {
    n.id = `live-${n.id}`;
    n.position = [n.position[0] + 100, n.position[1]];
    for (const c of Object.values(n.credentials || {})) c.id = `cred-${c.name.replace(/\W/g, '')}`;
    const t = n.parameters && n.parameters.workflowId;
    if (t && t.__rl && !t.value) t.value = 'geh';
    if (/webhook/i.test(n.type)) n.webhookId = 'hook-1';
  }
  return w;
}

// A fake n8n: GET, PUT (publishIfActive as n8n: true unless "false") and POST /publish of one workflow.
function fakeN8n(workflow, credentials) {
  const calls = [];
  const history = new Map([[workflow.versionId, clone(workflow)]]);
  let n = 1;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const json = body ? JSON.parse(body) : null;
      calls.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body: json });
      const send = (status, j) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
      if (req.headers['x-n8n-api-key'] !== KEY) return send(401, { message: 'unauthorized' });
      if (url.pathname === `/api/v1/workflows/${workflow.id}` && req.method === 'GET') return send(200, workflow);
      if (url.pathname === `/api/v1/workflows/${workflow.id}` && req.method === 'PUT') {
        for (const node of json.nodes) for (const [type, c] of Object.entries(node.credentials || {})) {
          if (c.id === null) node.credentials[type] = { id: (credentials.find(x => x.type === type && x.name === c.name) || {}).id || null, name: c.name };
        }
        Object.assign(workflow, { name: json.name, nodes: json.nodes, connections: json.connections,
          settings: { ...workflow.settings, ...json.settings }, versionId: `v${++n}` });
        history.set(workflow.versionId, clone(workflow));
        if (workflow.activeVersionId && url.searchParams.get('publishIfActive') !== 'false') workflow.activeVersionId = workflow.versionId;
        return send(200, workflow);
      }
      if (url.pathname === `/api/v1/workflows/${workflow.id}/publish` && req.method === 'POST') {
        if (!history.has(json.versionId)) return send(404, { message: 'version not found' });
        workflow.activeVersionId = json.versionId;
        return send(200, workflow);
      }
      return send(404, { message: 'not found' });
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${server.address().port}`, calls, workflow, close: () => server.close(),
  })));
}
const credsOf = (w) => [...new Map(w.nodes.flatMap(n => Object.entries(n.credentials || {}))
  .map(([type, c]) => [`${type}/${c.name}`, { type, name: c.name, id: c.id }])).values()];

test('buildUpdate: the file content, with the credentials, webhook ids, error workflow and call target of the instance', () => {
  const wf = loadWorkflow('hass-updates-0.json');
  const live = installed(wf);
  const { body, notes } = buildUpdate(wf, live);
  assert.deepEqual(Object.keys(body).sort(), ['connections', 'name', 'nodeGroups', 'nodes', 'settings']);
  assert.equal(body.settings.errorWorkflow, 'geh');
  assert.deepEqual(body.nodes.map(x => x.id), wf.nodes.map(x => x.id), 'node ids and positions come from the file');
  for (const node of body.nodes) for (const c of Object.values(node.credentials || {})) assert.match(c.id, /^cred-/);
  assert.equal(body.nodes.find(x => x.name === 'Execute: alert test').parameters.workflowId.value, 'geh');
  assert.deepEqual(notes, []);
  assert.equal(wf.nodes.find(x => x.name === 'Execute: alert test').parameters.workflowId.value, '', 'the file is not changed');
});

test('buildUpdate: a credential the workflow does not use yet is left to n8n by name; an unset target is reported', () => {
  const wf = loadWorkflow('hass-updates-0.json');
  const live = installed(wf);
  for (const n of live.nodes) { delete n.credentials; if (n.parameters.workflowId) n.parameters.workflowId.value = ''; }
  const { body, notes } = buildUpdate(wf, live);
  const bound = body.nodes.flatMap(x => Object.values(x.credentials || {}));
  assert.ok(bound.length > 0 && bound.every(c => c.id === null && c.name));
  assert.ok(notes.some(x => /bound by n8n by its name/.test(x)));
  assert.ok(notes.some(x => /Execute: alert test: no workflow to call/.test(x)));
});

test('compare: an import differs in layout only; a changed node, a lost credential or an unset target is a difference', () => {
  const wf = loadWorkflow('hass-updates-3.json');
  const live = installed(wf);
  let r = compare(wf, live);
  assert.deepEqual(r.differences, []);
  assert.equal(r.layout.length, wf.nodes.length);
  live.nodes[0].parameters = { ...live.nodes[0].parameters, extra: 1 };
  const withCred = live.nodes.find(x => x.credentials);
  Object.values(withCred.credentials)[0].id = null;
  r = compare(wf, live);
  assert.ok(r.differences.includes(`node differs: ${live.nodes[0].name}`));
  assert.ok(r.differences.some(d => d.startsWith(`${withCred.name}: credential`)));
  const wf0 = loadWorkflow('hass-updates-0.json');
  const live0 = installed(wf0);
  live0.nodes.find(x => x.name === 'Execute: alert test').parameters.workflowId.value = '';
  assert.ok(compare(wf0, live0).differences.includes('Execute: alert test: no workflow to call'));
});

test('push: a new version that is not published; the published one, static data and settings stay', async () => {
  const wf = loadWorkflow('hass-updates-3.json');
  const live = installed(wf);
  live.nodes.find(x => x.type === 'n8n-nodes-base.code').parameters.jsCode += '\n// old';
  const n8n = await fakeN8n(live, credsOf(live));
  try {
    const log = [];
    const ok = await run({ command: 'push', id: 'wf1', file: file('hass-updates-3.json'), url: n8n.url, key: KEY }, l => log.push(l));
    assert.equal(ok, true, log.join('\n'));
    const put = n8n.calls.find(c => c.method === 'PUT');
    assert.equal(put.query.publishIfActive, 'false');
    assert.equal('staticData' in put.body, false);
    assert.equal(n8n.workflow.activeVersionId, 'v1');
    assert.equal(n8n.workflow.versionId, 'v2');
    assert.deepEqual(n8n.workflow.staticData, { global: { offset: 42 } });
    assert.equal(n8n.workflow.settings.errorWorkflow, 'geh');
    assert.equal(n8n.workflow.settings.callerPolicy, 'workflowsFromSameOwner');
    const hook = n8n.workflow.nodes.find(x => /webhook/i.test(x.type));
    if (hook) assert.equal(hook.webhookId, 'hook-1');
    assert.deepEqual(compare(wf, n8n.workflow), { differences: [], layout: [] });
    assert.match(log.at(-1), /^✓ the saved version holds/);
  } finally { n8n.close(); }
});

test('push refuses another workflow, a version saved since --base, and an archived workflow', async () => {
  const wf = loadWorkflow('hass-updates-3.json');
  const n8n = await fakeN8n(installed(loadWorkflow('hass-updates-4.json')), []);
  try {
    await assert.rejects(run({ command: 'push', id: 'wf1', file: file('hass-updates-3.json'), url: n8n.url, key: KEY }, () => {}),
      /refused: workflow wf1 is "HASS Updates 4/);
    n8n.workflow.name = wf.name;
    await assert.rejects(run({ command: 'push', id: 'wf1', file: file('hass-updates-3.json'), base: 'v0', url: n8n.url, key: KEY }, () => {}),
      /saved version is v1, not v0/);
    n8n.workflow.isArchived = true;
    await assert.rejects(run({ command: 'push', id: 'wf1', file: file('hass-updates-3.json'), url: n8n.url, key: KEY }, () => {}), /archived/);
    assert.equal(n8n.calls.filter(c => c.method !== 'GET').length, 0);
  } finally { n8n.close(); }
});

test('publish: the chosen version goes live and is checked; status compares with the file', async () => {
  const wf = loadWorkflow('hass-updates-3.json');
  const n8n = await fakeN8n(installed(wf), credsOf(installed(wf)));
  try {
    await run({ command: 'push', id: 'wf1', file: file('hass-updates-3.json'), url: n8n.url, key: KEY }, () => {});
    const log = [];
    assert.equal(await run({ command: 'publish', id: 'wf1', version: 'v2', url: n8n.url, key: KEY }, l => log.push(l)), true);
    assert.deepEqual(n8n.calls.find(c => c.path.endsWith('/publish')).body, { versionId: 'v2' });
    assert.equal(n8n.workflow.activeVersionId, 'v2');
    assert.match(log.at(-1), /✓ v2 is published/);
    await assert.rejects(run({ command: 'publish', id: 'wf1', version: 'v9', url: n8n.url, key: KEY }, () => {}), /404/);
    const st = [];
    assert.equal(await run({ command: 'status', id: 'wf1', file: file('hass-updates-3.json'), url: n8n.url, key: KEY }, l => st.push(l)), true);
    assert.match(st[0], /saved v2, published v2/);
    await assert.rejects(run({ command: 'status', id: 'wf1', url: n8n.url, key: 'wrong' }, () => {}), e => e.status === 401);
  } finally { n8n.close(); }
});

test('over ssh the key stays on the other host: the command reads the key file and names no key', () => {
  const opts = parseArgs(['push', '--id', 'abc', '--file', 'x.json', '--ssh', 'host', '--url', 'http://n8n:5678', '--key-file', '/data/key'], {});
  const cmd = remoteCommand(opts, 'PUT', '/workflows/abc?publishIfActive=false', true);
  assert.match(cmd, /k=\$\(cat '\/data\/key'\)/);
  assert.match(cmd, /curl .* -X PUT -H @- .*--data-binary @"\$f" .*'http:\/\/n8n:5678\/api\/v1\/workflows\/abc\?publishIfActive=false'$/);
  assert.equal(/test-key|N8N_API_KEY/.test(cmd), false);
  assert.throws(() => remoteCommand(opts, 'DELETE', '/workflows/abc', false), /refused/);
  assert.throws(() => remoteCommand(opts, 'GET', "/workflows/abc';rm", false), /refused/);
  assert.throws(() => parseArgs(['status', '--id', 'abc', '--ssh', 'host', '--url', 'http://n8n:5678', '--key-file', "/k'x"], {}), /may hold/);
  assert.throws(() => parseArgs(['status', '--id', 'abc', '--ssh', 'host', '--url', 'http://n8n:5678'], {}), /--key-file/);
  assert.throws(() => parseArgs(['status', '--id', 'abc', '--url', 'http://n8n:5678'], {}), /no API key/);
  assert.throws(() => parseArgs(['publish', '--id', 'abc', '--url', 'u'], { N8N_API_KEY: 'k' }), /--version/);
  assert.throws(() => parseArgs(['delete', '--id', 'abc'], {}), /status, push or publish/);
});
