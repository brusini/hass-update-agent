'use strict';
// HASS Updates 5 · Monthly audit from the schedule to the end: with cases the model is asked, without cases it is not,
// a failed model call still ends in a digest, the reads run once, and a lost audit row fails the run after the digest
// (tests/n8n-flow.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { runFlow } = require('../n8n-flow');
const { WF, NOW, TABLES, ARCHITECTURE, HISTORY, clone, audit } = require('./fixtures');

// `calls` lists the outside calls in order; `inputs` counts the items each read was given.
function flow({ audits = [], log = clone(TABLES.log), updates = clone(TABLES.updates),
  model = [{ text: '{"findings": []}' }], logged = (items) => [{ id: 7, ...items[0] }], calls = [], inputs = {} } = {}) {
  const read = (name, answer) => (items) => { inputs[name] = items.length; return answer; };
  const pins = {
    'Trigger: monthly audit': [{}],
    'Table: get audits': audits,
    'Table: get verdicts': read('Table: get verdicts', log),
    'Table: get updates': read('Table: get updates', updates),
    'HTTP GET: GitHub architecture doc': read('HTTP GET: GitHub architecture doc', [{ data: ARCHITECTURE }]),
    'HTTP GET: GitHub history doc': read('HTTP GET: GitHub history doc', [{ data: HISTORY }]),
    'AI: audit chain': () => { calls.push('model'); return model; },
    'Table: log audit': (items) => { calls.push('log'); return logged(items); },
    'Telegram: audit digest': (items) => { calls.push('digest'); return [{ ok: true, result: { message_id: 30 } }]; },
  };
  return runFlow({ workflow: WF, start: 'Trigger: monthly audit', pins, now: NOW }).then(r => ({ ...r, calls, inputs }));
}

test('cases in the period: the model is asked, the audit is logged, the digest is sent', async () => {
  const r = await flow();
  assert.equal(r.failed, null);
  assert.deepEqual(r.calls, ['model', 'log', 'digest']);
  assert.ok(r.ran('Code: check audit log'));
});

test('no cases since the last audit: no model call, the digest says so', async () => {
  const r = await flow({ audits: [audit({ PeriodTo: '2026-09-30T20:00:00.000Z' })] });
  assert.equal(r.failed, null);
  assert.deepEqual(r.calls, ['log', 'digest']);
  assert.ok(!r.ran('AI: audit chain'));
  assert.ok(r.ran('Code: check findings'));
});

// A new instance before its first verdict: an empty table answers with no items, and without Always Output Data the
// run would end there, green, with no digest and no row in HassAudits.
test('a new instance with empty tables: no model call, the audit is logged and the digest is sent', async () => {
  const r = await flow({ log: [], updates: [] });
  assert.equal(r.failed, null);
  assert.deepEqual(r.calls, ['log', 'digest']);
  assert.ok(!r.ran('AI: audit chain'));
});

// Every earlier audit is an item of Table: get audits; the reads after it run once, not once per audit, or every
// verdict would count twice.
test('two earlier audits: each table and each document is read once', async () => {
  const r = await flow({ audits: [audit({ PeriodTo: '2026-08-31T20:00:00.000Z' }), audit({ PeriodTo: '2026-09-30T20:00:00.000Z' })] });
  assert.equal(r.failed, null);
  assert.deepEqual(r.inputs, { 'Table: get verdicts': 1, 'Table: get updates': 1,
    'HTTP GET: GitHub architecture doc': 1, 'HTTP GET: GitHub history doc': 1 });
});

// The digest is worth more than the row: it goes out first, and the run fails after it, so that Global Error Handler
// reports the lost row (the next audit then starts at the same point).
test('the audit row cannot be written: the digest still goes out, then the run fails', async () => {
  const calls = [];
  await assert.rejects(flow({ calls, logged: () => [{ error: { message: 'SQLITE_BUSY: database is locked' } }] }),
    /SQLITE_BUSY/);
  assert.deepEqual(calls, ['model', 'log', 'digest']);
});

test('the model call fails: its error output still leads to a digest of the facts', async () => {
  const r = await flow({ model: { outputs: [[], [{ error: 'Overloaded' }]] } });
  assert.equal(r.failed, null);
  assert.deepEqual(r.calls, ['model', 'log', 'digest']);
  assert.ok(r.ran('Code: check findings'));
});
