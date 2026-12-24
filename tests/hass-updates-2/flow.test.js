'use strict';
// HASS Updates 2 · AI verdict, the parts between the nodes: the branches that run first (the sticky notes ask for it),
// the webhook alert, and one row through the loop — sent and written, a send that fails the run at the end, and a
// model that gave no answer; HA, the Supervisor, GitHub or Telegram not answering, and a verdict write that matched
// nothing, none of which may cost the other rows their verdicts (tests/n8n-flow.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { runFlow } = require('../n8n-flow');
const { WF, NOW, row: tableRow, haState, addonInfo, httpError, ghRelease, ghReleases, ghRepo, ghSearch,
  loopRow, agentOutput, verdict, supOs, supHost, supHardware, supNetwork } = require('./fixtures');

// A feed whose only alert was fixed before the installed version.
const ALERTS = { data: JSON.stringify([{ title: 'Security Bulletin', integrations: [{ package: 'homeassistant' }],
  homeassistant: { resolved_in_version: '2021.1.2' } }]) };

function start({ hardware = supHardware(), staticData = {}, over = {} } = {}) {
  const pins = {
    'Trigger: daily evaluate': [{}],
    'HTTP POST: HA evaluator timestamp': [{ state: 'stamped' }],
    'HTTP GET: Telegram webhook info': [{ ok: true, result: { url: '', pending_update_count: 2 } }],
    'Telegram: webhook alert': [{ ok: true }],
    'HTTP GET: GitHub rate limit': [{ resources: { core: { limit: 5000, remaining: 4999, reset: 0 } } }],
    'HTTP GET: HA config': [{ version: '2026.10.4', components: [] }],
    'HTTP GET: HA alerts': [ALERTS],
    'Telegram: security alert': [{ ok: true }],
    'HTTP GET: Supervisor os info': [supOs()],
    'HTTP GET: Supervisor host info': [supHost()],
    'HTTP GET: Supervisor hardware info': [hardware],
    'HTTP GET: Supervisor network info': [supNetwork()],
    'Telegram: hardware alert': [{ ok: true }],
    'Table: get all': [],
    ...over,
  };
  return runFlow({ workflow: WF, start: 'Trigger: daily evaluate', pins, now: NOW, staticData });
}
const down = (message = 'connect ECONNREFUSED') => [httpError(message)];

test('the liveness and the hardware branches run before the rows are read', async () => {
  const r = await start();
  const at = (n) => { assert.ok(r.ran(n), n); return r.order.indexOf(n); };
  assert.ok(at('HTTP POST: HA evaluator timestamp') < at('HTTP GET: GitHub rate limit'));
  assert.ok(at('Code: check webhook') < at('HTTP GET: GitHub rate limit'));
  assert.ok(at('Code: check hardware') < at('Table: get all'));
  // Presses wait at Telegram (poll, the default): the alert goes out.
  assert.ok(r.ran('Telegram: webhook alert'));
  assert.equal(r.failed, null);
});

test('a hardware change since the last run reaches Telegram: hardware alert', async () => {
  const staticData = {};
  const first = await start({ staticData });
  assert.ok(!first.ran('Telegram: hardware alert'), 'the first run only records the hardware');
  const changed = supHardware();
  changed.data.drives = [...changed.data.drives, { ...changed.data.drives[0], model: 'Another SSD', serial: 'X1', id: 'Another-SSD-X1' }];
  const second = await start({ hardware: changed, staticData });
  assert.ok(second.ran('Telegram: hardware alert'));
});

// The checks before the rows only report: none of them may cost the evening its verdicts.
test('HA, the Supervisor and Telegram down at the start: no branch stops the run, the rows are still read', async () => {
  const r = await start({ over: {
    'HTTP POST: HA evaluator timestamp': down(),
    'HTTP GET: Telegram webhook info': down('getaddrinfo ENOTFOUND api.telegram.org'),
    'Telegram: webhook alert': down('getaddrinfo ENOTFOUND api.telegram.org'),
    'HTTP GET: HA config': down(),
    'HTTP GET: HA alerts': down('getaddrinfo ENOTFOUND alerts.home-assistant.io'),
    'Telegram: security alert': down('getaddrinfo ENOTFOUND api.telegram.org'),
    'HTTP GET: Supervisor os info': down(),
    'HTTP GET: Supervisor host info': down(),
    'HTTP GET: Supervisor hardware info': down(),
    'HTTP GET: Supervisor network info': down(),
  } });
  assert.equal(r.failed, null);
  assert.match(r.output('Code: check webhook')[0].text, /getWebhookInfo failed: getaddrinfo ENOTFOUND/);
  assert.ok(r.ran('Telegram: webhook alert'));
  // An alert check that did not happen is said.
  assert.equal(r.output('Code: check alerts')[0].state, 'unknown');
  assert.ok(r.ran('Telegram: security alert'));
  // Hardware that could not be read is no hardware change.
  assert.deepEqual(r.output('Code: check hardware'), []);
  assert.ok(!r.ran('Telegram: hardware alert'));
  assert.ok(r.ran('Table: get all'));
});

test('a hardware alert that Telegram does not take: the rows are still read', async () => {
  const staticData = {};
  await start({ staticData });
  const changed = supHardware();
  changed.data.drives = [...changed.data.drives, { ...changed.data.drives[0], model: 'Another SSD', serial: 'X1', id: 'Another-SSD-X1' }];
  const r = await start({ hardware: changed, staticData, over: { 'Telegram: hardware alert': down('Too Many Requests') } });
  assert.equal(r.failed, null);
  assert.ok(r.ran('Telegram: hardware alert'));
  assert.ok(r.ran('Table: get all'));
});

// The alert check only reports, and Code: format telegram reads its result: it runs before the rows, and its message
// must not cost them their verdicts.
test('a security alert goes out before the rows are read, whether Telegram takes it or not', async () => {
  const feed = JSON.stringify([{ title: 'orjson vulnerabilities', integrations: [{ package: 'homeassistant' }],
    homeassistant: { resolved_in_version: '2026.10.5' } }]);
  for (const answer of [[{ ok: true }], down('Too Many Requests')]) {
    const r = await start({ over: { 'HTTP GET: HA alerts': [{ data: feed }], 'Telegram: security alert': answer } });
    assert.equal(r.failed, null);
    assert.ok(r.ran('Telegram: security alert'));
    assert.ok(r.order.indexOf('Telegram: security alert') < r.order.indexOf('HTTP GET: Supervisor os info'), r.order.join(' > '));
    assert.ok(r.ran('Table: get all'));
  }
  const quiet = await start();
  assert.ok(quiet.ran('Code: check alerts'));
  assert.ok(!quiet.ran('Telegram: security alert'));
});

// One row from the table to the loop: the checks before the verdict and the GitHub chain, in their order.
const CHAIN = ['Code: aging gate', 'HTTP GET: HA read entity', 'Code: check entity', 'IF: row is fresh',
  'Code: read addon info', 'Code: resolve repo', 'IF: repo known', 'HTTP GET: GitHub release', 'HTTP GET: GitHub release v-tag',
  'HTTP GET: GitHub addon changelog', 'HTTP GET: GitHub releases', 'Code: find blog post', 'HTTP GET: HA blog post',
  'HTTP GET: GitHub repo meta', 'HTTP GET: GitHub search issues', 'Merge: repo branches', 'Code: build signals',
  'Loop: per row', 'AI: verdict agent'];

function rowToLoop({ entity = haState(), info = addonInfo(), over = {} } = {}) {
  const pins = {
    'Table: get all': [tableRow()],
    'HTTP GET: HA read entity': [entity],
    'HTTP GET: GitHub release': [httpError()],
    'HTTP GET: GitHub release v-tag': [ghRelease()],
    'HTTP GET: GitHub addon changelog': [httpError()],
    'HTTP GET: GitHub releases': [ghReleases()],
    'HTTP GET: HA blog post': [httpError()],
    'HTTP GET: GitHub repo meta': [ghRepo()],
    'HTTP GET: GitHub search issues': [ghSearch([])],
    'AI: verdict agent': [agentOutput(verdict())],
    'Telegram: send verdict': [{ ok: true, result: { message_id: 41 } }],
    'Table: write verdict': [{ id: 2946 }],
    'Table: log verdict': [{ id: 1 }],
    ...over,
  };
  const http = async () => ({ ...info, data: { ...info.data } });
  return runFlow({ workflow: WF, start: 'Table: get all', pins, now: NOW, http,
    before: { 'HTTP GET: HA config': [{ version: '2026.6.3', components: ['mqtt'] }],
      'HTTP GET: GitHub rate limit': [{ resources: { core: { limit: 5000, remaining: 4999, reset: 0 } } }] } });
}

test('a fresh add-on row goes through the checks and the GitHub chain, in order, to the model', async () => {
  const r = await rowToLoop();
  assert.equal(r.failed, null);
  const positions = CHAIN.map(n => { assert.ok(r.ran(n), n); return r.order.indexOf(n); });
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b), r.order.join(' > '));
  const s = r.output('Code: build signals')[0]._signals;
  assert.equal(s.release_tag, 'v0.22.2');
  assert.equal(s.repo_active, true);
  assert.ok(r.ran('Skip: all sent'));
});

test('a row whose update HA no longer offers is skipped before any outside call', async () => {
  const r = await rowToLoop({ entity: haState({}, { latest_version: '0.23.0' }) });
  assert.ok(r.ran('Skip: stale row'));
  assert.ok(!r.ran('Code: read addon info'));
  assert.ok(!r.ran('HTTP GET: GitHub release'));
  assert.ok(!r.ran('AI: verdict agent'));
});

test('a row without a known repository skips the GitHub chain and still reaches the model', async () => {
  const r = await rowToLoop({ info: addonInfo({ url: null }) });
  assert.equal(r.output('Code: resolve repo')[0]._repo || '', '');
  assert.ok(!r.ran('HTTP GET: GitHub release'));
  assert.ok(r.ran('Merge: repo branches'));
  assert.ok(r.ran('Code: build signals'));
  assert.ok(r.ran('AI: verdict agent'));
});

// GitHub only adds signals: without it the model decides on what HA knows.
test('GitHub down for the whole row: every read fails on its own, and the model still gets the row', async () => {
  const gitHub = ['HTTP GET: GitHub release', 'HTTP GET: GitHub release v-tag', 'HTTP GET: GitHub addon changelog',
    'HTTP GET: GitHub releases', 'HTTP GET: HA blog post', 'HTTP GET: GitHub repo meta', 'HTTP GET: GitHub search issues'];
  const r = await rowToLoop({ over: Object.fromEntries(gitHub.map(n => [n, down('getaddrinfo ENOTFOUND api.github.com')])) });
  assert.equal(r.failed, null);
  for (const n of gitHub) assert.ok(r.ran(n), n);
  const s = r.output('Code: build signals')[0]._signals;
  assert.equal(s.release_tag ?? null, null);
  assert.ok(r.ran('AI: verdict agent'));
});

test('HA does not answer for the entity: the row ends at Skip: HA error, before any outside call', async () => {
  const r = await rowToLoop({ over: { 'HTTP GET: HA read entity': down() } });
  assert.equal(r.failed, null);
  assert.ok(r.ran('Skip: HA error'));
  assert.ok(!r.ran('Code: check entity'));
  assert.ok(!r.ran('HTTP GET: GitHub release'));
  assert.ok(!r.ran('AI: verdict agent'));
});

function row({ telegram = [{ ok: true, result: { message_id: 41 } }], agent = [agentOutput(verdict())], rows = [loopRow()],
  write = (items) => [{ id: items[0]._rowId || 2946 }], staticData = {} } = {}) {
  const calls = [];
  const pins = {
    'AI: verdict agent': () => { calls.push('model'); return agent; },
    'Telegram: send verdict': () => { calls.push('send'); return telegram; },
    'Telegram: send no verdict': () => { calls.push('send without buttons'); return telegram; },
    'Table: write verdict': (items) => { calls.push(`write ${items[0].Status}`); return write(items); },
    'Table: log verdict': () => { calls.push('log'); return [{ id: 1 }]; },
  };
  return runFlow({ workflow: WF, start: 'Loop: per row', input: rows, pins, now: NOW, staticData }).then(r => ({ ...r, calls }));
}

// The compare-and-set write matches nothing when a press changed the row meanwhile. The loop goes on only when an item
// comes back to it, so the write answers with an empty item rather than none (Always Output Data).
test('a verdict write that matched nothing: the loop still goes on to the next row', async () => {
  const r = await row({ rows: [loopRow({ id: 2946 }), loopRow({ id: 2947 })],
    write: (items) => (items[0]._rowId === 2946 ? [] : [{ id: items[0]._rowId }]) });
  assert.equal(r.failed, null);
  assert.equal(r.calls.filter(c => c === 'model').length, 2);
  assert.equal(r.calls.filter(c => c.startsWith('write ')).length, 2);
  assert.ok(r.ran('Skip: all sent'));
});

test('one row: the verdict is sent, written and logged, and the run ends at Skip: all sent', async () => {
  const r = await row();
  assert.equal(r.failed, null);
  assert.ok(r.calls.includes('model'));
  assert.ok(r.calls.includes('send'));
  assert.ok(r.calls.includes('log'));
  assert.ok(r.calls.some(c => c.startsWith('write ')));
  assert.ok(r.ran('Skip: all sent'));
  assert.ok(!r.ran('Fail: telegram send failed'));
});

test('a send that fails: nothing is written for the row, and the run fails at the end', async () => {
  const r = await row({ telegram: { outputs: [[], [{ error: { message: 'Bad Request: chat not found' } }]] } });
  assert.ok(!r.calls.some(c => c.startsWith('write ')));
  assert.match(r.failed || '', /^Fail: telegram send failed/);
  assert.ok(!r.ran('Skip: all sent'));
});

test('a model that gave no answer: the card goes without buttons, is logged, the run ends green (history §8 item 55)', async () => {
  const r = await row({ agent: { outputs: [[], [{ error: 'Overloaded' }]] } });
  assert.equal(r.failed, null);
  assert.deepEqual(r.calls.filter(c => c.startsWith('send')), ['send without buttons']);
  assert.ok(r.calls.includes('log'));
  // An invalid verdict is not written to the row: IF: verdict obtained goes back to the loop.
  assert.ok(!r.calls.some(c => c.startsWith('write ')));
  assert.ok(r.ran('Skip: all sent'));
});

test('the third run in a row without a verdict for a row ends in an error for the alert chat (history §8 item 55)', async () => {
  const staticData = { verdictFailures: { 2946: 2 } };
  // Code: check verdict log throws at the end, after the card was sent: the run fails, Global Error Handler alerts
  await assert.rejects(row({ agent: { outputs: [[], [{ error: 'Overloaded' }]] }, staticData }),
    /^Error: No verdict again, the card went without buttons.*: row 2946 update\.glances_update 0\.22\.0 → 0\.22\.2, 3 runs \(Agent node failed: Overloaded\)$/);
  assert.deepEqual(staticData.verdictFailures, { 2946: 3 });
});

test('the card without buttons is the verdict card without a keyboard: same chat, text and parse mode', () => {
  const node = (n) => WF.nodes.find(x => x.name === n);
  const a = node('Telegram: send verdict'), b = node('Telegram: send no verdict');
  const { replyMarkup, inlineKeyboard, ...rest } = a.parameters;
  assert.equal(replyMarkup, 'inlineKeyboard');
  assert.deepEqual(b.parameters, rest);
  for (const k of ['retryOnFail', 'maxTries', 'waitBetweenTries', 'onError']) assert.equal(b[k], a[k], k);
  assert.deepEqual(b.credentials && b.credentials.telegramApi && b.credentials.telegramApi.name, a.credentials.telegramApi.name);
  assert.deepEqual(WF.connections['IF: verdict valid'].main.map(o => o.map(t => t.node)),
    [['Telegram: send verdict'], ['Telegram: send no verdict']]);
  assert.deepEqual(WF.connections['Telegram: send no verdict'], WF.connections['Telegram: send verdict']);
});
