# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project adheres
to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.2.1] — 2026-11-29

### Fixed

- Verdict false-negative: the old logic scanned the whole verifier answer for a
  non-zero exit code (`exit 1`), so a verifier that ran **negative tests** (delete a
  file → expect failure → exit 1) flipped an already-parsed `VERDICT: PASS` to
  `FAIL`. Runs with genuine negative-test evidence were retried 3× and abandoned.
  The verdict is now parsed by `judgeVerdict()`: `VERDICT:` decides, and only an
  explicitly declared `MAIN_EXIT: <code>` (or “主命令 exit code: <code>”) for the
  primary command can downgrade it; stray exit codes from counter-examples are
  ignored.
- Verifier prompt now requires a `MAIN_EXIT: <code>` line for `code` runs and tells
  the verifier to label counter-example exit codes as “反例/预期失败”.
- Step records now prefix the verifier detail with `VERDICT: PASS|FAIL` and store a
  `verdict` field, so truncated execution traces still show the actual verdict.

### Changed

- **Recursive planning.** The planner now decides per node whether the scope is
  already a leaf (one execution + one verification) or must be split into
  children, recursing to a depth of 5 instead of the fixed two levels. Only
  leaves run the executor → verifier → reflector loop. No child list is
  truncated; plans over 8 children or over the leaf cap are kept and flagged.
- Budget-aware execution: planning may use up to 40% of the 90-call budget; the
  leaf cap is recomputed from the calls actually spent
  (`max(1, floor((90 - planCalls) / 2))`), over-cap leaves stay `pending` with a
  warning, and `resume` continues them. Exhausting the execution budget ends the
  run as `partial` instead of `error`.
- Old two-level runs (`phases[].increments`) are migrated to leaf children on
  resume.
- The system prompt and the four role prompts now describe the recursive
  contract; README / README.zh-CN / ARCHITECTURE updated.
- Panel: the plan step renders the tree and mind map with per-leaf status, a
  warning card, and display ids (`P1-A1`) for leaf phases.

### Added

- `lib/plan-tree.mjs` (pure planning-tree helpers: parse / decide / build /
  rollup / flatten / normalize / panel view) and `test/plan-tree.mjs` (104
  checks), `test/integration-recursive.mjs` (99 checks) driving the real engine
  with a scripted subagent layer; both are part of `npm test`.
- `test/verdict.mjs` regression suite covering negative-test exit codes, `MAIN_EXIT`,
  fallback parsing and empty answers (now part of `npm test`).

## [2.1.1] — 2026-11-29

First public release. Versions 2.0.x / 2.1.0 were internal iterations (2.0: real
execution engine; 2.1: panel task detail).

### Added

- `autoharness_run` parameter `resume` — continue an existing run from its first
  unfinished phase/increment; completed phases and increments are skipped and the flat
  plan is rebuilt afterwards. Tool timeout raised to one hour.
- Run `updatedAt` timestamp; `current` / `updatedAt` in `GET /autoharness/api/v1/runs`.
- On plugin start, runs still marked `planning` / `executing` are marked `interrupted`
  with an explanation, so the panel never shows a phantom running task.
- Panel: dedicated task detail view (overview, counters, phases & increments with
  verify contracts, plan, execution trace, error + stack, delete).
- Panel: "currently running" card on the home page; status, current increment and time
  on every task card; English and Chinese status labels.
- Test suite and demo fixture (`test/panel-harness.mjs`, `test/host-routes.mjs`,
  `test/render-preview.mjs`, `test/fixtures/demo-runs.json`) — no browser needed.
- Docs: README (EN / zh-CN), architecture notes, original design notes, screenshots.

### Fixed

- Clicking a task in the panel dropped the user into the "new task" form instead of
  showing the task (the `stage === 0` branch rendered before any run view existed).
- The 2.5 s state poll always fetched the newest run, silently replacing the task the
  user had just selected. The poll now follows the selected run, and returns to the
  live run when leaving the detail page.
- Runs created before plan items stored a status showed "done" while the panel reported
  `0/N` increments passed. Status is now derived from the execution trace
  (`执行 A1` / `验证 A1`) when it is missing.
- Long, unbroken URLs in goals could push the status pill outside the card; text now
  shrinks and wraps.
- Errors are stored as readable text instead of `"[object Object]"`.

## [2.0.0] — internal

- Real execution engine: two-level planning (phases → increments), executor /
  verifier / reflector loop with up to 3 attempts, per-type verification strategies and
  rubrics, persistent run store, web routes, sidebar panel.
