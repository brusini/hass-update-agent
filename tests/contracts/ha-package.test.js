'use strict';
// The Home Assistant side of the update agent, ha/packages/hass_update_agent.yaml: the helpers the workflows stamp
// and the automation that watches them. Read as text (the repo has no YAML parser): the helper ids, their settings
// and the silence limits must match what the workflows write and how often they run.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadWorkflow } = require('../n8n-code-harness');

const FILES = ['hass-updates-1.json', 'hass-updates-2.json', 'hass-updates-3.json', 'hass-updates-4.json', 'hass-updates-5.json'];
const PACKAGE = fs.readFileSync(path.join(__dirname, '..', '..', 'ha', 'packages', 'hass_update_agent.yaml'), 'utf8')
  .replace(/\r\n/g, '\n');

// Seconds between two runs of a schedule trigger: daily (an hour, no field), every N minutes; null for anything else.
function period(wf) {
  const t = wf.nodes.find(n => n.type === 'n8n-nodes-base.scheduleTrigger');
  const rule = t && t.parameters.rule && t.parameters.rule.interval && t.parameters.rule.interval[0];
  if (!rule) return null;
  if (rule.field === 'minutes') return rule.minutesInterval * 60;
  if (!rule.field || rule.field === 'days') return 86400;
  return null;
}

// helper id → { workflow, period }, from the nodes that stamp it
const STAMPED = {};
for (const wf of FILES.map(f => loadWorkflow(f))) {
  for (const id of new Set([...JSON.stringify(wf.nodes).matchAll(/input_datetime\.(hass_updates_\w+)/g)].map(m => m[1]))) {
    STAMPED[id] = { workflow: wf.name, period: period(wf) };
  }
}

// helper id → its YAML block under input_datetime
const section = /^input_datetime:\n([\s\S]*?)(?=^\S)/m.exec(PACKAGE);
const HELPERS = Object.fromEntries((section ? section[1] : '').split(/^(?=  \w)/m)
  .map(b => [/^  (\w+):/.exec(b), b]).filter(([m]) => m).map(([m, b]) => [m[1], b]));

const CHECKS = [...PACKAGE.matchAll(/\['([^']+)', 'input_datetime\.(\w+)', (\d+)\]/g)]
  .map(([, label, id, limit]) => ({ label, id, limit: Number(limit) }));

test('the package defines exactly the helpers the workflows stamp, and the automation checks them all', () => {
  const stamped = Object.keys(STAMPED).sort();
  assert.deepEqual(stamped, ['hass_updates_last_evaluate', 'hass_updates_last_install_check', 'hass_updates_last_poll']);
  assert.deepEqual(Object.keys(HELPERS).sort(), stamped);
  assert.deepEqual(CHECKS.map(c => c.id).sort(), stamped);
});

test('every helper takes a date and a time: the workflows set it from a Unix timestamp', () => {
  for (const [id, block] of Object.entries(HELPERS)) {
    assert.match(block, /^    has_date: true$/m, id);
    assert.match(block, /^    has_time: true$/m, id);
    assert.doesNotMatch(block, /^    initial:/m, `${id}: an initial value would reset the stamp on every restart`);
  }
});

test('each check names the workflow that stamps the helper and waits longer than its schedule', () => {
  for (const c of CHECKS) {
    const s = STAMPED[c.id];
    assert.equal(c.label, s.workflow, c.id);
    assert.ok(Number.isFinite(s.period), `${c.id}: the schedule of ${s.workflow} is not daily or every N minutes`);
    assert.ok(c.limit > s.period, `${c.id}: ${c.limit} s is not longer than the ${s.period} s between runs`);
  }
});

test('the automation has an id, so Home Assistant lists it, and keeps one notification', () => {
  assert.match(PACKAGE, /^  - id: hass_update_agent_silent$/m);
  assert.equal([...PACKAGE.matchAll(/^\s+notification_id: (\S+)$/gm)].filter(m => m[1] !== 'hass_update_agent_silent').length, 0);
  assert.doesNotMatch(PACKAGE, /[\u0400-\u04FF]/, 'English only');
});

test('the notification goes away once every workflow has run again', () => {
  const create = PACKAGE.indexOf('action: persistent_notification.create');
  const orElse = PACKAGE.indexOf('\n        else:\n');
  const dismiss = PACKAGE.indexOf('action: persistent_notification.dismiss');
  assert.ok(create > 0 && orElse > create && dismiss > orElse, 'create when silent, dismiss otherwise');
  assert.doesNotMatch(PACKAGE, /^    conditions:/m, 'a condition on silence would skip the dismiss');
});

test('the optional notify action is a helper kept across restarts, and a wrong one does not stop the automation', () => {
  const helper = /^input_text:\n  hass_updates_notify:\n([\s\S]*?)(?=^\S)/m.exec(PACKAGE.replace(/^\s*#.*\n/gm, ''));
  assert.ok(helper, 'input_text.hass_updates_notify');
  assert.doesNotMatch(helper[1], /^    initial:/m, 'an initial value would clear the setting on every restart');
  assert.match(PACKAGE, /states\('input_text\.hass_updates_notify'\)/);
  assert.match(PACKAGE, /- action: "\{\{ notify_action \}\}"\n\s+continue_on_error: true\n/);
});
