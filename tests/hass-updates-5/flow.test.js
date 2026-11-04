'use strict';
// HASS Updates 5 · Monthly audit from the schedule to the end: with cases the model is asked, without cases it is not,
// and a failed model call still ends in a digest (tests/n8n-flow.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { runFlow } = require('../n8n-flow');
const { WF, NOW, TABLES, ARCHITECTURE, HISTORY, clone, audit } = require('./fixtures');

function flow({ audits = [], log = clone(TABLES.log), updates = clone(TABLES.updates),
  model = [{ text: '{"findings": []}' }] } = {}) {
  const calls = [];
  const pins = {
    'Trigger: monthly audit': [{}],
    'Table: get audits': audits,
    'Table: get verdicts': log,
    'Table: get updates': updates,
    'HTTP GET: GitHub architecture doc': [{ data: ARCHITECTURE }],
    'HTTP GET: GitHub history doc': [{ data: HISTORY }],
    'AI: audit chain': () => { calls.push('model'); return model; },
    'Table: log audit': (items) => { calls.push('log'); return [{ id: 7, ...items[0] }]; },
    'Telegram: audit digest': (items) => { calls.push('digest'); return [{ ok: true, result: { message_id: 30 } }]; },
  };
  return runFlow({ workflow: WF, start: 'Trigger: monthly audit', pins, now: NOW }).then(r => ({ ...r, calls }));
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

test('the model call fails: its error output still leads to a digest of the facts', async () => {
  const r = await flow({ model: { outputs: [[], [{ error: 'Overloaded' }]] } });
  assert.equal(r.failed, null);
  assert.deepEqual(r.calls, ['model', 'log', 'digest']);
  assert.ok(r.ran('Code: check findings'));
});
