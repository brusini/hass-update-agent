'use strict';
// Code: build report — every check answer becomes a row with a plain fix; the Telegram summary from the catalogue.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadWorkflow } = require('../n8n-code-harness');
const { WF, TOKEN, TABLES, ENV, table, httpError, rateLimit, docsListing, editorSettings, report } = require('./fixtures');

const row = (out, area, check) => out.checks.find(c => c.area === area && c.check === check);

test('a healthy instance: 24 checks pass and the summary says so, with the test of the button below it', async () => {
  const out = await report();
  assert.equal(out.checks.length, 24);
  assert.deepEqual(out.checks.filter(c => c.status !== 'ok'), []);
  assert.equal(out.text, 'HASS Updates setup check: 24 of 24 checks passed.\nEverything is ready.\n\n' +
    'Press "Test the buttons": when Telegram shows "Button not recognised", your presses reach n8n.');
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
  assert.match(out.text, /^HASS Updates setup check: 22 of 24 checks passed\.\n2 checks failed; the run in n8n shows what to fix:\n✗ Telegram · Bot:/);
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

test('Marketplace installs: accepted, refused, nothing to probe, an odd answer, and a probe that failed', async () => {
  const probe = async (data) => row(await report({ 'Code: probe marketplace': data }), 'Home Assistant', 'Marketplace installs');
  const ok = row(await report(), 'Home Assistant', 'Marketplace installs');
  assert.equal(ok.status, 'ok');
  assert.equal(ok.detail, 'HASS Updates 4 may install Marketplace updates (asked for the installed v3.1.0 of update.flex_slider_card_update; nothing installed).');
  const refused = await report({ 'Code: probe marketplace': { result: 'ok', data: { entity: 'update.alarmo_update',
    version: 'v1.10.19', status: 500, accepted: false,
    message: 'Open the Marketplace and read the warning first, installing and updating work once it is accepted' } } });
  const r = row(refused, 'Home Assistant', 'Marketplace installs');
  assert.equal(r.status, 'fail');
  assert.equal(r.fix, 'Accept the Marketplace warning for the user Supervisor (step 2 of the guide).');
  assert.match(refused.text, /✗ Home Assistant · Marketplace installs: The Marketplace refuses to install for HASS Updates 4/);
  // HACS before 2026.11, or nothing installed from the Marketplace
  const none = await probe({ result: 'ok', data: { entity: null, accepted: null } });
  assert.equal(none.status, 'ok');
  assert.equal(none.detail, 'No update entity of the Marketplace: nothing of it to install.');
  const odd = await probe({ result: 'ok', data: { entity: 'update.alarmo_update', version: 'v1.10.19', status: 400,
    accepted: null, message: 'Version v1.10.19 is not valid' } });
  assert.equal(odd.status, 'warn');
  assert.equal(odd.detail, 'Unexpected answer to the probe of update.alarmo_update: 400 Version v1.10.19 is not valid.');
  const failed = await probe({ error: { message: 'template API answered 401' } });
  assert.equal(failed.status, 'warn');
  assert.equal(failed.detail, 'Not checked: template API answered 401.');
});

test('the Supervisor: checked through the HA proxy, never asked about the add-on itself', async () => {
  const ok = await report();
  assert.equal(row(ok, 'Home Assistant', 'Supervisor').detail, 'n8n reaches Home Assistant through the Supervisor.');
  const fix = async (message) => {
    const out = await report({ 'HTTP GET: HA config': httpError(message) });
    assert.equal(row(out, 'Home Assistant', 'Version').status, 'warn');
    assert.equal(out.checks.length, 24);
    assert.equal(row(out, 'Home Assistant', 'Time zone').status, 'warn');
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
    'HTTP GET: GitHub rate limit': rateLimit({ remaining: 12 }),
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

test('button presses: no webhook yet is a warning; a recent delivery error fails while presses wait', async () => {
  const none = await report({ 'HTTP GET: Telegram webhook info': { ok: true, result: { url: '' } } });
  assert.equal(row(none, 'Telegram', 'Button presses').status, 'warn');
  const at = (pending) => report({ 'HTTP GET: Telegram webhook info': { ok: true, result: { url: 'https://ha.example:8443/webhook/abc/webhook',
    last_error_date: Math.floor(Date.parse('2026-10-27T12:00:00Z') / 1000), last_error_message: 'Connection timed out',
    pending_update_count: pending } } });
  const r = row(await at(1), 'Telegram', 'Button presses');
  assert.equal(r.status, 'fail');
  assert.equal(r.detail, 'Telegram could not deliver a press (2026-10-27 12:00 UTC: Connection timed out); 1 waiting.');
  assert.match(r.fix, /WEBHOOK_URL is reachable from the internet/);
  // Telegram retries an undelivered press but gives up after some attempts: nothing waiting proves nothing (item 87)
  const later = row(await at(0), 'Telegram', 'Button presses');
  assert.equal(later.status, 'warn');
  assert.match(later.detail, /^Telegram could not deliver a press at 2026-10-27 12:00 UTC \(Connection timed out\)\. Nothing is waiting now, but that press may be lost: check that its message changed\./);
  assert.match(later.fix, /^If it comes back: Check that WEBHOOK_URL is reachable/);
});

test('button presses: without WEBHOOK_URL the address is not compared (the setting itself fails)', async () => {
  const env = { ...ENV };
  delete env.WEBHOOK_URL;
  const out = await report({}, env);
  assert.equal(row(out, 'Telegram', 'Button presses').status, 'ok');
  assert.equal(out.checks.find(c => c.check === 'WEBHOOK_URL').status, 'fail');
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

// A webhook of the bot points at this instance only if it starts with WEBHOOK_URL + webhook/ (history §8 item 86 (6)).
test('button presses: the webhook must point at WEBHOOK_URL, not at the test address or another installation', async () => {
  const at = async (url) => row(await report({ 'HTTP GET: Telegram webhook info': { ok: true, result: { url } } }),
    'Telegram', 'Button presses');
  const ok = await at('https://HA.example:8443/webhook/abc/webhook');
  assert.equal(ok.status, 'ok');
  assert.equal(ok.detail, 'Telegram sends the presses to WEBHOOK_URL. The button under the report tests the whole way.');
  const testRun = await at('https://ha.example:8443/webhook-test/abc/webhook');
  assert.equal(testRun.status, 'fail');
  assert.equal(testRun.fix, 'Unpublish HASS Updates 3 · Verdict buttons and publish it again.');
  const other = await at('https://other.example/webhook/xyz/webhook');
  assert.equal(other.status, 'fail');
  assert.match(other.detail, /^Telegram sends the presses to other\.example, not to WEBHOOK_URL/);
  assert.match(other.fix, /^Give every installation a bot of its own/);
  // port 443 written out or left away is the same address
  const plain = await report({ 'HTTP GET: Telegram webhook info': { ok: true, result: { url: 'https://ha.example:443/webhook/a/webhook' } } },
    { ...ENV, WEBHOOK_URL: 'https://ha.example' });
  assert.equal(row(plain, 'Telegram', 'Button presses').status, 'ok');
});

test('time zone: Home Assistant and n8n on one clock, or the fix names the zone for the add-on', async () => {
  assert.equal(row(await report(), 'Home Assistant', 'Time zone').detail, 'Europe/Berlin in Home Assistant and in n8n.');
  const apart = row(await report({}, ENV, 'America/New_York'), 'Home Assistant', 'Time zone');
  assert.equal(apart.status, 'fail');
  assert.match(apart.detail, /^Home Assistant runs in Europe\/Berlin, n8n in America\/New_York/);
  assert.equal(apart.fix, 'Set timezone to Europe/Berlin in the Configuration tab of the n8n add-on and restart the add-on.');
});

test('the GitHub token: its expiry from the header, a warning in the last 30 days', async () => {
  const pat = async (o) => row(await report({ 'HTTP GET: GitHub rate limit': rateLimit(o) }), 'GitHub', 'GitHub PAT');
  assert.equal((await pat()).detail, 'Accepted; 4990 of 5000 requests left this hour; expires on 2027-10-27.');
  const soon = await pat({ expires: '2026-11-10 09:00:00 +0100' });
  assert.equal(soon.status, 'warn');
  assert.equal(soon.detail, 'Accepted; 4990 of 5000 requests left this hour; expires on 2026-11-10, in 13 days.');
  assert.match(soon.fix, /^Create a new token before then \(step 4 of the guide\)/);
  assert.equal((await pat({ expires: null })).detail, 'Accepted; 4990 of 5000 requests left this hour; GitHub names no expiry date.');
  // the node returns the whole answer, so the header reaches the code
  assert.equal(WF.nodes.find(n => n.name === 'HTTP GET: GitHub rate limit').parameters.options.response.response.fullResponse, true);
});

test('the audit documents: listed in the repository of HASS_UPDATES_DOCS_REPO, or a fix for a fork or a private copy', async () => {
  assert.equal(row(await report(), 'GitHub', 'Audit documents').detail,
    'architecture.md and history.md readable in brusini/hass-update-agent.');
  const fork = await report({ 'HTTP GET: GitHub docs': httpError('The resource you are requesting could not be found', '404') },
    { ...ENV, HASS_UPDATES_DOCS_REPO: 'someone/fork' });
  const r = row(fork, 'GitHub', 'Audit documents');
  assert.equal(r.status, 'fail');
  assert.match(r.detail, /^HASS Updates 5 · Monthly audit cannot read its documents in someone\/fork:/);
  assert.match(r.fix, /set HASS_UPDATES_DOCS_REPO: <owner>\/<name>.*give the token in GitHub PAT read access/);
  const half = row(await report({ 'HTTP GET: GitHub docs': docsListing(['architecture.md']) }), 'GitHub', 'Audit documents');
  assert.equal(half.detail, 'brusini/hass-update-agent has no history.md in docs/hass-update-agent.');
  // the node asks for the git tree of the folder, as text: one item, names only. The contents API would list download
  // links that carry a temporary token for a private repository, kept in the execution (live run 8266, 29.10).
  const node = WF.nodes.find(n => n.name === 'HTTP GET: GitHub docs');
  assert.equal(node.parameters.options.response.response.responseFormat, 'text');
  assert.match(node.parameters.url, /\/git\/trees\/main:docs\/hass-update-agent' \}\}$/);
});

// n8n asks its own public address from inside the network, so it sees only what this host sees: a router without NAT
// loopback or a CDN rule for this host alone can answer while the internet still reaches the editor. Only the answer of
// the proxy of the guide counts as closed; any other answer asks for the test from a phone (history §8 item 87).
test('the public address: closed only as the proxy of the guide answers, as seen from this host; other answers ask for the phone', async () => {
  const pub = async (answer) => row(await report({ 'HTTP GET: n8n public editor': answer }), 'Telegram', 'Public address');
  const PHONE = /^Open https:\/\/ha\.example:8443\/rest\/settings on a phone without Wi-Fi: it must not show the settings of n8n/;
  // the proxy of the guide forwards everything but /webhook/ to a closed port (live run 8476, 30.10)
  const proxy = await pub(httpError('Bad gateway - the service failed to handle your request', '502'));
  assert.equal(proxy.status, 'ok');
  assert.equal(proxy.detail, 'Closed, as seen from this host: rest/settings answers 502 at WEBHOOK_URL, as the proxy of the guide does.');
  assert.equal(proxy.fix, '');
  for (const [message, code] of [['The resource you are requesting could not be found', '404'], ['Forbidden', '403'],
    ['429 - Too Many Requests', undefined], ['Service unavailable', '503']]) {
    const other = await pub(httpError(message, code));
    const status = code || '429';
    assert.equal(other.status, 'warn', status);
    assert.equal(other.detail, `Not the n8n editor, as seen from this host: rest/settings answers ${status} at WEBHOOK_URL. From the internet the answer may differ.`);
    assert.match(other.fix, PHONE);
  }
  const page = await pub({ data: '<html>Congratulations</html>' });
  assert.equal(page.status, 'warn');
  assert.equal(page.detail, 'Answers, but not as the n8n editor, as seen from this host. From the internet the answer may differ.');
  assert.match(page.fix, PHONE);
  const open = await pub(editorSettings());
  assert.equal(open.status, 'warn');
  assert.equal(open.detail, 'The n8n editor answers at WEBHOOK_URL: its sign-in is reachable from the internet.');
  assert.match(open.fix, /^Let only \/webhook\/ through the proxy/);
  const loop = await pub(httpError('connect ECONNREFUSED 203.0.113.7:8443'));
  assert.equal(loop.status, 'warn');
  assert.match(loop.fix, PHONE);
  // a warning only: the run stays green
  for (const answer of [editorSettings(), httpError('Forbidden', '403')]) {
    assert.equal((await report({ 'HTTP GET: n8n public editor': answer })).checks.filter(c => c.status === 'fail').length, 0);
  }
});

test('the setup check reads the documents where HASS Updates 5 · Monthly audit does: one setting, one default', () => {
  const urls = [
    WF.nodes.find(n => n.name === 'HTTP GET: GitHub docs').parameters.url,
    ...['HTTP GET: GitHub architecture doc', 'HTTP GET: GitHub history doc']
      .map(name => loadWorkflow('hass-updates-5.json').nodes.find(n => n.name === name).parameters.url),
  ];
  const repoOf = (url) => /\(String\(\$env\.HASS_UPDATES_DOCS_REPO \|\| ''\)\.trim\(\) \|\| '([^']+)'\)/.exec(url);
  for (const url of urls) assert.equal((repoOf(url) || [])[1], 'brusini/hass-update-agent', url);
  for (const node of ['Code: check environment', 'Code: build report']) {
    assert.match(WF.nodes.find(n => n.name === node).parameters.jsCode, /'brusini\/hass-update-agent'/, node);
  }
  assert.match(urls[1], /\/contents\/docs\/hass-update-agent\/architecture\.md\?ref=main' \}\}$/);
  assert.match(urls[2], /\/contents\/docs\/hass-update-agent\/history\.md\?ref=main' \}\}$/);
});
