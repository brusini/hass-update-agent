'use strict';
// The reference docs describe behaviour, not deployment state: version labels and test counts copied by hand went
// stale in 6+ places (history §8 item 48). The deployed version is the versionId in workflows/*.json; the timeline,
// with its version ids, lives in history.md only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', '..', 'docs', 'hass-update-agent');
const REFERENCE = ['architecture.md', 'wf1-poller.md', 'wf2-evaluator.md', 'wf3-buttons.md', 'wf4-installer.md', 'wf5-audit.md'];
const PATTERNS = [
  ['a draft label', /\bdrafts? `[0-9a-f]{6,8}/i],
  ['"not published"', /\bnot published\b/i],
  ['a published-version label', /\bpublished version `/i],
  ['a test count', /\b\d+ (?:local )?tests\b/i],
];

test('reference docs carry no version labels or test counts', () => {
  const found = [];
  for (const f of REFERENCE) {
    fs.readFileSync(path.join(DIR, f), 'utf8').split(/\r?\n/).forEach((line, i) => {
      for (const [what, re] of PATTERNS) if (re.test(line)) found.push(`${f}:${i + 1}: ${what}: ${line.trim().slice(0, 90)}`);
    });
  }
  assert.deepEqual(found, []);
});
