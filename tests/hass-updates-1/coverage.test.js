'use strict';
// Guard: every Code node of HASS Updates 1 · Poll HA has a test file, so a new node cannot slip in untested.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { codeNodes } = require('../n8n-code-harness');
const { WF } = require('./fixtures');

const COVERED = {
  'Code: build rows': 'build-rows.test.js',
  'Code: diff rows': 'diff-rows.test.js',
};

test('every Code node is covered', () => {
  assert.deepEqual(codeNodes(WF).map(n => n.name).sort(), Object.keys(COVERED).sort());
  for (const file of Object.values(COVERED)) {
    assert.ok(fs.existsSync(path.join(__dirname, file)), file);
  }
});
