'use strict';
// The message catalogue (locales/*.json) and the generated `Code: pick locale` (scripts/build-locales.js):
// what a translation may contain, that every copy of the node is the build of the shipped locales, and how the node
// picks a language. Rules for translators: locales/README.md.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { runCode, loadWorkflow, otherLocales } = require('../n8n-code-harness');
const locales = require('../../scripts/build-locales');

const ROOT = path.resolve(__dirname, '..', '..');
const ALL = locales.loadCatalog({ includeIgnored: true });   // shipped and local-only
const EN = ALL.en;
const keys = loc => Object.keys(loc).filter(k => k !== '_meta');
const placeholders = s => [...String(s).matchAll(/\{([a-z_][a-z0-9_]*)\}/g)].map(m => m[1]).sort();
const WORKFLOW_FILES = fs.readdirSync(path.join(ROOT, 'workflows')).filter(f => f.endsWith('.json')).sort();
const HASS_FILES = WORKFLOW_FILES.filter(f => f.startsWith('hass-updates-'));

// Runs a `Code: pick locale` built from `catalog` the way n8n runs it.
function pick(catalog, { env = {}, input = [{}] } = {}) {
  const workflow = { nodes: [{ name: locales.NODE, type: 'n8n-nodes-base.code',
    parameters: { jsCode: locales.nodeCode(catalog) } }] };
  return runCode({ workflow, node: locales.NODE, input, env });
}

test('en is complete: every key is a non-empty string, _meta names the language and its quotes', () => {
  for (const k of keys(EN)) assert.ok(typeof EN[k] === 'string' && EN[k].trim(), k);
  assert.equal(EN._meta.language_name, 'English');
  assert.equal(EN._meta.quotes.length, 2);
});

test('locale files are named by canonical BCP 47 tags; keys are lower-case dotted words', () => {
  for (const tag of Object.keys(ALL)) assert.match(tag, /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|\d{3}))?$/, tag);
  for (const k of keys(EN)) assert.match(k, /^[a-z0-9_]+(\.[a-z0-9_]+)+$/, k);
});

test('every locale holds only English keys, with the same placeholders', () => {
  for (const [tag, loc] of Object.entries(ALL)) {
    for (const k of keys(loc)) {
      assert.ok(k in EN, `${tag}: ${k} is not in en`);
      assert.deepEqual(placeholders(loc[k]), placeholders(EN[k]), `${tag}: ${k}`);
    }
    if (loc._meta) {
      assert.match(String(loc._meta.language_name), /^[A-Za-z][A-Za-z ()-]{1,40}$/, `${tag}: _meta.language_name`);
      assert.equal(loc._meta.quotes.length, 2, `${tag}: _meta.quotes`);
    }
  }
});

test('no markup, emoji, line breaks or n8n expression syntax in any text', () => {
  const bad = [];
  for (const [tag, loc] of Object.entries(ALL)) {
    for (const k of keys(loc)) {
      const s = loc[k];
      const rest = s.replace(/\{[a-z_][a-z0-9_]*\}/g, '');
      if (/[<>&\n\r]/.test(s) || /\{\{|\}\}/.test(s) || s.startsWith('=') || /\p{Extended_Pictographic}/u.test(s)
        || /[{}]/.test(rest)) bad.push(`${tag}: ${k}: ${s}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('dist/pick-locale.js is the build of the shipped locales', () => {
  const dist = fs.readFileSync(locales.DIST, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(dist, locales.nodeCode(locales.loadCatalog()), 'run node scripts/build-locales.js');
});

test('every Code: pick locale in workflows/ is dist/pick-locale.js', () => {
  const code = locales.nodeCode(locales.loadCatalog());
  for (const file of WORKFLOW_FILES) {
    for (const n of loadWorkflow(file).nodes.filter(x => x.name === locales.NODE)) {
      assert.equal(n.parameters.jsCode, code, `${file}: paste dist/pick-locale.js into ${locales.NODE}`);
    }
  }
});

test('pick locale: English by default; every input item passes through with _i18n added', async () => {
  const { items, logs } = await pick(ALL, { input: [{ callback_query: { data: '7:install' } }, { n: 2 }] });
  assert.equal(items.length, 2);
  assert.deepEqual(items[0].callback_query, { data: '7:install' });
  assert.equal(items[1].n, 2);
  const i18n = items[0]._i18n;
  assert.equal(i18n.locale, 'en');
  assert.equal(i18n.requested, null);
  assert.equal(i18n.language_name, 'English');
  assert.deepEqual(Object.keys(i18n.strings).sort(), keys(EN).sort());
  assert.deepEqual(logs, ['Locale en (default)']);
});

test('pick locale: a blocked $env falls back to English', async () => {
  const blocked = new Proxy({}, { get() { throw new Error('access to env vars denied'); } });
  const { items } = await pick({ en: EN, de: { 'button.install': 'Installieren' } }, { env: blocked });
  assert.equal(items[0]._i18n.locale, 'en');
  assert.equal(items[0]._i18n.strings['button.install'], 'Install');
});

test('pick locale: the tag is normalised and each key falls back along de-AT → de → en', async () => {
  const catalog = {
    en: EN,
    de: { _meta: { language_name: 'German', quotes: ['„', '“'] }, 'button.install': 'Installieren', 'button.skip': 'Überspringen' },
    'de-AT': { 'button.skip': 'Auslassen' },
  };
  const { items, logs } = await pick(catalog, { env: { HASS_UPDATES_LOCALE: 'de_at' } });
  const { locale, requested, language_name, quotes, strings } = items[0]._i18n;
  assert.deepEqual({ locale, requested, language_name }, { locale: 'de-AT', requested: 'de_at', language_name: 'German' });
  assert.deepEqual(quotes, ['„', '“']);
  assert.equal(strings['button.skip'], 'Auslassen');        // de-AT
  assert.equal(strings['button.install'], 'Installieren'); // de
  assert.equal(strings['button.cancel'], 'Cancel');         // en
  assert.deepEqual(logs, ['Locale de-AT (HASS_UPDATES_LOCALE=de_at)']);
});

test('pick locale: a translation with other placeholders than English is skipped', async () => {
  const { items, logs } = await pick({ en: EN, de: { 'toast.stale': 'Nicht mehr aktuell: {state}' } },
    { env: { HASS_UPDATES_LOCALE: 'de' } });
  assert.equal(items[0]._i18n.strings['toast.stale'], EN['toast.stale']);
  assert.ok(logs.includes('Translations skipped, placeholders differ from en: de:toast.stale'), logs.join('\n'));
});

test('pick locale: a language without a catalogue gets English', async () => {
  for (const value of ['fr', 'xx-YY', '42', ' ']) {
    const { items } = await pick({ en: EN }, { env: { HASS_UPDATES_LOCALE: value } });
    assert.equal(items[0]._i18n.locale, 'en', value);
    assert.equal(items[0]._i18n.language_name, 'English', value);
  }
});

test('the harness hands a consumer the output of Code: pick locale for the requested locale', async () => {
  const workflow = { nodes: [
    { name: locales.NODE, type: 'n8n-nodes-base.code', parameters: { jsCode: fs.readFileSync(locales.DIST, 'utf8') } },
    { name: 'Code: consumer', type: 'n8n-nodes-base.code',
      parameters: { jsCode: "return [{ json: { label: $('Code: pick locale').first().json._i18n.strings['button.install'] } }];" } },
  ] };
  assert.equal((await runCode({ workflow, node: 'Code: consumer' })).items[0].label, 'Install');
  for (const tag of otherLocales().filter(t => ALL[t]['button.install'])) {   // local-only locales too
    assert.equal((await runCode({ workflow, node: 'Code: consumer', locale: tag })).items[0].label,
      ALL[tag]['button.install'], tag);
  }
});

// Keys the workflows use: t('<key>') (plain text) and h('<key>') (HTML-escaped values) in Code nodes,
// strings['<key>'] in expressions of other nodes.
function usedKeys() {
  const used = new Map();
  for (const file of HASS_FILES) {
    for (const n of loadWorkflow(file).nodes) {
      if (n.name === locales.NODE) continue;
      const text = JSON.stringify(n.parameters);
      for (const m of text.matchAll(/\b[th]\(\\?'([a-z0-9_.]+)\\?'|strings\[\\?'([a-z0-9_.]+)\\?'\]/g)) {
        used.set(m[1] || m[2], `${file} → ${n.name}`);
      }
    }
  }
  return used;
}

test('every key the workflows use exists in en', () => {
  const missing = [...usedKeys()].filter(([k]) => !(k in EN)).map(([k, at]) => `${at}: ${k}`);
  assert.deepEqual(missing, []);
});

test('every en key is used by a workflow', () => {
  const used = usedKeys();
  assert.deepEqual(keys(EN).filter(k => !used.has(k)), []);
});

test('no Cyrillic outside comments in the code of the HASS workflows', () => {
  const left = [];
  for (const file of HASS_FILES) {
    for (const n of loadWorkflow(file).nodes) {
      const lines = String(n.parameters.jsCode || '').split('\n');
      lines.forEach((l, i) => { if (/[\u0400-\u04FF]/.test(l) && !/^\s*\/\//.test(l)) left.push(`${file} → ${n.name}:${i + 1}`); });
    }
  }
  assert.deepEqual(left, []);
});
