#!/usr/bin/env node
// Normalize a workflow fetched via the n8n MCP server (get_workflow_details)
// into the file format of an n8n UI export.
//
// Usage:
//   node scripts/normalize-export.js <raw.json> <out.json>          write out.json
//   node scripts/normalize-export.js <raw.json> <out.json> --check  compare only, exit 1 on drift
//   add --public to either: leave out what belongs to this instance (below)
//
// <raw.json> may be the whole MCP response ({ workflow: {...} }) or the workflow object itself.

const fs = require('fs');

const [rawPath, outPath, ...flags] = process.argv.slice(2);
const check = flags.includes('--check');
const isPublic = flags.includes('--public');
if (!rawPath || !outPath || flags.some(f => !['--check', '--public'].includes(f))) {
  console.error('usage: normalize-export.js <raw.json> <out.json> [--check] [--public]');
  process.exit(2);
}

const raw = JSON.parse(fs.readFileSync(rawPath, 'utf8'));
const w = raw.workflow || raw;

// Key order of an n8n UI export. MCP-only fields (scopes, triggerInfo, activeVersion, ...) are dropped.
const out = {
  name: w.name,
  nodes: w.nodes,
  pinData: {},
  connections: w.connections,
  active: w.active,
  settings: w.settings,
  versionId: w.versionId,
  meta: w.meta ?? null,
  nodeGroups: w.nodeGroups ?? [],
  id: w.id,
  tags: w.tags ?? [],
};

if (!Array.isArray(out.nodes) || !out.connections) {
  console.error('raw file has no nodes/connections: fetch with detailLevel "full"');
  process.exit(2);
}

// --public: the file a deployer imports holds no id of the instance it came from. n8n gives an import new workflow and
// webhook ids; the deployer selects the error workflow and Execute: alert test (steps 5 of
// docs/hass-update-agent/deploy.md). A credential goes out as { id: null, name }: the import of the editor drops a
// credential whose id it does not know, a missing id included, and binds a null id to the one credential of that type
// with that name (useCanvasOperations removeUnknownCredentials, useNodeHelpers matchCredentials). Without the id only
// the nodes other than HTTP Request get a credential, the latest of their type. Without the workflow id the secret token of the buttons webhook of HASS Updates 3,
// <workflow id>_buttons, cannot be derived. A target given as an expression, such as ={{ $workflow.id }} of
// Execute: each press, names no instance and stays.
if (isPublic) {
  delete out.id;
  out.active = false;
  out.meta = null;
  const { errorWorkflow, ...settings } = out.settings || {};
  out.settings = settings;
  out.nodes = out.nodes.map((node) => {
    const { webhookId, ...n } = node;
    if (n.credentials) {
      n.credentials = Object.fromEntries(Object.entries(n.credentials).map(([key, c]) => (
        // The guide creates one Telegram credential, whatever an instance calls a second bot.
        [key, { id: null, name: key === 'telegramApi' ? 'Updates Bot' : c.name }])));
    }
    const target = n.parameters && n.parameters.workflowId;
    if (target && target.__rl && !String(target.value ?? '').startsWith('=')) {
      const { cachedResultUrl, ...kept } = target;
      n.parameters = { ...n.parameters, workflowId: { ...kept, value: '' } };
    }
    return n;
  });
}

if (check) {
  if (!fs.existsSync(outPath)) { console.log(`DRIFT: ${outPath} does not exist`); process.exit(1); }
  const cur = JSON.parse(fs.readFileSync(outPath, 'utf8'));
  // n8n reorders nodes and connection keys on MCP edits; that is not a change.
  // Object keys are sorted recursively, nodes by id; array order is otherwise kept.
  const sortDeep = (v) => Array.isArray(v) ? v.map(sortDeep)
    : (v && typeof v === 'object') ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortDeep(v[k])])) : v;
  const canon = (k, v) => JSON.stringify(k === 'nodes'
    ? [...(v || [])].sort((a, b) => String(a.id).localeCompare(String(b.id))).map(sortDeep)
    : sortDeep(v));
  const drift = ['versionId', 'nodes', 'connections', 'settings', 'name', 'active']
    .filter(k => canon(k, cur[k]) !== canon(k, out[k]));
  if (!drift.length) { console.log(`IN SYNC: ${outPath} (versionId ${out.versionId})`); process.exit(0); }
  console.log(`DRIFT: ${outPath}: ${drift.join(', ')} (git ${cur.versionId} -> n8n ${out.versionId})`);
  const byName = (arr) => new Map((arr || []).map(n => [n.name, JSON.stringify(n)]));
  const a = byName(cur.nodes), b = byName(out.nodes);
  for (const [n, v] of b) if (!a.has(n)) console.log(`  + node added:    ${n}`); else if (a.get(n) !== v) console.log(`  ~ node changed:  ${n}`);
  for (const n of a.keys()) if (!b.has(n)) console.log(`  - node removed:  ${n}`);
  process.exit(1);
}

fs.writeFileSync(outPath, JSON.stringify(out, null, 2) + '\n', 'utf8');
console.log(`wrote ${outPath}: ${out.nodes.length} nodes, versionId ${out.versionId}`);
