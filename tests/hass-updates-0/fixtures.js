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
  SUPERVISOR_TOKEN: 'supervisor-token',
};

const TABLES = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'deploy', 'data-tables.json'), 'utf8'));
/** The answer of a Table: create node: the table with its columns (in the order of the file unless given). */
function table(name, { createdAt = '2026-09-01T10:00:00.000Z', columns = TABLES[name] } = {}) {
  return { id: `id-${name}`, name, projectId: 'p1', createdAt,
    columns: columns.map((c, index) => ({ id: `c${index}`, name: c.name, type: c.type, index })) };
}

/** Item of an HTTP node with continueRegularOutput after a failed call. */
const httpError = (message) => ({ error: { message, name: 'NodeApiError' } });

/** The answers of every check node on a healthy instance; `over` replaces some of them. */
function answers(over = {}) {
  return {
    'Table: create HassUpdates': table('HassUpdates'),
    'Table: create HassVerdicts': table('HassVerdicts'),
    'Table: create HassAudits': table('HassAudits'),
    'HTTP GET: HA config': { version: '2026.10.1', time_zone: 'Europe/Berlin' },
    'HTTP POST: HA setup template': { data: '{"missing": []}' },
    'HTTP GET: HA core log': { data: '2026-10-27 13:00:00.000 INFO (MainThread) [homeassistant.core] Starting' },
    'HTTP GET: GitHub rate limit': { resources: { core: { limit: 5000, used: 10, remaining: 4990 } } },
    'HTTP GET: Anthropic models': { data: [{ id: 'claude-fable-5-1' }, { id: 'claude-sonnet-5' }, { id: 'claude-haiku-5-5' }] },
    'HTTP GET: Telegram get me': { ok: true, result: { id: 1, is_bot: true, username: 'example_updates_bot' } },
    'HTTP GET: Telegram webhook info': { ok: true, result: { url: 'https://ha.example:8443/webhook/abc/webhook', pending_update_count: 0 } },
    'Telegram: send report': { message_id: 11, chat: { id: 100000001 } },
    'Telegram: send alert test': { message_id: 12, chat: { id: -100000002 } },
    ...over,
  };
}

const refsOf = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, [v]]));

async function environment(env = ENV, locale) {
  return (await runCode({ workflow: WF, node: 'Code: check environment', input: [{}], env, now: NOW, locale })).items[0];
}

async function report(over = {}, env = ENV) {
  const checks = (await environment(env)).checks;
  return (await runCode({ workflow: WF, node: 'Code: build report', input: [{}], env, now: NOW,
    refs: { 'Code: check environment': [{ checks }], ...refsOf(answers(over)) } })).items[0];
}

async function finalReport(over = {}, env = ENV) {
  const built = await report(over, env);
  return (await runCode({ workflow: WF, node: 'Code: final report', input: [{}], env, now: NOW,
    refs: { 'Code: build report': [built], ...refsOf(answers(over)) } })).items;
}

module.exports = { WF, NOW, TOKEN, ENV, TABLES, table, httpError, answers, environment, report, finalReport };
