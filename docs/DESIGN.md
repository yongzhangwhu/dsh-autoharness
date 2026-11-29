# AutoHarness 插件方案设计（完整版）

> **状态：最初设计稿，非当前实现说明。** 本文件保留最初的目标、取舍与完整方案，其中一部分能力尚未实现（人工闸门 / 计划审核 / 暂停与中止、预算编辑、每增量 git 快照、SQLite ledger）。当前实现范围见 [ARCHITECTURE.md](ARCHITECTURE.md) 与 README 的「实现范围」一节。

> 一个 DeepSeek Harness 插件：通用的自主任务引擎。给定「目标 + 类型 + 验收标准」，自动完成 规划 → 执行 → 验证 → 记录 → 反思 的迭代，直到任务完成或预算耗尽，全程可监控、可干预。
> 对标论文 *Harness-of-Harness*（arXiv 2609.01481，下称 HoH）。全文用「小初高英语学习」小程序作为流程示例。

---

## 1. 概述

### 1.1 定位与目标

AutoHarness 解决一个具体问题：**LLM 单轮能产出"一次结果"，但难以产出"一个越做越好的项目"**。它不制造新能力，而是把 DSH 的一次性子代理调用，组装成带记忆、带门槛、带版本的持续改进过程。

三个核心目标（本版需求）：

1. **确定的流程** —— 框架驱动、状态机固定，模型只填四个纯函数式角色，不"自由发挥"。
2. **友好的交互** —— 人在关键闸门可介入（提交、审计划、暂停、中止、看结果）。
3. **进度监控** —— 每一刻状态、每一轮迭代结果，实时可见、可回溯、可续跑。

### 1.2 核心思想（对标 HoH）

HoH 的贡献是"在现有 harness 之上再套一层编排"。逐条翻译为设计原则：

| # | HoH 做法 | 抽象原则 | 落点 |
|---|---|---|---|
| P1 | 叠加在现有 harness 上 | 编排层与执行层分离 | 复用 DSH 子代理后端，插件自身不实现 agent |
| P2 | 组织成 规划→编码→测试 循环 | 确定性控制循环 | 宿主状态机 + 后台 job |
| P3 | 修复与能力增长平衡 | 双队列 backlog | pending（增长）/ failed（修复） |
| P4 | 拆成小而可验证增量 | 可验证增量契约 | 每个增量带 verify 契约 |
| P5 | 实现期测试与独立评测分离 | 执行者 ≠ 裁判 | executor/verifier 独立 spawn + 独立 cwd |
| P6 | 约束产出不约束工作流 | 契约式提示 | executor 只给契约，步骤自由 |
| P7 | 渐进暴露工具/技能 | 按角色裁剪工具面 | 4 个角色 preset |
| P8 | 鼓励复用而非重建 | 复用判据 | 增量带 reuse 字段 + git 历史 |
| P9 | 维护版本化历史 | 每增量打快照 | git commit + tag，可回溯可续跑 |

### 1.3 术语

| 术语 | 含义 |
|---|---|
| run | 一次任务执行（从 INTAKE 到 COMPLETED） |
| increment | 一个可验证增量（backlog 的最小单元） |
| verify 契约 | 增量附带的"可判定真假"的验收规格 |
| verdict | verifier 的输出 `{pass, evidence, reason}` |
| ledger | 每轮迭代的不可变记录（iterations 表） |
| 角色 | planner / executor / verifier / reflector 四类子代理 |

---

## 2. 总体架构

```
                    ┌─────────────────────────────────────────────┐
 人 / 父 agent ────▶│        AutoHarness 宿主插件（确定性状态机）    │
  (UI面板 / 工具)    │                                             │
                    │  run 状态机 ──▶ 后台 job 循环 ──▶ 4 角色子代理 │
                    │      │                                      │
                    │      ├── storage domain（持久状态）            │
                    │      ├── session projection（实时投影 → UI）   │
                    │      └── git（版本快照）                      │
                    └─────────────────────────────────────────────┘
                            │ startActivation(spawn, preset)
      ┌─────────────┬───────┴──────┬────────────────┐
      ▼             ▼              ▼                ▼
   planner       executor       verifier        reflector
   (拆解)        (实现)          (独立判定)       (策略)
      │             │              │                │
      ▼             ▼              ▼                ▼
   backlog       工作区(git)     verdict          policy
```

- **状态机在宿主 Node 代码里**（确定性），模型只承担 4 个纯函数式角色。
- 每次角色调用是 **spawn 子代理**（全新上下文），输入在 prompt 显式构造，杜绝跨轮污染。
- 循环作为**后台 job**运行；每一步先落盘再执行，崩溃后从 ledger 续跑。

---

## 3. 确定的流程（状态机）

### 3.1 任务生命周期

```
INTAKE ─▶ PLANNING ─▶ PLAN_REVIEW ─▶ EXECUTING ─▶ DELIVERING ─▶ COMPLETED
                ▲          │             │
                └──改计划──┘       PAUSED ◀──▶ EXECUTING（暂停/继续）
                                    STOPPED / FAILED
```

| 阶段 | 谁做 | 产出 |
|---|---|---|
| INTAKE | 人 / agent | 任务定义（§4.1） |
| PLANNING | planner | backlog（可验证增量 + verify 契约） |
| PLAN_REVIEW | **人**（闸门①） | 批准 / 编辑 / 驳回 |
| EXECUTING | 状态机 + 四角色 | 逐增量执行、验证、记录 |
| DELIVERING | 状态机 | 交付物 + ledger 摘要 + git tag |
| PAUSED / STOPPED | **人**（闸门②） | 暂停/继续/中止 |

### 3.2 循环体（EXECUTING 内部）

```
for iter in 1..maxIterations:
  kind  = policy.select(repairRatio)              # P3：修复 vs 增长
  inc   = pick(pending, failed)                   # 双队列取料
  impl  = startActivation(spawn, preset=executor, prompt=contract(inc))   # P6
  verdict = startActivation(spawn, preset=verifier, prompt=verify(inc))   # P5
  record(iterations, {inc, verdict, commit?})     # 先落盘
  if verdict.pass:
     git.commit(inc.artifact); git.tag("autoharness/iter-N")   # P9
     backlog.done.push(inc)
  else:
     backlog.failed.push(inc.with(verdict.reason))               # P3
  policy = reflector(ledger 摘要, verdict)        # 更新 repairRatio / 复用提示
  if goalMet(backlog, acceptance) or budgetExhausted(): break
```

- `delivery:'caller'` 让状态机直接 `await result`，不依赖父 agent 收完成通知。
- 每步超时 + 失败兜底：子代理超时/拒绝 → 记 failed，不中断整个 run。

### 3.3 双队列与策略（P3）

- backlog 分 `pending`（新增量，增长）与 `failed`（待修复）。
- 每轮按 `repairRatio` 概率从 failed 取料（修复），否则从 pending 取料（增长）。
- reflector 每轮微调 `repairRatio` 与复用提示，把失败原因注入下一轮的增量契约。

---

## 4. 通用性：任务类型 × 可插拔验证策略

### 4.1 任务定义（INTAKE 输入）

```jsonc
{
  "goal": "小初高英语学习小程序",
  "type": "code",                       // code|doc|research|data|design|manual
  "workspace": "default-workspace/eng-miniapp",
  "acceptance": [
    "三级学段词库 + 背单词 + 测验 + 进度统计",
    "pnpm build:mp-weixin 成功",
    "逻辑层单测全绿"
  ],
  "constraints": ["不接入真实付费", "UI 用 uni-app"],
  "budget": { "maxIterations": 12, "totalBudgetMs": 3600000 },
  "reviewRequired": true                // 是否强制人工审计划
}
```

### 4.2 六类验证策略

"通用"的核心是验证策略可插拔：

| type | 验证策略 | 判定 | 确定性 |
|---|---|---|---|
| `code` | 单测 + 编译 + 类型检查 | 自动 | ✅ |
| `doc` | 结构 rubric + lint + 事实性核对 | LLM-judge + 自动 | ⚠️ |
| `research` | 引用可溯源（academic 工具）+ rubric | LLM-judge | ⚠️ |
| `data` | schema 校验 + 统计断言 | 自动 | ✅ |
| `design` | 截图 + check_design 指标 + rubric | 自动 + rubric | ⚠️ |
| `manual` | 人工审批闸门 | 人工 | 👤 |

### 4.3 增量与 verdict 结构

```jsonc
// 增量（planner 产出）
{ "id": "B1",
  "goal": "SRS 记忆算法（艾宾浩斯间隔）",
  "verify": { "strategy": "code", "command": "pnpm test -- srs",
              "mustProduce": ["src/core/srs.ts"], "acceptance": "interval(5)==15" },
  "reuse": ["src/core/srs.ts"], "dependsOn": ["A1"] }

// verdict（verifier 产出）
{ "pass": true, "evidence": "3 passed", "reason": "", "strategy": "code", "confidence": 1.0 }
```

---

## 5. 数据模型（storage domain `autoharness` v1）

```
runs:       runId → { goal, type, workspace, status, phase, createdAt, updatedAt,
                      iteration, counters{total,pending,done,failed,inProgress},
                      currentIncrement, headCommit, budgetUsed, budgetCap,
                      jobId, error? }
iterations: runId#iter → { iter, role, increment, verdict, artifact, commit,
                           durationMs, policyNote, ts }
backlogs:   runId → { pending:[increment], failed:[increment], done:[increment] }
```

- `status ∈ {queued, planning, plan_review, running, paused, delivering, completed, failed, stopped}`
- 状态每步先落盘再执行 → 崩溃后从 ledger 续跑（P9）。
- schema 校验由 `defineDomain` 保证；写入 `await` 落盘后才 resolve，读同步。

---

## 6. 角色与预设（P5 / P7）

| 角色 | 后端 | 工具面 | 权限 | 输入 → 输出 |
|---|---|---|---|---|
| planner | spawn | 读文档 / 读数据 / 读 git log | 只读 | task → backlog JSON |
| executor | spawn | 全量写 + shell + 该类型工具链 | workspace-write | 增量契约 → 交付物 |
| verifier | spawn | 只读 + 跑验证命令 + 截图 | 只读 + 临时目录 | 交付物 + 契约 → verdict |
| reflector | spawn | 读 ledger / git history | 只读 | ledger 摘要 → policy |

- 差异点由 `startActivation({ agentPreset })` 指定；每个 preset 声明工具集 + persona + 模型。
- verifier 与 executor **不共享 cwd 草稿区**：executor 的 scratch 在独立子目录，verifier 只拿到交付物路径与判定式（P5 落地）。
- 复用（P8）：planner/executor 的 prompt 显式给现状清单 + `reuse` 字段。

---

## 7. 交互设计（友好交互）

### 7.1 生命周期 × 交互点

| 阶段 | 交互 | 主体 |
|---|---|---|
| INTAKE | 提交任务 | 人 / agent |
| PLAN_REVIEW | 审计划（批准/编辑/驳回） | 人（闸门①） |
| EXECUTING | 暂停/继续/中止 | 人（闸门②） |
| 任意 | 查状态 | 人 / agent |
| DELIVERING | 看交付物 / 回滚 | 人 |

### 7.2 UI 面板分区

```
┌─ 新建任务 ───────────────────────────────┐
│ 目标…  类型[下拉]  验收标准…  预算…   [开始] │
├─ 计划审阅（PLAN_REVIEW）──────────────────┤
│ 增量列表（可展开 verify 契约） [批准][编辑][驳回]│
├─ 执行监控（EXECUTING）────────────────────┤
│ 阶段步进条：规划→执行→交付                   │
│ 迭代瀑布（实时）：●通过 ●失败 ●修复 ●进行中     │
│ 烧尽：pending/done/failed 计数              │
│ 当前增量卡片（进行中动画）                    │
│ [暂停][继续][中止]                         │
├─ 交付（DELIVERING）───────────────────────┤
│ 交付物列表 + ledger 摘要 + git 标签         │
└────────────────────────────────────────────┘
```

### 7.3 工具面（agent 与 UI 共用同一份状态）

```
autoharness/run     run(task) → { runId, jobId }
autoharness/plan    plan(runId) → backlog
autoharness/review  review(runId, {action, edits?}) → 批准/编辑/驳回
autoharness/status  status(runId) → 实时快照
autoharness/pause / resume / stop
autoharness/result  result(runId) → { artifacts, ledger, head, summary }
```

- UI 与工具读同一份 storage 状态，会话里调工具、面板里点按钮，互不打架。

---

## 8. 进度监控机制

### 8.1 状态来源

单一事实源 = storage domain 的 `runs / iterations / backlogs` 三表（§5）。后台循环每步落盘；客户端不直接读 storage，而是订阅**投影**。

### 8.2 实时投影

- 用 `ctx.sessionProjections` 把 storage 状态折叠成可订阅投影；`apply(state, event)` 纯同步，未变返回同引用，零开销。
- 状态变更经 `domain/changed` 事件触发投影刷新 → UI 增量更新（DSH practices：投影派生，不订阅事件、不轮询）。

### 8.3 监控指标

| 指标 | 来源 | 展示 |
|---|---|---|
| 阶段 | runs.phase | 阶段步进条 |
| 进度 | runs.iteration / counters | 迭代数 + 烧尽计数 |
| 当前增量 | runs.currentIncrement | 当前增量卡片 |
| 逐轮结果 | iterations | 迭代瀑布（状态点 + 证据 + commit） |
| 预算消耗 | runs.budgetUsed/budgetCap | 进度条 |
| 版本 | runs.headCommit | git 标签列表 |

### 8.4 持久化与续跑

- 循环跑在 `ctx.jobs` 后台，不阻塞父 agent。
- 每步先落盘 → 崩溃后按 runs.status + ledger 续跑，不重复已完成增量。

---

## 9. 技术映射（DSH 均已核实）

| 需求 | DSH 机制 |
|---|---|
| 面向模型/UI 的命令 | `ctx.tools.register({name, description, parameters, output, execute})` |
| 持久状态 | `ctx.storageDomain.open(defineDomain({name:'autoharness', version:1, tables}))` |
| 后台长循环 | `ctx.jobs` |
| 实时 UI 状态 | `ctx.sessionProjections`（投影）→ client slot |
| 角色子代理 | `ctx.subagents.startActivation({provider, agentPreset, prompt, delivery})`（spawn） |
| 配置 | schemastery `Config` + `settings.register(name, Config, {applies:'live'})` |
| 客户端 UI | `ctx.slots`（`sidebar.panellist` + `main`），插件对象返回 `inject:['slots']` |
| 版本快照 | git CLI（宿主调 git commit/tag） |

---

## 10. 配置（Config）

```
enable: bool = true
maxIterations: number = 12
repairGrowthRatio: number = 0.5
perRoleTimeoutMs: number = 600000
totalBudgetMs: number = 3600000
autoCommit: bool = true
planReviewRequired: bool = true      # 闸门①：是否强制人工审计划
allowPause: bool = true              # 闸门②
defaultType: 'code' = 'code'
executorPreset / verifierPreset / plannerPreset / reflectorPreset: string
verifiers: { code: {}, doc: {}, research: {}, data: {}, design: {}, manual: {} }
sandboxExecutor: 'workspace-write' = 'workspace-write'
sandboxVerifier: 'read-only' = 'read-only'
allowNetwork: bool = false           # 默认断网，防供应链风险
```

---

## 11. 安全与权限

- **沙箱**：executor `workspace-write`，verifier 只读，planner/reflector 只读。
- **网络**：默认 `allowNetwork=false`；需要拉依赖时单独放开 executor 且要审批。
- **预算**：`maxIterations` + `totalBudgetMs` + 单角色超时，三重上限。
- **隔离**：每轮 spawn 全新子代理，不继承父会话记忆；verifier 读不到 executor 草稿。
- **失败不扩散**：单增量失败只回灌 failed，不崩整个 run；可随时 stop。

---

## 12. 实现路线图

| 里程碑 | 内容 | 状态 |
|---|---|---|
| M0 | 骨架 + 侧栏 UI（mock） | ✅ 完成 |
| M1 | 单轮直跑：planner→executor→verifier（code 类型） | ✅ 完成（真实子代理，已验证 add/double/CSV 等任务） |
| M2 | 循环 + 持久化 + 进度投影 | ✅ 完成（循环 + 文件持久化 + `/autoharness/api/state` 投影） |
| M3 | 可插拔 verifier 注册表 + 六类 task.type | ✅ 完成（`VERIFY_STRATEGY` 六类策略） |
| M4 | 友好交互：新建/审计划/暂停/中止/交付 | ✅ 完成（UI 五阶段 + 暂停/中止 + 真实状态接入） |
| M5 | 多类型打磨 + 长跑压测（对标论文多日场景） | ⬜ |

### 12.1 实现现状（v1.2）

**宿主侧（index.js，真实执行引擎）**
- `autoharness_run` 工具：`planner → executor → verifier` 真实子代理循环，`exec.agent` 作父代理，`provider: "spawn"`，`delivery: "caller"`。
- **修复循环**：verifier `FAIL` → `reflector` 反思 → `executor` 修复 → 重验，最多 3 次，超限标记失败。
- **严格判定**：verifier 强制首行 `VERDICT: PASS/FAIL`，正则解析（避免宽松误判）。
- **六类 verifier 策略**：`code` 执行验证 / `doc` 结构核验 / `research` 来源核验 / `data` 数据核验 / `design` 视觉核验 / `manual` 人工核验。
- **持久化**：`~/.dsh/autoharness-runs.json`（planner 后 + 每增量 + 结束/出错时落盘，保留最近 50 个）。
- **状态路由**：`/autoharness/api/state`（当前/指定 run）、`/autoharness/api/runs`（历史）。

**客户端侧（client.js，UI）**
- 五阶段可点流程、深色极简主题、计划/执行流程图、暂停/继续/中止、角色模型选择、用户指南。
- 轮询 `/autoharness/api/state`；有真实 run 时计划/执行/交付页展示真实数据，否则回退演示流程。

**已验证的真实运行**
- `add` 函数：4 增量，真实创建 `add.js`/`add.test.js`，`node --test` 3/3 通过。
- `double` 函数：4 增量，真实产物 + 断言测试通过。
- 矛盾验收 `add(1,1)===3`：触发完整修复循环，系统诚实报告验收缺陷而非篡改实现。
- `doc` 类型 README：走 `doc·结构核验` 策略，通过。

---

## 13. 风险与边界

- **可验证前提**：自动收益绑定在"可判定增量"上；doc/research/design 靠 rubric/LLM-judge 降级，确定性下降，是最弱环节。
- **上限由执行层决定**：AutoHarness 不产生新能力，只保证不浪费。
- **子代理成本**：每轮 ≥2 次 LLM 子代理，token 随迭代线性放大，必须靠 budget 闸门。
- **人工闸门 vs 自主**：`planReviewRequired` 决定是否强制审计划；全自动时关掉，但失去闸门①。

---

## 14. 附录 A：小程序示例完整走查

以「小初高英语学习小程序」为 `code` 类型任务，走一遍完整生命周期：

### INTAKE
```
goal: 小初高英语学习小程序
type: code
acceptance: [三级学段词库+背单词+测验+进度, build:mp-weixin 成功, 逻辑单测全绿]
budget: 12 轮 / 60 min
```

### PLANNING（planner 产出 backlog，按依赖序切 7 条端到端切片）

数据层 → 领域逻辑 → 工程壳 → 背单词闭环 → 测验 → 进度/错题 → 登录同步。

### PLAN_REVIEW（人批准）

10 个增量，每个带 verify 契约（见附录 B）。

### EXECUTING（循环，示例片段）

- **iter 1 · A1（grow）**：词库 schema + 校验 → verifier 跑 `pnpm check:data` → `pass` → commit+tag
- **iter 2 · B1（grow）**：SRS 间隔算成等差 → verifier `pnpm test -- srs` → `fail`（interval(5)==15 got 5）→ 回灌 failed
- **iter 3 · B1（repair）**：reflector 提示按艾宾浩斯封顶 → 修复 → `pass` → commit+tag
- **iter 4 · C1（grow）**：工程壳编译 → `build:mp-weixin ok` → `pass`
- **iter 5 · D1（grow）**：单词卡片 + TTS → `design` 策略（编译 + 截图 rubric）→ 进行中…

### DELIVERING

交付物：`data/*.json`、`src/core/{srs,quiz,progress}.ts`、`pages/*`、`components/quiz/*`；ledger 摘要 + git 标签 `autoharness/iter-1..N`。

### 特殊点：小程序桌面跑不起来

- 逻辑/数据/编译 → 自动判定（不依赖微信运行时）。
- 视觉/交互 → verifier 走 uni-app H5 端编译 + 无头浏览器截图 + `check_design` 指标 → 结构化 verdict。
- 真机/微信开发者工具最终验收 → 降级为 `manual` 闸门。

---

## 15. 附录 B：小程序增量清单（backlog）

| id | 依赖 | goal | verify.strategy | verify.command | mustProduce |
|---|---|---|---|---|---|
| A1 | — | 词库 schema + 校验 | data | `pnpm check:data` | `src/data/schema.ts` + 3 json |
| A2 | A1 | 三级学段样例数据 | data | `pnpm check:data` | `data/{primary,junior,senior}.json` |
| B1 | A1 | SRS 记忆算法 | code | `pnpm test -- srs` | `src/core/srs.ts` |
| B2 | B1 | 测验判分 + 正确率 | code | `pnpm test -- quiz` | `src/core/quiz.ts` |
| C1 | A2 | uni-app 工程 + 三 tab 骨架 | code | `tsc --noEmit && build:mp-weixin` | `pages/{home,study,mine}` |
| D1 | B1,C1 | 单词卡片 + TTS 发音 | design | 编译 + 截图 rubric | `pages/study` |
| D2 | D1 | 认识/不认识→SRS 接线 | code | `pnpm test` + 编译 | `pages/study` + `srs` |
| E1 | B2,D1 | 选择题 / 拼写 / 听写 | code | `pnpm test -- quiz*` | `components/quiz/*` |
| F1 | B2 | 进度投影 + 错题本 + 打卡 | code | `pnpm test -- progress` | `src/core/progress.ts` + `pages/mine` |
| G1 | C1 | 微信登录 + 同步 | manual | 微信开发者工具人工 | `src/login` |
