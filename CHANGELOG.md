# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project adheres
to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Parse failures are visible (B2).** When a planner reply cannot be parsed,
  `parseNodePlanResult` reports `reason: "parse-error"`; the host records a
  `parse-error` warning and a planner step, the leaf carries `degraded:
  "parse-error"` (panel badge “解析失败降级”), and the plan gate treats it as a
  contract gap, so the run can end `partial` instead of silently trusting the
  fallback leaf.
- **Configurable budget (B3).** `resolveBudgetLimits` resolves `maxCalls` /
  `maxDepth` / `planBudget` / `maxLeaves` from plugin config, then
  `~/.dsh/autoharness-config.json`, then `AH_MAX_CALLS` / `AH_MAX_DEPTH` /
  `AH_PLAN_BUDGET` / `AH_MAX_LEAVES`, then defaults (90 / 5 / 36 / 27). Values
  are clamped (calls 20–600, depth 2–8, `planBudget ≤ 0.5 × calls`, maxLeaves
  1–400) and the effective values plus their sources are exposed through the
  tool output, `/state`, the runs list and the panel.
- **Adaptive per-leaf cost (B4).** The final leaf cap divides the remaining
  budget by `clamp(ewmaCallsPerLeaf, 2, 8)` instead of a fixed 2. After every
  leaf the actual call count is folded into `run.costModel`
  (`ewmaCallsPerLeaf`, `samples`, `divisor`, `divisorSource`, α = 0.3); the
  measured cap is exposed as `run.dynamicLeafCap` and the divisor source is
  shown in the panel.
- **Weak contracts and placeholder re-split (B5).** A node turned into a leaf
  by the depth limit whose goal/verify has no executable command or checkable
  artifact hint gets `weakContract` plus a `depth-leaf-weak` warning. Placeholder
  leaves (`"..."`, empty, “占位”, TODO…) or parse-degraded leaves make the plan
  gate retry the planner once with a “give me executable leaves” prompt; if they
  are still placeholders the run is marked `contract-gap`, those leaves stay
  `pending` and are not executed, and the run ends `partial`.
- `test/plan-gate.mjs` and `test/budget-cost.mjs` cover the above; the panel
  harness gained fixtures/assertions for the new badges, budget line and cost
  divisor source.

- **Leaf progress everywhere.** The task list, the home "recent tasks" cards and
  the task detail show `done/total leaves · percent`, a progress bar, the current
  leaf (display id), run duration, failed-leaf count and warning count.
  `GET /autoharness/api/v1/runs` now returns `leafTotal`, `leafDone`, `leafFail`,
  `leafPercent` and `durationMs` for the same numbers.
- `GET /autoharness/api/v2/runs` — effect-scoped copy of the run list so the new
  fields load after a plugin hot reload; the panel tries it first and falls back
  to `/v1/runs`.
- **Failure & resume card.** `error` / `partial` runs (and any run with failed or
  pending leaves) get a detail card listing the failed leaves with the verifier's
  reason and the reflector's suggestion, the pending leaves (`overCap` or budget
  exhausted), the `runId` and a copy button (clipboard API with an `execCommand`
  fallback). It explains how to resume and never resumes by itself; finished runs
  with nothing left hide the card.
- **Keyboard and narrow-screen support.** Stage tabs are real
  `<button role="tab">` controls with `aria-selected`; plan-tree rows, mind-map
  nodes and clickable cards are focusable and activate on Enter/Space;
  icon-only buttons have `aria-label`s; `:focus-visible` outlines are defined.
  Containers wrap/scroll (`min-width: 0`, `overflow-x: auto`) so the panel fits
  375 px instead of clipping.
- `test/responsive-a11y.mjs` — static checks plus real 375×900 CDP measurements
  (scroll width, Tab/focus) using an installed Chrome/Edge/Chromium; the browser
  part is skipped cleanly when none is available. It is now part of `npm test`.
- Loading and empty placeholders for the task list and home, and a failed-load
  message with a retry button on the task list, instead of a misleading
  "no tasks" message while the request is still in flight.
- **Pause / resume.** `POST /autoharness/api/pause` and
  `POST /autoharness/api/resume` take `{ runId }` (`405` wrong method, `400`
  missing `runId`, `404` unknown run; resume returns `409` without an active
  agent) and are registered through `ctx.effect` so a hot reload can replace
  them. The run loop checks `pauseRequested` at leaf boundaries (start of
  `runIncrement`, around every child in `executeNode`), throws `AH_PAUSED`, and
  settles the run as `paused` — unfinished nodes go back to `pending`, `done` /
  `fail` are kept, `current` is cleared, and a `暂停` step is recorded. It is not
  an error, and `resume` continues from the remaining leaves without
  re-planning.
- **Pause / resume controls in the panel.** Live runs get a `暂停` button; runs
  that are `paused` / `error` / `partial` / `interrupted` and still have a
  non-`done` leaf get a `继续` button. Both are real buttons with `aria-label`,
  post to the host routes, show `已请求暂停，当前叶子完成后停止` /
  `已交给会话 agent，等待开始…`, and never retry automatically. `paused` joins
  `runStatusMeta` (`已暂停`), gets its own task-list group, and stops `/state`
  polling; after a resume request polling stays on for up to 60 s while the run
  is still `paused` so the panel picks up the new state.
- **Multi-deliverable plans must split（多交付物强制拆解）.** `lib/decomposition.mjs`
  extracts deliverables from `task` / `acceptance` (`extractDeliverables`,
  `hasMultiDeliverableText`) and `validateDecomposition` rejects a whole-tree
  single leaf when ≥ 3 deliverables (or a multi-action sentence) were found. The
  planning gate then asks the planner once for a JSON deliverable list
  (`parseDeliverableList`) and up to 2 times to re-split into ≥ 2 executable
  children whose `verify` is non-empty and covers every deliverable
  (`validateDeliverablePlan`). A successful split replaces the single leaf;
  otherwise the run is marked `contract-gap`, the leaf stays `pending` and is not
  executed (executor zero calls), and `state.deliverableGate` records the check,
  the deliverable list and the attempt count.
- **Plan quality gate（planQuality）.** `computePlanQuality` scores a finished plan
  0–1 over `coverage` (0.4), `granularity` (0.25), `dependency` (0.2) and
  `verifiability` (0.15), with `gaps[]` entries such as `uncovered-deliverable`,
  `coarse-leaf`, `bad-dependency` and `unverifiable-leaf`. Below the threshold
  (default `0.6`; plugin config `planQualityThreshold` / `planQuality.threshold`
  > `~/.dsh/autoharness-config.json` > `AH_PLAN_QUALITY_THRESHOLD`, clamped to
  `[0, 1]`) the planner re-splits within `maxReplans`; if the score is still low,
  every leaf gets `qualityGap`, stays `pending`, a `plan-quality` warning and a
  「质量不足」 step are recorded, and the run ends at most `partial`. The gate only
  enforces when at least 2 deliverables were found, but the score is always
  stored in `run.planQuality`.
- **planQuality in the panel and `/state`.** `state.planQuality` /
  `run.planQuality` expose `score`, `dimensions`, `weights`, `gaps`, `gapCount`,
  `threshold`, `passed`, `enforced`, `qualityGap`, `resplitAttempts`,
  `maxAttempts`, `leafCount` and `at`; `run.planQualityThreshold` is the
  effective threshold. The tool output adds a `计划质量：<score> / 阈值 <t>` line
  with the four dimensions and top gaps, and the panel renders the same line on
  the home card, the task list and the task detail (legacy runs without
  `planQuality` render nothing extra).
- `test/decomposition.mjs` covers deliverable extraction/parsing/validation and
  plan-quality scoring; `test/plan-gate.mjs` gained the P2/P3 gate cases and
  `test/panel-harness.mjs` the plan-quality line fixtures. All three are part of
  `npm test`.

### Changed

- The tool-call timeout is now configurable and defaults to **8 hours** (previously
  1 hour): plugin config `toolTimeoutMs`, `~/.dsh/autoharness-config.json`, or
  `AH_TOOL_TIMEOUT_MS`, clamped to the Node timer limit. A timed-out call keeps the
  persisted run state, and `resume` skips completed leaves.
- Polling is lifecycle-aware: `/state` runs every 2.5 s only while the selected
  run is `planning` / `executing` / `running` and stops at `done` / `partial` /
  `error` / `interrupted`; selecting a run or starting a new one re-arms it, and
  the 4 s list poll reconnects `/state` when a live run appears. A task submitted
  from the wizard waits up to 60 s for its run before the poll may stop.
- Wizard feedback: an empty task is rejected inline without sending a request;
  HTTP 409 (no active agent), 400 / 5xx and network errors get readable
  messages; a submit lock plus a "已提交，等待开始…" state block double
  submission, and the panel auto-jumps to the run's five-step page when it
  appears.
- Deleting a task is a two-step confirmation (from the list or the detail page)
  with a cancel path instead of one click.
- `test/panel-harness.mjs` covers the wizard states, two-step delete, loading /
  empty list, leaf-progress fixtures and "only live runs keep polling".
- README / README.zh-CN: Quick Start (快速开始), panel screenshot placeholders
  with explicit paths and alt text, FAQ for resume（如何续跑）and progress
  （如何看进度）, and the new run-list fields in the HTTP API table.

### Fixed

- Finished runs kept polling `/state` on a 2.5 s interval for as long as the panel
  was open; polling now follows the selected run and stops at terminal states,
  then re-arms when the run is selected again.
- A `done` run no longer displays a failure/resume card when it has no failed or
  pending leaves.
- Long leaf ids and goals no longer overflow the panel at 375 px.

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
