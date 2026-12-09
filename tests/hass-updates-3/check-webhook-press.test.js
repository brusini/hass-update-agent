'use strict';
// Code: check webhook press — Trigger: button webhook passes on only a press in webhook mode with the secret token
// Code: sync buttons registered (history §8 item 91).
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode, workflowId } = require('../n8n-code-harness');
const { WF, SECRET, press, delivered } = require('./fixtures');

const NODE = 'Code: check webhook press';
const check = (input, env = { HASS_UPDATES_BUTTONS: 'webhook' }) =>
  runCode({ workflow: WF, node: NODE, input: [input], env });

test('a press with the secret token, in webhook mode, goes on as Telegram sent it', async () => {
  const { items } = await check(delivered(press()));
  assert.deepEqual(items, [{ ...press(), _source: 'webhook', _late: false }]);
  for (const mode of ['webhook', ' Webhook ']) {
    assert.equal((await check(delivered(press()), { HASS_UPDATES_BUTTONS: mode })).items.length, 1, mode);
  }
});

test('another secret token, none, or another mode: nothing goes on, and the log says why', async () => {
  for (const [input, env, why] of [
    [delivered(press(), 'anotherWorkflow1_buttons'), undefined, /the secret token does not match/],
    [{ ...delivered(press()), headers: {} }, undefined, /the secret token does not match/],
    [delivered(press(), ''), undefined, /the secret token does not match/],
    [delivered(press()), {}, /HASS_UPDATES_BUTTONS is not set \(poll\)/],
    [delivered(press()), { HASS_UPDATES_BUTTONS: 'poll' }, /HASS_UPDATES_BUTTONS is poll/],
  ]) {
    const { items, logs } = await check(input, env);
    assert.deepEqual(items, []);
    assert.match(logs[0], why);
  }
});

test('the secret token is the one Trigger: button webhook expects and Code: sync buttons registers', () => {
  const hook = WF.nodes.find(n => n.name === 'Trigger: button webhook');
  assert.match(hook.parameters.options.onlyRunIf, /\['x-telegram-bot-api-secret-token'\] === \$workflow\.id \+ '_buttons'/);
  assert.match(hook.parameters.options.onlyRunIf, /\$env\.HASS_UPDATES_BUTTONS/);
  const sync = WF.nodes.find(n => n.name === 'Code: sync buttons').parameters.jsCode;
  assert.ok(sync.includes("const secret = `${$workflow.id}_buttons`;"));
  assert.ok(sync.includes(`const PATH = '${hook.parameters.path}';`));
  assert.equal(SECRET, `${workflowId(WF)}_buttons`);
});
