#!/usr/bin/env node
// Detect Playwright tests that depend on other tests.
// Usage: node detect.mjs --project <dir> [--reset "<shell cmd>"] [--max-pairs 30] [--out test-deps.json] [-- <extra playwright args>]
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const sep = argv.indexOf('--');
const own = sep === -1 ? argv : argv.slice(0, sep);
const extra = sep === -1 ? [] : argv.slice(sep + 1);
const opt = (name, def) => { const i = own.indexOf(`--${name}`); return i === -1 ? def : own[i + 1]; };

const project = path.resolve(opt('project', '.'));
const maxPairs = Number(opt('max-pairs', 30));
const out = path.resolve(project, opt('out', 'test-deps.json'));
const reset = opt('reset', '');
// Isolation results are only valid if state left by a previous run is wiped first.
const doReset = () => { if (reset) spawnSync(reset, { cwd: project, shell: true, stdio: 'ignore' }); };
if (!reset) console.warn('WARNING: no --reset command. If tests leave state behind (DB rows, files, accounts), isolation runs can pass by accident and dependencies will be missed.');

function pw(args) {
  doReset();
  const r = spawnSync('npx', ['playwright', 'test', ...args, ...extra, '--reporter=json'], {
    cwd: project, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
  });
  try { return JSON.parse(r.stdout); } catch { return null; }
}

function flatten(suite, titles, acc) {
  for (const spec of suite.specs || []) {
    acc.push({ id: `${spec.file}:${spec.line}`, title: [...titles, spec.title].join(' > '), ok: spec.ok });
  }
  for (const child of suite.suites || []) {
    const t = child.file && child.title === child.file ? titles : [...titles, child.title];
    flatten(child, t, acc);
  }
  return acc;
}
const flat = (report) => (report?.suites || []).flatMap((s) => flatten(s, [], []));

// 1. list
const listed = pw(['--list']);
if (!listed) { console.error('Could not list tests. Is Playwright installed in', project, '?'); process.exit(2); }
const tests = flat(listed);
console.log(`Found ${tests.length} tests`);

// 2. baseline: full run, 1 worker, file order
const base = new Map(flat(pw(['--workers=1'])).map((t) => [t.id, t.ok]));
const baselinePass = tests.filter((t) => base.get(t.id));
console.log(`Baseline: ${baselinePass.length}/${tests.length} pass (only these can be analysed)`);

// 3. isolation
const dependencies = [];
const unresolved = [];
for (const t of baselinePass) {
  const alone = flat(pw([t.id, '--workers=1']))[0];
  if (alone?.ok) continue;
  console.log(`ALONE FAIL: ${t.title}`);
  const idx = tests.findIndex((x) => x.id === t.id);
  const sameFile = tests.slice(0, idx).filter((p) => p.id.split(':')[0] === t.id.split(':')[0]).reverse();
  const others = tests.slice(0, idx).filter((p) => p.id.split(':')[0] !== t.id.split(':')[0]).reverse();
  const candidates = [...sameFile, ...others].slice(0, maxPairs);
  const found = [];
  for (const p of candidates) {
    const res = flat(pw([p.id, t.id, '--workers=1']));
    if (res.find((r) => r.id === t.id)?.ok) { found.push(p); break; }
  }
  if (found.length) {
    dependencies.push({
      test: t.id, title: t.title,
      dependsOn: found.map((f) => f.id), dependsOnTitles: found.map((f) => f.title),
      evidence: 'passes in full run, fails alone, passes with predecessor',
      source: 'detector', resource: null, intent: 'unknown', action: null, status: 'open',
    });
  } else {
    unresolved.push({ test: t.id, reason: `fails alone, no predecessor found in ${candidates.length} candidates (check error: env/selector/multi-predecessor?)` });
  }
}

const manifest = { generatedAt: new Date().toISOString(), project, tests: tests.length, dependencies, unresolved };
writeFileSync(out, JSON.stringify(manifest, null, 2));
console.log(`\n${dependencies.length} dependencies, ${unresolved.length} unresolved -> ${out}`);
