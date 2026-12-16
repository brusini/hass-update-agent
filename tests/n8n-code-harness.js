'use strict';
// Runs the jsCode of an n8n Code node outside n8n, against fixture data.
//
// The code is read from the exported workflow in workflows/, so a test always exercises what is in git.
// Emulated Code node API — only what the workflows of this repo use:
//   $input.all() / first() / last() / item      $json (per-item mode)
//   $('<node>').item / first() / last() / all()  $('<node>').params (node parameters from the workflow)
//   $execution.id / mode / customData            console.log (captured)
//   $workflow.id / name / active (from the export; a stand-in id when the export has none)
//   $getWorkflowStaticData('global')             $env
//   $runIndex (the node's run number, 0-based)
//   this.helpers.httpRequest(options) — answered by the `http` option, a function of the options
//   $now: year, month, day, hour, minute, zoneName in `timezone` (default Europe/Berlin) —
//   the fields of n8n's Luxon DateTime the workflows read; n8n gives it the time zone of the instance
// Time is frozen: Date.now() and new Date() return `now`.
//
// Globals: the code runs in its own vm context with the globals n8n's task runner gives a Code node and no others
// (SANDBOX_GLOBALS), so a global that n8n lacks — URL, URLSearchParams, fetch, structuredClone, crypto — throws here
// as it does there. The vm context is no security boundary (tests/README.md).
//
// Pairing: $('<node>').item returns the item with the same index as the current input item. That matches
// the 1:1 chains of these workflows. A node absent from `refs` throws, as n8n does for a node that did not
// run, so code guarded by try/catch takes its fallback path.
//
// Locale: in a workflow that has `Code: pick locale`, a node that reads it gets that node's output for `locale`
// (default en) without listing it in `refs`. The harness builds it from locales/ — local-only locales included —
// so a test can render in a language the build does not ship.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const locales = require('../scripts/build-locales');

const ROOT = path.resolve(__dirname, '..');

// What the task runner adds to the JavaScript built-ins of a Code node (getNativeVariables in
// @n8n/task-runner/dist/js-task-runner/js-task-runner.js, n8n 2.45.3; CLAUDE.md "Code node sandbox has no URL").
const SANDBOX_GLOBALS = {
  Buffer, setTimeout, setInterval, setImmediate, clearTimeout, clearInterval, clearImmediate, btoa, atob,
  TextDecoder, TextDecoderStream, TextEncoder, TextEncoderStream, FormData,
};

function loadWorkflow(file) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'workflows', file), 'utf8'));
}

// The id a workflow has in n8n: the export's, or a stand-in for a public export, which carries none (n8n gives one on
// import).
const workflowId = (workflow) => workflow.id || `test-${workflow.name}`;

function codeNodes(workflow) {
  return workflow.nodes.filter(n => n.type === 'n8n-nodes-base.code');
}

function codeNode(workflow, name) {
  const node = workflow.nodes.find(n => n.name === name);
  if (!node) throw new Error(`Node not found in workflow: ${name}`);
  if (node.type !== 'n8n-nodes-base.code') throw new Error(`Not a Code node: ${name}`);
  return { code: node.parameters.jsCode, mode: node.parameters.mode || 'runOnceForAllItems' };
}

const wrap = (x) => (x && typeof x === 'object' && 'json' in x ? x : { json: x });

// $('<node>'): .params reads the node's parameters from the workflow (static, needs no run data);
// the data accessors throw when the node is absent from refs, as for a node that did not run.
function nodeAccessor(workflow, refs, index) {
  return (name) => {
    const node = workflow.nodes.find(n => n.name === name);
    if (!node) throw new Error(`Referenced node "${name}" does not exist`);
    const data = () => {
      if (!Object.prototype.hasOwnProperty.call(refs, name)) {
        throw new Error(`Referenced node "${name}" has no data`);
      }
      return refs[name].map(wrap);
    };
    return {
      get params() { return JSON.parse(JSON.stringify(node.parameters)); },
      get item() {
        if (index === null) throw new Error(`$('${name}').item needs a per-item context`);
        const items = data();
        if (!items[index]) throw new Error(`No paired item ${index} in "${name}"`);
        return items[index];
      },
      first: () => data()[0],
      last: () => { const items = data(); return items[items.length - 1]; },
      all: () => data(),
    };
  };
}

function frozenDate(nowIso) {
  const fixed = Date.parse(nowIso);
  if (!Number.isFinite(fixed)) throw new Error(`Invalid now: ${nowIso}`);
  return class FrozenDate extends Date {
    constructor(...args) { if (args.length === 0) super(fixed); else super(...args); }
    static now() { return fixed; }
  };
}

// The fields of $now the workflows read, at `nowIso` in `timezone`.
function nowIn(nowIso, timezone) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hourCycle: 'h23', year: 'numeric',
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(Date.parse(nowIso)));
  const get = type => Number(parts.find(p => p.type === type).value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'),
    zoneName: timezone };
}

/**
 * @param {object}   o
 * @param {object}   o.workflow  parsed workflow export
 * @param {string}   o.node      Code node name
 * @param {object[]} [o.input]   input items (plain json or {json})
 * @param {object}   [o.refs]    { 'Node name': [json, ...] } for $('Node name')
 * @param {string}   [o.now]     ISO time for Date
 * @param {object}   [o.execution]  { id, mode } for $execution; mode is 'test' or 'production' as in n8n
 * @param {object}   [o.staticData] workflow static data ('global'); mutated in place, as n8n does
 * @param {object}   [o.customData] execution custom data as { key: string value }; mutated in place
 * @param {object}   [o.env]        $env
 * @param {number}   [o.runIndex]   $runIndex: the node's run number, 0-based (a loop runs it again)
 * @param {string}   [o.locale]     HASS_UPDATES_LOCALE for the output of `Code: pick locale` (see the header)
 * @param {string}   [o.timezone]   the time zone of n8n for $now
 * @param {function} [o.http]       answers this.helpers.httpRequest(options): returns the answer or throws
 * @returns {Promise<{items: object[], logs: string[], staticData: object, customData: object}>} output json items
 *   (JSON round-tripped), log lines, and the static and custom data after the run
 */
async function runCode({
  workflow, node, input = [], refs = {}, now = '2026-09-16T08:30:00.000Z', execution = { id: 'test-execution' },
  staticData = {}, customData = {}, env = {}, runIndex = 0, locale = 'en', timezone = 'Europe/Berlin', http = null,
}) {
  const { code, mode } = codeNode(workflow, node);
  const PICK = locales.NODE;
  if (node !== PICK && !Object.prototype.hasOwnProperty.call(refs, PICK) && workflow.nodes.some(n => n.name === PICK)) {
    refs = { ...refs, [PICK]: await pickLocale(locale) };
  }
  const inputItems = input.map(wrap);
  const logs = [];
  const con = {
    log: (...a) => logs.push(a.join(' ')),
    warn: (...a) => logs.push(a.join(' ')),
    error: (...a) => logs.push(a.join(' ')),
  };
  const DateCtor = frozenDate(now);
  // The task runner puts its RPC helpers on the global object, which is `this` of the code.
  const helpers = {
    httpRequest: async (options) => {
      if (!http) throw new Error('helpers.httpRequest is not emulated: pass `http` to runCode');
      return http(JSON.parse(JSON.stringify(options)));
    },
  };
  const fn = vm.runInContext('(function ($input, $json, $, $execution, console, Date, $getWorkflowStaticData, $env, ' +
    `$runIndex, $now, $workflow) {\nreturn (async () => {\n${code}\n})();\n})`, vm.createContext({ ...SANDBOX_GLOBALS, helpers }));
  const $now = nowIn(now, timezone);
  const $execution = {
    mode: 'test',
    ...execution,
    customData: {
      set: (key, value) => { customData[key] = String(value); },
      get: (key) => customData[key],
      getAll: () => ({ ...customData }),
    },
  };
  const $workflow = { id: workflowId(workflow), name: workflow.name, active: Boolean(workflow.active) };
  const $getWorkflowStaticData = (type) => {
    if (type !== 'global') throw new Error(`Static data type not emulated: ${type}`);
    return staticData;
  };

  const exec = (index) => {
    const $input = {
      all: () => inputItems,
      first: () => inputItems[0],
      last: () => inputItems[inputItems.length - 1],
      get item() {
        if (index === null) throw new Error('$input.item needs a per-item context');
        return inputItems[index];
      },
    };
    const json = index === null ? (inputItems[0] || {}).json : inputItems[index].json;
    return fn($input, json, nodeAccessor(workflow, refs, index), $execution, con, DateCtor, $getWorkflowStaticData, env,
      runIndex, $now, $workflow);
  };

  let out = [];
  if (mode === 'runOnceForEachItem') {
    for (let i = 0; i < inputItems.length; i++) {
      const r = await exec(i);
      if (r === null || r === undefined) continue;
      if (Array.isArray(r)) throw new Error(`${node}: per-item mode must return a single item`);
      out.push(wrap(r));
    }
  } else {
    const r = await exec(null);
    out = (Array.isArray(r) ? r : [r]).filter(x => x !== null && x !== undefined).map(wrap);
  }

  // Objects made inside the vm context have its prototypes; n8n stores static data as JSON, and so does this.
  const saved = JSON.parse(JSON.stringify(staticData));
  for (const key of Object.keys(staticData)) delete staticData[key];
  Object.assign(staticData, saved);
  return { items: JSON.parse(JSON.stringify(out.map(i => i.json))), logs, staticData, customData };
}

// Built once per test process: the catalogue does not change while the tests run.
let localCode;
/** Output items of `Code: pick locale` for `locale`, built from every locale file on this machine. */
async function pickLocale(locale) {
  localCode = localCode || locales.nodeCode(locales.loadCatalog({ includeIgnored: true }));
  const workflow = { nodes: [{ name: locales.NODE, type: 'n8n-nodes-base.code', parameters: { jsCode: localCode } }] };
  const { items } = await runCode({ workflow, node: locales.NODE, input: [{}], env: { HASS_UPDATES_LOCALE: locale } });
  return items;
}

/** The tags of the locale files here beside en, local-only ones too; none where en is the only file, as in CI. */
const otherLocales = () => fs.readdirSync(path.join(ROOT, 'locales'))
  .filter(f => f.endsWith('.json') && f !== 'en.json').map(f => f.slice(0, -'.json'.length)).sort();

module.exports = { loadWorkflow, workflowId, codeNodes, codeNode, runCode, otherLocales };
