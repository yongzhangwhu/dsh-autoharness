# dsh-autoharness

[![ci](https://github.com/yongzhangwhu/dsh-autoharness/actions/workflows/ci.yml/badge.svg)](https://github.com/yongzhangwhu/dsh-autoharness/actions/workflows/ci.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> DeepSeek Harness 的自主迭代任务引擎：规划 → 执行 → 验证 → 反思，一次工具调用跑完整个闭环。

[English](README.md) · [设计说明](docs/DESIGN.md) · [架构](docs/ARCHITECTURE.md)

![AutoHarness 工作方式](docs/workflow-poster.png)

*四个小角色共用同一个可验证循环：planner 把需求递归拆到每个叶子都能一次执行并验证，executor 实现一个叶子，独立的 verifier 跑它的 `verify` 契约，没通过的交给 reflector 诊断后再重做。每通过一步就垒进项目，全部满足最初的验收标准才算完。*

这个插件把 DSH 的「一次性子代理调用」组织成循环：planner 把需求递归拆成**可执行、可验证的叶子**，executor 逐个实现，verifier 用独立上下文实际检查验收标准，失败时 reflector 给出诊断供下一次修复。全程无人闸门，每一步都落盘，面板里能实时看，也能事后翻。

它是论文 **Harness-of-Harness** 思路在 DSH 子代理运行时上的一个落地实现（见[致谢](#致谢)）。

---

## 能力

- **一个工具跑完整闭环** —— `autoharness_run` 负责规划、执行、验证、重试；调用方拿到 `runId`、计划和每一步结果。
- **递归拆解** —— planner 反复判断「这个节点是否已经小到可以一次执行 + 验证」：能拆就返回 children 继续递归，不能拆就返回带具体 `verify` 契约的叶子。深度上限 5 层、规划最多 36 次调用、叶子数按执行预算估算封顶；到限时保留已经拆出来的内容，不截断、不丢弃。
- **多交付物强制拆解** —— 任务或验收里列出多条交付物、计划却塌成单个叶子时，规划入口先让 planner 输出交付物清单，再要求拆成 **≥ 2 个可执行子项**（最多重试 2 次）；仍不达标就标 `contract-gap`、**本轮不执行该叶子**（executor 零调用），run 最多 `partial`。
- **计划质量门禁（planQuality）** —— 规划完成后按 `coverage` / `granularity` / `dependency` / `verifiability` 四维加权算出 0–1 总分；低于阈值（默认 `0.6`）在 `maxReplans` 预算内重拆，仍低则标「质量不足」、本轮跳过这些叶子；分数、维度、缺口与阈值会出现在工具输出、`/state` 和面板里。
- **独立验证** —— verifier 是全新子代理，必须真的执行检查并回答 `VERDICT: PASS|FAIL`；按任务类型（`code`、`doc`、`research`、`data`、`design`、`manual`）套不同评分表。
- **反思后修复** —— 每个叶子最多 3 次尝试，失败时 reflector 写诊断，喂进「修复」提示词。
- **可续跑** —— `resume: "<runId>"` 从第一个未完成的叶子继续（超时、崩溃、DSH 重启之后都行）；旧的「阶段/增量」run 会自动迁移成叶子 children 再继续。
- **实时面板** —— 首页、任务管理、任务详情（递归计划树/叶子状态/执行轨迹/报错）；运行中的任务每 2.5 秒自动刷新。
- **进度一眼可见** —— 首页、列表、详情都显示叶子进度条（已完成/总数、百分比、当前叶子、运行时长、失败与告警）；run 进入终态后自动停止轮询。
- **键盘与窄屏可用** —— 步骤条、计划树行、导图节点、卡片都是可聚焦控件（`role`、`tabindex`、Enter/Space、`:focus-visible`），只有图标的按钮都有 `aria-label`，375px 宽也不会被裁切。
- **数据只在本地** —— 运行状态存在 `~/.dsh/autoharness-runs.json`，插件不上传任何东西。

## 快速开始

1. 从本地目录安装（也可以用插件管理器的「Add plugin」填本地路径）：

   ```bash
   dsh plugin --profile <profile> add file:/absolute/path/to/dsh-autoharness
   ```

2. 重启 DSH（宿主半注册工具和 HTTP 路由），再刷新页面（客户端半作为 web 模块加载）。
3. 在对话里让 agent 跑一个任务：

> 用 AutoHarness 跑：给这个博客项目补一个 RSS 订阅接口，/feed.xml 输出最近 20 篇文章，带单测，改完跑通 `pnpm test`。

agent 调用 `autoharness_run` 后，右侧栏 **AutoHarness** 里会出现这条 run；点首页实时卡片上的「查看进度 →」或任务本身，就能看递归计划树和叶子进度。细节见[安装](#安装)、[用法](#用法)、[常见问题](#常见问题)。

## 安装

需要带插件 API（`tools`、`webServer`、client slots）的 DSH，以及 Node.js ≥ 20。

```bash
# 本地目录（开发时推荐）
dsh plugin --profile <profile> add file:/absolute/path/to/dsh-autoharness

# 或在 DSH 插件管理器里「Add plugin」填本地路径
```

装完**重启 DSH**（宿主半注册工具和 HTTP 路由），再**刷新页面**（客户端半作为 web 模块加载）。右侧栏出现 **AutoHarness** 入口。

卸载：

```bash
dsh plugin --profile <profile> remove dsh-autoharness
```

## 用法

在对话里让 agent 用 AutoHarness 跑：

> 用 AutoHarness 跑：给这个博客项目补一个 RSS 订阅接口，/feed.xml 输出最近 20 篇文章，带单测，改完跑通 `pnpm test`。

工具参数：

```jsonc
{
  "task": "给博客项目补一个 RSS 订阅接口 …",
  "type": "code",                  // code | doc | research | data | design | manual
  "acceptance": "GET /feed.xml 返回合法 RSS 2.0\npnpm test 全绿",
  "cwd": "/path/to/project",       // 可选：子代理的工作目录
  "resume": "run-mx1a2b3c-d4e",    // 可选：续跑已有 run
  "force": true                    // 可选，仅 resume：强制接管活跃租约
}
```

| 参数 | 必填 | 说明 |
|---|---|---|
| `task` | `task` / `resume` 二选一 | 要做什么。 |
| `resume` | `task` / `resume` 二选一 | 已有 `runId`；已完成的叶子子树跳过，其余继续。 |
| `force` | 否 | 配合 `resume`：租约仍活跃时强制接管，而不是返回 `409`。只在确知上一个执行者已死时使用。 |
| `type` | 否（默认 `code`） | 决定验证策略与评分表。 |
| `acceptance` | 否 | 一行一条验收标准，会写进 verifier 的提示词。 |
| `cwd` | 否 | 子代理的工作目录。 |

> 面板里的「新建任务」向导是 UI 演示（假数据）；真实任务要从对话里发起（工具需要 agent 上下文）。「任务管理 → 任务 → 详情」看的是真实 run。

### 面板

| 页面 | 内容 |
|---|---|
| 首页 | 正在执行的任务、总数/成功率/运行中、最近任务（叶子进度、时长、失败、告警、计划质量 `planQuality` 行），「查看进度 →」 |
| 任务管理 | 按运行中 / 已完成 / 失败·中断分组，带状态、叶子数、步数、当前叶子、时间、叶子进度条、时长、失败与告警数、计划质量行、二次确认删除 |
| 任务详情 | 任务全文、验收标准、叶子进度卡（已完成/总数、百分比、当前叶子、时长、失败、告警）、通过统计、计划质量（`计划质量 <分数> · 阈值 <阈值> · 维度 … · 主要缺口 …`）、递归计划树（每个叶子含验收方式，低质量叶子带「质量不足」标记）、扁平计划、执行轨迹（planner/executor/verifier/reflector）、`error`/`partial` 的失败叶子与手动续跑卡、错误与堆栈、删除 |
| 指南 | 五阶段流程与核心概念说明 |

DSH 停止时还停在 `planning` / `executing` 的 run，会在下次启动时标成 `interrupted`（已中断），面板不会一直显示「执行中」。轮询会跟随选中的 run，run 进入终态后停止；任务管理区分加载中 / 空列表 / 加载失败（失败可重试），首页的「最近任务」区分加载中与空列表。

### 截图

仓库顶部已有工作方式海报；面板本身建议用三张截图展示。下面是**截图占位**——PR 按同样的路径和 alt 放入图片即可，不用改这个文件：

<!-- 截图占位：
     <img src="docs/screenshots/panel-home.png" alt="AutoHarness 面板首页：运行中任务、统计和最近任务的叶子进度">
     <img src="docs/screenshots/panel-list.png" alt="AutoHarness 面板任务列表：叶子进度条、时长、失败与告警">
     <img src="docs/screenshots/panel-detail.png" alt="AutoHarness 面板任务详情：计划树、叶子进度与失败续跑卡">
-->

| 占位路径 | alt 文本 | 截什么 |
|---|---|---|
| `docs/screenshots/panel-home.png` | AutoHarness 面板首页：运行中任务、统计和最近任务的叶子进度 | 首页，有一个运行中的任务和几条已完成任务 |
| `docs/screenshots/panel-list.png` | AutoHarness 面板任务列表：叶子进度条、时长、失败与告警 | 按运行中 / 已完成 / 失败分组的任务列表 |
| `docs/screenshots/panel-detail.png` | AutoHarness 面板任务详情：计划树、叶子进度与失败续跑卡 | 一条 `partial` run 的计划步，展开计划树 |

## 工具超时

`autoharness_run` 在工具定义里声明了一个协作式超时，避免长任务被宿主用一条看不清原因的错误掐断。默认 **8 小时**，按以下优先级覆盖：

1. 插件 config `toolTimeoutMs`（profile 传入时）；
2. `~/.dsh/autoharness-config.json`：`{ "toolTimeoutMs": 14400000 }`；
3. 环境变量 `AH_TOOL_TIMEOUT_MS`。

单位毫秒，超过 Node 定时器上限（约 24.8 天）会被收敛。超时在插件加载时读取，改完要重载插件。被超时截断的调用会返回 `TOOL_TIMEOUT`；run 的状态已落盘，`resume` 会跳过已完成的叶子。

## 多交付物强制拆解与计划质量（planQuality）

两道检查都在规划入口执行，早于任何 executor 调用。

**多交付物强制拆解。** 从 `task` 与 `acceptance` 提取交付物（换行、`；`/`;`、编号前缀，以及「和 / 以及 / 分别 / 、」连接且每段都是具体动作项的情况）。整棵树只有 1 个叶子、却检出 ≥ 3 条交付物（或明显多动作的句子）时计划无效：先调用一次 planner 输出 JSON 交付物清单，再最多重试 2 次要求拆成 **≥ 2 个可执行子项**，每个子项的 `verify` 非空且覆盖全部交付物。拆成功就替换原来那个叶子；失败则标 `contract-gap`，该叶子保持 `pending` 不执行，并记 `contract-deliverables` / `contract-gap` warning。`state.deliverableGate` 保留检查结果、交付物清单、重试次数与 `resolved`。

**计划质量门禁。** `computePlanQuality` 返回 0–1 总分与四个加权维度：`coverage` 0.4、`granularity` 0.25、`dependency` 0.2、`verifiability` 0.15，并给出 `gaps[]`（如 `uncovered-deliverable`、`coarse-leaf`、`bad-dependency`、`unverifiable-leaf`）。只有检出 ≥ 2 条交付物时才启用门禁（单交付物任务没有拆分可谈），不启用时质量分仍会落库。低于阈值时在 `maxReplans` 预算内要求 planner 重拆；重拆后仍低则给每个叶子标 `qualityGap`、保持 `pending`，记 `plan-quality` warning 与「质量不足」步骤，run 最多 `partial`。

| 配置项 | 默认值 | 覆盖方式 |
|---|---|---|
| `planQualityThreshold` | `0.6` | 插件 config `planQualityThreshold` / `planQuality.threshold`、`~/.dsh/autoharness-config.json` 或环境变量 `AH_PLAN_QUALITY_THRESHOLD` |
| 重拆次数预算 | `maxReplans`（默认 `3`） | `config.replan.maxReplans` / `AH_MAX_REPLANS`（`0` 关闭重拆） |

阈值优先级为插件 config > 配置文件 > 环境变量 > 默认，并钳制在 `[0, 1]`。`run.planQuality` / `state.planQuality` 含 `score`、`dimensions`、`weights`、`gaps`、`gapCount`、`threshold`、`passed`、`enforced`、`qualityGap`、`resplitAttempts`、`maxAttempts`、`leafCount`、`at`；`run.planQualityThreshold` 是当前生效阈值。工具输出多一行 `计划质量：<分数> / 阈值 <阈值>` 与四维、主要缺口；面板在首页卡片、任务列表、任务详情显示同一份信息（旧 run 没有 `planQuality` 时不渲染这一行）。

## 执行租约与并发续跑

同一条 run 只允许一个执行者。开始执行前，宿主会在 run 上领取一个短时效的**执行租约**（`{owner, acquiredAt, expiresAt, heartbeatAt}`）；另一个执行者或 `resume` 撞上活跃租约时直接返回 `409`，不会把 run 写坏。

| 配置项 | 默认值 | 覆盖方式 |
|---|---|---|
| `leaseTtlMs` | `120000`（2 分钟） | 插件 config、`~/.dsh/autoharness-config.json` 或环境变量 `AH_LEASE_TTL_MS` |
| `leaseHeartbeatMs` | `30000`（30 秒） | `leaseHeartbeatMs` / `AH_LEASE_HEARTBEAT_MS` |
| `maxLeaseTtlMs`（旧租约判定上限；config 键为 `leaseMaxTtlMs`） | `600000`（10 分钟） | `leaseMaxTtlMs` / `AH_LEASE_MAX_TTL_MS` |

执行期间每 30 秒**心跳**一次，把 `expiresAt` 往后推，所以活着的 run 一直持有租约；进程崩溃后心跳停止，最多一个 TTL 后租约过期。

`resume`（工具 `autoharness_run({ resume, force? })` 或 `POST /autoharness/api/resume`）在租约仍活跃且未过期时返回 **`409`**，不修改任何状态。以下情况会**接管**租约：租约已过期；`expiresAt - acquiredAt` 超过 `maxLeaseTtlMs`（历史版本默认 8 小时 TTL，这种长窗口一律视为**旧租约**）；或显式传 `force: true`。只在确知上一个执行者已死时用 force 接管：

```bash
curl -X POST http://127.0.0.1:<port>/autoharness/api/resume \
  -H 'content-type: application/json' \
  -d '{"runId":"run-…","force":true}'
```

启动迁移遵循同一规则：冷启动时把遗留的 `planning` / `executing` run 标成 `interrupted`，且只清除**旧租约**；当前短 TTL 的新租约保留，冷启动或插件热重载都不会把活着的租约误清掉。

## HTTP 接口

面板就是这三个只读/删除接口的客户端，可以自己接仪表盘。

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/autoharness/api/state` | 最新一条 run 的完整状态；`?run=<runId>` 取指定 run |
| `GET` | `/autoharness/api/v1/runs` | run 列表（`runId`、`task`、`type`、`status`、`phase`、`createdAt`、`updatedAt`、`current`、`currentDisplay`、`planCount`、`stepCount`、`warningCount`、`leafTotal`、`leafDone`、`leafFail`、`leafPercent`、`durationMs`） |
| `GET` | `/autoharness/api/v2/runs` | 与 `v1/runs` 相同，但用 `ctx.effect` 注册，插件热重载后能加载新字段；面板优先请求它 |
| `POST` | `/autoharness/api/delete` | `{ "runId": "…" }` 删除一条 run |
| `POST` | `/autoharness/api/start` | `{ "task", "type", "acceptance" }` 把任务作为用户消息注入当前会话，由 agent 自己调用工具；返回 `{ submitted: true }`（没有活跃 agent 时 409）。面板用 `/autoharness/api/v2/start`，它按 effect 注册，插件热重载后能替换 handler |
| `POST` | `/autoharness/api/pause` | `{ "runId": "…" }` 请求暂停：置 `pauseRequested`，返回 `{ "paused": true, "runId": "…", "immediate": false }`；执行循环在下一个叶子边界停下。没有活动循环的 run（`done` / `partial` / `error` / `interrupted`）直接变成 `paused`（`immediate: true`）。非 POST 返回 405，缺 `runId` 返回 400，run 不存在返回 404 |
| `POST` | `/autoharness/api/resume` | `{ "runId": "…", "force": false }` 先按[执行租约](#执行租约与并发续跑)仲裁（租约活跃且未过期时返回 409；`force: true` 强制接管），再清除 `pauseRequested`，并注入一条用户消息，让会话 agent 调用 `autoharness_run({ resume: "<runId>" })`；返回 `{ "submitted": true, "runId": "…", "agentId": "…" }`（没有活跃 agent 也是 409、run 不存在 404、缺 `runId` 400）。pause / resume 都用 `ctx.effect` 注册，插件热重载后能替换 |

暂停是**协作式**的，**只在叶子边界生效**：正在跑的 executor / verifier 会先完成，
已经 `done` / `fail` 的叶子保留原状态，未完成的节点退回 `pending`；run 记为
`paused`（不是 error），`resume` 不会重新规划，只执行剩下的叶子。命令行示例：

```bash
curl -X POST http://127.0.0.1:<port>/autoharness/api/pause  -H 'content-type: application/json' -d '{"runId":"run-…"}'
curl -X POST http://127.0.0.1:<port>/autoharness/api/resume -H 'content-type: application/json' -d '{"runId":"run-…"}'
```

## 工作方式

```
需求
  │
  ▼
planner ── 判断：已经是叶子，还是继续拆？
  │        {"leaf": true, "goal": "...", "verify": "..."}
  │        {"leaf": false, "children": [...]}
  │
  ├─ 子项 leaf:true  → 直接成为可执行叶子（不再多调 planner）
  └─ 子项 leaf:false → 继续递归，直到变成叶子
  │
  ▼  按数组顺序逐个叶子
executor ── 实现 ──► verifier ── PASS ──► 完成
  ▲                     │
  └──── 反思后重试 ◄────┘ FAIL（最多 3 次）

父节点 status = done | partial | fail（子节点上卷）
run status    = done | partial（run 级不会标 fail）
```

- 循环在宿主代码里（`index.js`），不靠模型自由发挥，是确定性的。
- 每个角色都是**全新子代理**（`startActivation` + `delivery: "caller"`），上一轮的上下文不会污染下一轮。
- 规划与执行默认共享 90 次子代理调用预算：规划最多 36 次（40%，且不超过 call 预算的一半），最大深度 5，**规划期粗上限**为 `(90 - 36) / 2 = 27`。预算可由插件 config / `~/.dsh/autoharness-config.json` / `AH_MAX_CALLS`、`AH_MAX_DEPTH`、`AH_PLAN_BUDGET`、`AH_MAX_LEAVES` 覆盖并钳制（calls 20–600、depth 2–8）。规划结束后按实际调用数与**每叶成本除数**重算最终上限：`max(1, floor((90 - 规划调用数) / divisor))`，`divisor = clamp(ewmaCallsPerLeaf, 2, 8)`（新 run 从 2 起步）——`planCalls ≥ 1` 时最高 44（45 仅是 `planCalls = 0` 的理论值），所以规划只花 1 次时 28 个叶子可以一轮跑完。每叶结束把实际 calls 折算进 `costModel`（含 `ewmaCallsPerLeaf`、样本数、除数来源），实测上限写入 `dynamicLeafCap`；工具输出、`/state` 与面板都显示当前生效值与除数来源。超过最终上限的叶子标 `overCap` 并保持 `pending`，**本轮不执行**，run 以 `partial` 结束并记 warning；`resume` 会使用新预算、清除 `overCap` 后执行它们。若执行阶段仍然耗尽预算，剩余的非超限叶子保留 `pending`，run 以 `partial` 结束并记 `execution-budget` warning，而不是整轮报错。已结束（done）的 run 在详情里保留历史告警，但列表角标只对非 done 显示。
- planner 给多少子项就收多少：6 个就是 6 个；超过 8 个或叶子超上限只记 warning，多出的叶子带 `overCap` 保留 `pending`，不静默丢弃。
- **多交付物门禁**：多交付物任务却只有 1 个叶子时，先要交付物清单，再要求拆成 ≥ 2 个覆盖全部交付物的可执行子项（最多重试 2 次）；仍失败则标 `contract-gap`、该叶子保持 `pending` 不执行，`state.deliverableGate` 记录检查结果、清单与重试次数。
- **计划质量门禁（planQuality）**：规划完成后按 `coverage` 0.4 / `granularity` 0.25 / `dependency` 0.2 / `verifiability` 0.15 加权打 0–1 分；低于 `planQualityThreshold`（默认 `0.6`）在 `maxReplans` 内重拆，仍低则给叶子标 `qualityGap`、记 `plan-quality` warning、本轮跳过这些叶子，run 最多 `partial`。`state.planQuality` / 工具输出 / 面板都带 `score`、`dimensions`、`gaps` 与阈值。
- 契约可见性：planner 输出无法解析时记 `parse-error` warning + planner step，叶子标 `degraded`（面板显示「解析失败降级」），run 最多 `partial`；深度到限被迫当叶子且 goal/verify 缺少可执行命令或可核对产物迹象时标 `weakContract` 并记 `depth-leaf-weak`。plan gate 发现占位叶子（`...`、空、纯「占位」等）会先带提示重拆一次；仍占位则标契约不足、**本轮不执行这些占位叶子**，run 以 `partial` 结束。
- 关键步骤都会写盘（包括每次 split），这也是 `resume` 能工作的原因；带 `phases[].increments` 的旧 run 会在续跑时迁移成叶子 children。

数据模型、状态机与验证策略见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 实现范围

已实现：真实执行引擎、递归拆解到可执行叶子、分类型验证、失败重试与反思、续跑与旧格式迁移、运行状态持久化、web 路由、面板。

未实现（保留在 [docs/DESIGN.md](docs/DESIGN.md) 作为最初设计）：人工闸门（计划审核 / 暂停 / 中止）、预算编辑、每叶子 git 快照、面板内暂停、SQLite ledger。

## 开发

没有构建步骤：宿主半是普通 ESM（`index.js`），客户端半是浏览器模块（`client.js`），由 DSH 客户端加载器加载。

```bash
npm test          # 计划树 + 计划门禁 + 交付物拆解/计划质量 + 集成 + 自迭代闭环 + 面板 + 宿主路由 + verdict + 窄屏/可访问性 harness
npm run preview   # 把详情页渲染到 test/out/run-detail.html
```

| 测试 | 覆盖 |
|---|---|
| `test/plan-tree.mjs` | 纯计划树逻辑 + 脚本化假 planner：解析别名/围栏/数组、叶子/拆分判定、深度/预算/叶子上限停止、不截断、id 唯一、状态上卷、旧格式迁移、面板视图不重复叶子 id |
| `test/plan-gate.mjs` | B2/B5 契约可见性：`parseNodePlanResult` 返回 `reason: "parse-error"`、planner 输出不可解析时降级并记 warning + step + `degraded`、深度到限的弱契约（`weakContract` / `depth-leaf-weak`）、plan gate 占位/降级缺口、一次重拆、仍占位则不执行且 run 收口 `partial`；P2/P3 门禁：单叶子多交付物 → `contract-gap` + 交付物清单 + 重拆、低质量计划重拆、仍低则标 `qualityGap` 并跳过叶子 |
| `test/decomposition.mjs` | 交付物拆解与质量纯函数：交付物提取（换行、`；`、编号、`和/以及/分别/、`）、`hasMultiDeliverableText`、`validateDecomposition`（接受 root / `{tree}` / `phases`）、交付物清单解析（JSON 数组、代码围栏、前后夹解释、对象包一层）、`validateDeliverablePlan`（≥ 2 个可执行子项、verify 非空且覆盖交付物）、`computePlanQuality`（四维加权、缺口、阈值覆盖与判定翻转、粗叶子、错误依赖、空计划）、阈值归一与四维权重合计为 1 |
| `test/integration-recursive.mjs` | 假 subagents 驱动真实 `autoharness_run`：递归拆解 → 叶子串行执行、兄弟失败不阻塞、rollup → run 状态、超限叶子本轮跳过且 resume 后完成、执行预算耗尽保留 pending、续跑跳过 done、旧格式迁移、半棵树重规划、`syncPlanState` 面板派生 |
| `test/panel-harness.mjs` | 用最小 React 桩件 + 假 `fetch` 驱动面板：任务列表、完成/进行中/失败/中断/树形 state 详情、叶子不重复渲染、轮询不覆盖已选任务、返回导航；空任务 / HTTP 409 / 网络错误 / 等待开始 / 自动跳转的向导状态；二次确认删除；列表加载中与空列表占位；列表与详情的叶子进度夹具；计划质量行（`planQuality`：分数、阈值、维度、缺口、「质量不足」）以及旧 run 不渲染该行；只有运行中的 run 保持轮询 |
| `test/host-routes.mjs` | 宿主路由：注册、列表/详情、404、启动时中断标记、其它数据不被改动（在临时 HOME 副本里跑） |
| `test/self-iteration.mjs` | 假 subagents 驱动自迭代闭环：plan gate 把占位/未覆盖契约标成 `contract-gap`、run 级整体验收让「只交部分产物」收口 partial、`usage.calls/byRole/elapsedMs` 与 `maxRunCalls` 硬上限、并发 `resume` 返回 409 且只执行一次、usage 跨 resume 累计、有界自动续跑（≤2 轮且不重跑 done 叶子） |
| `test/verdict.mjs` | `judgeVerdict` 回归（VERDICT 行、MAIN_EXIT、负向测试、无 VERDICT → FAIL） |
| `test/responsive-a11y.mjs` | 用 `render-preview` 生成首页/列表/详情/向导，静态检查溢出容器、`:focus-visible`、`aria-label` 与可聚焦标记，并在 375×900 下检查；本机有 Chrome / Edge / Chromium 时再通过 CDP 真实测量 `scrollWidth <= clientWidth` 和 Tab / focus 行为（不装依赖；没有浏览器时浏览器部分干净跳过） |

想用自己的历史数据跑：

```bash
AH_RUNS=~/.dsh/autoharness-runs.json node test/panel-harness.mjs
AH_RUNS=~/.dsh/autoharness-runs.json node test/host-routes.mjs
AH_RUNS=~/.dsh/autoharness-runs.json AH_RUN=<runId> node test/render-preview.mjs
```

目录：

```
dsh-autoharness/
├─ index.js              # 宿主半：工具 + run 仓库 + web 路由
├─ lib/plan-tree.mjs     # 纯递归计划树 + 注入 spawn 的拆解入口
├─ client.js             # 浏览器半：侧栏面板 + 任务详情
├─ cordis.patch.yml      # 插入宿主插件的 bundle 层
├─ package.json          # dsh.bundle.patch + dsh.client 元数据
├─ docs/                 # 架构、最初设计稿、截图
└─ test/                 # 无浏览器 harness 与 fixture
```

## 常见问题

### 如何续跑？

以 `partial` / `error` 结束的 run 不会自己重试：终态后轮询已经停止，面板也不会替你调用 `resume`。在面板里打开这条任务，「失败叶子与续跑」卡会列出每个失败叶子及其验证原因、reflector 的建议、pending（超限或预算耗尽）的叶子，以及 `runId` 和「复制 runId」按钮。然后在对话里说：

> 续跑 run-mx1a2b3c-d4e

或直接调用工具：`{"resume": "run-mx1a2b3c-d4e"}`。`resume` 会跳过所有已完成的叶子子树、使用新的子代理预算、清除 `overCap`，只执行失败和 pending 的叶子。已 `done` 且没有失败/pending 叶子的 run 不显示续跑卡。

### 如何看进度？

- **面板里** —— 运行期间打开右侧栏 **AutoHarness**：首页实时卡片有「查看进度 →」；任务列表和任务详情都有叶子进度条（`已完成 N/M 叶子 · %`）、当前叶子展示 id、运行时长、失败叶子与告警数。
- **背后** —— 详情页每 2.5 秒轮询 `/autoharness/api/state?run=<runId>`，列表每 4 秒轮询 `/autoharness/api/v1/runs`；run 进入 `done` / `partial` / `error` / `interrupted` 后停止轮询，重新选中会再取一次。
- **自己接仪表盘** —— [HTTP 接口](#http-接口)里有同样的数字：`leafTotal`、`leafDone`、`leafFail`、`leafPercent`、`durationMs`。

## 参与

欢迎 issue 和 PR，见 [CONTRIBUTING.md](CONTRIBUTING.md)。提交前请跑 `npm test`。

## 许可

[MIT](LICENSE) © 2026 AutoHarness contributors。

## 致谢

设计参考了：

> Yan, H., Su, M., Zhang, H., Li, Z., Zhang, C., Zhang, S., Chen, Y., Bai, L., & Hu, S. (2026). *Harness-of-Harness: Multi-Day Autonomous Software Development with Continual Improvement*. arXiv preprint [arXiv:2609.01481](https://arxiv.org/abs/2609.01481).

本插件为独立实现，与论文作者无关。
