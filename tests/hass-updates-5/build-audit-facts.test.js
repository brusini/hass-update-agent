'use strict';
// Code: build audit facts on the real tables of 27.09 (hass-tables-2026-09-27.json): the window, the cases and their labels, the configurations,
// the package for the model.
const test = require('node:test');
const assert = require('node:assert/strict');
const { TABLES, clone, audit, buildFacts } = require('./fixtures');

const facts = async (o) => (await buildFacts(o)).items[0];
const row = (id) => TABLES.updates.find(r => r.id === id);

test('the first audit takes the whole log: nine cases, labelled by what the owner did', async () => {
  const out = await facts();
  assert.equal(out.periodFrom, '2026-09-16T11:16:40.573Z');   // 1 ms before the first log row
  assert.equal(out.periodTo, '2026-10-01T20:00:00.000Z');
  assert.equal(out.executionMode, 'production');
  assert.equal(out.hasCases, true);
  const got = Object.fromEntries(Object.entries(out.facts.cases)
    .map(([id, c]) => [id, [c.decision, c.result, c.decisive, c.agreement, c.stability, c.config]]));
  assert.deepEqual(got, {
    C2925: ['install', 'ok', 'V7', 'agree', 'stable', 'legacy'],     // plex: three calls, high → medium, all install
    C2934: ['install', 'ok', 'V8', 'agree', 'stable', 'legacy'],
    C2945: ['none', 'superseded', 'V6', 'n/a', 'stable', 'legacy'],  // core 2026.9.2: verdicts of manual runs only
    C2941: ['snooze', 'open', 'V13', 'n/a', 'stable', '146cca382bbee4'],
    C2950: ['snooze', 'open', 'V14', 'n/a', 'stable', '1456ba9c3c9a2f'],
    C2955: ['none', 'open', 'V11', 'n/a', 'single', 'legacy'],
    C2948: ['install', 'ok', 'V12', 'agree', 'single', 'legacy'],
    C2956: ['snooze', 'open', 'V15', 'n/a', 'single', '1456ba9c3c9a2f'],
    C2958: ['snooze', 'open', 'V16', 'n/a', 'single', '1456ba9c3c9a2f'],
  });
  assert.equal(out.cases, 9);
  assert.equal(out.labelled, 3);   // a snooze is not a decision
  assert.deepEqual(out.facts.summary.agreement, { agree: 3, disagree: 0 });
});

test('the decisive verdict is the one whose AnalyzedAt the update row carries', async () => {
  const out = await facts();
  // plex: three calls (V1, V4 on 16.09, V7 on 17.09); the row was written back by the call of 17.09.
  assert.equal(out.facts.cases.C2925.verdicts, 3);
  assert.equal(out.facts.cases.C2925.decisive, 'V7');
  assert.equal(out.facts.verdicts.V7.decisive, true);
  assert.equal(out.facts.verdicts.V1.decisive, false);
  assert.equal(out.facts.verdicts.V7['s.addon_state'], 'started');
  assert.equal('s.addon_state' in out.facts.verdicts.V1, false);   // signals on decisive verdicts only
});

test('versions, release rhythm and the entity history', async () => {
  const c = (await facts()).facts.cases.C2945;   // core 2026.9.2 → 2026.9.3 after 6.5 days
  assert.equal(c.next_version, '2026.9.3');
  assert.equal(c.next_version_days, 6.5);
  assert.equal(c.median_gap_days, 4.5);
  assert.equal(c.entity_verdicts, 3);
  assert.equal(c.entity_waits, 3);
  const g = (await facts()).facts.cases.C2958;
  assert.equal(g.next_version, null);
  assert.equal(g.config_current, true);
  assert.equal((await facts()).facts.cases.C2941.config_current, false);   // Mosquitto ran on 146cca…, fixed since
});

test('rows closed before any verdict are counted per entity with the auto-update flag', async () => {
  const out = await facts();
  assert.deepEqual(out.facts.unjudged, {
    'update.glances_update': { auto_update: false, superseded: 1 },
    'update.n8n_update': { auto_update: true, superseded: 8, resolved_externally: 1 },
    'update.sonoff_lan_update': { auto_update: false, superseded: 1 },
    'update.advanced_ssh_web_terminal_update': { auto_update: true, resolved_externally: 1 },
  });
  assert.equal(out.facts.summary.unjudged_rows, 12);
});

test('the window starts at the last production audit with a usable answer', async () => {
  const out = await facts({ audits: [
    audit({ id: 1, PeriodTo: '2026-09-20T00:00:00.000Z' }),
    audit({ id: 2, PeriodTo: '2026-09-24T00:00:00.000Z' }),
    audit({ id: 3, PeriodTo: '2026-09-26T00:00:00.000Z', ExecutionMode: 'test' }),                  // a manual run
    audit({ id: 4, PeriodTo: '2026-09-27T00:00:00.000Z', ModelError: 'model call failed: 529' }),   // no answer
  ] });
  assert.equal(out.periodFrom, '2026-09-24T00:00:00.000Z');
  // Verdicts or changes after 24.09: Duck DNS (installed 24.09), the four snoozed rows. Plex, zigbee2mqtt and the
  // core rows last changed before.
  assert.deepEqual(Object.keys(out.facts.cases).sort(), ['C2941', 'C2948', 'C2950', 'C2956', 'C2958']);
});

test('the previous audit reaches the package and the checker as P1…', async () => {
  const findings = [{ kind: 'known', title: 'Mosquitto: no notes', cases: ['C2941'], history_item: 34 }];
  const out = await facts({ audits: [audit({ Findings: JSON.stringify(findings) })] });
  assert.deepEqual(out.previous, [{ id: 'P1', kind: 'known', title: 'Mosquitto: no notes', cases: ['C2941'] }]);
  assert.match(out.package, /<previous_audit>\n2026-09-16 – 2026-09-24\nP1 \[known\] Mosquitto: no notes — C2941\n<\/previous_audit>/);
});

test('an empty log: no cases, the model is not called', async () => {
  const out = await facts({ log: [] });
  assert.equal(out.hasCases, false);
  assert.equal(out.cases, 0);
  assert.equal(out.periodFrom, out.periodTo);
});

test('a snooze answers the verdict only when pressed after it', async () => {
  const updates = clone(TABLES.updates);
  // Mosquitto snoozed on 20.09, then analysed again on 25.09: the press answered the older verdict.
  updates.find(r => r.id === 2941).SnoozeUntil = '2026-09-27T08:00:00.000Z';
  assert.equal((await facts({ updates })).facts.cases.C2941.decision, 'none');
});

test('an install outside the pipeline: auto-update when the entity has it on, else manual', async () => {
  const updates = clone(TABLES.updates);
  Object.assign(updates.find(r => r.id === 2958), { Status: 'resolved_externally' });
  assert.equal((await facts({ updates })).facts.cases.C2958.decision, 'manual');
  updates.filter(r => r.EntityId === 'update.glances_update').forEach(r => { r.AutoUpdate = true; });
  const c = (await facts({ updates })).facts.cases.C2958;
  assert.equal(c.decision, 'auto');
  assert.equal(c.result, 'installed');
  assert.equal(c.labelled, false);
});

test('owner labels: skip, skip in the HA UI, a problem after the install', async () => {
  const labels = async (over) => {
    const updates = clone(TABLES.updates);
    Object.assign(updates.find(r => r.id === 2958), over);
    const c = (await facts({ updates })).facts.cases.C2958;
    return [c.decision, c.result, c.labelled, c.agreement];
  };
  assert.deepEqual(await labels({ Status: 'skipped', DecisionBy: 'user', SnoozeUntil: null }), ['skip', 'skipped', true, 'agree']);
  assert.deepEqual(await labels({ Status: 'skipped_externally', SnoozeUntil: null }), ['skip_ha', 'skipped', true, 'agree']);
  assert.deepEqual(await labels({ Status: 'done', DecisionBy: 'user', VerifyResult: 'problem' }), ['install', 'problem', true, 'disagree']);
});

test('a verdict flip counts only on the same signals and configuration', async () => {
  const log = clone(TABLES.log);
  const v15 = log.find(v => v.id === 15), v16 = log.find(v => v.id === 16);
  // A second call on the Glances row with the same signals and configuration, verdict install.
  log.push({ ...clone(v16), id: 17, AnalyzedAt: '2026-09-28T19:33:00.000Z', Verdict: 'install' });
  assert.equal((await facts({ log })).facts.cases.C2958.stability, 'flip');
  log[log.length - 1].ConfigHash = v15.ConfigHash === v16.ConfigHash ? '0000000000000a' : v15.ConfigHash;
  assert.equal((await facts({ log })).facts.cases.C2958.stability, 'unattributed');
  log[log.length - 1].ConfigHash = null;   // legacy
  assert.equal((await facts({ log })).facts.cases.C2958.stability, 'unattributed');
});

test('the package: documents first, the material to act on last, each configuration part once', async () => {
  const out = await facts();
  const p = out.package;
  const at = ['<documents>', '<configuration_texts>', '<previous_audit>', '<period>', '<facts>', '<case_details>'].map(t => p.indexOf(t));
  assert.ok(at.every((x, i) => x >= 0 && (i === 0 || x > at[i - 1])), at.join(' '));
  assert.ok(p.endsWith('Audit the cases above and answer with the JSON object described in the system prompt.'));
  assert.match(p, /<document path="docs\/hass-update-agent\/history\.md">\n# /);
  const parts = [...p.matchAll(/<part name="(\w+)" hash="(\w+)">\n(.*)\n<\/part>/g)].map(m => [m[1], m[2], m[3]]);
  assert.deepEqual(parts.map(x => x[0]), ['agent', 'model', 'parser', 'tools', 'signals', 'validator', 'signals']);
  // Every text comes from the first row that logged it: row 13 all six, row 14 the new signals part.
  assert.deepEqual(parts.map(x => x[2]), ['<agent text of row 13>', '<model text of row 13>', '<parser text of row 13>',
    '<tools text of row 13>', '<signals text of row 13>', '<validator text of row 13>', '<signals text of row 14>']);
  assert.equal((p.match(/<case id="/g) || []).length, 9);
  assert.equal(out.facts.summary.details_omitted, 0);
});

test('over the size budget the oldest case details are left out, the facts stay', async () => {
  // The real package is ~173 k characters with ~43 k of architecture.md and ~29 k of case details. The filler takes the
  // package just over the budget whatever size history.md has grown to, so dropping the oldest details fits it again.
  const base = (await facts({ architecture: '' })).package.length;
  const out = await facts({ architecture: 'x'.repeat(600000 - base + 1000) });
  assert.ok(out.facts.summary.details_omitted > 0);
  assert.ok(out.package.length <= 600000, String(out.package.length));
  assert.equal(Object.keys(out.facts.cases).length, 9);
  assert.match(out.package, /older cases without details: package budget/);
});

test('history items that a "known" finding may cite: the shared numbering of §7 and §8 only', async () => {
  const history = ['# History', '## 6. Rejected alternatives', '3. **Rejected.**', '## 7. Open decisions', '1. **Core.**',
    '38. **Phase 4.**', '## 8. Open questions', '5. ~~**Closed.**~~ Closed 17.09.', '   34. **Indented.**',
    '## 9. Poller review', '2. **Not an item.**'].join('\n');
  assert.deepEqual((await facts({ history })).historyItems, [1, 38, 5, 34]);
  const real = (await facts()).historyItems;
  for (const n of [1, 4, 38, 5, 34, 61]) assert.ok(real.includes(n), String(n));
});

test('the audit prompt hash and the model come from the chain and model nodes', async () => {
  const out = await facts();
  assert.match(out.facts.audit.prompt_hash, /^[0-9a-f]{14}$/);
  assert.equal(out.facts.audit.model, 'claude-fable-5-1');
  assert.equal(out.model, 'claude-fable-5-1');
});

test('a manual run is marked test', async () => {
  assert.equal((await facts({ mode: 'test' })).executionMode, 'test');
});

test('an update row missing from the table is skipped, not a crash', async () => {
  const updates = TABLES.updates.filter(r => r.id !== 2958);
  const out = await facts({ updates });
  assert.equal(out.cases, 8);
  assert.equal(row(2958).Status, 'discovered');
});
