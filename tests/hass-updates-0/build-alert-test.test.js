'use strict';
// Code: build alert test — the test alert has the shape the Error Trigger of Global Error Handler passes on, so
// Send a text message renders it as every alert (tests/contracts/error-handler.test.js renders it).
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, NOW } = require('./fixtures');

test('the test alert reads like an alert of the setup check, in the language of the instance, and says it is a test', async () => {
  const { items } = await runCode({ workflow: WF, node: 'Code: build alert test', input: [{ json: {} }], now: NOW,
    execution: { id: '9001', mode: 'manual' } });
  assert.equal(items.length, 1);
  const a = items[0];
  assert.equal(a.workflow.name, 'HASS Updates 0 · Setup check');
  assert.equal(a.execution.id, '9001');
  assert.equal(a.execution.lastNodeExecuted, 'Execute: alert test');
  assert.equal(a.execution.error.message, 'HASS Updates setup check: alerts reach this chat.');
  assert.match(a.execution.error.description, /^A test of HASS Updates 0 · Setup check, not an error/);
});