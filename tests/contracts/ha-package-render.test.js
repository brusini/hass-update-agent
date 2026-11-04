'use strict';
// The templates of the silence automation (ha/packages/hass_update_agent.yaml), rendered with Jinja2 as Home Assistant
// would: fresh stamps, one workflow silent, a stamp that was never set, and the once-a-day push. ha-package.test.js
// reads the package as text; none of these templates ran in a test before (mutation review of 30.10, history §8
// item 87). Needs python with jinja2; CI installs it and sets HASS_REQUIRE_JINJA, so the tests cannot skip there.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const PACKAGE = fs.readFileSync(path.join(__dirname, '..', '..', 'ha', 'packages', 'hass_update_agent.yaml'), 'utf8')
  .replace(/\r\n/g, '\n');
const RENDER = path.join(__dirname, 'ha-template.py');

// On Windows `python3` is often the Microsoft Store stub, which can hang instead of failing: ask `python` and `py` there.
const CANDIDATES = process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python'];
const PYTHON = CANDIDATES.find(p => spawnSync(p, ['-c', 'import jinja2'],
  { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] }).status === 0);
const skip = PYTHON ? false : 'python with jinja2 is not installed';
if (!PYTHON && process.env.HASS_REQUIRE_JINJA) throw new Error('HASS_REQUIRE_JINJA is set, but python with jinja2 is missing');

// A folded variable (`name: >-` and the lines indented below it) or a quoted one-liner.
function variable(name) {
  const folded = new RegExp(`^( *)${name}: >-\\n((?:\\1 +.*\\n|\\n)+)`, 'm').exec(PACKAGE);
  if (folded) return folded[2].split('\n').map(l => l.trim()).join('\n');
  const quoted = new RegExp(`^ *${name}: "(.*)"$`, 'm').exec(PACKAGE);
  if (quoted) return quoted[1];
  throw new Error(`no variable ${name} in the package`);
}
const conditions = [...PACKAGE.matchAll(/value_template: "(.*)"/g)].map(m => m[1]);
const CHECKS = [...PACKAGE.matchAll(/\['([^']+)', '(input_datetime\.\w+)', (\d+)\]/g)]
  .map(([, label, entity, limit]) => [label, entity, Number(limit)]);

const NOW = Date.parse('2026-11-03T12:30:00Z');
const stamp = (secondsAgo) => ({ state: new Date(NOW - secondsAgo * 1000).toISOString().slice(0, 19).replace('T', ' '),
  attributes: { timestamp: (NOW - secondsAgo * 1000) / 1000 } });

function render(stamps, notify = '') {
  const states = { 'input_text.hass_updates_notify': { state: notify } };
  for (const [entity, s] of Object.entries(stamps)) if (s) states[entity] = s;
  const steps = [['silent', variable('silent')], ['push', variable('push')], ['notify_action', variable('notify_action')],
    ['notify_now', conditions[0]], ['push_now', conditions[1]]];
  const r = spawnSync(PYTHON, [RENDER], { input: JSON.stringify({ now: new Date(NOW).toISOString(), states,
    vars: { checks: CHECKS }, steps }), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
const POLL = 'input_datetime.hass_updates_last_poll';
const EVALUATE = 'input_datetime.hass_updates_last_evaluate';
const INSTALL = 'input_datetime.hass_updates_last_install_check';
const fresh = { [POLL]: stamp(15 * 3600), [EVALUATE]: stamp(14 * 3600), [INSTALL]: stamp(600) };

test('the package has the templates this test renders', () => {
  assert.equal(CHECKS.length, 3);
  assert.equal(conditions.length, 2);
  assert.match(conditions[0], /silent/);
  assert.match(conditions[1], /push/);
});

test('every stamp in time: nothing is silent, the notification is dismissed', { skip }, () => {
  const r = render(fresh);
  assert.equal(r.silent, '');
  assert.equal(r.push, '');
  assert.equal(r.notify_now, 'False');
});

test('the install check silent for 90 minutes: named in the notification and pushed, with its last stamp', { skip }, () => {
  const r = render({ ...fresh, [INSTALL]: stamp(5400) }, '  notify.mobile_app_phone  ');
  assert.equal(r.silent, `HASS Updates 4 · Install and verify (last stamp: ${stamp(5400).state})`);
  assert.equal(r.push, r.silent);
  assert.equal(r.notify_now, 'True');
  assert.equal(r.notify_action, 'notify.mobile_app_phone');
  assert.equal(r.push_now, 'True');
});

test('still silent three hours later: the notification stays, the push waits for the next day', { skip }, () => {
  const r = render({ ...fresh, [INSTALL]: stamp(3 * 3600) }, 'notify.mobile_app_phone');
  assert.match(r.silent, /^HASS Updates 4 · Install and verify/);
  assert.equal(r.push, '');
  assert.equal(r.push_now, 'False');
});

test('a day after the silence began: pushed once more', { skip }, () => {
  const r = render({ ...fresh, [POLL]: stamp(93600 + 86400 + 1800) }, 'notify.mobile_app_phone');
  assert.match(r.push, /^HASS Updates 1 · Poll HA \(last stamp: /);
});

test('a helper that was never stamped counts as silent', { skip }, () => {
  const r = render({ [POLL]: { state: 'unknown', attributes: {} }, [EVALUATE]: stamp(3600), [INSTALL]: stamp(60) });
  assert.equal(r.silent, 'HASS Updates 1 · Poll HA (last stamp: unknown)');
});

test('no notify action, or one that is not a notify action: the push is not sent', { skip }, () => {
  for (const notify of ['', 'persistent_notification.create']) {
    const r = render({ ...fresh, [INSTALL]: stamp(5400) }, notify);
    assert.equal(r.push_now, 'False', JSON.stringify(notify));
  }
});
