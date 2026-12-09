'use strict';
// scripts/normalize-export.js: the export format, the check against git, and --public, which keeps every id of the
// instance out of the public repository. n8n gives an import new ids, so a deployer loses nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'normalize-export.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'normalize-export-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const live = () => ({
  id: 'AbCdEfGhIjKlMnOp',
  name: 'HASS Updates 9 · Example',
  active: true,
  versionId: '36b40691-4010-404f-a12d-90c171e2b751',
  settings: { executionOrder: 'v1', errorWorkflow: 'QrStUvWxYz012345', availableInMCP: true },
  meta: { instanceId: 'abc', aiBuilderAssisted: true },
  connections: { 'Trigger: button press': { main: [[{ node: 'Telegram: send alert', type: 'main', index: 0 }]] } },
  scopes: ['workflow:read'],
  nodes: [
    { id: 'node-1', name: 'Trigger: button press', type: 'n8n-nodes-base.telegramTrigger', typeVersion: 1.2, position: [0, 0],
      webhookId: '11111111-2222-4333-8444-555555555555', parameters: { updates: ['callback_query'] },
      credentials: { telegramApi: { id: 'credTelegram0001', name: 'Updates Bot' } } },
    { id: 'node-2', name: 'Telegram: send alert', type: 'n8n-nodes-base.telegram', typeVersion: 1.2, position: [224, 0],
      webhookId: '66666666-7777-4888-8999-000000000000', parameters: { text: 'x' },
      credentials: { telegramApi: { id: 'credTelegram0002', name: 'The alert bot of this home' } } },
    { id: 'node-3', name: 'HTTP GET: GitHub docs', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.5, position: [448, 0],
      parameters: { url: 'https://api.github.com' }, credentials: { httpBearerAuth: { id: 'credGitHub000001', name: 'GitHub PAT' } } },
    { id: 'node-4', name: 'Execute: alert test', type: 'n8n-nodes-base.executeWorkflow', typeVersion: 1.3, position: [672, 0], onError: 'continueRegularOutput',
      parameters: { workflowId: { __rl: true, value: 'QrStUvWxYz012345', mode: 'list', cachedResultName: 'Global Error Handler',
        cachedResultUrl: '/workflow/QrStUvWxYz012345' }, options: {} } },
  ],
});

let n = 0;
function run(raw, ...flags) {
  const rawPath = path.join(dir, `raw-${++n}.json`);
  const outPath = path.join(dir, `out-${n}.json`);
  fs.writeFileSync(rawPath, JSON.stringify(raw));
  const r = spawnSync(process.execPath, [SCRIPT, rawPath, outPath, ...flags], { encoding: 'utf8' });
  return { ...r, outPath, out: fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : null };
}
const check = (raw, outPath, ...flags) => {
  const rawPath = path.join(dir, `raw-${++n}.json`);
  fs.writeFileSync(rawPath, JSON.stringify(raw));
  return spawnSync(process.execPath, [SCRIPT, rawPath, outPath, '--check', ...flags], { encoding: 'utf8' });
};

test('the plain export keeps the ids and drops only what MCP adds', () => {
  const { status, out } = run(live());
  assert.equal(status, 0);
  assert.equal(out.id, 'AbCdEfGhIjKlMnOp');
  assert.equal(out.settings.errorWorkflow, 'QrStUvWxYz012345');
  assert.equal(out.nodes[0].webhookId, '11111111-2222-4333-8444-555555555555');
  assert.equal(out.nodes[0].credentials.telegramApi.id, 'credTelegram0001');
  assert.equal(out.scopes, undefined);
  assert.deepEqual(out.pinData, {});
});

test('--public keeps every id of the instance out', () => {
  const { status, out } = run(live(), '--public');
  assert.equal(status, 0);
  const text = JSON.stringify(out);
  for (const secret of ['AbCdEfGhIjKlMnOp', 'QrStUvWxYz012345', 'credTelegram0001', 'credTelegram0002', 'credGitHub000001',
    '11111111-2222', '66666666-7777', 'instanceId', 'The alert bot of this home']) {
    assert.equal(text.includes(secret), false, secret);
  }
  assert.equal('id' in out, false);
  assert.equal('errorWorkflow' in out.settings, false);
  assert.equal(out.meta, null);
  assert.equal(out.active, false);
});

test('--public keeps what a deployer needs: credential names, the node ids, the version', () => {
  const { out } = run(live(), '--public');
  assert.equal(out.versionId, '36b40691-4010-404f-a12d-90c171e2b751');
  assert.deepEqual(out.nodes.map(x => x.id), ['node-1', 'node-2', 'node-3', 'node-4']);
  // the guide creates one Telegram credential, whatever an instance calls its second bot; a null id lets the import
  // of n8n bind each credential by its name (a missing id makes it drop the credential)
  assert.deepEqual(out.nodes[0].credentials, { telegramApi: { id: null, name: 'Updates Bot' } });
  assert.deepEqual(out.nodes[1].credentials, { telegramApi: { id: null, name: 'Updates Bot' } });
  assert.deepEqual(out.nodes[2].credentials, { httpBearerAuth: { id: null, name: 'GitHub PAT' } });
  // the deployer selects the workflow in the node (step 5 of the guide); the name says which
  assert.deepEqual(out.nodes[3].parameters.workflowId, { __rl: true, value: '', mode: 'list', cachedResultName: 'Global Error Handler' });
  assert.equal(out.nodes[3].onError, 'continueRegularOutput');
  assert.deepEqual(out.connections, live().connections);
});

// HASS Updates 3 hands each fetched press to itself: the expression names no instance (history §8 item 91).
test('--public keeps a workflow target given as an expression', () => {
  const raw = live();
  const self = { __rl: true, value: '={{ $workflow.id }}', mode: 'id' };
  raw.nodes.push({ id: 'node-5', name: 'Execute: each press', type: 'n8n-nodes-base.executeWorkflow', typeVersion: 1.3,
    position: [896, 0], parameters: { workflowId: self, mode: 'each', options: { waitForSubWorkflow: true } } });
  const { out } = run(raw, '--public');
  assert.deepEqual(out.nodes[4].parameters.workflowId, self);
  assert.equal(out.nodes[3].parameters.workflowId.value, '');
});

test('--check --public compares the live workflow with the public file: the ids of the instance are no drift', () => {
  const { outPath } = run(live(), '--public');
  const same = check(live(), outPath, '--public');
  assert.equal(same.status, 0, same.stdout);
  assert.match(same.stdout, /^IN SYNC/);

  const changed = live();
  changed.nodes[2].parameters.url = 'https://api.github.com/other';
  const drift = check(changed, outPath, '--public');
  assert.equal(drift.status, 1);
  assert.match(drift.stdout, /node changed: {2}HTTP GET: GitHub docs/);

  // without the flag the same file drifts: it has no ids
  assert.equal(check(live(), outPath).status, 1);
});

// Rule 7 of CLAUDE.md rests on --check: each field it compares must show a change, and what it ignores must not
// (mutation review of 30.10, history §8 item 87).
test('--check sees a change of the version, a node, a connection, a setting, the name and the activity', () => {
  const { outPath } = run(live());
  assert.equal(check(live(), outPath).status, 0);
  const changes = {
    versionId: w => { w.versionId = '00000000-0000-4000-8000-000000000000'; },
    'a node parameter': w => { w.nodes[1].parameters.text = 'y'; },
    'a node setting': w => { w.nodes[1].onError = 'continueRegularOutput'; },
    'a node removed': w => { w.nodes.pop(); },
    'a connection': w => { w.connections['Trigger: button press'].main[0] = []; },
    'a setting': w => { w.settings.executionOrder = 'v0'; },
    'the name': w => { w.name = 'HASS Updates 9 · Another'; },
    'the activity': w => { w.active = !w.active; },
  };
  for (const [what, change] of Object.entries(changes)) {
    const w = live();
    change(w);
    const r = check(w, outPath);
    assert.equal(r.status, 1, `${what}: ${r.stdout}`);
  }
});

test('--check ignores what is no change: the order of nodes and of keys, meta, tags, pin data, the scopes', () => {
  const { outPath } = run(live());
  const w = live();
  w.nodes.reverse();
  w.connections = Object.fromEntries(Object.entries(w.connections).reverse());
  w.nodes[0] = Object.fromEntries(Object.entries(w.nodes[0]).reverse());
  w.meta = { other: true };
  w.tags = [{ name: 'x' }];
  w.pinData = { 'Trigger: button press': [{ json: {} }] };
  w.scopes = ['workflow:update'];
  const r = check(w, outPath);
  assert.equal(r.status, 0, r.stdout);
});

test('the flags may come in any order, an unknown one is a usage error', () => {
  const { outPath } = run(live(), '--public');
  const rawPath = path.join(dir, 'raw-order.json');
  fs.writeFileSync(rawPath, JSON.stringify(live()));
  assert.equal(spawnSync(process.execPath, [SCRIPT, rawPath, outPath, '--public', '--check'], { encoding: 'utf8' }).status, 0);
  assert.equal(spawnSync(process.execPath, [SCRIPT, rawPath, outPath, '--nonsense'], { encoding: 'utf8' }).status, 2);
});
