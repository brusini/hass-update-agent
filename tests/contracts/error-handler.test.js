'use strict';
// Global Error Handler renders one Telegram text from what reaches it: an error of a run (Error Trigger), an error of
// a trigger or an activation (Error Trigger, `trigger` instead of `execution`), and the test alert of HASS Updates 0 ·
// Setup check (Trigger: alert test). The expressions of the text are evaluated here as n8n would, with $json only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadWorkflow, runCode } = require('../n8n-code-harness');

const GEH = loadWorkflow('global-error-handler.json');
const WF0 = loadWorkflow('hass-updates-0.json');
const text = GEH.nodes.find(n => n.name === 'Send a text message').parameters.text;

function render(json) {
  assert.ok(text.startsWith('='), 'the text is an expression');
  return text.slice(1).replace(/\{\{([\s\S]+?)\}\}/g, (m, expr) => String(new Function('$json', `return (${expr});`)(json)));
}

test('an error of a run: workflow, node, execution and message, HTML escaped', () => {
  const out = render({
    execution: { id: '8123', lastNodeExecuted: 'HTTP GET: GitHub rate limit', mode: 'trigger',
      error: { message: 'Bad credentials <401>', stack: 'Error: Bad credentials\n    at x' } },
    workflow: { id: 'abc', name: 'HASS Updates 2 · AI verdict' },
  });
  assert.match(out, /<b>Workflow:<\/b> <code>HASS Updates 2 · AI verdict<\/code>/);
  assert.match(out, /<b>Failed node:<\/b> <code>HTTP GET: GitHub rate limit<\/code>/);
  assert.match(out, /<b>Execution ID:<\/b> <code>8123<\/code>/);
  assert.match(out, /<b>Error:<\/b> <code>Bad credentials &lt;401&gt;<\/code>/);
});

test('an error of a trigger: no execution, the node and the message come from `trigger`', () => {
  const out = render({
    trigger: { mode: 'trigger', error: { name: 'WorkflowActivationError', message: 'Bad Request: bad webhook',
      node: { name: 'Trigger: button press' } } },
    workflow: { id: 'def', name: 'HASS Updates 3 · Verdict buttons' },
  });
  assert.match(out, /<b>Failed node:<\/b> <code>Trigger: button press<\/code>/);
  assert.match(out, /<b>Execution ID:<\/b> <code>—<\/code>/);
  assert.match(out, /<b>Error:<\/b> <code>Bad Request: bad webhook<\/code>/);
});

test('the test alert of the setup check renders as an alert that says it is a test', async () => {
  const { items } = await runCode({ workflow: WF0, node: 'Code: build alert test', input: [{ json: {} }],
    execution: { id: '9001', mode: 'manual' } });
  const out = render(items[0]);
  assert.match(out, /<b>Workflow:<\/b> <code>HASS Updates 0 · Setup check<\/code>/);
  assert.match(out, /<b>Error:<\/b> <code>HASS Updates setup check: alerts reach this chat\.<\/code>/);
  assert.match(out, /A test of HASS Updates 0 · Setup check, not an error/);
});