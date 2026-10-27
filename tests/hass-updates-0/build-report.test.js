'use strict';
// Code: build report — every check answer becomes a row with a plain fix; the Telegram summary from the catalogue.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadWorkflow } = require('../n8n-code-harness');
const { WF, TOKEN, TABLES, table, httpError, report } = require('./fixtures');

const row = (out, area, check) => out.checks.find(c => c.area === area && c.check === check);

test('a healthy instance: 19 checks pass and the summary says so', async () => {
  const out = await report();
  assert.equal(out.checks.length, 19);
  assert.deepEqual(out.checks.filter(c => c.status !== 'ok'), []);
  assert.equal(out.text, 'HASS Updates setup check: 19 of 19 checks passed.\nEverything is ready.');
  assert.equal(row(out, 'Data tables', 'HassVerdicts').detail, 'Exists with 40 columns.');
  assert.equal(row(out, 'Telegram', 'Bot').detail, 'Bot @example_updates_bot answers.');
});

test('Telegram unreachable: the bot and the presses fail with a network fix', async () => {
  const offline = httpError('getaddrinfo EAI_AGAIN api.telegram.org');
  const out = await report({ 'HTTP GET: Telegram get me': offline, 'HTTP GET: Telegram webhook info': offline });
  for (const check of ['Bot', 'Button presses']) {
    const r = row(out, 'Telegram', check);
    assert.equal(r.status, 'fail');
    assert.match(r.fix, /^n8n cannot reach api\.telegram\.org\. Check the internet connection and the DNS/);
  }
  assert.match(out.text, /^HASS Updates setup check: 17 of 19 checks passed\.\n2 checks failed; the run in n8n shows what to fix:\n✗ Telegram · Bot:/);
});

test('a refused bot token: the fix points at BotFather, and the token never appears', async () => {
  const out = await report({ 'HTTP GET: Telegram get me':
    httpError(`401 - Unauthorized (GET https://api.telegram.org/bot${TOKEN}/getMe)`) });
  const r = row(out, 'Telegram', 'Bot');
  assert.equal(r.status, 'fail');
  assert.match(r.fix, /copy it from @BotFather into TELEGRAM_UPDATES_BOT_TOKEN/);
  assert.equal(JSON.stringify(out).includes(TOKEN), false);
  assert.match(r.detail, /bot\*\*\*/);
});

test('data tables: created now, missing columns, and extra columns', async () => {
  const columns = TABLES.HassAudits.filter(c => c.name !== 'Language').map(c => (c.name === 'Cases' ? { ...c, type: 'string' } : c));
  const out = await report({
    'Table: create HassUpdates': table('HassUpdates', { createdAt: '2026-10-27T12:59:00.000Z' }),
    'Table: create HassAudits': table('HassAudits', { columns }),
    'Table: create HassVerdicts': table('HassVerdicts', { columns: [...TABLES.HassVerdicts, { name: 'Note', type: 'string' }] }),
  });
  assert.equal(row(out, 'Data tables', 'HassUpdates').detail, 'Created now with 28 columns.');
  const audits = row(out, 'Data tables', 'HassAudits');
  assert.equal(audits.status, 'fail');
  assert.equal(audits.detail, 'Columns missing or of another type: Cases (number), Language (string).');
  assert.equal(row(out, 'Data tables', 'HassVerdicts').status, 'warn');
  const failed = await report({ 'Table: create HassUpdates': httpError('Could not create the data table') });
  assert.equal(row(failed, 'Data tables', 'HassUpdates').status, 'fail');
});

test('Home Assistant: an old version, a missing package, and the reasons the add-on log fails', async () => {
  const out = await report({
    'HTTP GET: HA config': { version: '2026.8.3' },
    'HTTP POST: HA setup template': { data: '{"missing": ["input_datetime.hass_updates_last_poll"]}' },
  });
  assert.equal(row(out, 'Home Assistant', 'Version').status, 'fail');
  assert.match(row(out, 'Home Assistant', 'Package').fix, /Install the package hass_update_agent\.yaml/);

  const log = async (message) => row(await report({ 'HTTP GET: HA core log': httpError(message) }),
    'Home Assistant', 'Add-on logs (HA (local))').fix;
  assert.match(await log('Node does not have any credentials set'),
    /^Select the credential HA \(local\) in the node HTTP GET: HA core log here and in HASS Updates 4 → HTTP GET: HA addon log\.$/);
  assert.match(await log('401 - Unauthorized'), /create a new long-lived access token of an administrator/);
  assert.match(await log('write EPROTO SSL routines:wrong version number'),
    /^Home Assistant does not answer at https:\/\/homeassistant:8123\. If it does not use HTTPS, add HASS_UPDATES_HA_URL: http:\/\/homeassistant:8123/);
});

test('the Supervisor: checked through the HA proxy, never asked about the add-on itself', async () => {
  const ok = await report();
  assert.equal(row(ok, 'Home Assistant', 'Supervisor').detail, 'n8n reaches Home Assistant through the Supervisor.');
  const fix = async (message) => {
    const out = await report({ 'HTTP GET: HA config': httpError(message) });
    assert.equal(row(out, 'Home Assistant', 'Version').status, 'warn');
    assert.equal(out.checks.length, 19);
    return row(out, 'Home Assistant', 'Supervisor');
  };
  assert.match((await fix('getaddrinfo ENOTFOUND supervisor')).fix, /^Run n8n as the add-on of Home Assistant OS/);
  assert.match((await fix('401 - Unauthorized')).fix, /^The Supervisor refused the request: use the n8n add-on Rbillon59\/hass-n8n/);
  assert.match((await fix('502 - Bad Gateway')).fix, /^Check that Home Assistant is running/);
  // /addons/self/info returns the add-on options, every secret of env_vars_list (run 7962)
  assert.equal(WF.nodes.some(n => /\/addons\//.test(String(n.parameters.url || ''))), false);
});

test('GitHub and Anthropic: refused keys, a missing model, few requests left', async () => {
  const out = await report({
    'HTTP GET: GitHub rate limit': { resources: { core: { limit: 5000, remaining: 12 } } },
    'HTTP GET: Anthropic models': { data: [{ id: 'claude-sonnet-5-20261001' }] },
  });
  assert.equal(row(out, 'GitHub', 'GitHub PAT').status, 'warn');
  const models = row(out, 'Anthropic', 'Anthropic account');
  assert.equal(models.status, 'fail');
  assert.equal(models.detail, 'Not available to this key: claude-fable-5-1.');

  const refused = await report({ 'HTTP GET: GitHub rate limit': httpError('401 - Bad credentials'),
    'HTTP GET: Anthropic models': httpError('401 - invalid x-api-key') });
  assert.match(row(refused, 'GitHub', 'GitHub PAT').fix, /create a new fine-grained token/);
  assert.match(row(refused, 'Anthropic', 'Anthropic account').fix, /create a new key in the Anthropic console/);
});

test('button presses: no webhook yet is a warning, a recent delivery error fails', async () => {
  const none = await report({ 'HTTP GET: Telegram webhook info': { ok: true, result: { url: '' } } });
  assert.equal(row(none, 'Telegram', 'Button presses').status, 'warn');
  const broken = await report({ 'HTTP GET: Telegram webhook info': { ok: true, result: { url: 'https://ha.example:8443/w',
    last_error_date: Math.floor(Date.parse('2026-10-27T12:00:00Z') / 1000), last_error_message: 'Connection timed out' } } });
  const r = row(broken, 'Telegram', 'Button presses');
  assert.equal(r.status, 'fail');
  assert.match(r.fix, /WEBHOOK_URL is reachable from the internet/);
});

test('the models checked are the ones HASS Updates 2 and 5 call', () => {
  const code = WF.nodes.find(n => n.name === 'Code: build report').parameters.jsCode;
  const listed = JSON.parse(/const MODELS = (\[[^\]]*\])/.exec(code)[1].replace(/'/g, '"'));
  const model = (file, node) => loadWorkflow(file).nodes.find(n => n.name === node).parameters.model.value;
  assert.deepEqual(listed, [model('hass-updates-2.json', 'Model: claude sonnet'), model('hass-updates-5.json', 'Model: claude fable')]);
});

test('the create nodes hold the columns of deploy/data-tables.json', () => {
  for (const [name, columns] of Object.entries(TABLES).filter(([k]) => !k.startsWith('_'))) {
    const node = WF.nodes.find(n => n.name === `Table: create ${name}`);
    assert.equal(node.parameters.tableName, name);
    assert.deepEqual(node.parameters.columns.column, columns.map(c => ({ name: c.name, type: c.type })));
    assert.equal(node.parameters.options.createIfNotExists, true);
  }
});
