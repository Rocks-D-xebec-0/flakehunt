---
name: pw-dependency-detector
description: Detect Playwright e2e tests that depend on each other (order, shared data, shared state) and propose how to fix or tag them (@serial, @lock:<resource>, or API-fixture isolation) using the QA BRD. Use when parallel Playwright runs are flaky, when asked to find "dependent tests", "hidden dependencies", "tests that must run serially", or before enabling fullyParallel/more workers.
---

# pw-dependency-detector

Find tests that only pass because another test ran before them, then decide per test how to remove or contain the dependency. Companion skill: `pw-shuffle-verifier` (validates the result by shuffling).

## Inputs to collect first
1. Project dir (contains `playwright.config.*`) and the test folder/projects to analyse.
2. QA BRD / business flow document (file, Jira text, TestLink export). Ask for it; if absent, continue but mark every chain `intent: unknown`.
3. Whether the environment is local, staging or production. Never run against production without the user's explicit OK.
4. A **reset command** that wipes state between runs (delete DB rows, files, test accounts). Without it, isolation runs can pass by accident and dependencies are missed (the script warns about this).

## Test data hygiene
If running the suite creates accounts, bookings or other records, give them a recognizable prefix (for example `qa-<ticket>-<initials>-<unique>`) so they are traceable and cleanable. If tests hardcode ids or e-mails, say so before running. Add your own team's naming rule here.

## Procedure
1. **Static hints (cheap, only hints):** grep the tests for module-level `let`/`var`, `test.describe.serial`, `test.describe.configure({ mode: 'serial' })`, `storageState` shared files, hardcoded emails/booking refs/ids, `beforeAll` creating state used later, tests reading data without creating it.
2. **Dynamic detection (the real evidence):** run
   ```bash
   node <skill-dir>/scripts/detect.mjs --project <dir> --reset "<cmd>" [--max-pairs 30] [--out test-deps.json] [-- <extra playwright args e.g. --project=chromium>]
   ```
   It runs (a) the full suite with 1 worker in file order, (b) each test alone, and (c) for any test that passes in (a) but fails in (b), finds ONE predecessor by running `pred + test` pairs (tests needing several predecessors end up in `unresolved`). Playwright runs tests in file order, not CLI order, so predecessors are searched among earlier tests only. It writes `test-deps.json` (schema: `references/test-deps.schema.md`).
3. **Classify each dependency with the BRD:**
   - *Business chain* (BRD says step B follows step A, e.g. create booking -> modify -> cancel): prefer merging into one test or moving A into an API/DB fixture used by B. Only if impossible: `@serial` on the describe + `test.describe.configure({ mode: 'serial' })`.
   - *Shared mutable resource* (same user, room, record, feature flag): `@lock:<resource>` tag plus a mutex fixture, or per-worker unique data (`testInfo.workerIndex`, unique suffix). Prefer unique data.
   - *Accidental* (not in BRD): fix the test (own setup), do not tag.
4. **Present a diff / table to the user and wait for approval** before editing any test file. Never auto-edit.
5. After edits, hand over to `pw-shuffle-verifier` to prove no hidden dependency remains. Loop until clean.

## Output to the user
A short table: test, depends on, evidence (alone=fail, pair=pass), BRD intent, proposed action. Then the diff for approval.

## Caveats
- `serial` skips remaining tests after one failure and cuts parallelism: last resort.
- The BRD gives intent, not technical coupling. Dynamic runs are the evidence.
- Isolation runs cost time; use `--max-pairs` and run on demand or nightly.
- A test failing alone for another reason (bad selector, env down) is not a dependency: check the error text before concluding.
