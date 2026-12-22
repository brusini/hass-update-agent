'use strict';
// Code: note log failure and Code: check verdict log: a failed HassVerdicts insert must not stop the run, but it
// must fail the run at the end, after every verdict has been sent and written back.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF } = require('./fixtures');

const note = (items, customData, staticData = {}) => runCode({ workflow: WF, node: 'Code: note log failure', input: items, customData, staticData });
const check = (items, customData) => runCode({
  workflow: WF, node: 'Code: check verdict log', input: items, customData, execution: { id: '5150' },
});

test('a failed insert is counted in custom data and the branch ends', async () => {
  const customData = {};
  const r = await note([{ error: 'Data table size limit exceeded' }], customData);
  assert.deepEqual(r.items, []);
  assert.deepEqual(customData, { verdictLogFailed: '1', verdictLogError: 'Data table size limit exceeded' });
});

test('failures add up across rows; the first error text is kept', async () => {
  const customData = {};
  await note([{ error: { message: 'first', name: 'NodeApiError' } }], customData);
  await note([{ error: 'second' }], customData);
  assert.equal(customData.verdictLogFailed, '2');
  assert.equal(customData.verdictLogError, 'first');
});

test('the error text is cut to the 255 characters n8n keeps', async () => {
  const customData = {};
  await note([{ error: 'x'.repeat(400) }], customData);
  assert.equal(customData.verdictLogError.length, 255);
  const unknown = {};
  await note([{}], unknown);
  assert.equal(unknown.verdictLogError, 'null');
});

test('the end check passes every item on when nothing failed', async () => {
  const r = await check([{ id: 1 }, { id: 2 }], {});
  assert.deepEqual(r.items, [{ id: 1 }, { id: 2 }]);
});

test('the end check fails the run when an insert failed', async () => {
  await assert.rejects(check([{ id: 1 }], { verdictLogFailed: '2', verdictLogError: 'Data table size limit exceeded' }),
    /HassVerdicts insert failed for 2 row\(s\); the verdicts were sent and written back \(execution 5150\): Data table size limit exceeded/);
});

test('a failed insert clears the marks of the logged configuration texts, so the next run logs them again (history §8 item 59)', async () => {
  const staticData = { verdictLogParts: { agent: 'aaa', validator: 'bbb' }, other: 1 };
  await note([{ error: 'insert failed' }], {}, staticData);
  assert.deepEqual(staticData, { verdictLogParts: {}, other: 1 });
});

test('the end check fails the run when a row got no verdict for the third run in a row (history §8 item 55)', async () => {
  await assert.rejects(check([{ id: 1 }], { verdictMissing: 'row 7 update.x 1.0 → 1.1, 3 runs (boom)' }),
    /^Error: No verdict again, the card went without buttons; the row is analysed again on the next run \(execution 5150\): row 7 update\.x 1\.0 → 1\.1, 3 runs \(boom\)$/);
  await assert.rejects(check([{ id: 1 }], { verdictMissing: 'row 7', verdictLogFailed: '1', verdictLogError: 'full' }),
    /HassVerdicts insert failed for 1 row\(s\).*: full \| No verdict again.*: row 7$/);
});

test('wiring: the error output of the insert is noted, the check runs after the Telegram check', () => {
  assert.deepEqual(WF.connections['Table: log verdict'].main[1], [{ node: 'Code: note log failure', type: 'main', index: 0 }]);
  assert.equal(WF.connections['Code: note log failure'], undefined);
  assert.deepEqual(WF.connections['IF: send failed'].main[1], [{ node: 'Code: check verdict log', type: 'main', index: 0 }]);
  assert.deepEqual(WF.connections['Code: check verdict log'].main[0], [{ node: 'Skip: all sent', type: 'main', index: 0 }]);
});
