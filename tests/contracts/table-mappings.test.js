'use strict';
// What the Data Table nodes write: each mapped column takes the field of the same name from the item its Code node
// built, and the column exists in the table (deploy/data-tables.json). The lint test checks only the keys of a mapping;
// a mapping that read another field wrote the wrong value silently (mutation review of 30.10, history §8 item 87).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadWorkflow } = require('../n8n-code-harness');

const FILES = ['hass-updates-0.json', 'hass-updates-1.json', 'hass-updates-2.json', 'hass-updates-3.json', 'hass-updates-4.json', 'hass-updates-5.json'];
const TABLES = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'deploy', 'data-tables.json'), 'utf8'));

// The mappings that do not copy a field: the poller writes the closing status itself.
const LITERAL = {
  'HASS Updates 1 · Poll HA → Table: mark superseded': { Status: 'superseded' },
  'HASS Updates 1 · Poll HA → Table: mark resolved': { Status: "={{ $json._resolvedStatus || 'resolved_externally' }}" },
  'HASS Updates 1 · Poll HA → Table: mark gone': { Status: 'gone' },
};

const writers = FILES.map(loadWorkflow).flatMap(w => w.nodes
  .filter(n => n.type === 'n8n-nodes-base.dataTable' && n.parameters.columns && n.parameters.columns.value)
  .map(n => ({ at: `${w.name} → ${n.name}`, node: n })));

test('every mapped column copies the field of the same name, except the closing statuses of the poller', () => {
  const odd = [];
  for (const { at, node } of writers) {
    for (const [col, value] of Object.entries(node.parameters.columns.value)) {
      const literal = LITERAL[at] && LITERAL[at][col];
      if (literal !== undefined) assert.equal(value, literal, `${at} → ${col}`);
      else if (value !== `={{ $json.${col} }}`) odd.push(`${at} → ${col}: ${value}`);
    }
  }
  assert.deepEqual(odd, []);
  for (const at of Object.keys(LITERAL)) assert.ok(writers.some(w => w.at === at), `${at} still exists`);
});

test('every mapped column is a column of its table', () => {
  const unknown = [];
  for (const { at, node } of writers) {
    const table = node.parameters.dataTableId.value;
    const names = new Set((TABLES[table] || []).map(c => c.name));
    assert.ok(names.size, `${at}: ${table} is in deploy/data-tables.json`);
    for (const col of Object.keys(node.parameters.columns.value)) if (!names.has(col)) unknown.push(`${at} → ${col}`);
  }
  assert.deepEqual(unknown, []);
});

test('the logs write every column of their table, so no column of a log is left empty by a forgotten mapping', () => {
  for (const [at, table] of [['HASS Updates 2 · AI verdict → Table: log verdict', 'HassVerdicts'],
    ['HASS Updates 5 · Monthly audit → Table: log audit', 'HassAudits']]) {
    const w = writers.find(x => x.at === at);
    assert.ok(w, at);
    assert.deepEqual(Object.keys(w.node.parameters.columns.value).sort(), TABLES[table].map(c => c.name).sort(), at);
  }
});
