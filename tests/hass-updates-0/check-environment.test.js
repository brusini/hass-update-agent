'use strict';
// Code: check environment — the settings in env_vars_list of the n8n add-on: present and well-formed, values never shown.
const test = require('node:test');
const assert = require('node:assert/strict');
const { TOKEN, ENV, environment } = require('./fixtures');

const status = (checks) => Object.fromEntries(checks.map(c => [c.check, c.status]));

test('a complete environment: every setting passes, and no secret is shown', async () => {
  const { checks } = await environment();
  assert.deepEqual(status(checks), {
    HASS_UPDATES_CHAT_ID: 'ok', HASS_UPDATES_ALERT_CHAT_ID: 'ok', TELEGRAM_UPDATES_BOT_TOKEN: 'ok',
    HASS_UPDATES_LOCALE: 'ok', HASS_UPDATES_HARDWARE_NOTE: 'ok', HASS_UPDATES_HA_URL: 'ok',
    HASS_UPDATES_DOCS_REPO: 'ok', WEBHOOK_URL: 'ok', SUPERVISOR_TOKEN: 'ok',
  });
  const text = JSON.stringify(checks);
  assert.equal(text.includes(TOKEN), false);
  assert.equal(text.includes('supervisor-token'), false);
  assert.equal(checks.find(c => c.check === 'HASS_UPDATES_ALERT_CHAT_ID').detail, 'Set (a group).');
});

test('n8n blocks the environment: one failed check that names the setting to add', async () => {
  const blocked = new Proxy({}, { get() { throw new Error('access to env vars denied'); } });
  const { checks } = await environment(blocked);
  assert.equal(checks.length, 1);
  assert.equal(checks[0].status, 'fail');
  assert.match(checks[0].fix, /N8N_BLOCK_ENV_ACCESS_IN_NODE: false/);
});

test('missing or malformed required settings fail with a fix', async () => {
  const { checks } = await environment({ HASS_UPDATES_ALERT_CHAT_ID: '@alerts', TELEGRAM_UPDATES_BOT_TOKEN: 'abc',
    WEBHOOK_URL: 'http://ha.example:8443/' });
  const failed = checks.filter(c => c.status === 'fail');
  assert.deepEqual(failed.map(c => c.check), ['HASS_UPDATES_CHAT_ID', 'HASS_UPDATES_ALERT_CHAT_ID',
    'TELEGRAM_UPDATES_BOT_TOKEN', 'WEBHOOK_URL', 'SUPERVISOR_TOKEN']);
  assert.ok(failed.every(c => c.fix), 'every failure says what to do');
  assert.match(failed[0].fix, /^Add HASS_UPDATES_CHAT_ID: <chat ID> in env_vars_list of the n8n add-on/);
});

test('the update chat must be a private chat; the alert chat may be a group', async () => {
  const { checks } = await environment({ ...ENV, HASS_UPDATES_CHAT_ID: '-100000003' });
  const owner = checks.find(c => c.check === 'HASS_UPDATES_CHAT_ID');
  assert.equal(owner.status, 'fail');
  assert.equal(owner.detail, 'A group: everyone in it could press the buttons and install or skip updates.');
  assert.match(owner.fix, /^Use your own chat with the bot \(step 1 of the guide\) and correct HASS_UPDATES_CHAT_ID/);
  assert.equal(checks.find(c => c.check === 'HASS_UPDATES_ALERT_CHAT_ID').status, 'ok');
});

test('HASS_UPDATES_DOCS_REPO: optional, the public repository by default, owner/name when set', async () => {
  const docs = async (v) => (await environment({ ...ENV, ...(v === undefined ? {} : { HASS_UPDATES_DOCS_REPO: v }) }))
    .checks.find(c => c.check === 'HASS_UPDATES_DOCS_REPO');
  assert.equal((await docs()).detail, 'Not set: brusini/hass-update-agent (optional).');
  assert.equal((await docs('brusini/hass-update-agent')).detail, 'Set: brusini/hass-update-agent.');
  const bad = await docs('https://github.com/brusini/hass-update-agent');
  assert.equal(bad.status, 'fail');
  assert.match(bad.fix, /^Correct HASS_UPDATES_DOCS_REPO in env_vars_list/);
});

test('WEBHOOK_URL: Telegram delivers only to https on ports 443, 80, 88 and 8443', async () => {
  const hook = async (url) => (await environment({ ...ENV, WEBHOOK_URL: url })).checks.find(c => c.check === 'WEBHOOK_URL');
  assert.equal((await hook('https://ha.example/')).status, 'ok');
  assert.equal((await hook('https://ha.example:88/')).status, 'ok');
  // a Duck DNS address on 8443; the Code node has no URL class, so the check parses the
  // address itself (run 7962)
  assert.equal((await hook('https://myhome.duckdns.org:8443/')).detail, 'Set: https://myhome.duckdns.org:8443.');
  assert.equal((await hook('HTTPS://HA.example')).detail, 'Set: https://ha.example.');
  const port = await hook('https://ha.example:8123/');
  assert.equal(port.status, 'fail');
  assert.match(port.detail, /^Port 8123:/);
  assert.equal((await hook('not a url')).status, 'fail');
});

test('optional settings: a long hardware note and an unknown language warn, a bad HA address fails', async () => {
  const { checks } = await environment({ ...ENV, HASS_UPDATES_HARDWARE_NOTE: 'x'.repeat(600),
    HASS_UPDATES_HA_URL: 'homeassistant:8123' }, 'xx');
  assert.equal(status(checks).HASS_UPDATES_HARDWARE_NOTE, 'warn');
  assert.equal(status(checks).HASS_UPDATES_HA_URL, 'fail');
  const locale = checks.find(c => c.check === 'HASS_UPDATES_LOCALE');
  assert.equal(locale.status, 'warn');
  assert.equal(locale.detail, 'No texts for "xx": messages in English.');
  const http = (await environment({ ...ENV, HASS_UPDATES_HA_URL: 'http://homeassistant:8123' })).checks;
  assert.equal(status(http).HASS_UPDATES_HA_URL, 'ok');
});
