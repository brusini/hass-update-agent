'use strict';
// Code: check webhook — Telegram getWebhookInfo of the updates bot; an alert item only when presses may not reach
// HASS Updates 3 · Verdict buttons (history §8 item 46).
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF } = require('./fixtures');

const NOW = '2026-09-26T19:30:00.000Z';
const unix = iso => Math.floor(Date.parse(iso) / 1000);
const check = json => runCode({ workflow: WF, node: 'Code: check webhook', input: [json], now: NOW });

// Shape of https://core.telegram.org/bots/api#getwebhookinfo
const healthy = (over = {}) => ({ ok: true, result: {
  url: 'https://ha.example/webhook/abc/webhook', has_custom_certificate: false, pending_update_count: 0,
  max_connections: 40, ip_address: '203.0.113.7', allowed_updates: ['callback_query'], ...over,
} });

test('a registered webhook without recent errors: no alert', async () => {
  const { items, logs } = await check(healthy());
  assert.deepEqual(items, []);
  assert.ok(logs.includes('Check webhook: ok, 0 pending'), logs.join('\n'));
});

test('an old delivery error (more than a day ago) is not an alert', async () => {
  const { items } = await check(healthy({ last_error_date: unix('2026-09-24T10:00:00Z'),
    last_error_message: 'Wrong response from the webhook: 404 Not Found' }));
  assert.deepEqual(items, []);
});

test('no URL: the workflow is not active', async () => {
  const { items } = await check(healthy({ url: '' }));
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].problems, ['no webhook registered: HASS Updates 3 · Verdict buttons is not active']);
  assert.equal(items[0].text, '⚠️ HASS Updates: update buttons may not reach n8n.\n'
    + '• no webhook registered: HASS Updates 3 · Verdict buttons is not active\n'
    + 'Check that HASS Updates 3 · Verdict buttons is published and active.');
});

test('a delivery error within a day, with presses waiting', async () => {
  const { items } = await check(healthy({ last_error_date: unix('2026-09-26T08:15:00Z'),
    last_error_message: 'Wrong response from the webhook: 404 Not Found', pending_update_count: 2 }));
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].problems,
    ['delivery error at 2026-09-26T08:15:00.000Z: Wrong response from the webhook: 404 Not Found']);
  assert.equal(items[0].pending, 2);
  assert.match(items[0].text, /\nPresses not delivered: 2\.\n/);
});

test('getWebhookInfo failed (HTTP error item of the node): alert with the reason', async () => {
  const { items } = await check({ error: { message: '401 - "{\\"ok\\":false,\\"error_code\\":401,\\"description\\":\\"Unauthorized\\"}"' } });
  assert.equal(items.length, 1);
  assert.match(items[0].problems[0], /^getWebhookInfo failed: 401/);
  assert.equal(items[0].pending, null);
});

test('an answer with ok: false', async () => {
  const { items } = await check({ ok: false, error_code: 404, description: 'Not Found' });
  assert.deepEqual(items[0].problems, ['getWebhookInfo failed: Not Found']);
});

// Telegram retries an undelivered press but gives up after some attempts, so nothing waiting does not prove it arrived
// (history §8 item 87). An error means a press was in flight, so this alert stays rare.
test('a delivery error within a day, nothing waiting: an alert, that press may be lost', async () => {
  const { items } = await check(healthy({ last_error_date: unix('2026-09-26T08:15:00Z'),
    last_error_message: 'Connection timed out' }));
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].problems, ['delivery error at 2026-09-26T08:15:00.000Z: Connection timed out; nothing is ' +
    'waiting, but that press may be lost: check that its message changed']);
  assert.equal(items[0].pending, 0);
  assert.doesNotMatch(items[0].text, /Presses not delivered/);
});

// The webhook must point at this instance: <WEBHOOK_URL>webhook/... (history §8 item 86 (6)).
test('the webhook must start with WEBHOOK_URL + webhook/: the test address and another host alert', async () => {
  const at = (url, WEBHOOK_URL = 'https://ha.example/') =>
    runCode({ workflow: WF, node: 'Code: check webhook', input: [healthy({ url })], now: NOW, env: { WEBHOOK_URL } });
  assert.deepEqual((await at('https://HA.example:443/webhook/abc/webhook')).items, []);
  const testRun = (await at('https://ha.example/webhook-test/abc/webhook')).items;
  assert.match(testRun[0].problems[0], /^the webhook is the test address: a test run of HASS Updates 3 · Verdict buttons took the bot/);
  const other = (await at('https://other.example/webhook/xyz/webhook')).items;
  assert.equal(other[0].problems[0], 'the webhook points at other.example, not at WEBHOOK_URL: another installation uses this bot');
  // without the setting nothing is compared
  assert.deepEqual((await at('https://other.example/webhook/xyz/webhook', '')).items, []);
});
