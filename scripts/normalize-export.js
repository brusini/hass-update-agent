#!/usr/bin/env node
// Normalize a workflow fetched via the n8n MCP server (get_workflow_details)
// into the file format of an n8n UI export.
//
// Usage:
//   node scripts/normalize-export.js <raw.json> <out.json>          write out.json
//   node scripts/normalize-export.js <raw.json> <out.json> --check  compare only, exit 1 on drift
//
// <raw.json> may be the whole MCP response ({ workflow: {...} }) or the workflow object itself.

const fs = require('fs');

const [rawPath, outPath, flag] = process.argv.slice(2);
if (!rawPath || !outPath) {
  console.error('usage: normalize-export.js <raw.json> <out.json> [--check]');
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

if (flag === '--check') {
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
