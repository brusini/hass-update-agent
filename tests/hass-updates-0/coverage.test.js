'use strict';
// Guard: every Code node of HASS Updates 0 · Setup check has a test file, so a new node cannot slip in untested.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { codeNodes } = require('../n8n-code-harness');
const { WF } = require('./fixtures');

const COVERED = {
  'Code: pick locale': '../contracts/locales.test.js',
  'Code: check environment': 'check-environment.test.js',
  'Code: build report': 'build-report.test.js',
  'Code: final report': 'final-report.test.js',
  'Code: build alert test': 'build-alert-test.test.js',
  'Code: probe marketplace': 'probe-marketplace.test.js',
};

test('every Code node is covered', () => {
  assert.deepEqual(codeNodes(WF).map(n => n.name).sort(), Object.keys(COVERED).sort());
  for (const file of Object.values(COVERED)) assert.ok(fs.existsSync(path.join(__dirname, file)), file);
});
