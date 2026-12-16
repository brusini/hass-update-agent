#!/usr/bin/env node
'use strict';
// Replaces a workflow of an n8n instance in place with a file of workflows/, through the n8n public API, and publishes
// a version on request. No dependencies; Node.js 18 or later.
//
//   node scripts/update-workflow.js status  --id <workflow id> [--file workflows/<file>.json]  <connection>
//   node scripts/update-workflow.js push    --id <workflow id> --file workflows/<file>.json [--base <versionId>]  <connection>
//   node scripts/update-workflow.js publish --id <workflow id> --version <versionId>  <connection>
//
// status   the saved and the published version; with --file, whether the saved version holds the content of the file.
// push     saves the file as a new version that is not published: the published version keeps running. The workflow
//          keeps what belongs to the instance: its id, its error workflow and other settings the file leaves out, the
//          credential of each node (by name; the file holds no credential id), webhook ids, the target of an Execute
//          Workflow node the file leaves empty, and the data it keeps between runs. Refuses when the names of the
//          workflow and of the file differ, and, with --base, when the saved version is no longer that one.
//          n8n keeps no versions of the workflow settings: a setting the file changes is in effect at once, for the
//          published version too (n8n restarts its triggers); push names such settings.
// publish  publishes that version and checks that it is the published one.
//
// <connection> is one of:
//   --url <n8n address>, the key in the environment variable N8N_API_KEY or in a file: --key-file <path>
//   --ssh "<ssh arguments>" --url <n8n address seen from that host> --key-file <path on that host>
//       for an n8n that only that host reaches: each call runs curl there over ssh, and the key stays on that host.
//       The arguments are split at spaces, so a path in them holds none.
// The address is the one of create-tables.js, for example http://192.168.1.10:8081.
// Exit code: 0 done (status: the content matches), 1 a difference or a failed call, 2 a usage error.

const fs = require('fs');
const { spawnSync } = require('child_process');

const SAFE = /^[A-Za-z0-9_.:/@~+-]+$/;   // what goes into the remote command unquoted by us: no quote, space or $
const ID = /^[A-Za-z0-9_-]+$/;

function parseArgs(argv, env = process.env) {
  const [command, ...rest] = argv;
  if (!['status', 'push', 'publish'].includes(command)) throw new Error('the first argument is the command: status, push or publish');
  const opts = { command, id: null, file: null, base: null, version: null, url: null, keyFile: null, ssh: null, key: env.N8N_API_KEY || null };
  const names = { '--id': 'id', '--file': 'file', '--base': 'base', '--version': 'version', '--url': 'url', '--key-file': 'keyFile', '--ssh': 'ssh' };
  for (let i = 0; i < rest.length; i++) {
    const name = names[rest[i]];
    if (!name) throw new Error(`unknown argument: ${rest[i]}`);
    if (rest[i + 1] === undefined) throw new Error(`${rest[i]} needs a value`);
    opts[name] = rest[++i];
  }
  if (!opts.id || !ID.test(opts.id)) throw new Error('--id is missing or not a workflow id');
  if (command === 'push' && !opts.file) throw new Error('push needs --file');
  if (command === 'publish' && (!opts.version || !ID.test(opts.version))) throw new Error('publish needs --version <versionId>');
  if (opts.base && !ID.test(opts.base)) throw new Error('--base is not a version id');
  if (!opts.url) throw new Error('--url is missing: the address of n8n');
  opts.url = opts.url.replace(/\/+$/, '');
  if (opts.ssh) {
    if (!opts.keyFile) throw new Error('--ssh needs --key-file: the path of the key on that host');
    if (!SAFE.test(opts.url) || !SAFE.test(opts.keyFile)) throw new Error('--url and --key-file may hold letters, digits and _.:/@~+- only');
  } else if (opts.keyFile) {
    opts.key = fs.readFileSync(opts.keyFile, 'utf8').trim();
  }
  if (!opts.ssh && !opts.key) throw new Error('no API key: set N8N_API_KEY or pass --key-file');
  return opts;
}

// One call of the public API. Returns the parsed answer; throws with the status on an error.
async function api(opts, method, route, body) {
  const { status, text } = opts.ssh ? callOverSsh(opts, method, route, body) : await callDirect(opts, method, route, body);
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) { /* not JSON */ }
  if (status < 200 || status > 299) {
    const why = (json && (json.message || json.error)) || text.slice(0, 300) || 'no answer';
    const err = new Error(`${method} ${route}: ${status} ${why}`);
    err.status = status;
    throw err;
  }
  return json;
}

async function callDirect(opts, method, route, body) {
  const res = await fetch(`${opts.url}/api/v1${route}`, {
    method,
    headers: { 'X-N8N-API-KEY': opts.key, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, text: await res.text() };
}

// The command run on the other host: the body comes on stdin, the key from the file goes to curl on a pipe, so it is
// neither in a command line nor on this machine. curl prints the answer, then the status on a line of its own.
function remoteCommand(opts, method, route, hasBody) {
  if (!/^(GET|PUT|POST)$/.test(method) || !/^[A-Za-z0-9/_?=&-]+$/.test(route)) throw new Error(`refused: ${method} ${route}`);
  const data = hasBody ? ` -H 'content-type: application/json' --data-binary @"$f"` : '';
  return `f=$(mktemp) || exit 90; trap 'rm -f "$f"' EXIT; cat > "$f"; k=$(cat '${opts.keyFile}') || exit 91; ` +
    `printf 'X-N8N-API-KEY: %s\\n' "$k" | curl -sS -m 120 -X ${method} -H @- -H 'accept: application/json'${data} ` +
    `-w '\\n%{http_code}' '${opts.url}/api/v1${route}'`;
}

function callOverSsh(opts, method, route, body) {
  const args = [...opts.ssh.trim().split(/\s+/), remoteCommand(opts, method, route, !!body)];
  // MSYS_NO_PATHCONV: the ssh of Git for Windows would otherwise rewrite the remote paths as Windows paths.
  const r = spawnSync('ssh', args, { input: body ? JSON.stringify(body) : '', encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
  if (r.error) throw r.error;
  if (r.status !== 0) {
    const why = r.status === 91 ? `cannot read the key file ${opts.keyFile} on that host` : (r.stderr || '').trim().slice(0, 300);
    throw new Error(`${method} ${route}: ssh exit ${r.status}: ${why}`);
  }
  const out = r.stdout;
  const cut = out.lastIndexOf('\n');
  return { status: Number(out.slice(cut + 1).trim()), text: out.slice(0, cut) };
}

const sortDeep = (v) => Array.isArray(v) ? v.map(sortDeep)
  : (v && typeof v === 'object') ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortDeep(v[k])])) : v;
const same = (a, b) => JSON.stringify(sortDeep(a)) === JSON.stringify(sortDeep(b));

// An Execute Workflow target the file leaves to the instance: a fixed value, empty in the file.
const openTarget = (node) => {
  const t = node.parameters && node.parameters.workflowId;
  return !!(t && t.__rl && !String(t.value ?? '').startsWith('=') && !t.value);
};

// The body of PUT /workflows/{id}: the content of the file with what belongs to the instance taken from `live`.
function buildUpdate(file, live) {
  const notes = [];
  const liveByName = new Map((live.nodes || []).map(n => [n.name, n]));
  const liveCreds = new Map();   // "type\u0000name" -> id, from every node of the live workflow
  for (const n of live.nodes || []) for (const [type, c] of Object.entries(n.credentials || {})) {
    if (c && c.id) liveCreds.set(`${type}\u0000${c.name}`, c.id);
  }
  const nodes = file.nodes.map((fileNode) => {
    const node = JSON.parse(JSON.stringify(fileNode));
    const was = liveByName.get(node.name);
    if (node.credentials) {
      for (const [type, c] of Object.entries(node.credentials)) {
        if (c && c.id) continue;
        const id = liveCreds.get(`${type}\u0000${c && c.name}`);
        node.credentials[type] = { id: id || null, name: c && c.name };
        if (!id) notes.push(`${node.name}: credential "${c && c.name}" (${type}) is bound by n8n by its name`);
      }
    }
    if (was && was.type === node.type && was.webhookId && !node.webhookId) node.webhookId = was.webhookId;
    if (openTarget(node)) {
      const target = was && was.parameters && was.parameters.workflowId;
      if (target && target.value) node.parameters.workflowId = target;
      else notes.push(`${node.name}: no workflow to call; select it in n8n`);
    }
    return node;
  });
  const settings = { ...(file.settings || {}) };
  if (!('errorWorkflow' in settings) && live.settings && live.settings.errorWorkflow) settings.errorWorkflow = live.settings.errorWorkflow;
  const body = { name: file.name, nodes, connections: file.connections, settings };
  if (Array.isArray(file.nodeGroups)) body.nodeGroups = file.nodeGroups;
  return { body, notes };
}

// How the saved version of `live` differs from the file. `differences` change what runs; `layout` (positions, node
// ids) does not. What belongs to the instance (credential ids, webhook ids, an open target) is not compared.
function compare(file, live) {
  const differences = [];
  const layout = [];
  if (file.name !== live.name) differences.push(`name: "${live.name}", the file says "${file.name}"`);
  const fileByName = new Map(file.nodes.map(n => [n.name, n]));
  const liveByName = new Map((live.nodes || []).map(n => [n.name, n]));
  const content = (n, ref) => {
    const { id, position, webhookId, credentials, ...rest } = JSON.parse(JSON.stringify(n));
    if (openTarget(ref)) delete rest.parameters.workflowId;
    const creds = credentials && Object.fromEntries(Object.entries(credentials).map(([t, c]) => [t, c && c.name]));
    return { ...rest, credentials: creds };
  };
  for (const [name, f] of fileByName) {
    const l = liveByName.get(name);
    if (!l) { differences.push(`node missing: ${name}`); continue; }
    if (!same(content(f, f), content(l, f))) differences.push(`node differs: ${name}`);
    if (f.id !== l.id || !same(f.position, l.position)) layout.push(name);
    for (const [type, c] of Object.entries(l.credentials || {})) if (!c || !c.id) differences.push(`${name}: credential "${c && c.name}" (${type}) is not bound`);
    if (openTarget(f) && openTarget(l)) differences.push(`${name}: no workflow to call`);
  }
  for (const name of liveByName.keys()) if (!fileByName.has(name)) differences.push(`extra node: ${name}`);
  if (!same(file.connections, live.connections)) differences.push('connections differ');
  for (const [k, v] of Object.entries(file.settings || {})) {
    if (!same(v, (live.settings || {})[k])) differences.push(`setting ${k}: ${JSON.stringify((live.settings || {})[k])}, the file says ${JSON.stringify(v)}`);
  }
  return { differences, layout };
}

const published = (w) => w.activeVersionId || null;
const versions = (w) => `saved ${w.versionId}, published ${published(w) || 'none'}`;

async function run(opts, log = console.log) {
  const file = opts.file ? JSON.parse(fs.readFileSync(opts.file, 'utf8')) : null;
  const live = await api(opts, 'GET', `/workflows/${opts.id}`);
  if (opts.command === 'status') {
    log(`${live.name} (${opts.id}): ${versions(live)}${live.isArchived ? ', archived' : ''}`);
    if (!file) return true;
    return report(compare(file, live), log, `the saved version holds ${opts.file}`);
  }
  if (opts.command === 'push') {
    if (live.isArchived) throw new Error(`${live.name} is archived`);
    if (live.name !== file.name) throw new Error(`refused: workflow ${opts.id} is "${live.name}", the file is "${file.name}"`);
    if (opts.base && live.versionId !== opts.base) throw new Error(`refused: the saved version is ${live.versionId}, not ${opts.base}: someone saved it since`);
    const { body, notes } = buildUpdate(file, live);
    for (const n of notes) log(`  note: ${n}`);
    // publishIfActive=false: n8n would otherwise put the new version live at once.
    await api(opts, 'PUT', `/workflows/${opts.id}?publishIfActive=false`, body);
    const after = await api(opts, 'GET', `/workflows/${opts.id}`);
    log(`${after.name} (${opts.id}): ${versions(after)}`);
    if (published(after) !== published(live)) throw new Error(`the published version changed from ${published(live)} to ${published(after)}`);
    if (after.versionId === live.versionId) log('  the content was already the same: no new version');
    // n8n keeps no versions of the settings: a changed setting applies at once, to the published version too.
    const changed = [...new Set([...Object.keys(live.settings || {}), ...Object.keys(after.settings || {})])]
      .filter(k => !same((live.settings || {})[k], (after.settings || {})[k]));
    if (changed.length) log(`  settings changed, in effect now for the published version too: ${changed.join(', ')}`);
    return report(compare(file, after), log, `the saved version holds ${opts.file}`);
  }
  // publish
  await api(opts, 'POST', `/workflows/${opts.id}/publish`, { versionId: opts.version });
  const after = await api(opts, 'GET', `/workflows/${opts.id}`);
  log(`${after.name} (${opts.id}): ${versions(after)}`);
  if (published(after) !== opts.version) throw new Error(`published is ${published(after)}, not ${opts.version}`);
  log(`✓ ${opts.version} is published`);
  return true;
}

function report({ differences, layout }, log, what) {
  for (const d of differences) log(`  ✗ ${d}`);
  if (layout.length) log(`  layout only (position or node id): ${layout.length} node(s)`);
  log(differences.length ? `✗ ${differences.length} difference(s)` : `✓ ${what}`);
  return differences.length === 0;
}

if (require.main === module) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`Error: ${e.message}`);
    console.error('Usage: node scripts/update-workflow.js status|push|publish --id <id> [--file <file>] [--base <versionId>] [--version <versionId>] --url <n8n address> [--key-file <path>] [--ssh "<ssh arguments>"]');
    process.exit(2);
  }
  run(opts).then(ok => process.exit(ok ? 0 : 1), e => {
    console.error(`Error: ${e.message}`);
    if (e.status === 401) console.error('The API key was refused: check it under Settings > n8n API.');
    process.exit(1);
  });
}

module.exports = { parseArgs, api, remoteCommand, buildUpdate, compare, run };
