'use strict';
// Code: sync buttons — how presses reach HASS Updates 3 · Verdict buttons (history §8 item 91): fetched from Telegram
// every few minutes (poll, the default), or delivered to Trigger: button webhook, whose webhook this node registers.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, SECRET, press } = require('./fixtures');

const NODE = 'Code: sync buttons';
const TOKEN = '123456:test-token-of-the-updates-bot-000000';
const ENV = { TELEGRAM_UPDATES_BOT_TOKEN: TOKEN };
const HOOK_ENV = { ...ENV, HASS_UPDATES_BUTTONS: 'webhook', WEBHOOK_URL: 'https://ha.example:8443' };
const HOOK = 'https://ha.example:8443/webhook/hass-update-agent/buttons';
const AT = (hhmm) => `2026-12-04T${hhmm}:00.000Z`;   // on the hour the minute is a multiple of 60
const MIN = 60000;

/**
 * A fake Bot API: `updates` waiting, `webhook` set (url), `fail` { method: answer } where the answer is
 * { status, description } (an HTTP error answer) or an Error (no answer at all). Calls are recorded in order.
 */
function telegram({ updates = [], webhook = '', fail = {} } = {}) {
  const calls = [];
  const state = { updates: [...updates], webhook };
  const answer = (status, body) => ({ statusCode: status, body });
  const http = (o) => {
    const m = /^https:\/\/api\.telegram\.org\/bot([^/]+)\/(\w+)$/.exec(o.url);
    if (!m) throw new Error(`Unexpected request: ${o.url}`);
    const [, token, method] = m;
    assert.equal(token, TOKEN);
    assert.equal(o.method, 'POST');
    assert.equal(o.ignoreHttpStatusErrors, true);
    assert.equal(o.returnFullResponse, true);
    calls.push({ method, body: o.body });
    const f = fail[method];
    if (f instanceof Error) throw f;
    if (f) return answer(f.status, { ok: false, error_code: f.status, description: f.description });
    if (method === 'getUpdates') {
      if (state.webhook) return answer(409, { ok: false, error_code: 409,
        description: "Conflict: can't use getUpdates method while webhook is active; use deleteWebhook to delete the webhook first" });
      if (o.body.offset) state.updates = state.updates.filter(u => u.update_id >= o.body.offset);
      return answer(200, { ok: true, result: state.updates.slice(0, o.body.limit || 100) });
    }
    if (method === 'deleteWebhook') { state.webhook = ''; return answer(200, { ok: true, result: true }); }
    if (method === 'getWebhookInfo') return answer(200, { ok: true, result: { url: state.webhook, pending_update_count: 0 } });
    if (method === 'setWebhook') { state.webhook = o.body.url; return answer(200, { ok: true, result: true }); }
    throw new Error(`Unexpected method: ${method}`);
  };
  return { http, calls, state };
}

const sync = ({ tg = telegram(), env = ENV, now = AT('10:00'), staticData = {} } = {}) =>
  runCode({ workflow: WF, node: NODE, input: [{}], http: tg.http, env, now, staticData })
    .then(r => ({ ...r, calls: tg.calls.map(c => c.method), bodies: tg.calls.map(c => c.body), tg }));

const update = (id, data = '2925:install') => ({ ...press({ data }), update_id: id });

test('poll is the default: no press waiting, one call, the fetch remembered', async () => {
  const r = await sync();
  assert.deepEqual(r.items, []);
  assert.deepEqual(r.calls, ['getUpdates']);
  assert.deepEqual(r.bodies[0], { timeout: 0, allowed_updates: ['callback_query'] });
  assert.equal(r.staticData.buttons.lastPoll, Date.parse(AT('10:00')));
});

test('presses are confirmed before they are handed on, one item each, other updates dropped', async () => {
  const message = { update_id: 12, message: { text: 'hi' } };
  const staticData = { buttons: { lastPoll: Date.parse(AT('10:00')) - MIN } };
  const tg = telegram({ updates: [update(10, '2925:install'), update(11, '2926:skip'), message] });
  const r = await sync({ tg, staticData });
  assert.deepEqual(r.calls, ['getUpdates', 'getUpdates']);
  assert.deepEqual(r.bodies[1], { offset: 13, limit: 1, timeout: 0 });
  assert.deepEqual(tg.state.updates, [], 'nothing left at Telegram');
  assert.deepEqual(r.items.map(i => [i.update_id, i.callback_query.data, i._source, i._late]),
    [[10, '2925:install', 'poll', false], [11, '2926:skip', 'poll', false]]);
});

test('a press is late after a gap longer than the interval and 10 minutes, and on the first fetch', async () => {
  const late = async (gapMinutes, env = ENV) => {
    const now = AT('10:00');
    const staticData = gapMinutes === null ? {} : { buttons: { lastPoll: Date.parse(now) - gapMinutes * MIN } };
    const r = await sync({ tg: telegram({ updates: [update(10)] }), staticData, env, now });
    return r.items[0]._late;
  };
  assert.equal(await late(1), false);
  assert.equal(await late(11), false);
  assert.equal(await late(12), true);
  assert.equal(await late(null), true);
  const every15 = { ...ENV, HASS_UPDATES_BUTTON_POLL_MINUTES: '15' };
  assert.equal(await late(25, every15), false);
  assert.equal(await late(26, every15), true);
});

test('the interval is counted from the epoch: every 5 minutes fetches at :00 and :05, not at :03', async () => {
  const env = { ...ENV, HASS_UPDATES_BUTTON_POLL_MINUTES: '5' };
  assert.deepEqual((await sync({ env, now: AT('10:03') })).calls, []);
  assert.deepEqual((await sync({ env, now: AT('10:05') })).calls, ['getUpdates']);
  // 7 does not divide 60, and the pace stays even: 7 minutes apart across the hour.
  const seven = [];
  for (let m = Date.parse(AT('10:00')); m < Date.parse(AT('11:00')); m += MIN) {
    const r = await sync({ env: { ...ENV, HASS_UPDATES_BUTTON_POLL_MINUTES: '7' }, now: new Date(m).toISOString() });
    if (r.calls.length) seven.push(m);
  }
  assert.ok(seven.length >= 8);
  for (let i = 1; i < seven.length; i++) assert.equal(seven[i] - seven[i - 1], 7 * MIN);
});

test('a webhook left on the bot is removed, presses kept, and the fetch goes on', async () => {
  const tg = telegram({ webhook: 'https://old.example/webhook/x', updates: [update(10)] });
  const r = await sync({ tg });
  assert.deepEqual(r.calls, ['getUpdates', 'deleteWebhook', 'getUpdates', 'getUpdates']);
  assert.deepEqual(r.bodies[1], { drop_pending_updates: false });
  assert.equal(r.items.length, 1);
  assert.ok(r.logs.some(l => /removed the webhook of the bot/.test(l)));
});

test('presses that could not be confirmed are not handed on: they come again next time', async () => {
  const tg = telegram({ updates: [update(10)], fail: {} });
  const http = (o) => (o.body && o.body.offset ? { statusCode: 502, body: { ok: false, error_code: 502, description: 'Bad Gateway' } } : tg.http(o));
  const r = await runCode({ workflow: WF, node: NODE, input: [{}], http, env: ENV, now: AT('10:00'), staticData: {} });
  assert.deepEqual(r.items, []);
  assert.equal(r.staticData.buttons.lastPoll, undefined);
  assert.match(r.logs[0], /confirming the presses: Bad Gateway/);
});

test('Telegram out of reach: logged without the token, one alert after an hour, then quiet until it comes back', async () => {
  const down = () => telegram({ fail: { getUpdates: new Error(`getaddrinfo ENOTFOUND api.telegram.org /bot${TOKEN}/getUpdates`) } });
  const staticData = {};
  const t0 = Date.parse(AT('10:00'));
  let r = await sync({ tg: down(), staticData, now: AT('10:00') });
  assert.deepEqual(r.items, []);
  assert.match(r.logs[0], /^Sync buttons: Telegram not reached: getaddrinfo ENOTFOUND api\.telegram\.org \/bot<token>\/getUpdates$/);
  r = await sync({ tg: down(), staticData, now: new Date(t0 + 59 * MIN).toISOString() });
  assert.deepEqual(r.items, []);
  r = await sync({ tg: down(), staticData, now: new Date(t0 + 60 * MIN).toISOString() });
  assert.equal(r.items.length, 1);
  assert.match(r.items[0]._fault, /^No button press handled for 60 min: Telegram not reached: .*<token>.*HASS Updates 0 · Setup check shows what to fix/);
  assert.ok(!JSON.stringify(r).includes(TOKEN.split(':')[1]));
  r = await sync({ tg: down(), staticData, now: new Date(t0 + 61 * MIN).toISOString() });
  assert.deepEqual(r.items, [], 'one alert per outage');
  r = await sync({ tg: telegram(), staticData, now: new Date(t0 + 62 * MIN).toISOString() });
  assert.match(r.logs.join('\n'), /Telegram reached again after 62 min/);
  assert.equal(staticData.buttons.faultSince, null);
  r = await sync({ tg: down(), staticData, now: new Date(t0 + 63 * MIN).toISOString() });
  assert.deepEqual(r.items, [], 'a new outage starts its own hour');
});

test('settings that stop the presses count as an outage: a wrong mode, interval or token', async () => {
  for (const [env, why] of [
    [{ ...ENV, HASS_UPDATES_BUTTONS: 'push' }, /HASS_UPDATES_BUTTONS is "push", not poll or webhook/],
    [{ ...ENV, HASS_UPDATES_BUTTON_POLL_MINUTES: '0' }, /HASS_UPDATES_BUTTON_POLL_MINUTES is "0", not a whole number from 1 to 60/],
    [{ ...ENV, HASS_UPDATES_BUTTON_POLL_MINUTES: '1.5' }, /not a whole number/],
    [{ ...ENV, HASS_UPDATES_BUTTON_POLL_MINUTES: '61' }, /not a whole number/],
    [{}, /TELEGRAM_UPDATES_BOT_TOKEN is not set/],
    [{ ...HOOK_ENV, WEBHOOK_URL: '' }, /WEBHOOK_URL is not an https:\/\/ address/],
    [{ ...HOOK_ENV, WEBHOOK_URL: 'http://ha.example:8443/' }, /WEBHOOK_URL is not an https:\/\/ address/],
  ]) {
    const staticData = {};
    const r = await sync({ env, staticData });
    assert.deepEqual(r.calls, [], JSON.stringify(env));
    assert.match(r.logs[0], why);
    assert.equal(staticData.buttons.faultSince, Date.parse(AT('10:00')));
  }
});

test('webhook: registered on the first run with its secret, then checked every 10 minutes', async () => {
  const tg = telegram();
  const staticData = {};
  let r = await sync({ tg, env: HOOK_ENV, staticData, now: AT('10:03') });
  assert.deepEqual(r.calls, ['getWebhookInfo', 'setWebhook']);
  assert.deepEqual(r.bodies[1], { url: HOOK, secret_token: SECRET, allowed_updates: ['callback_query'] });
  assert.equal(SECRET, 'workflow-or-table-id-4_buttons');
  assert.deepEqual(staticData.buttons.webhook, { url: HOOK, secret: SECRET });
  assert.deepEqual(r.items, []);
  r = await sync({ tg, env: HOOK_ENV, staticData, now: AT('10:04') });
  assert.deepEqual(r.calls, ['getWebhookInfo', 'setWebhook'], 'unchanged from the first run: no call at 10:04');
  r = await sync({ tg, env: HOOK_ENV, staticData, now: AT('10:10') });
  assert.deepEqual(r.calls.slice(2), ['getWebhookInfo'], 'a check at 10:10 finds it in place');
  tg.state.webhook = 'https://other.example/webhook/hass-update-agent/buttons';
  r = await sync({ tg, env: HOOK_ENV, staticData, now: AT('10:20') });
  assert.deepEqual(r.calls.slice(3), ['getWebhookInfo', 'setWebhook'], 'another address is replaced');
  assert.match(r.logs[0], /webhook set to .*\(Telegram had https:\/\/other\.example/);
});

test('webhook: a new WEBHOOK_URL or a new workflow id is registered at once', async () => {
  const tg = telegram({ webhook: HOOK });
  const recorded = { buttons: { webhook: { url: HOOK, secret: 'oldWorkflowId_buttons' } } };
  let r = await sync({ tg, env: HOOK_ENV, staticData: recorded, now: AT('10:03') });
  assert.deepEqual(r.calls, ['getWebhookInfo', 'setWebhook'], 'same address, other secret');
  r = await sync({ tg, env: { ...HOOK_ENV, WEBHOOK_URL: 'https://new.example/' }, staticData: recorded, now: AT('10:04') });
  assert.deepEqual(r.calls.slice(2), ['getWebhookInfo', 'setWebhook']);
  assert.equal(tg.state.webhook, 'https://new.example/webhook/hass-update-agent/buttons');
});

test('back to poll: the record of the webhook goes, so webhook mode registers it again at once', async () => {
  const staticData = { buttons: { webhook: { url: HOOK, secret: SECRET } } };
  await sync({ staticData });
  assert.equal(staticData.buttons.webhook, undefined);
});

test('webhook: a refused setWebhook is an outage, logged in Telegram\'s words', async () => {
  const tg = telegram({ fail: { setWebhook: { status: 400, description: 'Bad Request: bad webhook: Failed to resolve host' } } });
  const staticData = {};
  const r = await sync({ tg, env: HOOK_ENV, staticData });
  assert.match(r.logs[0], /^Sync buttons: setWebhook: Bad Request: bad webhook: Failed to resolve host$/);
  assert.equal(staticData.buttons.webhook, undefined);
  assert.equal(staticData.buttons.faultSince, Date.parse(AT('10:00')));
});
