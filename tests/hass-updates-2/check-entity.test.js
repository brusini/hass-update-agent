'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runCode } = require('../n8n-code-harness');
const { WF, row, coreRow, haState, httpError } = require('./fixtures');

const check = (state, tableRow = row()) =>
  runCode({ workflow: WF, node: 'Code: check entity', input: [state], refs: { 'Code: aging gate': [tableRow] } })
    .then(r => r.items[0]);

test('entity still offering the same version is ok and keeps the row', async () => {
  const out = await check(haState());
  assert.equal(out._flow, 'ok');
  assert.equal(out.id, 2946);
  assert.equal(out._haInstalled, '0.22.0');
  assert.equal(out._haLatest, '0.22.2');
});

test('entity off means resolved outside the pipeline', async () => {
  const out = await check(haState({ state: 'off' }));
  assert.equal(out._flow, 'resolved');
  assert.match(out._note, /"off"/);
});

test('unavailable is treated as resolved too — WF2 only skips, WF1 decides', async () => {
  const out = await check(haState({ state: 'unavailable' }));
  assert.equal(out._flow, 'resolved');
});

test('another latest_version means superseded', async () => {
  const out = await check(haState({}, { latest_version: '0.22.3' }));
  assert.equal(out._flow, 'superseded');
  assert.match(out._note, /0\.22\.3.*0\.22\.2/);
});

test('missing latest_version does not block the analysis', async () => {
  const out = await check(haState({}, { latest_version: undefined }));
  assert.equal(out._flow, 'ok');
});

test('unusable body is an error', async () => {
  const out = await check(httpError());
  assert.equal(out._flow, 'error');
  assert.equal(out._haState, null);
});

test('release URL comes from HA, falling back to the row', async () => {
  const fromHa = await check(haState({}, { release_url: 'https://github.com/x/y/releases/tag/1' }));
  assert.equal(fromHa._releaseUrl, 'https://github.com/x/y/releases/tag/1');
  const core = coreRow();
  const fromRow = await check(haState({ entity_id: core.EntityId }, { latest_version: core.TargetVersion }), core);
  assert.equal(fromRow._releaseUrl, core.ReleaseUrl);
});
