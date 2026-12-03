'use strict';
// HASS Updates 0 · Setup check from the button to the end: every check node runs once in the chain, the report goes to
// Telegram before the alert test, the run ends green only when every check passed, and a check whose service does not
// answer is one gap of the report, not the end of the run (tests/n8n-flow.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { runFlow } = require('../n8n-flow');
const { WF, NOW, ENV, answers, httpError } = require('./fixtures');

const CHECKS = ['Table: create HassUpdates', 'Table: create HassVerdicts', 'Table: create HassAudits', 'HTTP GET: HA config',
  'HTTP POST: HA setup template', 'Code: probe marketplace', 'HTTP GET: HA core log', 'HTTP GET: GitHub rate limit', 'HTTP GET: GitHub docs',
  'HTTP GET: Anthropic models', 'HTTP GET: Telegram get me', 'HTTP GET: Telegram webhook info', 'HTTP GET: n8n public editor'];

function flow(over = {}) {
  const a = answers(over);
  const pins = Object.fromEntries(Object.entries(a).map(([k, v]) => [k, [v]]));
  pins['Trigger: run by hand'] = [{}];
  return runFlow({ workflow: WF, start: 'Trigger: run by hand', pins, env: ENV, now: NOW });
}

test('a healthy instance: every check in its place, the report before the alert test, green at the end', async () => {
  const r = await flow();
  assert.equal(r.failed, null);
  const at = (n) => r.order.indexOf(n);
  for (const c of CHECKS) assert.ok(at(c) >= 0 && at(c) < at('Code: build report'), c);
  assert.ok(at('Code: check environment') < at('Table: create HassUpdates'));
  assert.ok(at('Code: build report') < at('Telegram: send report'));
  assert.ok(at('Telegram: send report') < at('Code: build alert test'));
  assert.ok(at('Execute: alert test') < at('Code: final report'));
  assert.ok(r.ran('Skip: setup complete'));
  assert.ok(!r.ran('Fail: setup gaps'));
});

test('a gap: the run ends red at Fail: setup gaps with the failed check in its message', async () => {
  const r = await flow({ 'HTTP GET: Anthropic models': httpError('401 - {"error":{"type":"authentication_error"}}', '401') });
  assert.match(r.failed, /^Fail: setup gaps: .*Anthropic/s);
  assert.ok(!r.ran('Skip: setup complete'));
});

// A check that fails is a gap to report, not the end of the check: every service down still gives the whole report.
test('nothing answers: every check fails on its own, and the report names each gap', async () => {
  const r = await flow(Object.fromEntries(CHECKS.map(c => [c, httpError('connect ECONNREFUSED')])));
  for (const c of CHECKS) assert.ok(r.ran(c), c);
  assert.ok(r.ran('Telegram: send report'));
  // The public editor and the Marketplace probe that do not answer are warnings, not gaps: every other check is a gap.
  const gaps = r.failed.split('\n').filter(l => l.startsWith('• '));
  assert.equal(gaps.length, CHECKS.length - 2, r.failed);
  assert.ok(gaps.every(g => g.includes('connect ECONNREFUSED')), r.failed);
  assert.match(r.failed, /^Fail: setup gaps: 11 checks failed/);
});

test('the test alert did not arrive: red, although every check before passed', async () => {
  const r = await flow({ 'Execute: alert test': httpError('Workflow does not exist') });
  assert.match(r.failed, /^Fail: setup gaps/);
});
