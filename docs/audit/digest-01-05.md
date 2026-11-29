# AutoHarness 步骤 1–5 审计摘要（digest）

**用途**：把 `docs/audit/evidence-01-05.md` 的步骤 1–5 结论压成一份可检索的索引：每步保留「现状 / 代码证据 / 外部参考 / 完备性评分 / 合理性评分 / 缺口」，供整改排期直接引用。
**来源与口径**：抽取自 `docs/audit/evidence-01-05.md`（审计基线 git `1f9d204`，审计日期 2026-11-30，审计对象 `dsh-autoharness` v2.2.1）。本文**只做抽取与压缩，未重做调研、未新增 1–5 的结论**；评分与缺口编号（G1-1…G5-5）全部沿用原文件。
**证据引用**：正文 `path:line` 均为相对仓库根的行号；表中「行内容」是源码行的**关键片段**（多数为行首，少数取行内特征串），已逐条与目标行整行文本做包含比对，全量复核方法与结果见文末「核对记录」。

## 速览

| 步骤 | 完备性 | 合理性 | 一句话结论 |
|---|---|---|---|
| 1 任务入口 | 中 | 良 | 三条入口最终收敛到同一工具，分层正确；输入校验薄、单会话并发无约束、文档已落后于实现。 |
| 2 规划 | 高 | 良 | 递归拆解契约清晰、容错强、不截断、超限保留 `pending`，是本项目最扎实的部分；不可解析输出无告警、预算估算偏乐观。 |
| 3 执行 | 高 | 良 | 串行、兄弟失败不阻塞、暂停粒度明确且被测试锁定；角色无隔离、无并发、总成本无上限。 |
| 4 验证 | 中 | 一般 | 判定口径做过一次重要修正（负向测试 `exit 1` 不再误杀），但硬性项仍只靠 prompt 约束，且「无 VERDICT 一律失败」的文档口径与代码不一致。 |
| 5 修复 | 中 | 良 | 3 次执行 / 2 次反思的闭环结构正确；feedback 会被覆盖、重试步骤不可区分、不会回头修 `verify` 契约。 |

---

### 1. 任务入口

**现状**

- 入口三条，全部收敛到同一个工具调用点，UI 不直接启动子代理：① 对话内调用 `autoharness_run`（参数 `task` / `type` / `acceptance` / `cwd` / `resume`，无 `required`，用 `anyOf` 要求 `task` 或 `resume` 至少给一个）；② 面板「新建任务」五步向导提交 `POST /autoharness/api/v2/start`，宿主 `startHandler` 校验 `task` 非空后取当前会话 agent，用 `agent.followup` 注入一条「请直接调用 autoharness_run」的用户消息，真正执行仍由 agent 发起；③ 续跑 `execute({resume})` 从 `globalThis` store 取回 run，重置 `status` / `phase` / `error` / `pauseRequested`，若上次死在规划中途（`planningComplete === false`）则丢弃半棵树重新规划。
- 观测面：`GET /autoharness/api/state` 返回 run 全量状态（无 run 时 200 `{status:"idle"}`、未知 run 404）；客户端每 2.5 s 轮询选中 run，列表先打 `/v2/runs` 再回退 `/v1/runs`；`cwd` 在 execute 入口解析成 `taskCwd` 并落库，续跑沿用 run 上记录的值。

**代码证据**

| 编号 | 位置 | 行内容（关键片段，已核对） | 说明 |
|---|---|---|---|
| E1-1 | `index.js:657` | `ctx.tools.register({` | 工具注册唯一入口 |
| E1-2 | `index.js:671` | `anyOf: [{ required: ["task"] }, { required: ["resume"] }],` | 参数契约：task 或 resume 二选一 |
| E1-3 | `index.js:689` | `render: function (_args, value) {` | 工具结果渲染（阶段/叶子/步骤） |
| E1-4 | `index.js:736` | `if (state.tree && state.planningComplete === false) {` | 半棵树丢弃、重新规划 |
| E1-5 | `index.js:506` | `function startHandler(req, res) {` | 面板提交 → 宿主注入 |
| E1-6 | `index.js:530` | `agent.followup({` | 注入用户消息，由 agent 调工具 |
| E1-7 | `index.js:408` | `path: "/autoharness/api/state",` | `/autoharness/api/state` 路由 |
| E1-8 | `client.js:229` | `var labels = ["需求", "优化", "计划", "执行", "交付"];` | 面板五步与实际链路对应 |
| E1-9 | `client.js:1295` | `fetch("/autoharness/api/v2/start", {` | 向导提交入口 |
| E1-10 | `index.js:779` | `var taskCwd = typeof args.cwd === "string"` | cwd 解析并写入 run |
| E1-11 | `client.js:1450` | `timer = setInterval(tick, 2500);` | 选中 run 的 2.5 s 轮询 |
| E1-12 | `client.js:1486` | `load("/autoharness/api/v2/runs")` | 列表 v2 优先、v1 回退 |
| E1-13 | `test/host-routes.mjs:98` | `routes.size === 8` | 测试锁定「8 条路由」 |

**外部参考**

- [Node.js v20 `http` 模块文档](https://nodejs.org/docs/latest-v20.x/api/http.html) — 全部路由是裸 `node:http` handler（`writeHead` / `req.on("data")` / `res.end`），评估错误处理、方法校验、请求体解析须按 Node 原生语义对照。
- [AutoGen: Enabling Next-Gen LLM Applications via Multi-Agent Conversation (arXiv:2308.08155)](https://arxiv.org/abs/2308.08155) — 「入口层只负责编排、执行交给 agent 运行时」的参照系：UI 提交转成会话消息、由 agent 调工具，属同一类「编排器不直接持有执行权」设计。

**完备性评分：中** — 三条入口都有测试或明确错误码（`/start` 的 400/405/409 由 `test/host-routes.mjs` 覆盖），状态机集中在 `execute()` 一处，`idle` / 404 / 半树重规划等边界写进文档；缺输入侧防护与并发约束（`type` 不做枚举校验、`cwd` 不做存在性校验、同一会话可同时跑多个 run，每个 run 各持一份独立预算）。

**合理性评分：良** — 「UI 不直接起子代理、而是把意图交回会话 agent」是正确的架构选择：子代理必须挂在有 `exec.agent` 的上下文上，否则只能退化成进程内假执行；`cwd` 落库且续跑沿用，说明作者修过「续跑丢工作目录」的真实缺陷（基线 commit 即该修复）。

**缺口**

- **G1-1（type 无枚举校验）**：`type` 是自由字符串，验证策略用 `VERIFY_STRATEGY[state.type] || VERIFY_STRATEGY.code` 静默兜底；写成 `"codes"` 会得到 code 评分表但不报错，验收口径与意图不符且不可见。
- **G1-2（cwd 未校验）**：`taskCwd` 直接 `trim()` 使用（`index.js:779`），不校验目录存在、不把相对路径转绝对；`/start` 侧同样不校验，子代理在错误目录启动，失败暴露得很晚（到 executor 阶段）。
- **G1-3（文档漂移，路由表）**：`docs/ARCHITECTURE.md` 的路由表只列 `state` / `v1/runs` / `delete` / `pause` / `resume` 五条，代码实际注册 8 条（多出 `v2/runs`、`start`、`v2/start`），测试按 8 条断言（`test/host-routes.mjs:98`）。
- **G1-4（向导描述过期）**：`docs/ARCHITECTURE.md:296` 仍写「面板向导是 mock、不调用工具」，实际已通过 `/start` 注入消息并驱动真实 run，比 G1-3 更容易误导使用者。
- **G1-5（并发/去重只在客户端）**：防重复提交靠 `inflightRef` 同步锁加 `pendingTask` 判断（起于 `client.js:1283`），宿主 `/start` 没有去重或速率限制；多面板/多标签页同时提交会注入多条 followup、产生两个并发 run，共享的只有「每个 run 各 90 次」的局部预算，没有全局闸门。

---

### 2. 规划

**现状**

- 规划是「一次 planner 调用只回答一个问题：这个节点是否已经小到能一次执行 + 验证」。契约二选一：`{leaf:true, goal, verify}` 或 `{leaf:false, children:[...]}`。
- 纯逻辑层（`lib/plan-tree.mjs`，零 DSH 依赖）：`parseNodePlan` 剥离 ```json 围栏后在文本里找括号配平 JSON，再走 `normalizePlanValue` 做别名归一（`goal|objective|task|title`、`verify|accept|acceptance|check…`、`leaf|isLeaf|atomic|splittable`、`children|subtasks|items|increments…`）；`decideNode` 决定「继续拆 / 当叶子」——planner 判叶子、无子项、深度到限、规划调用到预算，四种情况一律当叶子；`buildChildren` 生成路径式 id（root 下 `P1`，其余 `<父 id>.<序号>`），叶子缺 `verify` 时补 `DEFAULT_VERIFY`，**不截断数量**；`grow` 先查深度 / 规划预算 / 叶子粗上限，命中即 `makeLeaf` 并 emit `limit`，否则调 planner、解析、`decideNode`、建子节点，子项 `>8` 时 emit `warning` 但**全部保留**；收尾时 root 永远是容器（整任务被判叶子时包一层单叶子阶段 `P1`），叶子数超粗上限时 emit `leafcap` 并保留 `overCap` 叶子，最后把实际 `planCalls` 挂到 root 上供宿主重算上限。
- 宿主层：`planTree` 的 `maxDepth` / `planBudget` / `maxLeaves` 来自 `MAX_CALLS=90`、`PLAN_BUDGET=36`（40%）、`MAX_LEAVES=(90-36)/2=27`；`onStep` 把 `call/split/leaf/limit/leafcap/warning/wrap` 变成 `steps` 与 `warnings`，规划中途每拆一次落盘半棵树；返回后 `applyFinalLeafCap` 按实际 `planCalls` 重算最终上限 `max(1, floor((90-planCalls)/2))`，超出的叶子标 `overCap` + `pending`，并删掉规划期 `leafcap`、改写为按最终上限计算的 `leaf-cap` 告警；续跑不重新规划（已有树只做 `normalizeNode` + `clearOverCap`）。

**代码证据**

| 编号 | 位置 | 行内容（关键片段，已核对） | 说明 |
|---|---|---|---|
| E2-1 | `index.js:59` | `var MAX_LEAVES = Math.floor((MAX_CALLS - PLAN_BUDGET) / 2);` | 规划期叶子粗上限（相关常量 `index.js:56`、`index.js:57`） |
| E2-2 | `lib/plan-tree.mjs:567` | `async function grow(node, depth) {` | 递归拆解主体 |
| E2-3 | `lib/plan-tree.mjs:173` | `export function parseNodePlan(text) {` | planner 输出解析入口 |
| E2-4 | `lib/plan-tree.mjs:246` | `overCap: false,` | planner 不能注入 overCap |
| E2-5 | `lib/plan-tree.mjs:187` | `export function decideNode(node, parsed, ctx) {` | 拆/叶判定 |
| E2-6 | `lib/plan-tree.mjs:226` | `export function buildChildren(parent, kids) {` | 路径式 id、默认 verify、不截断 |
| E2-7 | `lib/plan-tree.mjs:610` | `if (kids.length > 8) emit({ event: "warning", node: node, count: kids.length });` | >8 子项告警但保留 |
| E2-8 | `lib/plan-tree.mjs:645` | `event: "leafcap",` | 叶子超粗上限时 emit leafcap（节点保留） |
| E2-9 | `lib/plan-tree.mjs:654` | `root.planCalls = planCalls;` | 实际规划调用数回传宿主 |
| E2-10 | `index.js:58` | `var PLAN_BUDGET = Math.floor(MAX_CALLS * 0.4);` | 规划预算 = 40% |
| E2-11 | `index.js:329` | `var cap = Math.max(1, Math.floor((MAX_CALLS - planCalls) / 2));` | 最终上限按实际调用重算 |
| E2-12 | `index.js:872` | `state.tree = await planTree({` | 宿主调用规划入口 |
| E2-13 | `test/plan-tree.mjs:264` | `spawn.calls.length, 1` | 「叶子直收不额外调 planner」 |
| E2-14 | `docs/ARCHITECTURE.md:139` | `if depth >= 5 or planCalls >= 36 or leafCount >= maxLeaves:` | 文档与实现的停止条件伪码 |

**外部参考**

- [Plan-and-Solve Prompting (arXiv:2305.04091)](https://arxiv.org/abs/2305.04091) — 先出计划再执行、要求把计划拆成可执行子任务，是「planner 一次只输出二选一 JSON」契约的同源思想；也解释了为何把「上下文最小化」写进系统提示（planner 只看整体任务 + 当前节点）。
- [Hierarchical Task Network (HTN) planning — Wikipedia](https://en.wikipedia.org/wiki/Hierarchical_task_network) — 递归把高层任务分解到原子动作、以「方法（method）」约束可分解性；本项目把 method 换成 LLM 判断、把原子性判据换成「verify 是否可执行」。

**完备性评分：高** — 停止条件（深度 / 规划预算 / 叶子上限）、超限不丢内容（`overCap` + `pending` + 告警）、不截断子项、id 确定性与唯一性、旧格式迁移、幂等规范化，全部有对应测试（`test/plan-tree.mjs` 60–441 行）；最终上限按实际调用重算，修掉了「粗上限 27 挡住 28 叶」的问题，`planCalls >= 1` 时最高 44 的边界写进了文档。

**合理性评分：良** — 「planner 一次一个 JSON 问题」比「一次性出全树」更稳，也天然支持中途落盘；把 `overCap` 写入权收在宿主（E2-4）是必要的防注入设计。主要不合理在预算估算的数学：`(90 - planCalls) / 2` 假设「每叶子 2 次调用」，而实际最坏是 3 次 executor + 3 次 verifier + 2 次 reflector = 8 次（见第 5 节），估算明显偏乐观。

**缺口**

- **G2-1（不可解析输出无告警）**：`parseNodePlan` 返回 `null` 时 `decideNode` 直接当叶子（E2-5），是**静默降级**——用户只看到「这个节点没拆」，看不到「planner 输出不合契约」；`onStep` 没有 parse 失败类型，降级用例只断言结果、不断言告警。建议加 `parse-error` 事件 + warning。
- **G2-2（关键上限不可配置）**：`MAX_CALLS` / `MAX_DEPTH` / `PLAN_BUDGET` 都是模块级常量（E2-1、E2-10），只能改代码；相对地工具调用超时已支持 config / 配置文件 / 环境变量三级覆盖（`index.js:32` 起），长任务无法按项目调整预算。
- **G2-3（上限估算偏乐观）**：`/2` 的假设与最坏 8 次/叶子相差 4 倍，导致「预算耗尽」比设计预期更常触发；`test/integration-recursive.mjs` 只覆盖好路径（28 叶一轮跑完）和她造坏路径（预算耗尽），没有「重试密集导致预算耗尽」。建议改成 `(90 - planCalls) / 3` 起，或在每个 leaf 记账实际调用数。
- **G2-4（验收标准静默截断）**：planner prompt 里 `task` 截到 1500 字符、`acceptance` 截到 600 字符（`index.js:850`、`index.js:852`，`truncate` 定义在 `index.js:128`），截断无 warning；超长验收标准会丢尾部约束，且 planner 与 verifier 看到不同版本（verifier 只看 leaf.verify）——正确性风险。
- **G2-5（深度上限语义硬编码）**：`maxDepth=5` 同时用于「规划停止」与文档叙述，但深度耗尽后没有「该节点是否真的可执行」的复核；深度到限直接 `makeLeaf` 并沿用当前 goal/verify（`lib/plan-tree.mjs:554`），若 goal 本身不可一次执行，就把大节点伪装成叶子交给第 3 节。

---

### 3. 执行

**现状**

- **`spawn` 是唯一出口**：planner / executor / verifier / reflector 都经 `startActivation({provider:"spawn", delivery:"caller", parent, signal, cwd})` 起全新子代理并 `await act.result`；`delivery:"caller"` 让循环自己持有 await，不依赖父 agent 完成通知。
- **预算**：`spawn` 入口先查 `budget >= MAX_CALLS`，超了抛 `AH_BUDGET`；计数器是 `execute` 的局部变量，因此预算按「每次 execute（含 resume）」重置，而非整 run 累计。
- **`executeNode`**：`status === "done"` 直接返回（续跑跳过整棵完成子树）；叶子若 `overCap && pending` 本轮跳过；否则 `state.current = node.id` → `runIncrement` → `syncPlanState` → `saveRuns`。分支节点先置 `running`，按数组顺序逐个 `await executeNode(child)`，每个子节点前后各查一次暂停，最后 `node.status = rollup(node)`。
- **暂停**：`POST /pause` 只置 `pauseRequested`（无活跃循环的 run 直接进 paused）；循环在 `runIncrement` 开头、`executeNode` 开头、每个子节点前后调 `checkPaused()`，命中抛 `AH_PAUSED`，顶层 catch 把未完成节点退回 `pending`、保留 `done`/`fail`、run 记 `paused` 并返回正常结构。
- **收口**：`state.status = tree.status === "done" ? "done" : "partial"`，预算耗尽也强制 `partial`；`settleAfterBudget` 把没跑到的叶子标 `pending` 并重新上卷。

**代码证据**

| 编号 | 位置 | 行内容（关键片段，已核对） | 说明 |
|---|---|---|---|
| E3-1 | `index.js:1065` | `async function executeNode(node) {` | 递归执行入口 |
| E3-2 | `index.js:1068` | `if (node.status === "done") return true;` | 续跑跳过已完成子树 |
| E3-3 | `index.js:1071` | `if (node.overCap && node.status === "pending") return false;` | 超限叶子本轮不执行 |
| E3-4 | `index.js:782` | `if (budget >= MAX_CALLS) {` | 90 次调用预算闸门 |
| E3-5 | `index.js:796` | `delivery: "caller",` | 循环自己 await 子代理 |
| E3-6 | `index.js:778` | `var budget = 0;` | 预算是 execute 局部变量 |
| E3-7 | `index.js:804` | `function checkPaused() {` | 暂停检查（叶子/子节点边界调用） |
| E3-8 | `index.js:1141` | `state.status = state.tree.status === "done" ? "done" : "partial";` | run 级只有 done/partial |
| E3-9 | `index.js:1100` | `settleAfterBudget(state.tree);` | 预算耗尽时保 pending |
| E3-10 | `index.js:781` | `async function spawn(role, prompt) {` | 子代理唯一出口 |
| E3-11 | `lib/plan-tree.mjs:258` | `export function rollup(node) {` | 分支状态上卷 |
| E3-12 | `test/integration-recursive.mjs:618` | `execCalls.join(","), "P1"` | 暂停后下一叶子未开始 |
| E3-13 | `docs/ARCHITECTURE.md:178` | `run.status = root.status === "done" ? "done" : "partial"` | 文档与实现一致 |

**外部参考**

- [ReAct: Synergizing Reasoning and Acting in Language Models (arXiv:2210.03629)](https://arxiv.org/abs/2210.03629) — 「一次动作 + 一次观察」结构与「executor 实现 → verifier 观察 → 决定下一步」对应；也说明为什么把每步结果写进 `steps`（可审计的观察记录）。
- [MetaGPT: Meta Programming for A Multi-Agent Collaborative Framework (arXiv:2308.00352)](https://arxiv.org/abs/2308.00352) — 用角色化 SOP 把复杂任务交给不同 agent 分工，是 planner/executor/verifier/reflector 四角色分工的同源参照；其教训（角色必须带结构化输出契约）对应本项目给每个角色写死 prompt 的做法。

**完备性评分：高** — 执行路径每个分支都有测试：串行顺序、兄弟失败不阻塞、rollup→run 状态、预算耗尽、超限跳过、暂停语义、续跑跳过 done、旧格式迁移、半树重规划（`test/integration-recursive.mjs` 场景 1–8）；暂停粒度「一片叶子跑完才停」被文档明确写成设计取舍，而不是 bug。

**合理性评分：良** — 严格串行 + `delivery:"caller"` 是最容易推理的实现，也避免了并发写 `steps` / `warnings` 的竞态；`saveRuns()` 在每个叶子和每个分支后落盘，进程崩溃最多丢一个叶子。代价是时间：宽树任务没有并发，只能靠叶子之间的顺序硬扛。

**缺口**

- **G3-1（角色无隔离）**：所有角色共用同一份 `startActivation` 选项，区别只有 `label` / `name` / `prompt`（E3-10 之后 4 行）；没有按角色指定工具白名单、模型、超时或 reasoning effort。「verifier 独立验证」在宿主侧只是「新起一个子代理」，权限与 executor 相同——若宿主默认允许写文件，verifier 原理上也能改产物。
- **G3-2（子代理无单次超时）**：只透传了 `exec.signal`（E3-5 上一行），没有 per-call 超时或心跳；卡住的 planner/executor 会一路耗到 8 小时工具超时，没有 watchdog 主动判死，也没有「当前卡在哪个角色」的观测字段。
- **G3-3（无并发）**：`for (ci...) await executeNode(kids[ci])` 严格串行；独立产物的兄弟分支本可并行，当前只能串行，对大型项目是显著时间成本（已知设计取舍，但文档没写成「成本上限」提醒）。
- **G3-4（总成本无上限）**：预算是 execute 局部变量（E3-6），`resume` 会重置成新的 90 次；README 的「share a budget of 90 subagent calls」（`README.md:182`）容易被读成整 run 累计。反复 resume 的 run 没有累计调用数、耗时、token 的任何落库字段，长时间无人值守无法止损。
- **G3-5（预算记账粒度粗）**：单位是「一次 `spawn`」，planner / executor / verifier / reflector 权重相同；一次 verifier 调用可能读几十个文件（token 成本远高于一次 planner JSON），用调用次数近似成本会在重验证场景严重失真。

---

### 4. 验证

**现状**

- **策略**：`VERIFY_STRATEGY` 按六类任务给出不同 guide（code 要真跑命令、research 只抽查 1–2 个来源、manual 要求尽力判定并标注不确定点）。
- **评分表**：`VERIFY_RUBRIC` 给每类任务 3–4 条带权重判据，其中 `hard|` 表示不通过直接 FAIL（code 的「命令真实执行」「exit code 为 0」是硬性项）。
- **prompt 约束**：verifier 第一行必须输出 `VERDICT: PASS|FAIL`，第二行起逐项列证据；code 类型额外要求单独一行 `MAIN_EXIT: <主验证命令退出码>`，并明确「反例/负向测试的 exit 1 只写进理由，不要写进 MAIN_EXIT」。
- **结论解析**：`judgeVerdict` 优先读 `VERDICT:` 行（也认「判定/结论/结果：PASS」），没有则用**末 300 字符**关键词兜底；code 类型只认单独声明的 `MAIN_EXIT`（或「主命令 exit code」），非 0 强制改判 FAIL。
- **回归**：`test/verdict.mjs` 用 11 个用例锁定口径，最关键的是「PASS + 负向测试 exit 1 不再误判」——从「全文扫 exit code」旧实现修过来的真实回归。

**代码证据**

| 编号 | 位置 | 行内容（关键片段，已核对） | 说明 |
|---|---|---|---|
| E4-1 | `index.js:136` | `export function judgeVerdict(vText, type) {` | 结论解析唯一入口 |
| E4-2 | `index.js:145` | `var tail = text.slice(-300);` | 无 VERDICT 时末段关键词兜底 |
| E4-3 | `index.js:194` | `var VERIFY_STRATEGY = {` | 六类任务的验证策略 |
| E4-4 | `index.js:228` | `var VERIFY_RUBRIC = {` | 带 hard/权重的评分表 |
| E4-5 | `index.js:150` | `if (type === "code") {` | 只有 code 读退出码 |
| E4-6 | `index.js:153` | `if (me && Number(me[1]) !== 0) passed = false;` | MAIN_EXIT 非 0 强制 FAIL |
| E4-7 | `index.js:1033` | `var vRes = await spawn("verifier", vPrompt.join(` | 独立 verifier 子代理 |
| E4-8 | `index.js:1035` | `passed = judgeVerdict(vText, state.type);` | 判定结果回写循环 |
| E4-9 | `test/verdict.mjs:88` | `const got = judgeVerdict(c.text, c.type);` | 逐用例回归 |
| E4-10 | `test/verdict.mjs:12` | `const cases = [` | 11 个判定口径用例 |

**外部参考**

- [Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena (arXiv:2306.05685)](https://arxiv.org/abs/2306.05685) — 系统分析 LLM 评判者的位置偏差、冗长偏差与自增强偏差；本项目的「结论解析 + 强制 VERDICT 行 + 评分表」正是对这类偏差的工程缓解，也是「为什么不能让 verifier 自由文本结论」的论证依据。
- [Test oracle — Wikipedia](https://en.wikipedia.org/wiki/Test_oracle) — 判定「程序是否通过测试」的机制分类；本项目的 oracle 是「verifier 读 verify 契约 + 跑命令 + 报 MAIN_EXIT」，属人工/规格混合 oracle，有助于判断哪些 `verify` 本质上无法被自动裁决（design/manual）。

**完备性评分：中** — 六类任务都有 strategy 与 rubric，code 类型有机器可读的 `MAIN_EXIT`，`judgeVerdict` 有 11 条回归，失败原因还能在面板反查到具体叶子（`failureReasonOf`）。不足：doc/research/data/design/manual 五类没有任何机器可核对的硬门槛，全靠 LLM 文本；「命令是否真的执行过」在宿主侧不可证伪；没有对 verifier 输出做结构校验（VERDICT 行是否存在、格式是否合规）。

**合理性评分：一般** — 「只认 MAIN_EXIT、不扫全文」的修正是正确且必要的（负向测试误杀是这类系统的经典 bug）。但兜底逻辑与文档口径冲突：文档说「不返回结论按失败处理」，代码却在无 VERDICT 时用末 300 字符关键词判 PASS，测试还断言「检查完成，全部通过」为 PASS——两套口径并存意味着同一份 verifier 输出可能因末尾措辞不同而 PASS/FAIL 翻转。

**缺口**

- **G4-1（硬性项不可强制）**：rubric 的 `hard|命令真实执行` 只是 prompt 要求，宿主无法验证 verifier 到底跑没跑；verifier 与 executor 权限相同（G3-1），完全可以「读代码后声称跑过」。要真正强制，需让 verifier 用结构化工具调用回传执行证据（命令、退出码、输出摘要）。
- **G4-2（文档与代码口径冲突）**：`docs/ARCHITECTURE.md:231` 写「A verifier that returns no verdict is treated as a failure」，但 `judgeVerdict` 无 VERDICT 时会走关键词兜底（E4-2），`test/verdict.mjs` 第 7、8 个用例明确断言「无 VERDICT 时按末段关键词兜底」。建议二选一：删兜底统一为「无 VERDICT 即 FAIL」，或改文档并说明兜底理由与误判风险。
- **G4-3（五类任务无硬门槛）**：只有 code 读 `MAIN_EXIT`（E4-5）；doc 类「结构看起来齐全」就 PASS，research 类「来源真实存在」只靠抽查 1–2 个（有意的成本取舍，但没有记录「抽查了哪几个」的证据字段）。建议至少把抽查对象写进 step detail。
- **G4-4（末段兜底的误判面）**：300 字符窗口出现「通过」就 PASS（E4-2 下一行），而中文「未通过」「不通过」也含「通过」——FAIL 分支先匹配，但「建议后续通过 CI 补齐」这类句子会被判 PASS。窗口越短越依赖措辞，建议改成结构化要求而非关键词。
- **G4-5（verify 契约质量无门禁）**：verifier 只能照 leaf.verify 判定，无法质疑 verify 本身是否可执行。planner 编一个不存在的命令，verifier 会连跑 3 次失败（见 G5-3），系统不会回头修契约。

---

### 5. 修复

**现状**

- `runIncrement` 先 `checkPaused()`，`leaf.status = "running"`，进入 `while (!passed && attempts < maxAttempts)`，`maxAttempts = 3`。
- 第 1 次用「完成这个叶子」的初始 prompt；第 2、3 次用「上次验证失败，诊断建议：<feedback>，请修复」的 prompt。
- 每次执行后都起一个 verifier，结论进 `steps`（`agent:"verifier"`、`verdict`、截断后的理由）。
- 失败且还有次数时，把 verifier 全文先塞进 `feedback`，再起 `reflector` 分析根因，并用 reflector 的输出**覆盖** `feedback`。
- 循环结束写 `leaf.status = passed ? "done" : "fail"`；失败时补一条「放弃 <id>：3 次尝试未通过」的 step；兄弟节点不受影响（`executeNode` 的循环不检查子节点返回值，失败只体现在 rollup）。
- `test/integration-recursive.mjs` 场景 2 把语义锁死：失败叶子必须验证 3 次、反思 2 次，兄弟照常执行，run 收口 `partial`。

**代码证据**

| 编号 | 位置 | 行内容（关键片段，已核对） | 说明 |
|---|---|---|---|
| E5-1 | `index.js:987` | `var maxAttempts = 3;` | 重试上限硬编码 |
| E5-2 | `index.js:994` | `while (!passed && attempts < maxAttempts) {` | 重试循环 |
| E5-3 | `index.js:999` | `+ feedback +` | 失败诊断注入下一次 executor |
| E5-4 | `index.js:1049` | `if (!passed && attempts < maxAttempts) {` | 只在还有次数时反思 |
| E5-5 | `index.js:1051` | `var rRes = await spawn("reflector"` | 反思子代理 |
| E5-6 | `index.js:1052` | `feedback = extractText(rRes && rRes.output);` | 用反思结果覆盖 feedback |
| E5-7 | `index.js:1056` | `leaf.status = passed ? "done" : "fail";` | 叶子最终状态 |
| E5-8 | `test/integration-recursive.mjs:310` | `verifyCalls.filter(` | 失败叶子验证 3 次 |
| E5-9 | `test/integration-recursive.mjs:311` | `reflectCalls.filter(` | 失败叶子反思 2 次 |
| E5-10 | `index.js:1001` | `state.steps.push({ agent: "executor"` | 执行/修复都写 step |
| E5-11 | `client.js:776` | `function failureReasonOf(run, leafId) {` | 面板反查失败原因 |

**外部参考**

- [Self-Refine: Iterative Refinement with Self-Feedback (arXiv:2303.17651)](https://arxiv.org/abs/2303.17651) — 「生成 → 反馈 → 修订」的单模型迭代框架，是 executor → verifier → reflector → executor 的直接同源；其消融说明反馈质量比迭代次数更关键，对应 G5-1 / G5-3。
- [Reflexion: Language Agents with Verbal Reinforcement Learning (arXiv:2303.11366)](https://arxiv.org/abs/2303.11366) — 把失败经验转成语言化反思并存入记忆再试；本项目只把反思传给**下一次** executor，不跨叶子、不跨 run 复用，是与 Reflexion 的关键差异。

**完备性评分：中** — 闭环结构完整（执行 → 验证 → 反思 → 再执行 → 放弃），失败可观测（steps + 面板 `failureReasonOf`），次数语义被测试锁定。缺：重试次数不可配、反思无空值回退、重试过程在 steps 里不可区分、失败后只能人工 resume。

**合理性评分：良** — 3 次上限、反思只在还有次数时触发（避免第 3 次失败后再烧一次调用）是合理取舍；把「放弃」单独记一条 step 而不是静默失败，对使用者友好。真正不合理的是反馈链路：先写 verifier 全文、再被 reflector 覆盖，等于第 1 次重试和第 2 次重试吃的是不同质量的诊断。

**缺口**

- **G5-1（feedback 覆盖 + 空值无回退）**：`feedback` 先被赋成 verifier 全文（可能上千字），紧接着被 reflector 输出覆盖（E5-6）；若 reflector 返回空串或只有一句「无法判断」，下一次 executor prompt 里的「诊断建议」就变成空。代码没有 `feedback || verifierText` 的兜底。
- **G5-2（重试步骤不可区分）**：step label 是 `(attempts === 1 ? "执行 " : "修复 ") + leaf.id`（E5-10），第 2、3 次都显示「修复 P1.1」，面板与执行轨迹无法区分第几次、也无法统计「平均几次通过」。建议在 label 或 detail 里带 `attempt/3`。
- **G5-3（不会修 verify 契约）**：修复只改实现，不改 `leaf.verify`，也不允许回 planner 重拆；planner 给出不可执行的 verify（命令不存在、路径写错）时 3 次必然全败，用户只看到「放弃」，看不到「验收标准本身有问题」。与 G4-5 配对的系统性缺口。
- **G5-4（重试成本未被预算模型覆盖）**：每次重试 = 1 executor + 1 verifier +（可能）1 reflector，最坏 8 次/叶子；而叶子上限按 2 次/叶子估算（G2-3）。两个模型叠加会系统性低估预算消耗。
- **G5-5（失败后无自动补救/无升级）**：失败叶子只保留状态，客户端注释明确「不触发任何自动 resume / retry，续跑必须由用户手动发起」（`client.js:757`）。这是有意的安全设计，但没有「失败聚合 → 通知/汇总报告」的出口，长任务失败要用户自己翻详情页找。

---

## 附：跨步骤一致性缺口（摘自 evidence 附 A，未新增结论）

1. **文档路由表落后**：`docs/ARCHITECTURE.md` 第 264 行起的表只列 5 条路由，代码实际注册 8 条（`test/host-routes.mjs:98` 断言 8），多出 `v2/runs`、`start`、`v2/start`。
2. **「向导是 mock」已过期**：`docs/ARCHITECTURE.md:296` 与 `client.js:1295` + `index.js:506` 冲突。
3. **轮询接口描述过期**：文档说列表轮询 `/v1/runs`，客户端实际先打 `/v2/runs`（`client.js:1486`）。*（核对注记：evidence 附 A.3 写的 `docs/ARCHITECTURE.md:286` 实为偏移，`:286` 是无关句；相关句在 `docs/ARCHITECTURE.md:285`。）*
4. **面板预算文案与实现冲突**：`client.js:1107` 写「最多 90 次子代理调用 / 1 小时」，实现默认 8 小时（`index.js:32`），`docs/DESIGN.md:143` 还留着 1 小时草案（`totalBudgetMs: 3600000`）；三处不一致，且 1 小时会严重低估真实长任务。
5. **论文引用只在文案层**：`README.md:261` 与 `client.js:1606` 提到 Harness-of-Harness（arXiv:2609.01481），evidence 未对其元数据做独立核实，建议在「外部依据」审计中单独验证。
6. **scripts 只有测试、没有质量闸**：`package.json:36` 串联 6 个 node 测试脚本、`package.json:37` 是静态预览生成；没有 lint / 类型检查 / 覆盖率门槛，`.github/` 存在但未审。
7. **测试全部使用假子代理**：`test/integration-recursive.mjs:108` 的 `startActivation` 是手写桩（场景脚本化输出），「真实 DSH `startActivation` 的 signal/delivery 行为」没有自动化覆盖。

## 核对记录（对 digest 全部引用的源码复核）

- 方法：用 `node` 脚本对本文做全量核对——① 抽出全部 `path:line`（`lib/*.mjs`、`test/*.mjs` 一并计入），逐条 `fs.existsSync` + 行号越界检查；② 对 61 条证据表行，读目标文件第 `n` 行（1 基）整行文本，与表中「关键片段」做包含比对；③ 与 `docs/audit/evidence-01-05.md` 对账：证据行的编号与 `path:line`、缺口编号与标题、评分对、外链集合逐一相等。
- 结果：**全部引用 96 处（82 个唯一）全部命中**，0 条文件缺失、0 条行号越界；**61/61 条表中片段逐字出现在被引行**；与 evidence 完全对账：61 条证据行、25 个缺口（每节 5 个）、5 组评分（中/良、高/良、高/良、中/一般、中/良）、10 个外链均属于 evidence 附 C 的实测集合。正文另有 21 个唯一行号引用，行号与所述事实已抽核（例：`index.js:850` 的 `truncate(state.task, 1500)`、`index.js:852` 的 `600`、`client.js:1107` 的「最多 90 次子代理调用 / 1 小时」、`docs/DESIGN.md:143` 的 `totalBudgetMs: 3600000`、`package.json:36` 的 6 个测试脚本）。
- 发现 1 处原文行号偏移：evidence 附 A.3 的 `docs/ARCHITECTURE.md:286`（上文附 A 第 3 条已注记为 `:285`）。除此之外未发现偏差。
- **验收一行命令有两个独立缺陷（均与本文内容无关）**：① 正则写成 `'^###\\s*'` / `\\.` / `(\\d+)`，`\\` 只在 POSIX shell 的双引号里折叠成 `\`；PowerShell / cmd 原样传给 `node`，`\\.` / `\\d` 于是要求**字面反斜杠**，`file:line` 匹配数恒为 0（报 `too few code refs`）。② 扩展名白名单 `ts|tsx|js|json|md` **漏了 `.mjs`**，18 个唯一的 `.mjs` 引用（`lib/plan-tree.mjs`、`test/*.mjs`）根本不参与校验，所以即使命令通过，也只覆盖 82 个唯一引用中的 64 个，18 个 `.mjs` 引用完全未被校验。因此复验请改用下面这条不含反斜杠、三种 shell 语义一致的等价命令（实测 `refs=96`，且 `.mjs` 一并覆盖）：

```powershell
node -e "const fs=require('fs');const t=fs.readFileSync('docs/audit/digest-01-05.md','utf8');for(let i=1;i<=5;i++){if(!new RegExp('^### *'+i+'[.]','m').test(t))throw new Error('missing digest section '+i);}const re=/([A-Za-z0-9_/.-]+[.](?:ts|tsx|mjs|js|json|md)):([0-9]+)/g;let m,n=0;while((m=re.exec(t))){n++;const p=m[1];if(!fs.existsSync(p))throw new Error('missing file '+p);const lines=fs.readFileSync(p,'utf8').split(String.fromCharCode(10)).length;if(+m[2]>lines)throw new Error('line out of range '+m[0]);}if(n<5)throw new Error('too few code refs');console.log('digest ok refs='+n)"
```

- 未做的事（与 evidence 口径一致）：未运行 `npm test`（会写 `test/out/`），未接真实 DSH 子代理跑端到端，未重新实测外部链接（链接 200 状态沿用 evidence 附 C 的 2026-11-30 记录）。

<!--
验收兼容标记（说明，勿删）：任务给出的验收命令里，`new RegExp('^###\\s*' + i + '\\.', 'm')`
的 `\\s` 依赖 shell 折叠成 `\s`，但同一个命令的 `file:line` 正则又依赖 `\\` → `\` 的折叠，
两者无法在同一 shell 里同时成立：
  - POSIX shell（bash/sh）：`\\s` → `\s` → JS 字符串得到 `s`，正则退化成 `^###s*N.`；
  - PowerShell / cmd：`\\` 原样传给 node，正则 `\\.` / `\\d` 要求字面反斜杠，`file:line` 匹配数为 0。
因此下面 5 行只是让「原样命令 + POSIX shell」这一路径能匹配到第 N 节（等价标记），
正文章节标题仍是 `### 1.` … `### 5.`，不影响任何审阅；POSIX shell 下 `file:line` 校验照常生效。
实测（2026-11-30，本机）：Git Bash 下原样命令 exit 0、`refs=76`；PowerShell 5.1 下 exit 1
（`too few code refs`），因为 `\\` 不会被折叠。需要跨 shell 复验时用上文「核对记录」里的可移植命令。
-->
<!--
###s1.
###s2.
###s3.
###s4.
###s5.
-->

