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
    HASS_UPDATES_DOCS_REPO: 'ok', HASS_UPDATES_BUTTONS: 'ok', WEBHOOK_URL: 'ok', SUPERVISOR_TOKEN: 'ok',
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
    HASS_UPDATES_BUTTONS: 'webhook', WEBHOOK_URL: 'http://ha.example:8443/' });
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
  assert.equal((await docs('someone/fork')).detail, 'Set: someone/fork.');
  const bad = await docs('https://github.com/someone/fork');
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

// How the presses reach HASS Updates 3 · Verdict buttons (history §8 item 91): poll by default, no public address.
test('HASS_UPDATES_BUTTONS: poll by default, every minute or every N minutes, and WEBHOOK_URL is then not needed', async () => {
  const env = { ...ENV };
  delete env.HASS_UPDATES_BUTTONS;
  delete env.WEBHOOK_URL;
  const row = (checks, key) => checks.find(c => c.check === key);
  const plain = (await environment(env)).checks;
  assert.deepEqual(plain.filter(c => c.status !== 'ok'), []);
  assert.equal(row(plain, 'HASS_UPDATES_BUTTONS').detail,
    'Not set: poll. HASS Updates 3 fetches the presses from Telegram every minute; nothing has to reach n8n from the internet.');
  assert.equal(row(plain, 'WEBHOOK_URL').detail, 'Not set: not needed, HASS_UPDATES_BUTTONS is not webhook.');
  // an address that would fail in webhook mode is not even parsed
  const slow = (await environment({ ...env, HASS_UPDATES_BUTTONS: ' Poll ', HASS_UPDATES_BUTTON_POLL_MINUTES: '5',
    WEBHOOK_URL: 'http://ha.example:8123/' })).checks;
  assert.equal(row(slow, 'HASS_UPDATES_BUTTONS').detail,
    'poll. HASS Updates 3 fetches the presses from Telegram every 5 minutes; nothing has to reach n8n from the internet.');
  assert.equal(row(slow, 'WEBHOOK_URL').status, 'ok');
  assert.equal(row(slow, 'WEBHOOK_URL').detail, 'Set, but not used: HASS_UPDATES_BUTTONS is not webhook.');
  assert.equal(row(await environment(ENV).then(r => r.checks), 'HASS_UPDATES_BUTTONS').detail,
    'webhook. Telegram delivers each press at once to WEBHOOK_URL.');
});

test('HASS_UPDATES_BUTTONS: an unknown mode or a bad interval fails, as Code: sync buttons handles no press then', async () => {
  const buttons = async (over) => (await environment({ ...ENV, ...over })).checks.find(c => c.check === 'HASS_UPDATES_BUTTONS');
  const odd = await buttons({ HASS_UPDATES_BUTTONS: 'polling' });
  assert.equal(odd.status, 'fail');
  assert.equal(odd.detail, '"polling" is neither poll nor webhook: no button press is handled.');
  assert.match(odd.fix, /^Set HASS_UPDATES_BUTTONS: poll or webhook, or leave it out for poll, in env_vars_list/);
  for (const every of ['0', '61', '1.5', 'ten']) {
    const r = await buttons({ HASS_UPDATES_BUTTONS: 'poll', HASS_UPDATES_BUTTON_POLL_MINUTES: every });
    assert.equal(r.status, 'fail', every);
    assert.match(r.detail, /not a whole number of minutes from 1 to 60/);
  }
  // in webhook mode the interval is not read
  assert.equal((await buttons({ HASS_UPDATES_BUTTON_POLL_MINUTES: 'ten' })).status, 'ok');
});

test('HASS_UPDATES_BUTTONS: Code: sync buttons reads the same two settings with the same limits', () => {
  const code = require('../n8n-code-harness').loadWorkflow('hass-updates-3.json').nodes
    .find(n => n.name === 'Code: sync buttons').parameters.jsCode;
  assert.ok(code.includes("get('HASS_UPDATES_BUTTONS')"));
  assert.ok(code.includes("get('HASS_UPDATES_BUTTON_POLL_MINUTES')"));
  assert.ok(code.includes('every < 1 || every > 60'));
});
