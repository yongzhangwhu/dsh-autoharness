# Evaluation task set

`eval/tasks/*.json` is the regression task set for AutoHarness. Each file is one
self-contained task with a fixed starting point, an executable acceptance list and
the result the run is expected to produce. The set is versioned with
`taskSetVersion`; adding a task is backward compatible, removing or changing one
must be recorded in the baseline change log.

## Schema

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Globally unique task id, also used for metrics grouping. |
| `taskSetVersion` | yes | Version of the whole task set this task belongs to. |
| `type` | yes | One of `code`, `doc`, `data`, `research`. |
| `title` | no | Short human-readable label. |
| `task` | yes | The instruction handed to the executor. |
| `initialArtifacts` | yes | Workspace-relative files/directories the task starts from. |
| `acceptance` | yes | Non-empty, newline-separated checks a verifier can execute or inspect. |
| `expect` | yes | Expected result: `{status, artifacts, checks}`. |
| `maxCalls` | yes | Per-task subagent call ceiling for replay/regression runs. |

## Coverage

Twelve tasks, three per type:

- `code` — bug fix (`code-bugfix-truncate`), test backfill (`code-test-rollup`),
  small feature (`code-feature-count-leaves`).
- `doc` — routes/wizard drift (`doc-architecture-routes`), contributor test
  section (`doc-contributing-tests`), README evaluation section (`doc-readme-eval`).
- `data` — fixture validation (`data-validate-demo-runs`), backlog aggregation
  (`data-backlog-report`), run metrics aggregation (`data-metrics-aggregate`).
- `research` — fail-closed verdict practice (`research-verdict-fail-closed`),
  lease/idempotent resume (`research-lease-resume`), benchmark design
  (`research-benchmark-design`).

## Validate the task files

```bash
node eval/verify-tasks.mjs
```

The validator checks the file count (≥ 10), required non-empty fields, `expect`
presence, unique ids, and that all four types are covered. It exits non-zero on
any violation and prints the summary of tasks and types.

## Run the L1 replay gate

```bash
node eval/run.mjs --replay
```

`--replay` replays every task in `eval/tasks/*.json` through the real `index.js`
engine with fake subagents (fixed script, virtual clock, network guard): zero real
model or network calls. It is deterministic, so two consecutive runs print the
same metrics.

**Normal state (正常状态) = `exit 0`.** When the task set and the engine are
healthy, every assertion prints `PASS`, the run ends with `全部 N 项断言通过`, and
`node eval/run.mjs --replay` exits with code 0 (退出码 0). `test/eval.mjs` spawns
exactly this command and asserts `status === 0`, so a red replay fails the test
suite.

Exit codes:

| Code | Meaning |
|---|---|
| `0` | Normal state: all assertions passed, metrics within baseline. |
| `1` | An assertion failed, the planner contract broke, or a baseline gate was crossed. |
| `2` | Bad CLI usage (unknown flag, `--replay` missing, invalid arguments). |

Useful flags:

```bash
node eval/run.mjs --replay --verbose        # per-task role breakdown
node eval/run.mjs --replay --json out.json  # write the same metrics snapshot
node eval/run.mjs --replay --baseline path  # gate against another baseline file
node eval/run.mjs --replay --diff path      # write gate diff to another path
```

### Baseline gate

The replay also gates against `eval/baseline.json`:

| Metric | Gate |
|---|---|
| `successRate` | `measured >= baseline.metrics.successRate` (0..1 fraction) |
| `calls` | `measured <= baseline.metrics.calls * tolerances.callsFactor` (default 1.10) |
| `durationMs` | `measured <= baseline.metrics.durationMs * tolerances.durationFactor` (default 1.20) |
| `retryRate` | `measured <= baseline.metrics.retryRate` |
| `userCorrections` | `measured <= baseline.metrics.userCorrections` |
| `schemaInvalid` | `measured <= baseline.metrics.schemaInvalid` (default 0) |

A failing gate exits 1, prints `baseline` plus each unmet item to stdout/stderr,
and writes the difference to `eval/diff.json` (removed again after the next green
run).

The replay also checks the planner prompt and planner output contract:

- `index.js` must still send a prompt containing the JSON-only contract, the
  `leaf:true` / `leaf:false` output examples and rule, and the raw acceptance
  block (`【整体验收（原文，不得截断或改写）】`).
- The planner output must be a JSON object with `leaf:false`, a non-empty
  `children` array, and `leaf:true` children that carry `goal` + `verify`.

Both checks exit 1 when broken.

## Update the baseline

Only refresh `eval/baseline.json` from a **green** run and after reviewing the
change; the baseline is the contract that keeps later runs from regressing.

1. Confirm the current tree is green:

   ```bash
   node eval/run.mjs --replay
   ```

   Must end with `全部 N 项断言通过` and exit 0. Fix the tree instead of updating
   the baseline if it is red — a red run is not a new baseline.

2. Keep the previous baseline for comparison and rollback:

   ```bash
   cp eval/baseline.json eval/baseline.prev.json
   ```

3. Read the measured metrics from the `[replay] metrics:` line (`successRate`,
   `calls`, `durationMs`, `retryRate`, `userCorrections`; `schemaInvalid` must
   stay 0), then update `eval/baseline.json`:

   - `metrics.*` — the measured values from step 1 (do not hand-round; copy them);
   - `taskSetVersion` — the task set version printed by the replay;
   - `recordedAt` / `commit` — today's date and the commit the run was measured on;
   - keep `tolerances` (`callsFactor`, `durationFactor`) unless the budget
     deliberately changes.

4. Prove the new baseline is satisfiable and still catches regressions:

   ```bash
   node eval/run.mjs --replay                       # exit 0, all PASS
   AH_EVAL_CORRUPT_PLANNER=invalid-json node eval/run.mjs --replay   # exit 1
   ```

   The corrupted run must be non-zero; unset the variable afterwards. Delete
   `eval/baseline.prev.json` once the new baseline is committed, or keep it only
   as a short-lived local copy (it is not part of the task set).

## Fault injection (proving the gate catches regressions)

To prove the gate actually catches regressions without editing files, inject a
fault with an environment variable:

```bash
# JSON contract broken (planner output is not valid JSON)
AH_EVAL_CORRUPT_PLANNER=invalid-json node eval/run.mjs --replay   # exit 1

# Leaf decision broken (root reported as a leaf)
AH_EVAL_CORRUPT_PLANNER=break-leaf node eval/run.mjs --replay     # exit 1

# Planner prompt contract broken (simulated on the replay side)
AH_EVAL_CORRUPT_PLANNER=break-prompt node eval/run.mjs --replay   # exit 1
```

Unset the variable for normal runs. The same gate triggers when the planner
prompt in `index.js` is edited to drop the JSON contract or the leaf rule.

## Tests

```bash
node --test test/eval.mjs
```

The test spawns the real `node eval/run.mjs --replay`, asserts it exits 0 in the
normal state and includes the baseline-gate `PASS` lines in its output, checks
that the corrupted-planner run exits non-zero (with `--diff` redirected to a temp
file so no workspace artifact is left behind), and verifies this README keeps
documenting `--replay`, the baseline update steps and the `exit 0` contract.
