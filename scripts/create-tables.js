#!/usr/bin/env node
'use strict';
// Creates the Data Tables of the HASS Update Agent in n8n through its public API, from deploy/data-tables.json.
// No dependencies; Node.js 18 or later.
//
//   node scripts/create-tables.js --url http://<Home Assistant address>:8081 --key <n8n API key> [--project <id>] [--check]
//
// A table that already exists is not touched: its columns are compared with the file and any difference is reported.
// --check only compares and creates nothing. The key can also come from the N8N_API_KEY environment variable.
// Exit code: 0 all tables present and matching, 1 a table differs or a call failed, 2 a usage error.

const fs = require('fs');
const path = require('path');

const SCHEMA_FILE = path.join(__dirname, '..', 'deploy', 'data-tables.json');

function loadSchema(file = SCHEMA_FILE) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Object.entries(raw).filter(([name]) => !name.startsWith('_')).map(([name, columns]) => ({ name, columns }));
}

function parseArgs(argv, env = process.env) {
  const opts = { url: null, key: env.N8N_API_KEY || null, project: null, check: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check') opts.check = true;
    else if (a === '--url' || a === '--key' || a === '--project') {
      if (!argv[i + 1]) throw new Error(`${a} needs a value`);
      opts[a.slice(2)] = argv[++i];
    } else throw new Error(`unknown argument: ${a}`);
  }
  if (!opts.url) throw new Error('--url is missing: the address of n8n, for example http://192.168.1.10:8081');
  if (!opts.key) throw new Error('--key is missing: create an API key in n8n under Settings > n8n API');
  opts.url = opts.url.replace(/\/+$/, '');
  return opts;
}

async function api(opts, method, route, body) {
  const res = await fetch(`${opts.url}/api/v1${route}`, {
    method,
    headers: { 'X-N8N-API-KEY': opts.key, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) { /* not JSON */ }
  if (!res.ok) {
    const why = (json && (json.message || json.error)) || text.slice(0, 200) || res.statusText;
    const err = new Error(`${method} ${route}: ${res.status} ${why}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

// Every table the key can see, following the cursor.
async function listTables(opts) {
  const tables = [];
  let cursor = null;
  do {
    const q = new URLSearchParams({ limit: '250' });
    if (opts.project) q.set('filter', JSON.stringify({ projectId: opts.project }));
    if (cursor) q.set('cursor', cursor);
    const page = await api(opts, 'GET', `/data-tables?${q}`);
    tables.push(...(page.data || []));
    cursor = page.nextCursor || null;
  } while (cursor);
  return tables;
}

// Differences between the columns of an existing table and the file, in words.
function compareColumns(expected, actual) {
  const have = [...(actual || [])].sort((a, b) => a.index - b.index).map(c => ({ name: c.name, type: c.type }));
  const diffs = [];
  for (const [i, c] of expected.entries()) {
    const found = have.find(h => h.name === c.name);
    if (!found) diffs.push(`column ${c.name} (${c.type}) is missing`);
    else if (found.type !== c.type) diffs.push(`column ${c.name} is ${found.type}, expected ${c.type}`);
    else if (have.indexOf(found) !== i) diffs.push(`column ${c.name} is at position ${have.indexOf(found) + 1}, expected ${i + 1}`);
  }
  for (const h of have) if (!expected.some(c => c.name === h.name)) diffs.push(`extra column ${h.name} (${h.type})`);
  return diffs;
}

async function run(opts, schema = loadSchema(), log = console.log) {
  const existing = await listTables(opts);
  let ok = true;
  for (const table of schema) {
    const same = existing.filter(t => t.name === table.name);
    if (same.length > 1) {
      ok = false;
      log(`✗ ${table.name}: ${same.length} tables with this name; keep one, in the project of the workflows`);
      continue;
    }
    if (same.length === 1) {
      const diffs = compareColumns(table.columns, same[0].columns);
      if (diffs.length) {
        ok = false;
        log(`✗ ${table.name}: exists, but ${diffs.join('; ')}`);
      } else {
        log(`✓ ${table.name}: exists, ${table.columns.length} columns as expected`);
      }
      continue;
    }
    if (opts.check) {
      ok = false;
      log(`✗ ${table.name}: missing`);
      continue;
    }
    const body = { name: table.name, columns: table.columns.map(c => ({ name: c.name, type: c.type })) };
    if (opts.project) body.projectId = opts.project;
    const created = await api(opts, 'POST', '/data-tables', body);
    log(`✓ ${table.name}: created with ${table.columns.length} columns (id ${created && created.id})`);
  }
  return ok;
}

if (require.main === module) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`Error: ${e.message}`);
    console.error('Usage: node scripts/create-tables.js --url http://<Home Assistant address>:8081 --key <n8n API key> [--project <id>] [--check]');
    process.exit(2);
  }
  run(opts).then(ok => {
    if (!ok) console.log('Fix the tables marked ✗ in n8n, then run the script again.');
    process.exit(ok ? 0 : 1);
  }, e => {
    console.error(`Error: ${e.message}`);
    if (e.status === 401) console.error('The API key was refused: check it under Settings > n8n API.');
    process.exit(1);
  });
}

module.exports = { loadSchema, parseArgs, compareColumns, listTables, run };
