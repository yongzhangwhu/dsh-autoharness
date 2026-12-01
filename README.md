# dsh-autoharness

[![ci](https://github.com/yongzhangwhu/dsh-autoharness/actions/workflows/ci.yml/badge.svg)](https://github.com/yongzhangwhu/dsh-autoharness/actions/workflows/ci.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> Autonomous, verifiable task execution for [DeepSeek Harness](https://github.com/deepseek-ai) — plan → execute → verify → reflect, inside one tool call.

[简体中文](README.zh-CN.md) · [Design notes](docs/DESIGN.md) · [Architecture](docs/ARCHITECTURE.md)

![How AutoHarness works](docs/workflow-poster.png)

*Four small roles share one verifiable loop: the planner recursively splits the request until each leaf can be executed and verified in one step, the executor builds a leaf, an independent verifier runs its `verify` contract, and a failed leaf goes to the reflector before being retried. Every pass is stacked into the project; the run ends only when the original acceptance criteria are met.*

A DSH plugin that turns "one-shot subagent calls" into a loop: a planner recursively decomposes the request into executable, *verifiable leaves*, an executor implements each leaf, an independent verifier checks its acceptance criteria, and a reflector writes a diagnosis when verification fails so the next attempt can fix it. Everything runs without human gates and is recorded, so you can watch it live in the bundled panel or inspect it later.

It is a practical implementation of the ideas behind **Harness-of-Harness** (see [Acknowledgements](#acknowledgements)) on top of DSH's subagent runtime.

---

## What you get

- **One tool, whole loop** — `autoharness_run` plans, executes, verifies and retries; the caller just gets a `runId`, the plan and every step.
- **Recursive breakdown** — the planner repeatedly asks "is this node small enough to execute and verify in one shot?"; it either returns a leaf with a concrete `verify` contract (a command, an assertion, a checklist item) or children to recurse into. It stops at depth 5, a 36-call planning budget, or the estimated leaf cap, and keeps everything it has already planned.
- **Multi-deliverable plans must split（多交付物强制拆解）** — when the task/acceptance lists several deliverables but the plan collapsed to a single leaf, the plan gate asks the planner for an explicit deliverable list, then asks it to re-split into at least 2 executable children (2 retries). If it still stays a single leaf, the leaf is marked `contract-gap` and not executed this run (executor zero calls), so the run ends at most `partial`.
- **Plan quality gate（planQuality）** — after planning, `computePlanQuality` scores the plan 0–1 over `coverage` / `granularity` / `dependency` / `verifiability`. Below the threshold (default `0.6`) the planner re-splits within the `maxReplans` budget; if it is still below, the low-quality leaves are marked and skipped this run, and the score, dimensions, gaps and threshold are shown in the tool output, `/state` and the panel.
- **Independent verification** — the verifier is a fresh subagent that must actually run the check and answer `VERDICT: PASS|FAIL`, with a per-task-type scoring rubric (`code`, `doc`, `research`, `data`, `design`, `manual`).
- **Reflect-and-repair** — up to 3 attempts per leaf; a failure produces a reflector diagnosis that is fed into the "fix" prompt.
- **Resumable** — `resume: "<runId>"` continues a run from its first unfinished leaf (after a timeout, a crash or a DSH restart); older two-level runs are migrated to leaf children automatically.
- **Live panel** — home, task list, and a per-task detail view (recursive plan tree, leaf status, execution trace, errors). Progress refreshes every 2.5 s while a run is active.
- **Progress at a glance** — home, list and detail show `done/total leaves · percent`, a progress bar, the current leaf, run duration, failed leaves and warning count; polling stops once the run reaches a terminal status.
- **Keyboard and narrow-screen friendly** — tabs, tree rows, plan nodes and cards are real focusable controls (`role`, `tabindex`, Enter/Space, `:focus-visible`), every icon-only button has an `aria-label`, and the panel wraps/scrolls instead of clipping at 375 px.
- **Local by default** — state lives in `~/.dsh/autoharness-runs.json`; nothing is uploaded anywhere by the plugin.

## Quick Start（快速开始）

1. Install the plugin from a local checkout (or use the plugin manager → Add plugin → local path):

   ```bash
   dsh plugin --profile <profile> add file:/absolute/path/to/dsh-autoharness
   ```

2. Restart DSH (the host half registers the tool and HTTP routes) and refresh the web UI (the client half is loaded as a web module).
3. Ask your agent for a task:

> 用 AutoHarness 跑：给这个博客项目补一个 RSS 订阅接口，/feed.xml 输出最近 20 篇文章，带单测，改完跑通 `pnpm test`。

The agent calls `autoharness_run`; the run appears under **AutoHarness** in the right sidebar. Open **查看进度 →** on the home card, or the task itself, to watch the recursive plan tree and leaf progress. Details: [Install](#install) · [Use](#use) · [FAQ](#faq).

## Install

Requires DSH with the plugin API (`tools`, `webServer`, client slots) and Node.js ≥ 20.

```bash
git clone https://github.com/yongzhangwhu/dsh-autoharness.git

# from a local checkout (recommended while iterating)
dsh plugin --profile <profile> add file:/absolute/path/to/dsh-autoharness

# or install it through the DSH plugin manager (Add plugin → local path)
```

Then restart DSH (the host half registers the tool and the HTTP routes) and refresh the web UI (the client half is loaded as a web module). The **AutoHarness** entry appears in the right sidebar.

Uninstall:

```bash
dsh plugin --profile <profile> remove dsh-autoharness
```

## Use

Ask your agent to run a task with AutoHarness:

> 用 AutoHarness 跑：给这个博客项目补一个 RSS 订阅接口，/feed.xml 输出最近 20 篇文章，带单测，改完跑通 `pnpm test`。

The agent calls:

```jsonc
{
  "task": "给博客项目补一个 RSS 订阅接口 …",
  "type": "code",                  // code | doc | research | data | design | manual
  "acceptance": "GET /feed.xml 返回合法 RSS 2.0\npnpm test 全绿",
  "cwd": "/path/to/project",       // optional: subagents work here
  "resume": "run-mx1a2b3c-d4e",    // optional: continue an existing run
  "force": true                    // optional, resume only: take over an active lease
}
```

| Parameter | Required | Notes |
|---|---|---|
| `task` | one of `task` / `resume` | What to build or research. |
| `resume` | one of `task` / `resume` | Existing `runId`; completed leaf subtrees are skipped, the rest continues. |
| `force` | no | With `resume`: take over an active, unexpired lease instead of returning `409`. Only use it when the previous executor is known to be dead. |
| `type` | no (`code`) | Selects the verifier strategy and rubric. |
| `acceptance` | no | One criterion per line; becomes part of the verifier prompt. |
| `cwd` | no | Working directory for the spawned subagents. |

> The panel's **New task** wizard is a UI preview with mock data. Real runs are started from the conversation (the tool needs an agent context). The **Task list → task → detail** flow shows real runs.

### Panel

| Page | What it shows |
|---|---|
| Home | Currently running task, totals, success rate, recent tasks (leaf progress, duration, failures, warnings, plan-quality `planQuality` line), **查看进度 →** |
| Task list | Runs grouped into running / done / failed-or-interrupted, with status, leaf and step counts, current leaf, time, a leaf progress bar, duration, failed and warning counts, the plan-quality line, two-step delete |
| Task detail | Full task text, acceptance criteria, leaf progress card (done/total, %, current leaf, duration, failures, warnings), pass counters, plan quality (`计划质量 <score> · 阈值 <t> · 维度 … · 主要缺口 …`), recursive plan tree (each leaf with its verify contract, plus `质量不足` markers), flattened plan, execution trace (planner / executor / verifier / reflector), failure + reason + manual resume card for `error`/`partial` runs, error + stack, delete |
| Guide | In-app explanation of the five-stage flow and core concepts |

Runs left in `planning` / `executing` when DSH stops are marked `interrupted` on the next start, so the panel never shows a phantom "running" task. Polling follows the selected run and stops as soon as the run ends; the task list distinguishes loading, empty and failed states (with a retry button), and the home recent list distinguishes loading from empty.

### Screenshots

The repository ships the workflow poster at the top of this file; the panel itself is best shown as three screenshots. They are **placeholders** (截图占位) — a PR can fill them in without touching this file by using exactly these paths and alt texts:

<!-- 截图占位 / screenshot placeholders:
     <img src="docs/screenshots/panel-home.png" alt="AutoHarness panel — home page: running task, totals and recent tasks with leaf progress">
     <img src="docs/screenshots/panel-list.png" alt="AutoHarness panel — task list with leaf progress bars, durations, failures and warnings">
     <img src="docs/screenshots/panel-detail.png" alt="AutoHarness panel — task detail: plan tree, leaf progress and failure/resume card">
-->

| Placeholder path | `alt` text | Capture |
|---|---|---|
| `docs/screenshots/panel-home.png` | AutoHarness panel — home page: running task, totals and recent tasks with leaf progress | Home tab with one live run and a few finished runs |
| `docs/screenshots/panel-list.png` | AutoHarness panel — task list with leaf progress bars, durations, failures and warnings | Task list grouped by running / done / failed |
| `docs/screenshots/panel-detail.png` | AutoHarness panel — task detail: plan tree, leaf progress and failure/resume card | A `partial` run's plan step, with the tree expanded |

## Tool timeout

`autoharness_run` declares a cooperative tool-call timeout, so a long run is not killed by the host with an opaque error. The default is **8 hours**; override it, in order of precedence:

1. plugin config `toolTimeoutMs` (when the profile passes one),
2. `~/.dsh/autoharness-config.json`: `{ "toolTimeoutMs": 14400000 }`,
3. environment variable `AH_TOOL_TIMEOUT_MS`.

Values are milliseconds and are clamped to Node's timer limit (~24.8 days). The timeout is read when the plugin loads, so reload the plugin after changing it. A call cut off by the deadline returns `TOOL_TIMEOUT`; the run keeps its persisted state, and `resume` skips completed leaves.

## Budget and adaptive leaf cost

Single-execution budget limits are configurable. Precedence is plugin config >
`~/.dsh/autoharness-config.json` > environment variable > default:

| Setting | Default | Config key(s) | Env var | Clamp |
|---|---|---|---|---|
| Calls per execution | `90` | `maxCalls` / `budget.maxCalls` | `AH_MAX_CALLS` | `20`–`600` |
| Max plan depth | `5` | `maxDepth` / `budget.maxDepth` | `AH_MAX_DEPTH` | `2`–`8` |
| Planning calls | `floor(calls × 0.4)` (36) | `planBudget` / `budget.planBudget` | `AH_PLAN_BUDGET` | `1`–`floor(calls × 0.5)` |
| Planning leaf cap | `floor((calls − planBudget) / 2)` (27) | `maxLeaves` / `budget.maxLeaves` | `AH_MAX_LEAVES` | `1`–`400` |

The effective values are written to `run.budget` and shown by the tool output, `/state`,
the runs list route and the panel.

The final leaf cap divides the remaining budget by an adaptive per-leaf cost divisor:
`divisor = clamp(ewmaCallsPerLeaf, 2, 8)`. After every finished leaf the host folds its
actual call count into `run.costModel` (`ewmaCallsPerLeaf`, `samples`, `divisor`,
`divisorSource`) with an EWMA coefficient of `0.3`; the model is persisted with the run
and the measured cap is exposed as `run.dynamicLeafCap`. The model is per run, so a new
plan starts from the default divisor `2` and stays reproducible.

## Multi-deliverable plans and plan quality（多交付物与计划质量）

Both checks run at the planning gate, before any executor call.

**Multi-deliverable enforcement.** Deliverables are extracted from `task` and
`acceptance` (newlines, `；`/`;`, numbered list prefixes, and `和/以及/分别/、`
when every segment is a concrete action). If the whole tree has exactly one leaf
while at least 3 deliverables (or a multi-action sentence) were found, the plan
is invalid: the planner is asked once for a JSON deliverable list, then up to 2
times to re-split into **≥ 2 executable children** with non-empty `verify` that
covers every deliverable. A successful split replaces the single leaf; a failed
one marks the run `contract-gap`, keeps the leaf `pending` (not executed) and
records a `contract-deliverables` / `contract-gap` warning. `state.deliverableGate`
keeps the check result, the deliverable list, the attempt count and
`resolved`.

**Plan quality gate.** `computePlanQuality` returns a 0–1 score with four
weighted dimensions: `coverage` 0.4, `granularity` 0.25, `dependency` 0.2,
`verifiability` 0.15, plus `gaps[]` entries such as `uncovered-deliverable`,
`coarse-leaf`, `bad-dependency` and `unverifiable-leaf`. The gate applies when at
least 2 deliverables were found (a single-deliverable task has nothing to
split); the score is still recorded when the gate is off. Below the threshold the
planner re-splits up to `maxReplans` times; if the score is still below, every
leaf gets `qualityGap`, stays `pending`, a `plan-quality` warning and a
「质量不足」 step are recorded, and the run ends at most `partial`.

| Setting | Default | Override |
|---|---|---|
| `planQualityThreshold` | `0.6` | plugin config `planQualityThreshold` / `planQuality.threshold`, `~/.dsh/autoharness-config.json`, or `AH_PLAN_QUALITY_THRESHOLD` |
| Re-split budget | `maxReplans` (default `3`) | `config.replan.maxReplans` / `AH_MAX_REPLANS` (`0` disables re-splitting) |

Threshold resolution order is plugin config > config file > environment >
default, and values are clamped to `[0, 1]`. `run.planQuality` /
`state.planQuality` holds `score`, `dimensions`, `weights`, `gaps`, `gapCount`,
`threshold`, `passed`, `enforced`, `qualityGap`, `resplitAttempts`,
`maxAttempts`, `leafCount` and `at`; `run.planQualityThreshold` is the effective
threshold. The tool output prints one `计划质量：<score> / 阈值 <t>` line with the
four dimensions plus the top gaps, and the panel shows the same line on the home
card, the task list and the task detail (older runs without `planQuality` render
nothing extra).

## Lease and concurrent resume

Each run has a single writer: before executing, the host claims a short-lived
**execution lease** on the run (`{owner, acquiredAt, expiresAt, heartbeatAt}`). A second
executor or `resume` against an active lease is refused with `409` instead of corrupting
the run.

| Setting | Default | Override |
|---|---|---|
| `leaseTtlMs` | `120000` (2 minutes) | plugin config, `~/.dsh/autoharness-config.json`, or `AH_LEASE_TTL_MS` |
| `leaseHeartbeatMs` | `30000` (30 seconds) | `leaseHeartbeatMs` / `AH_LEASE_HEARTBEAT_MS` |
| `maxLeaseTtlMs` (legacy threshold; config key `leaseMaxTtlMs`) | `600000` (10 minutes) | `leaseMaxTtlMs` / `AH_LEASE_MAX_TTL_MS` |

While a run executes, a heartbeat every 30 seconds pushes `expiresAt` forward, so a live
run keeps its lease. If the process dies, the heartbeat stops and the lease expires after
at most one TTL.

`resume` (tool `autoharness_run({ resume, force? })` or `POST /autoharness/api/resume`)
returns **`409`** while the lease is active and unexpired; nothing is changed. A lease is
taken over when it has expired, when `expiresAt - acquiredAt` exceeds `maxLeaseTtlMs`
(a **legacy** lease — older releases used an 8-hour TTL, and such a window cannot belong
to a current lease), or when `force: true` is passed. Take over an active lease only when
you know the previous executor is dead:

```bash
curl -X POST http://127.0.0.1:<port>/autoharness/api/resume \
  -H 'content-type: application/json' \
  -d '{"runId":"run-…","force":true}'
```

Startup migration follows the same rule: on a cold start, leftover `planning` /
`executing` runs are marked `interrupted` and only **legacy** leases are cleared. A
current short-TTL lease is kept, so a cold start or plugin hot reload never strips the
lease from a loop that is still alive.

## HTTP API

The panel is just a client of these routes; they are stable enough to build your own dashboard on.

| Method | Path | Description |
|---|---|---|
| `GET` | `/autoharness/api/state` | Full state of the newest run; `?run=<runId>` for a specific run |
| `GET` | `/autoharness/api/v1/runs` | Run list (`runId`, `task`, `type`, `status`, `phase`, `createdAt`, `updatedAt`, `current`, `currentDisplay`, `planCount`, `stepCount`, `warningCount`, `leafTotal`, `leafDone`, `leafFail`, `leafPercent`, `durationMs`) |
| `GET` | `/autoharness/api/v2/runs` | Same payload as `v1/runs`, registered through `ctx.effect` so it picks up new fields after a plugin hot reload; the panel tries it first |
| `POST` | `/autoharness/api/delete` | `{ "runId": "…" }` — delete a run |
| `POST` | `/autoharness/api/start` | `{ "task", "type", "acceptance" }` — inject the task as a user message so the current session agent calls the tool itself; returns `{ submitted: true }` (409 without an active agent). The panel uses `/autoharness/api/v2/start`, which is effect-scoped so a plugin hot reload can replace its handler |
| `POST` | `/autoharness/api/pause` | `{ "runId": "…" }` — request a pause; sets `pauseRequested` and returns `{ "paused": true, "runId": "…", "immediate": false }`. The running loop stops at the next leaf boundary. A run with no active loop (`done` / `partial` / `error` / `interrupted`) becomes `paused` immediately (`immediate: true`). `405` for other methods, `400` without `runId`, `404` for an unknown run |
| `POST` | `/autoharness/api/resume` | `{ "runId": "…", "force": false }` — arbitrate the [execution lease](#lease-and-concurrent-resume) first (`409` while the lease is active and unexpired; `force: true` takes it over), then clear `pauseRequested` and inject a user message asking the session agent to call `autoharness_run({ resume: "<runId>" })`; returns `{ "submitted": true, "runId": "…", "agentId": "…" }` (`409` also without an active agent, `404` unknown run, `400` without `runId`). Both pause and resume are registered through `ctx.effect` so a plugin hot reload can replace them |

Pausing is **cooperative and only takes effect at leaf boundaries**: an in-flight
executor / verifier is allowed to finish, already `done` / `fail` leaves keep their
status, and every unfinished node falls back to `pending`. The run is stored as
`paused` (not an error), and `resume` executes the remaining leaves without
re-planning. From a shell:

```bash
curl -X POST http://127.0.0.1:<port>/autoharness/api/pause  -H 'content-type: application/json' -d '{"runId":"run-…"}'
curl -X POST http://127.0.0.1:<port>/autoharness/api/resume -H 'content-type: application/json' -d '{"runId":"run-…"}'
```

## How it works

```
requirement
   │
   ▼
planner ── decide: leaf, or children to recurse into?
   │        {"leaf": true, "goal": "...", "verify": "..."}
   │        {"leaf": false, "children": [...]}
   │
   ├─ children leaf:true  → executable leaf (no extra planner call)
   └─ children leaf:false → recurse until it becomes a leaf
   │
   ▼  for every leaf, in array order
executor ── implement ──► verifier ── PASS ──► done
   ▲                         │
   └──── reflect & retry ◄───┘ FAIL (up to 3 attempts)

parent.status = done | partial | fail   (rolled up from children)
run.status    = done | partial          (run never becomes "fail")
```

- The loop lives in host code (`index.js`), not in a model prompt, so it is deterministic.
- Every role is a **fresh subagent** (`startActivation` + `delivery: "caller"`); no cross-turn context leaks into the next role.
- Planning and execution share a budget of 90 subagent calls: planning may use at most 36 (40%), max depth is 5, and the **planning-time coarse** leaf cap is `(90 - 36) / 2 = 27`. After planning, the final cap is recomputed from the calls actually used: `max(1, floor((90 - planningCalls) / 2))` — up to 44 when `planningCalls ≥ 1` (45 is only the theoretical value when `planningCalls = 0`), so 28 leaves planned in one call all run in one pass. Leaves above the final cap get `overCap: true` and stay `pending` — they are **not executed in this run**, so the run ends as `partial` with a warning. `resume` starts with a fresh budget, clears `overCap`, and executes those leaves. If execution still runs out of budget mid-run, remaining non-over-cap leaves are kept as `pending`, the run ends as `partial`, and an `execution-budget` warning is recorded instead of an error. Done runs keep their historical warnings in the detail view; the task-list badge is only shown for non-done runs.
- Planner output is never truncated: 6 children means 6 children; more than 8 or more than the leaf cap only records a warning (over-cap leaves stay `pending` with `overCap`, nothing is dropped).
- **Multi-deliverable gate (P2):** a single-leaf plan for a multi-deliverable task is rejected before execution. The gate asks for a deliverable list, then (up to 2 retries) for ≥ 2 executable children covering every deliverable; if that fails the leaf is `contract-gap` and stays `pending`, and `state.deliverableGate` records the check, the list and the attempt count.
- **Plan quality gate (P3):** the plan is scored 0–1 (`coverage` 0.4, `granularity` 0.25, `dependency` 0.2, `verifiability` 0.15). Below `planQualityThreshold` (default `0.6`) it re-splits within `maxReplans`; a still-low plan marks every leaf `qualityGap`, records a `plan-quality` warning, skips those leaves and ends the run at most `partial`. `state.planQuality` / tool output / panel carry `score`, `dimensions`, `gaps` and the threshold.
- State is written to disk after meaningful steps (including each planning split), which is what makes `resume` possible. Legacy runs with `phases[].increments` are migrated to leaf children on resume.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the data model, statuses and verification strategies.

## Scope

Implemented: real execution engine, recursive planning down to executable leaves, per-type verification, retry/reflect, resume + legacy migration, persistent run state, web routes, panel.

Not implemented (kept in [docs/DESIGN.md](docs/DESIGN.md) as the original design): human gates (plan review / pause / stop), budget editing, git snapshots per leaf, pause/resume from the panel, SQLite ledger.

## Development

No build step: the host half is plain ESM (`index.js`), the client half is a browser module (`client.js`) loaded by the DSH client loader.

```bash
npm test          # plan tree + plan gate + decomposition/plan quality + integration + self-iteration + panel + host route + verdict + responsive/a11y harnesses
npm run preview   # render the detail page to test/out/run-detail.html
```

| Test | Covers |
|---|---|
| `test/plan-tree.mjs` | Pure plan-tree logic with a scripted fake planner: parse aliases/fences/arrays, leaf-vs-split decision, depth/budget/leaf-cap stops, no truncation, id uniqueness, status rollup, legacy migration, panel view (no duplicated leaf id) |
| `test/plan-gate.mjs` | B2/B5 contract visibility: `parseNodePlanResult` returns `reason: "parse-error"`, unparseable planner output degrades with a warning + step + `degraded` flag, depth-limited weak contracts (`weakContract` / `depth-leaf-weak`), plan gate placeholder / parse-degraded gaps, one re-split attempt, unresolved placeholder leaves are not executed and the run stays `partial`; P2/P3 gates: single-leaf multi-deliverable plan → `contract-gap` with deliverable list + re-split, plan-quality re-split, still-low score marks `qualityGap` leaves and skips them |
| `test/decomposition.mjs` | Pure decomposition/quality helpers: deliverable extraction (newlines, `；`, numbering, `和/以及/分别/、`), `hasMultiDeliverableText`, `validateDecomposition` (accepts root / `{tree}` / `phases`), deliverable-list parsing (JSON array, code fences, surrounding prose, wrapped object), `validateDeliverablePlan` (≥ 2 executable children, non-empty `verify`, coverage), `computePlanQuality` (four weighted dimensions, gaps, threshold override/flip, coarse leaf, bad deps, empty tree), threshold normalization and weights summing to 1 |
| `test/budget-cost.mjs` | B3/B4 budget and cost model: config > file > env > default precedence, clamps (calls 20–600, depth 2–8, planBudget ≤ 0.5 × calls, maxLeaves), effective values in tool output / `/state` / list route / panel, EWMA per-leaf cost with divisor 2–8 persisted in `run.costModel`, final vs measured leaf caps |
| `test/integration-recursive.mjs` | Real `autoharness_run` loop with fake subagents: recursive split → serial leaf execution, sibling failure does not block, rollup → run status, over-cap leaves skipped then completed on resume, execution-budget exhaustion keeps pending leaves, resume skips done, legacy migration, half-tree replanning, `syncPlanState` panel derivation |
| `test/panel-harness.mjs` | Panel rendering and navigation with a minimal React shim + fake `fetch`: task list, done/running/error/interrupted/tree detail, no duplicate leaf row, polling does not overwrite the selected run, back navigation; empty-task / HTTP 409 / network error / waiting / auto-jump wizard states; two-step delete; loading and empty list placeholders; leaf progress fixtures (list + detail); plan-quality line (`planQuality`: score, threshold, dimensions, gaps, `质量不足`) and its absence on legacy runs; polling stays active only for live runs |
| `test/host-routes.mjs` | Host web routes with a temp `HOME` copy of the run file: route registration, list/detail, 404, startup `interrupted` marking, file left untouched elsewhere |
| `test/self-iteration.mjs` | Self-iteration loop with fake subagents: plan gate marks placeholder/uncovered contracts as `contract-gap`, run-level acceptance keeps a half-done run `partial`, `usage.calls/byRole/elapsedMs` and `maxRunCalls` cut-off, concurrent `resume` returns 409 and executes once, usage accumulates across resume, bounded auto-resume (≤2 rounds, never reruns done leaves) |
| `test/verdict.mjs` | `judgeVerdict` regression cases (VERDICT line, MAIN_EXIT, negative tests, no VERDICT → FAIL) |
| `test/responsive-a11y.mjs` | Renders home/list/detail/wizard through `render-preview`, then statically checks overflow containers, `:focus-visible`, `aria-label`s and focusable markup at 375×900; when Chrome/Edge/Chromium is available it also measures `scrollWidth <= clientWidth` and real Tab/focus behaviour over CDP (no extra dependency; browser part is skipped cleanly when no browser is installed) |

To try the tests against your own history:

```bash
AH_RUNS=~/.dsh/autoharness-runs.json node test/panel-harness.mjs
AH_RUNS=~/.dsh/autoharness-runs.json node test/host-routes.mjs
AH_RUNS=~/.dsh/autoharness-runs.json AH_RUN=<runId> node test/render-preview.mjs
```

Project layout:

```
dsh-autoharness/
├─ index.js              # host half: tool + run store + web routes
├─ lib/plan-tree.mjs     # pure recursive plan tree + injected-spawn planner
├─ client.js             # browser half: sidebar panel + task detail
├─ cordis.patch.yml      # bundle layer that inserts the host plugin
├─ package.json          # dsh.bundle.patch + dsh.client metadata
├─ docs/                 # architecture, original design notes, screenshots
└─ test/                 # no-browser harnesses + fixtures
```

## FAQ

### How do I resume a run?（如何续跑）

A run that ended as `partial` or `error` does not retry by itself: terminal runs stop polling, and the panel never calls `resume` for you. Open the task in the panel — the **Failure & resume** card lists the failed leaves with the verifier's reason and the reflector's suggestion, the pending leaves (`overCap` or budget-exhausted), the `runId`, and a **复制 runId** button. Then tell the agent:

> 续跑 run-mx1a2b3c-d4e

or call the tool directly with `{"resume": "run-mx1a2b3c-d4e"}`. `resume` skips every completed leaf subtree, starts a fresh subagent budget, clears `overCap`, and executes only the failed and pending leaves. A `done` run with nothing failed or pending shows no resume card.

### How do I watch progress?（如何看进度）

- **In the panel** — open **AutoHarness** in the right sidebar while a run is active. The home live card has **查看进度 →**; the task list and the task detail both show a leaf progress bar (`已完成 N/M 叶子 · %`), the current leaf display id, run duration, failed leaves and warnings.
- **Behind it** — the detail page polls `/autoharness/api/state?run=<runId>` every 2.5 s, the list polls `/autoharness/api/v1/runs` every 4 s, and polling stops as soon as the run reaches `done` / `partial` / `error` / `interrupted`; selecting the run again restarts it.
- **Your own dashboard** — the same numbers are in the [HTTP API](#http-api): `leafTotal`, `leafDone`, `leafFail`, `leafPercent`, `durationMs`.

## Contributing

Issues and PRs are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Please run `npm test` before opening a PR.

## License

[MIT](LICENSE) © 2026 AutoHarness contributors.

## Acknowledgements

The design follows the ideas of:

> Yan, H., Su, M., Zhang, H., Li, Z., Zhang, C., Zhang, S., Chen, Y., Bai, L., & Hu, S. (2026). *Harness-of-Harness: Multi-Day Autonomous Software Development with Continual Improvement*. arXiv preprint [arXiv:2609.01481](https://arxiv.org/abs/2609.01481).

This plugin is an independent implementation and is not affiliated with the paper's authors.
