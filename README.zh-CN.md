# dsh-autoharness

[![ci](https://github.com/yongzhangwhu/dsh-autoharness/actions/workflows/ci.yml/badge.svg)](https://github.com/yongzhangwhu/dsh-autoharness/actions/workflows/ci.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> DeepSeek Harness 的自主迭代任务引擎：规划 → 执行 → 验证 → 反思，一次工具调用跑完整个闭环。

[English](README.md) · [设计说明](docs/DESIGN.md) · [架构](docs/ARCHITECTURE.md)

![AutoHarness 面板 · 任务详情](docs/screenshots/detail-live.png)

这个插件把 DSH 的「一次性子代理调用」组织成循环：planner 把需求拆成阶段和**可验证增量**，executor 逐个实现，verifier 用独立上下文实际检查验收标准，失败时 reflector 给出诊断供下一次修复。全程无人闸门，每一步都落盘，面板里能实时看，也能事后翻。

它是论文 **Harness-of-Harness** 思路在 DSH 子代理运行时上的一个落地实现（见[致谢](#致谢)）。

---

## 能力

- **一个工具跑完整闭环** —— `autoharness_run` 负责规划、执行、验证、重试；调用方拿到 `runId`、计划和每一步结果。
- **两层拆解** —— 需求 → 2–5 个阶段 → 每阶段 2–4 个增量，每个增量带具体的 `verify` 契约（命令 / 断言 / 检查点）。
- **独立验证** —— verifier 是全新子代理，必须真的执行检查并回答 `VERDICT: PASS|FAIL`；按任务类型（`code`、`doc`、`research`、`data`、`design`、`manual`）套不同评分表。
- **反思后修复** —— 每个增量最多 3 次尝试，失败时 reflector 写诊断，喂进「修复」提示词。
- **可续跑** —— `resume: "<runId>"` 从第一个未完成的阶段/增量继续（超时、崩溃、DSH 重启之后都行）。
- **实时面板** —— 首页、任务管理、任务详情（阶段/增量/验证状态/执行轨迹/报错）；运行中的任务每 2.5 秒自动刷新。
- **数据只在本地** —— 运行状态存在 `~/.dsh/autoharness-runs.json`，插件不上传任何东西。

## 截图

| 首页 | 任务管理 |
|---|---|
| ![首页](docs/screenshots/home.png) | ![任务管理](docs/screenshots/tasks.png) |

| 进行中任务详情 | 已完成任务详情 | 失败任务详情 |
|---|---|---|
| ![进行中](docs/screenshots/detail-live.png) | ![已完成](docs/screenshots/detail-done.png) | ![失败](docs/screenshots/detail-error.png) |

> 截图由 `test/render-preview.mjs` 用 `test/fixtures/demo-runs.json`（虚构数据）渲染。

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
| `resume` | `task` / `resume` 二选一 | 已有 `runId`；已完成的阶段/增量跳过，其余继续。 |
| `type` | 否（默认 `code`） | 决定验证策略与评分表。 |
| `acceptance` | 否 | 一行一条验收标准，会写进 verifier 的提示词。 |
| `cwd` | 否 | 子代理的工作目录。 |

> 面板里的「新建任务」向导是 UI 演示（假数据）；真实任务要从对话里发起（工具需要 agent 上下文）。「任务管理 → 任务 → 详情」看的是真实 run。

### 面板

| 页面 | 内容 |
|---|---|
| 首页 | 正在执行的任务、总数/成功率/运行中、最近任务 |
| 任务管理 | 按运行中 / 已完成 / 失败·中断分组，带状态、增量数、步数、当前增量、时间 |
| 任务详情 | 任务全文、验收标准、当前增量、通过统计、阶段与增量（含每个增量的验收方式）、计划、执行轨迹（planner/executor/verifier/reflector）、错误与堆栈、删除 |
| 指南 | 五阶段流程与核心概念说明 |

DSH 停止时还停在 `planning` / `executing` 的 run，会在下次启动时标成 `interrupted`（已中断），面板不会一直显示「执行中」。

## HTTP 接口

面板就是这三个只读/删除接口的客户端，可以自己接仪表盘。

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/autoharness/api/state` | 最新一条 run 的完整状态；`?run=<runId>` 取指定 run |
| `GET` | `/autoharness/api/v1/runs` | run 列表（`runId`、`task`、`type`、`status`、`phase`、`createdAt`、`updatedAt`、`current`、`planCount`、`stepCount`） |
| `POST` | `/autoharness/api/delete` | `{ "runId": "…" }` 删除一条 run |

## 工作方式

![AutoHarness 工作方式](docs/workflow-poster.png)

*四个小角色共用同一个可验证循环：planner 挑一个增量，executor 实现，独立的 verifier 跑检查，没通过的交给 reflector 诊断后再重做。每通过一步就垒进项目，全部满足最初的验收标准才算完。*

```
需求
  │
  ▼
planner ── 2–5 个阶段（每个阶段可独立验收）
  │
  ▼  逐阶段
planner ── 2–4 个可验证增量 {id, goal, verify}
  │
  ▼  逐增量
executor ── 实现 ──► verifier ── PASS ──► 完成
  ▲                     │
  └──── 反思后重试 ◄────┘ FAIL（最多 3 次）
```

- 循环在宿主代码里（`index.js`），不靠模型自由发挥，是确定性的。
- 每个角色都是**全新子代理**（`startActivation` + `delivery: "caller"`），上一轮的上下文不会污染下一轮。
- 一次 run 有 90 次子代理调用预算，超了直接报错，不会无限循环。
- 每一步都写盘，这也是 `resume` 能工作的原因。

数据模型、状态机与验证策略见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 实现范围

已实现：真实执行引擎、两层拆解、分类型验证、失败重试与反思、续跑、运行状态持久化、web 路由、面板。

未实现（保留在 [docs/DESIGN.md](docs/DESIGN.md) 作为最初设计）：人工闸门（计划审核 / 暂停 / 中止）、预算编辑、每增量 git 快照、面板内暂停、SQLite ledger。

## 开发

没有构建步骤：宿主半是普通 ESM（`index.js`），客户端半是浏览器模块（`client.js`），由 DSH 客户端加载器加载。

```bash
npm test          # 面板交互 harness + 宿主路由 harness（自带 fixture）
npm run preview   # 把详情页渲染到 test/out/run-detail.html
```

| 测试 | 覆盖 |
|---|---|
| `test/panel-harness.mjs` | 用最小 React 桩件 + 假 `fetch` 驱动面板：任务列表、完成/进行中/失败/中断详情、轮询不覆盖已选任务、返回导航 |
| `test/host-routes.mjs` | 宿主路由：注册、列表/详情、404、启动时中断标记、其它数据不被改动（在临时 HOME 副本里跑） |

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
