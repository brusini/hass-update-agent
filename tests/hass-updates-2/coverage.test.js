'use strict';
// Guard: every Code node of HASS Updates 2 · AI verdict has a test file, so a new node cannot slip in untested.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { codeNodes } = require('../n8n-code-harness');
const { WF } = require('./fixtures');

const COVERED = {
  'Code: pick locale': '../contracts/locales.test.js',
  'Code: find blog post': 'release-notes.test.js',
  'Code: aging gate': 'aging-gate.test.js',
  'Code: check entity': 'check-entity.test.js',
  'Code: read addon info': '../contracts/addon-info.test.js',
  'Code: resolve repo': 'resolve-repo.test.js',
  'Code: build signals': 'build-signals.test.js',
  'Code: validate verdict': 'validate-verdict.test.js',
  'Code: format telegram': 'format-telegram.test.js',
  'Code: build verdict log': 'build-verdict-log.test.js',
  'Code: build verdict write': 'build-verdict-write.test.js',
  'Code: note log failure': 'note-log-failure.test.js',
  'Code: check verdict log': 'note-log-failure.test.js',
  'Code: check webhook': 'check-webhook.test.js',
  'Code: check hardware': 'check-hardware.test.js',
  'Code: check alerts': 'check-alerts.test.js',
};
const EXCLUDED = new Set();

test('every Code node is covered or explicitly excluded', () => {
  const names = codeNodes(WF).map(n => n.name).filter(n => !EXCLUDED.has(n)).sort();
  assert.deepEqual(names, Object.keys(COVERED).sort());
  for (const file of Object.values(COVERED)) {
    assert.ok(fs.existsSync(path.join(__dirname, file)), file);
  }
});
