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
