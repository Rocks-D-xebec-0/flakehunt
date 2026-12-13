---
name: pw-shuffle-verifier
description: Verify a green Playwright e2e suite by running tests in shuffled (seeded) order and with different worker counts to expose hidden test-to-test dependencies, then bisect any failure to the minimal dependent pair. Use after pw-dependency-detector, when asked to "shuffle tests", "check tests really pass independently", "random order run", or before trusting parallel execution in CI.
---

# pw-shuffle-verifier

A suite that is green in file order may still hide dependencies. Shuffle it, reproduce failures by seed, and find the exact test pair responsible. Companion of `pw-dependency-detector` (shares `test-deps.json`, schema in `../pw-dependency-detector/references/test-deps.schema.md`).

## Preconditions
- The suite is green in the normal run. If not, fix or quarantine first.
- Ask which environment. Never run against production without the user's explicit OK.
- Have a **reset command** that wipes state (it runs before every seed and every bisect step). Without it, leftovers from earlier runs hide or fake dependencies.
- Test data should carry a recognizable prefix so it can be traced and cleaned up.

## Run
```bash
node <skill-dir>/scripts/shuffle-run.mjs --project <dir> --seeds 5 --reset "<cmd>" [--mode sequential|parallel] [--workers 1,4,8] [--max-pairs 30] [--deps test-deps.json] [-- <extra playwright args>]
```
- `sequential` (default): each test runs as its own Playwright invocation in the shuffled order, so state left in the backend/DB by earlier tests is exactly what the next test sees. Slow but the truest order test.
- `parallel`: `--fully-parallel` once per worker count in `--workers`. Playwright schedules by file, so the seed does NOT change the order here; it only varies concurrency. Fast second signal, not an order test.
- Seeds are printed and logged; rerun a failure with `--seed <n>`.

## On failure
If the test also fails alone, the script searches for a single test that makes it pass. Otherwise it bisects (delta debugging) the tests that ran before it to the smallest set that still makes it fail, prints a reproducible command, and appends an entry (`source: shuffle-verifier`, `status: open`) to the `--deps` manifest.

Then:
1. Show the user: seed, failing test, minimal predecessors, error message.
2. Check it is a real dependency, not an unrelated flake (rerun the minimal set twice).
3. Hand the entry to `pw-dependency-detector` step 3 (classify with the BRD, propose merge / api-fixture / lock / serial, get approval).
4. Re-run until N consecutive seeds are clean.

## Caveats
- Passing seeds do not prove independence, they raise confidence. Use more seeds nightly (not per PR).
- Failures from environment (backend down, rate limits) look like dependencies: check the error before bisecting further.
- Sequential mode cost = tests x Playwright startup. Limit with `--limit <n>` for a quick sample.
