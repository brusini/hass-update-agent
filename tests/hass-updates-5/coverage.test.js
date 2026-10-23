'use strict';
// Guard: every Code node of HASS Updates 5 · Monthly audit has a test file, so a new node cannot slip in untested.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { codeNodes } = require('../n8n-code-harness');
const { WF } = require('./fixtures');

const COVERED = {
  'Code: pick locale': '../contracts/locales.test.js',
  'Code: build audit facts': 'build-audit-facts.test.js',
  'Code: check findings': 'check-findings.test.js',
  'Code: build digest': 'build-digest.test.js',
  'Code: check audit log': 'check-audit-log.test.js',
};

test('every Code node is covered', () => {
  assert.deepEqual(codeNodes(WF).map(n => n.name).sort(), Object.keys(COVERED).sort());
  for (const file of Object.values(COVERED)) {
    assert.ok(fs.existsSync(path.join(__dirname, file)), file);
  }
});
