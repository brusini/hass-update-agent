'use strict';
// One table of how each workflow treats each HassUpdates status, measured by running the real Code nodes. The status
// lists are repeated in five workflows (WF1 OPEN/BUSY/BLOCKING, the WF2 gate, WF3 DECISIONS, WF4 plan run and its table
// filter, the WF5 audit labels); a change in one of them without the others shows up here (history §8 item 49,
// architecture.md §4).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadWorkflow, runCode } = require('../n8n-code-harness');
const f1 = require('../hass-updates-1/fixtures');
const f2 = require('../hass-updates-2/fixtures');
const f3 = require('../hass-updates-3/fixtures');
const f4 = require('../hass-updates-4/fixtures');
const f5 = require('../hass-updates-5/fixtures');

const WF4 = loadWorkflow('hass-updates-4.json');

// Columns: WF1 blocks a new row of the same pair · WF1 closes the row when HA reports the entity off · WF2 analyses it
// (aged): true with AnalyzedAt 8 days old, 'after 14 d' only with AnalyzedAt 14 days old (history §8 item 60) · WF3 verdict buttons (install / skip / snooze7) act · WF3 «💥 Problem» acts · WF3
// «↩️ Cancel» acts · WF3 «🔄 Reboot» acts · WF4 plan · WF5 audit result label (a status the audit does not know is
// labelled 'unknown').
// The row is an add-on; how the class changes «Install» and the plan is in classes.test.js.
const COLUMNS = ['wf1Blocks', 'wf1Closes', 'wf2Analyses', 'wf3Verdict', 'wf3Problem', 'wf3Cancel', 'wf3Reboot', 'wf4', 'wf5'];
const MATRIX = {
  discovered:          [true,  true,  true,  false, false, false, false, '-',       'open'],
  analyzing:           [true,  true,  false, false, false, false, false, '-',       'open'],
  waiting:             [true,  true,  true,  true,  false, false, false, '-',       'open'],
  awaiting_approval:   [true,  true,  'after 14 d', true,  false, false, false, '-',       'open'],
  approved:            [true,  true,  false, false, false, true,  false, 'install', 'open'],
  installing:          [true,  false, false, false, false, false, false, 'verify',  'open'],
  verifying:           [true,  false, false, false, false, false, false, 'verify',  'open'],
  awaiting_reboot:     [true,  false, false, false, false, false, true,  'verify',  'open'],
  done:                [false, false, false, false, true,  false, false, '-',       'ok'],
  failed:              [false, false, false, false, false, false, false, '-',       'failed'],
  skipped:             [true,  false, false, false, false, false, false, '-',       'skipped'],
  superseded:          [false, false, false, false, false, false, false, '-',       'superseded'],
  resolved_externally: [false, false, false, false, false, false, false, '-',       'installed'],
  skipped_externally:  [false, false, false, false, false, false, false, '-',       'skipped'],
  gone:                [false, false, false, false, false, false, false, '-',       'gone'],
};

const items = r => r.items;

async function wf1(Status) {
  const diff = (cur, row) => runCode({ workflow: f1.WF, node: 'Code: diff rows', input: [cur], refs: { 'Table: get all': [row] },
    now: f1.NOW }).then(items);
  const offered = await diff(f1.current(), f1.tableRow({ Status }));
  const off = await diff(f1.current({ _pending: false, _gone: true, _state: 'off' }), f1.tableRow({ Status }));
  return {
    wf1Blocks: !offered.some(a => a._action === 'insert'),
    wf1Closes: off.some(a => a._rowId === 2958),
  };
}

async function wf2(Status) {
  const gate = (days) => runCode({ workflow: f2.WF, node: 'Code: aging gate', now: f2.NOW,
    input: [f2.row({ Status, AnalyzedAt: f2.daysAgo(days) })] }).then(items).then(out => out.length === 1);
  const week = await gate(8), fortnight = await gate(14);
  return { wf2Analyses: week ? true : (fortnight ? 'after 14 d' : false) };
}

async function wf3(Status) {
  const plan = action => runCode({ workflow: f3.WF, node: 'Code: plan decision', now: f3.NOW,
    input: [f3.row({ Status })], refs: { 'Code: parse press': [f3.parsed({ action })] } }).then(r => r.items[0]._actionable);
  const verdict = [await plan('install'), await plan('skip'), await plan('snooze7')];
  assert.ok(verdict.every(v => v === verdict[0]), `${Status}: the three verdict buttons disagree ${verdict}`);
  return { wf3Verdict: verdict[0], wf3Problem: await plan('problem'), wf3Cancel: await plan('cancel'),
    wf3Reboot: await plan('reboot') };
}

async function wf4(Status) {
  const [out] = await runCode({ workflow: f4.WF, node: 'Code: plan run', now: f4.NOW,
    input: [f4.row({ Status })] }).then(items);
  return { wf4: out._action === 'idle' ? '-' : out._action };
}

// The Glances row of the tables of 27.09 with the status set; the audit's result label of that case.
async function wf5(Status) {
  const updates = f5.clone(f5.TABLES.updates);
  Object.assign(updates.find(r => r.id === 2958), { Status });
  const [out] = await f5.buildFacts({ updates }).then(items);
  return { wf5: out.facts.cases.C2958.result };
}

test('every workflow treats every status as the table says', async () => {
  const mismatches = [];
  for (const [Status, expected] of Object.entries(MATRIX)) {
    const got = { ...await wf1(Status), ...await wf2(Status), ...await wf3(Status), ...await wf4(Status), ...await wf5(Status) };
    COLUMNS.forEach((c, i) => {
      if (got[c] !== expected[i]) mismatches.push(`${Status}.${c}: expected ${expected[i]}, got ${got[c]}`);
    });
  }
  assert.deepEqual(mismatches, []);
});

test('HASS Updates 4 reads from the table exactly the statuses its plan acts on, and the installs of the last day', () => {
  const conditions = WF4.nodes.find(n => n.name === 'Table: get busy rows').parameters.filters.conditions;
  // The one condition that is not a status: the rows Code: plan run spaces core and OS installs by (history §8 item 72).
  assert.deepEqual(conditions.filter(c => c.keyName !== 'Status'),
    [{ keyName: 'InstalledAt', condition: 'gt', keyValue: '={{ $now.minus({ hours: 24 }).toISO() }}' }]);
  const read = conditions.filter(c => c.keyName === 'Status').map(c => c.keyValue).sort();
  const acted = Object.entries(MATRIX).filter(([, v]) => v[COLUMNS.indexOf('wf4')] !== '-').map(([s]) => s).sort();
  assert.deepEqual(read, acted);
});
