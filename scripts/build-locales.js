#!/usr/bin/env node
// Build the code of `Code: pick locale` from locales/*.json (locales/README.md).
//
// Usage:
//   node scripts/build-locales.js              write dist/pick-locale.js
//   node scripts/build-locales.js --workflows  also write it into every `Code: pick locale` of workflows/*.json
//   node scripts/build-locales.js --check      compare only; exit 1 when dist/ or a workflow is stale
//
// Ships every locales/<tag>.json that git does not ignore. A git-ignored locale stays on this
// machine: the tests read it through loadCatalog({ includeIgnored: true }), the build never ships it. Same files in,
// same output out.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const LOCALES = path.join(ROOT, 'locales');
const TEMPLATE = path.join(__dirname, 'pick-locale.template.js');
const DIST = path.join(ROOT, 'dist', 'pick-locale.js');
const WORKFLOWS = path.join(ROOT, 'workflows');
const NODE = 'Code: pick locale';
const MARK = '/* CATALOG */ {}';

const lf = s => s.replace(/\r\n/g, '\n');

// git check-ignore exits 0 for an ignored path, 1 otherwise; without git everything ships.
function ignored(rel) {
  try {
    execFileSync('git', ['check-ignore', '-q', rel], { cwd: ROOT, stdio: 'ignore' });
    return true;
  } catch (e) {
    return false;
  }
}

/** Locale file names (`en.json`, …), sorted; git-ignored ones only on request. */
function localeFiles({ includeIgnored = false } = {}) {
  return fs.readdirSync(LOCALES).filter(f => f.endsWith('.json')).sort()
    .filter(f => includeIgnored || !ignored(`locales/${f}`));
}

/** { tag: parsed locale file }, en first. */
function loadCatalog(opts) {
  const tags = localeFiles(opts).map(f => f.slice(0, -'.json'.length));
  if (!tags.includes('en')) throw new Error('locales/en.json is required');
  tags.sort((a, b) => (a === 'en' ? -1 : b === 'en' ? 1 : a.localeCompare(b)));
  return Object.fromEntries(tags.map(t => [t, JSON.parse(fs.readFileSync(path.join(LOCALES, `${t}.json`), 'utf8'))]));
}

/** The jsCode of `Code: pick locale` carrying `catalog`. */
function nodeCode(catalog) {
  const template = lf(fs.readFileSync(TEMPLATE, 'utf8'));
  if (!template.includes(MARK)) throw new Error(`${MARK} not found in ${TEMPLATE}`);
  return template.replace(MARK, () => JSON.stringify(catalog, null, 2));
}

function main(args) {
  const check = args.includes('--check');
  const intoWorkflows = args.includes('--workflows');
  const catalog = loadCatalog();
  const code = nodeCode(catalog);
  console.log(`shipped locales: ${Object.keys(catalog).join(', ')}`);

  const stale = [];
  const current = fs.existsSync(DIST) ? lf(fs.readFileSync(DIST, 'utf8')) : null;
  if (current !== code) {
    stale.push('dist/pick-locale.js');
    if (!check) {
      fs.mkdirSync(path.dirname(DIST), { recursive: true });
      fs.writeFileSync(DIST, code, 'utf8');
      console.log('wrote dist/pick-locale.js');
    }
  }

  for (const file of fs.readdirSync(WORKFLOWS).filter(f => f.endsWith('.json')).sort()) {
    const wf = JSON.parse(fs.readFileSync(path.join(WORKFLOWS, file), 'utf8'));
    const nodes = wf.nodes.filter(n => n.name === NODE && n.parameters.jsCode !== code);
    if (!nodes.length) continue;
    stale.push(`workflows/${file}`);
    if (check || !intoWorkflows) continue;
    for (const n of nodes) n.parameters.jsCode = code;
    fs.writeFileSync(path.join(WORKFLOWS, file), JSON.stringify(wf, null, 2) + '\n', 'utf8');
    console.log(`wrote workflows/${file}`);
  }

  if (check) {
    if (stale.length) { console.log(`STALE: ${stale.join(', ')}`); process.exit(1); }
    console.log('IN SYNC');
    return;
  }
  const behind = stale.filter(s => s.startsWith('workflows/') && !intoWorkflows);
  if (behind.length) {
    console.log(`not updated: ${behind.join(', ')} — paste dist/pick-locale.js into ${NODE} in n8n and export, ` +
      'or rerun with --workflows');
  }
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { NODE, DIST, localeFiles, loadCatalog, nodeCode };
