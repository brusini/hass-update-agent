'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, NOW, row, coreRow, osRow, hacsRow } = require('./fixtures');

const build = (items) => runCode({ workflow: WF, node: 'Code: build message', input: items, now: NOW })
  .then(r => r.items);

test('install started: a reply to the verdict message', async () => {
  const [out] = await build([row({ Status: 'verifying' })]);
  assert.equal(out._send, true);
  assert.equal(out.replyTo, 14);
  assert.equal(out.rowId, 2925);
  assert.equal(out.text, '⏳ Installing <b>Plex Media Server Update</b>: 4.1.0 → 4.1.1\nBackup requested before the install');
});

test('done with a backup slug', async () => {
  const [out] = await build([row({ Status: 'done', VerifyResult: 'ok', BackupSlug: '9a1c2b3d' })]);
  assert.equal(out.text, '✅ Installed: <b>Plex Media Server Update</b> 4.1.1\nBackup: <code>9a1c2b3d</code>');
});

test('done while the add-on stays not running as before (ok_not_running)', async () => {
  const [out] = await build([row({ Status: 'done', VerifyResult: 'ok_not_running', BackupSlug: '9a1c2b3d',
    Signals: JSON.stringify({ addon_state: 'error' }) })]);
  assert.equal(out.text, '✅ Installed: <b>Plex Media Server Update</b> 4.1.1\n'
    + 'Add-on not running — as before the update (was: error)\nBackup: <code>9a1c2b3d</code>');
  assert.equal(out._problemButton, true);
});

test('done, backup requested (Supervisor never names it: history §8 item 31)', async () => {
  const [out] = await build([row({ Status: 'done' })]);
  assert.match(out.text, /Backup: requested from HA$/);
});

// ── Log check of Code: check verify (history §8 item 67) ──

test('done with a clean log: no log line', async () => {
  const [out] = await build([row({ Status: 'done', VerifyResult: 'ok', Error: 'log: new=0 repeated=2 lines=9 window=20m' })]);
  assert.equal(out.text, '✅ Installed: <b>Plex Media Server Update</b> 4.1.1\nBackup: requested from HA');
});

test('done with new errors in the log: a warning with the lines, HTML escaped', async () => {
  const [out] = await build([row({ Status: 'done', VerifyResult: 'ok',
    Error: 'log: new=3 repeated=1 lines=40 window=21m | [11:45:00] ERROR: <db> is locked ×2 ‖ nginx: [emerg] host not found' })]);
  assert.equal(out.text, '✅ Installed: <b>Plex Media Server Update</b> 4.1.1\n'
    + '⚠️ New errors in the log after the start: 3\n'
    + '<code>[11:45:00] ERROR: &lt;db&gt; is locked ×2</code>\n'
    + '<code>nginx: [emerg] host not found</code>\n'
    + 'Backup: requested from HA');
  assert.equal(out._problemButton, true);
});

test('done, the log check failed: said plainly, without a warning sign', async () => {
  const cases = [
    ['log: not read (400 - "Invalid range header")', 'Log not checked: not read (400 - "Invalid range header")'],
    ['log: unparsed', 'Log not checked: format not recognised'],
    ['log: window short', 'Log not checked: the log does not reach back to the install'],
  ];
  for (const [error, line] of cases) {
    const [out] = await build([row({ Status: 'done', VerifyResult: 'ok', Error: error })]);
    assert.equal(out.text, `✅ Installed: <b>Plex Media Server Update</b> 4.1.1\n${line}\nBackup: requested from HA`);
  }
});

test('failed with a log part: the reason, then the log lines', async () => {
  const [out] = await build([row({ Status: 'failed', VerifyResult: 'timeout',
    Error: 'add-on not started 20 min after the install: installed 4.1.1, add-on stopped; '
      + 'log: new=1 repeated=0 lines=9 window=20m | [11:41:00] ERROR: Config file not found' })]);
  assert.match(out.text, /\nReason: add-on not started 20 min after the install: installed 4\.1\.1, add-on stopped\n/);
  assert.match(out.text, /\nFrom the log:\n<code>\[11:41:00\] ERROR: Config file not found<\/code>\nBackup: /);
});

test('failed, the log not read: said after the reason', async () => {
  const [out] = await build([row({ Status: 'failed', VerifyResult: 'timeout',
    Error: 'add-on not started 20 min after the install: x; log: not read (502 - Bad Gateway)' })]);
  assert.match(out.text, /\nReason: add-on not started 20 min after the install: x\nLog not checked: not read \(502 - Bad Gateway\)\n/);
});

test('failed: reason, backup and rollback hint, HTML escaped', async () => {
  const [out] = await build([row({ Status: 'failed', VerifyResult: 'timeout', BackupSlug: '9a1c2b3d',
    Error: 'update.install failed: 400 - <html>' })]);
  assert.match(out.text, /^❌ Install failed: <b>Plex Media Server Update<\/b> 4\.1\.1\n/);
  assert.match(out.text, /Reason: update\.install failed: 400 - &lt;html&gt;\n/);
  assert.match(out.text, /Backup: <code>9a1c2b3d<\/code>\n/);
  assert.match(out.text, /No automatic rollback/);
});

test('no backup support is said plainly', async () => {
  const [out] = await build([row({ Status: 'failed', SupportsBackup: false, Error: 'x' })]);
  assert.match(out.text, /Backup: not supported/);
});

test('a compare-and-set that matched nothing sends nothing', async () => {
  const [out] = await build([{}]);
  assert.equal(out._send, false);
  assert.equal(out.text, null);
  assert.equal(out.rowId, null);
});

test('a row without a verdict message is sent without a reply', async () => {
  const [out] = await build([row({ Status: 'done', TgMessageId: 0 })]);
  assert.equal(out._send, true);
  assert.equal(out.replyTo, 0);
});

// ── Core (history §8 item 40) ──

const CORE = '<b>Home Assistant Core Update</b>';

test('core, install started: says that HA restarts and when to worry', async () => {
  const [out] = await build([coreRow({ Status: 'verifying' })]);
  assert.equal(out.replyTo, 40);
  assert.equal(out.text, `⏳ Installing ${CORE}: 2026.9.4 → 2026.9.5\n`
    + 'Home Assistant will restart. A ✅ follows after the check; if it has not arrived within 2 hours, check HA.\n'
    + 'Backup requested before the install');
});

test('core, done with every integration loaded: no extra line; the problem button as for add-ons', async () => {
  const [out] = await build([coreRow({ Status: 'done', VerifyResult: 'ok', Error: 'ha: missing=0 loaded=148' })]);
  assert.equal(out.text, `✅ Installed: ${CORE} 2026.9.5\nBackup: requested from HA`);
  assert.equal(out._problemButton, true);
});

test('core, done with integrations that did not load: a warning with the domains, HTML escaped', async () => {
  const [out] = await build([coreRow({ Status: 'done', VerifyResult: 'ok', Error: 'ha: missing=2 loaded=146 | sonoff, <x>' })]);
  assert.equal(out.text, `✅ Installed: ${CORE} 2026.9.5\n`
    + '⚠️ Integrations present at the analysis did not load: 2 (for reference)\n'
    + '<code>sonoff, &lt;x&gt;</code>\n'
    + 'Backup: requested from HA');
});

test('core, done without a comparison: the reason is said', async () => {
  const cases = [
    ['ha: safe mode', '⚠️ Home Assistant is in safe mode: integrations were not compared'],
    ['ha: no baseline', 'Integrations were not compared: no list from the time of the analysis'],
    ['ha: not read (no component list)', 'Integrations were not compared: not read (no component list)'],
  ];
  for (const [error, line] of cases) {
    const [out] = await build([coreRow({ Status: 'done', VerifyResult: 'ok', Error: error })]);
    assert.equal(out.text, `✅ Installed: ${CORE} 2026.9.5\n${line}\nBackup: requested from HA`);
  }
});

test('core, rolled back: nothing to restore', async () => {
  const [out] = await build([coreRow({ Status: 'failed', VerifyResult: 'rolled_back',
    Error: 'Home Assistant restarted on 2026.9.4: the update was rolled back: installed 2026.9.4' })]);
  assert.match(out.text, /^❌ Install failed: <b>Home Assistant Core Update<\/b> 2026\.9\.5\nReason: Home Assistant restarted on 2026\.9\.4/);
  assert.match(out.text, /\nHome Assistant runs 2026\.9\.4 again: the update rolled back by itself\. No backup needs restoring\./);
  assert.doesNotMatch(out.text, /restore only/);
  assert.equal(out._problemButton, false);
});

test('core, recovery mode and timeout: how to get back to the old version, never "restore only this add-on"', async () => {
  const recovery = (await build([coreRow({ Status: 'failed', VerifyResult: 'recovery_mode', Error: 'Home Assistant started in recovery mode: x' })]))[0];
  assert.match(recovery.text, /\nHome Assistant started in recovery mode: check configuration\.yaml and restart\. Roll back to 2026\.9\.4: /);
  const timeout = (await build([coreRow({ Status: 'failed', VerifyResult: 'timeout', Error: 'not finished after 90 min: x' })]))[0];
  assert.match(timeout.text, /\nNo automatic rollback\. If Home Assistant runs 2026\.9\.4, nothing needs restoring\. Roll back to 2026\.9\.4: /);
  for (const m of [recovery, timeout]) {
    assert.match(m.text, /restore Home Assistant only, or <code>ha core update --version 2026\.9\.4<\/code>\.$/);
    assert.doesNotMatch(m.text, /this add-on/);
  }
});

test('an add-on keeps its texts: no restart line, the add-on rollback hint', async () => {
  const [started] = await build([row({ Status: 'verifying' })]);
  assert.doesNotMatch(started.text, /will restart/);
  const [failed] = await build([row({ Status: 'failed', VerifyResult: 'timeout', Error: 'x' })]);
  assert.match(failed.text, /restore only this add-on\.$/);
});

// ── The Problem button under the "installed" message (verdict audit step 2, 25.09) ──

test('only the "installed" message carries the problem button', async () => {
  const out = await build([row({ Status: 'done' }), row({ Status: 'verifying' }), row({ Status: 'failed' }), {},
    osRow({ Status: 'awaiting_reboot' })]);
  assert.deepEqual(out.map(o => o._problemButton), [true, false, false, false, false]);
  assert.deepEqual(out.map(o => o._rebootButton), [false, false, false, false, true]);
});

// ── OS (history §8 item 72) ──

test('OS, install started: says that a button will ask for the reboot', async () => {
  const [out] = await build([osRow({ Status: 'verifying' })]);
  assert.equal(out.text, '⏳ Installing <b>Home Assistant Operating System Update</b>: 18.2 → 18.4\n'
    + 'Once the new system is written, a message with a button asks you to reboot the host.\n'
    + 'Backup requested before the install');
  assert.equal(out.replyTo, 79);
});

test('OS, written: the reboot message with its button, as a reply to the verdict', async () => {
  const [out] = await build([osRow({ Status: 'awaiting_reboot' })]);
  assert.equal(out._send, true);
  assert.equal(out.text, '🔄 <b>Home Assistant Operating System Update</b> 18.4 is written next to the running system and starts '
    + 'after a reboot of the host. Press the button when it suits you: Home Assistant and n8n will be away for a few minutes.');
  assert.equal(out.rebootLabel, '🔄 Reboot');
  assert.equal(out.rowId, 3005);
  assert.equal(out.replyTo, 79);
});

test('OS, done: the integration check, the backup line and the way back to the old system', async () => {
  const [out] = await build([osRow({ Status: 'done', VerifyResult: 'ok', Error: 'ha: missing=1 loaded=148 | bluetooth' })]);
  assert.equal(out.text, '✅ Installed: <b>Home Assistant Operating System Update</b> 18.4\n'
    + '⚠️ Integrations present at the analysis did not load: 1 (for reference)\n<code>bluetooth</code>\n'
    + 'Backup: requested from HA\n'
    + 'To go back to 18.2: <code>ha os boot-slot other</code> in the terminal of Home Assistant; the host reboots into the old system.');
  assert.equal(out._problemButton, true);
});

test('OS, failed: rolled back, timed out or in recovery mode, each with its own advice, never the add-on one', async () => {
  const [rolled, late, recovery] = await build([
    osRow({ Status: 'failed', VerifyResult: 'rolled_back', Error: 'the host booted again and runs OS 18.2: the new system did not start' }),
    osRow({ Status: 'failed', VerifyResult: 'timeout', Error: 'OS 18.4 not written after 90 min' }),
    osRow({ Status: 'failed', VerifyResult: 'recovery_mode', Error: 'Home Assistant started in recovery mode' }),
  ]);
  assert.match(rolled.text, /\nThe host runs 18\.2 again: the new system did not start, and the bootloader went back to the old one\./);
  assert.match(late.text, /\nNo automatic rollback: the host runs 18\.2 until it boots the new system\. If Settings → System → Repairs asks for a reboot, <code>ha host reboot<\/code> in the terminal/);
  assert.match(recovery.text, /check configuration\.yaml and restart\. To go back to 18\.2: <code>ha os boot-slot other<\/code>/);
  for (const o of [rolled, late, recovery]) assert.doesNotMatch(o.text, /restore only this add-on/);
});

// ── HACS (history §8 item 74) ──

test('HACS, install started: says that an integration needs a restart and a card does not', async () => {
  const [out] = await build([hacsRow({ Status: 'verifying' })]);
  assert.equal(out.text, '⏳ Installing <b>Sonoff LAN Update</b>: v3.13.1 → v3.13.3\n'
    + 'An integration starts only after Home Assistant restarts: a message with a button will ask for it. '
    + 'A card or a theme needs no restart.\n'
    + 'No backup: not supported');
  assert.equal(out.replyTo, 86);
});

test('HACS, downloaded: the restart message with the Restart HA button, as a reply to the verdict', async () => {
  const [out] = await build([hacsRow({ Status: 'awaiting_reboot' })]);
  assert.equal(out._send, true);
  assert.equal(out._rebootButton, true);
  assert.equal(out.text, '🔄 <b>Sonoff LAN Update</b> v3.13.3 is downloaded and starts after Home Assistant restarts. '
    + 'Press the button when it suits you: Home Assistant will be away for a minute or two, n8n keeps running.');
  assert.equal(out.rebootLabel, '🔄 Restart HA');
  assert.equal(out.rowId, 3011);
  assert.equal(out.replyTo, 86);
});

test('HACS, done after the restart: the entries that failed and the way back to the old release', async () => {
  const [failed, clean] = await build([
    hacsRow({ Status: 'done', VerifyResult: 'ok', Error: 'ha: entries failed=1 of 42 | sonoff (setup_error)' }),
    hacsRow({ Status: 'done', VerifyResult: 'ok', Error: 'ha: entries failed=0 of 42' }),
  ]);
  assert.equal(failed.text, '✅ Installed: <b>Sonoff LAN Update</b> v3.13.3\n'
    + '⚠️ Integrations that did not set up after the restart: 1 (for reference)\n<code>sonoff (setup_error)</code>\n'
    + 'Backup: not supported\n'
    + 'To go back to v3.13.1: Settings → Marketplace → this repository → menu → Install another version → v3.13.1, then restart Home Assistant.');
  assert.equal(clean.text, '✅ Installed: <b>Sonoff LAN Update</b> v3.13.3\nBackup: not supported\n'
    + 'To go back to v3.13.1: Settings → Marketplace → this repository → menu → Install another version → v3.13.1, then restart Home Assistant.');
  assert.equal(failed._problemButton, true);
  assert.equal(failed._rebootButton, false);
});

test('HACS, a card or a theme done without a restart: says so instead of the way back', async () => {
  const [out] = await build([hacsRow({ Status: 'done', VerifyResult: 'ok', Error: null })]);
  assert.equal(out.text, '✅ Installed: <b>Sonoff LAN Update</b> v3.13.3\nBackup: not supported\n'
    + 'No restart needed: reload the dashboard in the browser or the app.');
});

test('HACS, failed: the way back with the restart command, or the recovery advice; never the add-on one', async () => {
  const [late, recovery] = await build([
    hacsRow({ Status: 'failed', VerifyResult: 'timeout', Error: 'Home Assistant did not restart within 240 min after the restart press' }),
    hacsRow({ Status: 'failed', VerifyResult: 'recovery_mode', Error: 'Home Assistant started in recovery mode' }),
  ]);
  assert.match(late.text, /\nNo automatic rollback\. To go back to v3\.13\.1: Settings → Marketplace → this repository → menu → Install another version → v3\.13\.1, then <code>ha core restart<\/code> in the terminal of Home Assistant\.$/);
  assert.match(recovery.text, /check configuration\.yaml and restart\. To go back to v3\.13\.1: Settings → Marketplace → this repository/);
  for (const o of [late, recovery]) assert.doesNotMatch(o.text, /restore only this add-on/);
});

test('wiring: done messages go through Telegram: send done, a written OS through Telegram: send reboot, the rest as before', () => {
  const c = WF.connections;
  const to = (name) => [{ node: name, type: 'main', index: 0 }];
  assert.deepEqual(c['IF: message needed'].main[0], to('IF: done message'));
  assert.deepEqual(c['IF: done message'].main[0], to('Telegram: send done'));
  assert.deepEqual(c['IF: done message'].main[1], to('IF: reboot message'));
  assert.deepEqual(c['IF: reboot message'].main[0], to('Telegram: send reboot'));
  assert.deepEqual(c['IF: reboot message'].main[1], to('Telegram: send result'));
  for (const send of ['Telegram: send done', 'Telegram: send reboot', 'Telegram: send result']) {
    assert.deepEqual(c[send].main[0], to('Skip: message sent'), send);
  }
  const node = (name) => WF.nodes.find(n => n.name === name);
  assert.equal(node('IF: done message').parameters.conditions.conditions[0].leftValue, '={{ $json._problemButton }}');
  assert.equal(node('IF: reboot message').parameters.conditions.conditions[0].leftValue, '={{ $json._rebootButton }}');
  const done = node('Telegram: send done');
  const reboot = node('Telegram: send reboot');
  const result = node('Telegram: send result');
  assert.equal(done.parameters.replyMarkup, 'inlineKeyboard');
  assert.deepEqual(done.parameters.inlineKeyboard.rows[0].row.buttons,
    [{ text: '={{ $json.problemLabel }}', additionalFields: { callback_data: '={{ $json.rowId }}:problem' } }]);
  assert.equal(reboot.parameters.replyMarkup, 'inlineKeyboard');
  assert.deepEqual(reboot.parameters.inlineKeyboard.rows,
    [{ row: { buttons: [{ text: '={{ $json.rebootLabel }}', additionalFields: { callback_data: '={{ $json.rowId }}:reboot' } }] } }]);
  // The three sends, pinned to what they must be: comparing one with the other passes when both change alike.
  for (const send of [done, reboot, result]) {
    assert.equal(send.parameters.chatId, '={{ $env.HASS_UPDATES_CHAT_ID }}', send.name);
    assert.equal(send.parameters.text, '={{ $json.text }}', send.name);
    assert.deepEqual(send.parameters.additionalFields, { appendAttribution: false, disable_web_page_preview: true,
      parse_mode: 'HTML', reply_to_message_id: '={{ $json.replyTo }}' }, send.name);
    assert.equal(send.retryOnFail, true, send.name);
    assert.equal(send.waitBetweenTries, 5000, send.name);
    assert.deepEqual(Object.values(send.credentials).map(c => c.name), ['Updates Bot'], send.name);
  }
});

test('the Problem button is labelled by Code: build message from the catalogue', async () => {
  const out = await build([row({ Status: 'done' }), {}]);
  assert.deepEqual(out.map(o => o.problemLabel), ['💥 Problem', '💥 Problem']);
});
