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
- **Independent verification** — the verifier is a fresh subagent that must actually run the check and answer `VERDICT: PASS|FAIL`, with a per-task-type scoring rubric (`code`, `doc`, `research`, `data`, `design`, `manual`).
- **Reflect-and-repair** — up to 3 attempts per leaf; a failure produces a reflector diagnosis that is fed into the "fix" prompt.
- **Resumable** — `resume: "<runId>"` continues a run from its first unfinished leaf (after a timeout, a crash or a DSH restart); older two-level runs are migrated to leaf children automatically.
- **Live panel** — home, task list, and a per-task detail view (recursive plan tree, leaf status, execution trace, errors). Progress refreshes every 2.5 s while a run is active.
- **Local by default** — state lives in `~/.dsh/autoharness-runs.json`; nothing is uploaded anywhere by the plugin.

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
  "resume": "run-mx1a2b3c-d4e"     // optional: continue an existing run
}
```

| Parameter | Required | Notes |
|---|---|---|
| `task` | one of `task` / `resume` | What to build or research. |
| `resume` | one of `task` / `resume` | Existing `runId`; completed leaf subtrees are skipped, the rest continues. |
| `type` | no (`code`) | Selects the verifier strategy and rubric. |
| `acceptance` | no | One criterion per line; becomes part of the verifier prompt. |
| `cwd` | no | Working directory for the spawned subagents. |

> The panel's **New task** wizard is a UI preview with mock data. Real runs are started from the conversation (the tool needs an agent context). The **Task list → task → detail** flow shows real runs.

### Panel

| Page | What it shows |
|---|---|
| Home | Currently running task, totals, success rate, recent tasks |
| Task list | Runs grouped into running / done / failed-or-interrupted, with status, leaf and step counts, current leaf, time |
| Task detail | Full task text, acceptance criteria, current leaf, pass counters, recursive plan tree (each leaf with its verify contract), flattened plan, execution trace (planner / executor / verifier / reflector), error + stack, delete |
| Guide | In-app explanation of the five-stage flow and core concepts |

Runs left in `planning` / `executing` when DSH stops are marked `interrupted` on the next start, so the panel never shows a phantom "running" task.

## HTTP API

The panel is just a client of these routes; they are stable enough to build your own dashboard on.

| Method | Path | Description |
|---|---|---|
| `GET` | `/autoharness/api/state` | Full state of the newest run; `?run=<runId>` for a specific run |
| `GET` | `/autoharness/api/v1/runs` | Run list (`runId`, `task`, `type`, `status`, `phase`, `createdAt`, `updatedAt`, `current`, `planCount`, `stepCount`) |
| `POST` | `/autoharness/api/delete` | `{ "runId": "…" }` — delete a run |
| `POST` | `/autoharness/api/start` | `{ "task", "type", "acceptance" }` — inject the task as a user message so the current session agent calls the tool itself; returns `{ submitted: true }` (409 without an active agent). The panel uses `/autoharness/api/v2/start`, which is effect-scoped so a plugin hot reload can replace its handler |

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
- State is written to disk after meaningful steps (including each planning split), which is what makes `resume` possible. Legacy runs with `phases[].increments` are migrated to leaf children on resume.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the data model, statuses and verification strategies.

## Scope

Implemented: real execution engine, recursive planning down to executable leaves, per-type verification, retry/reflect, resume + legacy migration, persistent run state, web routes, panel.

Not implemented (kept in [docs/DESIGN.md](docs/DESIGN.md) as the original design): human gates (plan review / pause / stop), budget editing, git snapshots per leaf, pause/resume from the panel, SQLite ledger.

## Development

No build step: the host half is plain ESM (`index.js`), the client half is a browser module (`client.js`) loaded by the DSH client loader.

```bash
npm test          # plan tree + integration + panel + host route + verdict harnesses
npm run preview   # render the detail page to test/out/run-detail.html
```

| Test | Covers |
|---|---|
| `test/plan-tree.mjs` | Pure plan-tree logic with a scripted fake planner: parse aliases/fences/arrays, leaf-vs-split decision, depth/budget/leaf-cap stops, no truncation, id uniqueness, status rollup, legacy migration, panel view (no duplicated leaf id) |
| `test/integration-recursive.mjs` | Real `autoharness_run` loop with fake subagents: recursive split → serial leaf execution, sibling failure does not block, rollup → run status, over-cap leaves skipped then completed on resume, execution-budget exhaustion keeps pending leaves, resume skips done, legacy migration, half-tree replanning, `syncPlanState` panel derivation |
| `test/panel-harness.mjs` | Panel rendering and navigation with a minimal React shim + fake `fetch`: task list, done/running/error/interrupted/tree detail, no duplicate leaf row, polling does not overwrite the selected run, back navigation |
| `test/host-routes.mjs` | Host web routes with a temp `HOME` copy of the run file: route registration, list/detail, 404, startup `interrupted` marking, file left untouched elsewhere |
| `test/verdict.mjs` | `judgeVerdict` regression cases (VERDICT line, MAIN_EXIT, negative tests) |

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

## Contributing

Issues and PRs are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Please run `npm test` before opening a PR.

## License

[MIT](LICENSE) © 2026 AutoHarness contributors.

## Acknowledgements

The design follows the ideas of:

> Yan, H., Su, M., Zhang, H., Li, Z., Zhang, C., Zhang, S., Chen, Y., Bai, L., & Hu, S. (2026). *Harness-of-Harness: Multi-Day Autonomous Software Development with Continual Improvement*. arXiv preprint [arXiv:2609.01481](https://arxiv.org/abs/2609.01481).

This plugin is an independent implementation and is not affiliated with the paper's authors.
