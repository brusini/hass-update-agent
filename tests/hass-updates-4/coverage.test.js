'use strict';
// Guard: every Code node of HASS Updates 4 · Install and verify has a test file, so a new node cannot slip in untested.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { codeNodes } = require('../n8n-code-harness');
const { WF } = require('./fixtures');

const COVERED = {
  'Code: pick locale': '../contracts/locales.test.js',
  'Code: plan run': 'plan-run.test.js',
  'Code: check install': 'check-install.test.js',
  'Code: install result': 'install-result.test.js',
  'Code: read addon info': '../contracts/addon-info.test.js',
  'Code: read os info': 'read-os-info.test.js',
  'Code: read hacs info': 'read-hacs-info.test.js',
  'Code: check verify': 'check-verify.test.js',
  'Code: build message': 'build-message.test.js',
};

test('every Code node is covered', () => {
  assert.deepEqual(codeNodes(WF).map(n => n.name).sort(), Object.keys(COVERED).sort());
  for (const file of Object.values(COVERED)) {
    assert.ok(fs.existsSync(path.join(__dirname, file)), file);
  }
});
