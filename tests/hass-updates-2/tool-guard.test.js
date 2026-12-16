'use strict';
// The query expression of the two GitHub search tools: a search must stay inside one repository. The repo:
// qualifier is taken out of the model's query and the rest is grouped in parentheses, so a plain OR in it stays
// inside the repository (history.md §8 item 36, run 3143); the model's own parentheses are dropped first, so none
// can close that group (§8 item 95). A query without a qualifier is pinned to an empty repository.
// The expression is evaluated here as plain JavaScript with a stub $fromAI; whether n8n's expression engine accepts
// it is confirmed only by a live agent run.
const test = require('node:test');
const assert = require('node:assert/strict');
const { WF } = require('./fixtures');

const TOOLS = ['github_search_issues', 'github_search_upstream'];
const MISSING = 'is:issue repo:hass-updates-agent/repo-qualifier-missing';

function queryFor(tool, modelQuery, workflow = WF) {
  const node = workflow.nodes.find(n => n.name === tool);
  const q = node.parameters.queryParameters.parameters.find(p => p.name === 'q').value;
  const m = q.match(/^=\{\{([\s\S]*)\}\}$/);
  assert.ok(m, `${tool}: q is an expression`);
  // eslint-disable-next-line no-new-func
  return new Function('$fromAI', `return (${m[1]});`)((key, description, type) => {
    assert.equal(key, 'query');
    assert.equal(type, 'string');
    assert.ok(description.length > 20);
    return modelQuery;
  });
}

test('the repository qualifier scopes the whole query, the rest is grouped', () => {
  for (const tool of TOOLS) {
    assert.equal(queryFor(tool, 'repo:Koenkk/zigbee2mqtt "2.14.1" regression'),
      'is:issue repo:Koenkk/zigbee2mqtt ("2.14.1" regression)', tool);
    assert.equal(queryFor(tool, '"2026.7" repo:home-assistant/core mqtt'),
      'is:issue repo:home-assistant/core ("2026.7" mqtt)', tool);
    assert.equal(queryFor(tool, 'repo:home-assistant/core'), 'is:issue repo:home-assistant/core', tool);
  }
});

test('run 3143: an OR no longer escapes the repository', () => {
  const run = require('./replay-nginx-proxy-manager');
  assert.equal(queryFor('github_search_issues', run.QUERIES[3]),
    'is:issue repo:hassio-addons/app-nginx-proxy-manager ("v3.0.0" OR "3.0.0" release)');
  assert.equal(queryFor('github_search_issues', run.QUERIES[4]),
    'is:issue repo:hassio-addons/app-nginx-proxy-manager ("v4.0.0" OR "4.0.0")');
});

test('only the first repository counts; further repo: qualifiers are dropped', () => {
  for (const tool of TOOLS) {
    assert.equal(queryFor(tool, 'repo:a/b crash repo:c/d OR x'), 'is:issue repo:a/b (crash OR x)', tool);
  }
});

// §8 item 95: with the parentheses kept, the first query went out as `is:issue repo:X (a) OR (b)` and searched all
// of GitHub, the second as `… (a) OR (repo:Y b)` and searched Y too (GitHub search with a token, 15.12).
test('a parenthesis cannot close the group: the search stays in the first repository', () => {
  for (const tool of TOOLS) {
    assert.equal(queryFor(tool, 'repo:a/b crash) OR (mqtt'), 'is:issue repo:a/b (crash OR mqtt)', tool);
    assert.equal(queryFor(tool, 'repo:a/b crash) OR (repo:c/d mqtt'), 'is:issue repo:a/b (crash OR mqtt)', tool);
    assert.equal(queryFor(tool, '(repo:a/b crash) OR (repo:c/d mqtt)'), 'is:issue repo:a/b (crash OR mqtt)', tool);
    assert.equal(queryFor(tool, 'repo:a/b (mqtt OR zha) "2026.12"'), 'is:issue repo:a/b (mqtt OR zha "2026.12")', tool);
    assert.equal(queryFor(tool, 'repo:a/b ()'), 'is:issue repo:a/b', tool);
    assert.equal(queryFor(tool, '(crash) OR (mqtt)'), `${MISSING} (crash OR mqtt)`, tool);
  }
});

// Without its parentheses `mqtt OR zha "2026.7"` reads as `mqtt OR (zha "2026.7")`: 5315 issues of home-assistant/core
// instead of 112 (PR #1 review, finding 6), so the descriptions ask for one search per alternative.
test('the tool descriptions say that parentheses are dropped and how OR binds', () => {
  for (const tool of TOOLS) {
    const node = WF.nodes.find(n => n.name === tool);
    assert.match(node.parameters.toolDescription, /Parentheses are dropped/, tool);
    assert.match(node.parameters.toolDescription, /AND binds tighter than OR/, tool);
    assert.match(node.parameters.toolDescription, /one search per alternative/, tool);
  }
});

test('a query without a repo: qualifier is pinned to an empty repository', () => {
  for (const tool of TOOLS) {
    for (const bad of ['mqtt breaking change', 'repo: mqtt', 'myrepo:home-assistant/core x', 'repo:core']) {
      assert.equal(queryFor(tool, bad), `${MISSING} (${bad})`, `${tool}: ${bad}`);
    }
    assert.equal(queryFor(tool, ''), MISSING, `${tool}: empty`);
    assert.equal(queryFor(tool, undefined), `${MISSING} (undefined)`, `${tool}: undefined`);
  }
});
