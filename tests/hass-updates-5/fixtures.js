'use strict';
// Fixtures for HASS Updates 5 · Monthly audit: the verdict log and the update table as read on 27.09.2026
// (hass-tables-2026-09-27.json), the real documents from docs/, and helpers to run the three steps of the audit.

const fs = require('fs');
const path = require('path');
const { loadWorkflow, runCode } = require('../n8n-code-harness');

const WF = loadWorkflow('hass-updates-5.json');
// 1.10 at 22:00 Europe/Berlin (CEST): the first scheduled run.
const NOW = '2026-10-01T20:00:00.000Z';
// HassVerdicts (log) and HassUpdates (updates) as read on 27.09.2026.
const TABLES = JSON.parse(fs.readFileSync(path.join(__dirname, 'hass-tables-2026-09-27.json'), 'utf8'));
const DOCS = path.join(__dirname, '..', '..', 'docs', 'hass-update-agent');
const ARCHITECTURE = fs.readFileSync(path.join(DOCS, 'architecture.md'), 'utf8');
const HISTORY = fs.readFileSync(path.join(DOCS, 'history.md'), 'utf8');

const clone = x => JSON.parse(JSON.stringify(x));

// An earlier HassAudits row.
function audit(over = {}) {
  return {
    id: 1, PeriodFrom: '2026-09-16T11:16:00.000Z', PeriodTo: '2026-09-24T00:00:00.000Z', ExecutionId: '4100',
    ExecutionMode: 'production', Model: 'claude-fable-5-1', Cases: 7, Labelled: 3, Facts: '{}', Findings: '[]',
    Dropped: '[]', ModelAnswer: '{}', ModelError: null, Digest: '…', ...over,
  };
}

// Code: build audit facts. `audits` [] stands for an empty table (Always Output Data gives one empty item).
function buildFacts({ audits = [], log = TABLES.log, updates = TABLES.updates, architecture = ARCHITECTURE,
  history = HISTORY, now = NOW, mode = 'production' } = {}) {
  return runCode({
    workflow: WF, node: 'Code: build audit facts', now, execution: { id: '4200', mode },
    input: audits.length ? audits : [{}],
    refs: {
      'Table: get audits': audits.length ? clone(audits) : [{}],
      'Table: get verdicts': clone(log),
      'Table: get updates': clone(updates),
      'HTTP GET: GitHub architecture doc': [{ data: architecture }],
      'HTTP GET: GitHub history doc': [{ data: history }],
    },
  });
}

// Code: check findings after the model answered `text` (or failed with `error`, or was not called).
function checkFindings(facts, input) {
  return runCode({ workflow: WF, node: 'Code: check findings', now: NOW, input: [input],
    refs: { 'Code: build audit facts': [facts] } });
}

// Code: build digest in `locale`; `i18n` replaces the output of Code: pick locale outright.
function buildDigest(facts, checked, { locale, i18n } = {}) {
  return runCode({ workflow: WF, node: 'Code: build digest', now: NOW, input: [checked], locale,
    refs: { 'Code: build audit facts': [facts], ...(i18n ? { 'Code: pick locale': [{ _i18n: i18n }] } : {}) } });
}

module.exports = { WF, NOW, TABLES, ARCHITECTURE, HISTORY, clone, audit, buildFacts, checkFindings, buildDigest };
