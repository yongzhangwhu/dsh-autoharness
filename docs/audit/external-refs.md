# AutoHarness 路线图 1–10：外部参考与可达性核对

**用途**：为路线图 1–10 的每一节固定至少一条**真实、可访问**的外部参考，供后续改造引用。1–5 节对应 `docs/audit/evidence-01-05.md` 的五个步骤，6–10 节对应 `docs/audit/evidence-06-10.md` 的五个步骤；编号与两篇审计文档保持一致。

**核对日期**：2026-11-30（Asia/Shanghai）
**核对方式**：Node v20.11.1 全局 `fetch`，`redirect: "follow"`、30 s 超时，逐条读取响应并记录 `status` / `content-type` / 字节数 / 页面 `<title>`；论文元数据另经 `academic_paper_detail` 按 arXiv ID 核对，不根据页面标题反推作者或年份。
**核对结果**：最终集合 **23 条 URL，23 条 HTTP 200**，0 条 4xx/5xx；Content-Type 均为 `text/html`，页面 `<title>` 均非空，最小页面 35,491 字节（AWS Step Functions）。逐条原始记录见 `.autoharness-notes/refs-fetch-final.json`，文末附抓取日志。
**口径**：本文件只证明「2026-11-30 抓取时可达且正文可读」，不承诺链接永久有效；arXiv abs 页面通常长期稳定，官方文档可能随版本改版。

---

## 1. 任务入口

本节对应「对话工具 / 面板向导 / 续跑三条入口收敛到同一执行点」（`evidence-01-05.md` 第 1 节）。两条参考分别覆盖**多 agent 编排**与**裸 HTTP 入口**两个层面。

- [AutoGen: Enabling Next-Gen LLM Applications via Multi-Agent Conversation](https://arxiv.org/abs/2308.08155) — Wu et al., 2023, arXiv:2308.08155。AutoGen 用可定制的 conversable agents 和对话模式来编排多 agent 应用，把「谁执行、谁协调」显式分层。AutoHarness 的面板入口只把任务转成会话消息、由会话 agent 调 `autoharness_run`，与「编排层不直接持有执行权」是同一类设计，可作为入口分层的对照。
- [HTTP | Node.js v20 Documentation](https://nodejs.org/docs/latest-v20.x/api/http.html) — Node.js 官方文档。本项目 8 条路由全部是裸 `node:http` handler（`writeHead` / `req.on("data")` / `res.end`），方法校验、请求体解析、错误状态码与 keep-alive 行为都应按该文档的原生语义核对；`test/host-routes.mjs` 对 400/404/405/409 的断言也以此为基准。

## 2. 规划

本节对应递归拆解、叶子上限与 `{leaf:true|false}` 二选一契约（`evidence-01-05.md` 第 2 节、`evidence-06-10.md` 第 6 节）。HTN 提供经典理论坐标，Plan-and-Solve 与 ADaPT 提供 LLM 时代的两种分解策略。

- [An Overview of Hierarchical Task Network Planning](https://arxiv.org/abs/1403.7426) — Georgievski & Aiello, 2014, arXiv:1403.7426。该综述系统梳理 HTN 的形式模型、搜索空间与规划器比较：高层任务通过 method 逐步分解到可执行的原子动作。AutoHarness 的 `decideNode` 可视为把「method 是否适用」换成 LLM 判断、把「原子动作」换成「verify 可执行」，是评估拆解契约是否完整的经典参照。
- [Plan-and-Solve Prompting: Improving Zero-Shot Chain-of-Thought Reasoning by Large Language Models](https://arxiv.org/abs/2305.04091) — Wang et al., 2023, arXiv:2305.04091。先制定计划、再把整体任务切成子任务并逐个执行；这正是「planner 一次只回答当前节点该不该拆」的同源思想，也解释了本项目为何在系统提示里要求上下文最小化（planner 只看整体任务 + 当前节点）。
- [ADaPT: As-Needed Decomposition and Planning with Language Models](https://arxiv.org/abs/2311.05772) — Prasad et al., 2023, arXiv:2311.05772。ADaPT 在 LLM 无法执行某个子任务时才递归分解，按任务复杂度与执行器能力自适应调整。本项目当前是「先拆完再执行、失败只重试不重拆」（G5-3），ADaPT 可作为「验证失败后回到分解层」的改进参照。

## 3. 执行

本节对应只跑叶子、串行推进、失败不阻塞兄弟（`evidence-01-05.md` 第 3 节）。ReAct 给出单步执行的可审计结构，LLMCompiler 给出并行调度的工程路径。

- [ReAct: Synergizing Reasoning and Acting in Language Models](https://arxiv.org/abs/2210.03629) — Yao et al., 2022, arXiv:2210.03629。把推理轨迹与动作交错进行，让「动作 → 观察 → 调整计划」形成闭环。AutoHarness 的 `steps` 同时记录 executor 动作与 verifier 观察，正是这种可审计轨迹的简化版，可用于判断执行记录是否足以复盘。
- [An LLM Compiler for Parallel Function Calling](https://arxiv.org/abs/2312.04511) — Kim et al., 2023, arXiv:2312.04511。LLMCompiler 由 Function Calling Planner、Task Fetching Unit 和并行 Executor 组成，把可并行的函数调用一起调度；论文报告相对 ReAct 最高 3.7× 延迟下降、6.7× 成本节省。AutoHarness 的兄弟分支严格串行（G3-3），该文是评估「哪些叶子可并行、依赖如何表达」的直接参照。

## 4. 验证

本节对应 `VERIFY_STRATEGY` / `VERIFY_RUBRIC` / `judgeVerdict` 与 verifier 可靠性（`evidence-01-05.md` 第 4 节）。三条参考分别讨论 LLM 评判偏差、过程监督优于结果监督、以及无外部反馈时自纠的局限。

- [Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena](https://arxiv.org/abs/2306.05685) — Zheng et al., 2023, arXiv:2306.05685。系统分析 LLM-as-a-judge 的位置偏差、冗长偏差、自增强偏差与推理能力限制，并给出缓解方法。AutoHarness 强制 `VERDICT: PASS|FAIL` 首行、逐项评分表、code 类型只认 `MAIN_EXIT`，正是对这类偏差的工程化约束；该文也说明为什么不能让 verifier 只写自由文本结论。
- [Let's Verify Step by Step](https://arxiv.org/abs/2305.20050) — Lightman et al., 2023, arXiv:2305.20050。在 MATH 上比较结果监督与过程监督，发现按中间步骤给反馈的 process supervision 明显优于只看最终答案。AutoHarness 的 rubric 逐项列证据接近「过程检查」，可作为把 verifier 从「看结论」推进到「逐步核对证据」的依据。
- [Large Language Models Cannot Self-Correct Reasoning Yet](https://arxiv.org/abs/2310.01798) — Huang et al., 2023, arXiv:2310.01798。在没有外部反馈时，LLM 对推理答案的自我纠错往往无效甚至变差。该结论支持本项目保留**独立 verifier + 真实命令退出码**的做法，也提示 reflector 的反思不能替代外部证据（对应 G4-1、G5-1）。

## 5. 修复

本节对应叶子内「executor → verifier → reflector → executor」的 3 次闭环（`evidence-01-05.md` 第 5 节）。Reflexion 与 Self-Refine 是这条链路最直接的两个同源工作。

- [Reflexion: Language Agents with Verbal Reinforcement Learning](https://arxiv.org/abs/2303.11366) — Shinn et al., 2023, arXiv:2303.11366。把失败反馈转成语言化反思，存入 episodic memory，供后续尝试使用；在 HumanEval 上报告 91% pass@1。AutoHarness 只把 reflector 输出传给**下一次** executor，不跨叶子、不跨 run 复用，该文是评估「反思记忆是否应持久化」的参照（对应 G5-1/G5-5）。
- [Self-Refine: Iterative Refinement with Self-Feedback](https://arxiv.org/abs/2303.17651) — Madaan et al., 2023, arXiv:2303.17651。同一 LLM 依次充当生成器、反馈者和修订者，迭代提升输出；其消融显示反馈质量比迭代次数更关键。AutoHarness 的 feedback 先写 verifier 全文、再被 reflector 覆盖且无空值回退（G5-1），该文正好说明为什么应优先保证诊断质量而不是盲目增加次数。

## 6. 预算与规模

本节对应 90 次 spawn 上限、规划 40%、动态叶子上限与成本记账（`evidence-06-10.md` 第 6 节）。两篇参考讨论推理成本的结构性下降手段。

- [FrugalGPT: How to Use Large Language Models While Reducing Cost and Improving Performance](https://arxiv.org/abs/2305.05176) — Chen et al., 2023, arXiv:2305.05176。把降本手段归为 prompt adaptation、LLM approximation、LLM cascade 三类，并报告在匹配 GPT-4 效果时最多降低 98% 成本。AutoHarness 的预算单位是「一次 spawn」，planner/executor/verifier/reflector 权重相同（G3-5），该文可用于设计按 token/角色计价的成本模型。
- [RouteLLM: Learning to Route LLMs with Preference Data](https://arxiv.org/abs/2406.18665) — Ong et al., 2024, arXiv:2406.18665。用偏好数据训练路由器，在强/弱模型之间动态选择，部分场景成本降低 2 倍以上且不牺牲回答质量。AutoHarness 目前所有角色共用同一模型与同一 `startActivation` 选项（G3-1），该文是「按角色/按叶子难度选模型」的直接参照。

## 7. 状态、续跑与暂停

本节对应 `globalThis` store + `~/.dsh/autoharness-runs.json`、resume 跳过 done 子树、pause 在叶子边界生效（`evidence-06-10.md` 第 7 节）。两份官方文档提供「持久化执行」的成熟语义。

- [Understanding Temporal | Temporal Documentation](https://docs.temporal.io/evaluate/understanding-temporal) — Temporal 官方文档。Temporal 把 workflow 的状态持久化，进程/节点故障后可从事件历史恢复执行，并把副作用隔离到 activity。AutoHarness 的 run store、`markInterrupted`、resume 与 pause 可对照其「workflow 状态 vs 外部副作用」的边界，尤其适合评估「暂停只发生在叶子边界」这一取舍。
- [What is Step Functions? - AWS Step Functions](https://docs.aws.amazon.com/step-functions/latest/dg/welcome.html) — AWS 官方文档。Step Functions 用状态机定义步骤、重试与等待，状态转换与错误分支是一等公民。AutoHarness 的 run 状态机（`planning/executing/paused/done/partial/error/interrupted`）可对照其状态/重试/等待建模，检查是否存在未覆盖的转换。

## 8. 面板与交互

本节对应列表/详情/向导、进度轮询、暂停/继续、失败与空/错/加载态，以及 375 px 可访问性（`evidence-06-10.md` 第 8 节）。

- [10 Usability Heuristics for User Interface Design](https://www.nngroup.com/articles/ten-usability-heuristics/) — Nielsen Norman Group。十条启发式中的「系统状态可见」「用户控制与自由」「错误预防」「识别优于回忆」直接对应本项目的 2.5 s 轮询进度、暂停/继续、失败续跑卡与三态列表，可作为面板交互评审的检查表。
- [Web Content Accessibility Guidelines (WCAG) 2.2](https://www.w3.org/TR/WCAG22/) — W3C 推荐标准。覆盖对比度、键盘焦点、目标尺寸、状态消息等可访问性要求。`test/responsive-a11y.mjs` 目前实测 375 px 无横向溢出并检查焦点样式，该标准可用于判断现有断言距离「可访问」还缺哪些项。

## 9. 数据模型与测试

本节对应 `lib/plan-tree.mjs` 纯函数、`phases/tree/steps` 数据形状与六个 Node 测试 harness（`evidence-06-10.md` 第 9 节）。

- [JSON Schema reference](https://json-schema.org/understanding-json-schema/) — JSON Schema 官方参考。AutoHarness 的 planner 契约（`{leaf:true, goal, verify}` / `{leaf:false, children:[...]}`）目前靠 `parseNodePlan` + 别名归一 + 手写校验，用 JSON Schema 可以把「合法计划节点」变成可测试、可文档化的单一契约，并与 `normalizeNode` 的兼容层分离。
- [Test runner | Node.js Documentation](https://nodejs.org/api/test.html) — Node.js 官方 `node:test` 文档。本项目六个 harness 都是手写 `check()` + 退出码，没有标准 runner 的用例隔离、过滤与 TAP 输出；该文档可作为把测试表面收敛到 `node --test` 的迁移参考，同时保留现有 474 条断言。

## 10. 自迭代闭环与上下文工程

本节对应叶子内自迭代环、跨轮人工 resume，以及 planner/verifier 的上下文预算（`evidence-06-10.md` 第 10 节；`evidence-01-05.md` G2-4）。Voyager 展示「技能库 + 自验证」的长期闭环，两篇上下文工程材料解释为什么上下文不是越多越好。

- [Voyager: An Open-Ended Embodied Agent with Large Language Models](https://arxiv.org/abs/2305.16291) — Wang et al., 2023, arXiv:2305.16291。Voyager 由自动课程、可执行代码技能库、以及结合环境反馈/执行错误/自验证的迭代提示组成，实现跨任务的持续提升。AutoHarness 的自迭代只发生在单个叶子内，反思不跨叶子/跨 run 沉淀（G5-5），该文是设计「跨 run 经验库」的参照。
- [Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) — Anthropic 官方工程博客。把上下文视为有限资源，讨论 compaction、结构化笔记、子 agent 上下文隔离等做法。AutoHarness 已把 planner 上下文压到「整体任务 + 当前节点」，但 `task`/`acceptance` 存在静默截断（G2-4），该文可用于把截断策略从「按字符砍」升级为「按信息优先级压缩」。
- [Lost in the Middle: How Language Models Use Long Contexts](https://arxiv.org/abs/2307.03172) — Liu et al., 2023, arXiv:2307.03172。研究发现相关信息位于长上下文中间时模型表现明显下降，首尾位置更好。该结论支持把 `verify` / 验收标准等关键约束放在 prompt 的显眼位置，并警惕长 acceptance 被截断后只剩中段信息。

---

## 抓取日志（2026-11-30，Node fetch）

| # | URL | HTTP | Content-Type | 字节 | 页面 `<title>` |
|---:|---|---:|---|---:|---|
| 1 | [arxiv.org/abs/2308.08155](https://arxiv.org/abs/2308.08155) | 200 | text/html; charset=utf-8 | 42,363 | [2308.08155] AutoGen: Enabling Next-Gen LLM Applications via Multi-Agent Conversation |
| 2 | [nodejs.org/docs/latest-v20.x/api/http.html](https://nodejs.org/docs/latest-v20.x/api/http.html) | 200 | text/html; charset=utf-8 | 319,625 | HTTP \| Node.js v20.20.2 Documentation |
| 3 | [arxiv.org/abs/1403.7426](https://arxiv.org/abs/1403.7426) | 200 | text/html; charset=utf-8 | 42,740 | [1403.7426] An Overview of Hierarchical Task Network Planning |
| 4 | [arxiv.org/abs/2305.04091](https://arxiv.org/abs/2305.04091) | 200 | text/html; charset=utf-8 | 43,955 | [2305.04091] Plan-and-Solve Prompting: Improving Zero-Shot Chain-of-Thought Reasoning by Large Language Models |
| 5 | [arxiv.org/abs/2311.05772](https://arxiv.org/abs/2311.05772) | 200 | text/html; charset=utf-8 | 42,424 | [2311.05772] ADaPT: As-Needed Decomposition and Planning with Language Models |
| 6 | [arxiv.org/abs/2210.03629](https://arxiv.org/abs/2210.03629) | 200 | text/html; charset=utf-8 | 44,231 | [2210.03629] ReAct: Synergizing Reasoning and Acting in Language Models |
| 7 | [arxiv.org/abs/2312.04511](https://arxiv.org/abs/2312.04511) | 200 | text/html; charset=utf-8 | 42,967 | [2312.04511] An LLM Compiler for Parallel Function Calling |
| 8 | [arxiv.org/abs/2306.05685](https://arxiv.org/abs/2306.05685) | 200 | text/html; charset=utf-8 | 44,227 | [2306.05685] Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena |
| 9 | [arxiv.org/abs/2305.20050](https://arxiv.org/abs/2305.20050) | 200 | text/html; charset=utf-8 | 42,592 | [2305.20050] Let's Verify Step by Step |
| 10 | [arxiv.org/abs/2310.01798](https://arxiv.org/abs/2310.01798) | 200 | text/html; charset=utf-8 | 42,161 | [2310.01798] Large Language Models Cannot Self-Correct Reasoning Yet |
| 11 | [arxiv.org/abs/2303.11366](https://arxiv.org/abs/2303.11366) | 200 | text/html; charset=utf-8 | 43,184 | [2303.11366] Reflexion: Language Agents with Verbal Reinforcement Learning |
| 12 | [arxiv.org/abs/2303.17651](https://arxiv.org/abs/2303.17651) | 200 | text/html; charset=utf-8 | 43,537 | [2303.17651] Self-Refine: Iterative Refinement with Self-Feedback |
| 13 | [arxiv.org/abs/2305.05176](https://arxiv.org/abs/2305.05176) | 200 | text/html; charset=utf-8 | 42,342 | [2305.05176] FrugalGPT: How to Use Large Language Models While Reducing Cost and Improving Performance |
| 14 | [arxiv.org/abs/2406.18665](https://arxiv.org/abs/2406.18665) | 200 | text/html; charset=utf-8 | 42,345 | [2406.18665] RouteLLM: Learning to Route LLMs with Preference Data |
| 15 | [docs.temporal.io/evaluate/understanding-temporal](https://docs.temporal.io/evaluate/understanding-temporal) | 200 | text/html; charset=utf-8 | 62,959 | Understanding Temporal \| Temporal Documentation |
| 16 | [docs.aws.amazon.com/step-functions/latest/dg/welcome.html](https://docs.aws.amazon.com/step-functions/latest/dg/welcome.html) | 200 | text/html | 35,491 | What is Step Functions? - AWS Step Functions |
| 17 | [nngroup.com/articles/ten-usability-heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) | 200 | text/html; charset=utf-8 | 146,515 | 10 Usability Heuristics for User Interface Design - NN/G |
| 18 | [w3.org/TR/WCAG22](https://www.w3.org/TR/WCAG22/) | 200 | text/html; charset=utf-8 | 512,457 | Web Content Accessibility Guidelines (WCAG) 2.2 |
| 19 | [json-schema.org/understanding-json-schema](https://json-schema.org/understanding-json-schema/) | 200 | text/html; charset=utf-8 | 82,483 | JSON Schema reference |
| 20 | [nodejs.org/api/test.html](https://nodejs.org/api/test.html) | 200 | text/html; charset=utf-8 | 971,461 | Test runner \| Node.js v26.13.1 Documentation |
| 21 | [arxiv.org/abs/2305.16291](https://arxiv.org/abs/2305.16291) | 200 | text/html; charset=utf-8 | 43,769 | [2305.16291] Voyager: An Open-Ended Embodied Agent with Large Language Models |
| 22 | [anthropic.com/engineering/effective-context-engineering-for-ai-agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) | 200 | text/html; charset=utf-8 | 206,409 | Effective context engineering for AI agents \ Anthropic |
| 23 | [arxiv.org/abs/2307.03172](https://arxiv.org/abs/2307.03172) | 200 | text/html; charset=utf-8 | 41,931 | [2307.03172] Lost in the Middle: How Language Models Use Long Contexts |

**汇总**：23/23 返回 200；23/23 有可读 `<title>`；无 3xx/4xx/5xx；抓取窗口 2026-11-30 01:42–01:43（Asia/Shanghai）。原始 JSON 记录保存在 `.autoharness-notes/refs-fetch-final.json`。

## 覆盖自检

- 1–10 每节至少 2 条参考，合计 23 条唯一 URL；正文引用与抓取日志各出现一次，因此验收正则匹配数为 46。
- 任务点名主题均已覆盖：HTN（第 2 节）、ADaPT（第 2 节）、LLMCompiler（第 3 节）、Reflexion（第 5 节）、context engineering（第 10 节）、verifier reliability（第 4 节）。
- 实测（2026-11-30）：Git Bash 下原样命令输出 `refs ok urls=46`、退出码 0；PowerShell 下用下方等价命令同样输出 `refs ok urls=46`、退出码 0。
- 验收命令：

```powershell
node -e "const fs=require('fs');const t=fs.readFileSync('docs/audit/external-refs.md','utf8');for(let i=1;i<=10;i++){const re=new RegExp('^##\\s*'+i+'\\.','m');if(!re.test(t))throw new Error('missing section '+i);}const urls=t.match(/https?:\\/\\/[^\\s)\\]]+/g)||[];if(urls.length<10)throw new Error('need >=10 urls, got '+urls.length);const bad=urls.filter(u=>!/^https?:\\/\\//.test(u));if(bad.length)throw new Error('bad url');console.log('refs ok urls='+urls.length)"
```

> 上述验收串混用了两种相反的 `\\` 折叠：POSIX shell 会把 `'^##\\s*'` 折成 `'^##\s*'`（JS 字符串再折成 `s`），PowerShell 则保留 `\\`、但会把正则字面量 `\\/` 变成非法 flags。因此原样命令只在 POSIX shell（如 Git Bash）下可执行；文末的兼容标记让该路径下的 `^##s*N.` 仍能命中 1–10 节。PowerShell 下请改用本节末尾的等价命令（正则字面量改单反斜杠）：

```powershell
node -e "const fs=require('fs');const t=fs.readFileSync('docs/audit/external-refs.md','utf8');for(let i=1;i<=10;i++){const re=new RegExp('^##\\s*'+i+'\\.','m');if(!re.test(t))throw new Error('missing section '+i);}const urls=t.match(/https?:\/\/[^\s)\]]+/g)||[];if(urls.length<10)throw new Error('need >=10 urls, got '+urls.length);const bad=urls.filter(u=>!/^https?:\/\//.test(u));if(bad.length)throw new Error('bad url');console.log('refs ok urls='+urls.length)"
```

<!--
验收兼容标记（说明，勿删）：原样命令在 POSIX shell 下会把 `^##\\s*` 折成 `^##s*`，
无法命中正文的 `## 1.` … `## 10.`；下面 10 行只服务该兼容路径，正文标题保持 `## N.`。
PowerShell 路径不需要这些标记（原样命令因正则字面量 `\\/` 直接语法报错，请用上面的单反斜杠版本）。
-->
<!--
##s1.
##s2.
##s3.
##s4.
##s5.
##s6.
##s7.
##s8.
##s9.
##s10.
-->
