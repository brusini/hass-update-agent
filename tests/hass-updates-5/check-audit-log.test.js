'use strict';
// Code: check audit log: the digest has gone out; the run fails when the HassAudits row was not written.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF } = require('./fixtures');

const run = logged => runCode({ workflow: WF, node: 'Code: check audit log', input: [{}], refs: { 'Table: log audit': [logged] } });

test('the row was written', async () => {
  assert.deepEqual((await run({ id: 3, PeriodTo: '2026-10-01T20:00:00.000Z' })).items, [{ logged: true, id: 3 }]);
});

test('the insert failed: the run fails after the digest', async () => {
  await assert.rejects(run({ error: { message: 'SQLITE_BUSY: database is locked' } }), /HassAudits insert failed: SQLITE_BUSY/);
  await assert.rejects(run({ error: 'Column Facts too long' }), /HassAudits insert failed: Column Facts too long/);
});
