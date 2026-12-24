'use strict';
// Every call the agent makes outside n8n: the address it asks, how long it waits, the credential it signs in with, and
// which calls are tried again. No test of a Code node sees any of it; the mutation sweep after the review of 30.10
// changed each of them without a test failing (history §8 item 87).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadWorkflow } = require('../n8n-code-harness');
const { evaluate } = require('../n8n-flow');

const FILES = ['hass-updates-0.json', 'hass-updates-1.json', 'hass-updates-2.json', 'hass-updates-3.json',
  'hass-updates-4.json', 'hass-updates-5.json', 'global-error-handler.json'];
const WORKFLOWS = FILES.map(f => loadWorkflow(f));
const all = (pick) => WORKFLOWS.flatMap(wf => wf.nodes.filter(n => pick(n, wf)).map(n => ({ wf, n, at: `${wf.name} → ${n.name}` })));
const kind = (n) => n.type.split('.').pop();
const isHttp = (n) => kind(n) === 'httpRequest' || kind(n) === 'httpRequestTool';

// The address as the service sees it: the settings the guide leaves at their defaults, the tokens as placeholders,
// and every field of an item or of another node as {field}.
const FIELD = new Proxy({}, { get: (_, key) => (typeof key === 'string' ? `{${key}}` : undefined) });
const SAMPLE = { env: { SUPERVISOR_TOKEN: '<supervisor token>', TELEGRAM_UPDATES_BOT_TOKEN: '<bot token>',
  WEBHOOK_URL: 'https://example.org:8443/' }, output: () => [{ json: FIELD }] };

const CALLS = {
  'HASS Updates 0 · Setup check → HTTP GET: HA config': 'GET http://supervisor/core/api/config · 15 s',
  'HASS Updates 0 · Setup check → HTTP POST: HA setup template': 'POST http://supervisor/core/api/template · 15 s',
  'HASS Updates 0 · Setup check → HTTP GET: HA core log': 'GET https://homeassistant:8123/api/hassio/core/logs · 15 s',
  'HASS Updates 0 · Setup check → HTTP GET: GitHub rate limit': 'GET https://api.github.com/rate_limit · 15 s',
  'HASS Updates 0 · Setup check → HTTP GET: Anthropic models': 'GET https://api.anthropic.com/v1/models?limit=1000 · 15 s',
  'HASS Updates 0 · Setup check → HTTP GET: Telegram get me': 'GET https://api.telegram.org/bot<bot token>/getMe · 15 s',
  'HASS Updates 0 · Setup check → HTTP GET: Telegram webhook info': 'GET https://api.telegram.org/bot<bot token>/getWebhookInfo · 15 s',
  'HASS Updates 0 · Setup check → HTTP GET: GitHub docs': 'GET https://api.github.com/repos/brusini/hass-update-agent/git/trees/main:docs/hass-update-agent · 15 s',
  'HASS Updates 0 · Setup check → HTTP GET: n8n public editor': 'GET https://example.org:8443/rest/settings · 10 s',
  'HASS Updates 1 · Poll HA → HTTP POST: HA classify entities': 'POST http://supervisor/core/api/template',
  'HASS Updates 1 · Poll HA → HTTP GET: HA states': 'GET http://supervisor/core/api/states',
  'HASS Updates 1 · Poll HA → HTTP POST: HA poller timestamp': 'POST http://supervisor/core/api/services/input_datetime/set_datetime',
  'HASS Updates 1 · Poll HA → HTTP POST: HA poller heartbeat': 'POST http://supervisor/core/api/states/sensor.hass_updates_poller',
  'HASS Updates 2 · AI verdict → HTTP GET: GitHub release': 'GET https://api.github.com/repos/{_repo}/releases/tags/{TargetVersion}',
  'HASS Updates 2 · AI verdict → HTTP GET: GitHub release v-tag': 'GET https://api.github.com/repos/{_repo}/releases/tags/v{TargetVersion}',
  'HASS Updates 2 · AI verdict → HTTP GET: GitHub addon changelog': 'GET https://api.github.com/repos/{_repo}/contents/{_addonPath}/CHANGELOG.md?ref={_addonRef}',
  'HASS Updates 2 · AI verdict → HTTP GET: GitHub releases': 'GET https://api.github.com/repos/{_repo}/releases?per_page=100',
  'HASS Updates 2 · AI verdict → HTTP GET: HA blog post': 'GET https://api.github.com/repos/home-assistant/home-assistant.io/contents/{_blogPath}?ref=current',
  'HASS Updates 2 · AI verdict → HTTP GET: GitHub repo meta': 'GET https://api.github.com/repos/{_repo}',
  'HASS Updates 2 · AI verdict → HTTP GET: GitHub search issues': 'GET https://api.github.com/search/issues',
  'HASS Updates 2 · AI verdict → github_search_issues': 'GET https://api.github.com/search/issues',
  'HASS Updates 2 · AI verdict → github_search_upstream': 'GET https://api.github.com/search/issues',
  'HASS Updates 2 · AI verdict → HTTP GET: GitHub rate limit': 'GET https://api.github.com/rate_limit',
  'HASS Updates 2 · AI verdict → HTTP GET: Telegram webhook info': 'GET https://api.telegram.org/bot<bot token>/getWebhookInfo',
  'HASS Updates 2 · AI verdict → HTTP GET: Supervisor os info': 'GET http://supervisor/os/info',
  'HASS Updates 2 · AI verdict → HTTP GET: Supervisor host info': 'GET http://supervisor/host/info',
  'HASS Updates 2 · AI verdict → HTTP GET: Supervisor hardware info': 'GET http://supervisor/hardware/info',
  'HASS Updates 2 · AI verdict → HTTP GET: Supervisor network info': 'GET http://supervisor/network/info',
  'HASS Updates 2 · AI verdict → HTTP GET: HA config': 'GET http://supervisor/core/api/config',
  'HASS Updates 2 · AI verdict → HTTP GET: HA alerts': 'GET https://alerts.home-assistant.io/alerts.json · 15 s',
  'HASS Updates 2 · AI verdict → HTTP GET: HA read entity': 'GET http://supervisor/core/api/states/{EntityId}',
  'HASS Updates 2 · AI verdict → HTTP POST: HA evaluator timestamp': 'POST http://supervisor/core/api/services/input_datetime/set_datetime',
  'HASS Updates 3 · Verdict buttons → HTTP POST: Telegram remove buttons': 'POST https://api.telegram.org/bot<bot token>/editMessageReplyMarkup',
  'HASS Updates 3 · Verdict buttons → HTTP POST: HA host reboot': 'POST http://supervisor/core/api/services/hassio/host_reboot · 15 s',
  'HASS Updates 3 · Verdict buttons → HTTP POST: HA core restart': 'POST http://supervisor/core/api/services/homeassistant/restart · 15 s',
  'HASS Updates 4 · Install and verify → HTTP GET: HA config': 'GET http://supervisor/core/api/config · 15 s',
  'HASS Updates 4 · Install and verify → HTTP GET: HA check entity': 'GET http://supervisor/core/api/states/{EntityId}',
  'HASS Updates 4 · Install and verify → HTTP POST: HA update install': 'POST http://supervisor/core/api/services/update/install · 30 s',
  'HASS Updates 4 · Install and verify → HTTP GET: HA verify entity': 'GET http://supervisor/core/api/states/{EntityId}',
  'HASS Updates 4 · Install and verify → HTTP GET: HA addon log': 'GET https://homeassistant:8123/api/hassio/addons/{Slug}/logs?verbose&no_colors · 30 s',
  'HASS Updates 4 · Install and verify → HTTP POST: HA installer timestamp': 'POST http://supervisor/core/api/services/input_datetime/set_datetime',
  'HASS Updates 5 · Monthly audit → HTTP GET: GitHub architecture doc': 'GET https://api.github.com/repos/brusini/hass-update-agent/contents/docs/hass-update-agent/architecture.md?ref=main',
  'HASS Updates 5 · Monthly audit → HTTP GET: GitHub history doc': 'GET https://api.github.com/repos/brusini/hass-update-agent/contents/docs/hass-update-agent/history.md?ref=main',
};

test('every HTTP call: the method, the address and the timeout', () => {
  const seen = all(isHttp).map(({ n, at }) => {
    const timeout = (n.parameters.options || {}).timeout;
    const call = `${n.parameters.method || 'GET'} ${evaluate(n.parameters.url, FIELD, SAMPLE)}${timeout ? ` · ${timeout / 1000} s` : ''}`;
    assert.equal(call, CALLS[at], at);
    return at;
  });
  assert.deepEqual(seen.sort(), Object.keys(CALLS).sort());
});

// The parts of an address that stay out when there is nothing to put in them: the add-on folder and branch of a
// changelog, and the blog post of a release that has none (that call then fails, and the node continues on error).
const OPTIONAL = ['_addonPath', '_addonRef', '_blogPath'];
const WITHOUT = {
  'HASS Updates 2 · AI verdict → HTTP GET: GitHub addon changelog': 'https://api.github.com/repos/{_repo}/contents/CHANGELOG.md',
  'HASS Updates 2 · AI verdict → HTTP GET: HA blog post': '',
};

test('an address without its optional parts', () => {
  const field = new Proxy({}, { get: (_, key) => (OPTIONAL.includes(key) ? '' : FIELD[key]) });
  const sample = { ...SAMPLE, output: () => [{ json: field }] };
  for (const [at, url] of Object.entries(WITHOUT)) {
    const { n } = all((n, wf) => `${wf.name} → ${n.name}` === at)[0];
    assert.equal(evaluate(n.parameters.url, field, sample), url, at);
  }
});

// The credential each service needs, by the names of the deployment guide (deploy.md step 4; docs.test.js holds the
// guide to its list). An HTTP node sends a bound credential only when its authentication says so.
const ALERT_BOT = Symbol('any Telegram credential');
function signIn(n) {
  const url = String(n.parameters.url || '');
  if (kind(n) === 'lmChatAnthropic') return { type: 'anthropicApi', name: 'Anthropic account' };
  if (isHttp(n)) {
    if (url.includes('api.github.com')) return { type: 'httpBearerAuth', name: 'GitHub PAT', auth: 'genericCredentialType' };
    if (url.includes('api.anthropic.com')) return { type: 'anthropicApi', name: 'Anthropic account', auth: 'predefinedCredentialType' };
    // The add-on logs come through the HA core proxy, with the token of an HA user (CLAUDE.md "Known, do not touch").
    if (url.includes('$env.HASS_UPDATES_HA_URL')) return { type: 'httpBearerAuth', name: 'HA (local)', auth: 'genericCredentialType' };
    return null;   // the Supervisor proxy and the Telegram bot API take their token from the environment
  }
  if (kind(n) === 'telegram' || kind(n) === 'telegramTrigger') {
    // Only the bot that receives the presses can answer them, and the owner's chat hears from that bot. The alert chat
    // may have a bot of its own (the guide uses the updates bot there too).
    const alert = String(n.parameters.chatId || '').includes('$env.HASS_UPDATES_ALERT_CHAT_ID');
    return { type: 'telegramApi', name: alert ? ALERT_BOT : 'Updates Bot' };
  }
  return null;
}

test('every node that signs in somewhere uses the credential of the guide for that service', () => {
  const wrong = [];
  for (const { n, at } of all(n => kind(n) !== 'stickyNote')) {
    const want = signIn(n);
    const creds = Object.entries(n.credentials || {});
    if (!want) {
      if (creds.length) wrong.push(`${at}: signs in with ${creds.map(([t]) => t).join(', ')}, which it does not need`);
      continue;
    }
    const [type, cred] = creds[0] || [];
    if (creds.length !== 1 || type !== want.type) { wrong.push(`${at}: wants one ${want.type}, has ${creds.map(([t]) => t).join(', ') || 'none'}`); continue; }
    if (want.name !== ALERT_BOT && cred.name !== want.name) wrong.push(`${at}: ${cred.name}, not ${want.name}`);
    if (want.auth) {
      const p = n.parameters;
      const sends = want.auth === 'genericCredentialType' ? p.genericAuthType : p.nodeCredentialType;
      if (p.authentication !== want.auth || sends !== want.type) wrong.push(`${at}: the credential is bound but not sent`);
    }
  }
  assert.deepEqual(wrong, []);
});

// A run nobody watches — a schedule, an error — has no one to send a message again, and a GitHub read whose failure
// stops such a run would end it on one network hiccup: both are tried three times before they count as failed.
test('the messages and the run-stopping GitHub reads of an unattended run are tried three times', () => {
  const unattended = (wf) => wf.nodes.some(n => ['scheduleTrigger', 'errorTrigger'].includes(kind(n)));
  const message = (n) => kind(n) === 'telegram' && (n.parameters.resource || 'message') === 'message';
  // A tool of the agent is left out: its error goes back to the model as the answer, it does not stop the run.
  const stoppingRead = (n) => kind(n) === 'httpRequest' && String(n.parameters.url).includes('api.github.com') && !n.onError;
  const nodes = all((n, wf) => unattended(wf) && (message(n) || stoppingRead(n)));
  assert.ok(nodes.length >= 8, nodes.map(x => x.at).join('\n'));
  // Three tries is the default, which the UI leaves out of the export.
  const wrong = nodes.filter(({ n }) => !(n.retryOnFail === true && (n.maxTries ?? 3) === 3 && n.waitBetweenTries >= 3000))
    .map(({ n, at }) => `${at}: retryOnFail ${n.retryOnFail}, maxTries ${n.maxTries}, wait ${n.waitBetweenTries}`);
  assert.deepEqual(wrong, []);
});
