'use strict';
// Fixtures for HASS Updates 0 · Setup check: a healthy instance, and helpers to break one answer at a time.
const fs = require('fs');
const path = require('path');
const { runCode, loadWorkflow } = require('../n8n-code-harness');

const WF = loadWorkflow('hass-updates-0.json');
const NOW = '2026-10-27T13:00:00.000Z';
const TOKEN = '1234567890:AAE_fake_token_for_the_setup_check_tests';

const ENV = {
  HASS_UPDATES_CHAT_ID: '100000001',
  HASS_UPDATES_ALERT_CHAT_ID: '-100000002',
  TELEGRAM_UPDATES_BOT_TOKEN: TOKEN,
  WEBHOOK_URL: 'https://ha.example:8443/',
  // Telegram delivers the presses here (history §8 item 91); the default, poll, needs no public address.
  HASS_UPDATES_BUTTONS: 'webhook',
  SUPERVISOR_TOKEN: 'supervisor-token',
};

const TABLES = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'deploy', 'data-tables.json'), 'utf8'));
/** The answer of a Table: create node: the table with its columns (in the order of the file unless given). */
function table(name, { createdAt = '2026-09-01T10:00:00.000Z', columns = TABLES[name] } = {}) {
  return { id: `id-${name}`, name, projectId: 'p1', createdAt,
    columns: columns.map((c, index) => ({ id: `c${index}`, name: c.name, type: c.type, index })) };
}

/** Item of an HTTP node with continueRegularOutput after a failed call. */
const httpError = (message, httpCode) => ({ error: { message, name: 'NodeApiError', ...(httpCode ? { httpCode } : {}) } });

/** The answer of HTTP GET: GitHub rate limit, which returns the whole response: body, headers, status. */
const rateLimit = ({ remaining = 4990, expires = '2027-10-27 13:00:00 UTC' } = {}) => ({
  body: { resources: { core: { limit: 5000, used: 5000 - remaining, remaining } } },
  headers: { 'content-type': 'application/json; charset=utf-8',
    ...(expires ? { 'github-authentication-token-expiration': expires } : {}) },
  statusCode: 200, statusMessage: 'OK',
});
/** HTTP GET: GitHub docs: the git tree of docs/hass-update-agent (names, no download links), as text. */
const docsListing = (names = ['architecture.md', 'deploy.md', 'history.md', 'wf1-poller.md']) => ({
  data: JSON.stringify({ sha: 'c320e8e', truncated: false,
    tree: names.map(path => ({ path, mode: '100644', type: 'blob', sha: 'b06be1c', size: 1000 })) }) });
/** HTTP GET: n8n public editor when n8n answers from the internet: the public settings of the editor. */
const editorSettings = () => ({ data: JSON.stringify({ data: { settingsMode: 'public', versionCli: '2.45.3', userManagement: {} } }) });

/** The answers of every check node on a healthy instance; `over` replaces some of them. */
function answers(over = {}) {
  return {
    'Table: create HassUpdates': table('HassUpdates'),
    'Table: create HassVerdicts': table('HassVerdicts'),
    'Table: create HassAudits': table('HassAudits'),
    'HTTP GET: HA config': { version: '2026.10.1', time_zone: 'Europe/Berlin' },
    'HTTP POST: HA setup template': { data: '{"missing": []}' },
    // the Marketplace refuses the installed version once its warning has passed (live probe, 03.12)
    'Code: probe marketplace': { result: 'ok', data: { entity: 'update.flex_slider_card_update', version: 'v3.1.0',
      status: 500, accepted: true, message: 'Version v3.1.0 of marsoupilami25/flex-slider-card is already installed' } },
    'HTTP GET: HA core log': { data: '2026-10-27 13:00:00.000 INFO (MainThread) [homeassistant.core] Starting' },
    'HTTP GET: GitHub rate limit': rateLimit(),
    'HTTP GET: GitHub docs': docsListing(),
    'HTTP GET: Anthropic models': { data: [{ id: 'claude-fable-5-1' }, { id: 'claude-sonnet-5' }, { id: 'claude-haiku-5-5' }] },
    'HTTP GET: Telegram get me': { ok: true, result: { id: 1, is_bot: true, username: 'example_updates_bot' } },
    'HTTP GET: Telegram webhook info': { ok: true, result: { url: 'https://ha.example:8443/webhook/hass-update-agent/buttons', pending_update_count: 0 } },
    // what NPM answers with the recipe of the guide: only /webhook/ gets through
    'HTTP GET: n8n public editor': httpError('Bad gateway - the service failed to handle your request', '502'),
    'Telegram: send report': { ok: true, result: { message_id: 11, from: { id: 1, is_bot: true, username: 'example_updates_bot' },
      chat: { id: 100000001 } } },
    // the answer of Send a text message in Global Error Handler, passed back by the sub-workflow
    'Execute: alert test': { ok: true, result: { message_id: 12, chat: { id: -100000002 } } },
    ...over,
  };
}

const refsOf = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, [v]]));

async function environment(env = ENV, locale) {
  return (await runCode({ workflow: WF, node: 'Code: check environment', input: [{}], env, now: NOW, locale })).items[0];
}

async function report(over = {}, env = ENV, timezone = 'Europe/Berlin') {
  const checks = (await environment(env)).checks;
  return (await runCode({ workflow: WF, node: 'Code: build report', input: [{}], env, now: NOW, timezone,
    refs: { 'Code: check environment': [{ checks }], ...refsOf(answers(over)) } })).items[0];
}

async function finalReport(over = {}, env = ENV) {
  const built = await report(over, env);
  return (await runCode({ workflow: WF, node: 'Code: final report', input: [{}], env, now: NOW,
    refs: { 'Code: build report': [built], ...refsOf(answers(over)) } })).items;
}

module.exports = { WF, NOW, TOKEN, ENV, TABLES, table, httpError, rateLimit, docsListing, editorSettings, answers,
  environment, report, finalReport };
