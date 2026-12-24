'use strict';
// Code: check alerts — the installed Home Assistant Core against the feed of alerts.home-assistant.io (issue #12).
// alerts.json is the feed as served on 24.12.2026; its first entry is the orjson alert, fixed in Core 2026.12.2.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { runCode } = require('../n8n-code-harness');
const { WF, httpError } = require('./fixtures');

const FEED = fs.readFileSync(path.join(__dirname, 'alerts.json'), 'utf8');
const EVENING = '2026-12-11T20:30:00.000Z';   // the first run after the alert was published
const UNKNOWN = '⚠️ <b>Home Assistant security alerts could not be checked today</b>\n';

const check = ({ version = '2026.12.1', components = ['mqtt'], feed = FEED, config, answer, now = EVENING } = {}) => runCode({
  workflow: WF, node: 'Code: check alerts', now,
  input: [answer || { data: typeof feed === 'string' ? feed : JSON.stringify(feed) }],
  refs: { 'HTTP GET: HA config': [config || { version, components }],
    'HTTP GET: HA alerts': [answer || { data: typeof feed === 'string' ? feed : JSON.stringify(feed) }] },
});
const entry = (over = {}) => ({ id: 'x', title: 'Example security vulnerability', created: '2026-12-11T00:00:00.000Z',
  integrations: [{ package: 'hikvision' }], alert_url: 'https://alerts.home-assistant.io/alerts/x/', ...over });

test('Core 2026.12.1 and the orjson alert: one message on the evening it was published', async () => {
  const { items } = await check();
  assert.equal(items.length, 1);
  assert.equal(items[0].state, 'active');
  assert.deepEqual(items[0].alerts, [{ title: 'Update Home Assistant Core to address orjson vulnerabilities', security: true,
    fixed: '2026.12.2', integrations: [], url: 'https://alerts.home-assistant.io/alerts/orjson/' }]);
  assert.equal(items[0].text, '🔴 <b>Security alert for Home Assistant 2026.12.1</b>\n'
    + 'Update Home Assistant Core to address orjson vulnerabilities\n'
    + 'Fixed in 2026.12.2 · <a href="https://alerts.home-assistant.io/alerts/orjson/">details</a>');
});

test('it repeats every evening while the installed version is affected, an older minor too', async () => {
  for (const now of ['2026-12-12T20:30:00.000Z', '2026-12-13T20:30:00.000Z', '2026-12-24T20:30:00.000Z']) {
    assert.equal((await check({ now })).items.length, 1, now);
    assert.equal((await check({ now, version: '2026.9.4' })).items.length, 1, now);
  }
});

test('the fixed version, or a later one whose notes do not name the fix: silence', async () => {
  for (const version of ['2026.12.2', '2026.12.3', '2027.1.0']) {
    const { items, logs } = await check({ version });
    assert.deepEqual(items, [], version);
    assert.ok(logs.some(l => /^Check alerts: none of \d+ for /.test(l)), logs.join('\n'));
  }
});

test('an integration alert counts only when it is about security and the integration is loaded', async () => {
  const version = '2026.12.3';
  // the real feed: a shut-down cloud service of a loaded integration is no security alert
  assert.deepEqual((await check({ version, components: ['neato', 'fitbit', 'devolo_home_control'] })).items, []);
  const feed = [entry({ homeassistant: { affected_from_version: '2026.1.0', resolved_in_version: '2026.12.4' } })];
  assert.deepEqual((await check({ version, feed })).items, []);
  for (const components of [['hikvision'], ['hikvision.binary_sensor']]) {
    const { items } = await check({ version, feed, components });
    assert.equal(items.length, 1);
    assert.match(items[0].text, /\nIntegration: hikvision\nFixed in 2026\.12\.4 · /);
  }
  assert.deepEqual((await check({ version: '2025.12.0', feed, components: ['hikvision'] })).items, [], 'before the affected versions');
});

test('no fixed version: the first two evenings, then once a week', async () => {
  const sent = [];
  for (let day = 0; day < 16; day++) {
    const now = new Date(Date.parse('2026-12-11T20:30:00.000Z') + day * 86400000).toISOString();
    const { items } = await check({ feed: [entry()], components: ['hikvision'], now });
    if (items.length) sent.push(day);
    if (items.length) assert.match(items[0].text, /\nNo fixed version named · /);
  }
  assert.deepEqual(sent, [0, 1, 7, 14]);
  assert.equal((await check({ feed: [entry({ created: 'soon' })], components: ['hikvision'] })).items.length, 1, 'no usable date: said, not dropped');
});

test('a Supervisor alert stays out: the Supervisor updates itself', async () => {
  const feed = [entry({ title: 'Supervisor Security Disclosure', integrations: [{ package: 'hassio' }],
    supervisor: { resolved_in_version: '2023.03.1' } })];
  assert.deepEqual((await check({ feed, components: ['hassio'] })).items, []);
});

test('a Core alert that is not about security is called an alert', async () => {
  const feed = [entry({ title: 'Database upgrade fails', integrations: [{ package: 'homeassistant' }],
    homeassistant: { resolved_in_version: '2026.12.2' } })];
  assert.match((await check({ feed })).items[0].text, /^🔴 <b>Alert for Home Assistant 2026\.12\.1<\/b>\n/);
});

// Never taken for "no alert": the message names the cause and what to do about it.
test('no answer: the message says it can be temporary and where to look', async () => {
  const feed = /^No answer from alerts\.home-assistant\.io: .*\n\nThis can be temporary\. If it comes again tomorrow, check the internet access of n8n and the address in HTTP GET: HA alerts in HASS Updates 2 · AI verdict\.$/;
  const version = /^Home Assistant did not tell its version: .*\n\nThis can be temporary\. If it comes again tomorrow, check HTTP GET: HA config in HASS Updates 2 · AI verdict\.$/;
  const cases = [
    [{ answer: httpError('getaddrinfo ENOTFOUND alerts.home-assistant.io') }, feed, /ENOTFOUND/],
    [{ answer: {} }, feed, /no data/],
    [{ feed: ' ' }, feed, /no data/],
    [{ config: httpError('connect ECONNREFUSED') }, version, /ECONNREFUSED/],
    [{ config: { version: '2026.12.3' } }, version, /no data/],
  ];
  for (const [input, text, why] of cases) {
    const { items } = await check(input);
    assert.equal(items.length, 1, String(why));
    assert.deepEqual([items[0].state, items[0].cause], ['unknown', 'no_answer']);
    assert.ok(items[0].text.startsWith(UNKNOWN));
    assert.match(items[0].text.slice(UNKNOWN.length), text);
    assert.match(items[0].text, why);
  }
});

test('the format of the feed changed: the message says so and which node needs the fix', async () => {
  const real = JSON.parse(FEED);
  const renamed = real.map(({ integrations, ...rest }) => ({ ...rest, components: integrations }));
  const flat = real.map(e => ({ ...e, integrations: e.integrations.map(i => i.package) }));
  const cases = [
    ['<!DOCTYPE html><title>Moved</title>', 'it is no longer a JSON list'],
    [{ alerts: real }, 'it is no longer a JSON list'],
    [[], 'the list is empty'],
    [renamed, 'no entry names an integration'],
    [flat, 'no entry names an integration'],
    [[null, 7, {}], 'no entry names an integration'],
  ];
  for (const [feed, why] of cases) {
    const { items } = await check({ feed });
    assert.deepEqual([items[0].state, items[0].cause], ['unknown', 'format'], why);
    assert.equal(items[0].text, `${UNKNOWN}The format of alerts.home-assistant.io changed: ${why}.\n\n`
      + 'This needs a fix: HASS Updates 2 · AI verdict → Code: check alerts. Until then no security alert is reported here; '
      + 'read them at https://alerts.home-assistant.io');
  }
  // one good entry is enough: the others are judged as before
  assert.deepEqual((await check({ version: '2026.12.3', feed: [...renamed.slice(1), real[0]] })).items, []);
});

test('broken entries do not hide a good one; texts are escaped, other links dropped, a long list is cut', async () => {
  const core = (i, over = {}) => entry({ id: `c${i}`, title: `Security <b> & "${i}"`, integrations: [{ package: 'homeassistant' }],
    homeassistant: { resolved_in_version: '2026.12.2' }, alert_url: 'javascript:alert(1)', ...over });
  const { items } = await check({ feed: [null, 7, {}, { integrations: 'x' }, { title: 'y', integrations: [null] }, core(1)] });
  assert.equal(items[0].alerts.length, 1);
  assert.match(items[0].text, /\nSecurity &lt;b&gt; &amp; &quot;1&quot;\nFixed in 2026\.12\.2$/);
  const many = (await check({ feed: [1, 2, 3, 4, 5, 6, 7].map(i => core(i, { title: 'x'.repeat(5000) })) })).items[0];
  assert.match(many.text, /\n… and 2 more$/);
  assert.ok(many.text.length < 4096);
});
