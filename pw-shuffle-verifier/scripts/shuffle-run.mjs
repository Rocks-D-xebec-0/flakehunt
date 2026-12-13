#!/usr/bin/env node
// Shuffle-verify a Playwright suite and bisect failures to a minimal dependent set.
// Usage: node shuffle-run.mjs --project <dir> [--seeds 5 | --seed N] [--mode sequential|parallel]
//        [--workers 1,4,8] [--reset "<shell cmd>"] [--deps test-deps.json] [--limit N] [-- <extra playwright args>]
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const sep = argv.indexOf('--');
const own = sep === -1 ? argv : argv.slice(0, sep);
const extra = sep === -1 ? [] : argv.slice(sep + 1);
const opt = (name, def) => { const i = own.indexOf(`--${name}`); return i === -1 ? def : own[i + 1]; };

const project = path.resolve(opt('project', '.'));
const mode = opt('mode', 'sequential');
const workers = opt('workers', '1,4').split(',').map(Number);
const depsFile = path.resolve(project, opt('deps', 'test-deps.json'));
const limit = Number(opt('limit', 0));
const maxPairs = Number(opt('max-pairs', 30));
const reset = opt('reset', '');
const doReset = () => { if (reset) spawnSync(reset, { cwd: project, shell: true, stdio: 'ignore' }); };
if (!reset) console.warn('WARNING: no --reset command. State left by earlier runs/seeds can hide or fake dependencies.');
const seeds = opt('seed') ? [Number(opt('seed'))] : Array.from({ length: Number(opt('seeds', 5)) }, () => Math.floor(Math.random() * 2 ** 31));

function pw(args, noReset = false) {
  if (!noReset) doReset();
  const r = spawnSync('npx', ['playwright', 'test', ...args, ...extra, '--reporter=json'], {
    cwd: project, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
  });
  try { return JSON.parse(r.stdout); } catch { return null; }
}
function flatten(suite, titles, acc) {
  for (const spec of suite.specs || []) acc.push({ id: `${spec.file}:${spec.line}`, title: [...titles, spec.title].join(' > '), ok: spec.ok, err: spec.tests?.[0]?.results?.[0]?.error?.message });
  for (const c of suite.suites || []) flatten(c, c.file && c.title === c.file ? titles : [...titles, c.title], acc);
  return acc;
}
const flat = (r) => (r?.suites || []).flatMap((s) => flatten(s, [], []));

// mulberry32 seeded PRNG + Fisher-Yates
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function shuffle(arr, seed) { const r = rng(seed), a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

const listed = flat(pw(['--list']));
if (!listed.length) { console.error('No tests found / Playwright not runnable in', project); process.exit(2); }
const titleOf = new Map(listed.map((t) => [t.id, t.title]));
let ids = listed.map((t) => t.id);
if (limit) ids = ids.slice(0, limit);

// run tests one by one in the given order; return the result of the last one
const runChain = (order) => { doReset(); let last; for (const id of order) last = flat(pw([id, '--workers=1'], true))[0]; return last; };
const chainFails = (prefix, target) => !runChain([...prefix, target])?.ok;

// delta debugging: smallest subset of `prefix` that still makes `target` fail
function minimize(prefix, target) {
  let set = prefix, n = 2;
  while (set.length >= 2) {
    const size = Math.ceil(set.length / n);
    let reduced = false;
    for (let i = 0; i < set.length; i += size) {
      const complement = [...set.slice(0, i), ...set.slice(i + size)];
      if (chainFails(complement, target)) { set = complement; n = Math.max(n - 1, 2); reduced = true; break; }
    }
    if (!reduced) { if (n >= set.length) break; n = Math.min(n * 2, set.length); }
  }
  return set;
}

const findings = [];
for (const seed of seeds) {
  console.log(`\n=== seed ${seed} (${mode}) ===`);
  if (mode === 'parallel') {
    // NOTE: Playwright schedules by file/worker, so the seed does not change the order here; this mode only varies worker counts.
    for (const w of workers) {
      const res = flat(pw([`--workers=${w}`, '--fully-parallel']));
      const bad = res.filter((t) => !t.ok);
      console.log(`workers=${w}: ${bad.length} failed`);
      bad.forEach((t) => findings.push({ seed, workers: w, test: t.id, title: t.title, err: t.err, minimal: null }));
    }
    continue;
  }
  const order = shuffle(ids, seed);
  doReset();
  let failed = null;
  for (let k = 0; k < order.length; k++) {
    const r = flat(pw([order[k], '--workers=1'], true))[0];
    if (r && !r.ok) {
      failed = { k, id: order[k], err: r.err };
      console.log(`FAIL at position ${k}: ${titleOf.get(order[k])}`);
      let minimal;
      if (!runChain([order[k]])?.ok) {
        // Fails even alone: not explained by the shuffle prefix. Look for a single test that makes it pass.
        console.log('  fails alone -> it needs some other test to run first; searching for it...');
        const cands = ids.filter((x) => x !== order[k]).slice(0, maxPairs);
        const pred = cands.find((p) => runChain([p, order[k]])?.ok);
        minimal = pred ? [pred] : [];
        console.log(pred ? `  needs: ${titleOf.get(pred)}` : `  no single predecessor found in ${cands.length} candidates (env problem, or needs several tests)`);
      } else {
        minimal = minimize(order.slice(0, k), order[k]);
        console.log(`  minimal predecessors that break it: ${minimal.map((m) => titleOf.get(m)).join(' | ')}`);
      }
      findings.push({ seed, test: order[k], title: titleOf.get(order[k]), err: r.err, minimal });
      if (minimal.length) console.log(`  reproduce (reset state first): npx playwright test ${[...minimal, order[k]].join(' ')} --workers=1`);
    }
  }
  if (!failed) console.log('clean');
}

// append to manifest
if (findings.length) {
  const m = existsSync(depsFile) ? JSON.parse(readFileSync(depsFile, 'utf8')) : { generatedAt: new Date().toISOString(), project, tests: ids.length, dependencies: [], unresolved: [] };
  for (const f of findings) {
    if (f.minimal === null || !f.minimal.length) { m.unresolved.push({ test: f.test, reason: `seed ${f.seed}: failed ${f.workers ? `at workers=${f.workers}` : 'alone'} (${(f.err || '').split('\n')[0]})` }); continue; }
    m.dependencies.push({ test: f.test, title: f.title, dependsOn: f.minimal, dependsOnTitles: f.minimal.map((x) => titleOf.get(x)), evidence: `shuffle seed ${f.seed}: fails after these tests, bisected`, source: 'shuffle-verifier', resource: null, intent: 'unknown', action: null, status: 'open' });
  }
  writeFileSync(depsFile, JSON.stringify(m, null, 2));
  console.log(`\n${findings.length} finding(s) written to ${depsFile}`);
  process.exit(1);
}
console.log('\nAll seeds clean.');
