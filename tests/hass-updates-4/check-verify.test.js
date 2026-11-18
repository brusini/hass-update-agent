'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, NOW, row, entity, httpError, addonInfo, coreRow, coreEntity, haConfig, osRow, osEntity, osInfo, notOs,
  hacsRow, hacsEntity, hacsInfo, notHacs } = require('./fixtures');
const { journal, journalZoned, at, install, s6Start, DUCKDNS_INSTALLED_AT, DUCKDNS_INSTALL, LINES } = require('./logs');

const STARTED = '2026-09-22T09:40:00.000Z'; // 20 min before NOW
const busy = (over = {}) => ({ _action: 'verify', ...row({ Status: 'verifying', InstalledAt: STARTED, ...over }) });
const PLEX_START = '[11:40:25] INFO: Starting the Plex Media Server...';
const cleanLog = () => install(STARTED, { after: [PLEX_START] });

// The Error grammar of the log check (architecture §5), and the column limit.
const LOG_GRAMMAR = /^(?:[\s\S]*; )?log: (?:new=\d+ repeated=\d+ lines=\d+ window=\d+m(?: \| [\s\S]+)?|not read \([\s\S]+\)|unparsed|window short)$/;

// The Error grammar of the integration check of a core or OS row, and of a HACS integration (architecture §5).
const HA_GRAMMAR = /^ha: (?:missing=\d+ loaded=\d+(?: \| [\s\S]+)?|entries failed=\d+ of (?:\d+|\?)(?: \| [\s\S]+)?|safe mode|no baseline|not read \([\s\S]+\))$/;

async function verify({ rows = [busy()], ents, infos, logs, osInfos, hacsInfos, confs, now = NOW }) {
  const { items } = await runCode({
    workflow: WF, node: 'Code: check verify', now,
    input: confs || rows.map(() => haConfig({ version: '2026.9.4' })),
    refs: {
      'Code: plan run': rows,
      'HTTP GET: HA verify entity': ents || rows.map(() => entity({ state: 'off', installed: '4.1.1' })),
      'Code: read addon info': infos || rows.map(() => addonInfo('started')),
      'HTTP GET: HA addon log': logs || rows.map(() => cleanLog()),
      'Code: read os info': osInfos || rows.map(() => notOs()),
      'Code: read hacs info': hacsInfos || rows.map(() => notHacs()),
    },
  });
  for (const out of items) {
    if (out.Error && out.Error.includes('log:')) assert.match(out.Error, LOG_GRAMMAR);
    if (out.Error && out.Error.startsWith('ha:')) assert.match(out.Error, HA_GRAMMAR);
    if (out.Error) assert.ok(Array.from(out.Error).length <= 500, 'Error fits the column');
    assert.equal(out.BackupSlug, null);
  }
  return items;
}

test('installed and started, clean log: done, the log summary in Error', async () => {
  const [out] = await verify({});
  assert.equal(out._decision, 'done');
  assert.equal(out._rowId, 2925);
  assert.equal(out._expectedStatus, 'verifying');
  assert.equal(out.Status, 'done');
  assert.equal(out.VerifyResult, 'ok');
  assert.equal(out.Error, 'log: new=0 repeated=0 lines=9 window=20m');
});

test('an installing row is verified too (n8n died right after the call)', async () => {
  const [out] = await verify({ rows: [busy({ Status: 'installing' })] });
  assert.equal(out._decision, 'done');
  assert.equal(out._expectedStatus, 'installing');
});

test('still installing inside 60 min: wait, nothing written, the log not checked', async () => {
  const [out] = await verify({ ents: [entity({ inProgress: true })] });
  assert.equal(out._decision, 'wait');
  assert.equal(out.Error, null);
});

test('installed but the add-on is not started yet, 10 min after the start: wait', async () => {
  const [out] = await verify({ rows: [busy({ InstalledAt: '2026-09-22T09:50:00.000Z' })], infos: [addonInfo('stopped')] });
  assert.equal(out._decision, 'wait');
});

// History §8 item 33: the add-on state recorded by HASS Updates 2 · AI verdict at analysis.
const signals = state => JSON.stringify({ addon_state: state, addon_info_ok: true });

test('not started 20 min after the start, running before (or unknown): failed, with the last log lines', async () => {
  for (const over of [{ Signals: signals('started') }, {}]) {
    const [out] = await verify({ rows: [busy(over)], infos: [addonInfo('stopped')] });
    assert.equal(out._decision, 'failed');
    assert.equal(out.Status, 'failed');
    assert.equal(out.VerifyResult, 'timeout');
    assert.equal(out.Error, 'add-on not started 20 min after the install: installed 4.1.1, entity off, add-on stopped'
      + (over.Signals ? ' (before started)' : '') + ', 20 min since start'
      + '; log: new=0 repeated=0 lines=9 window=20m | s6-rc: info: service legacy-services successfully started ‖ '
      + PLEX_START);
  }
});

test('not started, with an error in the log: the error is the log part of the reason', async () => {
  const logs = [install(STARTED, { after: ['[11:41:00] ERROR: Config file not found: /config/plex.conf'] })];
  const [out] = await verify({ rows: [busy({ Signals: signals('started') })], infos: [addonInfo('stopped')], logs });
  assert.equal(out._decision, 'failed');
  assert.match(out.Error, /^add-on not started 20 min after the install: .*; log: new=1 repeated=0 lines=9 window=20m \| \[11:41:00\] ERROR: Config file not found: \/config\/plex\.conf$/);
});

test('installed, the add-on stopped as it was before the update: done, ok_not_running, no log check', async () => {
  const [out] = await verify({ rows: [busy({ Signals: signals('stopped') })], infos: [addonInfo('stopped')] });
  assert.equal(out._decision, 'done_not_running');
  assert.equal(out.Status, 'done');
  assert.equal(out.VerifyResult, 'ok_not_running');
  assert.equal(out.Error, null);
});

test('in error before the update and still in error (Glances, run 3877): done, ok_not_running', async () => {
  const [out] = await verify({ rows: [busy({ Signals: signals('error'), InstalledAt: '2026-09-22T09:50:00.000Z' })],
    infos: [addonInfo('error')] });
  assert.equal(out._decision, 'done_not_running');
});

test('not installed yet: the add-on state before does not matter', async () => {
  const [out] = await verify({ rows: [busy({ Signals: signals('stopped') })], ents: [entity({ inProgress: true })],
    infos: [addonInfo('stopped')] });
  assert.equal(out._decision, 'wait');
});

test('Supervisor unreadable: the 20-minute rule does not apply, only the 60-minute one', async () => {
  const [out] = await verify({ infos: [httpError('502 - Bad Gateway')] });
  assert.equal(out._decision, 'wait');
});

test('Signals that are not JSON count as unknown', async () => {
  const [out] = await verify({ rows: [busy({ Signals: '{broken', InstalledAt: '2026-09-22T09:50:00.000Z' })], infos: [addonInfo('stopped')] });
  assert.equal(out._decision, 'wait');
});

test('HA restarting (entity unreadable): wait', async () => {
  const [out] = await verify({ ents: [httpError('connect ECONNREFUSED', 'ECONNREFUSED')] });
  assert.equal(out._decision, 'wait');
});

test('not done after 60 min: failed as timeout, detail recorded, the log not checked', async () => {
  const [out] = await verify({ rows: [busy({ InstalledAt: '2026-09-22T08:59:00.000Z' })], ents: [entity()] });
  assert.equal(out._decision, 'failed');
  assert.equal(out.Status, 'failed');
  assert.equal(out.VerifyResult, 'timeout');
  assert.equal(out.Error, 'not finished after 60 min: installed 4.1.0, entity on, add-on started, 61 min since start');
});

// History §8 item 53: the timeout does not run while HA works on the update or cannot be asked.
test('past 60 min but HA reports the installation in progress, or HA is unreadable: wait', async () => {
  const late = busy({ InstalledAt: '2026-09-22T08:30:00.000Z' });   // 90 min
  for (const ent of [entity({ inProgress: true }), httpError('connect ECONNREFUSED 172.30.32.1:8123', 'ECONNREFUSED')]) {
    const [out] = await verify({ rows: [late], ents: [ent] });
    assert.equal(out._decision, 'wait');
    assert.equal(out.Error, null);
  }
});

test('the hard cap of 4 hours ends the wait whatever HA reports', async () => {
  const [out] = await verify({ rows: [busy({ InstalledAt: '2026-09-22T05:59:00.000Z' })], ents: [entity({ inProgress: true })] });
  assert.equal(out._decision, 'failed');
  assert.equal(out.VerifyResult, 'timeout');
  assert.match(out.Error, /^not finished after 240 min: installed 4\.1\.0, entity on, add-on started, 241 min since start$/);
});

test('a newer version offered after the install still counts as done', async () => {
  const [out] = await verify({ ents: [entity({ state: 'on', installed: '4.1.1', latest: '4.1.2' })] });
  assert.equal(out._decision, 'done');
});

test('an add-on without a slug is not checked for running nor its log', async () => {
  const [out] = await verify({ rows: [busy({ Slug: '' })], infos: [httpError('404 - Not Found')],
    logs: [httpError('400 - Bad Request')] });
  assert.equal(out._decision, 'done');
  assert.equal(out.Error, null);
});

test('the n8n add-on is not log-checked: its own update stops this run', async () => {
  const [out] = await verify({ rows: [busy({ Slug: '6560bdea_hass-n8n' })] });
  assert.equal(out._decision, 'done');
  assert.equal(out.Error, null);
});

test('without InstalledAt the start falls back to updatedAt', async () => {
  const [out] = await verify({ rows: [busy({ InstalledAt: null, updatedAt: '2026-09-22T08:00:00.000Z' })],
    ents: [entity()] });
  assert.equal(out._decision, 'failed');
  assert.match(out.Error, /120 min since start/);
});

test('several busy rows pair by index', async () => {
  const rows = [busy({ id: 1 }), busy({ id: 2, InstalledAt: '2026-09-22T08:00:00.000Z' })];
  const logs = [install(STARTED, { after: ['[11:45:00] ERROR: Database is locked'] }), httpError('400 - x')];
  const out = await verify({ rows, ents: [entity({ state: 'off', installed: '4.1.1' }), entity()], logs });
  assert.deepEqual(out.map(i => [i._rowId, i._decision]), [[1, 'done'], [2, 'failed']]);
  assert.match(out[0].Error, /^log: new=1 .*Database is locked$/);
  assert.equal(out[1].Error, 'not finished after 60 min: installed 4.1.0, entity on, add-on started, 120 min since start');
});

// ── Log check (history §8 item 67): formats and cases from the probe runs 4291, 4292, 4297 ──

test('the real Duck DNS install of 24.09: the old container stops after InstalledAt, the log starts at the new one', async () => {
  const rows = [busy({ id: 2948, EntityId: 'update.duck_dns_update', Slug: 'core_duckdns', TargetVersion: '2.0.1',
    InstalledAt: DUCKDNS_INSTALLED_AT })];
  const [out] = await verify({ rows, ents: [entity({ state: 'off', installed: '2.0.1', latest: '2.0.1' })],
    logs: [DUCKDNS_INSTALL], now: '2026-09-24T08:20:39.222Z' });
  assert.equal(out._decision, 'done');
  // 31 lines; the 10 of the old container (its SIGTERM exit, the s6 warning) are not the new one's.
  assert.equal(out.Error, 'log: new=0 repeated=0 lines=21 window=20m');
});

test('Mosquitto healthy start: "Protocol error" and "Warning:" are not errors', async () => {
  const [out] = await verify({ logs: [install(STARTED, { after: LINES.mosquittoStart, ident: 'app_core_mosquitto' })] });
  assert.equal(out.Error, 'log: new=0 repeated=0 lines=13 window=20m');
});

test('a service dying inside a started container (INFO exit line) is an error, collapsed ×N', async () => {
  const crash = '[11:45:00] INFO: Service Plex Media Server exited with code 256 (by signal 11)';
  const [out] = await verify({ logs: [install(STARTED, { after: [PLEX_START, crash, crash.replace('11:45', '11:46'),
    crash.replace('11:45', '11:47'), '[11:47:05] INFO: Service Plex Media Server exited with code 0 (by signal 0)'] })] });
  assert.equal(out._decision, 'done');
  assert.equal(out.Error, `log: new=1 repeated=0 lines=13 window=20m | ${crash} ×3`);
});

test('an error logged before the install too is counted as repeated and not shown', async () => {
  const logs = [install(STARTED, {
    before: ['[11:20:00] ERROR: Unable to reach the metadata agent'],
    after: ['[11:45:00] ERROR: Unable to reach the metadata agent', '[11:46:00] ERROR: Database is locked'],
  })];
  const [out] = await verify({ logs });
  assert.equal(out.Error, 'log: new=1 repeated=1 lines=10 window=20m | [11:46:00] ERROR: Database is locked');
});

test('journal times are UTC whatever the time zone of n8n', async () => {
  const entries = [[at(STARTED, -7140), '[09:41:00] ERROR: Old failure']];
  s6Start('plex').forEach(msg => entries.push([at(STARTED, 23), msg]));
  entries.push([at(STARTED, 600), '[11:50:00] ERROR: Old failure']);
  const saved = process.env.TZ;
  process.env.TZ = 'Asia/Tokyo'; // read as local time, every line would fall 9 h before the install
  try {
    const [out] = await verify({ logs: [journal(entries)] });
    assert.equal(out.Error, 'log: new=0 repeated=1 lines=9 window=20m');
  } finally {
    if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved;
  }
});

test('Zigbee2MQTT lowercase "error:" after its own timestamp', async () => {
  const z2m = '[2026-09-22 11:45:00] error: \tz2m: Failed to configure \'Sensor 1\', attempt 1';
  const [out] = await verify({ logs: [install(STARTED, { after: [LINES.z2mInfo, z2m], ident: 'app_45df7312_zigbee2mqtt' })] });
  assert.equal(out.Error, `log: new=1 repeated=0 lines=10 window=20m | ${z2m}`);
});

test('Nginx Proxy Manager: warning and debug lines with "error" are not errors; nginx [emerg] and logrotate are', async () => {
  const after = [LINES.npmWarning, LINES.npmDebug, LINES.nginxWarn, LINES.nginxEmerg, LINES.logrotate, LINES.s6Warning];
  const [out] = await verify({ logs: [install(STARTED, { after, ident: 'app_a0d7b954_nginxproxymanager' })] });
  assert.equal(out.Error, `log: new=2 repeated=0 lines=14 window=20m | ${LINES.nginxEmerg} ‖ ${LINES.logrotate}`);
});

test('secrets are masked before they reach the table and Telegram', async () => {
  const after = [
    'ERROR: request failed: GET /api/x?token=abc123SECRETvalue&authSig=XyZ9 from https://admin:hunter2@example.org/',
    'ERROR: bad key 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08, Authorization: Bearer eyJhbGciOi.abc.def',
  ];
  const [out] = await verify({ logs: [install(STARTED, { after })] });
  assert.equal(out.Error, 'log: new=2 repeated=0 lines=10 window=20m | '
    + 'ERROR: request failed: GET /api/x?token=***&authSig=*** from https://***@example.org/ ‖ '
    + 'ERROR: bad key ***, Authorization: *** ***');
});

test('a traceback is named and compared by its exception line', async () => {
  const tb = (where, exc) => ['Traceback (most recent call last):', `  File "/app/plex.py", line 9, in ${where}`, exc];
  const logs = [install(STARTED, {
    before: tb('run', 'ValueError: bad config'),
    after: [...tb('run', 'ValueError: bad config'), ...tb('load', 'KeyError: \'device_id\'')],
  })];
  const [out] = await verify({ logs });
  assert.equal(out.Error, 'log: new=1 repeated=1 lines=14 window=20m | Traceback: KeyError: \'device_id\'');
});

test('at most two new errors are shown, in the order they appeared', async () => {
  const after = ['[11:41:00] ERROR: A', '[11:42:00] ERROR: A', '[11:43:00] ERROR: B', '[11:44:00] ERROR: C'];
  const [out] = await verify({ logs: [install(STARTED, { after })] });
  assert.equal(out.Error, 'log: new=3 repeated=0 lines=12 window=20m | [11:41:00] ERROR: A ×2 ‖ [11:43:00] ERROR: B');
});

test('a long line is cut by code points, never inside an emoji', async () => {
  const [out] = await verify({ logs: [install(STARTED, { after: ['ERROR: ' + '💥'.repeat(300)] })] });
  const sample = out.Error.split(' | ')[1];
  assert.equal(Array.from(sample).length, 150);
  assert.ok(sample.endsWith('💥…'));
  assert.doesNotMatch(out.Error, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
});

test('the container starting again after the install is an error', async () => {
  const entries = [];
  s6Start('plex').forEach(msg => entries.push([at(STARTED, 23), msg]));
  s6Start('plex').forEach(msg => entries.push([at(STARTED, 323), msg]));
  const [out] = await verify({ logs: [journal(entries)] });
  assert.equal(out.Error, 'log: new=1 repeated=0 lines=16 window=20m | container started again');
});

test('an add-on without s6 lines starts at its banner (Glances)', async () => {
  const entries = [[at(STARTED, -600), '[11:30:00] ERROR: Old failure']];
  LINES.glancesBanner.forEach(msg => entries.push([at(STARTED, 25), msg]));
  entries.push([at(STARTED, 26), 'INFO: Starting Glances...'], [at(STARTED, 28), LINES.uvicornWarning]);
  const [out] = await verify({ logs: [journal(entries, 'app_a0d7b954_glances')] });
  assert.equal(out.Error, 'log: new=0 repeated=0 lines=3 window=20m');
});

test('the log could not be read: said in Error, the row is still done', async () => {
  const [out] = await verify({ logs: [httpError('400 - "Invalid range header: realtime=NaN::0:3000"')] });
  assert.equal(out._decision, 'done');
  assert.equal(out.Error, 'log: not read (400 - "Invalid range header: realtime=NaN::0:3000")');
});

test('an empty log (200 without a body) is zero lines, not a failure', async () => {
  const [out] = await verify({ logs: [{}] });
  assert.equal(out.Error, 'log: new=0 repeated=0 lines=0 window=20m');
});

test('lines without the journal prefix (?verbose ignored): unparsed', async () => {
  const [out] = await verify({ logs: [{ data: 'Starting the Plex Media Server...\nERROR: something\n' }] });
  assert.equal(out.Error, 'log: unparsed');
});

test('a Windows line end does not break parsing (Duck DNS 502 page)', async () => {
  const entries = [];
  s6Start('duckdns').forEach(msg => entries.push([at(STARTED, 23), msg]));
  const body = journal(entries, 'app_core_duckdns').data
    + '2026-09-22 09:45:03.297 homeassistant app_core_duckdns[698]: [11:45:03] INFO: <html>\r\n'
    + '2026-09-22 09:45:03.298 homeassistant app_core_duckdns[698]: <head><title>502 Bad Gateway</title></head>\r\n';
  const [out] = await verify({ logs: [{ data: body }] });
  assert.equal(out.Error, 'log: new=0 repeated=0 lines=10 window=20m');
});

test('the log does not reach the install: window short', async () => {
  const [out] = await verify({ logs: [journal([[at(STARTED, -900), PLEX_START]])] });
  assert.equal(out.Error, 'log: window short');
});

test('a done row without InstalledAt: the log is not split at a guess', async () => {
  const [out] = await verify({ rows: [busy({ InstalledAt: null, updatedAt: '2026-09-22T09:45:00.000Z' })] });
  assert.equal(out._decision, 'done');
  assert.equal(out.Error, 'log: not read (no InstalledAt)');
});

// ── Core (history §8 item 40) ───────────────────────────────────────────────
// A core update restarts HA: the entity's last_changed is the start of the new process.

const CORE_STARTED = '2026-09-22T09:20:00.000Z';   // 40 min before NOW
const RESTART = '2026-09-22T09:32:00.000Z';        // HA up again, 28 min before NOW
const coreBusy = (over = {}) => ({ _action: 'verify', ...coreRow({ Status: 'verifying', InstalledAt: CORE_STARTED, ...over }) });
const coreOn = (over = {}) => coreEntity({ state: 'off', installed: '2026.9.5', lastChanged: RESTART, ...over });
const core = ({ rows = [coreBusy()], ents = [coreOn()], confs = [haConfig()], now } = {}) => verify({
  rows, ents, confs, now,
  // The add-on nodes are called with the slug "-" for a row without one.
  infos: rows.map(() => httpError('404 - Not Found')), logs: rows.map(() => httpError('404 - Not Found')),
});

test('core: target version in the entity and in the running HA, RUNNING, settled: done, every integration loaded', async () => {
  const [out] = await core();
  assert.equal(out._decision, 'done');
  assert.equal(out._rowId, 2970);
  assert.equal(out._expectedStatus, 'verifying');
  assert.equal(out.Status, 'done');
  assert.equal(out.VerifyResult, 'ok');
  assert.equal(out.Error, 'ha: missing=0 loaded=6');
});

test('core: integrations loaded at analysis and gone now are listed by domain, sorted', async () => {
  const [out] = await core({ confs: [haConfig({ components: ['http', 'mqtt', 'mqtt.sensor', 'hacs', 'zha'] })] });
  assert.equal(out._decision, 'done');
  assert.equal(out.Error, 'ha: missing=3 loaded=4 | alarmo, sonoff, xiaomi_miio');
});

test('core: a long list of missing integrations fits the column', async () => {
  const many = Array.from({ length: 120 }, (_, i) => `integration_${i}`);
  const [out] = await core({ rows: [coreBusy({ Signals: JSON.stringify({ loaded_components: many }) })] });
  assert.ok(out.Error.startsWith('ha: missing=120 loaded=6 | integration_0, '));
  assert.equal(Array.from(out.Error).length, 500);
});

test('core: no list from the analysis, or a broken Signals: done, said so', async () => {
  for (const Signals of [null, '{broken', JSON.stringify({ loaded_components: null }), JSON.stringify({ loaded_components: [] })]) {
    const [out] = await core({ rows: [coreBusy({ Signals })] });
    assert.equal(out._decision, 'done');
    assert.equal(out.Error, 'ha: no baseline');
  }
});

test('core: safe mode is done without a comparison', async () => {
  const [out] = await core({ confs: [haConfig({ safe: true })] });
  assert.equal(out._decision, 'done');
  assert.equal(out.Error, 'ha: safe mode');
});

test('core: installed but up for less than 10 minutes: wait, integrations still load', async () => {
  const [out] = await core({ ents: [coreOn({ lastChanged: '2026-09-22T09:53:00.000Z' })] });
  assert.equal(out._decision, 'wait');
  assert.equal(out.Error, null);
});

test('core: HA is up but not RUNNING yet, or /api/config is unreadable: wait', async () => {
  for (const conf of [haConfig({ state: 'STARTING' }), httpError('connect ECONNREFUSED 172.30.32.1:8123', 'ECONNREFUSED')]) {
    const [out] = await core({ confs: [conf] });
    assert.equal(out._decision, 'wait');
  }
});

test('core: the entity says installed but the running HA reports another version: wait', async () => {
  const [out] = await core({ confs: [haConfig({ version: '2026.9.4' })] });
  assert.equal(out._decision, 'wait');
});

test('core: without a start time after InstalledAt it settles 30 min after InstalledAt', async () => {
  const stale = coreOn({ lastChanged: '2026-09-22T09:00:00.000Z' });   // before InstalledAt
  assert.equal((await core({ ents: [stale] }))[0]._decision, 'done');   // 40 min
  const early = coreBusy({ InstalledAt: '2026-09-22T09:40:00.000Z' });  // 20 min
  assert.equal((await core({ rows: [early], ents: [stale] }))[0]._decision, 'wait');
});

test('core: recovery mode is failed at once, whatever the version', async () => {
  for (const version of ['2026.9.5', '2026.9.4']) {
    const [out] = await core({ confs: [haConfig({ recovery: true, version, components: ['http'] })] });
    assert.equal(out._decision, 'failed');
    assert.equal(out.Status, 'failed');
    assert.equal(out.VerifyResult, 'recovery_mode');
    assert.match(out.Error, /^Home Assistant started in recovery mode: installed 2026\.9\.5, entity off, HA RUNNING /);
  }
});

test('core: HA restarted and runs the old version again: rolled back, at once', async () => {
  const [out] = await core({
    ents: [coreEntity({ lastChanged: RESTART })],   // on, installed 2026.9.4, latest 2026.9.5
    confs: [haConfig({ version: '2026.9.4' })],
  });
  assert.equal(out._decision, 'failed');
  assert.equal(out.VerifyResult, 'rolled_back');
  assert.equal(out.Error, 'Home Assistant restarted on 2026.9.4: the update was rolled back: installed 2026.9.4, entity on, '
    + 'HA RUNNING 2026.9.4, up 28 min, 40 min since start');
});

test('core: the old version without a restart is the backup phase, not a rollback: wait', async () => {
  const [out] = await core({ ents: [coreEntity()], confs: [haConfig({ version: '2026.9.4' })] });
  assert.equal(out._decision, 'wait');
});

test('core: the old version 90 min after the start, nothing in progress: timeout', async () => {
  const notRestarted = coreEntity({ lastChanged: '2026-09-22T08:00:00.000Z' });   // before both starts below
  const late = coreBusy({ InstalledAt: '2026-09-22T08:29:00.000Z' });   // 91 min
  const [out] = await core({ rows: [late], ents: [notRestarted], confs: [haConfig({ version: '2026.9.4' })] });
  assert.equal(out._decision, 'failed');
  assert.equal(out.VerifyResult, 'timeout');
  assert.equal(out.Error, 'not finished after 90 min: installed 2026.9.4, entity on, HA RUNNING 2026.9.4, 91 min since start');
  const inTime = coreBusy({ InstalledAt: '2026-09-22T08:45:00.000Z' });  // 75 min: an add-on would have timed out
  assert.equal((await core({ rows: [inTime], ents: [notRestarted], confs: [haConfig({ version: '2026.9.4' })] }))[0]._decision, 'wait');
});

test('core: past the timeout while HA is down or the update is in progress: wait, until the hard cap', async () => {
  const late = coreBusy({ InstalledAt: '2026-09-22T08:00:00.000Z' });   // 120 min
  const down = httpError('connect ECONNREFUSED 172.30.32.1:8123', 'ECONNREFUSED');
  assert.equal((await core({ rows: [late], ents: [down], confs: [down] }))[0]._decision, 'wait');
  assert.equal((await core({ rows: [late], ents: [coreEntity({ inProgress: true })], confs: [haConfig({ version: '2026.9.4' })] }))[0]._decision, 'wait');
  const capped = coreBusy({ InstalledAt: '2026-09-22T05:59:00.000Z' });  // 241 min
  const [out] = await core({ rows: [capped], ents: [down], confs: [down] });
  assert.equal(out._decision, 'failed');
  assert.equal(out.Error, 'not finished after 240 min: installed ?, entity unreadable, HA unreadable, 241 min since start');
});

test('wiring: HA config is read per row after the add-on log, the OS and the HACS read, and passes its errors through', () => {
  const next = name => WF.connections[name].main[0].map(t => t.node);
  assert.deepEqual(next('HTTP GET: HA addon log'), ['Code: read os info']);
  assert.deepEqual(next('Code: read os info'), ['Code: read hacs info']);
  assert.deepEqual(next('Code: read hacs info'), ['HTTP GET: HA config']);
  assert.deepEqual(next('HTTP GET: HA config'), ['Code: check verify']);
  const conf = WF.nodes.find(n => n.name === 'HTTP GET: HA config');
  assert.equal(conf.parameters.url, 'http://supervisor/core/api/config');
  assert.equal(conf.onError, 'continueRegularOutput', 'a core restart must not fail the run');
  assert.notEqual(conf.executeOnce, true, 'one item per busy row: the lists pair by index');
  assert.deepEqual(conf.parameters.headerParameters,
    WF.nodes.find(n => n.name === 'HTTP GET: HA verify entity').parameters.headerParameters);
});

test('core and add-on rows in one run pair by index with their own checks', async () => {
  const rows = [coreBusy(), busy()];
  const out = await verify({
    rows,
    ents: [coreOn(), entity({ state: 'off', installed: '4.1.1' })],
    infos: [httpError('404 - Not Found'), addonInfo('started')],
    logs: [httpError('404 - Not Found'), cleanLog()],
    confs: [haConfig(), haConfig()],
  });
  assert.deepEqual(out.map(o => [o._rowId, o._decision]), [[2970, 'done'], [2925, 'done']]);
  assert.equal(out[0].Error, 'ha: missing=0 loaded=6');
  assert.match(out[1].Error, /^log: new=0 /);
});

// ── OS (history §8 item 72) ──
// Supervisor writes the new system next to the running one; Code: read os info says which one runs, which one waits
// for a reboot and when the host booted. The entity already shows the target before the reboot and decides nothing.
const min = (n) => new Date(Date.parse(NOW) - n * 60000).toISOString();
const osBusy = (over = {}) => ({ _action: 'verify', ...osRow({ Status: 'verifying', InstalledAt: min(30), updatedAt: min(30), ...over }) });
const pressed = (minutes, over = {}) => osBusy({ VerifyResult: 'reboot', updatedAt: min(minutes), ...over });
const osOff = (lastChanged = min(60)) => osEntity({ state: 'off', installed: '18.4', lastChanged });

function os({ rows = [osBusy()], ents, osInfos, confs }) {
  return verify({
    rows,
    ents: ents || rows.map(() => osOff()),
    infos: rows.map(() => httpError('No add-on slug: not an add-on row.')),
    logs: rows.map(() => httpError('404 - Not Found')),
    osInfos: osInfos || rows.map(() => osInfo()),
    confs: confs || rows.map(() => haConfig({ version: '2026.10.4' })),
  });
}

test('OS: the new system is still being written: wait', async () => {
  const [out] = await os({});
  assert.equal(out._decision, 'wait');
  assert.equal(out.Error, null);
});

test('OS: written, the host runs the old one: awaiting_reboot, nothing else written', async () => {
  for (const Status of ['verifying', 'installing']) {
    const [out] = await os({ rows: [osBusy({ Status })], osInfos: [osInfo({ pending: '18.4' })] });
    assert.equal(out._decision, 'awaiting_reboot', Status);
    assert.equal(out._expectedStatus, Status);
    assert.equal(out.Status, 'awaiting_reboot');
    assert.equal(out.VerifyResult, null);
    assert.equal(out.Error, null);
  }
});

test('OS: not written 90 min after the start: failed as timeout', async () => {
  const [out] = await os({ rows: [osBusy({ InstalledAt: min(91) })] });
  assert.equal(out._decision, 'failed');
  assert.equal(out.VerifyResult, 'timeout');
  assert.match(out.Error, /^OS 18\.4 not written after 90 min: installed 18\.4, entity off, HA RUNNING 2026\.10\.4, .*OS 18\.2, 91 min since start$/);
});

test('OS: the Supervisor cannot be asked: wait past 90 min, failed at the hard cap', async () => {
  const down = httpError('connect ECONNREFUSED 172.30.32.2:80');
  assert.equal((await os({ rows: [osBusy({ InstalledAt: min(120) })], osInfos: [down] }))[0]._decision, 'wait');
  const [out] = await os({ rows: [osBusy({ InstalledAt: min(241) })], osInfos: [down] });
  assert.equal(out._decision, 'failed');
  assert.match(out.Error, /^OS 18\.4 not written after 240 min: .*OS unreadable, 241 min since start$/);
});

test('OS: awaiting_reboot waits for the owner, however long', async () => {
  const waiting = osBusy({ Status: 'awaiting_reboot', InstalledAt: min(3000), updatedAt: min(2990) });
  const [out] = await os({ rows: [waiting], osInfos: [osInfo({ pending: '18.4' })] });
  assert.equal(out._decision, 'wait');
});

test('OS: rebooted by hand from awaiting_reboot, HA up 15 min: done, with the integration check of core', async () => {
  const waiting = osBusy({ Status: 'awaiting_reboot', InstalledAt: min(3000), updatedAt: min(2990) });
  const [out] = await os({ rows: [waiting], ents: [osOff(min(15))], osInfos: [osInfo({ version: '18.4', slot: 'B', bootedAt: min(17) })] });
  assert.equal(out._decision, 'done');
  assert.equal(out._expectedStatus, 'awaiting_reboot');
  assert.equal(out.Status, 'done');
  assert.equal(out.VerifyResult, 'ok');
  assert.equal(out.Error, 'ha: missing=2 loaded=6 | bluetooth, zha');
});

test('OS: pressed, the host not rebooted yet: wait; still not after the hard cap: failed', async () => {
  const before = osInfo({ pending: '18.4', bootedAt: min(5000) });
  assert.equal((await os({ rows: [pressed(5)], osInfos: [before] }))[0]._decision, 'wait');
  const [out] = await os({ rows: [pressed(241)], osInfos: [before] });
  assert.equal(out._decision, 'failed');
  assert.equal(out.VerifyResult, 'timeout');
  assert.match(out.Error, /^the host did not start OS 18\.4 within 240 min after the reboot press: .*OS 18\.2 \(pending 18\.4\), /);
});

test('OS: rebooted into the new system: wait until HA is up 10 min, then done', async () => {
  const booted = osInfo({ version: '18.4', slot: 'B', bootedAt: min(14) });
  assert.equal((await os({ rows: [pressed(20)], ents: [osOff(min(5))], osInfos: [booted] }))[0]._decision, 'wait');
  const starting = haConfig({ version: '2026.10.4', state: 'NOT_RUNNING' });
  assert.equal((await os({ rows: [pressed(20)], ents: [osOff(min(12))], osInfos: [booted], confs: [starting] }))[0]._decision, 'wait');
  const [out] = await os({ rows: [pressed(20)], ents: [osOff(min(12))], osInfos: [booted] });
  assert.equal(out._decision, 'done');
  assert.equal(out._expectedStatus, 'verifying');
  assert.equal(out.Error, 'ha: missing=2 loaded=6 | bluetooth, zha');
});

test('OS: the host booted after the press and runs the old system: rolled_back at once', async () => {
  const [out] = await os({ rows: [pressed(20)], ents: [osOff(min(5))], osInfos: [osInfo({ version: '18.2', bootedAt: min(10) })] });
  assert.equal(out._decision, 'failed');
  assert.equal(out.VerifyResult, 'rolled_back');
  assert.match(out.Error, /^the host booted again and runs OS 18\.2: the new system did not start: .*host booted after the ask/);
});

test('OS: the new system starts HA in recovery mode: failed as recovery_mode', async () => {
  const [out] = await os({ rows: [pressed(20)], ents: [osOff(min(12))], osInfos: [osInfo({ version: '18.4', bootedAt: min(14) })],
    confs: [haConfig({ version: '2026.10.4', recovery: true })] });
  assert.equal(out._decision, 'failed');
  assert.equal(out.VerifyResult, 'recovery_mode');
});

test('OS: a written system that no longer waits, without a reboot, ends awaiting_reboot', async () => {
  const waiting = osBusy({ Status: 'awaiting_reboot', updatedAt: min(60) });
  const [out] = await os({ rows: [waiting], osInfos: [osInfo({ bootedAt: min(5000) })] });
  assert.equal(out._decision, 'failed');
  assert.match(out.Error, /^OS 18\.4 no longer waits for a reboot: /);
  // Unreadable is not gone: the wait goes on.
  assert.equal((await os({ rows: [waiting], osInfos: [httpError('timeout')] }))[0]._decision, 'wait');
});

test('an OS row and an add-on row in one run pair by index with their own checks', async () => {
  const rows = [osBusy(), busy()];
  const out = await verify({
    rows,
    ents: [osOff(), entity({ state: 'off', installed: '4.1.1' })],
    infos: [httpError('No add-on slug: not an add-on row.'), addonInfo('started')],
    logs: [httpError('404 - Not Found'), cleanLog()],
    osInfos: [osInfo({ pending: '18.4' }), notOs()],
    confs: [haConfig(), haConfig()],
  });
  assert.deepEqual(out.map(o => [o._rowId, o._decision]), [[3005, 'awaiting_reboot'], [2925, 'done']]);
  assert.match(out[1].Error, /^log: new=0 /);
});

// ── HACS (history §8 item 74) ──
// HACS downloads the new version at once and the entity shows it installed; an integration runs it only after HA
// restarts. Code: read hacs info gives the category, when HA started and the config entries that failed to set up.
const hacsBusy = (over = {}) => ({ _action: 'verify', ...hacsRow({ Status: 'verifying', InstalledAt: min(10), updatedAt: min(10), ...over }) });
const hacsPressed = (minutes, over = {}) => hacsBusy({ VerifyResult: 'reboot', updatedAt: min(minutes), ...over });
const hacsWaiting = (over = {}) => hacsBusy({ Status: 'awaiting_reboot', InstalledAt: min(3000), updatedAt: min(2990), ...over });
const hacsOff = () => hacsEntity({ state: 'off', installed: 'v3.13.3' });

function hacs({ rows = [hacsBusy()], ents, hacsInfos, confs }) {
  return verify({
    rows,
    ents: ents || rows.map(() => hacsOff()),
    infos: rows.map(() => httpError('No add-on slug: not an add-on row.')),
    logs: rows.map(() => httpError('404 - Not Found')),
    hacsInfos: hacsInfos || rows.map(() => hacsInfo()),
    confs: confs || rows.map(() => haConfig({ version: '2026.10.4' })),
  });
}

test('HACS: still downloading: wait; not downloaded 60 min after the start: failed as timeout', async () => {
  assert.equal((await hacs({ ents: [hacsEntity({ inProgress: true })] }))[0]._decision, 'wait');
  assert.equal((await hacs({ ents: [hacsEntity()] }))[0]._decision, 'wait');
  const [out] = await hacs({ rows: [hacsBusy({ InstalledAt: min(61) })], ents: [hacsEntity()] });
  assert.equal(out._decision, 'failed');
  assert.equal(out.VerifyResult, 'timeout');
  assert.equal(out.Error, 'not finished after 60 min: installed v3.13.1, entity on, HACS integration, HA RUNNING, 61 min since start');
});

test('HACS: an integration downloaded: awaiting_reboot, nothing else written', async () => {
  for (const Status of ['verifying', 'installing']) {
    const [out] = await hacs({ rows: [hacsBusy({ Status })] });
    assert.equal(out._decision, 'awaiting_reboot', Status);
    assert.equal(out._expectedStatus, Status);
    assert.equal(out.Status, 'awaiting_reboot');
    assert.equal(out.VerifyResult, null);
    assert.equal(out.Error, null);
  }
  // HACS may keep the old version until the restart and say so in the release summary.
  const pending = hacsEntity({ summary: '<ha-alert alert-type="error">Restart of Home Assistant required</ha-alert>' });
  assert.equal((await hacs({ ents: [pending] }))[0]._decision, 'awaiting_reboot');
});

test('HACS: HACS itself (no category) and a category that could not be read also wait for the restart', async () => {
  assert.equal((await hacs({ hacsInfos: [hacsInfo({ category: '' })] }))[0]._decision, 'awaiting_reboot');
  assert.equal((await hacs({ hacsInfos: [hacsInfo({ category: null })] }))[0]._decision, 'awaiting_reboot');
  assert.equal((await hacs({ hacsInfos: [httpError('timeout')] }))[0]._decision, 'awaiting_reboot');
});

test('HACS: a card or a theme needs no restart: done at once, no integration check', async () => {
  for (const category of ['plugin', 'theme']) {
    const [out] = await hacs({ hacsInfos: [hacsInfo({ category })] });
    assert.equal(out._decision, 'done', category);
    assert.equal(out.Status, 'done');
    assert.equal(out.VerifyResult, 'ok');
    assert.equal(out.Error, null);
  }
});

test('HACS: awaiting_reboot waits for the owner, however long', async () => {
  const [out] = await hacs({ rows: [hacsWaiting()], hacsInfos: [hacsInfo({ startedAt: min(5000) })] });
  assert.equal(out._decision, 'wait');
  // A newer release that appears meanwhile changes the entity, not the start of HA: still no restart.
  const newer = hacsEntity({ state: 'on', installed: 'v3.13.3', latest: 'v3.13.4', lastChanged: min(30) });
  assert.equal((await hacs({ rows: [hacsWaiting()], ents: [newer], hacsInfos: [hacsInfo({ startedAt: min(5000) })] }))[0]._decision, 'wait');
});

test('HACS: restarted by hand from awaiting_reboot, HA up 15 min: done, with the config entries that failed', async () => {
  const [out] = await hacs({ rows: [hacsWaiting()], hacsInfos: [hacsInfo({ startedAt: min(15), failed: ['sonoff (setup_error)'] })] });
  assert.equal(out._decision, 'done');
  assert.equal(out._expectedStatus, 'awaiting_reboot');
  assert.equal(out.Status, 'done');
  assert.equal(out.VerifyResult, 'ok');
  assert.equal(out.Error, 'ha: entries failed=1 of 42 | sonoff (setup_error)');
  const [clean] = await hacs({ rows: [hacsWaiting()], hacsInfos: [hacsInfo({ startedAt: min(15) })] });
  assert.equal(clean.Error, 'ha: entries failed=0 of 42');
});

test('HACS: pressed, HA not restarted yet: wait; still not after the hard cap: failed', async () => {
  const before = hacsInfo({ startedAt: min(5000) });
  assert.equal((await hacs({ rows: [hacsPressed(5)], hacsInfos: [before] }))[0]._decision, 'wait');
  const [out] = await hacs({ rows: [hacsPressed(241)], hacsInfos: [before] });
  assert.equal(out._decision, 'failed');
  assert.equal(out.VerifyResult, 'timeout');
  assert.match(out.Error, /^Home Assistant did not restart within 240 min after the restart press: installed v3\.13\.3, /);
});

test('HACS: restarted after the press: wait until HA is RUNNING and up 10 min, then done', async () => {
  assert.equal((await hacs({ rows: [hacsPressed(20)], hacsInfos: [hacsInfo({ startedAt: min(5) })] }))[0]._decision, 'wait');
  const starting = haConfig({ version: '2026.10.4', state: 'NOT_RUNNING' });
  assert.equal((await hacs({ rows: [hacsPressed(20)], hacsInfos: [hacsInfo({ startedAt: min(12) })], confs: [starting] }))[0]._decision, 'wait');
  const [out] = await hacs({ rows: [hacsPressed(20)], hacsInfos: [hacsInfo({ startedAt: min(12) })] });
  assert.equal(out._decision, 'done');
  assert.equal(out._expectedStatus, 'verifying');
  assert.equal(out.Error, 'ha: entries failed=0 of 42');
});

test('HACS: after the restart HACS reports another version: failed', async () => {
  const [out] = await hacs({ rows: [hacsPressed(20)], ents: [hacsEntity()], hacsInfos: [hacsInfo({ startedAt: min(12) })] });
  assert.equal(out._decision, 'failed');
  assert.equal(out.VerifyResult, 'failed');
  assert.match(out.Error, /^HACS reports v3\.13\.1 after the restart, not v3\.13\.3: /);
});

test('HACS: HA restarts in recovery mode: failed as recovery_mode', async () => {
  const [out] = await hacs({ rows: [hacsPressed(20)], hacsInfos: [hacsInfo({ startedAt: min(12) })],
    confs: [haConfig({ version: '2026.10.4', recovery: true })] });
  assert.equal(out._decision, 'failed');
  assert.equal(out.VerifyResult, 'recovery_mode');
});

test('HACS: the download gone while waiting ends awaiting_reboot; an unreadable entity does not', async () => {
  const [out] = await hacs({ rows: [hacsWaiting()], ents: [hacsEntity()], hacsInfos: [hacsInfo({ startedAt: min(5000) })] });
  assert.equal(out._decision, 'failed');
  assert.equal(out.VerifyResult, 'failed');
  assert.match(out.Error, /^v3\.13\.3 is no longer downloaded: HACS reports v3\.13\.1: /);
  assert.equal((await hacs({ rows: [hacsWaiting()], ents: [httpError('timeout')], hacsInfos: [hacsInfo({ startedAt: min(5000) })] }))[0]._decision, 'wait');
});

test('HACS: the config entries could not be read, or HA is in safe mode: said in Error', async () => {
  const [out] = await hacs({ rows: [hacsPressed(20)], hacsInfos: [hacsInfo({ startedAt: min(12), failed: null })] });
  assert.equal(out._decision, 'done');
  assert.equal(out.Error, 'ha: not read (no config entries)');
  const [safe] = await hacs({ rows: [hacsPressed(20)], hacsInfos: [hacsInfo({ startedAt: min(12) })],
    confs: [haConfig({ version: '2026.10.4', safe: true })] });
  assert.equal(safe.Error, 'ha: safe mode');
});

test('a HACS row and an add-on row in one run pair by index with their own checks', async () => {
  const rows = [hacsBusy(), busy()];
  const out = await verify({
    rows,
    ents: [hacsOff(), entity({ state: 'off', installed: '4.1.1' })],
    infos: [httpError('No add-on slug: not an add-on row.'), addonInfo('started')],
    logs: [httpError('404 - Not Found'), cleanLog()],
    hacsInfos: [hacsInfo(), notHacs()],
    confs: [haConfig(), haConfig()],
  });
  assert.deepEqual(out.map(o => [o._rowId, o._decision]), [[3011, 'awaiting_reboot'], [2925, 'done']]);
  assert.match(out[1].Error, /^log: new=0 /);
});

// History §8 item 89: since the end of October the Supervisor writes the journal time as local time with its offset
// ("2026-11-17 11:57:30.272+01:00 …"); before, as UTC without one. Not one of the 941 lines of the TimescaleDB install of
// 17.11 was read, and every log check from 30.10 on said "log: unparsed".
test('journal times with an offset are read as the same instants as UTC ones', async () => {
  const entries = [[at(STARTED, -7140), '[09:41:00] ERROR: Old failure']];
  s6Start('plex').forEach(msg => entries.push([at(STARTED, 23), msg]));
  entries.push([at(STARTED, 600), '[11:50:00] ERROR: Old failure']);
  entries.push([at(STARTED, 650), '[11:50:50] ERROR: New failure']);
  const [utc] = await verify({ logs: [journal(entries)] });
  assert.match(utc.Error, /^log: new=1 repeated=1 lines=10 window=20m \| \[11:50:50\] ERROR: New failure$/);
  for (const zone of ['+01:00', '+02:00', '-05:00', '+0530', 'Z']) {
    const [out] = await verify({ logs: [journalZoned(entries, zone)] });
    assert.equal(out.Error, utc.Error, zone);
  }
});

test('an offset is not read as UTC: the split at InstalledAt follows the instant', async () => {
  // 09:45 local at +01:00 is 08:45 UTC, an hour before the install: the error is old, not new.
  const entries = [[at(STARTED, -3300), '[08:45:00] ERROR: Early failure']];
  s6Start('plex').forEach(msg => entries.push([at(STARTED, 23), msg]));
  const [out] = await verify({ logs: [journalZoned(entries, '+01:00')] });
  assert.equal(out.Error, 'log: new=0 repeated=0 lines=8 window=20m');
});

test('TimescaleDB 6.1.1 (17.11): the new container starts twice; the restart is reported', async () => {
  const entries = [[at(STARTED, -600), 'LOG:  checkpoint starting: time']];
  s6Start('timescaledb').forEach(msg => entries.push([at(STARTED, 80), msg]));
  entries.push([at(STARTED, 95), 'LOG:  database system is shut down']);
  s6Start('timescaledb').forEach(msg => entries.push([at(STARTED, 99), msg]));
  entries.push([at(STARTED, 110), 'LOG:  database system is ready to accept connections']);
  const [out] = await verify({ logs: [journalZoned(entries, '+01:00', 'app_77b2833f_timescaledb')] });
  assert.match(out.Error, /^log: new=1 repeated=0 lines=\d+ window=\d+m \| container started again$/);
});
