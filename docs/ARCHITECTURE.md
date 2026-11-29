# Architecture

AutoHarness is a two-part DSH plugin: a host half that runs the loop, and a browser
half that renders it. They talk over three small HTTP routes.

```
┌──────────────────────────── DSH host ────────────────────────────┐
│                                                                  │
│  index.js                                                        │
│   ├─ autoharness_run tool ──► run loop ──► subagents (spawn)      │
│   │                             │                                │
│   ├─ run store (globalThis) ◄───┘  + ~/.dsh/autoharness-runs.json │
│   └─ web routes: /state /v1/runs /delete                         │
│                                                                  │
└──────────────────────────────┬───────────────────────────────────┘
                               │ same-origin fetch, poll 2.5 s
┌──────────────────────────────┴───────────────────────────────────┐
│  client.js (browser module)                                      │
│   sidebar.panellist → "AutoHarness"                              │
│   main slot → <Panel> (home / tasks / detail / guide)            │
└──────────────────────────────────────────────────────────────────┘
```

## Host half — `index.js`

`apply(ctx)` does three things:

1. **Loads persisted runs** (`loadRuns`) from `~/.dsh/autoharness-runs.json` into a
   `globalThis` store, then marks stale `planning` / `executing` runs as
   `interrupted` (see [Startup](#startup-and-interrupted-runs)).
2. **Registers the tool** `autoharness_run` (schema, renderer, `execute`).
3. **Registers the routes** on `ctx.get("webServer")` and a system-prompt section that
   tells the agent when the tool is worth using.

The store is keyed on `globalThis.__dsh_autoharness_store__` so that a plugin reload
inside the same process shares state with the previous instance instead of starting
empty.

### Run state model

```jsonc
{
  "runId": "run-mx1a2b3c-d4e",
  "task": "给博客项目补一个 RSS 订阅接口 …",
  "type": "code",                 // code | doc | research | data | design | manual
  "acceptance": "GET /feed.xml 返回合法 RSS 2.0\npnpm test 全绿",
  "status": "executing",          // see statuses below
  "phase": "executing",           // coarse phase: planning | executing | done
  "current": "P1-A2",             // increment currently being worked on
  "createdAt": 1795964400000,
  "updatedAt": 1795965960000,
  "phases": [
    {
      "id": "P1",
      "title": "Feed 渲染层",
      "goal": "把文章数据转成合法的 RSS 2.0 XML",
      "verify": "check-feed 脚本校验通过",
      "status": "executing",
      "increments": [
        { "id": "P1-A1", "goal": "…", "verify": "…", "status": "done" },
        { "id": "P1-A2", "goal": "…", "verify": "…", "status": "pending" }
      ]
    }
  ],
  "plan": [                       // flattened view of all increments
    { "id": "P1-A1", "goal": "…", "verify": "…", "status": "done" }
  ],
  "steps": [                      // execution trace, append-only
    { "agent": "planner", "label": "拆解项目阶段", "status": "done", "detail": "2 个阶段" }
  ],
  "error": "…",                   // present when status === "error"
  "stack": "…"
}
```

Runs written by older versions may have `plan` but no `phases`, and plan items
without `status`. The panel handles both shapes (see [Client half](#client-half--clientjs)).

### Statuses

| Status | On | Meaning |
|---|---|---|
| `planning` | run | planner is splitting the requirement into phases |
| `executing` | run / phase | loop is running |
| `pending` | phase / increment | not started |
| `done` | run / phase / increment / step | passed |
| `partial` | run / phase | finished, but not every increment/phase passed |
| `fail` | phase / increment / step | verification failed (increment: after 3 attempts) |
| `error` | run | the loop threw (budget exceeded, subagent failure, …) |
| `interrupted` | run | left unfinished when DSH stopped |

### Execution loop

```
spawn(planner)            → 2–5 phases
for each phase (skip if status === "done"):
    if phases have no increments yet:
        spawn(planner)    → 2–4 increments {id, goal, verify}
    for each increment (skip if status === "done"):
        attempts = 0
        do:
            spawn(executor)            // implement / fix with previous feedback
            spawn(verifier)            // must output "VERDICT: PASS|FAIL"
            attempts++
            if FAIL and attempts < 3:  spawn(reflector) → feedback
        until PASS or attempts == 3
    phase.status = done | partial | fail
plan = flatten(phases.increments)
run.status = done | partial
```

Every role is a **fresh subagent** started with
`ctx.get("subagents").startActivation({ provider: "spawn", delivery: "caller", parent: exec.agent, signal: exec.signal, cwd })`
and awaited through `act.result`. Because `delivery` is `caller`, the loop owns the
await and does not depend on parent-agent notifications.

A run is limited to **90 subagent calls** (`MAX_CALLS`); going over fails the run with
an explicit error instead of looping indefinitely. The tool timeout is one hour, and
`resume` exists for the cases where even that is not enough.

### Verification strategies

`VERIFY_STRATEGY` and `VERIFY_RUBRIC` pick a prompt and a scoring table per task type:

| Type | Verifier emphasis | Rubric highlights |
|---|---|---|
| `code` | actually run the command/test, report the exit code | command really executed (hard), exit 0 (hard), assertion met, not hard-coded |
| `doc` | structure, coverage, no placeholders | sections complete, covers requirement, no TODO/占位 |
| `research` | spot-check 1–2 sources, no fabrication | claims sourced, sources real, no invented links |
| `data` | schema, ranges, missing values | format, fields, ranges, anomalies |
| `design` | layout/hierarchy/contrast, screenshot if possible | layout, hierarchy/color/spacing, elements visible and non-overlapping |
| `manual` | best judgement, mark uncertainty | checkable artifact, matches acceptance, uncertainty noted |

A verifier that returns no verdict is treated as a failure. For `code` runs, an
explicit non-zero `exit code` in the verifier text also forces a failure.

### Resume

`autoharness_run({ resume: "<runId>" })`:

1. Loads the existing run, resets `status`/`phase` to `executing`, clears `error`.
2. Skips phases with `status === "done"`, and increments with `status === "done"`.
3. Re-splits a phase only if it has no increments yet (so a crash between "phase
   planned" and "phase executed" does not lose the plan).
4. Rebuilds the flat `plan` from phases at the end, so resent resumes do not duplicate
   entries.

`cwd` and `type` are taken from the run (not re-supplied), because they are part of
the original contract.

### Startup and interrupted runs

Runs are persisted after every meaningful step (`saveRuns`), which updates
`updatedAt` for the active run. At `apply()` time, no run in this process can be
executing, therefore anything still `planning`/`executing` on disk is a leftover from
a previous process. Those are marked `interrupted` with an explanation and the file is
rewritten — this is what stops the panel from showing a task that will never progress.

### HTTP routes

| Route | Behaviour |
|---|---|
| `GET /autoharness/api/state` | newest run (or `?run=<id>`); `404 {error:"run not found"}` when unknown, `{status:"idle"}` when nothing ran yet |
| `GET /autoharness/api/v1/runs` | summary list, newest first, with `current`, `updatedAt`, counts |
| `POST /autoharness/api/delete` | `{runId}`; `405` for other methods |

They are registered as exact routes on the DSH web server and are served alongside the
DSH UI; exposure therefore follows your DSH deployment. No mutation happens through
`GET`. Delete is the only write route and it only removes a run from the local store.

## Client half — `client.js`

A single browser module registered through `window.__ModuleLoader__`, with no build
step and no external dependencies beyond React from DSH.

- **Slots**: `sidebar.panellist` (the sidebar entry) and `main` (the panel).
- **Views**: home, task list, task detail, guide. Navigation is local state
  (`showHome` / `showRuns` / `showRun` / `showGuide`); the first true flag wins in the
  render order.
- **Polling**: `/state` every 2.5 s for the *selected* run (falling back to the newest
  run), and `/v1/runs` every 4 s for the list. Selection lives in a ref so the poll
  never overwrites what the user is reading.
- **Detail rendering** is tolerant of old data: plan items without `status` get their
  state derived from the execution trace (`执行 A1` / `验证 A1` → running/done/fail),
  phases without increments say so, and object-shaped errors are stringified.
- **Theming**: `data-theme` / `prefers-color-scheme` drive a dark/light palette; the
  light/dark choice is remembered in `localStorage`.

The "New task" wizard on the panel is a UI preview with mock data — it does not call
the tool (the tool needs an agent context). Real runs start from the conversation.

## Tests

| File | What it does |
|---|---|
| `test/panel-harness.mjs` | Loads `client.js` into `vm` with a ~150-line React shim (hooks, refs, effects), fake `fetch`, manual timers; drives the panel through list → detail → back → poll and asserts on the rendered text tree. `AH_RUNS=…` replays real history. |
| `test/host-routes.mjs` | Imports `index.js` with a fake `ctx`, captures the routes, and calls them against a temp `HOME` copy of the run file. Verifies registration, payloads, 404, interrupted marking, and that other runs are untouched. |
| `test/render-preview.mjs` | Serializes the rendered panel to a standalone HTML file (fixture data, 420 px stage) for visual review and the screenshots in `docs/`. |

`test/fixtures/demo-runs.json` holds three fictional runs (running, done, failed) and
is the only data the tests need.
