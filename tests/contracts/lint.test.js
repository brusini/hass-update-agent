'use strict';
// Static checks of the exports that unit tests of single Code nodes cannot see: node references, expression syntax,
// the HassUpdates write nodes, Switch rules against the emitted actions, raw template braces and secrets
// (history §8 item 49; CLAUDE.md working rule 6 and "No secrets in node parameters").
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadWorkflow } = require('../n8n-code-harness');

const FILES = ['hass-updates-0.json', 'hass-updates-1.json', 'hass-updates-2.json', 'hass-updates-3.json', 'hass-updates-4.json', 'hass-updates-5.json'];
const HASS = FILES.map(f => loadWorkflow(f));
const byFile = f => HASS[FILES.indexOf(f)];
const HASS_UPDATES_TABLE = 'HassUpdates';

// Every string inside a node's parameters, with its path.
function* strings(v, at = []) {
  if (typeof v === 'string') yield [at.join('.'), v];
  else if (Array.isArray(v)) for (let i = 0; i < v.length; i++) yield* strings(v[i], [...at, i]);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) yield* strings(x, [...at, k]);
}
const where = (wf, n, p) => `${wf.name} → ${n.name} → ${p}`;

test('every $(\'<node>\') reference points to a node of the same workflow', () => {
  const missing = [];
  for (const wf of HASS) {
    const names = new Set(wf.nodes.map(n => n.name));
    for (const n of wf.nodes) {
      for (const [p, s] of strings(n.parameters)) {
        for (const m of s.matchAll(/\$\((['"])(.+?)\1\)/g)) {
          if (!names.has(m[2])) missing.push(`${where(wf, n, p)}: $('${m[2]}')`);
        }
      }
    }
  }
  assert.deepEqual(missing, []);
});

// n8n expressions: "=" then text with {{ … }} segments; each segment is JavaScript. A segment may itself contain "}}",
// so the end is the first "}}" after which the code compiles.
function segments(expr) {
  const out = [];
  let i = 0;
  while ((i = expr.indexOf('{{', i)) !== -1) {
    let end = expr.indexOf('}}', i + 2);
    let ok = false;
    while (end !== -1) {
      const code = expr.slice(i + 2, end);
      try { new Function(`return (${code});`); out.push(code); ok = true; break; } catch (e) { end = expr.indexOf('}}', end + 1); }
    }
    if (!ok) { out.push(null); break; }
    i = end + 2;
  }
  return out;
}

test('every expression compiles as JavaScript', () => {
  const broken = [];
  let count = 0;
  for (const wf of HASS) {
    for (const n of wf.nodes) {
      for (const [p, s] of strings(n.parameters)) {
        if (!s.startsWith('=') || !s.includes('{{')) continue;
        for (const code of segments(s)) {
          count++;
          if (code === null) broken.push(where(wf, n, p));
        }
      }
    }
  }
  assert.deepEqual(broken, []);
  assert.ok(count > 100, `only ${count} expression segments found`);
});

test('raw {{ … }} outside an expression only where HA renders it (the two template calls)', () => {
  const allowed = new Set(['HASS Updates 1 · Poll HA → HTTP POST: HA classify entities → jsonBody',
    'HASS Updates 0 · Setup check → HTTP POST: HA setup template → jsonBody']);
  const raw = [];
  for (const wf of HASS) {
    for (const n of wf.nodes) {
      if (n.type === 'n8n-nodes-base.stickyNote' || n.type === 'n8n-nodes-base.code') continue;
      for (const [p, s] of strings(n.parameters)) {
        if (!s.startsWith('=') && s.includes('{{')) raw.push(where(wf, n, p));
      }
    }
  }
  assert.deepEqual(raw.filter(r => !allowed.has(r)), []);
});

// The two template calls carry Jinja for HA in a plain body: n8n sends it as written. Switched to an expression, n8n
// would read {{ … }} as its own JavaScript (and much of the Jinja compiles as JavaScript): accepted that way, with
// this check (history §8 item 25).
test('the two template calls send a plain JSON body with the template, never an expression', () => {
  const calls = [['HASS Updates 1 · Poll HA', 'HTTP POST: HA classify entities'],
    ['HASS Updates 0 · Setup check', 'HTTP POST: HA setup template']];
  for (const [wfName, nodeName] of calls) {
    const wf = HASS.find(w => w.name === wfName);
    const n = wf.nodes.find(x => x.name === nodeName);
    assert.ok(n, `${wfName} → ${nodeName}`);
    assert.equal(n.parameters.specifyBody, 'json', nodeName);
    const body = n.parameters.jsonBody;
    assert.ok(!body.startsWith('='), `${nodeName}: the body is an n8n expression`);
    const parsed = JSON.parse(body);
    assert.deepEqual(Object.keys(parsed), ['template'], nodeName);
    assert.match(parsed.template, /\{\{[\s\S]*\}\}/, `${nodeName}: no Jinja output in the template`);
  }
});

test('every HassUpdates update is compare-and-set on id + the expected Status and maps only its own columns', () => {
  const updates = [];
  let schemaIds = null;
  for (const wf of HASS) {
    for (const n of wf.nodes) {
      const p = n.parameters;
      if (n.type !== 'n8n-nodes-base.dataTable' || !p.dataTableId || p.dataTableId.value !== HASS_UPDATES_TABLE) continue;
      if (p.operation === 'get') continue;
      const at = `${wf.name} → ${n.name}`;
      const ids = p.columns.schema.map(c => c.id);
      if (schemaIds === null) schemaIds = ids;
      assert.deepEqual(ids, schemaIds, `${at}: schema columns differ`);
      if (p.operation !== 'update') continue;   // the insert maps a subset and marks nothing removed
      updates.push(at);
      assert.equal(p.matchType, 'allConditions', at);
      assert.deepEqual(p.filters.conditions, [
        { keyValue: '={{ $json._rowId }}' },                                 // default column id, condition eq
        { keyName: 'Status', keyValue: '={{ $json._expectedStatus }}' },
      ], at);
      const mapped = Object.keys(p.columns.value).sort();
      const kept = p.columns.schema.filter(c => c.removed === false).map(c => c.id).sort();
      assert.deepEqual(mapped, kept, `${at}: mapped columns vs columns not marked removed`);
    }
  }
  assert.equal(schemaIds.length, 28);
  assert.equal(updates.length, 8, updates.join('\n'));
});

// Home Assistant is reached through the Supervisor proxy with the add-on's own token: no HA address, no HA token, no
// HTTPS needed on HA. The logs are the exception — the proxy answers 403 there (probe 27.10): the add-on log of WF4
// and the core log the setup check reads in its place keep HA (local) and take the HA address from
// HASS_UPDATES_HA_URL.
test('HA calls go through the Supervisor proxy; only the log reads use the HA address and token', () => {
  const LOGS = ['HASS Updates 0 · Setup check → HTTP GET: HA core log', 'HASS Updates 4 · Install and verify → HTTP GET: HA addon log'];
  const direct = [], ha = [], proxied = [];
  for (const wf of HASS) {
    for (const n of wf.nodes) {
      const at = `${wf.name} → ${n.name}`;
      const url = String(n.parameters.url || '');
      if (/homeassistant:8123/.test(url)) direct.push(at);
      if (n.credentials && n.credentials.httpBearerAuth && n.credentials.httpBearerAuth.name === 'HA (local)') ha.push(at);
      if (n.type === 'n8n-nodes-base.httpRequest' && url.includes('http://supervisor/')) {
        proxied.push(at);
        assert.deepEqual(n.parameters.headerParameters.parameters.filter(h => h.name === 'Authorization'),
          [{ name: 'Authorization', value: "={{ 'Bearer ' + $env.SUPERVISOR_TOKEN }}" }], at);
        assert.equal(n.credentials, undefined, `${at}: the Supervisor token is the only authentication`);
      }
    }
  }
  assert.deepEqual(direct, LOGS);
  assert.deepEqual(ha, LOGS);
  const BASE = /^=\{\{ \(\$env\.HASS_UPDATES_HA_URL \|\| 'https:\/\/homeassistant:8123'\) \+ '\/api\/hassio\//;
  const url = (file, name) => byFile(file).nodes.find(n => n.name === name).parameters.url;
  assert.match(url('hass-updates-4.json', 'HTTP GET: HA addon log'), new RegExp(BASE.source + "addons\\/'"));
  assert.match(url('hass-updates-0.json', 'HTTP GET: HA core log'), new RegExp(BASE.source + "core\\/logs' \\}\\}$"));
  // 14 HA calls (the host reboot and the core restart of WF3 among them), the 4 hardware info calls of WF2, and the 2
  // of the setup check
  assert.equal(proxied.length, 14 + 4 + 2, proxied.join('\n'));
});

// The task runner gives a Code node the JavaScript built-ins and a few Node globals, not URL, URLSearchParams, fetch,
// structuredClone or crypto (CLAUDE.md "Code node sandbox has no URL"): `new URL()` threw in production and its
// catch hid it (setup check run 7962). The harness runs code in the same sandbox; this catches the paths no test runs.
test('no Code node uses a global the n8n sandbox lacks', () => {
  const ABSENT = /(?<![\w.$])(?:new URL\(|URL\.|URLSearchParams|fetch\(|structuredClone\(|crypto\.)/;
  const used = [];
  for (const file of fs.readdirSync(path.join(__dirname, '..', '..', 'workflows')).filter(f => f.endsWith('.json'))) {
    for (const n of loadWorkflow(file).nodes.filter(x => x.parameters && x.parameters.jsCode)) {
      const code = n.parameters.jsCode.replace(/^\s*\/\/.*$/gm, '');
      if (ABSENT.test(code)) used.push(`${file} → ${n.name}: ${ABSENT.exec(code)[0]}`);
    }
  }
  assert.deepEqual(used, []);
});

// /addons/<slug>/info answers with the add-on options — passwords and tokens of its configuration, for n8n itself
// env_vars_list with every secret — and n8n stores the whole response of an HTTP Request node in the execution
// (setup check run 7962, 27.10). WF2 and WF4 read it in Code: read addon info, which passes on a few fields only.
test('no HTTP Request node asks the Supervisor about an add-on', () => {
  const asking = [];
  for (const wf of HASS) {
    for (const n of wf.nodes) {
      if (/\/addons\/[^/]*(?:\/info|$)|\/addons\/self\b/.test(String(n.parameters.url || ''))) asking.push(`${wf.name} → ${n.name}`);
    }
  }
  assert.deepEqual(asking, []);
});

// Table ids differ on every instance: the nodes name their table, n8n finds it in the project at run time.
test('every Data Table node picks its table by name; no export carries a table or project id', () => {
  const count = {};
  for (const wf of HASS) {
    for (const n of wf.nodes.filter(x => x.type === 'n8n-nodes-base.dataTable')) {
      if (n.parameters.resource === 'table') {   // the setup check creates the tables, by name too
        assert.equal(n.name, `Table: create ${n.parameters.tableName}`);
        continue;
      }
      const t = n.parameters.dataTableId;
      assert.deepEqual(Object.keys(t).sort(), ['__rl', 'mode', 'value'], `${wf.name} → ${n.name}`);
      assert.equal(t.mode, 'name', `${wf.name} → ${n.name}`);
      count[t.value] = (count[t.value] || 0) + 1;
    }
    assert.doesNotMatch(JSON.stringify(wf), /\/(?:projects|datatables)\//, wf.name);
  }
  assert.deepEqual(count, { HassUpdates: 15, HassVerdicts: 2, HassAudits: 2 });
});

test('each Switch routes exactly the _action values its Code node emits', () => {
  const pairs = [
    ['hass-updates-1.json', 'Code: diff rows', 'Switch: route action'],
    ['hass-updates-4.json', 'Code: plan run', 'Switch: route action'],
  ];
  for (const [file, codeName, switchName] of pairs) {
    const wf = byFile(file);
    const code = wf.nodes.find(n => n.name === codeName).parameters.jsCode;
    const emitted = [...new Set([...code.matchAll(/_action: '(\w+)'/g)].map(m => m[1]))].sort();
    const routed = wf.nodes.find(n => n.name === switchName).parameters.rules.values.map(r => r.outputKey).sort();
    assert.deepEqual(routed, emitted, `${wf.name}: ${switchName} vs ${codeName}`);
  }
});

test('no workflow export carries a secret', () => {
  const PATTERNS = [
    ['Telegram bot token', /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/],
    ['GitHub token', /\b(ghp|gho|ghs|ghu)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{22,}/],
    ['Anthropic key', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
    ['JWT (HA long-lived token)', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ];
  const dir = path.join(__dirname, '..', '..', 'workflows');
  const found = [];
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.json'))) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const [what, re] of PATTERNS) if (re.test(text)) found.push(`${f}: ${what}`);
  }
  assert.deepEqual(found, []);
});

test('the update agent follows the time zone of n8n: no workflow pins its own', () => {
  const pinned = ['hass-updates-1.json', 'hass-updates-2.json', 'hass-updates-3.json', 'hass-updates-4.json',
    'hass-updates-5.json'].filter(f => loadWorkflow(f).settings.timezone !== undefined);
  assert.deepEqual(pinned, []);
});
