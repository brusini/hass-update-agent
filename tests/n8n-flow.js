'use strict';
// Runs a workflow export from one node onwards, outside n8n, to test what lies between the nodes: the conditions of IF
// and Switch, the connections, and which branch runs first.
//
// - Code nodes run through the harness (n8n-code-harness.js), with $('<node>') answered by the nodes that ran before.
// - IF and Switch are evaluated from their conditions in the export: the operators these workflows use.
// - No Op passes its items on; Stop and Error ends the run with its message, as a failed run.
// - Split in Batches (Loop) sends batches to its loop output until the items come back, then everything to done. A batch
//   whose branch brings nothing back ends the loop there, as in n8n: no further batch, and done does not fire.
// - Merge passes on what reaches it: in these workflows its inputs are the exclusive branches of an IF.
// - Every other node (HTTP, Data Table, Telegram, the AI nodes) answers from `pins`, as a pinned node does in a test run
//   of n8n: an array of items, or a function (items, run) → items. A node without a pin stops the run with an error, so
//   a test names every outside call it expects. A pin replaces a Code node too, such as one that calls HTTP itself.
//   `run.param(node, path)` evaluates an expression parameter of a pinned node, which n8n would not evaluate either.
// Node settings that change the flow are honoured: alwaysOutputData, executeOnce.
//
// Order: n8n's execution order v1 runs one branch to its end before the next, and the branches of one output top to
// bottom by canvas position (CLAUDE.md, "Several connections from one output").
const { runCode, workflowId } = require('./n8n-code-harness');

const CODE = 'n8n-nodes-base.code';
const IF = 'n8n-nodes-base.if';
const SWITCH = 'n8n-nodes-base.switch';
const NOOP = 'n8n-nodes-base.noOp';
const FAIL = 'n8n-nodes-base.stopAndError';
const LOOP = 'n8n-nodes-base.splitInBatches';
const MERGE = 'n8n-nodes-base.merge';
const STICKY = 'n8n-nodes-base.stickyNote';

const wrap = (x) => (x && typeof x === 'object' && 'json' in x ? x : { json: x });

// An n8n expression evaluated with $json and $('<node>') of this run: "={{ … }}" gives its value, a template such as
// "=https://host/{{ … }}/path" the text with each {{ … }} filled in. A plain value stays as it is.
function evaluate(value, json, run) {
  if (typeof value !== 'string' || !value.startsWith('=')) return value;
  const $ = (name) => {
    const items = run.output(name);
    return { first: () => items[0], last: () => items[items.length - 1], all: () => items, item: items[0] };
  };
  const js = (code) => new Function('$json', '$', '$env', '$execution', '$workflow', `return (${code});`)(json, $,
    run.env, { id: 'test-execution', mode: 'test' }, run.workflow);
  const whole = /^=\{\{([\s\S]*)\}\}$/.exec(value.trim());
  if (whole && !whole[1].includes('{{')) return js(whole[1]);
  return value.slice(1).replace(/\{\{([\s\S]*?)\}\}/g, (_, code) => String(js(code)));
}

// One condition of an IF or Switch (version 2+ filter), with n8n's loose or strict type validation.
function holds(c, json, run, loose) {
  const left = evaluate(c.leftValue, json, run);
  const right = evaluate(c.rightValue, json, run);
  const { type, operation } = c.operator;
  if (type === 'boolean') {
    const b = loose ? (left === true || left === 'true' || left === 1) : left === true;
    if (!loose && typeof left !== 'boolean' && left !== undefined && left !== null) throw new Error(`not a boolean: ${JSON.stringify(left)}`);
    if (operation === 'true') return b;
    if (operation === 'false') return !b && (loose || left === false);
  }
  if (type === 'string') {
    const s = left === undefined || left === null ? '' : String(left);
    if (operation === 'equals') return s === String(right);
    if (operation === 'notEquals') return s !== String(right);
    if (operation === 'notEmpty') return s.length > 0;
    if (operation === 'empty') return s.length === 0;
  }
  throw new Error(`operator not supported here: ${type}.${operation}`);
}
function filterHolds(f, json, run) {
  const loose = (f.options && f.options.typeValidation) === 'loose';
  const results = f.conditions.map(c => holds(c, json, run, loose));
  return f.combinator === 'or' ? results.some(Boolean) : results.every(Boolean);
}

/**
 * @param {object} o
 * @param {object} o.workflow   parsed export
 * @param {string} o.start      the node to start at
 * @param {object[]} [o.input]  its input items
 * @param {object} [o.pins]     { 'Node name': items | (items, run) => items }
 * @param {object} [o.before]   output of nodes that ran before `start`: { 'Node name': [json, …] }
 * @param {string[]} [o.stop]   nodes after which the run does not go on
 * @param {object} [o.env]      $env of the Code nodes and expressions
 * @param {string} [o.now]      the frozen time of the Code nodes
 * @param {object} [o.staticData]  the workflow static data the Code nodes share (changed in place)
 * @param {object} [o.customData]  $execution.customData, which the Code nodes of one run share (changed in place)
 * @param {function} [o.http]   answers this.helpers.httpRequest of the Code nodes, as in runCode
 * @returns {Promise<{order: string[], ran: (name) => boolean, output: (name) => object[], failed: string|null, logs: string[]}>}
 */
async function runFlow({ workflow, start, input = [{}], pins = {}, before = {}, stop = [], env = {}, now,
  staticData = {}, customData = {}, http = null }) {
  const byName = new Map(workflow.nodes.map(n => [n.name, n]));
  const outputs = new Map(Object.entries(before).map(([k, v]) => [k, v.map(wrap)]));
  const runs = new Map();
  const order = [];
  const logs = [];
  let failed = null;
  const run = {
    env,
    workflow: { id: workflowId(workflow), name: workflow.name, active: Boolean(workflow.active) },
    output: (name) => {
      if (!outputs.has(name)) throw new Error(`Referenced node "${name}" has no data`);
      return outputs.get(name);
    },
    // An expression parameter of a node, such as the JSON body of a pinned HTTP Request, for the item `json`.
    param: (name, key, json = {}) => evaluate(byName.get(name).parameters[key], json, run),
  };
  const loops = new Map();   // Loop node → { returned: items }

  const targets = (name, index) => {
    const conns = ((workflow.connections[name] || {}).main || [])[index] || [];
    return conns.map(c => c.node)
      .sort((a, b) => byName.get(a).position[1] - byName.get(b).position[1] || byName.get(a).position[0] - byName.get(b).position[0]);
  };

  async function execute(name, items) {
    if (failed) return;
    const node = byName.get(name);
    if (!node) throw new Error(`no node ${name}`);
    if (node.type === LOOP && loops.has(name)) {   // a batch came back to its loop
      loops.get(name).returned.push(...items);
      return;
    }
    const runIndex = runs.get(name) || 0;
    runs.set(name, runIndex + 1);
    order.push(name);
    let inItems = items.map(wrap);
    if (node.executeOnce) inItems = inItems.slice(0, 1);

    let outs;   // array per output index
    const pinned = Object.prototype.hasOwnProperty.call(pins, name) && ![IF, SWITCH, LOOP].includes(node.type);
    if (pinned) {
      const pin = pins[name];
      const got = typeof pin === 'function' ? pin(inItems.map(i => i.json), run) : pin;
      // { outputs: [[…], […]] } answers on several outputs, such as the error output of a node that continues on error.
      outs = Array.isArray(got) ? [got.map(wrap)] : got.outputs.map(o => o.map(wrap));
      // An answer with `error` is a failed call. As in n8n: without "continue" in its settings the node fails the run;
      // with continueRegularOutput the error is an item of the output; with continueErrorOutput it leaves on the
      // error output, after the regular ones.
      const errors = outs.flat().filter(i => i.json && i.json.error !== undefined);
      const onError = node.onError || 'stopWorkflow';
      if ((errors.length || outs.length > 1) && onError === 'stopWorkflow') {
        throw new Error(`${name} failed and stops the run: ${JSON.stringify((errors[0] || {}).json || 'error output').slice(0, 200)}`);
      }
      if (outs.length > 1 && onError !== 'continueErrorOutput') {
        throw new Error(`${name}: the pin answers on the error output, but the node does not continue there`);
      }
      if (onError === 'continueErrorOutput' && outs.length === 1 && errors.length) {
        outs = [outs[0].filter(i => !errors.includes(i)), errors];
      }
    } else if (node.type === CODE) {
      const refs = Object.fromEntries([...outputs].map(([k, v]) => [k, v.map(i => i.json)]));
      try {
        const r = await runCode({ workflow, node: name, input: inItems.map(i => i.json), refs, env, runIndex,
          staticData, customData, http, ...(now ? { now } : {}) });
        logs.push(...r.logs.map(l => `${name}: ${l}`));
        outs = [r.items.map(wrap)];
      } catch (e) {
        // A Code node that continues on error passes the error on as an item, as n8n does.
        if (!/^continue/.test(node.onError || '')) throw e;
        outs = [[{ json: { error: e.message } }]];
      }
    } else if (node.type === IF) {
      const yes = [], no = [];
      for (const it of inItems) (filterHolds(node.parameters.conditions, it.json, run) ? yes : no).push(it);
      outs = [yes, no];
    } else if (node.type === SWITCH) {
      const rules = node.parameters.rules.values;
      const fallback = (node.parameters.options || {}).fallbackOutput;
      outs = rules.map(() => []);
      if (fallback === 'extra') outs.push([]);
      for (const it of inItems) {
        const hit = rules.findIndex(r => filterHolds(r.conditions, it.json, run));
        if (hit >= 0) outs[hit].push(it);
        else if (fallback === 'extra') outs[rules.length].push(it);
      }
    } else if (node.type === NOOP || node.type === MERGE) {
      outs = [inItems];
    } else if (node.type === FAIL) {
      failed = `${name}: ${evaluate(node.parameters.errorMessage, (inItems[0] || {}).json || {}, run)}`;
      outputs.set(name, inItems);
      return;
    } else if (node.type === LOOP) {
      const size = (node.parameters.batchSize) || 1;
      const state = { returned: [] };
      loops.set(name, state);
      outputs.set(name, []);
      // n8n runs the loop node again only when items reach its input; a branch that ends without them ends the loop.
      let broken = false;
      for (let i = 0; i < inItems.length && !failed && !broken; i += size) {
        const batch = inItems.slice(i, i + size);
        const back = state.returned.length;
        outputs.set(name, batch);
        for (const t of targets(name, 1)) await execute(t, batch);
        broken = state.returned.length === back;
      }
      loops.delete(name);
      outputs.set(name, state.returned);
      if (!failed && !broken && !stop.includes(name)) for (const t of targets(name, 0)) await execute(t, state.returned);
      return;
    } else {
      throw new Error(`no pin for ${name} (${node.type})`);
    }

    if (node.alwaysOutputData && outs[0].length === 0) outs[0] = [{ json: {} }];
    outputs.set(name, outs.flat());
    if (node.type === IF || node.type === SWITCH) outputs.set(name, inItems);
    if (stop.includes(name)) return;
    for (let o = 0; o < outs.length; o++) {
      if (!outs[o].length) continue;
      for (const t of targets(name, o)) await execute(t, outs[o]);
    }
  }

  await execute(start, input);
  return {
    order,
    failed,
    logs,
    ran: (name) => order.includes(name),
    output: (name) => (outputs.get(name) || []).map(i => i.json),
  };
}

module.exports = { runFlow, evaluate };
