# AutoHarness 优化路线图（§1–§10：任务入口 / 规划 / 执行 / 验证 / 修复 / 预算与规模 / 状态续跑暂停 / 面板交互 / 数据模型与测试 / 自迭代闭环）

**基线**：`dsh-autoharness` v2.2.1（`package.json:3`），审计基线 git `1f9d204`，审计与核验日期 2026-11-30。
**输入**（本文不重做审计，只做「结论 → 整改动作」的转写；§1–§5 的结论来自 digest，§6–§10 来自 evidence-06-10）：

1. `docs/audit/digest-01-05.md`：步骤 1–5 的现状、61 条证据行、25 个缺口（G1-1…G5-5）、5 组评分；
2. `docs/audit/evidence-06-10.md`：步骤 6–10 的现状、144 条证据行（E6-1…E10-24）、预算 / 状态 / 面板 / 数据 / 自迭代五节的核对注意，以及「预算分片 / 叶子分片 / 载荷分片」等边界落点；本文 §6–§10 的代码证据以它为基础，另补 25 个缺口（G6-1…G10-5）与 10 个评分；
3. `docs/audit/external-refs.md`：23 条外部参考，2026-11-30 逐条 `fetch` 实测 23/23 HTTP 200；本文 §1–§10 每节引用其中的对应条目，合计 23 条唯一 URL；
4. 本次复核：① 对 §1–§5 的 74 个关键 `path:line` 逐行做**包含比对**，72 条原样命中，2 条按实际行文本修正引用口径（`index.js:32` 实为默认超时常量行、`client.js:1606` 实为论文对标文案行）；② §6–§10 新增的 `path:line` 全部做**文件存在 + 行号越界**校验，并抽出关键行逐行回读（`.js` / `.json` / `.md` 参与本文自检正则，`.mjs` 只做文件存在与行号校验）；③ 对文中全部 `path:line` 复核，0 失败。

**评分换算**：审计原文用「高 / 中 / 良 / 一般」，本文按固定规则换算成 1–5 分，**不重新打分**：高 = 4、中 = 3、良 = 4、一般 = 3。5 分保留给「已有机读门禁且无已知缺口」的状态，当前十项均未达到。

**优先级口径**：

| 级别 | 判据 |
|---|---|
| **P0** | 会让**判定结论出错**、**成本失控**、或正确性边界被突破；无人值守运行前必须修 |
| **P1** | 显著影响成功率、可观测性或可运维性；1–2 个迭代内可完成 |
| **P2** | 文档、体验、性能类；可延后且不改变对外契约 |

节级优先级取该节缺口的最高级别；每节内部再逐项给出 P0/P1/P2。

**范围说明**：本文覆盖步骤 1–10。§1–§5（任务入口 → 规划 → 执行 → 验证 → 修复）为第一版正文；§6–§10（预算与规模、状态/续跑/暂停、面板交互、数据模型与测试、自迭代闭环）本次追加，并在 §10 之后给出 §1–§10 的全局 P0/P1/P2 排序与自迭代闭环设计（任务模板 / 指标 / 门禁 / 回归流程）。

---

## 总览

| 节 | 专题 | 完备性 | 合理性 | 节级优先级 | 缺口数 | 整改动作数 | 一句话结论 |
|---|---|---:|---:|:---:|---:|---:|---|
| 1 | 任务入口 | 3/5 | 4/5 | **P1** | 5 | 4 | 三条入口分层正确，但参数在面板入口被降级成文本，输入侧无防护、并发无宿主闸门 |
| 2 | 规划 | 4/5 | 4/5 | **P0** | 5 | 5 | 递归拆解与超限保留是本项目最扎实的部分；验收标准静默截断与预算估算过乐观是系统性风险 |
| 3 | 执行 | 4/5 | 4/5 | **P0** | 5 | 5 | 串行 + caller 交付最易推理且有测试锁定；但预算按 execute 重置，反复 resume 时成本无上限 |
| 4 | 验证 | 3/5 | 3/5 | **P0** | 5 | 5 | 「只认 MAIN_EXIT」的修正是对的，但「无 VERDICT 一律失败」的文档口径与关键词兜底并存，同一输出可翻判 |
| 5 | 修复 | 3/5 | 4/5 | **P1** | 5 | 5 | 3 次 / 2 次闭环结构正确；feedback 被覆盖且无空值回退、verify 契约永不回修 |
| 6 | 预算与规模 | 3/5 | 3/5 | **P1** | 5 | 5 | 停止条件与超限保留清晰；但预算只有「次数」一个维度、无用量可见性，容量估算固定 /2 偏乐观 |
| 7 | 状态、续跑与暂停 | 4/5 | 3/5 | **P0** | 5 | 5 | 持久化与暂停语义完整且有测试；但同一 run 无租约，并发续跑会双执行，落盘也非原子 |
| 8 | 面板与交互 | 3/5 | 4/5 | **P2** | 5 | 5 | 三态、控制与可访问性扎实；partial 在列表/首页被算成完成，预算文案与真实超时冲突 |
| 9 | 数据模型与测试 | 3/5 | 4/5 | **P1** | 5 | 5 | 纯逻辑层可测性优秀、474 例全绿；但数据模型无 schema、集成测试用假 activation、无真实契约与规模基线 |
| 10 | 自迭代闭环 | 2/5 | 3/5 | **P1** | 5 | 5 | 环内 3 次闭环正确；但任务模板、指标、门禁、回归任务集都缺，自迭代尚不可度量 |

---

## 1. 任务入口

### 1.1 现状

- **三条入口收敛到同一个工具调用点**，UI 不直接启动子代理：① 对话内调用 `autoharness_run`（参数 `task` / `type` / `acceptance` / `cwd` / `resume`，无 `required`，改用 `anyOf` 要求 task 或 resume 至少给一个）；② 面板「新建任务」五步向导 `POST /autoharness/api/v2/start`，宿主 `startHandler` 校验 `task` 非空后取当前会话 agent，用 `agent.followup` 注入一条「请直接调用 autoharness_run」的用户消息，执行仍由 agent 发起；③ 续跑从 `globalThis` store 取回 run，重置 `status` / `phase` / `error` / `pauseRequested`，若死在规划中途（`planningComplete === false`）则丢弃半棵树重新规划。
- **观测面**：`GET /autoharness/api/state` 返回 run 全量状态（无 run 时 200 `{status:"idle"}`、未知 run 404）；客户端每 2.5 s 轮询选中 run，列表先打 `/v2/runs` 再回退 `/v1/runs`；`cwd` 在 execute 入口 `trim()` 后落库，续跑沿用 run 上记录的值。
- **参数在面板入口被降级成文本**：`/start` 只把 `type` / `acceptance` / `cwd` 拼进注入消息的正文（`index.js:526`–`index.js:528`），不做结构校验；真正的 `type` / `cwd` 由 agent 随后的工具调用决定，面板提交的值可能根本没生效。
- **8 条 web 路由**实际注册（state、v1/runs、v2/runs、delete、pause、resume、start、v2/start），由 `test/host-routes.mjs:98` 断言；`docs/ARCHITECTURE.md` 的路由表只列 5 条，向导还被写成「mock」。

### 1.2 代码证据

| 位置 | 行内容（关键片段，已复核） | 说明 |
|---|---|---|
| `index.js:657` | `ctx.tools.register({` | 工具注册唯一入口 |
| `index.js:665` | `type: { type: "string", description: "任务类型：code/doc/research/data/design/manual" }` | 六个枚举只写在 description，schema 无 `enum` |
| `index.js:671` | `anyOf: [{ required: ["task"] }, { required: ["resume"] }]` | task / resume 二选一 |
| `index.js:506` | `function startHandler(req, res) {` | 面板提交 → 宿主注入 |
| `index.js:518` | `if (!task) return json(res, 400, { error: "task 不能为空" });` | 只校验 task |
| `index.js:526` | `if (d.type) lines.push("类型：" + d.type);` | type 只进文本，不结构化 |
| `index.js:530` | `agent.followup({` | 注入消息，由 agent 调工具 |
| `index.js:779` | `var taskCwd = typeof args.cwd === "string" && args.cwd.trim() ? …` | cwd 只 `trim()`，不校验存在性/绝对化 |
| `index.js:736` | `if (state.tree && state.planningComplete === false) {` | 半棵树丢弃、重新规划 |
| `index.js:408` | `path: "/autoharness/api/state",` | 状态路由 |
| `client.js:1236` | `var inflightRef = React.useRef(false);` | 防重复提交只在客户端 |
| `client.js:1295` | `fetch("/autoharness/api/v2/start", {` | 向导提交入口 |
| `client.js:1450` | `timer = setInterval(tick, 2500);` | 选中 run 的 2.5 s 轮询 |
| `client.js:1486` | `load("/autoharness/api/v2/runs")` | 列表 v2 优先、v1 回退 |
| `test/host-routes.mjs:98` | `routes.size === 8` | 8 条路由被测试锁定 |
| `docs/ARCHITECTURE.md:264` | 路由表首行 `GET /autoharness/api/state` | 表只列 5 条 |
| `docs/ARCHITECTURE.md:285` | `run), and /v1/runs every 4 s for the list` | 与 2.5 s + `/v2/runs` 冲突 |
| `docs/ARCHITECTURE.md:296` | `wizard … is a UI preview with mock data` | 与实现冲突 |

### 1.3 外部参考

- [AutoGen: Enabling Next-Gen LLM Applications via Multi-Agent Conversation](https://arxiv.org/abs/2308.08155) — Wu et al., 2023, arXiv:2308.08155。AutoGen 用可定制的 conversable agents 与对话模式编排多 agent，把「谁协调、谁执行」显式分层。本项目「面板只把意图转成会话消息、由会话 agent 调工具」与之同属「编排层不直接持有执行权」的设计，可作为入口分层的对照：分层的收益是上下文正确，代价就是参数要在层间显式传结构，而不是塞进自然语言。
- [HTTP | Node.js v20 Documentation](https://nodejs.org/docs/latest-v20.x/api/http.html) — Node.js 官方文档。8 条路由全部是裸 `node:http` handler（`writeHead` / `req.on("data")` / `res.end`），方法校验、请求体解析、错误状态码与 keep-alive 行为都应按该文档的原生语义核对；`test/host-routes.mjs` 对 400/404/405/409 的断言以此为基准。

### 1.4 完备性：3/5

审计原文「中」= 3 分。三条入口都有测试或明确错误码（`/start` 的 400/405/409 由 `test/host-routes.mjs` 覆盖），状态机集中在 `execute()` 一处，`idle` / 404 / 半树重规划等边界写进文档；扣分项是输入侧防护与并发约束：`type` 不做枚举校验、`cwd` 不做存在性校验、同一会话可同时跑多个 run，每个 run 各持一份独立预算。

### 1.5 合理性：4/5

审计原文「良」= 4 分。「UI 不直接起子代理、而是把意图交回会话 agent」是正确的架构选择：子代理必须挂在有 `exec.agent` 的上下文上（`index.js:4` 注释），否则只能退化成进程内假执行；`cwd` 落库且续跑沿用，说明作者修过「续跑丢工作目录」的真实缺陷。扣 1 分在**参数语义在两条入口之间不一致**：工具侧有结构化 `type` / `cwd`，面板侧却把它们降级成自然语言（`index.js:526`），同一份意图经不同入口会得到不同的解析确定性。

### 1.6 缺口

| 编号 | 缺口 | 证据 | 后果 | 优先级 |
|---|---|---|---|---|
| G1-1 | type 无枚举校验 | `index.js:665`、`index.js:1003` 的 `VERIFY_STRATEGY[state.type] \|\| VERIFY_STRATEGY.code` | 写成 `"codes"` 会静默套上 code 评分表（`index.js:230` 的 `hard\|命令真实执行`），doc/data 类任务可能 3 次全败且看不到原因 | P1 |
| G1-2 | cwd 未校验 | `index.js:779` | 目录不存在也不报错，子代理在错误目录启动、可能把产物写到错误位置，失败暴露到 executor 阶段 | P1 |
| G1-3 | 文档漂移（路由表） | `docs/ARCHITECTURE.md:264` 起 5 行 vs `test/host-routes.mjs:98` 的 8 条 | 按文档实现客户端会漏掉 `v2/runs` / `start` / `v2/start` | P2 |
| G1-4 | 向导描述过期 | `docs/ARCHITECTURE.md:296` vs `client.js:1295` + `index.js:506` | 使用者以为向导不触发真实执行，绕过唯一正确入口 | P1 |
| G1-5 | 并发/去重只在客户端 | `client.js:1236` 的 `inflightRef`、`index.js:506` 无去重 | 多标签页/多面板同时提交会注入多条 followup，产生并发 run，各自持 90 次预算 | P2 |

### 1.7 优化方案

**A1（G1-1，P1）`type` 两侧收紧：schema 加 `enum`，宿主做白名单**
- 落点：`index.js:665` 加 `enum: ["code","doc","research","data","design","manual"]`；`index.js:506`–`index.js:518` 解析 `d.type`，非法值返回 `400 {error:"unknown type", allowed:[...]}`。
- 保留 `index.js:1003` 的兜底作为最后防线，但正常路径不再静默；兜底命中时补 `addWarning("type-fallback", …)`（复用 `index.js:274`）。
- 验收：`test/host-routes.mjs` 增 3 个用例（合法 / 非法 / 缺省）；工具 schema 快照断言含 `enum`。

**A2（G1-2，P1）`cwd` 在规划前解析并校验**
- 落点：`index.js:779` 改为 `path.resolve()` → `fs.realpathSync.native()` → `statSync().isDirectory()`；失败抛 `AH_BAD_CWD`（带原始值与解析值），在 `planTree`（`index.js:872`）之前抛出，子代理一次都不起。
- 把解析后的绝对路径写回 `state.cwd`，`/start` 侧（`index.js:528`）同样先校验再拼消息。
- 验收：`test/integration-recursive.mjs` 增用例「不存在的 cwd → 0 次 spawn 且 run 记 error」。

**A3（G1-5，P2）宿主侧单飞**
- 落点：模块级 `Map<agentId, runId>`；`execute()` 与 `startHandler` 在 `state.status ∈ {planning, executing}` 时返回 `409 {error:"run active", runId}`，除非显式 `force:true`。
- 不做速率限制（无状态、无外部依赖），只解决「同一会话并发 run」这一确定性问题。
- 验收：`test/host-routes.mjs` 增「第二次 start 在同会话活跃 run 时返回 409」。

**A4（G1-3 / G1-4，P1）文档与实现同源**
- 落点：`docs/ARCHITECTURE.md` 改写路由表（8 条）、删除 `docs/ARCHITECTURE.md:296` 的 mock 句、把 `docs/ARCHITECTURE.md:285` 的「`/v1/runs` every 4 s」改为「`/v2/runs` every 2.5 s」、更新 `docs/ARCHITECTURE.md:13` 的 ASCII 路由行。
- 新增 `test/docs-drift.mjs`：从 `index.js` 抽取 `webServer.register` 的 `path:` 字面量集合，与 `docs/ARCHITECTURE.md` 路由表里的路径集合比对，不相等即失败。
- 验收：`package.json:36` 的 `test` 串末尾追加该脚本；故意删一行文档表格可让测试变红。

### 1.8 预期收益

- **type 错误从「3 次必败」变成「0 次子代理调用即 400」**：当前错误 type 会静默套 code rubric，最坏烧掉 planner + 3×executor + 3×verifier ≈ 7–8 次调用才以 fail 收场；校验后为 0 次。
- **cwd 错误前移到规划前**：现在要到 executor 阶段才暴露，且可能在错误目录产出文件；改后单 run 的损失从「最多 90 次调用 + 错位产物」降到 0 次调用。
- **并发闸门**：同一会话的活跃 run 从「无上限」收敛为 1，会话级成本从「N × 90」变成「≤ 90」。
- **文档同步可回归**：路由表 / 向导描述 / 轮询接口三处漂移由 `test/docs-drift.mjs` 锁死，当前为 0 条自动检查。

### 1.9 优先级：P1

**节级优先级：P1。** 这一节的缺口没有一条会独自把结论判错，但每一项都是「便宜且能立刻止损」的防线（A1 / A2 各 < 50 行），且 A1 / A2 的失败模式都会以「浪费一整轮预算」的形式放大到 §2–§5。排在 P0 三件（§2 B1、§3 C1、§4 D1）之后、其余 P1 之前，与 A4 的文档同步同批交付，避免文档再次落后。

---

## 2. 规划

### 2.1 现状

- 规划契约是「一次 planner 调用只回答一个问题：这个节点是否已经小到能一次执行 + 验证」，二选一：`{leaf:true, goal, verify}` 或 `{leaf:false, children:[…]}`。
- 纯逻辑层 `lib/plan-tree.mjs` 零 DSH 依赖：`parseNodePlan` 剥离 json 代码围栏后按括号配平找 JSON，再 `normalizePlanValue` 做别名归一；`decideNode` 决定「继续拆 / 当叶子」——planner 判叶子、无子项、深度到限、规划预算到限，四种情况一律当叶子；`buildChildren` 生成路径式 id、叶子缺 `verify` 补 `DEFAULT_VERIFY`、**不截断数量**；`grow` 命中深度/预算/叶子粗上限即 `makeLeaf` 并 emit `limit`，子项 `>8` 时 emit `warning` 但全部保留。
- 宿主层：`MAX_CALLS=90`、`PLAN_BUDGET=36`（40%）、`MAX_LEAVES=27`；`onStep` 把 `call/split/leaf/limit/leafcap/warning/wrap` 变成 `steps` 与 `warnings`；规划结束后 `applyFinalLeafCap` 按实际 `planCalls` 重算上限 `max(1, floor((90-planCalls)/2))`，超出的叶子标 `overCap` + `pending`；续跑不重新规划。
- planner prompt 把 `task` 截到 1500 字符、`acceptance` 截到 600 字符，**截断不产生任何 warning**。

### 2.2 代码证据

| 位置 | 行内容（关键片段，已复核） | 说明 |
|---|---|---|
| `index.js:56` | `var MAX_CALLS = 90;` | 总调用预算（模块级常量） |
| `index.js:58` | `var PLAN_BUDGET = Math.floor(MAX_CALLS * 0.4);` | 规划预算 40% |
| `index.js:59` | `var MAX_LEAVES = Math.floor((MAX_CALLS - PLAN_BUDGET) / 2);` | 规划期粗上限 |
| `index.js:329` | `var cap = Math.max(1, Math.floor((MAX_CALLS - planCalls) / 2));` | 最终上限按实际调用重算，除数固定 2 |
| `index.js:850` | `"【整体任务】" + truncate(state.task, 1500),` | 任务静默截断 |
| `index.js:852` | `"【整体验收】" + truncate(state.acceptance \|\| …, 600),` | 验收标准静默截断 |
| `index.js:128` | `function truncate(s, n) {` | 只保留前 n 字符，无告警 |
| `index.js:872` | `state.tree = await planTree({` | 宿主调用规划入口 |
| `lib/plan-tree.mjs:173` | `export function parseNodePlan(text) {` | planner 输出解析入口 |
| `lib/plan-tree.mjs:187` | `export function decideNode(node, parsed, ctx) {` | 拆 / 叶判定；`parsed` 为 `null` 时当叶子 |
| `lib/plan-tree.mjs:226` | `export function buildChildren(parent, kids) {` | 路径式 id、默认 verify、不截断 |
| `lib/plan-tree.mjs:246` | `overCap: false,` | planner 不能注入 overCap |
| `lib/plan-tree.mjs:554` | `function makeLeaf(node, parsed) {` | 深度/预算/上限耗尽时走这里 |
| `lib/plan-tree.mjs:567` | `async function grow(node, depth) {` | 递归拆解主体 |
| `lib/plan-tree.mjs:610` | `if (kids.length > 8) emit({ event: "warning", node: node, count: kids.length });` | >8 子项告警但保留 |
| `lib/plan-tree.mjs:645` | `event: "leafcap",` | 叶子超粗上限时 emit |
| `lib/plan-tree.mjs:654` | `root.planCalls = planCalls;` | 实际调用数回传宿主 |
| `test/plan-tree.mjs:264` | `eq("planTree: planner 调 1 次", spawn.calls.length, 1);` | 叶子直收不额外调 planner |
| `docs/ARCHITECTURE.md:139` | `if depth >= 5 or planCalls >= 36 or leafCount >= maxLeaves:` | 停止条件伪码（与实现一致） |

### 2.3 外部参考

- [An Overview of Hierarchical Task Network Planning](https://arxiv.org/abs/1403.7426) — Georgievski & Aiello, 2014, arXiv:1403.7426。该综述系统梳理 HTN 的形式模型、搜索空间与规划器比较：高层任务通过 method 逐步分解到原子动作。`decideNode` 可视为「method 是否适用」换成 LLM 判断、「原子动作」换成「verify 可执行」，是评估拆解契约是否完整的经典坐标。
- [Plan-and-Solve Prompting: Improving Zero-Shot Chain-of-Thought Reasoning by Large Language Models](https://arxiv.org/abs/2305.04091) — Wang et al., 2023, arXiv:2305.04091。先制定计划、再把整体任务切成子任务并逐个执行；正是「planner 一次只回答当前节点该不该拆」的同源思想，也解释了为何系统提示要求上下文最小化。
- [ADaPT: As-Needed Decomposition and Planning with Language Models](https://arxiv.org/abs/2311.05772) — Prasad et al., 2023, arXiv:2311.05772。ADaPT 在 LLM 无法执行某子任务时才递归分解，按复杂度与执行器能力自适应。本项目当前是「先拆完再执行、失败只重试不重拆」（对应 G5-3），该文是「验证失败后回到分解层」的直接参照。

### 2.4 完备性：4/5

审计原文「高」= 4 分。停止条件（深度 / 规划预算 / 叶子上限）、超限不丢内容（`overCap` + `pending` + 告警）、不截断子项、id 确定性与唯一性、旧格式迁移、幂等规范化全部有对应测试（`test/plan-tree.mjs`）；最终上限按实际调用重算，修掉了「粗上限 27 挡住 28 叶」的问题。扣分项是不可解析输出无告警、关键上限不可配置。

### 2.5 合理性：4/5

审计原文「良」= 4 分。「planner 一次一个 JSON 问题」比「一次性出全树」更稳，也天然支持中途落盘；把 `overCap` 写入权收在宿主（`lib/plan-tree.mjs:246`）是必要的防注入设计。扣 1 分在**预算估算的数学**：`(90 - planCalls) / 2` 假设「每叶子 2 次调用」，而最坏是 3 executor + 3 verifier + 2 reflector = 8 次（见 §5），估算偏乐观，约 4 倍。

### 2.6 缺口

| 编号 | 缺口 | 证据 | 后果 | 优先级 |
|---|---|---|---|---|
| G2-4 | 验收标准静默截断 | `index.js:850`–`index.js:852`、`index.js:128` | 600 字符后的验收约束对 planner 完全不可见，planner 据此产出 `leaf.verify`，verifier 又只按 `leaf.verify` 判定 → 任务可能在「残缺契约」上被判 done | **P0** |
| G2-1 | 不可解析输出无告警 | `lib/plan-tree.mjs:193` 的 `!parsed` 分支 | planner 违反契约时静默当叶子，用户只看到「没拆」，看不到「输出不合契约」 | P1 |
| G2-2 | 关键上限不可配置 | `index.js:56`–`index.js:59` | 长任务只能改代码调预算；对比工具超时已支持 config / 配置文件 / 环境变量三级覆盖（`index.js:36`） | P1 |
| G2-3 | 上限估算偏乐观 | `index.js:329` | 最坏 8 次/叶子 vs 假设 2 次，导致「跑到一半预算耗尽」比设计预期更常见 | P1 |
| G2-5 | 深度到限把大节点伪装成叶子 | `lib/plan-tree.mjs:554`（`makeLeaf(node, null)`） | `goal` 本身不可一次执行时，仍作为叶子交给 §3，失败只重试不重拆 | P2 |

### 2.7 优化方案

**B1（G2-4，P0）验收标准：不静默截断、且首尾双保**
- 落点：`index.js:852` 改「头部 + 尾部」窗口（如头 400 + 尾 200，中间插 `…（省略 N 字）`）；`index.js:850` 同理但尾部保留验收相关句（含「必须 / 不得 / 至少 / 全部」的行优先）。
- 截断发生时 `addWarning("prompt-truncated", …)`（`index.js:274`），把原长与省略字数写进 `warnings` 与 planner step 的 detail。
- `state.acceptance` 保持原文不截断，作为 run 级事实源；planner prompt 明确要求 `verify` **逐字保留**验收里的硬约束，不得改写。
- 验收：`test/plan-tree.mjs` 增用例「acceptance 长 2000 字符 → 输出含尾句且 warnings 命中 `prompt-truncated`」；`test/integration-recursive.mjs` 断言 verifier prompt 里的 `leaf.verify` 含验收尾句。

**B2（G2-1，P1）`parse-error` 可观测**
- 落点：`lib/plan-tree.mjs:193`（`!parsed` 直接返回 `{kind:"leaf"}`）改为携带 `reason:"parse-error"`；`grow` 在 `lib/plan-tree.mjs:592` 解析之后 emit `{event:"parse-error", node, raw: text.slice(0,200)}`，`decideNode` 仍当叶子。
- 宿主 `onStep` 把新事件映射为 `addWarning("parse-error", …)` + 一条 planner step；面板计划树对该叶子加标记。
- 验收：`test/plan-tree.mjs` 增「planner 返回非 JSON → 叶子化 + 1 条 parse-error 事件」。

**B3（G2-2，P1）预算与深度可配置（沿用超时的三级覆盖模式）**
- 落点：新增 `resolveBudgetLimits(config, env)`，优先级 `config > ~/.dsh/autoharness-config.json > AH_MAX_CALLS / AH_MAX_DEPTH / AH_PLAN_BUDGET > 默认`，直接复用 `index.js:36` 的 `resolveToolTimeoutMs` 写法；在 `index.js:56`–`index.js:59` 改由该函数产出，并钳制 `calls ∈ [20, 600]`、`depth ∈ [2, 8]`、`planBudget ≤ 0.5 × calls`。
- 把结果同时传给 `planTree`（`index.js:872`）与 `applyFinalLeafCap`（`index.js:329`），避免两处各读常量。
- 验收：`test/host-routes.mjs`（已有 `resolveToolTimeoutMs` 用例，`test/host-routes.mjs:100`）同风格增 3 条：env 生效、非法值回默认、钳制生效。

**B4（G2-3，P1）叶子上限改为「实测每叶成本」**
- 落点：`index.js:329` 的除数从固定 2 改为 `divisor = clamp(ewmaCallsPerLeaf, 2, 8)`；`ewmaCallsPerLeaf` 在每个叶子结束时用 `budgetUsedAtLeafEnd - budgetUsedAtLeafStart` 更新（`index.js:1000` 前后各取一次），首轮先验取 3（code 类偏保守）。
- 把 `divisor`、`ewma`、`cap` 写进 `state.costModel`，面板「最终叶子上限」step（`index.js:962`–`index.js:966`）显示除数来源。
- 验收：`test/integration-recursive.mjs` 增「3 叶各重试 2 次 → ewma 上升，cap 下降，超出叶子标 overCap 而非中途 budget 耗尽」。

**B5（G2-5，P2）深度到限的叶子要标记「契约可疑」**
- 落点：`lib/plan-tree.mjs:568`–`lib/plan-tree.mjs:571`，深度耗尽时 `makeLeaf(node, null)` 后若 `node.goal` 里没有可执行命令/可核对产物迹象，标 `leaf.weakContract = true` 并 emit `depth-leaf-weak`。
- 该标记交给 §4 的契约 lint（D5）与面板展示，不改变执行流程。
- 验收：`test/plan-tree.mjs` 增「depth=1 时大节点被标 weakContract」。

### 2.8 预期收益

- **验收标准不再被截断偷走**：600 字符后的约束从「100% 丢失」变为「首尾必保 + 显式 warning」；planner 与用户看到同一份验收，verifier 的判定基准不再天然残缺。
- **planner 违例可见**：`parse-error` 从 0 条观测变为 100% 可见（warning + step + 叶子标记），可直接统计「planner 契约遵守率」。
- **预算可按项目调**：`MAX_CALLS` / `MAX_DEPTH` / `PLAN_BUDGET` 从「只能改代码」变为三级覆盖 + 钳制，长项目不再被迫 fork。
- **上限诚实**：`planCalls = 1` 时最终上限从 `floor(89/2) = 44` 调整为 `floor(89/3) = 29`（code 先验），把「跑到一半 budget 耗尽」提前成「规划期 overCap + warning」，让「承诺的叶子数」与「付得起的能力」对齐。

### 2.9 优先级：P0

**节级优先级：P0。** B1 是本项目唯一会**在无人察觉的情况下改变判定基准**的缺口：截断发生在 planner 侧，而 verifier 只认 `leaf.verify`，两端看到的契约不同时，系统仍会给出 `done`。它和 §4 D1（判定口径）构成同一类风险的两端——一个是「契约被削」，一个是「判定被兜底」——必须在任何 P1 之前修完。B2–B4 是同节的高杠杆配套，随第二批交付。

---

## 3. 执行

### 3.1 现状

- **`spawn` 是唯一出口**：planner / executor / verifier / reflector 都经 `startActivation({provider:"spawn", delivery:"caller", parent, signal, cwd})` 起全新子代理并 `await act.result`；`delivery:"caller"` 让循环自己持有 await，不依赖父 agent 完成通知。
- **预算**：`spawn` 入口先查 `budget >= MAX_CALLS`，超了抛 `AH_BUDGET`；计数器 `budget` 是 `execute` 的**局部变量**，因此预算按「每次 execute（含 resume）」重置，而非整 run 累计。
- **`executeNode`**：`done` 直接返回（续跑跳过完成子树）；叶子若 `overCap && pending` 本轮跳过；分支先置 `running`，按数组顺序逐个 `await executeNode(child)`，每个子节点前后各查一次暂停，最后 `node.status = rollup(node)`。
- **暂停**：`POST /pause` 只置 `pauseRequested`；循环在 `runIncrement` 开头、`executeNode` 开头、每个子节点前后调 `checkPaused()`，命中抛 `AH_PAUSED`，顶层 catch 把未完成节点退回 `pending`、保留 `done` / `fail`、run 记 `paused`。
- **收口**：`state.status = tree.status === "done" ? "done" : "partial"`；预算耗尽时 `settleAfterBudget` 把没跑到的叶子标 `pending` 并重新上卷。
- **角色无差异**：四个角色共用同一份 `startActivation` 选项，区别只有 `label` / `name` / `prompt`。

### 3.2 代码证据

| 位置 | 行内容（关键片段，已复核） | 说明 |
|---|---|---|
| `index.js:778` | `var budget = 0;` | 预算是 execute 局部变量 |
| `index.js:781` | `async function spawn(role, prompt) {` | 子代理唯一出口 |
| `index.js:782` | `if (budget >= MAX_CALLS) {` | 90 次调用闸门 |
| `index.js:789` | `var act = await subagents.startActivation({` | 唯一 startActivation 调用点 |
| `index.js:791` | `label: role,` | 角色只体现在 label |
| `index.js:796` | `delivery: "caller",` | 循环自己 await 子代理 |
| `index.js:797` | `cwd: taskCwd,` | cwd 透传 |
| `index.js:804` | `function checkPaused() {` | 暂停检查（叶子边界） |
| `index.js:1065` | `async function executeNode(node) {` | 递归执行入口 |
| `index.js:1068` | `if (node.status === "done") return true;` | 续跑跳过已完成子树 |
| `index.js:1071` | `if (node.overCap && node.status === "pending") return false;` | 超限叶子本轮不执行 |
| `index.js:1095` | `await executeNode(state.tree);` | 严格串行根调用 |
| `index.js:1100` | `settleAfterBudget(state.tree);` | 预算耗尽时保 pending |
| `index.js:1141` | `state.status = state.tree.status === "done" ? "done" : "partial";` | run 级只有 done/partial |
| `lib/plan-tree.mjs:258` | `export function rollup(node) {` | 分支状态上卷 |
| `index.js:32` | `var DEFAULT_TOOL_TIMEOUT_MS = 8 * 60 * 60 * 1000;` | 单次工具超时默认 8 小时 |
| `test/integration-recursive.mjs:618` | `eq("场景8: 暂停后下一个叶子没有开始", execCalls.join(","), "P1");` | 暂停粒度被测试锁定 |
| `test/integration-recursive.mjs:108` | `async startActivation(opts) {` | 测试用手写桩，非真实 DSH 运行时 |
| `docs/ARCHITECTURE.md:178` | `run.status = root.status === "done" ? "done" : "partial"` | 文档与实现一致 |
| `README.md:182` | `Planning and execution share a budget of 90 subagent calls` | 易被读成「整 run 累计」 |

### 3.3 外部参考

- [ReAct: Synergizing Reasoning and Acting in Language Models](https://arxiv.org/abs/2210.03629) — Yao et al., 2022, arXiv:2210.03629。「一次动作 + 一次观察」的交错结构，与「executor 实现 → verifier 观察 → 决定下一步」对应；也解释了为什么把每步结果写进 `steps`（可审计的观察记录）是这个系统的基础设施。
- [An LLM Compiler for Parallel Function Calling](https://arxiv.org/abs/2312.04511) — Kim et al., 2023, arXiv:2312.04511。LLMCompiler 由 Function Calling Planner、Task Fetching Unit 与并行 Executor 组成，把可并行的调用一起调度，论文报告相对 ReAct 最高 3.7× 延迟下降、6.7× 成本节省。本项目兄弟分支严格串行（G3-3），该文是「哪些叶子可并行、依赖如何表达」的直接参照——注意其收益前提是依赖图显式，而不是把串行循环换成 `Promise.all`。

### 3.4 完备性：4/5

审计原文「高」= 4 分。执行路径每个分支都有测试：串行顺序、兄弟失败不阻塞、rollup → run 状态、预算耗尽、超限跳过、暂停语义、续跑跳过 done、旧格式迁移、半树重规划（`test/integration-recursive.mjs` 场景 1–8）；暂停粒度「一片叶子跑完才停」被文档写成设计取舍而非 bug。扣分项：没有角色 profile 的测试、没有 per-call 超时、没有累计成本字段。

### 3.5 合理性：4/5

审计原文「良」= 4 分。严格串行 + `delivery:"caller"` 是最容易推理的实现，也避免并发写 `steps` / `warnings` 的竞态；每个叶子和分支后落盘，崩溃最多丢一个叶子。扣分项在成本模型：预算是 execute 局部变量（`index.js:778`），`resume` 会重置成新的 90 次，而 README 的措辞（`README.md:182`）容易被读成整 run 累计；反复 resume 的 run 没有累计调用数、耗时、token 的任何落库字段。

### 3.6 缺口

| 编号 | 缺口 | 证据 | 后果 | 优先级 |
|---|---|---|---|---|
| G3-4 | 总成本无上限 | `index.js:778`、`index.js:782`、`README.md:182` | N 次 resume = N × 90 次调用；无人值守时长任务无法止损，也没有累计用量可审计 | **P0** |
| G3-1 | 角色无隔离 | `index.js:789`–`index.js:798` | verifier 与 executor 权限相同，「独立验证」只体现在新起一个子代理；verifier 原理上可以改产物 | P1 |
| G3-2 | 子代理无单次超时 | `index.js:795` 只透传 `exec.signal` | 卡住的 planner/executor 一路耗到 8 小时工具超时（`index.js:32`），无 watchdog、无「卡在哪个角色」字段 | P1 |
| G3-5 | 预算记账粒度粗 | `index.js:782` 以「一次 spawn」为单位 | 一次 verifier 可能读几十个文件，token 成本远高于一次 planner JSON，用调用次数近似成本在重验证场景严重失真 | P1 |
| G3-3 | 无并发 | `index.js:1095` 串行根调用 | 独立产物的兄弟分支本可并行，大型项目只能靠时间硬扛（已知设计取舍，但文档没写成成本提醒） | P2 |

### 3.7 优化方案

**C1（G3-4，P0）run 级成本账本 + 硬上限**
- 落点：`spawn`（`index.js:781`–`index.js:800`）维护 `state.usage = {calls, byRole:{planner,executor,verifier,reflector}, attempts, elapsedMs, resumes}`，每次 spawn 自增并随 `saveRuns()` 落库；预算判断从局部 `budget`（`index.js:778`）改为「`state.usage.calls >= maxRunCalls`」，`maxRunCalls` 默认仍 90、可配（与 B3 同一条 resolver）。
- `resume` 只清 `pauseRequested` / `status`，**不清 usage**；新增 `state.usage.resumes`，面板显示「第 N 次续跑，累计 M 次调用」。
- 命中上限时 `AH_BUDGET` + `addWarning("budget-exhausted", …)` + 现有 `settleAfterBudget`（`index.js:1100`），并写一条 `usage` step。
- 验收：`test/integration-recursive.mjs` 增「run 跑 60 次后 resume，再跑 30 次即命中上限（而不是再给 90）」。

**C2（G3-1，P1）按角色的 profile**
- 落点：定义 `ROLE_PROFILES = {planner:{timeoutMs, model?}, executor:{…}, verifier:{readOnly:true}, reflector:{…}}`，在 `index.js:789` 的 options 里按 `role` 取；若 `startActivation` 支持工具白名单就直接传，不支持则退化为「verifier 前后对 `cwd` 做产物摘要（文件名 + size + mtimeMs 的哈希）并写入 `step.artifactDigest`」，只作为审计证据，**不宣称强制只读**。
- 验收：`test/integration-recursive.mjs` 增「verifier step 带 artifactDigest，且执行前后不一致时 warning `artifact-changed`」。

**C3（G3-2，P1）单次调用超时 + 卡点可见**
- 落点：`index.js:799` 的 `return await act.result` 外层加 `Promise.race` 与角色超时（planner 2 min / verifier 15 min / executor 30 min / reflector 5 min，可配），并用 `AbortController` 与 `exec.signal` 合并；超时时写 `step.status:"timeout"`，verifier 超时按 FAIL 处理、executor 超时按重试处理。
- 新增 `state.currentRole` 与 `state.currentSince`（在 spawn 处赋值、返回时清空），面板显示「卡在 verifier 已 6 分 12 秒」。
- 验收：`test/integration-recursive.mjs` 的假 activation 增「永不 resolve」用例，断言超时时长与 run 状态。

**C4（G3-3，P2）可选兄弟并行（默认关）**
- 落点：仅当兄弟叶子都带 `independent: true` 且写路径不重叠时，用并发上限 2 的调度；`steps` 按 `(nodeId, seq)` 排序提交以保证可复现；默认 `parallelSiblings = 1`（保持现有语义）。
- 验收：`test/integration-recursive.mjs` 增「两个独立叶子并行、写路径重叠时不并行」。

**C5（G3-5，P2）记账单位升级，先记账不改策略**
- 落点：`state.usage.byRole` 先按次数记录，同时记录每次 spawn 的 `elapsedMs`；后续若拿到 token 用量再补 `tokens` 字段，让「按角色计价」有数据可依，而不用一次性改预算算法。
- 验收：usage 结构快照断言含 `byRole` 四个键与 `elapsedMs`。

### 3.8 预期收益

- **成本重新有界**：run 的累计调用从「每次 execute 各 90、resume 可无限叠加」变为「整 run ≤ maxRunCalls（默认 90）」，N 次 resume 的上界从 `N × 90` 降到 90；无人值守的止损点从「无」变成「可配置的确定值」。
- **卡死可定位**：从「只能翻 `steps` 最后一条」到「直接读到 `currentRole` + 已等时长」；最坏单次等待从 8 小时（`index.js:32`）压到角色上限（planner 2 min / verifier 15 min）。
- **独立验证有证据**：verifier 的产物摘要把「权限相同、全靠自觉」变成「可审计的前后比对」，篡改会留下可查记录（不承诺强制只读）。
- **并行（默认关）**：在叶子显式独立时最多约 2× 加速；关闭时行为与现在完全一致，不引入不可复现的 `steps` 顺序。

### 3.9 优先级：P0

**节级优先级：P0。** C1 是唯一会把「一次运行的成本」变成不可预测量的缺口：`resume` 重置预算这件事在单机交互式使用下只是小浪费，到了无人值守就是无底洞，而且没有任何落库字段能事后复盘。它与 §2 B1、§4 D1 同批修，因为三者都要求「run 级事实源」——B1 要原文 acceptance、D1 要统一判定、C1 要累计用量。C2 / C3 / C5 紧随其后，C4 最后。

---

## 4. 验证

### 4.1 现状

- **策略**：`VERIFY_STRATEGY` 按六类任务给不同 guide（code 要真跑命令、research 只抽查 1–2 个来源、manual 要求尽力判定并标注不确定点）。
- **评分表**：`VERIFY_RUBRIC` 给每类 3–4 条带权重判据，`hard|` 表示不通过直接 FAIL；code 的两条硬性项是「命令真实执行」与「exit code 为 0」。
- **prompt 约束**：verifier 第一行必须 `VERDICT: PASS|FAIL`，第二行起逐项列证据；code 类型另需单独一行 `MAIN_EXIT: <退出码>`，并明确「反例/负向测试的 exit 1 只写进理由，不要写进 MAIN_EXIT」。
- **结论解析**：`judgeVerdict` 优先读 `VERDICT:` 行（也认「判定/结论/结果：PASS」），没有则用**末 300 字符**关键词兜底；code 类型只认单独声明的 `MAIN_EXIT`，非 0 强制改判 FAIL。
- **回归**：`test/verdict.mjs` 用 11 个用例锁定口径，最关键的是「PASS + 负向测试 exit 1 不再误判」——从「全文扫 exit code」旧实现修过来的真实回归。

### 4.2 代码证据

| 位置 | 行内容（关键片段，已复核） | 说明 |
|---|---|---|
| `index.js:136` | `export function judgeVerdict(vText, type) {` | 结论解析唯一入口 |
| `index.js:140` | `/(?:判定\|结论\|结果)\s*[:：]?\s*(PASS\|FAIL)/i.exec(text);` | 认中文标签 |
| `index.js:145` | `var tail = text.slice(-300);` | 无 VERDICT 时末段关键词兜底 |
| `index.js:150` | `if (type === "code") {` | 只有 code 读退出码 |
| `index.js:153` | `if (me && Number(me[1]) !== 0) passed = false;` | MAIN_EXIT 非 0 强制 FAIL |
| `index.js:194` | `var VERIFY_STRATEGY = {` | 六类任务的验证策略 |
| `index.js:228` | `var VERIFY_RUBRIC = {` | 带 hard / 权重的评分表 |
| `index.js:230` | `"hard\|命令真实执行（把 verify 里的命令实际跑一遍）",` | 硬性项只是 prompt 文本 |
| `index.js:1023` | `"2. 回答必须以 VERDICT: PASS 或 VERDICT: FAIL 开头…"` | 首行格式要求 |
| `index.js:1030` | `"6. 另起一行写 `MAIN_EXIT: <主验证命令的退出码>`…"` | code 类型证据要求 |
| `index.js:1033` | `var vRes = await spawn("verifier", vPrompt.join("\n"));` | 独立 verifier |
| `index.js:1035` | `passed = judgeVerdict(vText, state.type);` | 判定回写循环 |
| `test/verdict.mjs:12` | `const cases = [` | 11 个判定口径用例 |
| `test/verdict.mjs:88` | `const got = judgeVerdict(c.text, c.type);` | 逐用例回归 |
| `client.js:776` | `function failureReasonOf(run, leafId) {` | 失败原因反查 |
| `docs/ARCHITECTURE.md:231` | `A verifier that returns no verdict is treated as a failure.` | 与代码兜底冲突 |

### 4.3 外部参考

- [Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena](https://arxiv.org/abs/2306.05685) — Zheng et al., 2023, arXiv:2306.05685。系统分析 LLM 评判者的位置偏差、冗长偏差、自增强偏差与推理能力限制，并给出缓解方法。本项目「强制 VERDICT 首行 + 逐项评分表 + code 只认 MAIN_EXIT」正是对这类偏差的工程约束；该文也说明为什么不能让 verifier 只写自由文本结论——自由文本的判定必须由宿主按结构解析，而不是按措辞猜。
- [Let's Verify Step by Step](https://arxiv.org/abs/2305.20050) — Lightman et al., 2023, arXiv:2305.20050。在 MATH 上比较结果监督与过程监督，发现按中间步骤给反馈的 process supervision 明显优于只看最终答案。本项目的 rubric 逐项列证据已接近「过程检查」，可作为把 verifier 从「看结论」推进到「逐步核对证据 + 结构化回传」的依据。
- [Large Language Models Cannot Self-Correct Reasoning Yet](https://arxiv.org/abs/2310.01798) — Huang et al., 2023, arXiv:2310.01798。没有外部反馈时，LLM 对推理答案的自我纠错往往无效甚至变差。这支持本项目保留「独立 verifier + 真实命令退出码」的做法，也提示 reflector 的反思不能替代外部证据（对应 G4-1、G5-1）。

### 4.4 完备性：3/5

审计原文「中」= 3 分。六类任务都有 strategy 与 rubric，code 类型有机器可读的 `MAIN_EXIT`，`judgeVerdict` 有 11 条回归，失败原因还能在面板反查到具体叶子。扣分项：doc / research / data / design / manual 五类没有任何机器可核对的硬门槛，全靠 LLM 文本；「命令是否真的执行过」在宿主侧不可证伪；没有对 verifier 输出做结构校验（VERDICT 行是否存在、格式是否合规）。

### 4.5 合理性：3/5

审计原文「一般」= 3 分。「只认 MAIN_EXIT、不扫全文」的修正是正确且必要的（负向测试误杀是这类系统的经典 bug）。扣分在**两套口径并存**：文档说「不返回结论按失败处理」（`docs/ARCHITECTURE.md:231`），代码却在无 VERDICT 时用末 300 字符关键词判 PASS（`index.js:145`），测试还断言「检查完成，全部通过」为 PASS——同一份 verifier 输出可能因末尾措辞不同而 PASS/FAIL 翻转。此外 300 字符窗口对中文否定句并不稳：`FAIL` 分支虽先匹配，但「建议后续通过 CI 补齐」这类句子会被判 PASS。

### 4.6 缺口

| 编号 | 缺口 | 证据 | 后果 | 优先级 |
|---|---|---|---|---|
| G4-2 | 文档与代码口径冲突 | `docs/ARCHITECTURE.md:231` vs `index.js:145`、`test/verdict.mjs` 第 7/8 用例 | 同一输出可翻判；口径不可证伪，回归也无法锁死 | **P0** |
| G4-1 | 硬性项不可强制 | `index.js:230` 仅 prompt 文本；`index.js:789` 角色无隔离 | verifier 完全可以「读代码后声称跑过」，`hard\|命令真实执行` 无法被宿主验证 | P1 |
| G4-3 | 五类任务无硬门槛 | `index.js:150` 只有 code 读 `MAIN_EXIT` | doc 类「结构看起来齐全」就 PASS；research 抽查了哪 1–2 个来源没有记录字段 | P1 |
| G4-5 | verify 契约质量无门禁 | `index.js:1016` 只把 `leaf.verify` 塞给 verifier | planner 写一个不存在的命令，verifier 会连跑 3 次失败，系统不会回头修契约（与 G5-3 配对） | P1 |
| G4-4 | 末段兜底的误判面 | `index.js:145` 之后的关键词匹配 | 中文否定/劝导句会被当 PASS；窗口越短越依赖措辞 | P2 |

### 4.7 优化方案

**D1（G4-2，P0）判定口径合一：无 VERDICT 即 FAIL**
- 落点：`index.js:145` 的末段兜底删除，或移到显式 `lenientVerdict: true` 配置之后（默认关闭）；开启时每次命中都 `addWarning("lenient-verdict", {phrase})` 并把命中短语写进 verifier step。
- 同步 `docs/ARCHITECTURE.md:231`，并把 `test/verdict.mjs` 第 7/8 个用例改为「无 VERDICT → FAIL」；新增 3 条：长文里只有「建议后续通过 CI 补齐」、含「未通过」、只有 `MAIN_EXIT: 0` 而无 VERDICT（code 类仍应 FAIL）。
- 验收：`npm test` 中 `test/verdict.mjs` 全绿，且用例数从 11 增至 ≥15。

**D2（G4-1，P1）结构化执行证据（让 hard 项可验证）**
- 落点：`index.js:1023`–`index.js:1031` 的 verifier 要求增加第 7 条：单独一行 `EVIDENCE_JSON: {"commands":[{"cmd":"…","exit":0,"head":"…"}]}`；宿主在 `index.js:1034` 之后解析，校验 code 类型 `commands.length > 0` 且至少一条 exit 0 的命令覆盖 `leaf.verify` 中的主命令串。
- 不满足 → `passed = false` + `addWarning("missing-evidence", …)`，并把 evidence 存进 verifier step（面板可展开）。这需要 C2 的「verifier 只读 / 产物摘要」配合，否则 verifier 仍可编造 evidence——两者必须同批。
- 验收：`test/verdict.mjs` 或新增 `test/evidence.mjs`：有 evidence → PASS；声称 PASS 但 evidence 缺失 → FAIL；evidence 里 exit 非 0 → FAIL。

**D3（G4-3，P1）非 code 类型的宿主门槛（只做能机器核对的部分）**
- doc：产物存在 + 解析出 `#` / `##` 标题列表 + 无 TODO/占位（当前 rubric 第 3 条的可执行版）。
- data：文件可被解析（JSON/CSV）+ 字段集与 `acceptance` 里的字段名匹配。
- research：要求 `SOURCES_JSON: ["url", …]`，非空且每条能 HTTP 头请求；抽查对象写进 `step.detail`（补齐「抽查了哪几个」的证据字段）。
- design / manual：要求 `UNVERIFIED:` 列表存在（可为空列表但必须出现），强制暴露不确定点。
- 验收：`test/verdict.mjs` 按类型各增 1 条「缺结构化块 → FAIL」。

**D4（G4-4，P2）兜底若保留，改为结构化而非关键词**
- 落点：若 `lenientVerdict` 保留，只接受「单行 `VERDICT:` 变体 + 明确否定词白名单」；禁止整段关键词匹配；命中时把窗口文本前 80 字写进 step。
- 验收：`test/verdict.mjs` 增「建议后续通过 CI 补齐」用例，断言默认 FAIL、lenient 下也 FAIL（该句不含判定标签）。

**D5（G4-5，P1）verify 契约 lint**
- 落点：新增 `lintVerify(leaf, type)`：code 需含可执行命令样式（`^[a-z]` 命令 / 反引号命令 / `npm|node|python|pwsh` 等前缀）；doc/data 需含产物路径样式；否则标 `leaf.verifyQuality = "weak"`。`weak` 的叶子在 planner 阶段要求重写一次（走 §5 E3 的 replan 通道），仍不合格则保留但在面板高亮。
- 验收：`test/plan-tree.mjs` 增「verify 为『看起来没问题』→ weak」；`test/integration-recursive.mjs` 增「weak → 触发 1 次 replan」。

### 4.8 预期收益

- **消除判定翻转**：两套口径合一后，同一份无 VERDICT 的 verifier 输出不可能再因末尾措辞判 PASS；「判定口径」从「代码 + 文档各说一套」变成一个可测函数，回归用例从 11 条扩到 ≥15 条。
- **hard 项从文本变成门禁**：`hard|命令真实执行` 从「prompt 请求」变成「解析器拒绝」——声称 PASS 但 `EVIDENCE_JSON` 缺失或全为非 0 退出码时 100% FAIL。
- **非 code 类型首次拥有机器门槛**：doc / data 各 ≥1 条宿主可核对断言（当前 0 条）；research 的抽查对象从「无记录」变成可追溯的 `SOURCES_JSON`。
- **契约坏掉的叶子提前暴露**：`verifyQuality = weak` 在规划期就能被统计，而不是等 3 次重试全败后才知道验收标准写错了。

### 4.9 优先级：P0

**节级优先级：P0。** D1 是这五节里**唯一直接决定「成功 / 失败」布尔值**的缺口：它不需要任何外部条件就能复现——给一段「无 VERDICT、末尾写着『建议后续通过 CI 补齐』」的 verifier 输出，当前实现判 PASS，而文档承诺 FAIL。任何无人值守的自动执行都不能建立在一个会随措辞翻转的判定上，所以它与 §2 B1、§3 C1 同批，且应最先落地（它的回归基线会影响后续所有验证相关改动）。

---

## 5. 修复

### 5.1 现状

- `runIncrement` 先 `checkPaused()`，`leaf.status = "running"`，进入 `while (!passed && attempts < maxAttempts)`，`maxAttempts = 3`。
- 第 1 次用「完成这个叶子」的初始 prompt；第 2、3 次用「上次验证失败，诊断建议：`<feedback>`，请修复」的 prompt。
- 每次执行后都起一个 verifier，结论进 `steps`（`agent:"verifier"`、`verdict`、截断后的理由）。
- 失败且还有次数时，把 verifier 全文先塞进 `feedback`，再起 `reflector` 分析根因，并用 reflector 的输出**覆盖** `feedback`。
- 循环结束写 `leaf.status = passed ? "done" : "fail"`；失败时补一条「放弃 `<id>`：3 次尝试未通过」的 step；兄弟节点不受影响。
- `test/integration-recursive.mjs` 场景 2 把语义锁死：失败叶子必须验证 3 次、反思 2 次，兄弟照常执行，run 收口 `partial`。
- 失败后**不自动 resume**：`client.js:757` 的注释明确「不触发任何自动 resume / retry，续跑必须由用户手动发起」。

### 5.2 代码证据

| 位置 | 行内容（关键片段，已复核） | 说明 |
|---|---|---|
| `index.js:987` | `var maxAttempts = 3;` | 重试上限硬编码 |
| `index.js:994` | `while (!passed && attempts < maxAttempts) {` | 重试循环 |
| `index.js:999` | `… 诊断建议：" + feedback + "。请修复叶子节点 …` | 失败诊断注入下一次 executor |
| `index.js:1001` | `state.steps.push({ agent: "executor", label: (attempts === 1 ? "执行 " : "修复 ") + leaf.id, …` | 第 2、3 次 label 相同 |
| `index.js:1023` | `"2. 回答必须以 VERDICT: PASS 或 VERDICT: FAIL 开头…"` | 每次重试都重跑同一套 verifier 要求 |
| `index.js:1049` | `if (!passed && attempts < maxAttempts) {` | 只在还有次数时反思 |
| `index.js:1051` | `var rRes = await spawn("reflector", …);` | 反思子代理 |
| `index.js:1052` | `feedback = extractText(rRes && rRes.output);` | 用反思结果**覆盖** feedback，无空值回退 |
| `index.js:1056` | `leaf.status = passed ? "done" : "fail";` | 叶子最终状态 |
| `index.js:1058` | `state.steps.push({ agent: "verifier", label: "放弃 " + leaf.id, …` | 放弃单独记一条 step |
| `client.js:757` | `// 这里只做展示与「复制 runId」，不触发任何自动 resume / retry…` | 有意的安全设计 |
| `client.js:776` | `function failureReasonOf(run, leafId) {` | 面板反查失败原因 |
| `test/integration-recursive.mjs:310` | `eq("场景2: 失败叶子重试 3 次", verifyCalls.filter((x) => x === "P1").length, 3);` | 次数语义被锁定 |
| `test/integration-recursive.mjs:311` | `eq("场景2: 失败叶子反思 2 次", reflectCalls.filter((x) => x === "P1").length, 2);` | 反思次数被锁定 |

### 5.3 外部参考

- [Self-Refine: Iterative Refinement with Self-Feedback](https://arxiv.org/abs/2303.17651) — Madaan et al., 2023, arXiv:2303.17651。同一 LLM 依次充当生成器、反馈者与修订者迭代提升输出；其消融显示**反馈质量比迭代次数更关键**。这正是 G5-1 的论证依据：feedback 被 reflector 覆盖且无空值回退时，第 2、3 次重试吃到的诊断质量可能低于第 1 次，增加次数并不能补偿。
- [Reflexion: Language Agents with Verbal Reinforcement Learning](https://arxiv.org/abs/2303.11366) — Shinn et al., 2023, arXiv:2303.11366。把失败反馈转成语言化反思存入 episodic memory，供后续尝试使用（HumanEval 报告 91% pass@1）。本项目只把反思传给**下一次** executor，不跨叶子、不跨 run 复用；该文是「反思是否应持久化」的参照（对应 G5-1 / G5-5），也提醒：没有外部反馈时反思不能替代证据（见 §4 的 2310.01798）。

### 5.4 完备性：3/5

审计原文「中」= 3 分。闭环结构完整（执行 → 验证 → 反思 → 再执行 → 放弃），失败可观测（steps + 面板 `failureReasonOf`），次数语义被测试锁定（`test/integration-recursive.mjs:310` / `:311`）。扣分项：重试次数不可配、反思无空值回退、重试过程在 steps 里不可区分、失败后只能人工 resume。

### 5.5 合理性：4/5

审计原文「良」= 4 分。3 次上限、反思只在还有次数时触发（`index.js:1049`，避免第 3 次失败后再烧一次调用）是合理取舍；把「放弃」单独记一条 step 而不是静默失败，对使用者友好。扣 1 分在反馈链路：先写 verifier 全文、再被 reflector 覆盖（`index.js:1052`），等于第 1 次重试和第 2 次重试吃的是不同质量的诊断，且没有兜底。

### 5.6 缺口

| 编号 | 缺口 | 证据 | 后果 | 优先级 |
|---|---|---|---|---|
| G5-1 | feedback 覆盖 + 空值无回退 | `index.js:1052`、`index.js:999` | reflector 返回空串或「无法判断」时，下一次 executor 的「诊断建议：」后面是空的，重试等于盲试 | P1 |
| G5-3 | 不会修 verify 契约 | `index.js:1016` 只读 `leaf.verify`；`index.js:994` 循环只改实现 | planner 给出不可执行的 verify（命令不存在、路径写错）时 3 次必然全败，用户只看到「放弃」，看不到「验收标准本身有问题」 | P1 |
| G5-4 | 重试成本未被预算模型覆盖 | `index.js:987` 次数固定；`index.js:329` 按 2 次/叶子估算 | 最坏 8 次/叶子 vs 估算 2 次，两个模型叠加系统性低估预算（与 G2-3 同源） | P1 |
| G5-2 | 重试步骤不可区分 | `index.js:1001` | 第 2、3 次都显示「修复 P1.1」，面板与轨迹无法区分第几次，也算不出「平均几次通过」 | P2 |
| G5-5 | 失败无自动补救/无聚合 | `client.js:757`、`client.js:776` | 长任务失败要用户自己翻详情页逐叶找原因；没有「失败聚合 → 汇总报告」出口 | P2 |

### 5.7 优化方案

**E1（G5-1，P1）feedback 分级回退，永不置空**
- 落点：`index.js:1052` 改为 `feedback = usable(rOut) || vText`；`usable()` 过滤空串、纯空白、以及「无法判断 / 信息不足 / 需要更多上下文」这类无信息回复（长度阈值 + 短语表）；三级回退链：reflector 输出 → verifier 全文 → rubric 未通过项拼成的结构化清单。
- step 记录 `feedbackSource: "reflector" | "verifier" | "rubric"`，面板可区分；`index.js:999` 的拼接加上 `feedbackSource` 前缀（如「（来自 verifier）」）。
- 验收：`test/integration-recursive.mjs` 增「reflector 返回空 → 第 2 次 executor prompt 含 verifier 文本且 step 标 verifier」。

**E2（G5-2，P1）重试可区分、可统计**
- 落点：`index.js:1001` 的 label 改 `"执行 " + leaf.id + " (1/" + maxAttempts + ")"` / `"修复 " + leaf.id + " (" + attempts + "/" + maxAttempts + ")"`；step 增加结构字段 `leafId` / `attempt` / `maxAttempts`。
- 派生指标写 `state.summary.attemptsAvg = Σattempts / leafDone`，面板详情页显示「本 run 平均 1.4 次通过」。
- 验收：`test/integration-recursive.mjs` 断言 label 含 `(2/3)`；summary 含 `attemptsAvg`。

**E3（G5-3，P1）允许对坏 verify 契约回修一次**
- 落点：verifier 输出新增可选行 `VERIFY_INVALID: <原因>`（命令不存在 / 路径不存在 / 断言不可判定）。宿主在 `index.js:1035` 之后识别：若命中且该叶子未回修过，则调用一次 planner 重写 `leaf.verify`（1 次调用，计入 usage），重置 `attempts` 但仍保留已消耗次数上限，每叶最多 1 次；同时写 step「重写验收标准 <id>」。
- 与 §4 D5 的 `verifyQuality = weak` 衔接：weak 叶子直接走这条，不必先烧一次失败。
- 验收：`test/integration-recursive.mjs` 增「verify 指向不存在的命令 → 1 次 replan 后重试通过」与「每叶最多 replan 1 次」。

**E4（G5-4，P1）重试成本进预算模型**
- 落点：`maxAttempts` 可配（默认 3，与 B3 同一条 resolver）；叶子上限计算按 `costUpper = 1 + (maxAttempts - 1) * 2`（3 次时 = 5，最坏 8 但鲜见）与实测 EWMA 取下界组合（与 B4 共用 `state.costModel`）。
- 预算不足时优先保「未开始叶子」：若「剩余调用 < 剩余未开始叶子数 × 1」，提前 `settleAfterBudget` 并把最后几次调用留给新叶子，而不是烧在必然失败叶的第 3 次。
- 验收：`test/integration-recursive.mjs` 增「预算只够 2 个叶子的第 1 次时，第三个叶子不被启动且状态为 pending」。

**E5（G5-5，P2）失败聚合出口（不自动 resume）**
- 落点：run 收口时写 `state.summary = {failed:[{id, goal, reason, attempts, verify}], unfinishedCount, attemptsAvg, nextActions:[…]}`；列表页（`index.js:434` 起的 summary 字段）增加 `failCount` 与「复制失败汇总」按钮，保持 `client.js:757` 的安全设计不变。
- 验收：`test/integration-recursive.mjs` 断言 summary.failed 长度与失败叶子数一致。

### 5.8 预期收益

- **重试不再盲试**：reflector 空返回从「诊断建议为空、重试等于重复第 1 次」变成「回退 verifier 全文」，第 2、3 次尝试 100% 至少带一段失败证据；`feedbackSource` 让「反思是否真的有用」第一次可统计。
- **可算平均尝试次数**：label 带 `(n/3)` 后，`attemptsAvg` 把「重试是不是在浪费预算」从主观判断变成 run 级指标。
- **坏契约可自救**：verify 写错命令的叶子从「必然 3 次全败（约 8 次调用）」变为「1 次 replan + 至多 3 次重试」；失败时多花 1 次调用是可接受代价，且每叶只允许一次，不会震荡。
- **预算更接近真实**：`costUpper` 与实测 EWMA 组合后，估算不再固定假设 2 次/叶子；预算不足时优先启动新叶子，减少「最后一个叶子反复重试到预算耗尽」的浪费。
- **失败可一屏读完**：`state.summary.failed` 代替翻 `steps`，长任务失败后不必逐叶点开详情。

### 5.9 优先级：P1

**节级优先级：P1。** E1 的失败模式有界：empty feedback 最坏浪费 1–2 次调用，不会像 §2 B1 / §4 D1 那样让系统在错误契约上判 done，也不像 §3 C1 那样让成本无界——所以不进 P0 批。但它和 E3（坏契约回修）是「把 §4 的判定修正变成实际成功率提升」的关键一环：D1 保证判定不撒谎之后，E1/E3 才决定失败的那次尝试有没有被有效利用。E2 / E4 同批，E5 可延后。

---

## 6. 预算与规模

### 6.1 现状

- **预算只有一个定义处**：总子代理调用 `MAX_CALLS=90`、最大深度 `MAX_DEPTH=5`、规划最多 40%（`PLAN_BUDGET=36`）、规划期叶子粗上限 `MAX_LEAVES=27`。四个数都是模块级常量，没有 config / 环境变量入口（对照 `index.js:36` 的工具超时已支持 config / 配置文件 / 环境变量三级覆盖）。
- **规划期到限 = 收口成叶子**：`grow` 在「深度到限 / 规划调用到预算 / 叶子数到粗上限」三处直接 `makeLeaf`，当前节点保留、不丢内容；规划结束后宿主用 `applyFinalLeafCap` 按实际 `planCalls` 重算 `max(1, floor((90-planCalls)/2))`，超出者标 `overCap` + `pending`，本轮不执行。
- **执行期只有一道硬闸**：`spawn` 先查 `budget >= MAX_CALLS`，超了抛 `AH_BUDGET`；catch 按「预算耗尽」而不是 error 处理——`settleAfterBudget` 保留 done/fail、其余退回 pending，run 收 `partial`，并写 `execution-budget` warning 与一条 step。
- **规模已用两个样本锁定**：50 叶场景本轮实际执行 44 个（`finalLeafCap=44`），11 次规划调用的场景上限 39；两者都证明上限是「按 planCalls 重算」而不是固定 27。
- **记账单位是「一次 spawn」**：planner / executor / verifier / reflector 权重相同；run 对象上没有 `usage`、剩余预算、角色分项或墙钟耗时字段。`durationMs` 只由列表接口算出用于展示（`updatedAt - createdAt`），不参与任何门禁。
- **预算是 execute 局部变量**：`budget` 在 `execute` 内声明，resume 重新从 0 开始（§3 G3-4 / C1 已列「成本无界」）；本节不重复该缺口，只补规模与容量侧——没有会话级/项目级配额，同一会话 N 个 run 各持 90。

### 6.2 代码证据

| 位置 | 行内容（关键片段，已复核） | 说明 |
|---|---|---|
| `index.js:56` | `var MAX_CALLS = 90;` | 总调用上限，全仓库唯一数字来源 |
| `index.js:57` | `var MAX_DEPTH = 5;` | 递归深度上限 |
| `index.js:58` | `var PLAN_BUDGET = Math.floor(MAX_CALLS * 0.4);` | 规划预算 = 36 |
| `index.js:59` | `var MAX_LEAVES = Math.floor((MAX_CALLS - PLAN_BUDGET) / 2);` | 规划期粗上限 27，除数固定 2 |
| `index.js:329` | `var cap = Math.max(1, Math.floor((MAX_CALLS - planCalls) / 2));` | 最终上限按实际调用重算 |
| `index.js:782` | `if (budget >= MAX_CALLS) {` | 执行期唯一硬闸 |
| `index.js:778` | `var budget = 0;` | 计数器是 execute 局部变量 |
| `index.js:288` | `function settleAfterBudget(node) {` | 预算耗尽时不丢叶子 |
| `index.js:1112` | `{ totalCalls: budget, maxCalls: MAX_CALLS, … }` | 用量只出现在一条 warning 里 |
| `index.js:433` | `var durationMs = Math.max(0, (x.updatedAt …) - (x.createdAt …));` | 时长仅用于列表展示 |
| `index.js:451` | `durationMs: durationMs,` | 列表字段，不参与门禁 |
| `index.js:416` | `json(res, 200, state);` | `/state` 返回整份 run，无 usage 汇总 |
| `index.js:1209` | `预算：总子代理调用 90 次，最大深度 5 层…` | 对外口径（与实现一致） |
| `lib/plan-tree.mjs:573` | `if (planCalls >= planBudget) {` | 规划预算到限当叶子 |
| `lib/plan-tree.mjs:578` | `if (leafCount >= maxLeaves) {` | 叶子粗上限到限当叶子 |
| `lib/plan-tree.mjs:654` | `root.planCalls = planCalls;` | 实际规划调用数回传宿主 |
| `test/integration-recursive.mjs:415` | `eq("场景6a: 本轮实际执行不超过动态上限", execCalls.length, 44);` | 44 叶上限被锁定 |
| `test/integration-recursive.mjs:529` | `eq("场景6d: 动态上限", persisted.finalLeafCap, 39);` | 11 次规划 → 39 叶 |
| `test/plan-tree.mjs:430` | `eq("叶子上限: 到限后停止下钻…", spawn.calls.length, 2);` | 粗上限到限即停 |
| `README.md:182` | `Planning and execution share a budget of 90 subagent calls…` | 易被读成「整 run 累计」 |

### 6.3 外部参考

- [FrugalGPT: How to Use Large Language Models While Reducing Cost and Improving Performance](https://arxiv.org/abs/2305.05176) — Chen et al., 2023, arXiv:2305.05176。把降本手段归为 prompt adaptation、LLM approximation、LLM cascade 三类，并报告在匹配 GPT-4 效果时最多降低 98% 成本。本项目的预算单位是一次 spawn、四角色同权，该文给出「先按角色/难度把成本归因，再谈级联或路由」的坐标：当前连「贵在哪一类调用」都记不出来，任何降本手段都无从验证。
- [RouteLLM: Learning to Route LLMs with Preference Data](https://arxiv.org/abs/2406.18665) — Ong et al., 2024, arXiv:2406.18665。用偏好数据训练路由器，在强/弱模型之间动态选择，部分场景成本降低 2 倍以上且不牺牲回答质量。本项目所有角色共用同一模型与同一 `startActivation` 选项，该文是「planner 用弱模型、executor / verifier 用强模型」的直接参照；前提同样是先有按角色的用量与成本记录。

### 6.4 完备性：3/5

停止条件、超限保留、预算耗尽语义、动态上限都有测试锁定（`test/integration-recursive.mjs` 场景 6a–6d、`test/plan-tree.mjs` 的 `maxLeaves` / `planBudget` 用例），「到限不丢叶子」这条原则贯彻得很彻底，预算耗尽也不会被误标成 error。扣分在可观测与可配置：没有 `state.usage`，预算够不够只能事后数 `steps`；`durationMs` 只是展示字段；90 / 5 / 40% 与 `/2` 除数全部写死；`MAX_LEAVES` 的「每叶 2 次」假设没有和实测重试成本对齐。

### 6.5 合理性：3/5

用「调用次数」做统一闸门简单、确定、可测，且在四角色同权的现状下是唯一不需要额外数据的选择，这是合理的起点。扣分在**容量估算的数学**：最坏一个叶子是 3 executor + 3 verifier + 2 reflector = 8 次，而 `/2` 把 44 个叶子当成「90 次够跑」；44 × 8 = 352，远超 90。也就是说，系统承诺的「本轮能跑完的叶子数」与「付得起的调用数」之间没有换算，用户只能撞到 `execution-budget` 才知道。

### 6.6 缺口

| 编号 | 缺口 | 证据 | 后果 | 优先级 |
|---|---|---|---|---|
| G6-1 | 预算不可见 | `index.js:778`、`index.js:782`、`index.js:416` | 用户、面板、主 agent 都看不到已用/剩余，只能从 `steps` 条数估；无人值守无法在耗尽前干预 | P1 |
| G6-2 | 单次 spawn 同权计价 | `index.js:782`–`index.js:789` | 一次 planner JSON 与一次读几十个文件的 verifier 同价，预算与真实成本脱节（与 G3-5 同源） | P1 |
| G6-3 | 无墙钟预算 | `index.js:433`、`index.js:451`、`index.js:32` | `durationMs` 只展示；run 可跨多次 resume 无限拉长，唯一兜底是单次工具 8 小时 | P1 |
| G6-4 | 容量估算固定 `/2`、无启动前预估 | `index.js:329`、`index.js:59` | 最坏 8 次/叶时 27 叶实际只够 11 叶；没有 estimate 入口，调用方无法在启动前判断规模 | P1 |
| G6-5 | 无会话级配额 | `index.js:506`–`index.js:541`、`index.js:778` | 同会话 N 个 run 各持 90，规模任务无法统一限流（与 G1-5 同源，规模侧） | P2 |

### 6.7 优化方案

**F1（G6-1，P1）run 级 usage 账本与预算可见性**
- 落点：`spawn`（`index.js:781`–`index.js:800`）维护 `state.usage = { calls, byRole:{planner,executor,verifier,reflector}, startedAt, elapsedMs, resumes }`；每次 `spawn` 自增并随 `saveRuns()` 落库；`/state`（`index.js:416`）与 `/v2/runs`（`index.js:434`）带 `usage` 与 `budget:{used,max,remaining}`。
- 与 §3 C1 共用同一个 `state.usage`（C1 管硬上限，本节管可见性与容量字段），不新建第二份计数。
- 验收：`test/integration-recursive.mjs` 断言一次 3 叶 run 的 `usage.calls` 等于假 `startActivation` 的调用数、`byRole` 四键齐全；`test/host-routes.mjs` 断言列表返回 `budget.remaining = 90 - used`。

**F2（G6-2，P1）按角色的成本权重（先记账，不改闸门）**
- 落点：新增 `ROLE_COST_WEIGHT = { planner:1, executor:2, verifier:3, reflector:1 }`；`spawn` 里 `cost += ROLE_COST_WEIGHT[role] || 1`，与 `calls` 并行记录。闸门仍用 `calls`（行为不变），只让「成本」有第二个可比较维度。
- token 用量拿不到时不伪造：`tokens` 字段留空，等 DSH 提供 usage 再填。
- 验收：跑一个含 verifier 的叶子后 `state.usage.cost > state.usage.calls`；把权重表全改成 1 时两者相等。

**F3（G6-3，P1）墙钟预算与「有效时长」**
- 落点：新增 `maxRunWallClockMs`（默认 2 小时，走 B3 同一条 resolver）；在 `checkPaused` 旁加 `checkDeadline`，命中抛 `AH_DEADLINE`，catch 复用预算耗尽语义（`partial` + pending + warning `run-deadline`）；`state.pausedMs` 累计 pause→resume 区间，`activeMs = elapsedMs - pausedMs`。
- 验收：假时钟把 `Date.now` 拨过 2 小时后下一次检查抛 `AH_DEADLINE`，run 收 `partial` 而不是 `error`。

**F4（G6-4，P1）启动前容量预估 + 可配除数**
- 落点：新增 `estimateCapacity({ task, type, acceptance })`（纯函数，零调用）：按 acceptance 行数与类型系数给「叶子数区间、每叶调用数区间、总调用区间」，`/v2/start` 与工具返回值带 `estimate`；除数从固定 2 改为 `clamp(ewmaCallsPerLeaf, 2, 8)`（与 B4 共用 `state.costModel`），首轮先验按类型取值（code 3、doc 2）。
- 工具侧不因预估而擅自降级：只在 `estimate.overBudget` 时返回 warning 文本，让调用方决定是否拆任务。
- 验收：`test/plan-tree.mjs` 增 `estimateCapacity` 与「acceptance 20 行 → 预估区间覆盖 10–20 叶」；`test/integration-recursive.mjs` 断言 estimate 阶段 `spawn` 数为 0。

**F5（G6-5，P2）会话级配额（默认关）**
- 落点：`Map<agentId, { activeRuns, callsToday, day }>`；`execute()` 与 `startHandler` 在超配额时 409 / 429，默认 `maxActiveRuns=1`、`maxCallsPerDay=270`（3 个满 run）。
- 不引入持久化计时器，按日期字符串滚动清零。
- 验收：`test/host-routes.mjs` 增「同会话第二次提交 409」与「跨天后配额恢复」。

### 6.8 预期收益

- **预算从「事后数 steps」变成「实时 N/90」**：`usage` 落库后面板、`/state`、工具返回都能直接读到已用/剩余；配合 F3 可在耗尽前停。
- **容量承诺更诚实**：`/2` 换成 EWMA 后，`planCalls=1` 的 44 叶上限会收敛到约 29（按 3 次/叶），把「跑到一半预算耗尽」提前成「规划期 overCap + warning」；F4 的 estimate 让调用方在启动前就知道「这个任务大概要 40–70 次」。
- **成本可解释**：`cost` 让「为什么这次这么贵」从主观变为可查（verifier 权重 3），为后续按角色选模型（RouteLLM 方向）留出数据。
- **时长有界**：run 从「可被 resume 无限拉长」变为「默认 2 小时墙钟上限」，长任务需显式调大，而不是默认无界。
- **会话级止损**：默认单会话 1 个活跃 run、每日 270 次调用，避免「一个会话反复提交把预算乘起来」。

### 6.9 优先级：P1

**节级优先级：P1。** 预算已经有硬闸（`AH_BUDGET`），「成本无界」的最坏情况由 §3 C1 兜住，所以本节不进 P0。但 F1 / F4 是把「90 次」从一句口号变成可运营数字的前提：没有 usage 就无法判断一次 run 是 8 次还是 60 次，没有容量预估就无法在接任务前说「这个规模一轮跑不完」。F2 / F3 与 C1 同批最省事（同一处 `spawn` 改动），F5 最后。

---

## 7. 状态、续跑与暂停

### 7.1 现状

- **单一状态源 + 镜像落盘**：run 放 `globalThis` 单例 store（`STORE_KEY`），并镜像到 `~/.dsh/autoharness-runs.json`，最多保留 50 条（`slice(-50)`）；冷启动读盘，热重载复用内存（`if (!globalThis[STORE_KEY]) loadRuns()`）。
- **中断修正**：启动时把磁盘上仍在 `planning` / `executing` 的 run 标 `interrupted` 并补 error 文案；`paused` 原样保留。
- **续跑复用同一 runId**：清 `error` / `pauseRequested`，维护 steps / phases / plan / warnings 数组；已有树只做 `normalizeNode` + `clearOverCap`，不重新规划；只有 `planningComplete === false` 的半棵树被丢弃重规。
- **旧格式迁移**：`phases[].increments` → 叶子 children，保留旧 id（`P1-A1`…），首次续跑时记一条「迁移旧计划」step。
- **暂停是叶子边界语义**：`POST /pause` 只置 `pauseRequested`（无活动循环时立即 `paused`）；`checkPaused()` 在 `runIncrement` 开头、`executeNode` 入口、每个子节点前后抛 `AH_PAUSED`；catch 把未完成节点退回 pending、保留 done/fail，run 记 `paused` 并返回正常结构。
- **续跑要人**：`POST /resume` 不做引擎自恢复，而是把「请传 resume=<runId>」的消息 followup 给当前会话 agent；没有活跃会话返回 409。`paused` 后轮询停止，用户点「继续」后开 60 s 窗口等 run 离开 paused。
- **没有互斥 / 租约 / 版本**：run 上只有 `status`、`pauseRequestedAt`、`resumeRequestedAt` 等字段，没有 `lease`、`owner`、`schemaVersion`、`heartbeatAt`；落盘是直接 `writeFileSync` 覆盖，不做临时文件 + rename。

### 7.2 代码证据

| 位置 | 行内容（关键片段，已复核） | 说明 |
|---|---|---|
| `index.js:27` | `var STORE_KEY = "__dsh_autoharness_store__";` | 状态挂 globalThis，新旧实例共享 |
| `index.js:28` | `var RUNS_FILE = path.join(os.homedir(), ".dsh", "autoharness-runs.json");` | 落盘路径 |
| `index.js:62` | `if (!globalThis[STORE_KEY]) {` | 惰性建单例 store |
| `index.js:70` | `var raw = fs.readFileSync(RUNS_FILE, "utf8");` | 冷启动读盘 |
| `index.js:79` | `} catch (e) {` | 读盘失败/损坏静默忽略 |
| `index.js:92` | `if (r.status === "planning" \|\| r.status === "executing") {` | 只修正这两态 |
| `index.js:104` | `var arr = Array.from(s.runs.values()).slice(-50);` | 落盘只留 50 条 |
| `index.js:106` | `fs.writeFileSync(RUNS_FILE, JSON.stringify(arr, null, 2), "utf8");` | 非原子覆盖写 |
| `index.js:113` | `if (active) active.updatedAt = Date.now();` | 只有 lastRunId 的活跃 run 续时间 |
| `index.js:719` | `if (resumeId) {` | resume 入口 |
| `index.js:724` | `state.status = "executing";` | 无条件置 executing，无租约校验 |
| `index.js:736` | `if (state.tree && state.planningComplete === false) {` | 半棵树丢弃重规 |
| `index.js:975` | `state.tree = normalizeNode(state.tree);` | 续跑只规范化，不重规划 |
| `index.js:823` | `var legacyPhases = Array.isArray(state.phases) && state.phases.length;` | 旧格式迁移入口 |
| `lib/plan-tree.mjs:451` | `export function normalizeNode(input) {` | 幂等规范化（旧 run 也能进） |
| `index.js:598` | `run.pauseRequested = true;` | 暂停只置位 |
| `index.js:626` | `if (!agent \|\| typeof agent.followup !== "function") {` | 无活跃会话 409 |
| `index.js:804` | `function checkPaused() {` | 叶子边界检查 |
| `index.js:1155` | `if (e && e.code === "AH_PAUSED") {` | 暂停不是 error |
| `test/host-routes.mjs:179` | `check("pause 活动 run 只置位、不立即暂停",` | pause 两分支被锁定 |
| `test/integration-recursive.mjs:565` | `eq("场景7: split 后的半棵树已落盘", …);` | 半树落盘可续 |
| `test/integration-recursive.mjs:616` | `eq("场景8: 暂停后 run 状态为 paused", r.status, "paused");` | 暂停语义被锁定 |

### 7.3 外部参考

- [Understanding Temporal | Temporal Documentation](https://docs.temporal.io/evaluate/understanding-temporal) — Temporal 官方文档。Temporal 把 workflow 状态持久化到事件历史，进程/节点故障后可从历史恢复执行，并把副作用隔离到 activity（activity 有独立超时与重试）。本项目的 run store + `markInterrupted` + resume 对应「workflow 状态」，executor / verifier 的现实副作用对应 activity；关键差别是本项目没有事件历史、没有租约或心跳，因此「现在到底有没有人在跑这个 run」无法回答。该文档同时给出「暂停/取消是一等信号」的语义参照。
- [What is Step Functions? - AWS Step Functions](https://docs.aws.amazon.com/step-functions/latest/dg/welcome.html) — AWS 官方文档。Step Functions 用状态机定义步骤、重试与等待，状态转换与错误分支是一等公民，每次执行有可视化历史。本项目的 run 状态集合（`planning` / `executing` / `paused` / `done` / `partial` / `error` / `interrupted`）可对照其状态 / 错误分支 / 终态建模，尤其检查「interrupted 可续、paused 可续、done / partial 终态」是否覆盖全部转换，以及缺失的 run 级事件日志该补什么。

### 7.4 完备性：4/5

状态集合、旧格式迁移、pause / resume、cwd 沿用、半树重规划都有测试（`test/host-routes.mjs` 40 例；`test/integration-recursive.mjs` 场景 3 / 4 / 7 / 8；pause 的活动与非活动两分支都断言了 HTTP 与落盘）。扣分：没有并发 resume 用例、没有落盘损坏 / 断电用例、没有 schema 版本，也没有「租约过期」这条状态转换——而这三项恰好是状态机里最容易出错的边界。

### 7.5 合理性：3/5

「暂停只在叶子边界」和「续跑由会话 agent 发起」都是有意的取舍：前者避免把子代理停在半路，后者避免引擎在没有 agent 上下文时伪造执行，两者都把「谁有权执行」留在 DSH 的权限模型内。扣分在**互斥与持久化**：暂停/续跑的状态判断只靠内存里的 `status`，没有租约回答「现在有没有人在跑这个 run」；落盘不是原子的，读盘失败又静默忽略，等于把「最坏一次丢全部历史」藏起来。

### 7.6 缺口

| 编号 | 缺口 | 证据 | 后果 | 优先级 |
|---|---|---|---|---|
| G7-1 | 同一 run 可被并发 resume，无租约/互斥 | `index.js:719`–`index.js:728`、`index.js:613`–`index.js:651` | 两个 execute 循环共享同一 state：重复 spawn、steps 交错、状态互相覆盖，成本翻倍且结果不可信 | **P0** |
| G7-2 | 落盘非原子 + 损坏静默丢弃 | `index.js:106`、`index.js:79`–`index.js:81` | 写入中途崩溃/断电留下半截 JSON，下次启动直接忽略 → 历史 run 全丢且无提示 | P1 |
| G7-3 | 无 schemaVersion / 迁移记录 | `index.js:742`–`index.js:759`、`index.js:823`–`index.js:842` | 字段演进靠形状猜；迁移没有版本号与幂等标记，回滚与审计困难 | P1 |
| G7-4 | 续跑依赖活跃会话、50 条裁剪即失效 | `index.js:626`–`index.js:630`、`index.js:722`、`index.js:104` | 关掉会话或超过 50 条的 run 无法从面板续跑，只能重开对话手写 runId | P1 |
| G7-5 | 暂停粒度粗、无 cancel | `index.js:804`–`index.js:809`、`index.js:598`–`index.js:610` | 最长要等一整个叶子；没有「中止且不再继续」语义，只能等或杀进程 | P2 |

### 7.7 优化方案

**H1（G7-1，P0）run 租约 + 幂等续跑**
- 落点：`state.lease = { token, ownerAgentId, acquiredAt, heartbeatAt }`；`execute()` 的 resume 分支（`index.js:719`）在置 `executing` 之前用 CAS 取租约：无租约、或 `heartbeatAt` 超过 TTL（默认 90 s）才成功；否则返回 `409 {error:"run busy", runId, lease}`，一个子代理都不起。
- 持有期间每次 `saveRuns()` 刷新 `heartbeatAt`（与 `index.js:113` 同一处）；正常结束 / 失败 / 暂停在 finally 清租约；进程崩溃留下的租约靠 TTL + `markInterrupted` 自然过期。
- 「幂等」的含义写进契约：resume 只从 `pending` / `running`（先 settle 回 pending）的叶子继续，已 `done` 的子树跳过；重复调用在租约有效期内必须返回 409 而不是再跑一遍。
- 验收：`test/integration-recursive.mjs` 增「同一 run 并发两次 resume：第二次 409，`spawn` 总数不翻倍」；`test/host-routes.mjs` 增「租约过期后可续」与「租约有效时 409」。

**H2（G7-2，P1）原子落盘 + 损坏可恢复**
- 落点：`writeRuns` 改为「写同目录临时文件 → `fs.renameSync` 原子替换」，保留上一版 `.bak`；`loadRuns` 解析失败时把坏文件重命名为 `autoharness-runs.corrupt-<ts>.json`，并在无 run 的 `/state` 响应里带 `store:{ok:false, corruptBackup}`（而不是只在 catch 里沉默）。
- 验收：注入半截 JSON 后启动，断言 runs 为空但 `.corrupt-*` 存在且 `/state` 报 `store.ok=false`；写盘后断言临时文件不存在。

**H3（G7-3，P1）run schemaVersion + 迁移表**
- 落点：`RUN_SCHEMA_VERSION = 2`；新 run 落 `schemaVersion`；`migrateRun(run)` 按版本链迁移并写 `migratedFrom` / `migratedAt`；版本高于当前时拒绝执行（`status:"error"` + 明确文案），不静默按旧字段读。
- 验收：`test/plan-tree.mjs` 或新增 `test/migrate.mjs` 用 v0（无版本、有 `phases`）与 v1（有 tree、无版本）两个 fixture 断言迁移结果、幂等与「高版本拒绝」。

**H4（G7-4，P1）会话无关的续跑入口**
- 落点：新增 `autoharness_resume` 工具（参数 `runId`，内部走同一 `execute({resume})`），让任何有 `exec.agent` 的上下文都能续跑；面板在 409 时不再只报错，而是展示可复制的工具调用命令；列表对已被 50 条裁剪的 runId 返回 `410 {error:"run trimmed"}` 而不是 404。
- 验收：`test/host-routes.mjs` 断言 410；`test/panel-harness.mjs` 断言 409 时展示 `autoharness_resume` 文案。

**H5（G7-5，P2）cancel 与 pause 分离**
- 落点：`POST /cancel` 置 `cancelRequested`，`checkPaused` 同处抛 `AH_CANCELLED`；catch 把未完成叶子保持 pending、run 记 `cancelled`（新增终态）+ warning `run-cancelled`；`resume` 默认拒绝 `cancelled`，需要显式 `force:true`。
- 验收：pause 后可续、cancel 后 resume 返回 400（不带 force）；面板 `canResumeRun` 对 cancelled 返回 false。

### 7.8 预期收益

- **双执行从「可能」变「不可能」**：并发 resume 的 `spawn` 从 2N 降到 N，steps 不再交错，调用计数与结论重新可信。
- **崩溃不再一次丢光**：从「半截 JSON → 静默全丢」变成「原子替换 + `.bak` + `.corrupt-*` + `/state` 告警」。
- **迁移可审计**：`schemaVersion` / `migratedFrom` 让「旧 run 打不开」变成可定位的问题，而不是靠形状猜。
- **续跑不再绑死活跃会话**：工具入口 + 可复制命令让「会话关了但 run 还在」有正规出口；被裁剪的 runId 给出 410 而不是含糊的 404。
- **停与续语义分开**：用户能表达「这次不要了」，而不是只能用暂停表达、再靠自觉不点继续。

### 7.9 优先级：P0

**节级优先级：P0。** H1 是 §6–§10 里唯一「引擎侧没有任何互斥」的正确性缺口：面板的 `inflightRef` 只在客户端（`client.js:1236`），跨标签页、直接调 `POST /resume`、或调度器重试都能绕开；两个循环共享同一 state 时，`steps` / 树状态 / 调用计数会互相覆盖，成本与结论同时失真。它虽然需要「同时两次 resume」这一条件，但不需要任何特殊权限，且无人值守的自动重试最容易命中。H2–H4 紧随其后（都是持久化与续跑的地基），H5 最后。

---

## 8. 面板与交互

### 8.1 现状

- **单组件四视图**：`client.js` 用 React `h()` 内联渲染任务列表、详情、新建向导与用户指南；列表区分加载中 / 空 / 加载失败（失败可重试），详情按 run 状态显示叶子进度卡、告警卡、错误与堆栈卡、执行轨迹、失败叶子与续跑卡、暂停/继续控制卡。
- **进度**：叶子已完成 / 总数、百分比、当前叶子展示 id、运行时长、失败数、告警数；百分比只用叶子数算（`Math.round(doneIncs / totalIncs * 100)`），与预算无关。
- **控制**：`canResumeRun` 决定「继续」；live 状态显示「暂停」；两者都是真 `<button>` + `aria-label`，点击只发一次 POST，不自动重试；paused 后停止轮询，点「继续」后开 60 s 窗口等 run 离开 paused。
- **轮询**：选中 run 每 2.5 s 拉 `/state`（整份 run），终态且无等待窗口时停止；列表走 `/v2/runs`，失败回退 `/v1/runs`。
- **可访问性**：`:focus-visible`、`keyActivate`、`role=tablist` / `role=tab`、`role=img`、`aria-label` 全覆盖、`prefers-reduced-motion`、375 px 无横向溢出都有测试锁定。
- **三处不一致**：① 预算文案写死「最多 90 次子代理调用 / 1 小时」，而单次工具超时的默认值是 8 小时；② `partial` 在详情里显示「部分完成」，在列表分组与首页统计里却按 `done` 算、颜色标绿；③ 进度条是 `div.pbar > i`，没有 `role=progressbar`，全文件 `aria-live` / `aria-busy` / `role="status"` / `aria-valuenow` 出现次数都是 0。

### 8.2 代码证据

| 位置 | 行内容（关键片段，已复核） | 说明 |
|---|---|---|
| `index.js:450` | `leafPercent: leafTotal ? Math.round((leafDone / leafTotal) * 100) : 0,` | 列表进度只按叶子数 |
| `client.js:1027` | `// 叶子进度：已完成/总叶子数 · 百分比 · 当前叶子…` | 详情进度卡注释 |
| `client.js:1030` | `var leafPercent = totalIncs ? Math.round(doneIncs / totalIncs * 100) : 0;` | 百分比公式 |
| `client.js:1039` | `h("div", { className: "pbar" }, h("i", { style: { width: leafPercent + "%" } })),` | 进度条无语义角色 |
| `client.js:1107` | `kvRow("预算", … "最多 90 次子代理调用 / 1 小时"))` | 与真实超时冲突的文案 |
| `index.js:32` | `var DEFAULT_TOOL_TIMEOUT_MS = 8 * 60 * 60 * 1000;` | 单次工具超时默认 8 小时 |
| `client.js:256` | `if (st === "partial") return { cls: "p-warn", label: "部分完成", … };` | 详情把 partial 当部分完成 |
| `client.js:1632` | `if (st === "done" \|\| st === "partial") return "done";` | 列表把 partial 归入已完成组 |
| `client.js:1729` | `var doneCount = runsList.filter(… "done" \|\| … "partial").length;` | 首页统计把 partial 算完成 |
| `client.js:1773` | `var col = r.status === "done" \|\| r.status === "partial" ? "var(--ok)" : …;` | partial 用成功色 |
| `client.js:904` | `function canResumeRun(run) {` | 可续跑判定 |
| `client.js:919` | `var live = run.status === "planning" \|\| … "running";` | 暂停按钮只在 live 出现 |
| `client.js:1348` | `function postControl(path, verb, runId, successText) {` | 控制请求唯一入口 |
| `client.js:1366` | `if (verb === "继续") {` | 继续后的 60 s 等待窗口 |
| `client.js:1450` | `timer = setInterval(tick, 2500);` | 2.5 s 全量轮询 |
| `client.js:1442` | `if (!isLiveStatus(d.status) && !waitingForNewRun && …) stopPolling();` | 终态停轮询 |
| `client.js:840` | `function renderFailureResume(run, fallbackLeaves, stOf) {` | 失败叶子与续跑卡 |
| `client.js:861` | `"不会自动重试：终态后轮询已停止…需要你手动发起续跑。"` | 有意的安全设计 |
| `client.js:1675` | `var listEmptyCard = runsLoading && !runsList.length` | 列表三态 |
| `test/panel-harness.mjs:1247` | `// 1) running：详情显示「暂停」，点击 POST /pause…` | 交互断言入口 |
| `test/panel-harness.mjs:1277` | `check("P9 暂停：不自动重试（只发一次）", …` | 只发一次被锁定 |
| `test/panel-harness.mjs:1304` | `check("P9 paused：不触发 /state 轮询", …` | paused 停轮询被锁定 |
| `test/responsive-a11y.mjs:207` | `check(tag + "375px 视口精确生效", data.innerWidth === 375, …)` | 真实浏览器 375 px |
| `test/responsive-a11y.mjs:230` | `// Tab 逐格走：每一步都必须命中 :focus-visible…` | 焦点流断言 |

### 8.3 外部参考

- [10 Usability Heuristics for User Interface Design](https://www.nngroup.com/articles/ten-usability-heuristics/) — Nielsen Norman Group。十条启发式中的「系统状态可见」「用户控制与自由」「错误预防」「识别优于回忆」直接对应本项目的 2.5 s 轮询与进度卡、暂停/继续、失败不自动 resume、失败叶子与续跑卡。把它当检查表可以定位到具体条目：`partial` 的多视图不一致属于「一致性」，缺 live region 属于「状态可见」，预算文案错误属于「系统与真实世界匹配」。
- [Web Content Accessibility Guidelines (WCAG) 2.2](https://www.w3.org/TR/WCAG22/) — W3C 推荐标准。4.1.3 Status Messages 要求异步状态变化可被辅助技术感知（本项目 `aria-live` / `role=status` 计数为 0）；2.4.7 Focus Visible 与 1.4.3 Contrast 分别对应已有的焦点样式与尚未实测的对比度。现有 `test/responsive-a11y.mjs` 覆盖了焦点与 375 px 溢出，这份标准用于判断「离可访问还差哪些项」。

### 8.4 完备性：3/5

列表三态、详情各卡、控制按钮、轮询停止、错误映射都有 154 例 panel harness 锁定，a11y 另有 49 例真实浏览器断言（375 px 无横向溢出、Tab 停靠、`aria-label` 全覆盖），这是本项目 UI 侧最扎实的部分。扣分：`partial` 在三个视图里语义不同；异步变化不可播报；进度无语义；预算/用量不可见；没有真实浏览器点击流 E2E。

### 8.5 合理性：4/5

「不自动 resume、不自动重试」是刻意的安全设计（`client.js:861`），把「失败后要不要再烧预算」的决定交回人，符合长任务的实际风险；暂停/继续只发一次、按 `runId` 归属反馈、错误映射分 409 / 404 / 400 / 5xx，这些细节说明作者认真处理过失败与重复提交。扣 1 分在**同一状态的多视图不一致**：详情页说「部分完成」，列表把它归进「已完成」，首页统计把它计入完成数并标绿——用户对「这条到底算不算成功」会得到相反答案。

### 8.6 缺口

| 编号 | 缺口 | 证据 | 后果 | 优先级 |
|---|---|---|---|---|
| G8-1 | partial 语义在列表/首页被算成完成 | `client.js:1632`、`client.js:1729`、`client.js:1773` | 用户把「有失败叶子的 run」当成功，低估问题；与 `client.js:256` 的「部分完成」矛盾 | P1 |
| G8-2 | 预算文案与真实超时冲突 | `client.js:1107` vs `index.js:32` | 用户以为 1 小时会停，实际单次工具 8 小时；对长任务预期错误 | P2 |
| G8-3 | 无预算/用量可视化 | `client.js:1030`、`index.js:450` | 只有叶子百分比，看不到 90 次消耗与剩余，无法在耗尽前干预 | P1 |
| G8-4 | 异步状态无播报、进度无语义 | `client.js:1039`（`div.pbar > i` 无 role）；`aria-live` / `progressbar` 计数为 0 | 屏幕阅读器读不到进度、暂停成功、失败原因 | P2 |
| G8-5 | 全量 state 轮询 + 列表无筛选 | `client.js:1450`、`index.js:416` | 长 run 每 2.5 s 拉全量 steps / tree，状态大时卡顿；50 条后列表难找 | P2 |

### 8.7 优化方案

**I1（G8-1，P1）统一 run 语义：partial 不再算完成**
- 落点：`client.js:1632` 的 `bucketOf` 增加 `partial` 独立分组（「部分完成」，warn 色）；`client.js:1729` 的首页统计改成 `{done, partial, failed}` 三个数；`client.js:1773` 的行颜色对 partial 用 warn。详情页保持 `client.js:256` 的「部分完成」。
- 验收：`test/panel-harness.mjs` 断言 partial run 不出现在「已完成」组、首页统计含 `partial` 字段；`test/out` 截图对照。

**I2（G8-2，P2）预算文案从代码派生**
- 落点：`/state` 与 `/v2/runs` 增加 `limits:{maxCalls, toolTimeoutMs}`；`client.js:1107` 改为读这两个值渲染「最多 90 次调用；单次工具超时 8 小时」，不再写死「1 小时」。
- 验收：源码级断言 `client.js` 不再含「1 小时」；`test/panel-harness.mjs` 用 fixture 的 limits 断言文案。

**I3（G8-3，P1）预算条与用量**
- 落点：详情进度卡同时显示两条：叶子百分比（已有）与「调用 37/90（41%）· 已用 1h12m · 第 2 次续跑」；数据来自 F1 的 `state.usage` / `state.budget`；≥80% 时条变 warn 色。
- 验收：`test/panel-harness.mjs` 断言两条进度条、断言 `usage` 缺失时不渲染（旧 run 兼容）。

**I4（G8-4，P2）可访问性补全**
- 落点：进度 `div.pbar` 加 `role="progressbar"` + `aria-valuenow` / `aria-valuemin` / `aria-valuemax` + `aria-label`；暂停/继续结果、失败原因容器加 `role="status"` + `aria-live="polite"`；异步完成时保持焦点不跳动。
- 验收：`test/responsive-a11y.mjs` 增计数断言（`aria-live ≥ 2`、`progressbar ≥ 1`、`aria-valuenow` 合法），并做一次屏幕阅读器人工检查。

**I5（G8-5，P2）增量轮询与列表筛选**
- 落点：`/state?since=<updatedAt>` 返回 diff，或对未变化状态返回 304；`document.hidden` 时暂停轮询；列表加状态 / 关键词筛选，50 条仍在前端过滤（不新增接口）。
- 验收：`test/host-routes.mjs` 断言 304；`test/panel-harness.mjs` 断言 `visibilitychange` 到 hidden 后 0 次请求。

### 8.8 预期收益

- **语义一致**：partial 不再被当成功，首页 `done / partial / failed` 三个数字可对账，用户能看到「有多少条是带失败收尾的」。
- **预期正确**：面板不再承诺「1 小时会停」，长任务不会因为错误预期而中途放弃或重复提交。
- **预算可见**：与 F1 配合，面板实时显示 N/90，≥80% 变色，能在耗尽前做决定。
- **可访问**：从 0 个 live region 到关键状态可播报，进度条可被辅助技术读出当前值。
- **长 run 更轻**：隐藏页零请求，增量轮询在 step 持续增长时减少大部分重复传输。

### 8.9 优先级：P2

**节级优先级：P2。** 本节缺口不改变执行结论，也不扩大成本上界（G8-1 / G8-3 影响的是「人能不能看懂」，不是「系统判得对不对」）。但 I1 与 §7 的 partial 终态定义同批最省事——先把「partial 算不算完成」在引擎与面板上说成同一件事，再谈统计；I2 / I4 是低风险文案与语义修正，I5 最后。

---

## 9. 数据模型与测试

### 9.1 现状

- **节点契约固定**：`{id, title, goal, verify, leaf, overCap, status, children[], increments[], deps[]}`；`root.children` 就是旧的 `state.phases`，`increments` 由子树派生，只有 `leaf=true` 才执行闭环。`makeNode` 把字段收敛成固定形状（缺省 `status="pending"`、数组字段兜底空数组）。
- **纯逻辑层零依赖**：`lib/plan-tree.mjs` 不 import 任何 DSH 包，解析（`parseNodePlan`）、判定（`decideNode`）、建节点（`buildChildren`）、上卷（`rollup`）、展开（`flattenLeaves`）、瘦身（`previewIds`）、欠账统计（`budgetPendingSummary`）、面板视图（`panelPhasesFromTree`）、旧格式迁移（`normalizeNode`）与可注入 `spawn` 的 `planTree` 都在这一个文件里。
- **run 形状无版本**：`state` 在 `index.js:742`–`index.js:759` 一次性构造，字段靠约定；落盘直接 `JSON.stringify`，读盘只判 `r && r.runId`，没有 schema 校验，也没有 `schemaVersion`。
- **测试分四层**：纯函数（`test/plan-tree.mjs`，104 例）、宿主集成（`test/integration-recursive.mjs`，116 例，用手写假 subagents / agent / webServer 驱动真实 `index.js`）、面板（`test/panel-harness.mjs`，154 例，`vm` + React 桩件 + 假 fetch + 手动计时器）、真实浏览器（`test/responsive-a11y.mjs`，49 例，375 px 视口 CDP 测量）；`test/verdict.mjs` 单独锁判定口径（11 例）。合计 474 例（`docs/audit/evidence-06-10.md` 2026-11-30 实测），`npm test` 串起六个脚本。
- **断言框架自研**：只有 `test/verdict.mjs` 与 `test/plan-tree.mjs` import `node:assert/strict`，且都只在结尾做一次兜底；主体与其余四个 harness 一样是 `check/eq` 计数 + `process.exitCode`，没有 `node:test`、没有快照、没有覆盖率、没有性能基线。
- **「真实」的边界**：集成测试的 `subagents.startActivation` 是手写桩（按 label 返回固定文本），不覆盖 DSH 真实 activation 的选项变化、超时、取消或工具权限；面板的浏览器测试只打开 4 个静态视图，没有「列表 → 详情 → 暂停 → 继续」的真实点击流。

### 9.2 代码证据

| 位置 | 行内容（关键片段，已复核） | 说明 |
|---|---|---|
| `lib/plan-tree.mjs:7` | `// 节点契约（面板/状态里会原样出现）：` | 契约注释（字段清单在下一行） |
| `lib/plan-tree.mjs:206` | `function makeNode(fields) {` | 固定节点形状 |
| `lib/plan-tree.mjs:173` | `export function parseNodePlan(text) {` | 剥围栏 + 配平 + 别名归一 |
| `lib/plan-tree.mjs:187` | `export function decideNode(node, parsed, ctx) {` | 拆/叶判定纯函数 |
| `lib/plan-tree.mjs:226` | `export function buildChildren(parent, kids) {` | 路径式 id、默认 verify、不截断 |
| `lib/plan-tree.mjs:258` | `export function rollup(node) {` | 全 done→done、全 fail→fail、其余 partial |
| `lib/plan-tree.mjs:310` | `export function budgetPendingSummary(root) {` | 欠账与 overCap 分开计数 |
| `lib/plan-tree.mjs:349` | `export function panelPhasesFromTree(root) {` | 树 → 面板视图 |
| `lib/plan-tree.mjs:451` | `export function normalizeNode(input) {` | 旧 run / 节点统一规范化 |
| `lib/plan-tree.mjs:516` | `export async function planTree(opts) {` | 唯一外部依赖是注入的 `spawn` |
| `lib/plan-tree.mjs:654` | `root.planCalls = planCalls;` | 预算账本挂在节点上 |
| `index.js:742` | `state = {` | run 对象构造起点 |
| `index.js:759` | `};` | 构造结束（无 schemaVersion） |
| `index.js:106` | `fs.writeFileSync(RUNS_FILE, JSON.stringify(arr, null, 2), "utf8");` | 落盘不校验形状 |
| `index.js:265` | `function syncPlanState(state) {` | 树 → phases / plan 的桥 |
| `package.json:36` | `"test": "node test/verdict.mjs && … && node test/responsive-a11y.mjs"` | 六个 harness 串行 |
| `test/integration-recursive.mjs:108` | `async startActivation(opts) {` | 假 activation（非真实 DSH） |
| `test/verdict.mjs:94` | `assert.equal(failed, 0, …)` | 唯一的 assert 兜底 |
| `test/plan-tree.mjs:462` | `assert.equal(failed, 0, summary);` | 同款兜底 |
| `docs/ARCHITECTURE.md:97` | `A node is {id, title, goal, verify, leaf, overCap, status, children[], increments[], deps[]}.` | 文档字段表与实现一致 |
| `docs/ARCHITECTURE.md:305` | `test/panel-harness.mjs` 行 | 文档描述与测试实现一致 |

### 9.3 外部参考

- [JSON Schema reference](https://json-schema.org/understanding-json-schema/) — JSON Schema 官方参考。AutoHarness 的 planner 契约（`{leaf:true, goal, verify}` / `{leaf:false, children:[...]}`）目前靠 `parseNodePlan` + 别名归一 + 手写校验，run 落盘则完全没有校验；用 JSON Schema 可以把「合法计划节点」和「合法 run」变成可测试、可文档化的单一契约，并与 `normalizeNode` 的兼容层分离。实现上可手写一个零依赖子集校验器，不必引入运行时依赖。
- [Test runner | Node.js Documentation](https://nodejs.org/api/test.html) — Node.js 官方 `node:test` 文档。本项目六个 harness 都是手写 `check()` + 退出码，没有标准 runner 的用例隔离、过滤、并发与 TAP 输出；该文档可作为把新测试收敛到 `node --test` 的迁移参考，同时保留现有 474 条断言不重写。

### 9.4 完备性：3/5

纯逻辑层可测性很好（解析、判定、id、上卷、迁移、面板视图都有独立用例），节点 / 桥接 / 面板 / 浏览器四层都有覆盖，474 例全绿，`syncPlanState` 这类桥接也有测试。扣分在「数据模型没有契约、测试没有真实性」：落盘与接口形状全靠约定，没有 schema 校验；集成测试的 activation 是手写桩，DSH 升级或 `startActivation` 选项变化不会被发现；没有覆盖率门槛、没有性能/规模基线、没有真实浏览器点击流。

### 9.5 合理性：4/5

「把纯逻辑抽成零依赖模块 + 注入 `spawn`」是正确的可测性设计，也是本项目最容易被外部复用的部分：`planTree` 不依赖 DSH 就能测，`index.js` 只负责接线。四层测试的分工（纯函数 / 宿主 / 面板 / 浏览器）也符合各自能测到的边界。扣 1 分在测试的「真实性」：最关键的外部契约——真实 `startActivation`——恰恰是唯一没有自动回归的一环，而它一变就是线上「子代理根本起不来」但测试全绿。

### 9.6 缺口

| 编号 | 缺口 | 证据 | 后果 | 优先级 |
|---|---|---|---|---|
| G9-1 | 数据模型无 schema / 版本校验 | `index.js:742`–`index.js:759`、`index.js:106`、`lib/plan-tree.mjs:206` | 落盘 / 接口形状漂移只会在面板或迁移时炸；无法做兼容性测试 | P1 |
| G9-2 | 无真实 DSH activation 契约测试 | `test/integration-recursive.mjs:108`、`index.js:789`–`index.js:799` | `startActivation` 的选项 / 返回结构变化不会被发现；最坏是线上起不来而测试全绿 | P1 |
| G9-3 | 断言框架自研、无覆盖率/快照 | `package.json:36`、`test/verdict.mjs:94`、`test/plan-tree.mjs:462` | 失败定位靠自写 detail；没有覆盖率门槛，重构时不知道哪些分支没测 | P2 |
| G9-4 | 无规模/性能测试 | `test/integration-recursive.mjs:415`（只断 44） | 44 叶只断言执行数，不断言 state 体积、`syncPlanState`/`saveRuns` 耗时、面板渲染时间；规模退化无感知 | P2 |
| G9-5 | 面板无真实浏览器点击流 E2E | `test/panel-harness.mjs:1247`（vm 桩）、`test/responsive-a11y.mjs:207`（静态视图） | 真实 DOM / 布局 / 焦点下的暂停、续跑、折叠没有回归；a11y 只测静态规则 | P2 |

### 9.7 优化方案

**J1（G9-1，P1）零依赖 schema 校验**
- 落点：新增 `lib/schema.mjs`，导出 `validateRun(run)` 与 `validateNode(node)`（手写 ~80 行，不引运行时依赖）：字段类型、必填项、`status` 枚举、`children` 递归、未知字段保留但计数；`saveRuns` 前与 `/state` 返回前执行，失败 `addWarning("schema-invalid", …)` 而不是抛错（不因校验炸掉正在跑的 run）。
- 文档同源：从 `docs/ARCHITECTURE.md:97` 的字段表生成 fixture，文档与实现同批更新。
- 验收：新增 `test/schema.mjs` 6 条（合法 / 缺字段 / 类型错 / 未知版本 / 旧格式 / 空树），并挂进 `package.json:36`。

**J2（G9-2，P1）activation 选项纯函数 + 契约测试**
- 落点：把 `index.js:789`–`index.js:799` 的 options 抽成 `buildActivationOptions({ role, prompt, counter, parent, signal, cwd })`；单测覆盖 `provider / label / name / prompt / parent / signal / delivery / cwd` 八个字段。再新增 `test/contract-activation.mjs`：能加载真实 DSH activation 类型时做形状断言，不能时打印 `SKIP（不在 DSH 运行时）` 并以 0 退出——不伪造 PASS。
- 验收：抽函数后快照断言八字段；DSH 侧字段变化时 `SKIP` 变红（或至少输出变更 diff）。

**J3（G9-3，P2）新测试统一到 `node:test`（渐进）**
- 落点：新测试一律 `node --test`（如 `test/contract-*.mjs`、`test/schema.mjs`），旧 harness 保留；`npm test` 串两个入口；不追求一次性迁移。
- 验收：`node --test test/contract-activation.mjs test/schema.mjs` 在 `npm test` 内跑通，输出 TAP。

**J4（G9-4，P2）规模基线**
- 落点：新增 `test/scale.mjs`：生成 200 叶树，断言 `syncPlanState` < 50 ms、`saveRuns` < 100 ms、序列化体积 < 2 MB；面板侧用 `test/render-preview.mjs` 记录渲染次数上限。
- 验收：基线数字写进测试，超出即红；数字变动必须在 PR 说明原因。

**J5（G9-5，P2）一条真实点击流**
- 落点：用可选浏览器依赖（无依赖时 skip）跑「列表 → 详情 → 暂停 → 继续」点击流，断言请求序列（`/state` → `/pause` → 停止轮询 → `/resume`）与关键 DOM 文本；不引入 CI 强制。
- 验收：本地跑通并留截图/日志到 `test/out/`（已 gitignore）。

### 9.8 预期收益

- **数据形状从「约定」变「可验证」**：schema 校验让落盘/接口漂移在写入时就暴露，而不是等面板渲染失败或迁移读错。
- **DSH 升级可预警**：activation 选项变成纯函数后，八个字段有快照；真实类型变化时至少能 `SKIP` 变红或输出 diff。
- **规模有基线**：200 叶的耗时/体积门槛防止「功能对但越跑越卡」。
- **测试信息质量提升**：`node:test` 的断言输出与过滤能力替代自研 `check` 的字符串 detail，迁移可以按新文件渐进。

### 9.9 优先级：P1

**节级优先级：P1。** 本节不改行为，但 G9-1 / G9-2 是「结论可信度」的地基：schema 校验保护 §7 的原子落盘与迁移，activation 契约保护 §3 的唯一出口。它们越晚做，后面每一节的改动越难验证；而它们本身成本低（两个纯函数 + 两个测试文件），没有理由排到 P2。J3–J5 属于测试体验与规模回归，随 P2 收尾。

---

## 10. 自迭代闭环

### 10.1 现状

- **环内自迭代（自动）**：单个叶子内 `executor → verifier → reflector → executor`，最多 3 次尝试；第 2、3 次的 executor prompt 带上一轮 reflector 的诊断；失败叶子标 `fail` 并记一条「放弃」step，run 收 `partial`，兄弟不受影响。
- **环间自迭代（人工触发）**：`partial` / `error` / `paused` 结束后由用户发起 resume（工具参数、`POST /resume`、面板失败卡三选一），跳过 done 子树、只重跑失败与 pending 叶子，新一轮预算；没有任何自动 resume。
- **软入口**：注册进 systemPrompt 的 `dsh-autoharness/guide` 段落，告诉主 agent 何时该用、闭环与预算口径；它只影响行为倾向，不能被测试断言。
- **已有 dogfooding 痕迹**：`.autoharness-notes/` 留有本项目自身用五阶段流程做 P1–P10 的基线/验收/日志，说明闭环被真实用过。
- **缺三样东西**：① 任务模板——工具 schema 只有 `task` / `type` / `acceptance` / `cwd`，每次都要重写验收；② 指标——run 上没有 `usage` / `metrics` / `attemptsTotal` / `retryRate`，无法回答「这版比上版强多少」；③ 门禁与回归任务集——`npm test` 只保证代码，不保证「给定任务集能否完成」，prompt / 拆解策略改动没有客观验收。

### 10.2 代码证据

| 位置 | 行内容（关键片段，已复核） | 说明 |
|---|---|---|
| `index.js:987` | `var maxAttempts = 3;` | 环内迭代上限，硬编码 |
| `index.js:994` | `while (!passed && attempts < maxAttempts) {` | 环内唯一循环 |
| `index.js:996` | `var ePrompt =` | 首次 / 修复两种 prompt |
| `index.js:999` | `"…诊断建议：" + feedback + "。请修复叶子节点 …` | 诊断注入下一次 executor |
| `index.js:1000` | `var eRes = await spawn("executor", ePrompt);` | 每次尝试起 executor |
| `index.js:1001` | `state.steps.push({ agent: "executor", label: (attempts === 1 ? "执行 " : "修复 ") + leaf.id, …` | 第 2、3 次不可区分 |
| `index.js:1035` | `passed = judgeVerdict(vText, state.type);` | 判定是独立纯函数 |
| `index.js:1049` | `if (!passed && attempts < maxAttempts) {` | 还有次数才反思 |
| `index.js:1052` | `feedback = extractText(rRes && rRes.output);` | reflector 覆盖 feedback |
| `index.js:1056` | `leaf.status = passed ? "done" : "fail";` | 叶子终态 |
| `index.js:1058` | `state.steps.push({ agent: "verifier", label: "放弃 " + leaf.id, …` | 放弃单独记账 |
| `index.js:1093` | `var budgetExhausted = false;` | 预算耗尽收 partial |
| `index.js:1141` | `state.status = state.tree.status === "done" ? "done" : "partial";` | run 级只有 done/partial |
| `index.js:664` | `task: { type: "string", description: "任务描述" },` | 工具参数：无模板 |
| `index.js:719` | `if (resumeId) {` | 环间入口（工具） |
| `index.js:1193` | `systemPrompt.section({` | 软入口注册 |
| `index.js:1206` | `执行闭环：叶子按数组顺序串行 → executor 实现 → …` | 对外闭环口径 |
| `client.js:861` | `"不会自动重试…需要你手动发起续跑。"` | 环间人工在环 |
| `test/integration-recursive.mjs:310` | `eq("场景2: 失败叶子重试 3 次", …)` | 3 次被锁定 |
| `test/integration-recursive.mjs:311` | `eq("场景2: 失败叶子反思 2 次", …)` | 2 次反思被锁定 |
| `test/integration-recursive.mjs:313` | `check("场景2: steps 有放弃记录", …)` | 放弃可见 |
| `README.md:25` | `up to 3 attempts per leaf; a failure produces a reflector diagnosis…` | 文档口径 |
| `README.md:237` | `A run that ended as partial or error does not retry by itself…` | 不自动重试口径 |
| `.autoharness-notes/acceptance.md:22` | `- 各套件汇总：verdict 11、plan-tree 104…` | dogfooding 记录（旧数字） |

### 10.3 外部参考

- [Voyager: An Open-Ended Embodied Agent with Large Language Models](https://arxiv.org/abs/2305.16291) — Wang et al., 2023, arXiv:2305.16291。Voyager 由自动课程、可执行代码技能库、以及结合环境反馈 / 执行错误 / 自验证的迭代提示组成，使能力跨任务累积。本项目的自迭代只发生在单个叶子内，反思不跨叶子、不跨 run 沉淀；该文是设计「经验库 / 模板库」的参照——先有可复用的成功技能，才谈得上跨任务自迭代。
- [Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) — Anthropic 官方工程博客。把上下文视为有限资源，讨论 compaction、结构化笔记、子 agent 上下文隔离等做法。本项目已把 planner 上下文压到「整体任务 + 当前节点」，但模板与经验注入必须带长度上限，否则「越多越有用」的错觉会反过来挤掉验收约束；该文给出压缩与隔离的具体做法。
- [Lost in the Middle: How Language Models Use Long Contexts](https://arxiv.org/abs/2307.03172) — Liu et al., 2023, arXiv:2307.03172。研究发现相关信息位于长上下文中部时模型表现明显下降，首尾位置更好。这支持把 `verify` / 验收标准 / 模板门禁放在 prompt 的显眼位置，并警惕长 acceptance 或经验库注入把关键约束推到中段。

### 10.4 完备性：2/5

环内闭环结构完整且有测试锁定：3 次尝试、2 次反思、放弃 step、失败不阻塞兄弟、run 收 partial，这些语义都被 `test/integration-recursive.mjs` 场景 2 钉住；把「环间迭代交给人工」也是清晰的设计。但「自迭代」的另外三件基础设施——可复用的任务模板、可比较的指标、能挡住退化的门禁与回归任务集——都不存在：没有 `usage` / `attempts` 落库，没有成功率定义，没有评测集。2 分给的是「能跑，但不可度量、不可复用」。

### 10.5 合理性：3/5

「环内自动 3 次 + 环间人工」是保守且正确的选择：没有外部反馈时让模型无限自我循环只会烧预算（§4 引用的 2310.01798 已经说明自纠的局限），把「要不要继续」交回人是合理的止损。扣分在**不可度量**：没有指标就无法判断一次 prompt / 拆解改动到底是变好还是变坏，所谓自迭代只能靠感觉；而模板、指标、门禁三者恰恰是把「人肉迭代」升级成「可运营闭环」的最低成本手段。

### 10.6 缺口

| 编号 | 缺口 | 证据 | 后果 | 优先级 |
|---|---|---|---|---|
| G10-1 | 无任务模板 / 复用入口 | `index.js:664`–`index.js:668` | 每次重写 task / acceptance；同类任务无法沉淀，成功率不可比较 | P1 |
| G10-2 | 无指标落库与定义 | `index.js:742`–`index.js:759`、`index.js:987`–`index.js:1060` | 没有成功率 / 调用数 / 时长 / 重试率 / 用户修正次数字段；无法回答「这版比上版强多少」 | P1 |
| G10-3 | 反思不跨叶子 / 跨 run 复用 | `index.js:1049`–`index.js:1054` | 同类失败在下一个叶子 / 下一次 run 重新踩；无经验库（与 G5-5 同源） | P2 |
| G10-4 | 无回归任务集与门禁 | `package.json:36` | `npm test` 只验证代码，不验证「给定任务集能否完成」；prompt 改动无客观验收 | P1 |
| G10-5 | 环间迭代完全人工 | `client.js:861`、`index.js:626`–`index.js:630` | 长任务失败后必须有人值守，无法夜间自动收敛 | P2 |

### 10.7 优化方案

**K1（G10-1，P1）任务模板**
- 落点：新增 `templates/<id>.json`（6 个内置：`code-feature` / `code-test` / `docs` / `data-report` / `research-brief` / `design-review`），字段与合并规则见文末「自迭代闭环设计」；工具 schema（`index.js:664`–`index.js:668`）加 `template` 与 `vars`，`startHandler`（`index.js:517`）同样接受；`GET /autoharness/api/templates` 给面板下拉。
- 模板实例化是纯本地展开，**0 次子代理调用**；显式参数覆盖模板默认值，未知模板返回 400 并列出合法 id。
- 验收：新增 `test/templates.mjs`：默认值合并、显式覆盖、未知模板 400、展开后 `state.template = {id, version}`。

**K2（G10-2，P1）五个指标落库**
- 落点：`execute` 收口处（`index.js:1139`–`index.js:1143`）写 `state.metrics = { calls, byRole, elapsedMs, activeMs, leafTotal, leafDone, leafFail, attemptsTotal, retryRate, resumes, userCorrections }`；终态 run 追加一行到 `~/.dsh/autoharness-metrics.jsonl`（`schemaVersion` + 固定键序，便于 diff）。
- 指标定义与公式见文末设计，**先写死口径再实现**，避免「成功率」在不同报表里算法不同。
- 验收：`test/integration-recursive.mjs` 断言 `attemptsTotal` 等于 steps 里「修复」次数之和；`metrics.jsonl` 行数与终态 run 数一致。

**K3（G10-3，P2）失败经验库**
- 落点：失败叶子收口时把 `{ type, goalPattern, verifyPattern, failureClass, fix }` 写入 `~/.dsh/autoharness-lessons.jsonl`；planner / executor prompt 只注入同类型 top-3，总长 ≤ 600 字符（与 G2-4 的截断策略对齐，注入必须产生 warning）。
- 验收：第二次同类任务的 prompt 含 lesson 文本；注入超长时 `prompt-truncated` warning 命中。

**K4（G10-4，P1）回归任务集 + 门禁**
- 落点：新增 `eval/tasks/*.json`（≥10 个，覆盖 code / doc / data / research 四类）与 `eval/run.mjs`：用假 subagents 回放固定输出（复用 `test/integration-recursive.mjs:108` 的桩模式），不烧真实模型；门禁阈值与流程见文末。
- 验收：`node eval/run.mjs --replay` 输出五个指标；故意改坏 planner prompt 时门禁脚本以非 0 退出。

**K5（G10-5，P2）半自动环间迭代（默认关）**
- 落点：`autoResume: { maxRounds: 2, onlyOn: "partial" }`，默认 `maxRounds: 0`；开启时 partial 后仅自动 resume 一次失败叶子集（不重跑 done），每 run 最多 2 轮，且受 §3 C1 的 run 级预算约束；每轮写 step 说明「自动续跑第 N 轮」。
- 验收：`test/integration-recursive.mjs` 断言 2 轮后停止、总调用不超 `maxRunCalls`；关闭时行为与现在完全一致。

### 10.8 预期收益

- **从「能自迭代」到「可度量地自迭代」**：成功率、调用数、时长、重试率、用户修正次数五个指标可比较，任何 prompt / 拆解 / 预算改动都有前后对照。
- **模板降低启动成本**：常见任务从「每次重写验收」降为一次选择，验收质量稳定，也便于按模板统计成功率。
- **回归门禁挡住退化**：`eval/run.mjs --replay` 零真实调用即可判断「这次改动有没有把任务集跑坏」，比人工抽查可靠。
- **经验可累积（P2）**：失败教训从「只喂下一次 executor」变为「跨 run 可查」，为减少重复失败提供数据。
- **夜间长任务有界自动收敛（P2，默认关）**：把「必须有人点继续」变成「有界重试」，同时保留人工主动停的开关。

### 10.9 优先级：P1

**节级优先级：P1。** 本节不是「会判错」的缺口——环内闭环本身是对的，人工在环也是合理的止损——但它是把前九节的改造变成「可持续变好」的前提：没有指标和门禁，§2–§9 的每次调整都只能靠人工抽查，自迭代就退化成「凭感觉改 prompt」。K1 / K2 / K4 同批（模板给出任务集，指标给出比较维度，门禁给出通过标准），K3 / K5 留到 P2。

---

## 全局优先级排序（P0 → P1 → P2）

**口径**：P0 / P1 / P2 判据沿用文首（P0 = 会让判定结论出错、成本失控或正确性边界被突破；P1 = 显著影响成功率 / 可观测性 / 可运维性；P2 = 文档、体验、性能）。本节只做跨 §1–§10 的统一排序，动作细节回各节；判分与批次只是建议，落地时以依赖关系为准。合计 **4 项 P0、30 项 P1、15 项 P2**（共 49 项，与十节的整改动作总数一致）。

### P0（4 项，无人值守运行前必须完成）

| 顺序 | 动作 | 节 | 为什么是 P0 | 前置 |
|---:|---|---|---|---|
| 1 | **D1** 判定口径合一（无 VERDICT → FAIL） | §4 | 唯一直接决定「成功 / 失败」布尔值的缺口；同一输出可因末尾措辞翻判 | 无。先做，它会改写 `test/verdict.mjs` 的回归基线 |
| 2 | **B1** 验收标准不静默截断（首尾双保 + warning） | §2 | planner 与 verifier 看到的契约不一致时，系统仍会给出 `done` | 无。与 D1 共享「run 级事实源」 |
| 3 | **C1** run 级成本账本 + 硬上限 | §3 | resume 重置预算 → N × 90，成本无上界，且没有累计用量可审计 | 依赖 B1 保留的原文 acceptance（同一事实源） |
| 4 | **H1** run 租约 + 幂等续跑 | §7 | 两个会话同时 resume 同一 run 会双执行、steps / 状态互相覆盖，成本与结论同时失真 | 复用 C1 的 run 级字段；H1 可先用 `lease` 独立落地 |

**落地顺序固定为 D1 → B1 → C1 → H1。** 前三个分别把「判定、契约、成本」收成单一事实源；H1 依赖 C1 的 run 级字段与 `saveRuns` 时序，放在最后。四件都必须在任何 P1 之前完成，因为它们会移动后续所有回归的基线。

### P1（30 项，按工作流分组）

| 组 | 动作 | 同批理由 / 依赖 |
|---|---|---|
| 入口与文档 | **A1、A2、A4** | 便宜且立刻止损；A4 的文档同步与 A1 / A2 同批，避免文档再次落后 |
| 规划与契约 | **B2、B3、B4** | B3 的 resolver 被 F3 / E4 复用；B4 的 EWMA 与 F4 共用 `state.costModel` |
| 成本与预算 | **C2、C3、C5 → F1、F2、F3、F4 → I3** | C 组先把 usage / 角色 / 超时落库，F 组再加权重、墙钟与容量预估，I3 最后把数据画到面板上 |
| 验证与修复 | **D2、D3、D5 → E1、E2、E3、E4** | D2 的 `EVIDENCE_JSON` 与 C2 的产物摘要必须同批（否则 evidence 仍可编造）；E3 依赖 D5 的 `verifyQuality` |
| 状态与面板 | **H2、H3、H4 → I1** | H2 / H3 先让落盘可恢复、可迁移，I1 再统一 partial 语义；I3 已在成本线内 |
| 数据与测试 | **J1、J2** | J1 保护 §7 的落盘与 §9 的形状；J2 保护 §3 的唯一出口 |
| 自迭代 | **K1、K2、K4** | 模板给出任务集、指标给出比较维度、门禁给出通过标准，三者同批才有意义 |

**P1 内的建议顺序**：先做「同批依赖」里的左侧动作（A1 / A2 / B2 / C2 / D2 / H2 / J1 / K1），右侧动作跟随；I3 在 F1 之后，E3 在 D5 之后，任何跨组动作以「不阻塞 P0」为原则。

### P2（15 项，收尾）

| 组 | 动作 | 说明 |
|---|---|---|
| 调度与失败出口 | **A3、C4、E5** | 并发闸门 / 兄弟并行 / 失败聚合；都不改变对外契约 |
| 规划与验证边角 | **B5、D4** | 深度到限的弱契约标记、兜底判定若保留则结构化 |
| 预算与状态边角 | **F5、H5** | 会话配额（默认关）、cancel 与 pause 分离 |
| 面板体验 | **I2、I4、I5** | 文案、可访问性、增量轮询与筛选 |
| 测试体验 | **J3、J4、J5** | `node:test` 渐进迁移、规模基线、真实点击流 |
| 自迭代增强 | **K3、K5** | 经验库、半自动环间迭代（默认关） |

**批次建议**：第 1 批 4 个 P0；第 2 批 P1 的「入口 / 规划 / 成本 / 验证 / 状态 / 测试 / 自迭代」七组按上表顺序推进；第 3 批 P2 收尾。每批交付定义沿用「实施顺序与整体验收」：有能在回退实现时变红的测试、新行为在 `steps` / `warnings` 可见、文档同批更新。

---

## 自迭代闭环设计（任务模板 / 指标 / 门禁 / 回归流程）

目标：把现在「跑一次 → 人看一眼 → 凭感觉改 prompt」的循环，变成**可复用（模板）、可比较（指标）、可拦截（门禁）、可复现（回归流程）**的闭环。以下设计都是新增，`eval/` 与 `templates/` 目录当前不存在，落地时按此实现。

### 1. 任务模板

**位置与形态**：`templates/<id>.json`，由 `autoharness_run` 的 `template` + `vars` 参数实例化；面板向导提供同一份下拉。模板只提供默认值，**显式参数优先**；实例化是纯本地展开，0 次子代理调用。

```json
{
  "id": "code-test",
  "version": 1,
  "title": "为现有代码补测试",
  "type": "code",
  "taskTemplate": "在 {{cwd}} 为 {{target}} 补测试：覆盖 {{cases}}；只新增测试文件，不改实现。",
  "acceptance": [
    "{{testCommand}} 退出码为 0，且新增用例数 ≥ {{minCases}}",
    "git diff 中只出现测试文件（实现文件 0 改动）",
    "新增用例覆盖验收里列出的每个行为"
  ],
  "verifyHints": ["先跑一次全量测试记录基线", "再跑新增用例并贴 exit code"],
  "defaults": { "testCommand": "npm test", "minCases": 3, "maxAttempts": 3, "maxCalls": 60 }
}
```

**内置六个模板**（先覆盖最常用的任务形状）：

| 模板 id | 类型 | 默认验收（节选） | 建议调用上限 |
|---|---|---|---:|
| `code-feature` | code | 主命令 `MAIN_EXIT: 0`；`git diff` 可见；不引入未声明依赖 | 90 |
| `code-test` | code | 测试全绿且新增用例数达标；实现文件 0 改动 | 60 |
| `docs` | doc | 章节齐全、无 TODO / 占位、与提纲逐条对应 | 40 |
| `data-report` | data | 文件可解析、字段集匹配、数值范围合理、无异常缺失 | 50 |
| `research-brief` | research | ≥3 条可查来源（`SOURCES_JSON`）、关键论断有出处 | 50 |
| `design-review` | design | 对照检查清单逐项通过、关键元素不重叠 | 60 |

**合并规则**（写进契约，避免歧义）：① 显式 `task` / `type` / `acceptance` / `cwd` 覆盖模板同名默认；② `vars` 只做 `{{name}}` 文本替换，`{{cwd}}` 由同名参数自动填充，其余缺失变量即 400 并列出缺哪个；③ `acceptance` 若显式给出则**整段替换**模板验收（不做拼接，避免两份验收互相矛盾）；④ 模板 `version` 落进 `state.template`，指标按「模板 + 版本」聚合，改模板等于开新版本而不是悄悄改变历史口径。

**为什么不做「模板即 prompt」**：模板若把整段 prompt 写死，planner / verifier 的策略就无法独立演进，指标也分不清是模板变了还是 prompt 变了。模板只固定**任务与验收的形状**，执行策略仍由 §2 / §4 的代码控制。

### 2. 指标（五个，先定口径再实现）

所有指标从**确定性字段**计算（`verdict`、`attempts`、`spawn` 计数、时间戳、人工事件），不引入 LLM 评审，避免「用同一个模型当裁判」。每个终态 run 追加一行到 `~/.dsh/autoharness-metrics.jsonl`；`state.metrics` 是运行中的实时值。

| 指标 | 定义与公式 | 数据来源 | 用途 |
|---|---|---|---|
| **成功率** `successRate` | `done / (done + partial + error)`；`interrupted` 与 `paused` 不计入分母，单列；可按 `template` / `type` / 模板版本分组 | run 终态（`index.js:1141`） | 判断「这版是不是更能把任务做完」 |
| **调用数** `calls` | `Σ spawn`；同时记 `byRole:{planner,executor,verifier,reflector}` 与 `cost`（F2 权重）；报 P50 / P90 | `index.js:782`–`index.js:789` 计数点 | 判断「完成同样的事是不是更便宜」 |
| **时长** `durationMs` / `activeMs` | `finishedAt - createdAt`；`activeMs = durationMs - pausedMs`（pause→resume 区间累计） | `createdAt` / 终态时间 / `pauseRequestedAt` / `resumeRequestedAt` | 区分「慢」与「被暂停拖长」 |
| **重试率** `retryRate` | `(Σ attempts - startedLeaves) / startedLeaves`（额外尝试占比）；同时记 `retryShare = attempts>1 的叶子 / startedLeaves`；两个口径都落库，报表只用一个并注明 | `index.js:987`–`index.js:1058` 的 `attempts` | 判断「一次通过率」是否下降 |
| **用户修正次数** `userCorrections` | `manualResumes + contractEdits`：人工发起的 resume 次数（不含 K5 自动续跑）+ 人工修改 task / acceptance / verify / 模板的次数 | `resumeHandler`（`index.js:613`）、面板重提（`client.js:1295`）、契约编辑事件 | 衡量「系统还需要人多深地介入」 |

**JSONL 行格式**（固定键序，便于 diff；`schemaVersion` 与 `RUN_SCHEMA_VERSION` 对齐）：

```json
{"schemaVersion":2,"runId":"run-…","template":"code-test","templateVersion":1,"type":"code","status":"partial","calls":63,"cost":91,"byRole":{"planner":1,"executor":18,"verifier":30,"reflector":14},"durationMs":4521000,"activeMs":3980000,"leafTotal":12,"leafDone":10,"leafFail":2,"attemptsTotal":19,"retryRate":0.58,"retryShare":0.5,"resumes":1,"userCorrections":2,"warnings":3,"at":"2026-11-30T01:00:00.000Z"}
```

**反例也算指标**：`error` 与 `partial` 都要落库（否则成功率会被「只统计成功的 run」抬高）；`interrupted` 单列，避免把「用户关进程」算成系统失败。

### 3. 门禁（分层，按改动类型选择）

| 层 | 触发时机 | 命令 / 动作 | 通过阈值 | 失败动作 |
|---|---|---|---|---|
| **L0 单测** | 每次提交、每批 | `npm test`（现有 6 harness + 新增 schema / templates / contract） | 全绿；新增测试必须在回退实现时变红 | 阻断合并 |
| **L1 回放 eval** | 每次改 planner / verifier / reflector prompt、拆解策略、预算、模板 | `node eval/run.mjs --replay`（假 subagents 回放固定输出，0 真实调用） | `successRate ≥ baseline`；`calls ≤ baseline × 1.10`；`retryRate ≤ baseline`；`durationMs ≤ baseline × 1.20`；`schema-invalid = 0` | 阻断；输出 `eval/diff.json` 指明哪项越界 |
| **L2 真模型 smoke** | 每批交付前 | `node eval/smoke.mjs --tasks 3`（code / doc / data 各 1 个，真实子代理） | 3/3 完成且产物人工确认；`calls ≤ baseline × 1.5`（真模型方差）；无 `schema-invalid` | 记录到 `metrics.jsonl`，人工决定回滚 |
| **L3 趋势** | 每周 | `node eval/trend.mjs --days 7` 读 `metrics.jsonl` | 成功率下降 > 5pp，或 P90 `calls` 上升 > 20%，或 `retryRate` 上升 > 10pp | 开 issue；回滚最近一次 prompt / 预算 / 拆解改动 |

**改动类型 → 必过门禁**：

| 改动 | L0 | L1 | L2 | L3 |
|---|:---:|:---:|:---:|:---:|
| prompt / 拆解 / 模板 | ✅ | ✅ | 每批 | ✅ |
| 预算 / 状态 / 落盘 | ✅ | ✅ | — | ✅ |
| 面板 / 文案 | ✅（含 panel harness） | — | 人工看 1 个 run | — |
| 文档 / 注释 | ✅（docs-drift） | — | — | — |

**门禁的边界**：L1 用回放，不追求「模拟真实模型」；它只保证「同样的输入，系统的决策路径与指标没有退化」。`durationMs` 的阈值只在固定机器 / 同一回放环境内比较，跨机器时以 `calls` 与 `retryRate` 为准。真模型效果只放 L2 与 L3，且必须人工确认——不把有方差的指标设成 CI 硬门禁，否则会出现「为了过门禁改测试而不是改系统」。

### 4. 回归测试流程

1. **基线快照**：`eval/baseline.json` 记录 `{commit, templatesVersion, taskSetVersion, metrics:{successRate, callsP50, callsP90, durationP50, retryRate, userCorrections}}`。基线只在「门禁通过 + 人工确认」后更新，且保留上一版到 `eval/baseline.prev.json`。
2. **本地回归**：`npm test`（L0）→ `node eval/run.mjs --replay`（L1），两步都必须非 0 退出即停。
3. **差异审阅**：`node eval/diff.mjs eval/baseline.json eval/latest.json` 输出五个指标的前后表与越界项；任何一项越门禁即失败，不允许「先合并再补」。
4. **真模型 smoke**：对 code / doc / data 各跑 1 个模板任务（L2），把 `metrics.jsonl` 新行与基线对比；人工抽看 1 个 run 的面板（失败叶 / 续跑卡 / 暂停）与产物。
5. **归档**：通过后更新 `eval/baseline.json`、在 `CHANGELOG.md` 记「模板 / 指标 / 门禁」变化、把本次 `metrics.jsonl` 行冻结到 `eval/runs/<date>/`。
6. **回滚**：门禁红时 revert 最近一次 prompt / 预算 / 拆解改动；`eval/baseline.json` 不回滚（避免「把基线改成能过」），失败记录留在 `eval/failures/`，下一次回归必须解释为什么又绿了。
7. **周期**：每批一次 L0 + L1 + L2；每周一次 L3；每个大版本（如 2.2 → 2.3）重跑全部模板并更新基线。

**回归任务集**：`eval/tasks/*.json` ≥10 个，覆盖 code（补测试 / 修 bug / 小功能）、doc（结构补齐）、data（校验与报告）、research（来源核对）；每个任务固定「初始产物 + 预期验收 + 允许的调用上限」，回放模式下用固定 planner / executor / verifier 输出，确保可复现。任务集本身也版本化（`taskSetVersion`），新增任务不算回归失败，删除或修改任务必须写进基线变更记录。

### 5. 与现有代码的衔接点

| 设计 | 落点 | 说明 |
|---|---|---|
| `template` / `vars` 参数 | `index.js:664`–`index.js:668`；`startHandler`（`index.js:517`） | 与现有 `task` / `acceptance` 同层；未知模板 400 |
| `state.metrics` | `index.js:1139`–`index.js:1143` 收口前 | 与 `state.usage`（F1）同一处写；`saveRuns` 后追加 JSONL |
| `manualResumes` | `resumeHandler`（`index.js:613`）与 `execute` resume 分支（`index.js:719`） | 只统计人工发起（面板 / 工具 resume），排除 K5 自动续跑 |
| `contractEdits` | 面板重提（`client.js:1295`）与契约编辑事件 | 没有编辑入口时先只统计「重提」 |
| 失败经验 | `index.js:1049`–`index.js:1054` | 反思输出旁路写 `lessons.jsonl`，不改变现有 feedback 链 |
| 回放 eval | 复用 `test/integration-recursive.mjs:108` 的假 activation 模式 | 不新造第二套桩，避免漂移 |
| 门禁脚本 | `package.json:36` 增 `eval` / `eval:smoke`，**不**塞进 `test` | 真实模型 smoke 不能进 CI 的默认 `npm test` |
| 面板指标 | `client.js:840`–`client.js:889` 失败卡 + 详情进度卡 | 显示成功率所在批次、调用数、重试率 |

### 6. 边界与不做

- **不自动 resume**：保持 `client.js:861` 的「失败不自动重试」安全设计；K5 的半自动续跑默认 `maxRounds: 0`，开启也必须受 run 级预算约束，且每轮写 step。
- **不用真模型当 CI 硬门禁**：L1 用回放，L2 只 smoke + 人工；成功率这类有方差的指标只做趋势告警（L3），不做阻断。
- **不自建 LLM-as-judge 优化器**：指标只取确定性字段，避免「优化裁判」而不是「优化系统」；判定质量仍由 §4 的 `judgeVerdict` 与 rubric 负责。
- **模板不写死验收命令**：用 `{{testCommand}}` 变量注入，避免一个模板把错误命令传播到所有同类任务；变量缺失直接 400。
- **经验库有上限**：只注入同类型 top-3、总长 ≤ 600 字符，超长产生 `prompt-truncated` warning（与 §2 B1 的截断策略一致），避免「经验越多越挤掉验收」。
- **不承诺指标立刻改善**：模板 / 指标 / 门禁的第一版只建立「可测量」，阈值先用现有 474 例与手头 run 的实测值定基线，再谈优化目标。

---

## 实施顺序与整体验收

### 批次

> 完整清单与分组见前面「全局优先级排序（P0 → P1 → P2）」；下表是交付顺序视图，补充每批的理由。

| 批次 | 内容 | 理由 |
|---|---|---|
| **第 1 批（P0 止血）** | D1（判定口径）→ B1（验收不截断）→ C1（run 级成本）→ H1（run 租约） | 四者共享「run 级单一事实源」：D1 需要唯一判定函数、B1 需要原文 acceptance、C1 需要累计 usage、H1 需要 lease 与 `saveRuns` 时序。D1 先做，因为它会改写 `test/verdict.mjs` 的回归基线 |
| **第 2 批（P1 主升）** | A1 / A2 / A4、B2 / B3 / B4、C2 / C3 / C5、D2 / D3 / D5、E1–E4、F1–F4、H2–H4、I1 / I3、J1 / J2、K1 / K2 / K4 | 七组按「入口 → 规划 → 成本 → 验证 → 状态 → 测试 → 自迭代」推进；F1 与 I3 同批（先有 usage 再画预算条），E3 依赖 D5，J1 保护 H2 / H3 |
| **第 3 批（P2 收尾）** | A3、B5、C4、D4、E5、F5、H5、I2 / I4 / I5、J3–J5、K3 / K5 | 不改变对外契约；A3 / C4 涉及调度语义，H5 引入新终态，最后做 |

### 每项动作的交付定义

1. 有对应测试，且**故意回退实现时测试会红**（不接受「只加断言不断言失败路径」）。
2. 新行为在 `steps` 或 `warnings` 里可见（本项目已有 `addWarning`、`state.warnings` 两条通道，不需要新机制）。
3. `docs/ARCHITECTURE.md` 与实现同批更新；路由/向导/轮询三处由 `test/docs-drift.mjs` 兜住。

### 整体验收

- `npm test` 全绿（当前 6 个脚本，`package.json:36`），新增测试脚本（`test/schema.mjs` / `test/templates.mjs` / `test/contract-activation.mjs` / `test/scale.mjs`）挂进同一条链。
- 新增断言覆盖：`enum` / `AH_BAD_CWD` / 409 单飞 / `prompt-truncated` / `parse-error` / 预算 resolver / EWMA cap / `usage.calls` 与 `byRole` / `budget.remaining` / lease 409 与过期 / 原子落盘与 `.corrupt-*` / `schemaVersion` 迁移 / `template` 合并与 400 / 角色超时 / `EVIDENCE_JSON` / 无 VERDICT → FAIL / `SOURCES_JSON` / `attemptsAvg` / `VERIFY_INVALID` replan / `state.summary.failed` / partial 不计入完成 / `progressbar` 与 `aria-live`。
- 人工检查：用同一段「无 VERDICT + 建议后续通过 CI 补齐」的输出跑一次 `judgeVerdict`，必须 FAIL；用不存在的 cwd 跑一次 `autoharness_run`，必须 0 次 spawn 且 run 记 error；resume 两次后 `state.usage.calls` 必须单调累加而非重置；同一 run 并发两次 resume，第二次必须 409 且 `spawn` 总数不翻倍；注入半截 JSON 后 `/state` 必须报 `store.ok=false` 且留下 `.corrupt-*`；面板上 partial 不得出现在「已完成」组。

### 未覆盖 / 已知局限

- 本文的动作都基于静态审计与手写桩测试（`test/integration-recursive.mjs:108`），未接真实 DSH 子代理跑端到端；C2 / C3 的「角色只读 / 超时」依赖 `startActivation` 是否暴露工具白名单，落地前需先确认该 API 能力，否则只能退化为「摘要审计」。
- §6–§10 同样只做静态核对：`eval/`、`templates/` 与门禁脚本是设计目标，尚未实现；H1 的 90 s 租约 TTL 需要在真实 DSH 进程崩溃 / 重启场景下验证，F3 的墙钟上限需要确认 DSH 工具超时是否可被 run 级设置覆盖。
- 未运行 `npm test`（会写 `test/out/`），未重新实测外部链接（沿用 `docs/audit/external-refs.md` 的 2026-11-30 抓取记录，23/23 HTTP 200）。

---

## 附：本文自检方式与命令兼容性

**自检结果（2026-11-30，本机）**：10 节齐全，每节九项（现状 / 代码证据 / 外部参考 / 完备性 / 合理性 / 缺口 / 优化方案 / 预期收益 / 优先级）齐备；全文共 **425 处 `path:line`**（含 `.mjs`；去重 202 个），全部文件存在、行号未越界。其中 §1–§5 区域 196 处 / 110 个唯一（第一版按不含 `.mjs` 的口径为 168 处 / 87 个，本次把 `.mjs` 一并计入），§6–§10 新增 205 处 / 130 个唯一（与 §1–§5 重叠 39 个、净新增 91 个），尾部「全局排序 + 自迭代设计」22 处 / 20 个唯一，「实施顺序」2 处 / 2 个唯一（196 + 205 + 22 + 2 = 425）；§1–§5 的 74 条关键行另做了整行包含比对（72 条原样命中，2 条已按实际行文本修正口径），§6–§10 的全部 `path:line` 通过文件存在 + 行号越界校验、关键行逐行回读。23 条唯一外链全部落在 `docs/audit/external-refs.md` 的 2026-11-30 抓取集合内（23/23 HTTP 200）。

**可移植自检命令（本机实测输出 `sections 1-5 ok`）**：

```powershell
node -e "const fs=require('fs');const t=fs.readFileSync('docs/OPTIMIZATION-ROADMAP.md','utf8');for(let i=1;i<=5;i++){const m=t.match(new RegExp('^##\\s*'+i+'\\.([\\s\\S]*?)(?=^##\\s*\\d+\\.|(?![\\s\\S]))','m'));if(!m)throw new Error('missing section '+i);const b=m[1];for(const k of ['现状','代码证据','外部参考','完备性','合理性','缺口','优化方案','预期收益','优先级'])if(!b.includes(k))throw new Error('section '+i+' missing '+k);if(!/https?:\/\//.test(b))throw new Error('section '+i+' no link');if(!/[A-Za-z0-9_\/.-]+\.(ts|tsx|js|json|md):\d+/.test(b))throw new Error('section '+i+' no file:line');if(!/完备性[:：\s]*[1-5]/.test(b))throw new Error('section '+i+' no completeness score');if(!/P[012]/.test(b))throw new Error('section '+i+' no priority');}console.log('sections 1-5 ok')"
```

**§6–§10 + 尾部自检命令（本机实测输出 `sections 6-10 + tail ok`）**：

```powershell
node -e "const fs=require('fs');const t=fs.readFileSync('docs/OPTIMIZATION-ROADMAP.md','utf8');for(let i=6;i<=10;i++){const m=t.match(new RegExp('^##\\s*'+i+'\\.([\\s\\S]*?)(?=^##\\s*\\d+\\.|(?![\\s\\S]))','m'));if(!m)throw new Error('missing section '+i);const b=m[1];for(const k of ['现状','代码证据','外部参考','完备性','合理性','缺口','优化方案','预期收益','优先级'])if(!b.includes(k))throw new Error('section '+i+' missing '+k);if(!/https?:\/\//.test(b))throw new Error('section '+i+' no link');if(!/[A-Za-z0-9_\/.-]+\.(ts|tsx|js|json|md):\d+/.test(b))throw new Error('section '+i+' no file:line');}const tail=t.search(/P0[\s\S]*P1[\s\S]*P2/);if(tail<0)throw new Error('no P0/P1/P2 list');for(const k of ['自迭代闭环','任务模板','成功率','调用数','时长','重试率','用户修正','门禁','回归'])if(!t.includes(k))throw new Error('tail missing '+k);console.log('sections 6-10 + tail ok')"
```

**与任务给出的单行命令的差异**：任务版把三处正则写成 `\\/` 字面量、把构造用的字符串写成 `'\\s*'` / `'\\.'` / `'\\d+'`，这两类反斜杠要求**相反**的折叠行为，无法在同一个 shell 里同时成立：

- **PowerShell / cmd**：`\\` 原样交给 node，正则字面量 `/https?:\\/\\//` 被解析成「转义反斜杠 + 正则提前闭合」，直接 `SyntaxError: Invalid regular expression flags`。这与目标文件内容无关——把命令里的目标换成 `package.json` 同样报错，可复现；
- **POSIX shell**：`\\` 折叠为 `\`，字符串里的 `\\s` / `\\d` 退化成 `s` / `d`，于是 `^## N.` 与 `file:line` 两处校验同时失效。

本次还用 `execFile` 把命令体原样作为 argv 交给 node（完全不经过 shell）复现：仍是 `SyntaxError: Invalid regular expression flags`，说明问题在 JS 语法本身而不是 shell 转义。§6–§10 的任务版除了同样的问题，尾部的 `/P0[\s\S]*P1[\s\S]*P2/` 还是单反斜杠（这一处本身在两种 shell 下都成立）；实际自检统一使用上面两个语义等价（单反斜杠）的版本。`docs/audit/digest-01-05.md` 的「核对记录」也记录过同一类折叠缺陷，并给出同样的处理方式。
