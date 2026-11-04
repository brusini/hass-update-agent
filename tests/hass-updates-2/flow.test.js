'use strict';
// HASS Updates 2 · AI verdict, the parts between the nodes: the branches that run first (the sticky notes ask for it),
// the webhook alert, and one row through the loop — sent and written, a send that fails the run at the end, and a
// model that gave no answer (tests/n8n-flow.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { runFlow } = require('../n8n-flow');
const { WF, NOW, row: tableRow, haState, addonInfo, httpError, ghRelease, ghReleases, ghRepo, ghSearch,
  loopRow, agentOutput, verdict, supOs, supHost, supHardware, supNetwork } = require('./fixtures');

function start({ hardware = supHardware(), staticData = {} } = {}) {
  const pins = {
    'Trigger: daily evaluate': [{}],
    'HTTP POST: HA evaluator timestamp': [{ state: 'stamped' }],
    'HTTP GET: Telegram webhook info': [{ ok: true, result: { url: '', pending_update_count: 0 } }],
    'Telegram: webhook alert': [{ ok: true }],
    'HTTP GET: GitHub rate limit': [{ resources: { core: { limit: 5000, remaining: 4999, reset: 0 } } }],
    'HTTP GET: HA config': [{ version: '2026.10.4', components: [] }],
    'HTTP GET: Supervisor os info': [supOs()],
    'HTTP GET: Supervisor host info': [supHost()],
    'HTTP GET: Supervisor hardware info': [hardware],
    'HTTP GET: Supervisor network info': [supNetwork()],
    'Telegram: hardware alert': [{ ok: true }],
    'Table: get all': [],
  };
  return runFlow({ workflow: WF, start: 'Trigger: daily evaluate', pins, now: NOW, staticData });
}

test('the liveness and the hardware branches run before the rows are read', async () => {
  const r = await start();
  const at = (n) => { assert.ok(r.ran(n), n); return r.order.indexOf(n); };
  assert.ok(at('HTTP POST: HA evaluator timestamp') < at('HTTP GET: GitHub rate limit'));
  assert.ok(at('Code: check webhook') < at('HTTP GET: GitHub rate limit'));
  assert.ok(at('Code: check hardware') < at('Table: get all'));
  // No webhook registered: the alert goes out.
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

// One row from the table to the loop: the checks before the verdict and the GitHub chain, in their order.
const CHAIN = ['Code: aging gate', 'HTTP GET: HA read entity', 'Code: check entity', 'IF: row is fresh',
  'Code: read addon info', 'Code: resolve repo', 'IF: repo known', 'HTTP GET: GitHub release', 'HTTP GET: GitHub release v-tag',
  'HTTP GET: GitHub addon changelog', 'HTTP GET: GitHub releases', 'Code: find blog post', 'HTTP GET: HA blog post',
  'HTTP GET: GitHub repo meta', 'HTTP GET: GitHub search issues', 'Merge: repo branches', 'Code: build signals',
  'Loop: per row', 'AI: verdict agent'];

function rowToLoop({ entity = haState(), info = addonInfo() } = {}) {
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

function row({ telegram = [{ ok: true, result: { message_id: 41 } }], agent = [agentOutput(verdict())] } = {}) {
  const calls = [];
  const pins = {
    'AI: verdict agent': () => { calls.push('model'); return agent; },
    'Telegram: send verdict': () => { calls.push('send'); return telegram; },
    'Table: write verdict': (items) => { calls.push(`write ${items[0].Status}`); return [{ id: items[0]._rowId || 2946 }]; },
    'Table: log verdict': () => { calls.push('log'); return [{ id: 1 }]; },
  };
  return runFlow({ workflow: WF, start: 'Loop: per row', input: [loopRow()], pins, now: NOW }).then(r => ({ ...r, calls }));
}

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

test('a model that gave no answer: the row is still sent and logged, the run ends green', async () => {
  const r = await row({ agent: { outputs: [[], [{ error: 'Overloaded' }]] } });
  assert.equal(r.failed, null);
  assert.ok(r.calls.includes('send'));
  assert.ok(r.calls.includes('log'));
  // An invalid verdict is not written to the row: IF: verdict obtained goes back to the loop.
  assert.ok(!r.calls.some(c => c.startsWith('write ')));
  assert.ok(r.ran('Skip: all sent'));
});
