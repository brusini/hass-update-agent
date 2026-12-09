'use strict';
// Guard: every Code node of HASS Updates 3 · Verdict buttons has a test file, so a new node cannot slip in untested.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { codeNodes } = require('../n8n-code-harness');
const { WF } = require('./fixtures');

const COVERED = {
  'Code: pick locale': '../contracts/locales.test.js',
  'Code: check webhook press': 'check-webhook-press.test.js',
  'Code: sync buttons': 'sync-buttons.test.js',
  'Code: parse press': 'parse-press.test.js',
  'Code: plan decision': 'plan-decision.test.js',
  'Code: build answer': 'build-answer.test.js',
  'Code: restore plan': 'build-answer.test.js',
  'Code: build reply': 'build-reply.test.js',
  'Code: check reboot': 'check-reboot.test.js',
};

test('every Code node is covered', () => {
  assert.deepEqual(codeNodes(WF).map(n => n.name).sort(), Object.keys(COVERED).sort());
  for (const file of Object.values(COVERED)) {
    assert.ok(fs.existsSync(path.join(__dirname, file)), file);
  }
});
