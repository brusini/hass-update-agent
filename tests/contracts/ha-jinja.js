'use strict';
// Renders Home Assistant templates with Jinja2 through ha-template.py, for the tests of the HA package and of the
// templates the workflows send to HA. Needs python with jinja2; CI installs it and sets HASS_REQUIRE_JINJA, so the
// tests that use it cannot skip there.
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');

const RENDER = path.join(__dirname, 'ha-template.py');

// On Windows `python3` is often the Microsoft Store stub, which can hang instead of failing: ask `python` and `py` there.
const CANDIDATES = process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python'];
const PYTHON = CANDIDATES.find(p => spawnSync(p, ['-c', 'import jinja2'],
  { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] }).status === 0);
const skip = PYTHON ? false : 'python with jinja2 is not installed';
if (!PYTHON && process.env.HASS_REQUIRE_JINJA) throw new Error('HASS_REQUIRE_JINJA is set, but python with jinja2 is missing');

/** The input of ha-template.py (its docstring) → { step name: rendered text }. */
function render(input) {
  const r = spawnSync(PYTHON, [RENDER], { input: JSON.stringify(input), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

module.exports = { render, skip };
