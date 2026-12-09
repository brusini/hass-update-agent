'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, NOW, row, parsed } = require('./fixtures');

const plan = (rowJson, pressOver = {}) => runCode({
  workflow: WF, node: 'Code: plan decision', input: [rowJson], now: NOW,
  refs: { 'Code: parse press': [parsed(pressOver)] },
}).then(r => r.items[0]);

test('install approves the row for the Installer, decided by the user', async () => {
  const out = await plan(row());
  assert.equal(out._actionable, true);
  assert.equal(out._rowId, 2925);
  assert.equal(out._expectedStatus, 'awaiting_approval');
  assert.equal(out.Status, 'approved');
  assert.equal(out.DecisionBy, 'user');
  assert.equal(out.SnoozeUntil, null);
  assert.equal(out.name, 'Plex Media Server Update');
  assert.equal(out.targetVersion, '4.1.1');
});

test('skip is terminal, decided by the user', async () => {
  const out = await plan(row(), { action: 'skip' });
  assert.equal(out.Status, 'skipped');
  assert.equal(out.DecisionBy, 'user');
});

test('snooze7 returns the row to discovered with SnoozeUntil in 7 days', async () => {
  const out = await plan(row(), { action: 'snooze7' });
  assert.equal(out.Status, 'discovered');
  assert.equal(out.DecisionBy, null);
  assert.equal(out.SnoozeUntil, '2026-09-24T11:00:00.000Z');
});

test('a row WF1 closed or a press already decided is not actionable', async () => {
  for (const Status of ['superseded', 'resolved_externally', 'gone', 'approved', 'skipped', 'discovered', 'done', 'failed']) {
    const out = await plan(row({ Status }));
    assert.equal(out._actionable, false, Status);
    assert.equal(out._currentStatus, Status);
  }
});

test('a waiting row takes the verdict buttons: the owner overrides "wait" (decision 25.09)', async () => {
  for (const [action, Status] of [['install', 'approved'], ['skip', 'skipped'], ['snooze7', 'discovered']]) {
    const out = await plan(row({ Status: 'waiting' }), { action });
    assert.equal(out._actionable, true, action);
    assert.equal(out._expectedStatus, 'waiting');
    assert.equal(out.Status, Status, action);
  }
});

test('the verdict buttons leave VerifyResult as it was read', async () => {
  const out = await plan(row({ VerifyResult: null }));
  assert.equal(out.VerifyResult, null);
});

test('Problem marks a done row VerifyResult = problem and keeps everything else', async () => {
  const out = await plan(row({ Status: 'done', VerifyResult: 'ok', DecisionBy: 'user', SnoozeUntil: null }),
    { action: 'problem' });
  assert.equal(out._actionable, true);
  assert.equal(out._expectedStatus, 'done');
  assert.equal(out.Status, 'done');
  assert.equal(out.VerifyResult, 'problem');
  assert.equal(out.DecisionBy, 'user');
  assert.equal(out.SnoozeUntil, null);
});

test('Problem acts only on a done row', async () => {
  for (const Status of ['awaiting_approval', 'waiting', 'approved', 'installing', 'verifying', 'failed', 'superseded']) {
    const out = await plan(row({ Status }), { action: 'problem' });
    assert.equal(out._actionable, false, Status);
  }
  const twice = await plan(row({ Status: 'done', VerifyResult: 'problem' }), { action: 'problem' });
  assert.equal(twice._actionable, true, 'a second press writes the same value again');
  assert.equal(twice.VerifyResult, 'problem');
});

// ── Reboot under the message of a new OS (history §8 item 72) ──

test('Reboot on a row that waits for it: verifying, VerifyResult reboot, the rest as read', async () => {
  const waiting = row({ UpdateClass: 'os', Status: 'awaiting_reboot', DecisionBy: 'user', VerifyResult: null,
    SnoozeUntil: null, TargetVersion: '18.4', FriendlyName: 'Home Assistant Operating System Update' });
  const out = await plan(waiting, { action: 'reboot' });
  assert.equal(out._actionable, true);
  assert.equal(out._expectedStatus, 'awaiting_reboot');
  assert.equal(out.Status, 'verifying');
  assert.equal(out.VerifyResult, 'reboot');
  assert.equal(out.DecisionBy, 'user');
  assert.equal(out.SnoozeUntil, null);
});

test('Reboot on a row in any other status writes nothing', async () => {
  for (const Status of ['verifying', 'done', 'failed', 'approved', 'awaiting_approval']) {
    const out = await plan(row({ UpdateClass: 'os', Status }), { action: 'reboot' });
    assert.equal(out._actionable, false, Status);
    assert.equal(out._manual, false, Status);
    assert.equal(out._currentStatus, Status);
  }
});

// ── classes the Installer does not handle (history §8 item 40) ──

test('Install on core is approved like an add-on', async () => {
  const out = await plan(row({ UpdateClass: 'core', EntityId: 'update.home_assistant_core_update' }));
  assert.equal(out._actionable, true);
  assert.equal(out._manual, false);
  assert.equal(out._installable, true);
  assert.equal(out.Status, 'approved');
});

// History §8 item 72: the Installer writes a new OS and asks for a reboot with a button.
test('Install on os is approved like an add-on', async () => {
  for (const UpdateClass of ['os', 'OS']) {
    const out = await plan(row({ UpdateClass, EntityId: 'update.home_assistant_operating_system_update' }));
    assert.equal(out._actionable, true, UpdateClass);
    assert.equal(out._manual, false);
    assert.equal(out._installable, true);
    assert.equal(out.Status, 'approved');
    assert.equal(out._class, 'os');
  }
});

// History §8 item 74: the Installer downloads a HACS update and asks for a restart of HA with a button.
test('Install on hacs is approved like an add-on', async () => {
  const out = await plan(row({ UpdateClass: 'hacs', EntityId: 'update.sonoff_lan_update' }));
  assert.equal(out._actionable, true);
  assert.equal(out._manual, false);
  assert.equal(out._installable, true);
  assert.equal(out.Status, 'approved');
  assert.equal(out._class, 'hacs');
});

test('Install on supervisor writes nothing and is marked manual', async () => {
  for (const UpdateClass of ['supervisor', '', null]) {
    for (const Status of ['awaiting_approval', 'waiting']) {
      const out = await plan(row({ UpdateClass, Status }));
      assert.equal(out._actionable, false, `${UpdateClass} ${Status}`);
      assert.equal(out._manual, true, `${UpdateClass} ${Status}`);
      assert.equal(out._installable, false, `${UpdateClass} ${Status}`);
      assert.equal(out._currentStatus, Status);
    }
  }
});

test('skip and snooze work on every class', async () => {
  for (const UpdateClass of ['os', 'hacs', 'core']) {
    for (const [action, Status] of [['skip', 'skipped'], ['snooze7', 'discovered']]) {
      const out = await plan(row({ UpdateClass }), { action });
      assert.equal(out._actionable, true, `${UpdateClass} ${action}`);
      assert.equal(out._manual, false);
      assert.equal(out.Status, Status);
    }
  }
});

test('Install on a manual class whose row is already closed is simply not current', async () => {
  const out = await plan(row({ UpdateClass: 'hacs', Status: 'resolved_externally' }));
  assert.equal(out._actionable, false);
  assert.equal(out._manual, false);
});

// ── Cancel (history §8 item 56) ──

test('cancel takes an approval back: the row returns to the status of its verdict', async () => {
  for (const [Verdict, back] of [['install', 'awaiting_approval'], ['wait', 'waiting'], [null, 'awaiting_approval']]) {
    const out = await plan(row({ Status: 'approved', DecisionBy: 'user', Verdict, VerifyResult: null }), { action: 'cancel' });
    assert.equal(out._actionable, true, String(Verdict));
    assert.equal(out._expectedStatus, 'approved');
    assert.equal(out.Status, back, String(Verdict));
    assert.equal(out.DecisionBy, null);
    assert.equal(out.SnoozeUntil, null);
    assert.equal(out.VerifyResult, null);
  }
});

test('cancel acts only on an approved row: once the Installer has started it is too late', async () => {
  for (const Status of ['awaiting_approval', 'waiting', 'installing', 'verifying', 'done', 'failed', 'superseded']) {
    const out = await plan(row({ Status }), { action: 'cancel' });
    assert.equal(out._actionable, false, Status);
    assert.equal(out._manual, false);
  }
});

test('the plan names the action for the reply', async () => {
  for (const action of ['install', 'skip', 'snooze7', 'cancel', 'problem']) {
    assert.equal((await plan(row(), { action }))._action, action);
  }
});

test('a missing row (Always Output Data gives an empty item) is not actionable', async () => {
  const out = await plan({});
  assert.equal(out._actionable, false);
  assert.equal(out._currentStatus, 'not found');
  assert.equal(out._expectedStatus, null);
});

test('the status is compared case-insensitively but the compare-and-set uses it as stored', async () => {
  const out = await plan(row({ Status: 'Awaiting_Approval' }));
  assert.equal(out._actionable, true);
  assert.equal(out._expectedStatus, 'Awaiting_Approval');
});

test('Table: write decision maps exactly the columns the plan returns', () => {
  const write = WF.nodes.find(n => n.name === 'Table: write decision');
  const { value, schema } = write.parameters.columns;
  assert.deepEqual(Object.keys(value).sort(), ['DecisionBy', 'SnoozeUntil', 'Status', 'VerifyResult']);
  for (const [k, expr] of Object.entries(value)) assert.equal(expr, `={{ $json.${k} }}`);
  assert.deepEqual(schema.filter(c => !c.removed).map(c => c.id).sort(), ['DecisionBy', 'SnoozeUntil', 'Status', 'VerifyResult']);
});

test('the plan carries no text: Code: build answer words the answer in the locale', async () => {
  for (const action of ['install', 'skip', 'snooze7', 'cancel', 'problem']) {
    assert.ok(!('label' in await plan(row(), { action })), action);
  }
});

// History §8 item 91: a press Code: sync buttons fetched after n8n had been away may be hours old.
test('a late press is never actionable, whatever it would do; the plan says so', async () => {
  for (const [action, Status] of [['install', 'awaiting_approval'], ['reboot', 'awaiting_reboot'], ['cancel', 'approved']]) {
    const out = await plan(row({ Status, UpdateClass: action === 'reboot' ? 'os' : 'addon' }), { action, _late: true });
    assert.equal(out._actionable, false, action);
    assert.equal(out._late, true, action);
    assert.equal(out._currentStatus, Status, action);
  }
  assert.equal((await plan(row())).__late, undefined);
  assert.equal((await plan(row()))._late, false);
});
