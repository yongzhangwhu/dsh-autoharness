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
- **独立验证** —— verifier 是全新子代理，必须真的执行检查并回答 `VERDICT: PASS|FAIL`；按任务类型（`code`、`doc`、`research`、`data`、`design`、`manual`）套不同评分表。
- **反思后修复** —— 每个叶子最多 3 次尝试，失败时 reflector 写诊断，喂进「修复」提示词。
- **可续跑** —— `resume: "<runId>"` 从第一个未完成的叶子继续（超时、崩溃、DSH 重启之后都行）；旧的「阶段/增量」run 会自动迁移成叶子 children 再继续。
- **实时面板** —— 首页、任务管理、任务详情（递归计划树/叶子状态/执行轨迹/报错）；运行中的任务每 2.5 秒自动刷新。
- **数据只在本地** —— 运行状态存在 `~/.dsh/autoharness-runs.json`，插件不上传任何东西。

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
  "resume": "run-mx1a2b3c-d4e"     // 可选：续跑已有 run
}
```

| 参数 | 必填 | 说明 |
|---|---|---|
| `task` | `task` / `resume` 二选一 | 要做什么。 |
| `resume` | `task` / `resume` 二选一 | 已有 `runId`；已完成的叶子子树跳过，其余继续。 |
| `type` | 否（默认 `code`） | 决定验证策略与评分表。 |
| `acceptance` | 否 | 一行一条验收标准，会写进 verifier 的提示词。 |
| `cwd` | 否 | 子代理的工作目录。 |

> 面板里的「新建任务」向导是 UI 演示（假数据）；真实任务要从对话里发起（工具需要 agent 上下文）。「任务管理 → 任务 → 详情」看的是真实 run。

### 面板

| 页面 | 内容 |
|---|---|
| 首页 | 正在执行的任务、总数/成功率/运行中、最近任务 |
| 任务管理 | 按运行中 / 已完成 / 失败·中断分组，带状态、叶子数、步数、当前叶子、时间 |
| 任务详情 | 任务全文、验收标准、当前叶子、通过统计、递归计划树（每个叶子含验收方式）、扁平计划、执行轨迹（planner/executor/verifier/reflector）、错误与堆栈、删除 |
| 指南 | 五阶段流程与核心概念说明 |

DSH 停止时还停在 `planning` / `executing` 的 run，会在下次启动时标成 `interrupted`（已中断），面板不会一直显示「执行中」。

## HTTP 接口

面板就是这三个只读/删除接口的客户端，可以自己接仪表盘。

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/autoharness/api/state` | 最新一条 run 的完整状态；`?run=<runId>` 取指定 run |
| `GET` | `/autoharness/api/v1/runs` | run 列表（`runId`、`task`、`type`、`status`、`phase`、`createdAt`、`updatedAt`、`current`、`planCount`、`stepCount`） |
| `POST` | `/autoharness/api/delete` | `{ "runId": "…" }` 删除一条 run |
| `POST` | `/autoharness/api/start` | `{ "task", "type", "acceptance" }` 把任务作为用户消息注入当前会话，由 agent 自己调用工具；返回 `{ submitted: true }`（没有活跃 agent 时 409）。面板用 `/autoharness/api/v2/start`，它按 effect 注册，插件热重载后能替换 handler |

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
- 规划与执行共享 90 次子代理调用预算：规划最多 36 次（40%），最大深度 5，**规划期粗上限**为 `(90 - 36) / 2 = 27`。规划结束后再按实际调用数重算最终上限：`max(1, floor((90 - 规划调用数) / 2))`——`planCalls ≥ 1` 时最高 44（45 仅是 `planCalls = 0` 的理论值），所以规划只花 1 次时 28 个叶子可以一轮跑完。超过最终上限的叶子标 `overCap` 并保持 `pending`，**本轮不执行**，run 以 `partial` 结束并记 warning；`resume` 会使用新预算、清除 `overCap` 后执行它们。若执行阶段仍然耗尽预算，剩余的非超限叶子保留 `pending`，run 以 `partial` 结束并记 `execution-budget` warning，而不是整轮报错。已结束（done）的 run 在详情里保留历史告警，但列表角标只对非 done 显示。
- planner 给多少子项就收多少：6 个就是 6 个；超过 8 个或叶子超上限只记 warning，多出的叶子带 `overCap` 保留 `pending`，不静默丢弃。
- 关键步骤都会写盘（包括每次 split），这也是 `resume` 能工作的原因；带 `phases[].increments` 的旧 run 会在续跑时迁移成叶子 children。

数据模型、状态机与验证策略见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 实现范围

已实现：真实执行引擎、递归拆解到可执行叶子、分类型验证、失败重试与反思、续跑与旧格式迁移、运行状态持久化、web 路由、面板。

未实现（保留在 [docs/DESIGN.md](docs/DESIGN.md) 作为最初设计）：人工闸门（计划审核 / 暂停 / 中止）、预算编辑、每叶子 git 快照、面板内暂停、SQLite ledger。

## 开发

没有构建步骤：宿主半是普通 ESM（`index.js`），客户端半是浏览器模块（`client.js`），由 DSH 客户端加载器加载。

```bash
npm test          # 计划树 + 集成 + 面板 + 宿主路由 + verdict harness
npm run preview   # 把详情页渲染到 test/out/run-detail.html
```

| 测试 | 覆盖 |
|---|---|
| `test/plan-tree.mjs` | 纯计划树逻辑 + 脚本化假 planner：解析别名/围栏/数组、叶子/拆分判定、深度/预算/叶子上限停止、不截断、id 唯一、状态上卷、旧格式迁移、面板视图不重复叶子 id |
| `test/integration-recursive.mjs` | 假 subagents 驱动真实 `autoharness_run`：递归拆解 → 叶子串行执行、兄弟失败不阻塞、rollup → run 状态、超限叶子本轮跳过且 resume 后完成、执行预算耗尽保留 pending、续跑跳过 done、旧格式迁移、半棵树重规划、`syncPlanState` 面板派生 |
| `test/panel-harness.mjs` | 用最小 React 桩件 + 假 `fetch` 驱动面板：任务列表、完成/进行中/失败/中断/树形 state 详情、叶子不重复渲染、轮询不覆盖已选任务、返回导航 |
| `test/host-routes.mjs` | 宿主路由：注册、列表/详情、404、启动时中断标记、其它数据不被改动（在临时 HOME 副本里跑） |
| `test/verdict.mjs` | `judgeVerdict` 回归（VERDICT 行、MAIN_EXIT、负向测试） |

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

## 参与

欢迎 issue 和 PR，见 [CONTRIBUTING.md](CONTRIBUTING.md)。提交前请跑 `npm test`。

## 许可

[MIT](LICENSE) © 2026 AutoHarness contributors。

## 致谢

设计参考了：

> Yan, H., Su, M., Zhang, H., Li, Z., Zhang, C., Zhang, S., Chen, Y., Bai, L., & Hu, S. (2026). *Harness-of-Harness: Multi-Day Autonomous Software Development with Continual Improvement*. arXiv preprint [arXiv:2609.01481](https://arxiv.org/abs/2609.01481).

本插件为独立实现，与论文作者无关。
