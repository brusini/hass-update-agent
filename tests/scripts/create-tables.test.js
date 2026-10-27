'use strict';
// scripts/create-tables.js against a fake n8n public API: creates what is missing, never touches an existing table,
// reports differences; and deploy/data-tables.json against the columns the workflows write.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { loadWorkflow } = require('../n8n-code-harness');
const { loadSchema, parseArgs, compareColumns, run } = require('../../scripts/create-tables');

const KEY = 'test-key';

// A fake n8n: GET and POST /api/v1/data-tables, the key in X-N8N-API-KEY, pages of `pageSize`.
function fakeN8n(tables = [], { pageSize = 250 } = {}) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      calls.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body: body ? JSON.parse(body) : null });
      const send = (status, json) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(json)); };
      if (req.headers['x-n8n-api-key'] !== KEY) return send(401, { message: 'unauthorized' });
      if (url.pathname !== '/api/v1/data-tables') return send(404, { message: 'not found' });
      if (req.method === 'GET') {
        const from = Number(url.searchParams.get('cursor') || 0);
        const page = tables.slice(from, from + pageSize);
        return send(200, { data: page, nextCursor: from + pageSize < tables.length ? String(from + pageSize) : null });
      }
      if (req.method === 'POST') {
        const b = JSON.parse(body);
        if (tables.some(t => t.name === b.name)) return send(409, { message: 'exists' });
        const t = { id: `t${tables.length + 1}`, name: b.name, projectId: b.projectId || 'personal',
          columns: b.columns.map((c, index) => ({ id: `c${index}`, name: c.name, type: c.type, index })) };
        tables.push(t);
        return send(201, t);
      }
      return send(405, { message: 'method' });
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${server.address().port}`, calls, tables, close: () => server.close(),
  })));
}
const table = (name, columns) => ({ id: name, name, projectId: 'personal',
  columns: columns.map(([n, type], index) => ({ id: n, name: n, type, index })) });

test('an empty n8n: all three tables are created with their columns in order; a second run creates nothing', async () => {
  const n8n = await fakeN8n();
  try {
    const log = [];
    assert.equal(await run({ url: n8n.url, key: KEY }, loadSchema(), l => log.push(l)), true);
    const posts = n8n.calls.filter(c => c.method === 'POST');
    assert.deepEqual(posts.map(p => p.body.name), ['HassUpdates', 'HassVerdicts', 'HassAudits']);
    for (const p of posts) {
      const expected = loadSchema().find(t => t.name === p.body.name).columns;
      assert.deepEqual(p.body.columns, expected.map(c => ({ name: c.name, type: c.type })));
      assert.equal('projectId' in p.body, false);
    }
    assert.match(log[0], /^✓ HassUpdates: created with 28 columns/);

    n8n.calls.length = 0;
    const again = [];
    assert.equal(await run({ url: n8n.url, key: KEY }, loadSchema(), l => again.push(l)), true);
    assert.equal(n8n.calls.some(c => c.method === 'POST'), false);
    assert.deepEqual(again, ['✓ HassUpdates: exists, 28 columns as expected', '✓ HassVerdicts: exists, 40 columns as expected',
      '✓ HassAudits: exists, 14 columns as expected']);
  } finally { n8n.close(); }
});

test('--check creates nothing and reports what is missing', async () => {
  const n8n = await fakeN8n();
  try {
    const log = [];
    assert.equal(await run({ url: n8n.url, key: KEY, check: true }, loadSchema(), l => log.push(l)), false);
    assert.equal(n8n.calls.some(c => c.method === 'POST'), false);
    assert.deepEqual(log, ['✗ HassUpdates: missing', '✗ HassVerdicts: missing', '✗ HassAudits: missing']);
  } finally { n8n.close(); }
});

test('an existing table that differs is reported and left alone; the others are still created', async () => {
  const audits = loadSchema().find(t => t.name === 'HassAudits').columns.map(c => [c.name, c.type]);
  audits[0][1] = 'string';                       // PeriodFrom should be a date
  audits.push(['Notes', 'string']);
  const n8n = await fakeN8n([table('HassAudits', audits)]);
  try {
    const log = [];
    assert.equal(await run({ url: n8n.url, key: KEY }, loadSchema(), l => log.push(l)), false);
    assert.deepEqual(n8n.calls.filter(c => c.method === 'POST').map(p => p.body.name), ['HassUpdates', 'HassVerdicts']);
    assert.equal(log[2], '✗ HassAudits: exists, but column PeriodFrom is string, expected date; extra column Notes (string)');
  } finally { n8n.close(); }
});

test('the project goes into the list filter and the new tables; the list follows the cursor', async () => {
  const others = Array.from({ length: 5 }, (_, i) => table(`Other${i}`, [['A', 'string']]));
  const n8n = await fakeN8n(others, { pageSize: 2 });
  try {
    assert.equal(await run({ url: n8n.url, key: KEY, project: 'p1' }, loadSchema(), () => {}), true);
    const gets = n8n.calls.filter(c => c.method === 'GET');
    assert.equal(gets.length, 3);
    assert.deepEqual(JSON.parse(gets[0].query.filter), { projectId: 'p1' });
    assert.ok(n8n.calls.filter(c => c.method === 'POST').every(p => p.body.projectId === 'p1'));
  } finally { n8n.close(); }
});

test('a refused key fails with the status', async () => {
  const n8n = await fakeN8n();
  try {
    await assert.rejects(run({ url: n8n.url, key: 'wrong' }, loadSchema(), () => {}), e => e.status === 401);
  } finally { n8n.close(); }
});

test('arguments: url and key are required, the key may come from N8N_API_KEY, a trailing slash is dropped', () => {
  assert.throws(() => parseArgs(['--key', 'k'], {}), /--url is missing/);
  assert.throws(() => parseArgs(['--url', 'https://n8n.example'], {}), /--key is missing/);
  assert.throws(() => parseArgs(['--url'], {}), /--url needs a value/);
  assert.throws(() => parseArgs(['--force'], {}), /unknown argument/);
  assert.deepEqual(parseArgs(['--url', 'https://n8n.example:8443/', '--check'], { N8N_API_KEY: 'k' }),
    { url: 'https://n8n.example:8443', key: 'k', project: null, check: true });
});

test('column comparison: order, type, missing and extra columns', () => {
  const expected = [{ name: 'A', type: 'string' }, { name: 'B', type: 'date' }];
  const cols = list => list.map(([name, type], index) => ({ name, type, index }));
  assert.deepEqual(compareColumns(expected, cols([['A', 'string'], ['B', 'date']])), []);
  assert.deepEqual(compareColumns(expected, cols([['B', 'date'], ['A', 'string']])),
    ['column A is at position 2, expected 1', 'column B is at position 1, expected 2']);
  assert.deepEqual(compareColumns(expected, cols([['A', 'string']])), ['column B (date) is missing']);
});

test('deploy/data-tables.json holds every column the workflows write, with the system columns left out', () => {
  const schema = Object.fromEntries(loadSchema().map(t => [t.name, t.columns.map(c => c.name)]));
  assert.deepEqual(Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, v.length])),
    { HassUpdates: 28, HassVerdicts: 40, HassAudits: 14 });
  for (const f of ['hass-updates-1.json', 'hass-updates-2.json', 'hass-updates-3.json', 'hass-updates-4.json', 'hass-updates-5.json']) {
    const wf = loadWorkflow(f);
    for (const n of wf.nodes.filter(x => x.type === 'n8n-nodes-base.dataTable' && x.parameters.columns)) {
      const missing = n.parameters.columns.schema.map(c => c.id).filter(id => !schema[n.parameters.dataTableId.value].includes(id));
      assert.deepEqual(missing, [], `${wf.name} → ${n.name}`);
    }
  }
  for (const cols of Object.values(schema)) assert.equal(cols.some(c => ['id', 'createdAt', 'updatedAt'].includes(c)), false);
});
