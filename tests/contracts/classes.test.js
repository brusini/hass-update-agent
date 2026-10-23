'use strict';
// Contract between HASS Updates 3 · Verdict buttons and HASS Updates 4 · Install and verify on the update classes:
// «Install» approves exactly the classes the Installer installs. A class approved but not installed hangs in
// `approved` (history §8 item 40); a class installed but not approved is dead code.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const f3 = require('../hass-updates-3/fixtures');
const f4 = require('../hass-updates-4/fixtures');

const CLASSES = ['addon', 'core', 'os', 'supervisor', 'hacs'];
const code = (wf, name) => wf.nodes.find(n => n.name === name).parameters.jsCode;
const list = (js, where) => {
  const m = /const INSTALL_CLASSES = (?:new Set\()?\[([^\]]*)\]/.exec(js);
  assert.ok(m, `INSTALL_CLASSES not found in ${where}`);
  return m[1].match(/'(\w+)'/g).map(s => s.slice(1, -1)).sort();
};

test('both workflows name the same installable classes', () => {
  const wf3 = list(code(f3.WF, 'Code: plan decision'), 'HASS Updates 3 → Code: plan decision');
  const wf4 = list(code(f4.WF, 'Code: plan run'), 'HASS Updates 4 → Code: plan run');
  assert.deepEqual(wf3, wf4);
  assert.deepEqual(wf4, ['addon', 'core']);
});

test('per class: what «Install» does and what the Installer does with an approved row', async () => {
  const press = (UpdateClass, action) => runCode({ workflow: f3.WF, node: 'Code: plan decision', now: f3.NOW,
    input: [f3.row({ UpdateClass })], refs: { 'Code: parse press': [f3.parsed({ action })] } }).then(r => r.items[0]);
  const plan = UpdateClass => runCode({ workflow: f4.WF, node: 'Code: plan run', now: f4.NOW,
    input: [f4.row({ UpdateClass })] }).then(r => r.items[0]._action);

  const got = {};
  for (const c of CLASSES) {
    const install = await press(c, 'install');
    got[c] = { approves: install._actionable, manual: install._manual, installs: await plan(c) === 'install' };
    for (const action of ['skip', 'snooze7']) {
      assert.equal((await press(c, action))._actionable, true, `${c}: ${action} works on every class`);
    }
  }
  const auto = { approves: true, manual: false, installs: true };
  const byHand = { approves: false, manual: true, installs: false };
  assert.deepEqual(got, { addon: auto, core: auto, os: byHand, supervisor: byHand, hacs: byHand });
  for (const c of CLASSES) assert.equal(got[c].approves, got[c].installs, `${c}: approved and installed must agree`);
});
