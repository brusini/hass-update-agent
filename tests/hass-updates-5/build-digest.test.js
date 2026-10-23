'use strict';
// Code: build digest: the Telegram text within one message, HTML escaped piece by piece, the texts from the catalogue
// (locales/), and the HassAudits row.
const test = require('node:test');
const assert = require('node:assert/strict');
const EN = require('../../locales/en.json');
const { buildFacts, buildDigest } = require('./fixtures');

let FACTS;
const facts = async () => (FACTS = FACTS || (await buildFacts()).items[0]);
const digest = async (checked, f, opts) => (await buildDigest(f || await facts(), checked, opts)).items[0];
const checked = (over = {}) => ({ status: 'ok', modelError: null, summary: 'The advisor worked steadily.', findings: [], dropped: [],
  modelAnswer: '{"summary": "The advisor worked steadily.", "findings": []}', ...over });
const finding = (over = {}) => ({ kind: 'new', structural: false, title: 'Glances in state error', detail: 'The wait verdict rests on the add-on state.',
  advice: 'Read the add-on log.', cases: ['C2958'], claims: [], history_item: null, previous: null, notes: [], ...over });

// Telegram rejects text whose entities or tags do not close; every & must start an entity we wrote.
function assertHtml(text) {
  for (const m of text.matchAll(/&[^;\s]*;?/g)) assert.match(m[0], /^&(amp|lt|gt);$/, m[0]);
  for (const tag of ['b', 'i']) {
    assert.equal((text.match(new RegExp(`<${tag}>`, 'g')) || []).length, (text.match(new RegExp(`</${tag}>`, 'g')) || []).length, tag);
  }
  assert.equal(/<(?!\/?(b|i)>)/.test(text), false, 'unexpected tag');
}

test('the facts head: period, cases, agreement, rows closed without a verdict', async () => {
  const out = await digest(checked());
  const lines = out.Digest.split('\n');
  assert.equal(lines[0], '🔎 <b>Verdict audit</b> · 16.09 – 01.10');
  assert.equal(lines[1], 'Cases 9 · owner decisions 3 · model calls 16');
  assert.equal(lines[2], 'Matched the decision: 3 of 3');
  assert.match(out.Digest, /\nDetectors: search errors 1, rule violations 1\n/);
  assert.match(out.Digest, /\nClosed without a verdict: 12 \(n8n 9, glances 1, sonoff_lan 1, …\)\n/);
  assert.match(out.Digest, /\n\n<i>The advisor worked steadily\.<\/i>\n\n/);
  assert.ok(out.Digest.endsWith('<i>The cited facts were checked, not the conclusions. Full text in HassAudits.</i>'));
  assertHtml(out.Digest);
});

test('a new finding names the case by entity and version; known and repeats fold into one line', async () => {
  const out = await digest(checked({ findings: [
    finding(),
    finding({ kind: 'known', history_item: 33, title: 'Add-on not running' }),
    finding({ kind: 'repeat', previous: 'P2', title: 'Core waits' }),
  ] }));
  assert.match(out.Digest, /<b>New<\/b>\n1\. <b>Glances in state error<\/b> · Glances 0\.23\.0\nThe wait verdict rests on the add-on state\.\n→ Read the add-on log\./);
  assert.match(out.Digest, /<b>Known and repeats:<\/b> “Add-on not running” \(item 33\); “Core waits” \(repeat P2\)/);
});

test('model text is escaped', async () => {
  const out = await digest(checked({ summary: 'a < b & "c"', findings: [finding({ title: '<script>', detail: 'x & y', advice: '1 > 0' })] }));
  assert.match(out.Digest, /<i>a &lt; b &amp; "c"<\/i>/);
  assert.match(out.Digest, /<b>&lt;script&gt;<\/b>/);
  assertHtml(out.Digest);
});

test('five findings of maximum length with < & " stay within one message, whole findings dropped', async () => {
  const long = n => ('é<&"'.repeat(Math.ceil(n / 4))).slice(0, n);
  const findings = Array.from({ length: 5 }, (_, i) => finding({ title: long(80), detail: long(250), advice: long(200),
    cases: ['C2958', 'C2956', 'C2950', 'C2941', 'C2955'].slice(0, i + 1) }));
  const dropped = Array.from({ length: 4 }, () => ({ title: 't', reason: 'claim V16.verdict: the data says "wait", the finding "install"' }));
  const out = await digest(checked({ summary: long(300), findings, dropped }));
  assert.ok(out.Digest.length <= 3900, String(out.Digest.length));
  const shown = (out.Digest.match(/^\d\. <b>/gm) || []).length;
  assert.ok(shown >= 1 && shown < 5, String(shown));
  assert.match(out.Digest, new RegExp(`${5 - shown} more — in HassAudits\\.`));
  assert.match(out.Digest, /Findings dropped: 4 \(claim V16\.verdict\)/);
  assertHtml(out.Digest);
});

test('a model error is printed and the facts stay', async () => {
  const out = await digest(checked({ status: 'model_error', modelError: 'truncated or broken JSON (512 chars, ends with «…»)', summary: null }));
  assert.match(out.Digest, /⚠️ The model gave no analysis: truncated or broken JSON \(512 chars, ends with «…»\)\. Facts only\./);
  assert.match(out.Digest, /Cases 9/);
  assert.equal(out.ModelError, 'truncated or broken JSON (512 chars, ends with «…»)');
});

test('no cases: one line, no model', async () => {
  const f = { ...(await facts()), hasCases: false, cases: 0, labelled: 0,
    facts: { ...(await facts()).facts, summary: { cases: 0, unjudged_rows: 0 } } };
  const out = await digest(checked({ status: 'no_cases', summary: null, modelAnswer: null }), f);
  assert.equal(out.Digest.split('\n')[1], 'No cases in the period — the model was not called.');
  assert.equal(out.Model, null);
});

test('a manual run is marked in the head', async () => {
  const f = { ...(await facts()), executionMode: 'test' };
  assert.match((await digest(checked(), f)).Digest, /^🔎 <b>Verdict audit<\/b> · 16\.09 – 01\.10 · test\n/);
});

test('every text and the quotation marks come from Code: pick locale', async () => {
  const strings = Object.fromEntries(Object.entries(EN).filter(([k]) => k !== '_meta').map(([k, v]) => [k, `⟦${v}⟧`]));
  const i18n = { locale: 'xx', requested: 'xx', language_name: 'Pseudo', quotes: ['‹', '›'], strings };
  const f = { ...(await facts()), executionMode: 'test',
    facts: { ...(await facts()).facts, summary: { ...(await facts()).facts.summary, stability: { flip: 1, unattributed: 2 }, details_omitted: 3 } } };
  const out = await digest(checked({ status: 'model_error', modelError: 'e', findings: [finding(),
    finding({ kind: 'known', history_item: 33, title: 'K' }), finding({ kind: 'repeat', previous: 'P2', title: 'R' })],
  dropped: [{ title: 't', reason: 'r: x' }] }), f, { i18n });
  const d = out.Digest;
  assert.equal(d.split('\n')[0], '🔎 <b>⟦Verdict audit⟧</b> · ⟦16.09⟧ – ⟦01.10⟧ · ⟦test⟧');
  for (const line of ['⟦Cases 9 · owner decisions 3 · model calls 16⟧', '⟦Matched the decision: 3 of 3⟧',
    '⟦Verdict changes: 3 (unattributed 2)⟧', '⟦Detectors: ⟦search errors⟧ 1, ⟦rule violations⟧ 1⟧',
    '⟦No details because of the batch size: 3⟧', '⟦Closed without a verdict: 12 (n8n 9, glances 1, sonoff_lan 1, …)⟧',
    '⚠️ ⟦The model gave no analysis: e. Facts only.⟧', '<b>⟦New⟧</b>',
    '<b>⟦Known and repeats:⟧</b> ‹K› (⟦item 33⟧); ‹R› (⟦repeat P2⟧)', '⟦Findings dropped: 1 (r)⟧']) {
    assert.ok(d.includes(line), line);
  }
  assert.ok(d.endsWith('<i>⟦The cited facts were checked, not the conclusions. Full text in HassAudits.⟧</i>'));
  assertHtml(d);
});

test('the HassAudits row: every column, JSON as text', async () => {
  const out = await digest(checked({ findings: [finding()] }));
  assert.deepEqual(Object.keys(out).sort(), ['Cases', 'Digest', 'Dropped', 'ExecutionId', 'ExecutionMode', 'Facts', 'Findings',
    'Labelled', 'Language', 'Model', 'ModelAnswer', 'ModelError', 'PeriodFrom', 'PeriodTo'].sort());
  assert.equal(out.Language, 'en');
  assert.equal(out.PeriodFrom, '2026-09-16T11:16:40.573Z');
  assert.equal(out.ExecutionId, '4200');
  assert.equal(out.Model, 'claude-fable-5-1');
  assert.equal(out.Cases, 9);
  assert.equal(JSON.parse(out.Findings)[0].title, 'Glances in state error');
  assert.equal(JSON.parse(out.Facts).cases.C2958.decision, 'snooze');
});
