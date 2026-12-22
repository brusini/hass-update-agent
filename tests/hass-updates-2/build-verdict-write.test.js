'use strict';
// Code: build verdict write — what goes back into HassUpdates after the Telegram message is out.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, row, signals } = require('./fixtures');

const verdict = (over = {}) => ({
  verdict: 'install', confidence: 'high', risk: 'low', autoAllowed: false, _valid: true,
  reasons: ['r1', 'r2'], sources: ['https://github.com/hassio-addons/addon-glances/releases/tag/v0.22.2'],
  _analyzedAt: '2026-09-16T08:31:00.000Z',
  ...over,
});

/** The Telegram node replaced the item with its API answer; the row comes from Code: format telegram. */
function write(verdictOver = {}, rowOver = {}, tg = { ok: true, result: { message_id: 11 } }) {
  const formatted = { ...row(rowOver), _signals: signals(), _verdict: verdict(verdictOver), _tg: { text: 'x', length: 1 } };
  return runCode({ workflow: WF, node: 'Code: build verdict write', input: [tg],
    refs: { 'Code: format telegram': [formatted] } }).then(r => r.items[0]);
}

test('install is written as awaiting_approval with the full verdict and the message id', async () => {
  const out = await write();
  assert.equal(out._write, true);
  assert.equal(out._rowId, 2946);
  assert.equal(out.Status, 'awaiting_approval');
  assert.equal(out.Verdict, 'install');
  assert.equal(out.Confidence, 'high');
  assert.equal(out.Risk, 'low');
  assert.deepEqual(JSON.parse(out.Reasons), ['r1', 'r2']);
  assert.equal(out.SourcesCount, 1);
  assert.deepEqual(JSON.parse(out.Signals), signals());
  assert.equal(out.AnalyzedAt, '2026-09-16T08:31:00.000Z');
  assert.equal(out.TgMessageId, 11);
});

test('wait is written as waiting, so the gate re-analyses it after 7 days', async () => {
  const out = await write({ verdict: 'wait', confidence: 'medium' });
  assert.equal(out._write, true);
  assert.equal(out.Status, 'waiting');
});

test('compare-and-set expects the status the gate read, exactly as stored', async () => {
  assert.equal((await write())._expectedStatus, 'discovered');
  assert.equal((await write({}, { Status: 'waiting' }))._expectedStatus, 'waiting');
  assert.equal((await write({}, { Status: 'Discovered' }))._expectedStatus, 'Discovered');
});

test('a verdict that was not obtained is not written: the row is retried on the next run', async () => {
  const out = await write({ verdict: 'wait', confidence: 'low', risk: 'high', _valid: false });
  assert.equal(out._write, false);
});

test('without a row id nothing is written', async () => {
  const out = await write({}, { id: null });
  assert.equal(out._write, false);
});

test('an unexpected Telegram answer leaves the message id empty, the write still happens', async () => {
  const out = await write({}, {}, { ok: true });
  assert.equal(out.TgMessageId, null);
  assert.equal(out._write, true);
});

test('missing reasons and sources give an empty list and zero, not an exception', async () => {
  const out = await write({ reasons: undefined, sources: undefined });
  assert.equal(out.Reasons, '[]');
  assert.equal(out.SourcesCount, 0);
});

// ── verdicts not obtained, counted per row in a row (history §8 item 55) ──────────

const bail = { verdict: 'wait', confidence: 'low', risk: 'high', _valid: false, _fallback: 'no_verdict',
  _fallbackReason: 'The AI model returned an empty response to the Structured Output Parser' };

function run(verdictOver, { staticData, customData = {}, table = [row()], rowOver = {} }) {
  const formatted = { ...row(rowOver), _signals: signals(), _verdict: verdict(verdictOver), _tg: { text: 'x', length: 1 } };
  return runCode({ workflow: WF, node: 'Code: build verdict write', input: [{ ok: true, result: { message_id: 11 } }],
    refs: { 'Code: format telegram': [formatted], 'Table: get all': table }, staticData, customData })
    .then(r => ({ out: r.items[0], customData }));
}

test('a verdict not obtained is not written and counted; from the third in a row the run is told to alert', async () => {
  const staticData = {};
  for (const n of [1, 2]) {
    const { out, customData } = await run(bail, { staticData });
    assert.equal(out._write, false);
    assert.deepEqual(staticData.verdictFailures, { 2946: n });
    assert.deepEqual(customData, {}, `no alert after ${n}`);
  }
  const third = await run(bail, { staticData });
  assert.deepEqual(staticData.verdictFailures, { 2946: 3 });
  assert.equal(third.customData.verdictMissing, '1 row(s): row 2946 update.glances_update 0.22.0 → 0.22.2, 3 runs '
    + '(The AI model returned an empty response to the Structured Output Parser)');
  const fourth = await run(bail, { staticData });
  assert.match(fourth.customData.verdictMissing, /, 4 runs/, 'every run from the third');
});

test('a verdict obtained clears the count of its row; rows that left the live statuses drop out', async () => {
  const staticData = { verdictFailures: { 2946: 2, 3000: 5, 3001: 1 } };
  const table = [row(), row({ id: 3000, Status: 'skipped' }), row({ id: 3001, Status: 'awaiting_approval' })];
  const { out, customData } = await run({}, { staticData, table });
  assert.equal(out._write, true);
  assert.deepEqual(staticData.verdictFailures, { 3001: 1 });
  assert.deepEqual(customData, {});
});

test('several rows without a verdict share one alert text, cut to the 255 characters n8n keeps', async () => {
  const staticData = { verdictFailures: { 2946: 2, 2947: 2 } };
  const customData = {};
  const table = [row(), row({ id: 2947, EntityId: 'update.home_assistant_operating_system_update' })];
  await run(bail, { staticData, customData, table });
  await run(bail, { staticData, customData, table, rowOver: { id: 2947, EntityId: 'update.home_assistant_operating_system_update',
    InstalledVersion: '18.3', TargetVersion: '18.5' } });
  assert.match(customData.verdictMissing, /^2 row\(s\): row 2946 .*\); row 2947 update\.home_assistant_operating_system_update 18\.3 → 18\.5, 3 runs$/);
  assert.ok(customData.verdictMissing.length <= 255);
});

test('more rows than the text holds: whole rows only, and the number counts every one', async () => {
  const ids = [1, 2, 3, 4, 5];
  const staticData = { verdictFailures: Object.fromEntries(ids.map(i => [i, 2])) }, customData = {};
  const table = ids.map(id => row({ id, EntityId: `update.some_addon_with_a_long_name_${id}_update` }));
  for (const r of table) await run(bail, { staticData, customData, table, rowOver: r });
  assert.match(customData.verdictMissing, /^5 row\(s\): row 1 /);
  assert.match(customData.verdictMissing, /3 runs$/, 'no row is cut in the middle');
  assert.ok(customData.verdictMissing.length <= 255);
});
