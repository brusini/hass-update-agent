'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, NOW, row, coreRow, httpError } = require('./fixtures');

const checkInstall = {
  _go: true, _reason: null, _rowId: 2925, _expectedStatus: 'approved', Status: 'installing', InstalledAt: NOW,
  serviceBody: { entity_id: 'update.plex_media_server_update', backup: true },
};

const result = (answer, planRow = row({ _action: 'install' })) => runCode({
  workflow: WF, node: 'Code: install result', input: [answer], now: NOW,
  refs: { 'Code: check install': [{ ...checkInstall, _rowId: planRow.id, _updateClass: planRow.UpdateClass }],
    'Code: plan run': [planRow] },
}).then(r => r.items[0]);

// Error items as probe run 4415 recorded them: a refused connection has a code and no status,
// an HTTP answer has error.status and a message that starts with it.
const REFUSED = { error: { message: 'connect ECONNREFUSED 172.30.32.1:8123', name: 'Error', code: 'ECONNREFUSED' } };
const RESET = { error: { message: 'socket hang up', name: 'Error', code: 'ECONNRESET' } };
const HTTP_500 = { error: { message: '500 - "Backup failed"', name: 'AxiosError', code: 'ERR_BAD_RESPONSE', status: 500 } };

test('HA answered: the row goes to verifying, compare-and-set from installing', async () => {
  const out = await result([]); // the service call answers with the changed states
  assert.equal(out._rowId, 2925);
  assert.equal(out._expectedStatus, 'installing');
  assert.equal(out.Status, 'verifying');
  assert.equal(out.VerifyResult, null);
  assert.equal(out.Error, null);
});

test('the 30 s timeout means the call went out: verifying', async () => {
  for (const e of [httpError('timeout of 30000ms exceeded', 'ECONNABORTED'), httpError('Request timed out'),
    httpError('socket timeout', 'ESOCKETTIMEDOUT')]) {
    const out = await result(e);
    assert.equal(out.Status, 'verifying', e.error.message);
    assert.equal(out.Error, null);
  }
});

test('HA refused the call: failed with the error text', async () => {
  const out = await result(httpError('400 - {"message":"Service update.install not found."}'));
  assert.equal(out.Status, 'failed');
  assert.equal(out.VerifyResult, 'failed');
  assert.match(out.Error, /^update\.install failed: 400/);
});

// History §8 item 40: a core update restarts HA, the connection may drop instead of timing out.
test('core: a dropped or refused connection means the call went out: verifying', async () => {
  for (const e of [RESET, REFUSED, httpError('read EPIPE', 'EPIPE')]) {
    const out = await result(e, coreRow({ _action: 'install' }));
    assert.equal(out.Status, 'verifying', e.error.message);
    assert.equal(out.VerifyResult, null);
    assert.equal(out.Error, null);
  }
});

test('core: an HTTP answer with an error status is still a refusal', async () => {
  for (const e of [HTTP_500, httpError('400 - {"message":"No update available"}')]) {
    const out = await result(e, coreRow({ _action: 'install' }));
    assert.equal(out.Status, 'failed', e.error.message);
    assert.equal(out.VerifyResult, 'failed');
    assert.match(out.Error, /^update\.install failed: \d{3} - /);
  }
});

// The call goes through the Supervisor proxy: a lost connection to Core comes back as its 502, 503 or 504, not as a
// connection error, for every class (history §8 item 86).
test('the gateway statuses of the Supervisor proxy mean a dropped connection: verifying, for every class', async () => {
  const answers = [
    { error: { message: '502 - "502: Bad Gateway"', name: 'AxiosError', code: 'ERR_BAD_RESPONSE', status: 502 } },
    { error: { message: '503 - "Service Unavailable"', name: 'AxiosError', code: 'ERR_BAD_RESPONSE', status: 503 } },
    httpError('504 - "Gateway Timeout"'),
  ];
  for (const e of answers) {
    for (const planRow of [coreRow({ _action: 'install' }), row({ _action: 'install' })]) {
      const out = await result(e, planRow);
      assert.equal(out.Status, 'verifying', e.error.message);
      assert.equal(out.VerifyResult, null);
      assert.equal(out.Error, null);
    }
  }
});

test('an add-on: other HTTP errors stay a refusal', async () => {
  for (const e of [HTTP_500, httpError('500 - "Internal Server Error"'), httpError('401 - "Unauthorized"')]) {
    const out = await result(e);
    assert.equal(out.Status, 'failed', e.error.message);
    assert.match(out.Error, /^update\.install failed: \d{3} - /);
  }
});

test('the words of a timeout in the text of an answer are still that answer: failed, for every class', async () => {
  for (const UpdateClass of ['addon', 'core']) {
    for (const error of [{ message: '500 - {"message":"upstream request timed out"}' },
      { message: 'Bad response', description: 'timeout of the integration', status: 500 }]) {
      const out = await result({ error }, { UpdateClass });
      assert.equal(out.Status, 'failed', `${UpdateClass}: ${error.message}`);
      assert.equal(out.VerifyResult, 'failed');
    }
  }
});

test('an add-on: a dropped or refused connection stays a failure', async () => {
  for (const e of [RESET, REFUSED]) {
    const out = await result(e);
    assert.equal(out.Status, 'failed', e.error.message);
    assert.match(out.Error, /^update\.install failed: /);
  }
});

test('a long error is cut to 500 characters', async () => {
  const out = await result(httpError('500 - ' + 'x'.repeat(900)));
  assert.equal(out.Error.length, 500);
  assert.ok(out.Error.endsWith('…'));
});

// The installed row is the one Code: check install chose, not the first candidate of Code: plan run (history §8
// item 54): a dropped connection of a core install behind an add-on candidate still counts as "went out".
test('the class comes from the row Code: check install chose', async () => {
  const out = await runCode({ workflow: WF, node: 'Code: install result', input: [RESET], now: NOW,
    refs: { 'Code: check install': [{ ...checkInstall, _rowId: 2970, _updateClass: 'core' }],
      'Code: plan run': [row({ _action: 'install' }), coreRow({ _action: 'install' })] } }).then(r => r.items[0]);
  assert.equal(out._rowId, 2970);
  assert.equal(out.Status, 'verifying');
});
