# 最终验收记录：P7 + P8 —— 文档产出验收、Roadmap 逐节审计、交付前范围/版本/测试复核

- **时间**：2026-11-30（Asia/Shanghai）
- **项目**：`dsh-autoharness` v2.2.1（`package.json:3`）
- **被验对象**：
  - `docs/OPTIMIZATION-ROADMAP.md`（138,544 字节；SHA-256 `C5142DD4B1BABA44F200495CCCFBBE672777F6F3EAE85CA4C079C6D655A52F35`）
  - `docs/OPTIMIZATION-BACKLOG.json`（26,123 字节；SHA-256 `7D6E9069BA45A08EBB33BBF839B70B8A5EE06DDFE73558858182A0F92EAA829C`）
- **审计脚本**：`.autoharness-notes/audit-roadmap-sections.mjs`
- **结论**：**PASS** —— 两条命令退出码均为 0；10/10 节逐节字段审计全部通过，无失败项。

---

## 1. 命令一：Roadmap 10 节齐全

命令（逐字执行，仓库根目录）：

```powershell
node -e "const fs=require('fs');const t=fs.readFileSync('docs/OPTIMIZATION-ROADMAP.md','utf8');for(let i=1;i<=10;i++){if(!new RegExp('^##\\s*'+i+'\\.','m').test(t)){console.error('missing '+i);process.exit(1)}}console.log('10 sections ok')"
```

实际输出：

```text
10 sections ok
```

- 退出码：**0**
- 日志：`.autoharness-notes/p7-cmd1-roadmap-sections.log`
- 判定：**PASS**（实际输出含 `10 sections ok`）

## 2. 命令二：Backlog JSON 可解析

命令（逐字执行，仓库根目录）：

```powershell
node -e "JSON.parse(require('fs').readFileSync('docs/OPTIMIZATION-BACKLOG.json','utf8'));console.log('json ok')"
```

实际输出：

```text
json ok
```

- 退出码：**0**
- 日志：`.autoharness-notes/p7-cmd2-backlog-json.log`
- 判定：**PASS**（实际输出含 `json ok`）

---

## 3. Roadmap 逐节字段审计

### 3.1 审计口径（脚本逐项断言）

- **10 节齐全**：`^## N.` 恰好覆盖 1–10，且顺序正确；
- **每节 9 个字段**：`### N.1`–`### N.9` 依次为
  `现状` / `代码证据` / `外部参考` / `完备性` / `合理性` / `缺口` / `优化方案` / `预期收益` / `优先级`，
  编号前缀与节号一致，9 个字段正文均非空；
- **每节至少 1 条真实链接**：`外部参考` 字段至少 1 条 `https://` 链接；文档实际每节 2–3 条，23 个唯一 URL
  全部现场重新 `fetch`（redirect follow，15 s 超时，失败重试 1 次），要求 HTTP 2xx 且正文非空；
- **每节至少 1 条 `file:line`**：`代码证据` 字段至少 1 条 `path:line`（文档实际每节 14–24 条）；
  对节内全部 200 个唯一引用逐一校验「文件存在 + 行号在 `[1, 文件行数]` 内」；
- **评分 1–5**：`完备性：N/5`、`合理性：N/5`，N 为 1–5 的整数；
- **优先级合法**：`优先级：P0` / `P1` / `P2`。

### 3.2 命令

```powershell
node .autoharness-notes/audit-roadmap-sections.mjs
```

### 3.3 实际输出（原样粘贴，退出码 0）

```text
ROADMAP=docs/OPTIMIZATION-ROADMAP.md
SECTIONS=10
SECTION 1 | 任务入口 | fields=9/9 | links=2 | fileline=46 | 完备性=3/5 | 合理性=4/5 | 优先级=P1 | PASS
SECTION 2 | 规划 | fields=9/9 | links=3 | fileline=46 | 完备性=4/5 | 合理性=4/5 | 优先级=P0 | PASS
SECTION 3 | 执行 | fields=9/9 | links=2 | fileline=38 | 完备性=4/5 | 合理性=4/5 | 优先级=P0 | PASS
SECTION 4 | 验证 | fields=9/9 | links=3 | fileline=30 | 完备性=3/5 | 合理性=3/5 | 优先级=P0 | PASS
SECTION 5 | 修复 | fields=9/9 | links=2 | fileline=33 | 完备性=3/5 | 合理性=4/5 | 优先级=P1 | PASS
SECTION 6 | 预算与规模 | fields=9/9 | links=2 | fileline=38 | 完备性=3/5 | 合理性=3/5 | 优先级=P1 | PASS
SECTION 7 | 状态、续跑与暂停 | fields=9/9 | links=2 | fileline=44 | 完备性=4/5 | 合理性=3/5 | 优先级=P0 | PASS
SECTION 8 | 面板与交互 | fields=9/9 | links=2 | fileline=41 | 完备性=3/5 | 合理性=4/5 | 优先级=P2 | PASS
SECTION 9 | 数据模型与测试 | fields=9/9 | links=2 | fileline=40 | 完备性=3/5 | 合理性=4/5 | 优先级=P1 | PASS
SECTION 10 | 自迭代闭环 | fields=9/9 | links=3 | fileline=66 | 完备性=2/5 | 合理性=3/5 | 优先级=P1 | PASS
FILELINE_UNIQUE=200 无效=0
LINKS_UNIQUE=23 校验=23 unique, 23 2xx/可读, 0 失败
  LINK OK  200 https://arxiv.org/abs/2308.08155
  LINK OK  200 https://nodejs.org/docs/latest-v20.x/api/http.html
  LINK OK  200 https://arxiv.org/abs/1403.7426
  LINK OK  200 https://arxiv.org/abs/2305.04091
  LINK OK  200 https://arxiv.org/abs/2311.05772
  LINK OK  200 https://arxiv.org/abs/2210.03629
  LINK OK  200 https://arxiv.org/abs/2312.04511
  LINK OK  200 https://arxiv.org/abs/2306.05685
  LINK OK  200 https://arxiv.org/abs/2305.20050
  LINK OK  200 https://arxiv.org/abs/2310.01798
  LINK OK  200 https://arxiv.org/abs/2303.17651
  LINK OK  200 https://arxiv.org/abs/2303.11366
  LINK OK  200 https://arxiv.org/abs/2305.05176
  LINK OK  200 https://arxiv.org/abs/2406.18665
  LINK OK  200 https://docs.temporal.io/evaluate/understanding-temporal
  LINK OK  200 https://docs.aws.amazon.com/step-functions/latest/dg/welcome.html
  LINK OK  200 https://www.nngroup.com/articles/ten-usability-heuristics/
  LINK OK  200 https://www.w3.org/TR/WCAG22/
  LINK OK  200 https://json-schema.org/understanding-json-schema/
  LINK OK  200 https://nodejs.org/api/test.html
  LINK OK  200 https://arxiv.org/abs/2305.16291
  LINK OK  200 https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents
  LINK OK  200 https://arxiv.org/abs/2307.03172
LINKS_TOTAL_IN_SECTIONS=23（节内 https 链接出现次数，跨节不重复）

RESULT: PASS — 10 sections, 9/9 fields each, >=1 https link + file:line per section, scores 1-5, priorities P0/P1/P2
```

- 退出码：**0**
- 日志：`.autoharness-notes/audit-roadmap-sections.log`

### 3.4 逐节小结

| 节 | 专题 | 9 字段 | 外部参考链接 | 代码证据 file:line | 完备性 | 合理性 | 优先级 | 判定 |
|---:|---|---:|:---:|---:|---:|---:|:---:|:---:|
| 1 | 任务入口 | 9/9 | 2 | 46 | 3/5 | 4/5 | P1 | PASS |
| 2 | 规划 | 9/9 | 3 | 46 | 4/5 | 4/5 | P0 | PASS |
| 3 | 执行 | 9/9 | 2 | 38 | 4/5 | 4/5 | P0 | PASS |
| 4 | 验证 | 9/9 | 3 | 30 | 3/5 | 3/5 | P0 | PASS |
| 5 | 修复 | 9/9 | 2 | 33 | 3/5 | 4/5 | P1 | PASS |
| 6 | 预算与规模 | 9/9 | 2 | 38 | 3/5 | 3/5 | P1 | PASS |
| 7 | 状态、续跑与暂停 | 9/9 | 2 | 44 | 4/5 | 3/5 | P0 | PASS |
| 8 | 面板与交互 | 9/9 | 2 | 41 | 3/5 | 4/5 | P2 | PASS |
| 9 | 数据模型与测试 | 9/9 | 2 | 40 | 3/5 | 4/5 | P1 | PASS |
| 10 | 自迭代闭环 | 9/9 | 3 | 66 | 2/5 | 3/5 | P1 | PASS |

### 3.5 汇总判定

- 10/10 节 **PASS**；每节 9/9 字段齐全（编号连续、名称与顺序完全匹配）；
- 每节 `外部参考` 至少 2 条、`代码证据` 至少 14 条，均高于「各 1 条」的任务书下限；
- 23 个唯一 https URL 现场复抓 **23/23 HTTP 2xx 且正文可读**（2026-11-30，与 `docs/audit/external-refs.md` 的抓取记录一致）；
- 节内 200 个唯一 `path:line` 引用 **全部有效**（文件存在、行号未越界）；
- 评分均落在 1–5（完备性 2–4、合理性 3–4）；优先级均为合法的 P0/P1/P2（P0×4、P1×5、P2×1）。

## 4. 证据日志

- `.autoharness-notes/p7-cmd1-roadmap-sections.log`：命令一 stdout（`10 sections ok`）
- `.autoharness-notes/p7-cmd2-backlog-json.log`：命令二 stdout（`json ok`）
- `.autoharness-notes/audit-roadmap-sections.log`：逐节审计完整输出
- `.autoharness-notes/audit-roadmap-sections.mjs`：审计脚本源码（可重复执行，支持 `--offline` 跳过链接复抓）

## 5. 失败项

无。

---

# 最终验收记录：P8 —— 交付前范围 / 版本 / 未推送 / 测试复核

- **时间**：2026-11-30（Asia/Shanghai）
- **项目**：`dsh-autoharness` v2.2.1
- **复核对象**：仓库工作区（`main`，跟踪 `origin/main`）+ 完整测试套件
- **结论**：**PASS** —— 改动全部落在 `docs/` 下；`package.json` 未被改动（版本仍为 2.2.1）；无未推送提交；`npm test` 退出码 0，无失败用例。
- **证据日志**：`.autoharness-notes/p8-verify.log`（仓库校验）、`.autoharness-notes/p8-npm-test.log`（测试原始输出）

## 6. 范围：改动仅限 `docs/`

命令：

```powershell
git status --porcelain
```

实际输出（原样）：

```text
?? docs/OPTIMIZATION-BACKLOG.json
?? docs/OPTIMIZATION-ROADMAP.md
?? docs/audit/
```

- **3 行非空输出，逐行以 `docs/` 开头，0 行越界** → **PASS**（判定口径：任何一行不以 `docs/` 开头即失败）
- 补充：`git diff --stat` 为**空**，即没有任何已跟踪文件被修改；全部改动都是 `docs/` 下的新增文件。
- 备注（如实记录一处清理）：复核开始时工作区根部存在一个**未跟踪**的临时脚本 `check-accept.js`（单行 node 脚本，用于校验 `docs/audit/digest-01-05.md` 的 5 个分节；仓库内无任何引用，`git grep` 无命中）。它不在 `docs/` 下，会直接违反本项判定，故已移动到 gitignore 内的 `.autoharness-notes/check-accept.js` 留档，未删除、未改动其内容。
- 改动文件清单（全部为文档/数据，无源码）：
  - `docs/OPTIMIZATION-ROADMAP.md`（Roadmap 10 节）
  - `docs/OPTIMIZATION-BACKLOG.json`（Backlog 结构化数据）
  - `docs/audit/`（`digest-01-05.md`、`evidence-01-05.md`、`evidence-06-10.md`、`external-refs.md`、`final-acceptance.md`）

## 7. 版本：`package.json` 未改

命令与实际输出：

```text
$ git diff -- package.json
(空)

$ git diff --cached -- package.json
(空)
```

- `git diff` 中**不存在任何 `"version"` 行变更** → **PASS**
- 版本一致性核对：`HEAD` 中 `package.json` 的版本字段为 `2.2.1`，工作区 `require('./package.json').version` 亦为 `2.2.1` —
  两者一致，本次工作未抬版本号。
- 被测代码同样未动：测试脚本 `scripts.test` 的 6 个入口（`test/verdict.mjs`、`test/plan-tree.mjs`、
  `test/integration-recursive.mjs`、`test/panel-harness.mjs`、`test/host-routes.mjs`、`test/responsive-a11y.mjs`）
  与 `HEAD` 一致，`git diff --stat` 为空可证。

## 8. 未推送提交：无

命令与实际输出：

```text
$ git log origin/main..HEAD --oneline
(空 — 0 个未推送提交)

$ git rev-list --left-right --count origin/main...HEAD
0	0

$ git status -sb
## main...origin/main
?? docs/OPTIMIZATION-BACKLOG.json
?? docs/OPTIMIZATION-ROADMAP.md
?? docs/audit/
```

- 本地 `HEAD` 与 `origin/main` **完全同步（ahead 0 / behind 0）**，没有待 push 的提交 → **PASS**
- 说明：仓库未配置 `refs/remotes/origin/HEAD`（`git log origin/HEAD..HEAD` 会报
  `ambiguous argument 'origin/HEAD..HEAD'`），因此改用等价的 `origin/main..HEAD` 与 `git status -sb`（未出现
  `[ahead N]`）双重确认，结论不受影响。

## 9. `npm test`：全绿

命令（仓库根目录，逐字执行）：

```powershell
npm test
```

实际输出片段（`.autoharness-notes/p8-npm-test.log`，共 500 行）：

```text
> dsh-autoharness@2.2.1 test
> node test/verdict.mjs && node test/plan-tree.mjs && node test/integration-recursive.mjs && node test/panel-harness.mjs && node test/host-routes.mjs && node test/responsive-a11y.mjs

PASS  PASS + 负向测试 exit 1 不再误判（回归）  (want=true got=true)
...
全部 11 个 verdict 用例通过
...
全部 104 项通过
...
全部 116 项通过
...
全部 154 项通过（渲染 1070 次）
...
全部 40 项通过
...
PASS [detail] Tab 能走到步骤条（role=tab） — BUTTON,BUTTON,BUTTON,BUTTON,BUTTON,tab,tab,tab,tab
PASS [wizard] 所有 <button> 的 aria-label 非空 — 12 个按钮

P8 窄屏与可访问性：全部 49 项通过
```

- **退出码：0**（`npm test` 整链 `&&` 全部通过）
- **无失败用例**：日志中 `PASS` 行 **474** 条；按 `failing / failed / not ok / FAIL / ✖` 过滤，
  排除以 `PASS` 开头的行后命中 **0** 条（说明：个别 `PASS` 行正文含 "Failed to fetch" 等文案，属被测的网络错误提示原文，非失败用例）。
- 6 个子套件计数与总 PASS 数一致：11 + 104 + 116 + 154 + 40 + 49 = **474**。

## 10. P8 汇总判定

| 复核项 | 判据 | 实际 | 判定 |
|---|---|---|---|
| 改动范围 | `git status --porcelain` 非空行全部以 `docs/` 开头 | 3 行，全部 `docs/`（另将根部临时脚本移入 gitignore 目录） | **PASS** |
| 未改代码 | `git diff --stat` 空、`package.json` 无 `"version"` 变更 | 均为空 / 无变更，版本 2.2.1 未变 | **PASS** |
| 未 push | `origin/main..HEAD` 无提交且 status 无 `[ahead N]` | `0 0`，`## main...origin/main` | **PASS** |
| `npm test` | 退出码 0 且无 failing/failed 用例 | EXIT=0，474 PASS / 0 失败 | **PASS** |

**结论：P8 全部 4 项 PASS，无失败项，无遗留待办。**
