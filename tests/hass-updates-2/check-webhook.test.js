'use strict';
// Code: check webhook — Telegram getWebhookInfo of the updates bot; an alert item only when presses may not reach
// HASS Updates 3 · Verdict buttons (history §8 items 46, 91), in either mode of HASS_UPDATES_BUTTONS.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF } = require('./fixtures');

const NOW = '2026-09-26T19:30:00.000Z';
const unix = iso => Math.floor(Date.parse(iso) / 1000);
const WEBHOOK = { HASS_UPDATES_BUTTONS: 'webhook', WEBHOOK_URL: 'https://ha.example/' };
const check = (json, env = WEBHOOK) => runCode({ workflow: WF, node: 'Code: check webhook', input: [json], now: NOW, env });

// Shape of https://core.telegram.org/bots/api#getwebhookinfo
const healthy = (over = {}) => ({ ok: true, result: {
  url: 'https://ha.example/webhook/hass-update-agent/buttons', has_custom_certificate: false, pending_update_count: 0,
  max_connections: 40, ip_address: '203.0.113.7', allowed_updates: ['callback_query'], ...over,
} });

test('a registered webhook without recent errors: no alert', async () => {
  const { items, logs } = await check(healthy());
  assert.deepEqual(items, []);
  assert.ok(logs.includes('Check webhook: ok (webhook), 0 pending'), logs.join('\n'));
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

// The webhook must be the address HASS Updates 3 registers: <WEBHOOK_URL>webhook/hass-update-agent/buttons (history §8
// items 86 (6), 91). Another address of this n8n stays only while HASS Updates 3 does not run.
test('webhook mode: the address HASS Updates 3 registers; another address of this n8n or another host alerts', async () => {
  const at = (url, WEBHOOK_URL = 'https://ha.example/') => check(healthy({ url }), { ...WEBHOOK, WEBHOOK_URL });
  assert.deepEqual((await at('https://HA.example:443/webhook/hass-update-agent/buttons')).items, []);
  for (const url of ['https://ha.example/webhook-test/abc/webhook', 'https://ha.example/webhook/abc/webhook']) {
    const elsewhere = (await at(url)).items;
    assert.equal(elsewhere[0].problems[0], `the webhook is another address of this n8n (${url}): HASS Updates 3 · Verdict `
      + 'buttons sets its own within 10 minutes when it runs');
  }
  const other = (await at('https://other.example/webhook/hass-update-agent/buttons')).items;
  assert.equal(other[0].problems[0], 'the webhook points at other.example, not at WEBHOOK_URL: another installation uses this bot');
  // without the setting nothing is compared
  assert.deepEqual((await at('https://other.example/webhook/xyz/webhook', '')).items, []);
});

// Poll, the default: HASS Updates 3 fetches the presses, and Telegram gives none while the bot has a webhook.
test('poll mode: no webhook and nothing waiting is fine; a webhook or waiting presses alert', async () => {
  const POLL = {};
  const none = await check(healthy({ url: '' }), POLL);
  assert.deepEqual(none.items, []);
  assert.ok(none.logs.includes('Check webhook: ok (poll), 0 pending'), none.logs.join('\n'));
  // a delivery error of a former webhook is no matter here
  assert.deepEqual((await check(healthy({ url: '', last_error_date: unix('2026-09-26T08:15:00Z'),
    last_error_message: 'Connection timed out' }), { HASS_UPDATES_BUTTONS: 'poll' })).items, []);

  const hooked = (await check(healthy({ url: 'https://other.example/webhook/hass-update-agent/buttons' }), POLL)).items;
  assert.deepEqual(hooked[0].problems, ['the bot has a webhook to other.example, so Telegram holds the presses back: '
    + 'HASS Updates 3 · Verdict buttons is not published, or another installation uses this bot']);
  const waiting = (await check(healthy({ url: '', pending_update_count: 3 }), { HASS_UPDATES_BUTTON_POLL_MINUTES: '5' })).items;
  assert.deepEqual(waiting[0].problems, ['presses wait at Telegram: HASS Updates 3 · Verdict buttons fetches them every 5 minutes when it runs']);
  assert.equal(waiting[0].text, '⚠️ HASS Updates: update buttons may not reach n8n.\n'
    + '• presses wait at Telegram: HASS Updates 3 · Verdict buttons fetches them every 5 minutes when it runs\n'
    + 'Presses not delivered: 3.\n'
    + 'Check that HASS Updates 3 · Verdict buttons is published and active.');
});

test('an unknown HASS_UPDATES_BUTTONS alerts: no press is handled', async () => {
  const { items } = await check(healthy({ url: '' }), { HASS_UPDATES_BUTTONS: 'polling' });
  assert.equal(items[0].problems[0], 'HASS_UPDATES_BUTTONS is "polling", not poll or webhook: HASS Updates 3 · Verdict buttons handles no press');
});

// Telegram: webhook alert sends HTML (history §8 item 92). A problem names WEBHOOK_URL or HASS_UPDATES_BUTTONS, whose _
// made Telegram refuse the alert as Markdown, and can quote a value with < or &.
test('the alert is escaped for HTML', async () => {
  const { items } = await check(healthy({ url: '' }), { HASS_UPDATES_BUTTONS: '<poll&>' });
  assert.equal(items[0].problems[0],
    'HASS_UPDATES_BUTTONS is "<poll&>", not poll or webhook: HASS Updates 3 · Verdict buttons handles no press');
  assert.match(items[0].text, /HASS_UPDATES_BUTTONS is "&lt;poll&amp;&gt;", not poll or webhook/);
  assert.doesNotMatch(items[0].text, /<|&(?!amp;|lt;|gt;)/);
});
