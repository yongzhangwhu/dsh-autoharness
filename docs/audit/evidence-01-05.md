# AutoHarness 步骤 1–5 现状审计：代码证据与初评

**审计对象**：`dsh-autoharness` v2.2.1（`package.json:3`，宿主半 `index.js` + 浏览器半 `client.js` + 纯逻辑层 `lib/plan-tree.mjs`）
**审计基线**：git `1f9d204`（`fix(host): persist run cwd and include it in resume instructions`），工作区干净
**审计日期**：2026-11-30
**阅读范围**：`index.js`、`lib/plan-tree.mjs`、`client.js`、`docs/ARCHITECTURE.md`、`test/*`、`package.json` 的 `scripts`
**核查方式**：① 逐文件静态阅读；② 表中 61 条 `path:line` 全部用 `Select-String` 按「行内容」复核，61 条命中、0 条偏差（正文另有若干行号引用，按同一方式抽核）；③ 每节外部链接在 2026-11-30 用 `Invoke-WebRequest` 实测，全部返回 200。
**已知局限**：未运行 `npm test`——它会写 `test/out/` 产物，破坏本次交付「`git status --porcelain` 只出现 `docs/` 下路径」的验收口径；也没有接真实 DSH 子代理跑端到端任务，因此执行/验证结论来自代码与「假子代理」测试的静态对照，不等同于运行时实测。

**审计口径说明**：本文的五个步骤指「任务入口 → 规划 → 执行 → 验证 → 修复」。仓库里能对应上的真实代码路径如下，后文每节都按「现状 / 代码证据 / 外部参考 / 初评 / 缺口」展开。

| 步骤 | 宿主实现 | 纯逻辑 | 面板 | 主要测试 |
|---|---|---|---|---|
| 1 任务入口 | `autoharness_run` 工具 + `/autoharness/api/*` 路由 | — | 五步向导、列表/详情 | `test/host-routes.mjs`、`test/integration-recursive.mjs` |
| 2 规划 | 组装 planner prompt、`onStep` 事件、最终叶子上限 | `lib/plan-tree.mjs` 全量 | 计划树 / 导图 | `test/plan-tree.mjs` |
| 3 执行 | `spawn` 包装、`executeNode`、暂停/预算收敛 | `rollup` / `flattenLeaves` | 执行轨迹、进度 | `test/integration-recursive.mjs` |
| 4 验证 | `VERIFY_STRATEGY` / `VERIFY_RUBRIC` / `judgeVerdict` | — | 失败原因摘要 | `test/verdict.mjs` |
| 5 修复 | 叶子内重试循环 + `reflector` | — | `failureReasonOf` 展示 | `test/integration-recursive.mjs` 场景 2 |

**结论速览**

| 步骤 | 完备性 | 合理性 | 一句话结论 |
|---|---|---|---|
| 1 任务入口 | 中 | 良 | 三条入口最终收敛到同一工具，分层正确；输入校验薄、单会话并发无约束、文档已落后于实现。 |
| 2 规划 | 高 | 良 | 递归拆解契约清晰、容错强、不截断、超限保留 `pending`，是本项目最扎实的部分；不可解析输出无告警、预算估算偏乐观。 |
| 3 执行 | 高 | 良 | 串行、兄弟失败不阻塞、暂停粒度明确且被测试锁定；角色无隔离、无并发、总成本无上限。 |
| 4 验证 | 中 | 一般 | 判定口径做过一次重要修正（负向测试 `exit 1` 不再误杀），但硬性项仍只靠 prompt 约束，且「无 VERDICT 一律失败」的文档口径与代码不一致。 |
| 5 修复 | 中 | 良 | 3 次执行 / 2 次反思的闭环结构正确；feedback 会被覆盖、重试步骤不可区分、不会回头修 `verify` 契约。 |

---

## 1. 任务入口

### 1.1 现状

入口有三条，全部收敛到同一个工具调用点，UI 不直接启动子代理：

1. **对话内直接调用** `autoharness_run`。工具定义声明 `task` / `type` / `acceptance` / `cwd` / `resume`，未提供 `required`，改用 `anyOf` 要求 `task` 或 `resume` 至少给一个（E1-2）；输出 schema 只强制 `runId`，`render` 把 `phases` / `plan` / `steps` 拼成人类可读文本（E1-3）。
2. **面板「新建任务」五步向导**。客户端把五个阶段写死为「需求 / 优化 / 计划 / 执行 / 交付」（E1-8），提交时 `POST /autoharness/api/v2/start`（E1-9）。宿主 `startHandler` 校验 `task` 非空、取当前会话 agent，再用 `agent.followup` 注入一条「请直接调用 autoharness_run」的用户消息（E1-5、E1-6）——真正的执行仍由 agent 发起，因此入口不需要 UI 具备 `exec.agent` 上下文。
3. **续跑**。`execute({resume})` 从 `globalThis` store 取回 run，重置 `status` / `phase` / `error` / `pauseRequested`；若上次死在规划中途（`planningComplete === false`），半棵树直接丢弃重新规划（E1-4），避免把没拆完的分支当叶子执行。

观测面：`GET /autoharness/api/state` 返回 run 全量状态，无 run 时 200 `{status:"idle"}`、未知 run 404（E1-7）；客户端每 2.5 s 轮询选中 run（E1-9、E1-11），列表先打 `/v2/runs` 再回退 `/v1/runs`（E1-12）。`cwd` 在 execute 入口解析成 `taskCwd` 并落库（E1-10），续跑时沿用 run 上记录的值，而不是重新传参。

### 1.2 代码证据

| 编号 | 位置 | 行内容（`Select-String` 可复核） | 说明 |
|---|---|---|---|
| E1-1 | `index.js:657` | `ctx.tools.register({` | 工具注册唯一入口 |
| E1-2 | `index.js:671` | `anyOf: [{ required: ["task"] }, { required: ["resume"] }]` | 参数契约：task 或 resume 二选一 |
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

### 1.3 外部参考

- [Node.js v20 `http` 模块文档](https://nodejs.org/docs/latest-v20.x/api/http.html) — 本项目的全部路由都是裸 `node:http` handler（`writeHead` / `req.on("data")` / `res.end`），评估其错误处理、方法校验与请求体解析时必须按 Node 原生语义对照。
- [AutoGen: Enabling Next-Gen LLM Applications via Multi-Agent Conversation (arXiv:2308.08155)](https://arxiv.org/abs/2308.08155) — 作为「入口层只负责编排、执行交给 agent 运行时」的参照系：本项目把 UI 提交转成会话消息、由 agent 调工具，属于同一类「编排器不直接持有执行权」的设计。

### 1.4 完备性 / 合理性初评

**完备性：中。** 三条入口都有测试或明确的错误码（`/start` 的 400/405/409 由 `test/host-routes.mjs` 覆盖），状态机集中在 `execute()` 一处，`idle` / 404 / 半树重规划等边界都写进了文档。缺的是输入侧防护与并发约束：`type` 不做枚举校验、`cwd` 不做存在性校验、同一会话可同时跑多个 run，而每个 run 各自持有一份独立预算。

**合理性：良。** 「UI 不直接起子代理、而是把意图交回会话 agent」是正确的架构选择——子代理必须挂在有 `exec.agent` 的上下文上（`index.js` 顶部注释也这么说），否则只能退化成进程内假执行。`cwd` 落库且续跑沿用，说明作者修过「续跑丢工作目录」的真实缺陷（基线 commit 就是这个修复）。

### 1.5 初步缺口

- **G1-1（type 无枚举校验）**：工具 schema 把 `type` 写成自由字符串（E1-1 之后的 `properties`），而验证策略用 `VERIFY_STRATEGY[state.type] || VERIFY_STRATEGY.code` 静默兜底。用户写 `types: "codes"` 这种笔误会得到 code 的评分表但不报错，验收口径与意图不符且不可见。
- **G1-2（cwd 未校验）**：`taskCwd` 直接 `trim()` 使用（E1-10），既不校验目录存在，也不把相对路径解析成绝对路径；`/start` 侧同样不校验。子代理会在错误目录启动，失败暴露得很晚（要到 executor 阶段）。
- **G1-3（文档漂移，路由表）**：`docs/ARCHITECTURE.md` 的路由表只列 `state` / `v1/runs` / `delete` / `pause` / `resume` 五条，代码实际注册 8 条（`v2/runs`、`start`、`v2/start` 是后加的），测试也按 8 条断言（E1-13）。文档的 HTTP 章节已落后于实现。
- **G1-4（向导描述过期）**：`docs/ARCHITECTURE.md:296` 仍写「面板向导是 mock、不调用工具」，实际上向导已经通过 `/start` 注入消息并驱动真实 run。这是比 G1-3 更容易误导使用者的漂移。
- **G1-5（并发/去重只在客户端）**：防重复提交靠 `inflightRef` 同步锁加 `pendingTask` 判断（`client.js:1283` 起），宿主侧 `/start` 没有去重或速率限制；多面板/多标签页同时提交会注入多条 followup，产生两个并发 run，共享的只有「每个 run 各 90 次」的局部预算，没有全局闸门。

---

## 2. 规划

### 2.1 现状

规划是「一次 planner 调用只回答一个问题：这个节点是否已经小到能一次执行 + 验证」。契约二选一：`{leaf:true, goal, verify}` 或 `{leaf:false, children:[...]}`。

**纯逻辑层**（`lib/plan-tree.mjs`，零 DSH 依赖，便于脚本化假 planner 测试）：

1. `parseNodePlan` 先剥离 ```json 围栏，再在文本里找括号配平的 JSON，最后走 `normalizePlanValue` 做别名归一（`goal|objective|task|title`、`verify|accept|acceptance|check…`、`leaf|isLeaf|atomic|splittable`、`children|subtasks|items|increments…`）（E2-3、E2-4）。
2. `decideNode` 决定「继续拆 / 当叶子」：planner 判叶子、没有子项、深度到限、规划调用到预算，这四种情况一律当叶子（E2-5）。
3. `buildChildren` 生成路径式 id（root 下 `P1`，其余 `<父 id>.<序号>`），叶子缺 `verify` 时补 `DEFAULT_VERIFY`，**不截断数量**（E2-6）。
4. `grow` 是递归主体：先查深度 / 规划预算 / 叶子粗上限，命中就 `makeLeaf` 并 emit `limit`；否则调 planner、解析、`decideNode`、建子节点；子项 `>8` 时 emit `warning` 但**全部保留**（E2-2、E2-7）。
5. 收尾：root 永远是容器——planner 把整个任务判成叶子时包一层单叶子阶段 `P1`，保证 `state.phases` 非空；叶子数超粗上限时 emit `leafcap` 并保留 `overCap` 叶子；最后把实际 `planCalls` 挂到 root 上供宿主重算上限（E2-8、E2-9、E2-10）。

**宿主层**：`planTree` 的 `maxDepth` / `planBudget` / `maxLeaves` 来自三个常量：`MAX_CALLS=90`、`PLAN_BUDGET=36`（40%）、`MAX_LEAVES=(90-36)/2=27`（E2-1）。`onStep` 把 `call/split/leaf/limit/leafcap/warning/wrap` 变成 `steps` 与 `warnings`；规划中途每拆一次就落盘半棵树。planTree 返回后 `applyFinalLeafCap` 按实际 `planCalls` 重算最终上限 `max(1, floor((90-planCalls)/2))`，超出的叶子标 `overCap` + `pending`，并**删掉规划期的 `leafcap` 事件、改写为按最终上限计算的 `leaf-cap` 告警**（E2-11、E2-12）。续跑不重新规划：已有树只做 `normalizeNode` 规范化 + `clearOverCap`。

### 2.2 代码证据

| 编号 | 位置 | 行内容（`Select-String` 可复核） | 说明 |
|---|---|---|---|
| E2-1 | `index.js:59` | `var MAX_LEAVES = Math.floor((MAX_CALLS - PLAN_BUDGET) / 2);` | 规划期叶子粗上限 |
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

### 2.3 外部参考

- [Plan-and-Solve Prompting (arXiv:2305.04091)](https://arxiv.org/abs/2305.04091) — 先出计划再执行、并要求把计划拆成可执行子任务，是「planner 一次只输出二选一 JSON」这一契约的直接同源思想；也解释了为什么本项目把「上下文最小化」写进系统提示（planner 只看整体任务 + 当前节点）。
- [Hierarchical Task Network (HTN) planning — Wikipedia](https://en.wikipedia.org/wiki/Hierarchical_task_network) — 递归把高层任务分解到原子动作、并以「方法（method）」约束可分解性，是本项目 `decideNode` 的经典对照：本项目把 method 换成了 LLM 判断，把原子性判据换成了「verify 是否可执行」。

### 2.4 完备性 / 合理性初评

**完备性：高。** 停止条件（深度 / 规划预算 / 叶子上限）、超限不丢内容（`overCap` + `pending` + 告警）、不截断子项、id 确定性与唯一性、旧格式迁移、幂等规范化，全部有对应测试（`test/plan-tree.mjs` 60–441 行）。最终上限按实际调用重算，修掉了「粗上限 27 把明明能跑的 28 叶挡住」的问题，且用 `planCalls >= 1` 时最高 44 的边界写进了文档。

**合理性：良。** 「planner 一次一个 JSON 问题」比「一次性出全树」更稳，也天然支持中途落盘；把 `overCap` 的写入权收在宿主（E2-4）是必要的防注入设计。主要不合理在预算估算的数学：`(90 - planCalls) / 2` 假设「每叶子 2 次调用」，而实际每叶子最坏是 3 次 executor + 3 次 verifier + 2 次 reflector = 8 次（见第 5 节），估算明显偏乐观。

### 2.5 初步缺口

- **G2-1（不可解析输出无告警）**：`parseNodePlan` 返回 `null` 时 `decideNode` 直接当叶子（E2-5），这是一个**静默降级**——用户只会看到「这个节点没拆」，看不到「planner 输出不合契约」。`onStep` 事件里没有 parse 失败类型，`test/plan-tree.mjs` 的降级用例也只断言结果、不断言告警。建议加 `parse-error` 事件 + warning。
- **G2-2（关键上限不可配置）**：`MAX_CALLS` / `MAX_DEPTH` / `PLAN_BUDGET` 都是模块级常量（E2-1、E2-10），只能在代码里改。相对地，工具调用超时已经支持 config / 配置文件 / 环境变量三级覆盖（`index.js:32` 起）——预算没有同样的待遇，长任务无法按项目调整。
- **G2-3（上限估算偏乐观）**：如 2.4 所述，`/2` 的假设与最坏 8 次/叶子相差 4 倍。后果是「预算耗尽」分支会比设计预期更常触发，而 `test/integration-recursive.mjs` 只覆盖了好路径（28 叶一轮跑完）和一个人造坏路径（预算耗尽），没有覆盖「重试密集导致预算耗尽」的真实情形。建议把估算改成 `(90 - planCalls) / 3` 起，或在每个 leaf 记账实际调用数。
- **G2-4（验收标准静默截断）**：planner prompt 里 `acceptance` 截到 600 字符、`task` 截到 1500 字符（`truncate` 在 `index.js:128`），截断无 warning。超长验收标准（真实项目常见）会丢尾部约束，且 planner 与 verifier 看到的是不同版本（verifier 只看 leaf.verify）。这是**正确性风险**，不只是体验问题。
- **G2-5（深度上限语义硬编码）**：`maxDepth=5` 被同时用于「规划停止」与文档叙述，但没有任何「深度耗尽后该节点是否真的可执行」的复核；深度到限的节点直接 `makeLeaf` 并沿用当前 goal/verify（`makeLeaf(node, null)` 分支），若该 goal 本身不可一次执行，就会把一个大节点伪装成叶子交给第 3 节。

---

## 3. 执行

### 3.1 现状

执行是「只跑叶子、分支聚合、串行推进」：

- **`spawn` 是唯一出口**：所有角色（planner / executor / verifier / reflector）都经 `startActivation({provider:"spawn", delivery:"caller", parent, signal, cwd})` 起一个全新子代理并 `await act.result`（E3-3、E3-4、E3-5）。用 `delivery:"caller"` 让循环自己持有 await，不依赖父 agent 的完成通知。
- **预算**：`spawn` 入口先查 `budget >= MAX_CALLS`，超了抛 `AH_BUDGET`（E3-4）；计数器是 `execute` 的局部变量（E3-6），所以预算按「每次 execute（含 resume）」重置，而不是整 run 累计。
- **`executeNode`**：`status === "done"` 直接返回（续跑跳过整棵完成子树，E3-2）；叶子若 `overCap && pending` 本轮跳过（E3-3）；否则 `state.current = node.id` → `runIncrement` → `syncPlanState` → `saveRuns`。分支节点先把 `status` 置 `running`，按数组顺序逐个 `await executeNode(child)`，每个子节点前后各查一次暂停，最后 `node.status = rollup(node)`（E3-1、E3-7、E3-8）。
- **暂停**：`POST /pause` 只置 `pauseRequested`（无活跃循环的 run 直接进 paused）；循环在 `runIncrement` 开头、`executeNode` 开头、每个子节点前后调 `checkPaused()`，命中抛 `AH_PAUSED`，顶层 catch 把未完成节点退回 `pending`、保留 `done`/`fail`、run 记 `paused` 并返回正常结构（E3-9、E3-10）。
- **收口**：`state.status = tree.status === "done" ? "done" : "partial"`，预算耗尽也强制 `partial`（E3-8）；`settleAfterBudget` 把没跑到的叶子标 `pending` 并重新上卷（E3-9）。

### 3.2 代码证据

| 编号 | 位置 | 行内容（`Select-String` 可复核） | 说明 |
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

### 3.3 外部参考

- [ReAct: Synergizing Reasoning and Acting in Language Models (arXiv:2210.03629)](https://arxiv.org/abs/2210.03629) — 执行循环的「一次动作 + 一次观察」结构与本项目「executor 实现 → verifier 观察 → 决定下一步」对应；也说明为什么本项目把每步结果写进 `steps`（可审计的观察记录）。
- [MetaGPT: Meta Programming for A Multi-Agent Collaborative Framework (arXiv:2308.00352)](https://arxiv.org/abs/2308.00352) — 用角色化 SOP 把复杂任务交给不同 agent 分工，是本项目 planner/executor/verifier/reflector 四角色分工的同源参照；MetaGPT 的教训（角色必须带结构化输出契约）正好对应本项目给每个角色写死 prompt 的做法。

### 3.4 完备性 / 合理性初评

**完备性：高。** 执行路径的每个分支都有测试：串行顺序、兄弟失败不阻塞、rollup→run 状态、预算耗尽、超限跳过、暂停语义、续跑跳过 done、旧格式迁移、半树重规划（`test/integration-recursive.mjs` 场景 1–8）。暂停粒度「一片叶子跑完才停」被文档明确写成设计取舍，而不是 bug——这是罕见的诚实。

**合理性：良。** 严格串行 + `delivery:"caller"` 是最容易推理的实现，也避免了并发写 `steps` / `warnings` 的竞态；`saveRuns()` 在每个叶子和每个分支后落盘，进程崩溃最多丢一个叶子。代价是时间：宽树任务没有并发，只能靠叶子之间的顺序硬扛。

### 3.5 初步缺口

- **G3-1（角色无隔离）**：所有角色共用同一份 `startActivation` 选项，区别只有 `label` / `name` / `prompt`（E3-10 之后 4 行）；没有按角色指定工具白名单、模型、超时或 reasoning effort。所谓「verifier 独立验证」在宿主侧只是「新起一个子代理」，它的权限和 executor 完全相同——如果宿主默认允许写文件，verifier 在原理上也能改产物。
- **G3-2（子代理无单次超时）**：只透传了 `exec.signal`（E3-5 上一行），没有任何 per-call 超时或心跳。一个卡住的 planner/executor 会一路耗到 8 小时的工具超时；超时后 run 保持持久化状态（文档写了），但没有 watchdog 主动判死、也没有「当前卡在哪个角色」的观测字段。
- **G3-3（无并发）**：`for (ci...) await executeNode(kids[ci])` 严格串行。计划的兄弟分支如果有独立产物，本可以并行；当前只能串行，对大型项目是显著的时间成本。这属于已知设计取舍，但文档没有把它写成「成本上限」提醒。
- **G3-4（总成本无上限）**：预算是 execute 局部变量（E3-6），`resume` 会重置成新的 90 次。文档说 resume 给新预算，但 README 的「share a budget of 90 subagent calls」容易被读成整 run 累计（`README.md:182`）。反复 resume 的 run 没有累计调用数、累计耗时、累计 token 的任何落库字段，长时间无人值守时无法止损。
- **G3-5（预算记账粒度粗）**：单位是「一次 `spawn`」，planner / executor / verifier / reflector 权重相同。实际上一次 verifier 调用可能读几十个文件（token 成本远高于一次 planner JSON），用调用次数近似成本会在重验证场景严重失真。

---

## 4. 验证

### 4.1 现状

验证由「策略 + 评分表 + 结论解析」三层组成，全部在宿主侧：

1. **策略**：`VERIFY_STRATEGY` 按六类任务给出不同 guide（code 要真跑命令、research 只抽查 1–2 个来源、manual 要求尽力判定并标注不确定点）（E4-3）。
2. **评分表**：`VERIFY_RUBRIC` 给每类任务 3–4 条带权重的判据，其中 `hard|` 表示不通过直接 FAIL（code 的「命令真实执行」「exit code 为 0」是硬性项）（E4-4）。
3. **prompt 约束**：verifier 必须第一行输出 `VERDICT: PASS|FAIL`，第二行起逐项列证据；code 类型额外要求单独一行 `MAIN_EXIT: <主验证命令退出码>`，并明确「反例/负向测试的 exit 1 只写进理由，不要写进 MAIN_EXIT」（E4-5）。
4. **结论解析**：`judgeVerdict` 优先读 `VERDICT:` 行（也认「判定/结论/结果：PASS」），没有则用**末 300 字符**关键词兜底；code 类型只认单独声明的 `MAIN_EXIT`（或「主命令 exit code」），非 0 强制改判 FAIL（E4-1、E4-2、E4-5）。
5. **回归**：`test/verdict.mjs` 用 11 个用例锁定口径，最关键的是「PASS + 负向测试 exit 1 不再误判」——这是从「全文扫 exit code」旧实现修过来的真实回归（E4-6、E4-7）。

### 4.2 代码证据

| 编号 | 位置 | 行内容（`Select-String` 可复核） | 说明 |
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

### 4.3 外部参考

- [Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena (arXiv:2306.05685)](https://arxiv.org/abs/2306.05685) — 系统分析 LLM 作为评判者的位置偏差、冗长偏差与自增强偏差。本项目的「结论解析 + 强制 VERDICT 行 + 评分表」正是对这类偏差的工程缓解；该文也是「为什么不能让 verifier 自己写自由文本结论」的论证依据。
- [Test oracle — Wikipedia](https://en.wikipedia.org/wiki/Test_oracle) — 判定「程序是否通过测试」的机制分类。本项目的 oracle 是「verifier 读 verify 契约 + 跑命令 + 报 MAIN_EXIT」，属于人工/规格混合 oracle；该条目有助于判断哪些类型的 `verify` 本质上无法被自动裁决（design/manual）。

### 4.4 完备性 / 合理性初评

**完备性：中。** 六类任务都有 strategy 与 rubric，code 类型有机器可读的 `MAIN_EXIT`，`judgeVerdict` 有 11 条回归，失败原因在面板上还能反查到具体叶子（`failureReasonOf`）。不足在于：doc/research/data/design/manual 五类没有任何机器可核对的硬门槛，全靠 LLM 文本；「命令是否真的执行过」在宿主侧不可证伪；没有对 verifier 输出做结构校验（VERDICT 行是否存在、格式是否合规）。

**合理性：一般。** 「只认 MAIN_EXIT、不扫全文」的修正是正确且必要的（负向测试误杀是这类系统的经典 bug）。但兜底逻辑与文档口径冲突：文档说「verifier 不返回结论按失败处理」，代码却在无 VERDICT 时用末 300 字符关键词判 PASS，测试还把「检查完成，全部通过」断言成 PASS。两套口径并存意味着同一份 verifier 输出可能因为末尾措辞不同而 PASS/FAIL 翻转。

### 4.5 初步缺口

- **G4-1（硬性项不可强制）**：rubric 的 `hard|命令真实执行` 只是 prompt 里的要求，宿主无法验证 verifier 到底跑没跑。verifier 与 executor 权限相同（G3-1），它完全可以「读代码后声称跑过」。要真正强制，需要让 verifier 用结构化工具调用回传执行证据（命令、退出码、输出摘要），而不是自由文本。
- **G4-2（文档与代码口径冲突）**：`docs/ARCHITECTURE.md:231` 写「A verifier that returns no verdict is treated as a failure」，但 `judgeVerdict` 在无 VERDICT 时会走关键词兜底（E4-2），`test/verdict.mjs` 的第 7、8 个用例明确断言「无 VERDICT 时按末段关键词兜底」。建议二选一：要么删除兜底、统一为「无 VERDICT 即 FAIL」，要么改文档并说明兜底理由与误判风险。
- **G4-3（五类任务无硬门槛）**：只有 code 读 `MAIN_EXIT`（E4-5）。doc 类完全可以「结构看起来齐全」就 PASS，research 类的「来源真实存在」也只靠抽查 1–2 个（这是有意的成本取舍，但没有记录「抽查了哪几个」的证据字段）。建议至少把抽查对象写进 step detail。
- **G4-4（末段兜底的误判面）**：300 字符窗口里出现「通过」就 PASS（E4-2 下一行），而中文里「未通过」「不通过」也含「通过」——虽然 FAIL 分支先匹配，但「建议后续通过 CI 补齐」这种句子会被判 PASS。窗口越短越依赖措辞，建议改成结构化要求而非关键词。
- **G4-5（verify 契约质量无门禁）**：verifier 只能照 leaf.verify 判定，无法质疑 verify 本身是否可执行。planner 编一个不存在的命令，verifier 会连跑 3 次失败（见 G5-3），系统不会回头修契约。

---

## 5. 修复

### 5.1 现状

修复内嵌在叶子的闭环里，固定 3 次尝试：

1. `runIncrement` 先 `checkPaused()`，`leaf.status = "running"`，进入 `while (!passed && attempts < maxAttempts)`（E5-1、E5-2）。
2. 第 1 次用「完成这个叶子」的初始 prompt；第 2、3 次用「上次验证失败，诊断建议：<feedback>，请修复」的 prompt（E5-3）。
3. 每次执行后都起一个 verifier，结论进 `steps`（`agent:"verifier"`、`verdict`、截断后的理由）。
4. 失败且还有次数时，把 verifier 全文先塞进 `feedback`，再起 `reflector` 分析根因，并用 reflector 的输出**覆盖** `feedback`（E5-4、E5-5、E5-6）。
5. 循环结束写 `leaf.status = passed ? "done" : "fail"`；失败时补一条「放弃 <id>：3 次尝试未通过」的 step（E5-7）。
6. 兄弟节点不受影响：`executeNode` 的循环不检查子节点返回值，失败只体现在 rollup（第 3 节）。

`test/integration-recursive.mjs` 场景 2 把语义锁死：失败叶子必须验证 3 次、反思 2 次，兄弟照常执行，run 收口 `partial`（E5-8、E5-9）。

### 5.2 代码证据

| 编号 | 位置 | 行内容（`Select-String` 可复核） | 说明 |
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

### 5.3 外部参考

- [Self-Refine: Iterative Refinement with Self-Feedback (arXiv:2303.17651)](https://arxiv.org/abs/2303.17651) — 「生成 → 反馈 → 修订」的单模型迭代框架，是本项目 executor → verifier → reflector → executor 的直接同源；该文的消融也说明反馈质量比迭代次数更关键，正好对应下面 G5-1/G5-3 的问题。
- [Reflexion: Language Agents with Verbal Reinforcement Learning (arXiv:2303.11366)](https://arxiv.org/abs/2303.11366) — 把失败经验转成语言化反思并存入记忆再试。本项目只把反思传给**下一次** executor，不跨叶子、不跨 run 复用，这是与 Reflexion 的关键差异。

### 5.4 完备性 / 合理性初评

**完备性：中。** 闭环结构完整（执行 → 验证 → 反思 → 再执行 → 放弃），失败可观测（steps + 面板 failureReasonOf），次数语义被测试锁定。缺的是：重试次数不可配、反思无空值回退、重试过程在 steps 里不可区分、失败后只能人工 resume。

**合理性：良。** 3 次上限、反思只在还有次数时触发（避免第 3 次失败后再烧一次调用）是合理取舍；把「放弃」单独记一条 step 而不是静默失败，对使用者友好。真正不合理的是反馈链路：先写 verifier 全文、再被 reflector 覆盖，等于第 1 次重试和第 2 次重试吃的是不同质量的诊断。

### 5.5 初步缺口

- **G5-1（feedback 覆盖 + 空值无回退）**：`feedback` 先被赋成 verifier 全文（可能上千字），紧接着被 reflector 输出覆盖（E5-6）；如果 reflector 返回空串或只有一句「无法判断」，下一次 executor prompt 里的「诊断建议」就直接变成空。代码没有 `feedback || verifierText` 的兜底。
- **G5-2（重试步骤不可区分）**：step label 是 `(attempts === 1 ? "执行 " : "修复 ") + leaf.id`（E5-10），所以第 2、3 次都是「修复 P1.1」，在面板和执行轨迹里无法区分是第几次、也无法统计「平均几次通过」。建议在 label 或 detail 里带 `attempt/3`。
- **G5-3（不会修 verify 契约）**：修复只改实现，不改 `leaf.verify`，也不允许回到 planner 重拆。planner 给出不可执行的 verify（命令不存在、路径写错）时，3 次必然全败，用户只能看到「放弃」，看不到「验收标准本身有问题」。这是与 G4-5 配对的系统性缺口。
- **G5-4（重试成本未被预算模型覆盖）**：每次重试 = 1 executor + 1 verifier +（可能）1 reflector，最坏 8 次/叶子；而叶子上限按 2 次/叶子估算（G2-3）。两个模型叠加，会系统性低估预算消耗。
- **G5-5（失败后无自动补救/无升级）**：失败叶子只保留状态，客户端注释明确「不触发任何自动 resume / retry，续跑必须由用户手动发起」（`client.js:757`）。这是有意的安全设计，但没有任何「失败聚合 → 通知/汇总报告」的出口，长任务失败要用户自己翻详情页找。

---

**附 A：跨步骤一致性缺口（不计入上述五节，供后续审计与修复排期引用）**

1. **文档路由表落后**：`docs/ARCHITECTURE.md` 列 5 条路由，代码注册 8 条（`test/host-routes.mjs:98` 断言 8）。涉及 `v2/runs`、`start`、`v2/start`。
2. **「向导是 mock」已过期**：`docs/ARCHITECTURE.md:296` 与 `client.js:1295` + `index.js:506` 冲突。
3. **轮询接口描述过期**：`docs/ARCHITECTURE.md:286` 说列表轮询 `/v1/runs`，客户端实际先打 `/v2/runs`（`client.js:1486`）。
4. **面板预算文案与实现冲突**：`client.js:1107` 写「最多 90 次子代理调用 / 1 小时」，实现默认 8 小时（`index.js:32`），`docs/DESIGN.md:143` 里还留着 1 小时草案（`totalBudgetMs: 3600000`）。三处不一致，且 1 小时会严重低估真实长任务。
5. **论文引用只在文案层**：`README.md:261` 与 `client.js:1606` 提到 Harness-of-Harness（arXiv:2609.01481），本次审计未对该论文元数据做独立核实，建议在后续「外部依据」审计中单独验证，避免 UI 文案出现无法追溯的「对标」说法。
6. **scripts 只有测试，没有质量闸**：`package.json:36` 串联 6 个 node 测试脚本、`package.json:37` 是静态预览生成；没有 lint / 类型检查 / 覆盖率门槛，也没有 CI 配置可核对（`.github/` 存在但本次未审）。
7. **测试全部使用假子代理**：`test/integration-recursive.mjs` 的 `startActivation` 是手写桩（场景脚本化输出），因此「真实 DSH `startActivation` 的 signal/delivery 行为」没有任何自动化覆盖，只能靠手工验证。

**附 B：复现命令（本文件所有证据均可复跑）**

```powershell
# 1) 单条引用定位（示例：三处）。代码片段含正则元字符，统一用 -SimpleMatch 最稳。
Select-String -Path index.js -Pattern 'ctx.tools.register({' -SimpleMatch
Select-String -Path lib/plan-tree.mjs -Pattern 'export function decideNode' -SimpleMatch
Select-String -Path client.js -Pattern 'timer = setInterval(tick, 2500);' -SimpleMatch

# 1b) 按行号精确取行（与本文行号口径一致；不要用 Get-Content 索引，某些文件会被合并）
$f = 'index.js'; $n = 657
[System.IO.File]::ReadAllLines((Resolve-Path $f))[$n - 1]

# 2) 逐节标题计数（应为 5）
(Select-String -Path docs\audit\evidence-01-05.md -Pattern '^## [1-5]\.').Count

# 3) 每节 path:line 引用数
Select-String -Path docs\audit\evidence-01-05.md -Pattern '`(index\.js|lib/plan-tree\.mjs|client\.js|test/[a-z-]+\.mjs|docs/[A-Z]+\.md|package\.json|README\.md):\d+`'

# 4) 外部链接可达性（示例两条；URL 无空格，直接作为位置参数即可）
Invoke-WebRequest -Uri https://nodejs.org/docs/latest-v20.x/api/http.html -UseBasicParsing | Select-Object StatusCode
Invoke-WebRequest -Uri https://arxiv.org/abs/2303.17651 -UseBasicParsing | Select-Object StatusCode

# 5) 工作区污染检查（应只出现 docs/ 下路径）
git status --porcelain
```

**附 C：外部链接实测结果（2026-11-30，`Invoke-WebRequest`）**

| URL | 状态 |
|---|---|
| https://nodejs.org/docs/latest-v20.x/api/http.html | 200 |
| https://arxiv.org/abs/2308.08155 | 200 |
| https://arxiv.org/abs/2305.04091 | 200 |
| https://en.wikipedia.org/wiki/Hierarchical_task_network | 200 |
| https://arxiv.org/abs/2210.03629 | 200 |
| https://arxiv.org/abs/2308.00352 | 200 |
| https://arxiv.org/abs/2306.05685 | 200 |
| https://en.wikipedia.org/wiki/Test_oracle | 200 |
| https://arxiv.org/abs/2303.17651 | 200 |
| https://arxiv.org/abs/2303.11366 | 200 |
