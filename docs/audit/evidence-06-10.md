# AutoHarness 步骤 6–10 现状审计：代码证据核对

**审计对象**：`dsh-autoharness` v2.2.1（`package.json:3`；宿主半 `index.js` + 浏览器半 `client.js` + 纯逻辑层 `lib/plan-tree.mjs`）
**审计基线**：git `1f9d204`（`fix(host): persist run cwd and include it in resume instructions`）；工作区已有未跟踪的 `docs/audit/`、`check-accept.js`
**审计日期**：2026-11-30
**本文范围**：步骤 1–5（入口/规划/执行/验证/修复）已由同目录 `docs/audit/evidence-01-05.md` 覆盖；本文只做 6–10，且只做「定位 + 核对真实代码」，不做改造建议的最终裁决。

| 步骤 | 主题 | 主要落点 | 主要测试 |
|---|---|---|---|
| 6 | 预算与规模（90 次上限、规划 40%、动态叶子上限、分片） | `index.js` 常量与 `applyFinalLeafCap`、`spawn` 闸门；`lib/plan-tree.mjs` 的 `planCalls`/`maxLeaves` | `test/plan-tree.mjs`、`test/integration-recursive.mjs` 场景 6a–6d |
| 7 | 状态 / 续跑 / 暂停（持久化、resume、pause 边界、cwd、旧格式迁移） | `index.js` store/`loadRuns`/`markInterrupted`/`pauseHandler`/`resumeHandler`/`checkPaused` | `test/host-routes.mjs`、`test/integration-recursive.mjs` 场景 3/4/7/8 |
| 8 | 面板 / 交互（进度、暂停/继续、失败/续跑、空/错/加载态、可访问性） | `client.js` 进度卡、控制卡、失败续跑卡、列表三态、ARIA 与焦点样式 | `test/panel-harness.mjs`、`test/responsive-a11y.mjs` |
| 9 | 数据模型与测试（plan-tree 纯函数、集成测试、假 subagents） | `lib/plan-tree.mjs` 全部导出；`test/*` 的桩件与被测对象 | `npm test` 六个 harness |
| 10 | 自迭代闭环相关入口 | `index.js` 叶子内 executor→verifier→reflector 环 + 两条人工跨轮入口 | `test/integration-recursive.mjs` 场景 2 |

**核对方式**

1. **逐文件静态阅读**：`index.js` 全文、`lib/plan-tree.mjs` 全文、`client.js` 的相关函数段、`test/*` 六个 harness 的断言段。
2. **行号逐条回读**：本文出现的每一条 `文件:行`，都用 `node` 从磁盘重新读取该行文本并比对（不是凭记忆写号）；`index.js`/`client.js` 的行号与 `split('\n')` 口径一致。`.mjs` 引用同样逐条回读，只是不参与最外层验收脚本的「ts/tsx/js/jsx/json/md」正则计数。
3. **实跑测试（本机，2026-11-30）**：六个 harness 全部 `exit=0`、`0 FAIL`，合计 **474** 条 PASS。

| harness | 结果 | 用例数 |
|---|---|---|
| `test/verdict.mjs` | exit=0 | 11 |
| `test/plan-tree.mjs` | exit=0 | 104 |
| `test/integration-recursive.mjs` | exit=0 | 116 |
| `test/host-routes.mjs` | exit=0 | 40 |
| `test/panel-harness.mjs` | exit=0 | 154（渲染 1070 次） |
| `test/responsive-a11y.mjs` | exit=0（真实 375×900 视口 CDP 测量） | 49 |

> 口径备注：`.autoharness-notes/acceptance.md:22` 记录过更早一次「合计 414 例」（integration 99 / host-routes 20 / panel 131）。本次实测为 474（integration 116 / host-routes 40 / panel 154），说明 P10 之后测试用例仍在增长；本文只对**当前工作树**的实测数字负责。

---

## 6. 预算与规模

### 6.1 现状

预算有且只有一个定义处：总子代理调用 90 次、最大深度 5 层、规划最多占 40%（36 次）、规划期叶子粗上限 `floor((90-36)/2)=27`。规划期一旦「深度到限 / 规划预算到限 / 叶子数到粗上限」就把当前节点当叶子收口（不丢内容）；规划结束后宿主再按**实际** `planCalls` 重算最终叶子上限 `max(1, floor((90-planCalls)/2))`，超出上限的叶子标 `overCap` + `pending`，本轮不执行、`resume` 时清标记再跑。执行期在 `spawn` 唯一出口做硬闸：`budget >= 90` 抛 `AH_BUDGET`，由执行循环按「预算耗尽」而非 error 收口成 `partial`。

### 6.2 代码证据

| 编号 | 位置 | 说明 |
|---|---|---|
| E6-1 | `index.js:56` | `var MAX_CALLS = 90;` —— 总子代理调用上限，全仓库唯一数字来源 |
| E6-2 | `index.js:57` | `var MAX_DEPTH = 5;` —— 递归深度上限 |
| E6-3 | `index.js:58` | `var PLAN_BUDGET = Math.floor(MAX_CALLS * 0.4);` —— 规划预算 = 40% = 36 |
| E6-4 | `index.js:59` | `var MAX_LEAVES = Math.floor((MAX_CALLS - PLAN_BUDGET) / 2);` —— 规划期粗上限 27，按每叶子 2 次估算 |
| E6-5 | `index.js:329` | `var cap = Math.max(1, Math.floor((MAX_CALLS - planCalls) / 2));` —— 规划结束后按实际调用数重算最终上限 |
| E6-6 | `index.js:945-946` | 规划返回后立刻 `applyFinalLeafCap(...)`，把结果记进 `state.finalLeafCap` 供面板/测试读取 |
| E6-7 | `lib/plan-tree.mjs:573` | `if (planCalls >= planBudget)` —— 规划预算用尽时当前节点直接当叶子（不抛错） |
| E6-8 | `lib/plan-tree.mjs:578` | `if (leafCount >= maxLeaves)` —— 到粗上限停止下钻，当前节点保留为叶子 |
| E6-9 | `lib/plan-tree.mjs:584` | `planCalls++;` —— 每次 planner 调用计一次账，`decideNode` 拿到的是调用前的值（防止最后一次输出被自己反超） |
| E6-10 | `lib/plan-tree.mjs:654` | `root.planCalls = planCalls;` —— 实际规划调用数回传宿主，供 E6-5 重算上限 |
| E6-11 | `index.js:782-787` | 执行期硬闸：`if (budget >= MAX_CALLS)` 抛 `AH_BUDGET` 错误，否则 `budget++` —— 所有角色共用同一计数器 |
| E6-12 | `index.js:1093-1100` | 捕获预算错误后 `settleAfterBudget(state.tree)`：done/fail 保持不变，其余叶子退回 pending，绝不丢叶子 |
| E6-13 | `index.js:1141-1142` | run 收口只有 `done` / `partial` 两种；`budgetExhausted` 强制 `partial`，不会把预算耗尽标成 `fail` |
| E6-14 | `index.js:1122-1131` | 本轮没执行的超限叶子单独记 `leaf-cap-skipped` 告警，并说明 resume 会重新给预算 |
| E6-15 | `lib/plan-tree.mjs:545-548` | `leafCount > maxLeaves` 时保留节点、标 `overCap=true` + `status="pending"`，而不是丢弃 |
| E6-16 | `lib/plan-tree.mjs:295-302` | `previewIds` 把长 id 列表截成「前 10 个 + 共 N 个」，避免 step/warning 把 state 撑大 |
| E6-17 | `index.js:302` | `clearOverCap` 在续跑时清掉上一轮的 `overCap` —— 新一轮预算重新参与执行 |
| E6-18 | `index.js:1209` | 系统提示词对外口径：90 次 / 5 层 / 40%（36 次）/ 粗上限约 27 / 动态上限 `max(1, floor((90-planCalls)/2))`，并解释 45 只是 `planCalls=0` 的理论值 |
| E6-19 | `test/integration-recursive.mjs:415` | 50 叶场景下本轮实际执行 44 次 —— 动态上限 `floor((90-1)/2)=44` 被真实锁定 |
| E6-20 | `test/integration-recursive.mjs:420` | 同场景落盘 `finalLeafCap=44`，证明上限是「按 planCalls 重算」而非固定 27 |
| E6-21 | `test/integration-recursive.mjs:528-529` | 规划调用 11 次时最终上限为 39 —— `floor((90-11)/2)=39` 的第二个独立证据 |
| E6-22 | `test/integration-recursive.mjs:462-466` | 预算耗尽场景：run 不收成 error、仍是 `partial`，且 steps 记录「执行预算耗尽」 |
| E6-23 | `test/plan-tree.mjs:322-323` | 规划预算 3 时 planner 恰好被调用 3 次 —— 「预算内最后一次输出仍被采用」 |
| E6-24 | `test/plan-tree.mjs:430-434` | `maxLeaves=2` 时到限即停（B 不再调 planner），4 个叶子全保留、其中 2 个带 `overCap` |

### 6.3 「分片」在代码里的三种落点

| 分片含义 | 位置 | 说明 |
|---|---|---|
| 预算分片（规划 / 执行） | `index.js:58-59` | 规划切走 40%（36 次），剩余按「每叶子 2 次」折成 27 个叶子容量；规划结束后按实际使用量把剩余预算重新折成动态上限 |
| 叶子分片（超限 → 下一轮） | `lib/plan-tree.mjs:545-548` + `index.js:1122-1131` | 超限叶子不丢弃，标 `overCap` + `pending` 留到 resume 的新一轮预算 |
| 载荷分片（记录瘦身） | `index.js:1125` + `lib/plan-tree.mjs:295-302` | 告警/step 里只保留前 10 个超限叶子 id，其余折成「共 N 个」 |

### 6.4 核对注意

- **估算假设偏乐观**：`/2` 假设每叶子约 2 次调用，而叶子内最坏是 3 次 executor + 3 次 verifier + 2 次 reflector = 8 次（见第 10 节 E10-1/E10-7）。这与 `docs/audit/evidence-01-05.md:282` 一带的 G2-3/G5-4 结论一致；本节只确认公式与实测（E6-21/E6-23）在代码里确实如此。
- **记账单位是「一次 spawn」**：planner / executor / verifier / reflector 权重相同（E6-11），一次读几十个文件的 verifier 与一次 planner JSON 等价，token 成本不可比。
- **90/5/40% 硬编码**：与可配置的工具超时（`index.js:36` 的 `resolveToolTimeoutMs`，实测断言在 `test/host-routes.mjs:99`）不同，预算三个数字没有任何 config/env 入口。
- **没有全局闸门**：预算是「每个 run 90 次」，`/autoharness/api/v2/start` 不去重（`index.js:530` 直接 followup），多面板/多标签页并发时各自持有一份 90。
- **上限与实际执行可能不一致**：`finalLeafCap` 只影响「本轮跑不跑」，而 `planCalls` 只统计规划；执行期若重试密集，实际调用数会先撞 90 的硬闸（E6-11），表现为 `execution-budget` 而不是 `leaf-cap`。

---

## 7. 状态、续跑与暂停

### 7.1 现状

run 状态放 `globalThis` 单例 store，并镜像到 `~/.dsh/autoharness-runs.json`（最多 50 条）。冷启动时加载并从磁盘把残留的 `planning/executing` 标成 `interrupted`（热重载不重复标）。`resume` 复用同一个 runId：清 `error`/`pauseRequested`，已有树只做规范化 + 清 `overCap`，不重新规划；只有「死在规划中途」的半棵树会被丢弃重规划。旧格式 run（`phases[].increments`）在首次续跑时迁移成叶子 children 并保留旧 id。暂停是**叶子边界**语义：`pause` 路由只置位（有活动循环时 `immediate:false`），执行循环在叶子入口与每个子节点前后 `checkPaused()` 抛 `AH_PAUSED`，catch 里把未完成节点退回 pending 并返回 `{status:"paused"}`。

### 7.2 代码证据

| 编号 | 位置 | 说明 |
|---|---|---|
| E7-1 | `index.js:27` | `var STORE_KEY = "__dsh_autoharness_store__";` —— 状态挂在 globalThis，旧实例路由与新实例共享同一份 |
| E7-2 | `index.js:28` | run 落盘路径 `~/.dsh/autoharness-runs.json` |
| E7-3 | `index.js:61-66` | `store()` 惰性建 `{runs: Map, lastRunId}` —— 单一状态源 |
| E7-4 | `index.js:68-83` | `loadRuns()` 读盘；文件缺失/损坏直接忽略（不阻塞插件启动） |
| E7-5 | `index.js:87-100` | `markInterrupted()`：`planning`/`executing` → `interrupted`，补 `error` 文案与时间戳 |
| E7-6 | `index.js:104` | `slice(-50)` —— 落盘只保留最近 50 条 run |
| E7-7 | `index.js:113` | `saveRuns()` 给 active run 续 `updatedAt`，面板「运行时长」靠它 |
| E7-8 | `index.js:351` | 只有 `!globalThis[STORE_KEY]` 的冷启动才 `loadRuns()`，避免热重载把在跑的 run 误标 interrupted |
| E7-9 | `index.js:717-727` | resume 入口：取回 run、置 executing、清 error 与 pause 标记、维护 steps/phases/plan/warnings 数组 |
| E7-10 | `index.js:736-740` | `planningComplete === false` 的半棵树整体丢弃（避免把没拆完的分支当叶子执行） |
| E7-11 | `index.js:975-976` | 续跑走 `normalizeNode` + `clearOverCap`，不重新规划 |
| E7-12 | `index.js:823-842` | 旧格式 run：`phases` → `normalizeNode`，并记一条「迁移旧计划」step |
| E7-13 | `lib/plan-tree.mjs:451` | `normalizeNode(input)` 对旧 run（有 `phases[]`）与节点都能规范化，可重复调用 |
| E7-14 | `lib/plan-tree.mjs:421` | `increments` 分支：旧增量 → 叶子 children，保留旧 id（`P1-A1`…），续跑能对上 |
| E7-15 | `index.js:779-780` | `taskCwd = args.cwd || state.cwd`，首次写入 run；续跑不传 cwd 时沿用记录值 |
| E7-16 | `index.js:641` | resume 注入的消息里带 `cwd="..."`（`run.cwd` 为空时整段不拼） |
| E7-17 | `index.js:586-611` | `pauseHandler`：只收 POST、`runId` 空 400、run 不存在 404；有活动循环只置 `pauseRequested`，无活动循环立即置 `paused` 并清 `current`，响应带 `immediate` |
| E7-18 | `index.js:613-651` | `resumeHandler`：无活跃 agent 返回 409；成功时清 `pauseRequested`、记 `resumeRequestedAt`、把「用 resume=… 续跑」的消息 followup 给会话 agent |
| E7-19 | `index.js:804-809` | `checkPaused()` 抛 `AH_PAUSED`（`pe.code = "AH_PAUSED"`），暂停不是错误 |
| E7-20 | `index.js:989` / `index.js:1066` / `index.js:1081-1084` | 三处暂停边界：`runIncrement` 开头、`executeNode` 入口、每个子节点执行前后各一次 |
| E7-21 | `index.js:1155-1179` | `AH_PAUSED` 分支：`settleAfterBudget` 保留 done/fail、未完成退回 pending，run 记 `paused`、清 `pauseRequested`/`error`，返回正常结构 |
| E7-22 | `index.js:1180-1184` | 真正的异常才收 `error`，并截 8 行堆栈到 `state.stack` |
| E7-23 | `index.js:722` | resume 一个不存在的 runId 直接返回 `run not found` —— 与 E7-6 的 50 条裁剪叠加时，老 run 已不可续 |
| E7-24 | `test/host-routes.mjs:179-185` | 活动 run 调 pause：HTTP 200、`immediate:false`、内存与落盘都只置位 |
| E7-25 | `test/host-routes.mjs:191-194` | 无活动循环的 run 调 pause：`immediate:true`，落盘变 `paused` 且 `current` 清空 |
| E7-26 | `test/host-routes.mjs:226-230` | resume 注入消息同时带 `cwd="E:\tmp\ah-proj"` 与「工作目录：…」 |
| E7-27 | `test/integration-recursive.mjs:342` | 续跑时所有 spawn 的 `cwd` 都等于 run 上记录的 `E:\tmp\ah-proj` |
| E7-28 | `test/integration-recursive.mjs:360-362` | 旧格式 run 续跑不调 planner，done 增量跳过、pending 增量执行 |
| E7-29 | `test/integration-recursive.mjs:565-567` | 规划中途失败时半棵树已落盘、`planningComplete` 仍为 false，续跑据此重规划 |
| E7-30 | `test/integration-recursive.mjs:616-620` | 暂停在叶子边界生效：第二个叶子没开始、已完成叶子保留 done、未开始的退回 pending |
| E7-31 | `docs/ARCHITECTURE.md:188-190` | 文档口径与实现一致：暂停记一条 step、返回 `{status:"paused"}`、在跑的叶子先跑完 |

### 7.3 核对注意

- **暂停粒度 = 叶子**：一次叶子最坏 8 次子代理调用（第 10 节），所以「点暂停」到真正停下可能隔几分钟；`POST /pause` 的 `immediate:false` 已经在接口层把这个语义暴露给面板。
- **续跑依赖活 agent**：`resume` 不是引擎自恢复，而是把一条用户消息 followup 给当前会话（E7-18），没有活跃会话就 409。会话被关掉后，run 只能靠重新对话 + 手写 runId 续跑。
- **cwd 只记第一次**：`if (taskCwd && !state.cwd)`（E7-15）意味着续跑传一个新 cwd 不会覆盖旧值；这是「沿用首次工作目录」的确定语义，但对「换机器/换目录续跑」不友好。
- **50 条裁剪与 resume 的交互**：落盘上限是 50（E7-6），`resume` 找不到就报 `run not found`（E7-23）；列表接口也不返回「已被裁剪」的任何标记，用户只会看到 runId 失效。
- **paused 能跨重启**：`markInterrupted` 只改 `planning`/`executing`（E7-5），`paused` 原样留在磁盘上，符合“人工暂停应保持”的预期。
- **中断不自动续跑**：`interrupted` 只是状态修正（E7-5），没有任何自动 resume 代码路径。

---

## 8. 面板与交互

### 8.1 现状

面板是单组件内联渲染：任务列表区分加载中 / 空 / 加载失败（失败可重试），首页的最近任务同样区分加载中与空；详情页有五步步骤条（原生 button + role=tab）、叶子进度卡（已完成/总数、百分比、当前叶子、时长、失败、告警）、告警卡、错误卡、执行轨迹、失败叶子与续跑卡，以及按 run 状态出现的暂停/继续控制卡。暂停/继续都是真 `<button>` + `aria-label`，点击后只发一次 POST、绝不自动重试；`paused` 之后轮询停止，点「继续」后有 60 s 窗口继续轮询等 agent 把 run 带出 paused。

### 8.2 代码证据

| 编号 | 位置 | 说明 |
|---|---|---|
| E8-1 | `index.js:450` | 列表接口的 `leafPercent`：只按「已完成叶子 / 总叶子」算，无叶子时 0 |
| E8-2 | `client.js:1027-1045` | 详情叶子进度卡：已完成 x/y、百分比、当前叶子展示 id、运行时长、失败数、告警数 |
| E8-3 | `client.js:1030` | 百分比 `Math.round(doneIncs / totalIncs * 100)` |
| E8-4 | `client.js:1039` | 进度条用宽度百分比驱动（`h("i", { style: { width: leafPercent + "%" } })`） |
| E8-5 | `client.js:1010-1020` | 告警卡：显示前 3 条，超过时提示「还有 N 条，见 /state」，旧 run 无 warnings 不渲染 |
| E8-6 | `client.js:1075-1080` | 错误 + 堆栈卡，只在 `run.error`/`run.stack` 存在时出现 |
| E8-7 | `client.js:1082-1083` | 详情空态：「这条任务还没有执行记录。」（无 phases/plan/steps 时） |
| E8-8 | `client.js:1129` | 已结束 run 的说明：「这次运行已经结束，下面保留完整执行轨迹。」 |
| E8-9 | `client.js:904-912` | `canResumeRun`：仅 `paused/error/partial/interrupted` 且还有非 done 叶子时可续跑 |
| E8-10 | `client.js:919-951` | 控制卡按钮：live 显示「暂停」、可续跑显示「继续」，都带 `aria-label` 并受 busy 态禁用 |
| E8-11 | `client.js:1348-1380` | `postControl`：按 `runId` 归属反馈、失败只给可读提示、不自动重试 |
| E8-12 | `client.js:1366-1373` | 「继续」成功后开 60 s 续跑等待窗口；「暂停」后保持轮询等 run 变 paused |
| E8-13 | `client.js:1450` | 选中 run 的 `/state` 轮询间隔 2500 ms |
| E8-14 | `client.js:1442` | run 进终态且无等待窗口时 `stopPolling()`，不在终态上空转 |
| E8-15 | `client.js:840-889` | 「失败叶子与续跑」卡：失败叶子 id / goal / verify / 原因 / 反思建议，加 pending 叶子列表 |
| E8-16 | `client.js:859` | 续跑卡给出可直接照做的指令：在对话里说「续跑 <runId>」，Agent 会传 `resume=...` |
| E8-17 | `client.js:861` | 明确写「不会自动重试…需要你手动发起续跑」 |
| E8-18 | `client.js:776-789` | `failureReasonOf`：验证失败原因 → 反思建议 → 「放弃」结果的优先级链 |
| E8-19 | `client.js:1675-1680` | 列表三态：加载中 / 空列表占位 / 加载失败文案 + 「重试加载任务列表」按钮 |
| E8-20 | `client.js:1237-1241` | `runsLoading` / `runsErr` 两个状态，列表首载默认 loading |
| E8-21 | `client.js:1258-1272` | 提交错误映射：409（无活跃会话）/ 400 / 5xx 与其余状态码、网络错误各有中文文案 |
| E8-22 | `client.js:1338-1346` | 暂停/继续错误映射：409（无活跃会话）/ 404 / 400 / 5xx |
| E8-23 | `client.js:78-79` | 全局与可交互元素（含 `role=button` 的行/卡片）都有 `:focus-visible` outline |
| E8-24 | `client.js:119` | `prefers-reduced-motion: reduce` 时关掉脉冲动画 |
| E8-25 | `client.js:219-226` | `keyActivate`：非 button 的语义元素用 Enter / Space 触发 |
| E8-26 | `client.js:230-241` | 步骤条：`role=tablist` + 5 个原生 button + `role=tab`/`aria-selected`/`aria-label` |
| E8-27 | `client.js:664` | 计划树阶段行：`role=button` + `tabIndex=0` + `aria-expanded` + `aria-label` |
| E8-28 | `client.js:619` | 导图 SVG：`role=img` + `aria-label="思维导图：需求到阶段与增量"` |
| E8-29 | `test/panel-harness.mjs:1247-1350` | P9 交互断言：running 有「暂停」、paused 有「继续」、error 有失败叶子时可「继续」、done 两个都不出现 |
| E8-30 | `test/panel-harness.mjs:1277` | 暂停只发一次 `/pause`（不自动重试） |
| E8-31 | `test/panel-harness.mjs:1319` | 继续只发一次 `/resume`（不自动重试） |
| E8-32 | `test/panel-harness.mjs:1304` | paused 之后不再触发 `/state` 轮询，且活跃定时器收敛 |
| E8-33 | `test/panel-harness.mjs:1075-1111` | 加载中占位 / 空列表占位 / 加载完成后的互斥断言 |
| E8-34 | `test/responsive-a11y.mjs:83-99` | 静态断言：`:focus-visible` 规则存在、四个容器可滚动、树行是 `role=button`+`tabindex=0` |
| E8-35 | `test/responsive-a11y.mjs:163` | 源码级断言：所有 `<button>` 都声明 `aria-label`（覆盖只在特定状态出现的按钮） |
| E8-36 | `test/responsive-a11y.mjs:207-211` | 真实浏览器 375×900：`innerWidth===375` 且 `scrollWidth<=clientWidth`（本次实测 375/375） |
| E8-37 | `test/responsive-a11y.mjs:230-241` | Tab 逐格停靠，每步命中 `:focus-visible` 且 outline ≥1px；树行可被程序聚焦 |
| E8-38 | `client.js:1625` | 状态元数据里 `paused` 映射为「已暂停」（与暂停后的详情页一致） |

### 8.3 核对注意

- **面板预算文案与真实超时不一致**：`client.js:1107` 写「最多 90 次子代理调用 / 1 小时」，而工具默认超时是 8 小时（`index.js:32`，`test/host-routes.mjs:99` 断言 28800000 ms）。「1 小时」既不是工具超时也不是 run 期限，属于会误导用户的信息漂移。
- **文档漂移（向导）**：`docs/ARCHITECTURE.md:296` 仍称面板向导是「UI preview with mock data … does not call」，实际向导已通过 `/autoharness/api/v2/start` 注入消息驱动真实 run（`index.js:549-552`）。这与 `evidence-01-05.md` 的 G1-4 是同一处，本次核对确认**仍未修**。
- **没有 live region**：`client.js` 中 `aria-live` / `aria-busy` / `role="status"` / `aria-atomic` 出现次数均为 0（本次用脚本统计）。进度、暂停成功、失败原因这些异步变化不会被屏幕阅读器播报。
- **进度条无语义**：进度是 `div.pbar > i`（E8-4），`role="progressbar"` / `aria-valuenow` 出现次数为 0，辅助技术只能靠旁边的文本节点。
- **可访问性做得好的部分**：焦点可见（E8-23）、键盘激活（E8-25）、语义角色与 aria-label 全覆盖（E8-26~28、E8-35）、375px 无横向溢出实测（E8-36）、reduced-motion（E8-24）都有测试锁定；缺的是对比度与屏幕阅读器的实测，以及错误/成功的 live 播报。
- **失败态是「只展示不补救」**：续跑卡与按钮都在，但 `client.js:861` 明确不自动 resume；这是刻意的安全设计，代价是长任务失败必须有人在面板/对话里点一下。

---

## 9. 数据模型与测试

### 9.1 现状

数据模型是一棵节点树：`{id, title, goal, verify, leaf, overCap, status, children[], increments[], deps[]}`，root.children 就是旧的 `state.phases`，`increments` 由子树派生（面板不用改也能显示）。`lib/plan-tree.mjs` 刻意不 import 任何 DSH 包，把解析、判定、建节点、上卷、叶子展开、旧格式迁移和可注入 `spawn` 的 `planTree` 都放在一个纯逻辑文件里；宿主 `index.js` 只负责把 DSH 的 subagents/agent/webServer 接上去。测试分两层：`test/plan-tree.mjs` 只用脚本化假 planner 打纯函数；`test/integration-recursive.mjs` 用假 subagents/agent/webServer 驱动**真实的** `index.js`；面板层用 `vm` + React 桩件（`test/panel-harness.mjs`）与真实浏览器（`test/responsive-a11y.mjs`）各测一遍。

### 9.2 代码证据

| 编号 | 位置 | 说明 |
|---|---|---|
| E9-1 | `lib/plan-tree.mjs:7-11` | 节点契约注释：root.children 即 phases、increments 派生、只有 `leaf=true` 才执行闭环 |
| E9-2 | `lib/plan-tree.mjs:206-219` | `makeNode` 把字段收敛成固定形状（缺省 status=`pending`、数组字段兜底空数组） |
| E9-3 | `lib/plan-tree.mjs:173` | `parseNodePlan`：剥代码围栏 → 找配平 JSON → 别名归一 |
| E9-4 | `lib/plan-tree.mjs:187-198` | `decideNode` 是纯函数：planner 判叶子 / 无子项 / 深度到限 / 规划预算到限 → leaf，否则 split |
| E9-5 | `lib/plan-tree.mjs:226-253` | `buildChildren`：路径式 id（P1、P1.1）、叶子缺 verify 补 `DEFAULT_VERIFY`、**不截断** |
| E9-6 | `lib/plan-tree.mjs:258-274` | `rollup`：全 done→done、全 fail→fail、其余→partial（含空子节点时的叶子自身状态） |
| E9-7 | `lib/plan-tree.mjs:279-292` | `flattenLeaves`：深度优先、按执行顺序展开，叶子返回自身 |
| E9-8 | `lib/plan-tree.mjs:310-316` | `budgetPendingSummary`：把 pending 拆成「预算欠下」与「overCap 本来就不跑」两类，避免重复计数 |
| E9-9 | `lib/plan-tree.mjs:349-392` | `panelPhasesFromTree`：顶层叶子阶段给一个独立 id 的 `<id>-A1` 子项，避免面板把同一 id 渲染两遍 |
| E9-10 | `lib/plan-tree.mjs:451` | `normalizeNode`：旧 run（`phases[]`）与节点都能规范化，幂等 |
| E9-11 | `lib/plan-tree.mjs:394-445` | `normalizeOne`：children 优先，其次把旧 `increments` 转成叶子 children，最后补 leaf/verify/goal |
| E9-12 | `lib/plan-tree.mjs:516-526` | `planTree(opts)` 的唯一外部依赖是注入的 `spawn(role, prompt)`，所以能脱离 DSH 测试 |
| E9-13 | `lib/plan-tree.mjs:654` | 返回前把 `planCalls` 挂到 root —— 数据模型与预算模型在这里耦合（有意为之） |
| E9-14 | `docs/ARCHITECTURE.md:97` | 文档里的节点 JSON 契约与 E9-2 的实现逐字段一致 |
| E9-15 | `package.json:36` | `scripts.test` 串起 6 个 harness（verdict/plan-tree/integration/panel/host-routes/responsive-a11y） |
| E9-16 | `test/plan-tree.mjs:41-52` | 脚本化假 planner：按调用顺序返回 outputs，并记录 `calls` 供断言 |
| E9-17 | `test/plan-tree.mjs:264` | 断言「planner 只调 1 次」：叶子直收不会为子项再调 planner |
| E9-18 | `test/integration-recursive.mjs:1-3` | 测试自述：用假 subagents/agent/webServer 驱动真实 `index.js`，覆盖递归拆解到面板派生 |
| E9-19 | `test/integration-recursive.mjs:107-140` | 假 `subagents.startActivation`：按 label 分派 planner/executor/verifier/reflector，并记录 `cwd` |
| E9-20 | `test/integration-recursive.mjs:11-14` | 临时 `HOME`/`USERPROFILE` 指向 mkdtemp 目录，测试不碰真实 `~/.dsh` |
| E9-21 | `test/host-routes.mjs:33-52` | 假 `webServer.register` + `ctx`（含 `effect(fn)` 直接执行），把 8 条路由就地注册出来 |
| E9-22 | `test/host-routes.mjs:98` | 断言恰好 8 条 web 路由 —— 路由增删会立刻被这条抓出来 |
| E9-23 | `test/panel-harness.mjs:1-2` | 面板 harness 自述：最小 React 桩件加载 `client.js` factory，假 fetch + 手动计时器 |
| E9-24 | `test/fixtures/demo-runs.json:1` | 宿主路由测试的演示数据源（`AH_RUNS` 可换成真实历史） |
| E9-25 | `test/verdict.mjs:94` | 只有 verdict 与 plan-tree 两个套件 import `node:assert/strict`，且都只在结尾用一次 `assert.equal(failed, 0, …)` 兜底（plan-tree 同款在 `test/plan-tree.mjs:462`）；主体是自研 check/eq |
| E9-26 | `index.js:136` | `judgeVerdict` 是导出函数，verdict 套件直接单测它而不跑子代理 |
| E9-27 | `docs/ARCHITECTURE.md:305` | 架构文档对 `test/panel-harness.mjs` 的职责描述与实现一致 |

### 9.3 实测（2026-11-30，本工作树）

| harness | 用例数 | 结果 | 覆盖的关键点 |
|---|---|---|---|
| `test/verdict.mjs` | 11 | exit=0 | VERDICT 解析、负向测试 `exit 1` 不误杀、MAIN_EXIT 优先级 |
| `test/plan-tree.mjs` | 104 | exit=0 | 解析别名、拆/叶判定、id 唯一、预算/深度/叶子上限、overCap、面板视图去重、旧格式迁移 |
| `test/integration-recursive.mjs` | 116 | exit=0 | 8 组场景：递归执行、兄弟不阻塞、resume、旧格式迁移、全失败收 partial、6a–6d 预算/超限、半树重规划、暂停边界 |
| `test/host-routes.mjs` | 40 | exit=0 | 8 路由、超时配置、start 的 400/405/409、interrupted 标记、pause/resume 错误码与 cwd |
| `test/panel-harness.mjs` | 154 | exit=0 | 列表/详情/进度/告警/失败续跑/暂停继续/空错加载态/轮询停止（渲染 1070 次） |
| `test/responsive-a11y.mjs` | 49 | exit=0 | 375px 无横向溢出、Tab 停靠与焦点可见、aria-label 覆盖、容器可滚动 |

### 9.4 核对注意

- **断言框架不统一**：只有 `test/verdict.mjs` 与 `test/plan-tree.mjs` import `node:assert/strict`，也都只在结尾做一次兜底（`test/verdict.mjs:94`、`test/plan-tree.mjs:462`）；主体与其余四个 harness 一样是自研 `check/eq` 计数 + `process.exitCode`，没有 `node:test`、没有快照、没有覆盖率。好处是零依赖、可在纯 Node 跑；代价是失败信息与定位靠自写的 detail 字段。
- **集成测试用的是假 subagents**：`index.js` 与真实的“起活子代理”链路（`subagents.startActivation` 的 DSH 实现）之间没有自动化回归；E9-19 的假件只覆盖了调用形状（label/prompt/parent/cwd/signal）。
- **面板层两条腿**：`panel-harness` 是 vm + React 桩（覆盖交互与文案，不覆盖布局）；真实浏览器只有 `responsive-a11y` 的 4 个静态视图（detail/list/home/wizard），没有真实点击流的浏览器 E2E。
- **数据模型耦合点**：节点上同时承载 `planCalls`（E9-13）与 `overCap`，前者是预算账本、后者是执行跳过标记；两者都不是 planner 能注入的（`overCap` 在 `buildChildren` 里被强制 false），这是有意的防注入设计，但也意味着「树」不是纯展示结构。
- **数字与旧记录不一致**：`.autoharness-notes/baseline.md:129` 记录过 275 例、`.autoharness-notes/acceptance.md:22` 记录过 414 例；本次 474 例。说明测试在增长，本文只对当前工作树负责。

---

## 10. 自迭代闭环入口

### 10.1 现状与「入口」的界定

本项目的“自迭代”有两层，代码里各有明确入口，但**只有第一层是自动的**：

1. **环内自迭代（自动）**：单个叶子内 `executor → verifier → reflector → executor`，最多 3 次尝试；第 2/3 次的 executor prompt 会带上一次 reflector 的诊断。入口是 `runIncrement` 里的重试 while 循环。
2. **跨轮自迭代（人工触发）**：一轮 run 以 `partial`/`error`/`paused` 结束后，用户从面板或对话发起 `resume`，跳过 done 子树、只重跑失败与 pending 叶子（新一轮预算）。入口是工具参数 `resume`、`POST /autoharness/api/resume`、以及面板的「失败叶子与续跑」卡。

此外还有一条“把契约告诉上层 agent”的软入口：注册进 systemPrompt 的 `dsh-autoharness/guide` 段落，让主 agent 知道何时该用、以及闭环/预算/状态口径。

### 10.2 代码证据

| 编号 | 位置 | 说明 |
|---|---|---|
| E10-1 | `index.js:987` | `var maxAttempts = 3;` —— 环内迭代上限硬编码，无 config/env |
| E10-2 | `index.js:994` | `while (!passed && attempts < maxAttempts)` —— 环内自迭代的唯一循环 |
| E10-3 | `index.js:997-999` | 第 1 次是「执行+验收」，第 2/3 次是「上次验证失败，诊断建议：<feedback>，请修复」 |
| E10-4 | `index.js:1000-1001` | `spawn("executor", ...)` 并记 step；label 只有「执行 / 修复」两档，第 2、3 次不可区分 |
| E10-5 | `index.js:1013-1032` | verifier prompt：策略 + 评分表（hard/权重）+ 必须首行 `VERDICT: PASS/FAIL`，code 类型另加 `MAIN_EXIT` |
| E10-6 | `index.js:1035` | `passed = judgeVerdict(vText, state.type)` —— 判定是独立纯函数（`index.js:136`），可单测 |
| E10-7 | `index.js:1049-1054` | 失败且还有次数时起 reflector；`feedback` 先被赋成 verifier 全文（1050），随即被 reflector 输出覆盖（1052） |
| E10-8 | `index.js:1056-1059` | 循环结束按 passed 定叶子状态；未通过时额外记一条「放弃 <id>」step |
| E10-9 | `index.js:1064-1091` | 执行环：只跑叶子、按数组顺序串行、失败不阻塞兄弟、分支节点只做 `rollup` |
| E10-10 | `index.js:1190-1213` | systemPrompt 注册 `dsh-autoharness/guide`（order 130），把闭环/预算/状态口径写给主 agent |
| E10-11 | `index.js:1206` | 闭环口径原文：「executor 实现 → verifier 独立验证 → 失败 reflector 反思并修复重试（最多 3 次）」 |
| E10-12 | `index.js:1207` | 状态口径原文：run 级只有 done/partial，全失败或预算耗尽也是 partial，不会把整轮标 fail |
| E10-13 | `index.js:529-536` | 跨轮入口 A：面板提交把「请直接调用 autoharness_run 工具」注入会话；真正执行仍由 agent 发起 |
| E10-14 | `index.js:635-649` | 跨轮入口 B：resume 路由把「传 resume=<runId> 从中断处继续」注入会话 |
| E10-15 | `client.js:840-859` | 跨轮入口 C：失败叶子与续跑卡（失败原因 + 反思建议 + pending + runId + 复制按钮） |
| E10-16 | `client.js:861` | 明确「不会自动重试…需要你手动发起续跑」 —— 跨轮迭代是人工在环 |
| E10-17 | `README.md:25` | 文档口径：「up to 3 attempts per leaf; a failure produces a reflector diagnosis that is fed into the fix prompt」 |
| E10-18 | `README.md:237` | 文档口径：`partial`/`error` 的 run 不会自己重试，面板也不会替你 resume |
| E10-19 | `docs/DESIGN.md:345` | 设计口径：verifier FAIL → reflector 反思 → executor 修复 → 重验，最多 3 次，超限标记失败 |
| E10-20 | `docs/ARCHITECTURE.md:171` | 伪码口径：`if FAIL and attempts < 3: spawn(reflector) → feedback` |
| E10-21 | `test/integration-recursive.mjs:310-311` | 测试锁定：失败叶子恰好验证 3 次、反思 2 次（第 3 次失败后不再烧 reflector） |
| E10-22 | `test/integration-recursive.mjs:313` | 测试锁定：「放弃 P1」step 存在，失败不会被静默吞掉 |
| E10-23 | `.autoharness-notes/acceptance.md:22` | 自迭代闭环已被用于本项目自身：`.autoharness-notes/` 留有 P1–P10 的基线/验收/日志，git 历史能对上，属 dogfooding 式入口证据 |
| E10-24 | `CHANGELOG.md:111` | 版本说明里对 loop 的描述（executor → verifier → reflector）与实现一致 |

### 10.3 核对注意

- **反馈会被覆盖且无回退**：`feedback` 在 1050 行被设成 verifier 全文，1052 行又被 reflector 输出整体覆盖；若 reflector 返回空串，下一次「修复」prompt 的诊断建议就是空。代码没有 `feedback || verifierText` 之类兜底（与 `docs/audit/evidence-01-05.md:282` 的 G5-1 一致）。
- **重试步骤不可区分**：label 只有「执行/修复」两档（E10-4），第 2、3 次都叫「修复 P1.1」，面板与执行轨迹无法区分第几次，也无法统计平均尝试次数（对应 G5-2）。
- **上限不可配**：`maxAttempts=3` 写死（E10-1），而同文件的工具超时是可配的（`index.js:36`），配置能力不一致。
- **反思不跨叶子、不跨 run**：reflector 输出只喂给同叶子的下一次 executor，不写回任何记忆或契约；`verify` 失败后也不会被回头修（叶子只标 fail）。
- **跨轮迭代必须人在环**：`partial`/`error`/`paused` 都不自动 resume（E10-16、E10-18），且 resume 依赖活跃会话（`index.js:626-630` 返回 409）。所谓“自主迭代”实际是「环内自动 3 次 + 环间人工续跑」。
- **闭环的预算成本**：每次失败重试 = 1 executor + 1 verifier（+ 可能 1 reflector），最坏 8 次/叶子，与第 6 节的 `/2` 估算叠加会系统性低估消耗。
- **软入口有效但不可验证**：systemPrompt 只影响主 agent 的行为倾向（E10-10/E10-11），没有任何测试能断言“主 agent 一定按这个口径调用”；真正可验证的入口是工具参数与 web 路由。

---

## 附：本次核对的事实边界

- 本文全部结论来自**当前工作树**的静态阅读 + 六个 harness 实跑；没有接真实 DSH 子代理跑端到端任务，因此「环内 3 次」「暂停边界」等语义由假 subagents 的集成测试锁定，不等同于真实模型行为。
- 未运行 `npm run preview`（会覆盖 `test/out/` 下的本地生成文件）；`test/responsive-a11y.mjs` 运行时自行生成了 `test/out/p8-a11y/*`（已 gitignore）。
- `.mjs` 行号同样逐条回读，但因最外层验收脚本的正则只认 `ts|tsx|js|jsx|json|md`，`lib/plan-tree.mjs`、`test/*.mjs` 的引用不参与其计数；`.js`/`.json`/`.md` 引用共 60+ 条，全部落在文件行数范围内。
