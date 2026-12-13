# Playwright test-dependency skills

Two [Claude Code](https://claude.com/claude-code) skills that find and prove out hidden dependencies between Playwright e2e tests, the usual cause of flaky parallel runs.

| Skill | What it does |
|---|---|
| `pw-dependency-detector` | Runs each test alone, compares with the full run, finds the predecessor a test needs, writes `test-deps.json`, then proposes a fix per test (API fixture, `@serial`, `@lock:<resource>`, unique data) using your QA business-flow document. Never edits tests without approval. |
| `pw-shuffle-verifier` | Runs the suite in seeded shuffled order, finds tests that fail, and bisects to the minimal set of earlier tests responsible. Feeds findings back into `test-deps.json`. |

They form a loop: detect and fix, shuffle-verify, repeat until clean.

## Install
Copy both folders into `~/.claude/skills/` (or a project's `.claude/skills/`). The scripts need Node 18+ and a project with `@playwright/test`.

## Try it
```bash
cd examples/planted-dependency && npm install
RESET='rm -f /tmp/pw-planted-dependency-state.txt'
node ../../pw-dependency-detector/scripts/detect.mjs --project . --reset "$RESET"
node ../../pw-shuffle-verifier/scripts/shuffle-run.mjs --project . --seed 1 --reset "$RESET"
```
Expected: `cancel booking` is reported as depending on `create booking` by both tools (the shuffle result depends on the seed; seeds 1-4 all expose it).

## License
MIT, see [LICENSE](LICENSE).

## Important limits
- **You must provide a `--reset` command** that wipes state between runs, otherwise isolation runs can pass by accident.
- Detection finds one predecessor per test; tests needing several are listed as `unresolved`.
- Shuffle `sequential` mode starts Playwright once per test: slow on big suites (use `--limit`). `parallel` mode only varies worker counts.
- Clean seeds raise confidence, they do not prove independence.
- `@serial` is a last resort: it skips remaining tests after a failure and reduces parallelism.
- Never point these at production data without a clear cleanup plan.
