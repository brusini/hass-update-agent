'use strict';
// Code: check findings: the answer's shape, and every finding's cases and claims against the facts of the tables of 27.09.
const test = require('node:test');
const assert = require('node:assert/strict');
const { audit, buildFacts, checkFindings } = require('./fixtures');

let FACTS;
const facts = async () => (FACTS = FACTS || (await buildFacts({ audits: [audit({ PeriodTo: '2026-09-10T00:00:00.000Z',
  Findings: JSON.stringify([{ kind: 'new', title: 'Core waits forever', cases: ['C2900'] }]) })] })).items[0]);
const check = async (input, f) => (await checkFindings(f || await facts(), input)).items[0];
const answer = (findings, summary = 'The adviser worked steadily.') => ({ text: JSON.stringify({ summary, findings }) });
const finding = (over = {}) => ({
  kind: 'new', structural: false, title: 'Glances in state error', detail: 'The wait verdict rests on the state of the add-on.',
  advice: 'Owner\'s step: look at the add-on log.', cases: ['C2958'],
  claims: [{ ref: 'V16', key: 's.addon_state', value: 'error' }], history_item: null, previous: null, ...over,
});

// The answer of Fable 5.1 in the probe (execution 3998, 27.09), on the same case; its texts translated into
// English (23.10), the structure, the claims and the cases as given.
const PROBE = '{"summary": "The only verdict of the period is correct: wait because the Glances add-on is in state error; the release 0.23.0 itself is clean (no breaking changes, no issues). The rules need no change — only an owner action lifts the block. Five searches instead of four, with a repeat, is a detail.", "findings": [{"kind": "new", "structural": false, "title": "Glances in state error: the rules do not lift the wait", "detail": "The wait verdict on C2958 rests on addon_state «error», not on the release: notes without breaking changes, no issues. While the add-on is not running, every re-analysis gives wait, the row stays open (snooze) and the lag grows.", "advice": "Owner\'s step: read the Glances log and fix the cause of the error; if the add-on is not needed, stop or remove it; otherwise install 0.23.0 by hand (there is a backup), the PID fix may concern the error.", "cases": ["C2958"], "claims": [{"ref": "C2958", "key": "s.addon_state", "value": "error"}, {"ref": "V16", "key": "verdict", "value": "wait"}, {"ref": "C2958", "key": "decision", "value": "snooze"}, {"ref": "C2958", "key": "s.release_notes_truncated", "value": false}], "history_item": null, "previous": null}]}';

test('the probe answer of Fable 5.1 passes: a case key falls back to its decisive verdict', async () => {
  const out = await check({ text: PROBE });
  assert.equal(out.status, 'ok');
  assert.equal(out.findings.length, 1);
  assert.deepEqual(out.dropped, []);
  assert.equal(out.findings[0].title, 'Glances in state error: the rules do not lift the wait');
  assert.equal(out.summary.length <= 300, true);
  assert.equal(out.modelAnswer, PROBE);
});

test('code fences and a stray wrapper level are tolerated', async () => {
  const body = JSON.stringify({ summary: 'Quiet.', findings: [] });
  assert.equal((await check({ text: '```json\n' + body + '\n```' })).status, 'ok');
  assert.equal((await check({ text: JSON.stringify({ output: JSON.parse(body) }) })).status, 'ok');
});

test('an empty findings list is a valid answer', async () => {
  const out = await check(answer([], 'A calm period.'));
  assert.equal(out.status, 'ok');
  assert.deepEqual(out.findings, []);
  assert.equal(out.summary, 'A calm period.');
});

test('unusable answers are model errors, with the raw text kept', async () => {
  const cases = [
    [{ text: '' }, /^empty answer/],
    [{ text: 'Sorry, I cannot.' }, /^not JSON$/],
    [{ text: '{"summary": "The adviser worked', }, /^truncated or broken JSON \(\d+ chars, ends with/],
    [{ text: '{"findings": []}' }, /^answer without a summary/],
    [{ text: '{"summary": "", "findings": []}' }, /^answer without a summary/],
    [{ error: { message: '400 temperature is not supported' } }, /^model call failed: 400 temperature/],
    [{ error: 'Request timed out' }, /^model call failed: Request timed out/],
  ];
  for (const [input, re] of cases) {
    const out = await check(input);
    assert.equal(out.status, 'model_error', JSON.stringify(input));
    assert.match(out.modelError, re);
    assert.deepEqual(out.findings, []);
  }
  assert.equal((await check({ text: 'Sorry, I cannot.' })).modelAnswer, 'Sorry, I cannot.');
});

test('no cases: the model was not called', async () => {
  const f = { ...(await facts()), hasCases: false };
  const out = await check(f, f);
  assert.equal(out.status, 'no_cases');
  assert.equal(out.modelError, null);
  assert.equal(out.modelAnswer, null);
});

test('claims compare normalised values: numbers, booleans, null, case of strings', async () => {
  const ok = claims => check(answer([finding({ claims })]));
  for (const claims of [
    [{ ref: 'V16', key: 'tool_calls', value: 5 }],
    [{ ref: 'V16', key: 'tool_calls', value: '5' }],
    [{ ref: 'V16', key: 's.release_notes_truncated', value: 'false' }],
    [{ ref: 'C2958', key: 'next_version', value: null }],
    [{ ref: 'V16', key: 'verdict', value: 'WAIT ' }],
  ]) {
    assert.equal((await ok(claims)).findings.length, 1, JSON.stringify(claims));
  }
});

test('a finding is dropped, with the reason, when a claim does not hold', async () => {
  const dropped = async (over) => (await check(answer([finding(over)]))).dropped[0].reason;
  assert.equal(await dropped({ claims: [{ ref: 'V16', key: 'verdict', value: 'install' }] }),
    'claim V16.verdict: the data says "wait", the finding "install"');
  assert.equal(await dropped({ claims: [{ ref: 'V16', key: 'reasons', value: 'x' }] }), 'claim V16.reasons: no such key');
  assert.equal(await dropped({ claims: [{ ref: 'V99', key: 'verdict', value: 'wait' }] }), 'claim V99: unknown ref');
  assert.equal(await dropped({ claims: [{ ref: 'V14', key: 'verdict', value: 'wait' }] }), "claim V14: outside the finding's cases");
  assert.equal(await dropped({ claims: [] }), 'no claims');
  // Signals exist only on decisive verdicts: V1 is an earlier plex call.
  assert.equal(await dropped({ cases: ['C2925'], claims: [{ ref: 'V1', key: 's.addon_state', value: 'started' }] }),
    'claim V1.s.addon_state: no such key');
});

test('cases: known to the period or to the previous audit, at least one from the period', async () => {
  const reason = async (over) => (await check(answer([finding(over)]))).dropped.map(d => d.reason)[0];
  assert.equal(await reason({ cases: ['C2958', 'C1234'] }), 'unknown case C1234');
  assert.equal(await reason({ cases: ['C2900'] }), 'no case from the period');
  assert.equal(await reason({ cases: ['C2958', 'C2900'] }), undefined);   // C2900 is a case of the previous audit
});

test('a structural finding needs two cases of the period, with claims on both', async () => {
  const reason = async (over) => (await check(answer([finding({ structural: true, ...over })]))).dropped.map(d => d.reason)[0];
  assert.equal(await reason({}), 'structural finding on one case');
  assert.equal(await reason({ cases: ['C2958', 'C2956'] }), 'structural finding with claims on one case');
  assert.equal(await reason({ cases: ['C2958', 'C2956'], claims: [
    { ref: 'C2958', key: 'decision', value: 'snooze' }, { ref: 'C2956', key: 'decision', value: 'snooze' }] }), undefined);
});

test('"known" must cite an item of history §7–§8, "repeat" a finding of the previous audit; else shown as new', async () => {
  const one = async (over) => (await check(answer([finding(over)]))).findings[0];
  assert.deepEqual(await one({ kind: 'known', history_item: 33 }).then(f => [f.kind, f.history_item]), ['known', 33]);
  const bad = await one({ kind: 'known', history_item: 999 });
  assert.deepEqual([bad.kind, bad.history_item, bad.notes], ['new', null, ['history item 999 not found: shown as new']]);
  assert.deepEqual(await one({ kind: 'repeat', previous: 'P1' }).then(f => [f.kind, f.previous]), ['repeat', 'P1']);
  assert.equal((await one({ kind: 'repeat', previous: 'P7' })).kind, 'new');
  assert.equal((await one({ kind: 'odd' })).kind, 'new');
});

test('at most five findings; long texts are clipped, not dropped', async () => {
  const many = Array.from({ length: 7 }, (_, i) => finding({ title: `Finding ${i + 1} ` + 'é'.repeat(100), detail: 'ü'.repeat(400) }));
  const out = await check(answer(many, 'ö'.repeat(400)));
  assert.equal(out.findings.length, 5);
  assert.deepEqual(out.dropped.map(d => d.reason), ['over the limit of 5', 'over the limit of 5']);
  assert.equal(out.findings[0].title.length, 80);
  assert.ok(out.findings[0].title.endsWith('…'));
  assert.equal(out.findings[0].detail.length, 250);
  assert.equal(out.summary.length, 300);
});
