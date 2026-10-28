'use strict';
// The reference docs describe behaviour, not deployment state: version labels and test counts copied by hand went
// stale in 6+ places (history §8 item 48). The deployed version is the versionId in workflows/*.json; the timeline,
// with its version ids, lives in history.md only. The code names only the credentials the deployment guide creates.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadWorkflow, codeNodes } = require('../n8n-code-harness');

const DIR = path.join(__dirname, '..', '..', 'docs', 'hass-update-agent');
const HASS = ['hass-updates-0', 'hass-updates-1', 'hass-updates-2', 'hass-updates-3', 'hass-updates-4', 'hass-updates-5',
  'global-error-handler'];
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

// A fix text that names a credential the deployment guide does not create (such as an alert bot of one
// instance) points a new instance at a credential it does not have.
test('Code nodes name only the credentials the deployment guide creates', () => {
  const guide = fs.readFileSync(path.join(DIR, 'deploy.md'), 'utf8');
  const step = guide.slice(guide.indexOf('## Step 4: Add the credentials'), guide.indexOf('### Create the GitHub token'));
  const created = [...step.matchAll(/^\s*\| `([^`]+)` \|/gm)].map(m => m[1]);
  assert.ok(created.includes('Updates Bot'), `credentials of step 4: ${created.join(', ')}`);
  const workflows = HASS.map(f => loadWorkflow(`${f}.json`));
  const used = workflows.flatMap(w => w.nodes.flatMap(n => Object.values(n.credentials || {}).map(c => c.name)));
  const homeOnly = [...new Set(used)].filter(name => !created.includes(name));
  const named = [];
  for (const w of workflows) for (const n of codeNodes(w)) {
    for (const name of homeOnly) if (n.parameters.jsCode.includes(name)) named.push(`${w.name} → ${n.name}: ${name}`);
  }
  assert.deepEqual(named, []);
});
