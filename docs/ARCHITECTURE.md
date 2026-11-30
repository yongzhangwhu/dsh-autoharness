# Architecture

AutoHarness is a two-part DSH plugin: a host half that runs the loop, and a browser
half that renders it. They talk over a handful of small HTTP routes.

```
┌──────────────────────────── DSH host ────────────────────────────┐
│                                                                  │
│  index.js                                                        │
│   ├─ autoharness_run tool ──► run loop ──► subagents (spawn)      │
│   │                             │                                │
│   ├─ run store (globalThis) ◄───┘  + ~/.dsh/autoharness-runs.json │
│   └─ web routes: /state /v1/runs /delete /pause /resume          │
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

1. **Loads persisted runs** (`loadRuns`, cold start only) from
   `~/.dsh/autoharness-runs.json` into a `globalThis` store, then marks stale
   `planning` / `executing` runs as `interrupted` and clears only legacy leases
   (see [Startup](#startup-and-interrupted-runs)).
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
  "status": "executing",          // run-level: planning | executing | paused | done | partial | error | interrupted
  "phase": "executing",           // coarse phase: planning | executing | paused | done
  "current": "P1.2",              // leaf currently being worked on
  "planningComplete": true,       // false while planTree is still growing the tree
  "pauseRequested": false,        // true between POST /pause and the next leaf boundary
  "lease": {                      // single-writer execution lease; null when nobody owns the run
    "owner": "exec-<uuid>",
    "acquiredAt": 1795964400000,
    "expiresAt": 1795964520000,   // now + leaseTtlMs, pushed forward by the heartbeat
    "heartbeatAt": 1795964490000
  },
  "createdAt": 1795964400000,
  "updatedAt": 1795965960000,
  "tree": {                       // recursive plan tree; root = the whole task
    "id": "root",
    "title": "给博客项目补 RSS …",
    "goal": "…",
    "verify": "…",
    "leaf": false,
    "status": "executing",
    "children": [
      {
        "id": "P1",
        "title": "Feed 渲染层",
        "goal": "把文章数据转成合法的 RSS 2.0 XML",
        "verify": "check-feed 脚本校验通过",
        "leaf": false,
        "status": "executing",
        "deps": [],
        "children": [
          { "id": "P1.1", "title": "XML 骨架", "goal": "…", "verify": "…", "leaf": true, "overCap": false, "status": "done", "children": [], "increments": [], "deps": [] },
          { "id": "P1.2", "title": "转义", "goal": "…", "verify": "…", "leaf": true, "overCap": false, "status": "pending", "children": [], "increments": [], "deps": [] }
        ]
      }
    ]
  },
  "phases": [                     // panel view of tree.children
    { "id": "P1", "title": "Feed 渲染层", "status": "executing", "leaf": false,
      "increments": [             // leaves under this phase (derived)
        { "id": "P1.1", "nodeId": "P1.1", "goal": "…", "verify": "…", "status": "done" }
      ] }
  ],
  "plan": [                       // flattened leaves, for compatibility
    { "id": "P1.1", "goal": "…", "verify": "…", "status": "done" }
  ],
  "steps": [                      // execution trace, append-only
    { "agent": "planner", "label": "拆解 P1", "status": "done", "detail": "2 个子节点（深度 1）" }
  ],
  "warnings": [                   // non-fatal: >8 children, leaf cap, execution budget
    { "kind": "execution-budget", "message": "…", "at": 1795965900000 }
  ],
  "error": "…",                   // present when status === "error"
  "stack": "…"
}
```

A node is `{id, title, goal, verify, leaf, overCap, status, children[], increments[], deps[]}`.
Only `leaf: true` nodes execute the executor/verifier/reflector loop; branch nodes just
aggregate child status. `increments` on the tree are derived (a leaf keeps `[]`; the panel
view replaces a top-level leaf phase with one synthetic child `<id>-A1` so the same id is
not rendered twice). IDs are path-style: `P1`, `P1.1`; migrated legacy increment IDs
(`P1-A1`) are preserved.

Runs written by older versions may have `plan` but no `tree`/`phases[]`, or
`phases[].increments` without `children`. On resume, `normalizeNode` migrates the old
shape into leaf children. The panel also tolerates plan items without `status`.

### Statuses

| Status | On | Meaning |
|---|---|---|
| `planning` | run | planner is recursively splitting the requirement |
| `executing` | run / branch | loop is running |
| `paused` | run | pause requested and settled at a leaf boundary; unfinished nodes are `pending` |
| `pending` | branch / leaf / step | not started; also used for `overCap` leaves skipped in the current run and leaves left over when the execution budget runs out |
| `done` | run / branch / leaf / step | passed (branch: all children done) |
| `partial` | run / branch | finished, but not every child passed or is still pending |
| `fail` | branch / leaf / step | verification failed (leaf: after 3 attempts); a branch is `fail` when all children failed |
| `error` | run | the loop threw an unexpected error |
| `interrupted` | run | left unfinished when DSH stopped |

Run-level status is only `done` / `partial` for completed runs (all-fail and
budget-exhausted runs are `partial`); `fail` is a node-level status.

### Planning loop

One planner call returns exactly one of:

```jsonc
{ "leaf": true, "goal": "…", "verify": "…" }
{ "leaf": false, "children": [ { "title": "…", "goal": "…", "verify": "…", "leaf": true }, … ] }
```

`planTree({task, type, acceptance, spawn, maxDepth, planBudget, maxLeaves, promptFor, onStep})`
in `lib/plan-tree.mjs`:

```
grow(node, depth):
    if depth >= 5 or planCalls >= 36 or leafCount >= maxLeaves:
        makeLeaf(node)                      # keep current goal/verify, default verify if missing
    else:
        parsed = parseNodePlan(await spawn("planner", prompt(node)))
        if parsed says leaf or has no children: makeLeaf(node, parsed)
        else:
            node.children = buildChildren(node, parsed.children)   # no truncation
            for each child: leaf:true → makeLeaf; leaf:false → grow(child, depth + 1)
```

`parseNodePlan` tolerates code fences, surrounding prose, a root array, and field aliases
(`goal|objective|title`, `verify|accept|acceptance`, `leaf|isLeaf|splittable`,
`children|subtasks|items|increments|phases`). Child IDs are path-based and deterministic.
Planning uses a coarse `maxLeaves = (90 - 36) / 2 = 27` only to stop drilling. After
`planTree` returns, the host recomputes the final cap from the calls actually used:
`max(1, floor((90 - planCalls) / 2))` — up to 44 when `planCalls ≥ 1` (45 is only the
theoretical value when `planCalls = 0`). Leaves above the final cap are kept
with `overCap: true` and `status: "pending"` and a `leaf-cap` warning is recorded (the
planning-time event is called `leafcap`; the host rebuilds it as `leaf-cap` after the
final cap is known). They are **not executed in this run** (the run ends `partial` with
a `leaf-cap-skipped` warning); `resume` clears `overCap` and executes them with a fresh
budget. Nothing is dropped or truncated.

### Execution loop

```
executeNode(node):
    if node.status === "done": return                 # resume skips completed subtrees
    if node.leaf:
        for attempts 1..3:
            spawn(executor)  → implement / fix with previous feedback
            spawn(verifier)  → must output "VERDICT: PASS|FAIL"
            if FAIL and attempts < 3: spawn(reflector) → feedback
        leaf.status = done | fail
    else:
        for child in node.children (array order):
            executeNode(child)                        # a failure does not block siblings
        node.status = rollup(node)                    # all done → done; all fail → fail; else partial

run.status = root.status === "done" ? "done" : "partial"
```

**Pause is checked at leaf boundaries.** `POST /autoharness/api/pause` only sets
`pauseRequested = true`; the loop calls `checkPaused()` at the start of
`runIncrement`, at the start of `executeNode`, and before/after every child in
`executeNode`'s loop. A hit throws an `AH_PAUSED` error that the top-level catch
handles before the generic error path: unfinished nodes (including the running leaf)
fall back to `pending`, `done` / `fail` are preserved, the run becomes
`status = phase = "paused"`, `current = null`, `pauseRequested = false`, and a
`暂停` step is recorded. The tool then returns `{status:"paused"}` rather than
`error`. Because a leaf runs executor → verifier → (reflector) as one unit, an
in-flight leaf always finishes before the pause is applied — that is the documented
granularity, not a bug. Runs without an active loop are paused immediately by the
route. `POST /autoharness/api/resume` clears `pauseRequested` and asks the session
agent to call `autoharness_run({resume})`; the tool's resume branch clears the flag
again and continues from the pending leaves.

Every role is a **fresh subagent** started with
`ctx.get("subagents").startActivation({ provider: "spawn", delivery: "caller", parent: exec.agent, signal: exec.signal, cwd })`
and awaited through `act.result`. Because `delivery` is `caller`, the loop owns the
await and does not depend on parent-agent notifications.

A run is limited to **90 subagent calls** by default (`resolveBudgetLimits`; plugin config,
`~/.dsh/autoharness-config.json` and `AH_MAX_CALLS` / `AH_MAX_DEPTH` / `AH_PLAN_BUDGET` /
`AH_MAX_LEAVES` override it, clamped to 20–600 calls and depth 2–8), shared by planning and
execution. Planning may use at most **36** calls (40%, and never more than half of the
call budget) and stops at depth **5**; the planning-time coarse leaf cap is
`(90 - 36) / 2 = 27`. After planning, the host recomputes the final cap as
`max(1, floor((90 - planCalls) / divisor))` where `divisor = clamp(ewmaCallsPerLeaf, 2, 8)`
(a new run starts at 2, so a tree planned with 1 call can execute up to 44 leaves in one
run). Every finished leaf folds its actual call count into `run.costModel`
(`ewmaCallsPerLeaf`, `samples`, `divisor`, `divisorSource`; α = 0.3) and the measured cap
is exposed as `run.dynamicLeafCap`. When the final cap is exceeded, the current node becomes a
leaf (goal/verify preserved); leaves above the final cap get `overCap: true`, stay
`pending`, and are skipped in this run (warning), so the run ends `partial`; `resume`
gives a fresh budget and clears `overCap`. When the **execution** budget runs out mid-run,
the budget error is caught: already-finished leaves keep their status, remaining
non-over-cap leaves are marked `pending`, and the run ends as `partial` with an
`execution-budget` warning instead of `error` (the over-cap leaves are counted separately
so they are not double-counted).
The tool-call timeout is configurable: **8 hours by default**, overridden by plugin config
`toolTimeoutMs`, `~/.dsh/autoharness-config.json`, or `AH_TOOL_TIMEOUT_MS`, and clamped to the
Node timer limit. A call cut off by the deadline returns `TOOL_TIMEOUT`; the run keeps its
persisted state, and `resume` skips completed leaves.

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

1. Arbitrates the execution lease first (see [Lease semantics](#lease-semantics)): an
   active, unexpired lease without `force: true` returns `409` and changes nothing.
2. Loads the existing run, resets `status`/`phase` to `executing`, clears `error` and
   `pauseRequested`. If the previous process died in the middle of planning
   (`planningComplete === false`), the half-built tree is discarded and planning restarts.
3. Normalizes the tree: a current-format tree is kept (child statuses are rolled up), and
   a legacy run with `phases[].increments` is migrated to leaf children with the old IDs.
4. `executeNode` skips any subtree whose status is `done`; failed and pending leaves run
   again. `overCap` is cleared first, so leaves skipped by the previous run's leaf cap run
   with the new budget.
5. Rebuilds `state.phases` (panel view) and `state.plan` (flattened leaves) afterwards,
   so repeated resumes do not duplicate entries.

`cwd` and `type` are taken from the run (not re-supplied), because they are part of
the original contract. `force: true` overrides the lease arbitration in step 1 and is
only meant for a run whose previous executor is known to be dead.

### Lease semantics

A run has at most one writer. Before executing — a fresh task and every `resume` — the
host claims a short-lived **execution lease** on the run:
`{owner, acquiredAt, expiresAt, heartbeatAt}`. The owner is a random per-execution
token (`exec-<uuid>`), so a stale process can never release a lease it no longer owns.
The single arbitration path is shared by the tool (`execute` / `resume`) and
`POST /autoharness/api/resume`.

| Knob | Default | Override | Meaning |
|---|---|---|---|
| `leaseTtlMs` | `120000` (2 minutes) | plugin config, `~/.dsh/autoharness-config.json`, or `AH_LEASE_TTL_MS` | lease length: `expiresAt = acquiredAt + leaseTtlMs` |
| `leaseHeartbeatMs` | `30000` (30 seconds) | `leaseHeartbeatMs` / `AH_LEASE_HEARTBEAT_MS` | heartbeat interval that refreshes `expiresAt` and `heartbeatAt` while the loop runs |
| `maxLeaseTtlMs` (resolved as the config key `leaseMaxTtlMs`) | `600000` (10 minutes) | `leaseMaxTtlMs` / `AH_LEASE_MAX_TTL_MS` | legacy threshold: a lease whose window is longer than this is old-format; also clamped to at least `leaseTtlMs` |

The heartbeat timer (`leaseHeartbeatMs`, `unref()`ed) runs for the whole execution, and the
same renewal also runs on every subagent spawn. It pushes `expiresAt` forward, so a live
run stays owned indefinitely. If the process crashes, the heartbeat stops and the lease expires after at
most one TTL; the next writer can then take over. In the tool's `finally`, the timer is
cleared and `releaseLease` removes the lease only when `lease.owner` still matches this
execution's token.

Claim outcomes (`claimLease` / `arbitrateResumeLease`):

- **active** — an owner exists, `expiresAt > now`, and the window is within
  `maxLeaseTtlMs`: the claim is refused. `autoharness_run` returns
  `{status:"busy", busy:true, httpStatus:409, lease:{owner,expiresAt}}`, and
  `POST /autoharness/api/resume` returns `409 {error, runId, lease:{owner,expiresAt}}`.
  No run state is mutated.
- **expired** — `expiresAt <= now`, or the timestamp is missing/non-numeric: stale, the
  new owner takes over (`reason: "expired"`).
- **legacy** — `expiresAt - acquiredAt > maxLeaseTtlMs`: older releases used an 8-hour
  default TTL, so a window that long cannot belong to a current lease. It is treated as
  stale and taken over (`reason: "legacy"`), without waiting for it to expire.
- **force** — `force: true` on `autoharness_run({resume, force:true})` or
  `{"runId":"…","force":true}` on `/api/resume`: takes over even an active, unexpired
  lease (`reason: "force"`). Use it only to unstick a run whose executor is known dead.
- **none** — there was no lease: ordinary claim (`reason: "none"`).

A newly written lease always has `window = ttlMs <= maxLeaseTtlMs` (the TTL is clamped
down to the max first), so the host's own leases can never be mistaken for legacy ones.

### Startup and interrupted runs

Runs are persisted after every meaningful step (`saveRuns`), which updates
`updatedAt` for the active run. On a **cold start** (`apply()` with no existing store),
no run in this process can be executing, therefore anything still `planning`/`executing`
on disk is a leftover from a previous process. Those are marked `interrupted` with an
explanation and the file is rewritten — this is what stops the panel from showing a task
that will never progress. A plugin hot reload keeps the existing store and therefore does
not touch live runs.

Lease cleanup during this migration is deliberately narrow: only **legacy** leases
(window greater than `maxLeaseTtlMs`, or missing/corrupt acquisitions timestamps) are
cleared, and they are cleared even when the run itself is already `done`. A current
short-TTL lease (window ≤ `maxLeaseTtlMs`) is preserved, so cold-start migration and hot
reloads never strip the lease from a loop that is still alive.

### HTTP routes

| Route | Behaviour |
|---|---|
| `GET /autoharness/api/state` | newest run (or `?run=<id>`); `404 {error:"run not found"}` when unknown, `{status:"idle"}` when nothing ran yet |
| `GET /autoharness/api/v1/runs` | summary list, newest first, with `current`, `updatedAt`, counts |
| `POST /autoharness/api/delete` | `{runId}`; `405` for other methods |
| `POST /autoharness/api/pause` | `{runId}`; sets `pauseRequested` and returns `{paused, runId, immediate}`; `405` / `400` / `404` for wrong method, missing `runId`, unknown run |
| `POST /autoharness/api/resume` | `{runId, force?}`; arbitrates the [execution lease](#lease-semantics) first (`409` while the lease is active and unexpired; `force: true` takes it over), then clears `pauseRequested` and injects a resume message into the current session agent (`{submitted, runId, agentId}`; `409` without an agent, `404` / `400` as above) |

They are registered as exact routes on the DSH web server and are served alongside the
DSH UI; exposure therefore follows your DSH deployment. No mutation happens through
`GET`. Pause / resume are registered through `ctx.effect` so a plugin hot reload can
replace their handlers; delete is the only route that removes a run from the local store.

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
  state derived from the execution trace (`执行 P1.1` / `验证 P1.1` → running/done/fail),
  a leaf phase uses `nodeId` to look up its synthetic panel row (`<id>-A1`) without
  rendering the same ID twice, and object-shaped errors are stringified. Done runs keep
  historical warnings in the detail view; the task-list `⚠ N` badge is shown only for
  non-done runs.
- **Theming**: `data-theme` / `prefers-color-scheme` drive a dark/light palette; the
  light/dark choice is remembered in `localStorage`.

The "New task" wizard on the panel is a UI preview with mock data — it does not call
the tool (the tool needs an agent context). Real runs start from the conversation.

## Tests

| File | What it does |
|---|---|
| `test/plan-tree.mjs` | Pure plan-tree logic with a scripted fake planner: `parseNodePlan` aliases/fences/arrays, `decideNode` depth/budget/leaf-cap stops, no truncation, unique path-style IDs, rollup, legacy migration, `panelPhasesFromTree` (no duplicated leaf ID). |
| `test/integration-recursive.mjs` | Imports `index.js` with fake `subagents`/`agent`/`webServer` and drives `autoharness_run`: recursive split → serial leaf execution, sibling failure does not block, rollup → run status, over-cap leaves skipped then completed on resume, execution-budget exhaustion keeps pending leaves and returns `partial`, resume skips `done`, legacy migration, half-tree replanning, pause at a leaf boundary → `paused` → resume completes, `/state` panel derivation. |
| `test/panel-harness.mjs` | Loads `client.js` into `vm` with a ~150-line React shim (hooks, refs, effects), fake `fetch`, manual timers; drives the panel through list → detail → back → poll and asserts on the rendered text tree. Covers a recursive-tree state (top-level leaf phase must not render the same ID twice, row order), live focus `nodeId`→`P1-A1`, the chain card after clicking a map node, `running` status label, warnings card/badge, list/detail current display IDs, and the pause / resume controls (POST bodies, success text, `已暂停`, no retry, paused run stops `/state` polling). `AH_RUNS=…` replays real history. |
| `test/host-routes.mjs` | Imports `index.js` with a fake `ctx`, captures the routes, and calls them against a temp `HOME` copy of the run file. Verifies registration, payloads, 404, interrupted marking, and that other runs are untouched. |
| `test/self-iteration.mjs` | Drives the self-iteration loop with fake subagents: plan gate marks placeholder / uncovered contracts as `contract-gap` (run can never become `done`), run-level acceptance keeps a "leaves all done but only half the product delivered" run `partial`, `usage.calls/byRole/elapsedMs` is recorded and `maxRunCalls` hard-caps a run, concurrent `resume` gets 409 and executes leaves once, `usage.calls` accumulates across resume, bounded auto-resume (≤2 rounds, never reruns `done` leaves), atomic run-file writes. |
| `test/verdict.mjs` | `judgeVerdict` regression cases (VERDICT line, MAIN_EXIT, negative tests, no VERDICT → FAIL). |
| `test/render-preview.mjs` | Serializes the rendered panel to a standalone HTML file (fixture data, 420 px stage) for visual review and the screenshots in `docs/`. |

`test/fixtures/demo-runs.json` holds three fictional runs (running, done, failed) and
is the only data the tests need.
