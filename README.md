# dsh-autoharness

[![ci](https://github.com/yongzhangwhu/dsh-autoharness/actions/workflows/ci.yml/badge.svg)](https://github.com/yongzhangwhu/dsh-autoharness/actions/workflows/ci.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> Autonomous, verifiable task execution for [DeepSeek Harness](https://github.com/deepseek-ai) — plan → execute → verify → reflect, inside one tool call.

[简体中文](README.zh-CN.md) · [Design notes](docs/DESIGN.md) · [Architecture](docs/ARCHITECTURE.md)

![AutoHarness panel — task detail](docs/screenshots/detail-live.png)

A DSH plugin that turns "one-shot subagent calls" into a loop: a planner splits the request into phases and small *verifiable increments*, an executor implements each increment, an independent verifier checks the acceptance criteria, and a reflector writes a diagnosis when verification fails so the next attempt can fix it. Everything runs without human gates and is recorded, so you can watch it live in the bundled panel or inspect it later.

It is a practical implementation of the ideas behind **Harness-of-Harness** (see [Acknowledgements](#acknowledgements)) on top of DSH's subagent runtime.

---

## What you get

- **One tool, whole loop** — `autoharness_run` plans, executes, verifies and retries; the caller just gets a `runId`, the plan and every step.
- **Two-level breakdown** — requirement → 2–5 phases → 2–4 increments per phase, each increment carrying a concrete `verify` contract (a command, an assertion, a checklist item).
- **Independent verification** — the verifier is a fresh subagent that must actually run the check and answer `VERDICT: PASS|FAIL`, with a per-task-type scoring rubric (`code`, `doc`, `research`, `data`, `design`, `manual`).
- **Reflect-and-repair** — up to 3 attempts per increment; a failure produces a reflector diagnosis that is fed into the "fix" prompt.
- **Resumable** — `resume: "<runId>"` continues a run from its first unfinished phase/increment (after a timeout, a crash or a DSH restart).
- **Live panel** — home, task list, and a per-task detail view (phases, increments, verification status, execution trace, errors). Progress refreshes every 2.5 s while a run is active.
- **Local by default** — state lives in `~/.dsh/autoharness-runs.json`; nothing is uploaded anywhere by the plugin.

## Screenshots

| Home | Task list |
|---|---|
| ![Home](docs/screenshots/home.png) | ![Task list](docs/screenshots/tasks.png) |

| Running task detail | Finished task detail | Failed run |
|---|---|---|
| ![Running](docs/screenshots/detail-live.png) | ![Done](docs/screenshots/detail-done.png) | ![Error](docs/screenshots/detail-error.png) |

> Screenshots are rendered from `test/fixtures/demo-runs.json` (fictional data) by `test/render-preview.mjs`.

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
| `resume` | one of `task` / `resume` | Existing `runId`; completed phases/increments are skipped, the rest continues. |
| `type` | no (`code`) | Selects the verifier strategy and rubric. |
| `acceptance` | no | One criterion per line; becomes part of the verifier prompt. |
| `cwd` | no | Working directory for the spawned subagents. |

> The panel's **New task** wizard is a UI preview with mock data. Real runs are started from the conversation (the tool needs an agent context). The **Task list → task → detail** flow shows real runs.

### Panel

| Page | What it shows |
|---|---|
| Home | Currently running task, totals, success rate, recent tasks |
| Task list | Runs grouped into running / done / failed-or-interrupted, with status, increment and step counts, current increment, time |
| Task detail | Full task text, acceptance criteria, current increment, pass counters, phases & increments (each with its verify contract), plan, execution trace (planner / executor / verifier / reflector), error + stack, delete |
| Guide | In-app explanation of the five-stage flow and core concepts |

Runs left in `planning` / `executing` when DSH stops are marked `interrupted` on the next start, so the panel never shows a phantom "running" task.

## HTTP API

The panel is just a client of these routes; they are stable enough to build your own dashboard on.

| Method | Path | Description |
|---|---|---|
| `GET` | `/autoharness/api/state` | Full state of the newest run; `?run=<runId>` for a specific run |
| `GET` | `/autoharness/api/v1/runs` | Run list (`runId`, `task`, `type`, `status`, `phase`, `createdAt`, `updatedAt`, `current`, `planCount`, `stepCount`) |
| `POST` | `/autoharness/api/delete` | `{ "runId": "…" }` — delete a run |

## How it works

![How AutoHarness works](docs/workflow-poster.png)

*Four small roles share one verifiable loop: the planner picks one increment, the executor builds it, an independent verifier runs the check, and a failed increment goes to the reflector before being retried. Every pass is stacked into the project; the run ends only when the original acceptance criteria are met.*

```
requirement
   │
   ▼
planner ── 2–5 phases (each independently acceptable)
   │
   ▼  for every phase
planner ── 2–4 verifiable increments {id, goal, verify}
   │
   ▼  for every increment
executor ── implement ──► verifier ── PASS ──► done
   ▲                         │
   └──── reflect & retry ◄───┘ FAIL (up to 3 attempts)
```

- The loop lives in host code (`index.js`), not in a model prompt, so it is deterministic.
- Every role is a **fresh subagent** (`startActivation` + `delivery: "caller"`); no cross-turn context leaks into the next role.
- A run has a budget of 90 subagent calls; hitting it fails the run with a clear error instead of looping forever.
- State is written to disk after every meaningful step, which is what makes `resume` possible.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the data model, statuses and verification strategies.

## Scope

Implemented: real execution engine, two-level planning, per-type verification, retry/reflect, resume, persistent run state, web routes, panel.

Not implemented (kept in [docs/DESIGN.md](docs/DESIGN.md) as the original design): human gates (plan review / pause / stop), budget editing, git snapshots per increment, pause/resume from the panel, SQLite ledger.

## Development

No build step: the host half is plain ESM (`index.js`), the client half is a browser module (`client.js`) loaded by the DSH client loader.

```bash
npm test          # panel interaction harness + host route harness (self-contained fixtures)
npm run preview   # render the detail page to test/out/run-detail.html
```

| Test | Covers |
|---|---|
| `test/panel-harness.mjs` | Panel rendering and navigation with a minimal React shim + fake `fetch`: task list, done/running/error/interrupted detail, polling does not overwrite the selected run, back navigation |
| `test/host-routes.mjs` | Host web routes with a temp `HOME` copy of the run file: route registration, list/detail, 404, startup `interrupted` marking, file left untouched elsewhere |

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
