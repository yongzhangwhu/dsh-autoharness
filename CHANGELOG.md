# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project adheres
to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
