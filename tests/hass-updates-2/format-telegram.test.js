'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const EN = require('../../locales/en.json');
const { runCode } = require('../n8n-code-harness');
const { WF, row, coreRow, hacsRow, signals } = require('./fixtures');

const baseVerdict = (over = {}) => ({
  verdict: 'install', confidence: 'high', risk: 'low', autoAllowed: true, _valid: true,
  blocker: 'A patch release; the add-on is healthy.',
  reasons: ['Only a dependency update.'],
  manual_steps: ['Check the dashboard after the update.'],
  sources: ['https://github.com/hassio-addons/addon-glances/releases/tag/v0.22.2'],
  affected_components: [],
  _adjusted: [], _offDomain: [], _foreignRepo: [],
  ...over,
});

// `i18n` replaces the output of Code: pick locale outright; `table` is what Table: get all read.
const format = (verdictOver = {}, rowOver = {}, sigOver = {}, i18n = null, table = []) => runCode({
  workflow: WF, node: 'Code: format telegram',
  input: [{ ...row(rowOver), _signals: signals(sigOver), _verdict: baseVerdict(verdictOver) }],
  refs: { 'Table: get all': table, ...(i18n ? { 'Code: pick locale': [{ _i18n: i18n }] } : {}) },
}).then(r => r.items[0]);

const lines = (out) => out._tg.text.split('\n');

test('name first in monospace, then the divider, then the verdict', async () => {
  const out = await format();
  const [name, divider, verdict] = lines(out);
  assert.equal(name, '🧩 <code>Glances</code>  ·  0.22.0 → <b>0.22.2</b>');
  assert.equal(divider, '━━━━━━━━━━━━━━━━━━━━');
  assert.equal(verdict, '✅ <b>INSTALL</b>  ·  confidence high  ·  risk low  ·  <i>auto</i>');
  assert.equal(out._tg.length, out._tg.text.length);
  assert.equal(out.id, 2946);
});

test('wait and invalid verdict headers', async () => {
  const wait = await format({ verdict: 'wait', autoAllowed: false });
  assert.ok(lines(wait)[2].startsWith('⏳ <b>WAIT</b>'));
  assert.ok(!wait._tg.text.includes('<i>auto</i>'));
  const invalid = await format({ verdict: 'wait', _valid: false, autoAllowed: false });
  assert.ok(lines(invalid)[2].startsWith('⛔ <b>COULD NOT DECIDE</b>'));
});

test('the " Update" suffix is dropped; the entity id stands in for a missing name', async () => {
  assert.match(lines(await format({}, { FriendlyName: 'Zigbee2MQTT Update' }))[0], /<code>Zigbee2MQTT<\/code>/);
  assert.match(lines(await format({}, { FriendlyName: 'Update Checker' }))[0], /<code>Update Checker<\/code>/);
  assert.match(lines(await format({}, { FriendlyName: '' }))[0], /<code>update\.glances_update<\/code>/);
});

test('class, delta, ages and issue count on one line', async () => {
  const out = await format();
  assert.equal(lines(out)[3], 'addon · patch · in queue 8 d · release 5 d · issues 0');
});

test('a hotfix in an older line shows both ages; equal ages stay one queue age', async () => {
  const hotfix = await format({}, {}, { age_days: 20, version_age_days: 3 });
  assert.match(hotfix._tg.text, /version 3 d · line 20 d · release 5 d/);
  const same = await format({}, {}, { age_days: 8, version_age_days: 8 });
  assert.match(same._tg.text, /in queue 8 d · release/);
});

test('model text is HTML-escaped', async () => {
  const out = await format({ blocker: 'Crash if <config> & "x"', reasons: ['a < b'] }, { FriendlyName: 'A & B <x>' });
  assert.match(out._tg.text, /A &amp; B &lt;x&gt;/);
  assert.match(out._tg.text, /Crash if &lt;config&gt; &amp; "x"/);
  assert.match(out._tg.text, /a &lt; b/);
});

test('reasons and manual steps go into an expandable blockquote', async () => {
  const out = await format();
  assert.match(out._tg.text, /<blockquote expandable><b>Why<\/b>\n• Only a dependency update\.\n\n<b>By hand<\/b>\n• Check/);
});

test('corrections and components are visible', async () => {
  const out = await format({ _adjusted: ['No sources provided'], affected_components: ['mqtt'] });
  assert.match(out._tg.text, /⚠️ No sources provided/);
  assert.match(out._tg.text, /Affected: mqtt/);
});

test('source labels: issue, release tag, host; at most 5 links', async () => {
  const out = await format({ sources: [
    'https://github.com/home-assistant/core/issues/178284',
    'https://github.com/hassio-addons/addon-glances/releases/tag/v0.22.2',
    'https://www.home-assistant.io/blog/2026/09/03/release-20269/',
    'https://github.com/a/b/pull/7',
    'https://github.com/a/b/issues/8',
    'https://github.com/a/b/issues/9',
  ] });
  const t = out._tg.text;
  assert.match(t, />core #178284</);
  assert.match(t, />release v0\.22\.2</);
  assert.match(t, />home-assistant\.io</);
  assert.match(t, />b #7</);
  assert.equal((t.match(/<a href=/g) || []).length, 5);
});

test('too long: details are dropped first, with a note', async () => {
  const out = await format({
    reasons: Array.from({ length: 6 }, () => 'r'.repeat(400)),
    manual_steps: Array.from({ length: 6 }, () => 'm'.repeat(300)),
  });
  assert.ok(!out._tg.text.includes('<blockquote'));
  assert.match(out._tg.text, /<a href=/);
  assert.match(out._tg.text, /Shortened; the full analysis is in the table\./);
  assert.ok(out._tg.length <= 3900 + 60);
});

test('last resort: text is hard-cut below the Telegram limit', async () => {
  const out = await format({ blocker: 'b'.repeat(5000) });
  assert.ok(out._tg.length <= 4096);
  assert.ok(out._tg.text.endsWith('\n<i>…</i>'));
});

test('off-domain sources are shown by host', async () => {
  const out = await format({ _offDomain: ['https://www.reddit.com/r/homeassistant/abc', 'https://reddit.com/x', 'notaurl'] });
  assert.match(out._tg.text, /🌐 Sources outside trusted sites: reddit\.com, notaurl/);
  const none = await format();
  assert.ok(!none._tg.text.includes('🌐'));
});

test('the hard cut never splits an HTML entity', async () => {
  // '&' escapes to 5 characters; shifting the start by 0..4 puts the cut at every offset inside '&amp;'.
  for (let shift = 0; shift < 5; shift++) {
    const out = await format({ blocker: 'x'.repeat(shift) + '&'.repeat(3000) });
    assert.ok(!/&(?:a|am|amp)?\n<i>…<\/i>$/.test(out._tg.text), `shift ${shift}`);
  }
});

test('the verdict buttons are labelled here, for Telegram: send verdict', async () => {
  assert.deepEqual((await format())._tg.buttons, { install: '✅ Install', skip: '⏭ Skip', snooze7: '😴 +7 days' });
});

// History §8 items 72, 74: Telegram: send verdict always draws three buttons; under a class the Installer does not
// handle the first one says so, and HASS Updates 3 answers its press with where to install it.
test('«Install» only where the Installer installs; «By hand» under supervisor', async () => {
  for (const UpdateClass of ['addon', 'core', 'os', 'hacs']) {
    assert.equal((await format({}, { UpdateClass }, { update_class: UpdateClass }))._tg.buttons.install, '✅ Install', UpdateClass);
  }
  for (const UpdateClass of ['supervisor']) {
    const out = await format({}, { UpdateClass }, { update_class: UpdateClass });
    assert.deepEqual(out._tg.buttons, { install: '🖐 By hand', skip: '⏭ Skip', snooze7: '😴 +7 days' }, UpdateClass);
  }
});

test('a value outside the enum is shown as is', async () => {
  const out = await format({ confidence: 'unsure', risk: undefined, autoAllowed: false });
  assert.equal(lines(out)[2], '✅ <b>INSTALL</b>  ·  confidence unsure  ·  risk ');
});

// A pseudo-locale wraps every catalogue text in ⟦…⟧: whatever the card shows outside them is model text, data,
// markup or the GitHub term "issues", never a text of its own.
test('every text and button label comes from Code: pick locale', async () => {
  const strings = Object.fromEntries(Object.entries(EN).filter(([k]) => k !== '_meta').map(([k, v]) => [k, `⟦${v}⟧`]));
  const i18n = { locale: 'xx', requested: 'xx', language_name: 'Pseudo', quotes: ['‹', '›'], strings };
  const out = await format({ confidence: 'medium', risk: 'high', affected_components: ['mqtt'],
    _offDomain: ['https://reddit.com/x'], reasons: ['One.', ' Dismissed: #12 closed.'] }, {}, { age_days: 20, version_age_days: 3 }, i18n);
  const t = out._tg.text;
  assert.equal(lines(out)[2], '✅ <b>⟦INSTALL⟧</b>  ·  ⟦confidence ⟦medium⟧⟧  ·  ⟦risk ⟦high⟧⟧  ·  <i>⟦auto⟧</i>');
  assert.equal(lines(out)[3], 'addon · patch · ⟦version 3 d⟧ · ⟦line 20 d⟧ · ⟦release 5 d⟧ · issues 0');
  for (const s of ['⟦Affected: mqtt⟧', '🌐 ⟦Sources outside trusted sites: reddit.com⟧', '<b>⟦Why⟧</b>',
    '• ⟦Dismissed:⟧ #12 closed.', '<b>⟦By hand⟧</b>']) {
    assert.ok(t.includes(s), s);
  }
  assert.deepEqual(out._tg.buttons, { install: '✅ ⟦Install⟧', skip: '⏭ ⟦Skip⟧', snooze7: '😴 ⟦+7 days⟧' });
  const long = await format({ reasons: Array.from({ length: 6 }, () => 'r'.repeat(400)),
    manual_steps: Array.from({ length: 6 }, () => 'm'.repeat(300)) }, {}, {}, i18n);
  assert.ok(long._tg.text.endsWith('<i>⟦Shortened; the full analysis is in the table.⟧</i>'));
  const invalid = await format({ _valid: false }, {}, {}, i18n);
  assert.ok(lines(invalid)[2].startsWith('⛔ <b>⟦COULD NOT DECIDE⟧</b>'));
});

test('the codes of the validator are worded from the locale', async () => {
  const none = await format({ verdict: 'wait', _valid: false, autoAllowed: false, blocker: null, _fallback: 'no_verdict',
    _fallbackReason: 'Model output was not valid JSON.', reasons: ['Model output was not valid JSON.'], manual_steps: [] });
  assert.equal(lines(none)[5], 'No verdict received: Model output was not valid JSON.');
  const blank = await format({ blocker: null, _fallback: 'no_blocker' });
  assert.equal(lines(blank)[5], 'The model named no deciding fact.');
  const pseudo = { locale: 'xx', requested: 'xx', language_name: 'Pseudo', quotes: ['‹', '›'],
    strings: Object.fromEntries(Object.entries(EN).filter(([k]) => k !== '_meta').map(([k, v]) => [k, `⟦${v}⟧`])) };
  const worded = await format({ blocker: null, _fallback: 'no_verdict', _fallbackReason: 'x < y' }, {}, {}, pseudo);
  assert.equal(lines(worded)[5], '⟦No verdict received: x &lt; y⟧');
});

// History §8 item 88 (owner, 13.11): an integration from HACS may need its update to run on a new core, as Sonoff LAN
// 3.13.3 did for core 2026.11. A core verdict names the HACS updates still waiting in the table.
const sonoff = (over = {}) => hacsRow({ id: 3011, EntityId: 'update.sonoff_lan_update', FriendlyName: 'Sonoff LAN update',
  InstalledVersion: 'v3.13.2', TargetVersion: 'v3.13.3', ...over });
const coreCard = (table) => format({ verdict: 'wait', autoAllowed: false }, coreRow(), { update_class: 'core' }, null, table);
const hacsLine = (out) => lines(out).find(l => l.includes('Marketplace updates not installed yet'));

test('a core verdict names the HACS updates still waiting, one per entity, the newest row', async () => {
  const out = await coreCard([
    sonoff({ id: 2990, Status: 'superseded', TargetVersion: 'v3.13.1' }),
    sonoff({ Status: 'discovered' }),
    hacsRow({ Status: 'awaiting_approval' }),
    hacsRow({ id: 2950, EntityId: 'update.mushroom_update', FriendlyName: 'Mushroom Update', Status: 'skipped' }),
    hacsRow({ id: 2960, EntityId: 'update.card_mod_update', FriendlyName: 'card-mod Update', Status: 'done' }),
    row({ id: 3020, Status: 'awaiting_approval' }),
  ]);
  assert.equal(hacsLine(out), '⚠️ Marketplace updates not installed yet: apexcharts-card v2.2.3 → v2.2.4, '
    + 'Sonoff LAN v3.13.2 → v3.13.3. An integration from the Marketplace may need its update to run on the new core; '
    + 'approved, it is installed first.');
});

test('every live status counts as waiting; a newer live row of the same entity wins', async () => {
  for (const Status of ['discovered', 'waiting', 'awaiting_approval', 'approved', 'installing', 'verifying', 'awaiting_reboot']) {
    assert.ok(hacsLine(await coreCard([sonoff({ Status })])), Status);
  }
  const out = await coreCard([sonoff({ Status: 'waiting' }), sonoff({ id: 3015, Status: 'discovered', TargetVersion: 'v3.13.4' })]);
  assert.match(hacsLine(out), /: Sonoff LAN v3\.13\.2 → v3\.13\.4\. /);
});

test('no HACS line without a waiting HACS update, and none under another class', async () => {
  assert.equal(hacsLine(await coreCard([])), undefined);
  assert.equal(hacsLine(await coreCard([sonoff({ Status: 'skipped' }), sonoff({ id: 3012, Status: 'resolved_externally' })])), undefined);
  for (const UpdateClass of ['addon', 'os', 'hacs', 'supervisor']) {
    const out = await format({}, { UpdateClass }, { update_class: UpdateClass }, null, [sonoff({ Status: 'discovered' })]);
    assert.equal(hacsLine(out), undefined, UpdateClass);
  }
});

test('the HACS line is escaped and stays when the message is shortened', async () => {
  const out = await coreCard([sonoff({ Status: 'discovered', FriendlyName: 'A<b> update' })]);
  assert.match(hacsLine(out), /A&lt;b&gt; v3\.13\.2/);
  const long = await format({ verdict: 'wait', autoAllowed: false, reasons: ['x'.repeat(390)].concat(Array(12).fill('y'.repeat(390))) },
    coreRow(), { update_class: 'core' }, null, [sonoff({ Status: 'discovered' })]);
  assert.match(long._tg.text, /Shortened/);
  assert.ok(hacsLine(long));
});

test('a quote in a source URL is escaped in the href, the link stays whole (history §8 item 58)', async () => {
  const out = await format({ sources: ['https://github.com/hassio-addons/addon-glances/issues/7"><b>x'] });
  assert.ok(out._tg.text.includes('<a href="https://github.com/hassio-addons/addon-glances/issues/7&quot;&gt;&lt;b&gt;x">'), out._tg.text);
});

// ── The security line (issue #12) ──

const ORJSON = { title: 'Update Home Assistant Core to address orjson vulnerabilities', security: true, fixed: '2026.12.2', integrations: [], url: null };
const card = (over, notes, alerts) => runCode({
  workflow: WF, node: 'Code: format telegram',
  input: [{ ...over, _signals: signals({ update_class: over.UpdateClass, release_notes_text: notes }), _verdict: baseVerdict({ verdict: 'wait', autoAllowed: false }) }],
  refs: { 'Table: get all': [], ...(alerts ? { 'Code: check alerts': alerts } : {}) },
}).then(r => lines(r.items[0]));
const core = (InstalledVersion, TargetVersion) => coreRow({ InstalledVersion, TargetVersion });
const active = [{ state: 'active', installed: '2026.12.1', alerts: [ORJSON] }];

test('core 2026.12.1 → 2026.12.2: the card names the alert it closes, right under the name, a "wait" too', async () => {
  const out = await card(core('2026.12.1', '2026.12.2'), 'Bump orjson', active);
  assert.equal(out[1], '🔒 Closes a security alert: Update Home Assistant Core to address orjson vulnerabilities');
  assert.equal(out[2], '━━━━━━━━━━━━━━━━━━━━');
  assert.ok(out[3].startsWith('⏳ <b>WAIT</b>'));
});

test('a later target carries the fix too; a target before it does not', async () => {
  assert.match((await card(core('2026.9.4', '2026.12.3'), null, active))[1], /^🔒 Closes a security alert/);
  assert.equal((await card(core('2026.11.3', '2026.12.1'), null, active))[1], '━━━━━━━━━━━━━━━━━━━━');
  const noFix = [{ state: 'active', alerts: [{ ...ORJSON, fixed: null }] }];
  assert.equal((await card(core('2026.12.1', '2026.12.2'), null, noFix))[1], '━━━━━━━━━━━━━━━━━━━━');
});

test('core with alerts not checked: the card says so; no alert: no line', async () => {
  const unknown = '⚠️ Home Assistant security alerts could not be checked';
  assert.equal((await card(core('2026.12.1', '2026.12.2'), null, [{ state: 'unknown', alerts: [] }]))[1], unknown);
  assert.equal((await card(core('2026.12.1', '2026.12.2'), null, null))[1], unknown, 'the check did not run');
  assert.equal((await card(core('2026.12.1', '2026.12.2'), null, []))[1], '━━━━━━━━━━━━━━━━━━━━');
  assert.equal((await card(row(), null, [{ state: 'unknown', alerts: [] }]))[1], '━━━━━━━━━━━━━━━━━━━━', 'other classes have no feed');
});

test('release notes that name a security fix mark the card of every class', async () => {
  const os = row({ EntityId: 'update.home_assistant_operating_system_update', UpdateClass: 'os', InstalledVersion: '18.4', TargetVersion: '18.5' });
  assert.equal((await card(os, 'Home Assistant OS 18.5 is a **Raspberry Pi only** security release … the fix for CVE-2026-98432, a use-after-free'))[1],
    '🔒 Release notes name a security fix: CVE-2026-98432');
  assert.equal((await card(os, 'Home Assistant OS 18.4 is a bugfix and security release'))[1], '🔒 Release notes name a security fix');
  assert.equal((await card(row(), 'Do not follow symlinks (GHSA-74w8-9vgx-wqxg)'))[1], '🔒 Release notes name a security fix: GHSA-74w8-9vgx-wqxg');
  assert.match((await card(hacsRow(), 'CVE-2026-10001 CVE-2026-10002 cve-2026-10002 CVE-2026-10003 CVE-2026-10004'))[1],
    /: CVE-2026-10001, CVE-2026-10002, CVE-2026-10003, …$/);
  assert.match((await card(core('2026.12.2', '2026.12.3'), 'Fixes a vulnerability in the login page', []))[1], /^🔒 Release notes/);
});

test('a bot tag, a security camera or plain notes are no security fix', async () => {
  for (const notes of ['Update dependency aiohttp to v3.13.3 [SECURITY]', 'Add support for security cameras', 'Security panel: new icons', '', null]) {
    assert.equal((await card(row(), notes))[1], '━━━━━━━━━━━━━━━━━━━━', String(notes));
  }
});
