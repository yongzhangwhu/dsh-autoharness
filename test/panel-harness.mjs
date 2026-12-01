// 面板无浏览器验收 harness：用最小 React 桩件加载 client.js 的 factory，
// 用假 fetch + 手动计时器驱动 Panel，检查「选中任务后能不能看到任务信息」。
//
// P5 段：七类提示文案（空任务校验 / 409 无 agent / 网络错误 / 提交后等待与跳转 /
// 删除确认 / 空列表占位 / 加载中占位）的字符串级断言，并断言触发条件不满足时
// 这些提示不出现（不提交）。
//
// P7 段：fail / partial 夹具的详情要包含失败叶子 id、失败原因摘要、带 runId 的
// 手动续跑提示，以及「复制 runId」按钮（aria-label + 文案 + 复制行为）；
// 普通 done run 的详情不得出现续跑区块。
//
// 用法：node test/panel-harness.mjs
// 退出码 0 = 全部断言通过。

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { panelPhasesFromTree, flattenLeaves } from "../lib/plan-tree.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const clientSrc = fs.readFileSync(path.join(here, "..", "client.js"), "utf8");

// ---------- 假数据：一条已完成、一条进行中 ----------
const doneRun = {
  runId: "run-done-1",
  task: "写一个 JS 函数 double(n) 返回 n 乘以 2",
  type: "code",
  acceptance: "double(3)===6",
  status: "done",
  phase: "done",
  createdAt: 1795939819720,
  plan: [
    { id: "A1", goal: "实现 double", verify: "node -e …", status: "done" },
    { id: "A2", goal: "补断言测试", verify: "node test.js", status: "done" },
  ],
  phases: [
    {
      id: "P1",
      title: "实现阶段",
      goal: "写出 double 并测通",
      verify: "node test.js 退出码 0",
      status: "done",
      increments: [
        { id: "P1-A1", goal: "实现 double", verify: "node test.js", status: "done" },
      ],
    },
  ],
  steps: [
    { agent: "planner", label: "拆解项目阶段", status: "done", detail: "1 个阶段" },
    { agent: "executor", label: "执行 A1", status: "done", detail: "写了 function double" },
    { agent: "verifier", label: "验证 A1", status: "done", detail: "VERDICT: PASS" },
  ],
};

const liveRun = {
  runId: "run-live-1",
  task: "为项目补一份产品设计 v2 文档",
  type: "doc",
  acceptance: "生成 产品设计-v2.md",
  status: "executing",
  phase: "executing",
  createdAt: 1795944635296,
  current: "P1-A2",
  plan: [{ id: "P1-A1", goal: "审计 v1 偏差", verify: "清单存在", status: "done" }],
  phases: [
    {
      id: "P1",
      title: "现状审计",
      goal: "产出偏差清单",
      verify: "清单存在",
      status: "executing",
      increments: [
        { id: "P1-A1", goal: "审计 v1 偏差", verify: "清单存在", status: "done" },
        { id: "P1-A2", goal: "补齐缺口", verify: "文档存在", status: "pending" },
      ],
    },
  ],
  steps: [
    { agent: "planner", label: "拆解项目阶段", status: "done", detail: "1 个阶段" },
    { agent: "executor", label: "执行 P1-A1", status: "running", detail: "正在读文档" },
  ],
};

const errorRun = {
  runId: "run-error-1",
  task: "写一份技术选型笔记",
  type: "research",
  acceptance: "给出结论",
  status: "error",
  phase: "executing",
  createdAt: 1795940110781,
  plan: [{ id: "A1", goal: "对比两种数据库", verify: "笔记存在", status: "fail" }],
  phases: [],
  steps: [{ agent: "executor", label: "执行 A1", status: "done", detail: "写了草稿" }],
  error: "content.some is not a function",
  stack: "TypeError: content.some is not a function\n    at contentHasImage",
};

let RUNS = [
  { runId: liveRun.runId, task: liveRun.task, type: "doc", status: "executing", phase: "executing", createdAt: liveRun.createdAt, current: "P1-A2", planCount: 1, stepCount: 2 },
  { runId: doneRun.runId, task: doneRun.task, type: "code", status: "done", phase: "done", createdAt: doneRun.createdAt, planCount: 2, stepCount: 3 },
  { runId: errorRun.runId, task: errorRun.task, type: "research", status: "error", phase: "executing", createdAt: errorRun.createdAt, planCount: 1, stepCount: 1 },
];

// 宿主启动时会把上次残留的 executing 标成 interrupted
const interruptedRun = {
  ...liveRun,
  runId: "run-interrupted-1",
  task: "被重启打断的任务",
  status: "interrupted",
  error: "任务在 DSH 重启前未完成（执行进程已中断）",
  createdAt: 1795940000000,
};
RUNS.push({
  runId: interruptedRun.runId,
  task: interruptedRun.task,
  type: interruptedRun.type,
  status: interruptedRun.status,
  phase: interruptedRun.phase,
  createdAt: interruptedRun.createdAt,
  planCount: 1,
  stepCount: 2,
});

// 递归树 state：顶层阶段本身就是叶子 —— 面板视图里阶段行 + 一个独立 id 的增量行，
// 不能把同一个 id（P1）渲染两遍。
const treeRoot = {
  id: "root",
  children: [
    {
      id: "P1",
      title: "单叶子阶段",
      goal: "实现唯一叶子",
      verify: "检查唯一叶子",
      leaf: true,
      status: "done",
      children: [],
      increments: [],
      deps: [],
    },
  ],
};
const treeRun = {
  runId: "run-tree-1",
  task: "递归树单叶子任务",
  type: "code",
  acceptance: "检查唯一叶子",
  status: "done",
  phase: "done",
  createdAt: 1795939000000,
  plan: [{ id: "P1", goal: "实现唯一叶子", verify: "检查唯一叶子", status: "done" }],
  phases: panelPhasesFromTree(treeRoot),
  steps: [
    { agent: "planner", label: "拆解 root", status: "done", detail: "1 个子节点" },
    { agent: "executor", label: "执行 P1", status: "done", detail: "实现唯一叶子" },
    { agent: "verifier", label: "验证 P1", status: "done", detail: "VERDICT: PASS" },
  ],
  tree: treeRoot,
  warnings: [{ kind: "leaf-cap", message: "历史运行留下的告警" }],
};
RUNS.push({
  runId: treeRun.runId,
  task: treeRun.task,
  type: treeRun.type,
  status: treeRun.status,
  phase: treeRun.phase,
  createdAt: treeRun.createdAt,
  planCount: 1,
  stepCount: 3,
  warningCount: treeRun.warnings.length,
});

const treeLiveRoot = {
  id: "root",
  children: [
    {
      id: "P1",
      title: "进行中叶子阶段",
      goal: "实现中叶子",
      verify: "检查中叶子",
      leaf: true,
      status: "running",
      children: [],
      increments: [],
      deps: [],
    },
  ],
};
const treeLiveRun = {
  runId: "run-tree-live-1",
  task: "递归树进行中任务",
  type: "code",
  acceptance: "检查中叶子",
  status: "executing",
  phase: "executing",
  current: "P1",
  createdAt: 1795938900000,
  plan: [{ id: "P1", goal: "实现中叶子", verify: "检查中叶子", status: "running" }],
  phases: panelPhasesFromTree(treeLiveRoot),
  steps: [
    { agent: "planner", label: "拆解 root", status: "done", detail: "1 个子节点" },
    { agent: "executor", label: "执行 P1", status: "running", detail: "正在实现唯一叶子" },
    { agent: "verifier", label: "验证 P1", status: "done", detail: "VERDICT: PASS" },
  ],
  warnings: [
    { kind: "leaf-cap", message: "叶子超限：1 个叶子保持 pending" },
    { kind: "leaf-cap-skipped", message: "本轮执行跳过超限叶子" },
    { kind: "many-children", message: "planner 给出 9 个子节点" },
    { kind: "execution-budget", message: "第四条第告警用于测试折叠" },
  ],
  tree: treeLiveRoot,
};
const runningRun = {
  runId: "run-running-1",
  task: "状态别名测试任务",
  type: "code",
  acceptance: "",
  status: "running",
  phase: "executing",
  createdAt: 1795938800000,
  plan: [],
  phases: [],
  steps: [],
};
const partialWarnRun = {
  runId: "run-partial-warn-1",
  task: "部分完成告警任务",
  type: "code",
  acceptance: "",
  status: "partial",
  phase: "done",
  createdAt: 1795938700000,
  plan: [{ id: "P1", goal: "半成品", verify: "检查", status: "fail" }],
  phases: [],
  steps: [],
  warnings: [
    { kind: "execution-budget", message: "预算耗尽" },
    { kind: "leaf-cap", message: "叶子超限" },
  ],
};

RUNS.push({
  runId: treeLiveRun.runId,
  task: treeLiveRun.task,
  type: treeLiveRun.type,
  status: treeLiveRun.status,
  phase: treeLiveRun.phase,
  createdAt: treeLiveRun.createdAt,
  current: treeLiveRun.current,
  currentDisplay: "P1-A1",
  planCount: 1,
  stepCount: 3,
  warningCount: treeLiveRun.warnings.length,
});
RUNS.push({
  runId: runningRun.runId,
  task: runningRun.task,
  type: runningRun.type,
  status: runningRun.status,
  phase: runningRun.phase,
  createdAt: runningRun.createdAt,
  planCount: 0,
  stepCount: 0,
});
RUNS.push({
  runId: partialWarnRun.runId,
  task: partialWarnRun.task,
  type: partialWarnRun.type,
  status: partialWarnRun.status,
  phase: partialWarnRun.phase,
  createdAt: partialWarnRun.createdAt,
  planCount: 1,
  stepCount: 0,
  warningCount: partialWarnRun.warnings.length,
});

// ---------- 进度夹具：running / partial / done 三种状态 ----------
// 每条夹具都带完整的叶子数字：完成数、失败数、告警数、当前叶子 id、时长、百分比。
// 列表卡读 /v1/runs 汇总字段（leafTotal / leafDone / leafFail / leafPercent /
// durationMs / warningCount），详情读 /state 的 phases；两边的数字必须对得上。
function progressFixture(spec) {
  const root = {
    id: "root",
    children: spec.leaves.map((leaf) => ({
      id: leaf.id,
      title: leaf.goal,
      goal: leaf.goal,
      verify: leaf.verify || "检查 " + leaf.id,
      leaf: true,
      status: leaf.status,
      children: [],
      increments: [],
      deps: [],
      // B2 / B5：契约诊断标记（解析失败降级 / 弱契约 / 契约不足）。
      degraded: leaf.degraded || "",
      weakContract: !!leaf.weakContract,
      contractGap: !!leaf.contractGap,
    })),
  };
  const leaves = flattenLeaves(root);
  const total = leaves.length;
  const done = leaves.filter((x) => x.status === "done").length;
  const fail = leaves.filter((x) => x.status === "fail").length;
  const percent = total ? Math.round((done / total) * 100) : 0;
  const run = {
    runId: spec.runId,
    task: spec.task,
    type: "code",
    acceptance: spec.acceptance || "每条叶子都有 verify",
    status: spec.status,
    phase: spec.phase,
    createdAt: spec.createdAt,
    updatedAt: spec.createdAt + spec.durationMs,
    durationMs: spec.durationMs,
    current: spec.current || null,
    plan: leaves.map((x) => ({
      id: x.id,
      goal: x.goal,
      verify: x.verify,
      status: x.status,
      degraded: x.degraded || "",
      weakContract: !!x.weakContract,
      contractGap: !!x.contractGap,
    })),
    phases: panelPhasesFromTree(root),
    steps: spec.steps || [],
    warnings: spec.warnings || [],
    tree: root,
    // C1：run 级成本账本。旧 run 没有 usage 时面板不渲染这一行。
    usage: spec.usage || null,
    // K2：终态 run 的指标（calls / byRole / elapsedMs / activeMs / leafDone /
    // leafTotal / retryRate / resumes / userCorrections）。旧 run 没有 metrics 时
    // 面板不渲染指标行。
    metrics: spec.metrics || null,
    // P6：计划质量评分（score / dimensions / gaps）。旧 run 没有 planQuality 时
    // 面板不渲染计划质量行。
    planQuality: spec.planQuality || null,
  };
  return {
    run,
    // /v1/runs 的列表项（宿主按叶子汇总，这里给同样的字段）
    summary: {
      runId: run.runId,
      task: run.task,
      type: run.type,
      status: run.status,
      phase: run.phase,
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
      current: run.current,
      currentDisplay: spec.currentDisplay || null,
      planCount: total,
      stepCount: run.steps.length,
      warningCount: run.warnings.length,
      leafTotal: total,
      leafDone: done,
      leafFail: fail,
      leafPercent: percent,
      durationMs: spec.durationMs,
      usage: spec.usage || null,
      metrics: spec.metrics || null,
      planQuality: spec.planQuality || null,
      maxRunCalls: (spec.usage && spec.usage.maxRunCalls) || null,
    },
    // 期望值：列表与详情都要输出这一组
    expected: {
      done,
      total,
      fail,
      percent,
      warnings: (spec.warnings || []).length,
      currentDisplay: spec.currentDisplay || null,
      duration: spec.durationText,
    },
  };
}

const progressDoneFixture = progressFixture({
  runId: "run-progress-done-1",
  task: "进度夹具：已完成任务",
  status: "done",
  phase: "done",
  createdAt: 1795938600000,
  durationMs: 130000, // 2 分 10 秒
  durationText: "2 分 10 秒",
  leaves: [
    { id: "P1", goal: "实现双倍函数", status: "done", verify: "node -e 'double(2)===4'" },
    { id: "P2", goal: "补单元测试", status: "done", verify: "node test/double.mjs" },
    { id: "P3", goal: "补 README 用法", status: "done", verify: "README 含用法小节" },
  ],
  steps: [
    { agent: "planner", label: "拆解 3 个叶子", status: "done", detail: "3 个叶子" },
    { agent: "executor", label: "执行 P1", status: "done", detail: "实现了 double" },
    { agent: "verifier", label: "验证 P3", status: "done", detail: "VERDICT: PASS" },
  ],
  warnings: [{ kind: "leaf-cap", message: "完成后仍保留的历史告警" }],
  // C1：面板要能看见 run 级调用数与硬上限（按角色分布）。
  usage: { calls: 7, byRole: { planner: 1, executor: 3, verifier: 3 }, elapsedMs: 130000, maxRunCalls: 180 },
  // K2：终态 run 的指标行要和 usage / 叶子进度对得上。
  metrics: {
    calls: 7,
    byRole: { planner: 1, executor: 3, verifier: 3 },
    elapsedMs: 130000,
    activeMs: 120000,
    leafTotal: 3,
    leafDone: 3,
    leafFail: 0,
    attemptsTotal: 1,
    retryRate: 0.33,
    resumes: 1,
    userCorrections: 1,
  },
});

const progressPartialFixture = progressFixture({
  runId: "run-progress-partial-1",
  task: "进度夹具：部分完成任务",
  status: "partial",
  phase: "done",
  createdAt: 1795938500000,
  durationMs: 185000, // 3 分 5 秒
  durationText: "3 分 5 秒",
  leaves: [
    { id: "P1", goal: "梳理既有接口", status: "done", verify: "清单存在" },
    { id: "P2", goal: "补齐缺失接口", status: "done", verify: "npm test 通过" },
    { id: "P3", goal: "迁移旧字段", status: "fail", verify: "迁移脚本退出码 0" },
    { id: "P4", goal: "补迁移文档", status: "pending", verify: "文档存在" },
    { id: "P5", goal: "回归测试", status: "pending", verify: "npm test 全绿" },
  ],
  steps: [
    { agent: "planner", label: "拆解 5 个叶子", status: "done", detail: "5 个叶子" },
    { agent: "executor", label: "执行 P1", status: "done", detail: "出清单" },
    { agent: "verifier", label: "验证 P3", status: "fail", detail: "迁移脚本报错" },
  ],
  warnings: [
    { kind: "execution-budget", message: "预算耗尽：2 个叶子保留 pending" },
    { kind: "leaf-cap", message: "叶子超限：1 个叶子本轮不执行" },
  ],
});

const progressRunningFixture = progressFixture({
  runId: "run-progress-running-1",
  task: "进度夹具：运行中任务",
  status: "running",
  phase: "executing",
  createdAt: 1795938400000,
  durationMs: 65000, // 1 分 5 秒
  durationText: "1 分 5 秒",
  current: "P3",
  currentDisplay: "P3-A1",
  leaves: [
    { id: "P1", goal: "读取现有配置", status: "done", verify: "配置快照存在" },
    { id: "P2", goal: "写入新配置", status: "done", verify: "diff 只有目标字段" },
    { id: "P3", goal: "校验配置生效", status: "running", verify: "服务返回新值" },
    { id: "P4", goal: "写回滚预案", status: "pending", verify: "回滚脚本可执行" },
  ],
  steps: [
    { agent: "planner", label: "拆解 4 个叶子", status: "done", detail: "4 个叶子" },
    { agent: "executor", label: "执行 P1", status: "done", detail: "读到了配置" },
    { agent: "executor", label: "执行 P2", status: "done", detail: "写入了新配置" },
    { agent: "executor", label: "执行 P3", status: "running", detail: "正在校验配置" },
  ],
  warnings: [{ kind: "many-children", message: "planner 给出 4 个子节点" }],
});

const PROGRESS_FIXTURES = [progressDoneFixture, progressPartialFixture, progressRunningFixture];
PROGRESS_FIXTURES.forEach((fx) => RUNS.push(fx.summary));

// ---------- B2 / B5 / B3 / B4 面板夹具 ----------
// 叶子带解析失败降级 / 弱契约 / 契约不足标记；run 带生效预算、成本模型与上限，
// 用于断言面板详情能找到这些诊断信息和「除数来源」。
const gateFlagFixture = progressFixture({
  runId: "run-gate-flags-1",
  task: "契约诊断与预算夹具任务",
  status: "partial",
  phase: "done",
  createdAt: 1795938300000,
  durationMs: 60000,
  durationText: "1 分",
  leaves: [
    {
      id: "P1",
      goal: "解析失败的降级叶子",
      verify: "待人工确认契约",
      status: "pending",
      degraded: "parse-error",
    },
    { id: "P2", goal: "...", verify: "...", status: "pending", contractGap: true },
    { id: "P3", goal: "弱契约叶子", verify: "默认验收", status: "done", weakContract: true },
  ],
  steps: [
    { agent: "planner", label: "解析失败降级 root", status: "done", detail: "reason: parse-error" },
    { agent: "planner", label: "弱契约 P3", status: "done", detail: "深度到限" },
  ],
  warnings: [{ kind: "parse-error", message: "planner 输出无法解析" }],
  usage: { calls: 3, byRole: { planner: 1 }, elapsedMs: 1000, maxRunCalls: 180 },
});
gateFlagFixture.run.budget = {
  maxCalls: 40,
  maxDepth: 3,
  planBudget: 10,
  maxLeaves: 8,
  sources: { maxCalls: "config", maxDepth: "config", planBudget: "config", maxLeaves: "config" },
};
gateFlagFixture.run.costModel = {
  ewmaCallsPerLeaf: 2,
  samples: 2,
  divisor: 2,
  divisorSource: "ewma(2)/2",
};
gateFlagFixture.run.finalLeafCap = 19;
gateFlagFixture.run.dynamicLeafCap = 19;
// P1-B：迭代重规划记录 —— 面板要显示「已重规划 N 次」+ 最近原因（与 state.revisions 同源）。
gateFlagFixture.run.replans = {
  count: 2,
  checks: 3,
  maxReplans: 3,
  total: 2,
  lastReason: "执行中发现登出需求，补充叶子",
  lastAction: "update",
  at: 1795938320000,
};
gateFlagFixture.run.revisions = [
  {
    index: 1,
    at: 1795938310000,
    triggerLeaf: "P1",
    trigger: "leaf-failed",
    action: "adapt-split",
    reason: "叶子连续 3 次未通过：作为子项目重新拆解为 2 个子叶子",
    changes: [{ op: "adapt-split", id: "P1", children: ["P1.1", "P1.2"] }],
  },
  {
    index: 2,
    at: 1795938320000,
    triggerLeaf: "P2",
    trigger: "new-requirement",
    action: "update",
    reason: "执行中发现登出需求，补充叶子",
    changes: [{ op: "add", id: "P4", after: "P2", goal: "实现登出" }],
  },
];
RUNS.push(gateFlagFixture.summary);

// ---------- P6 夹具：计划质量评分（run.planQuality） ----------
// 与 metrics / revisions 同源：列表卡与详情都从 run 上读，不在面板里重算。
// 主夹具严格用验收给的结构：score 0.42 + 四维 + gaps ['覆盖不足']。
const planQualityFixture = progressFixture({
  runId: "run-plan-quality-1",
  task: "P6 夹具：计划质量偏低任务",
  status: "done",
  phase: "done",
  createdAt: 1795938250000,
  durationMs: 70000,
  durationText: "1 分 10 秒",
  leaves: [
    { id: "P6-A1", goal: "实现双倍函数", status: "done", verify: "node -e 'double(2)===4'" },
    { id: "P6-A2", goal: "补单元测试", status: "done", verify: "node test/double.mjs" },
  ],
  steps: [
    { agent: "planner", label: "拆解 2 个叶子", status: "done", detail: "2 个叶子" },
    { agent: "executor", label: "执行 P6-A1", status: "done", detail: "实现了 double" },
    { agent: "verifier", label: "验证 P6-A2", status: "done", detail: "VERDICT: PASS" },
  ],
  metrics: {
    calls: 5,
    byRole: { planner: 1, executor: 2, verifier: 2 },
    elapsedMs: 70000,
    activeMs: 65000,
    leafTotal: 2,
    leafDone: 2,
    leafFail: 0,
    attemptsTotal: 1,
    retryRate: 0,
    resumes: 0,
    userCorrections: 0,
  },
  planQuality: {
    score: 0.42,
    dimensions: { coverage: 0.3, granularity: 0.5, dependency: 0.7, verifiability: 0.6 },
    gaps: ["覆盖不足"],
  },
});
RUNS.push(planQualityFixture.summary);

// 缺口多于 2 条：面板只展示前 2 条，其余折叠成「另有 N 条」。
const planQualityManyFixture = progressFixture({
  runId: "run-plan-quality-many-1",
  task: "P6 夹具：多缺口计划质量任务",
  status: "partial",
  phase: "done",
  createdAt: 1795938240000,
  durationMs: 50000,
  durationText: "50 秒",
  leaves: [
    { id: "P6-B1", goal: "梳理接口", status: "done", verify: "清单存在" },
    { id: "P6-B2", goal: "补接口", status: "pending", verify: "npm test 通过" },
  ],
  steps: [{ agent: "planner", label: "拆解 2 个叶子", status: "done", detail: "2 个叶子" }],
  planQuality: {
    score: 0.31,
    threshold: 0.6,
    passed: false,
    qualityGap: true,
    dimensions: { coverage: 0.2, granularity: 0.4, dependency: 0.6, verifiability: 0.5 },
    gaps: ["缺口一：覆盖不足", "缺口二：粒度太粗", "缺口三：依赖倒置"],
  },
});

// 真实 computePlanQuality 的 gaps 是对象（{dimension, type, detail}），不是字符串：
// 面板要按「dimension：detail」展示，不能漏成 [object Object]。
const planQualityObjectGapFixture = progressFixture({
  runId: "run-plan-quality-object-1",
  task: "P6 夹具：对象缺口计划质量任务",
  status: "done",
  phase: "done",
  createdAt: 1795938230000,
  durationMs: 45000,
  durationText: "45 秒",
  leaves: [{ id: "P6-C1", goal: "实现登出", status: "done", verify: "登出后回到登录页" }],
  steps: [{ agent: "planner", label: "拆解 1 个叶子", status: "done", detail: "1 个叶子" }],
  planQuality: {
    score: 0.55,
    dimensions: { coverage: 0.5, granularity: 1, dependency: 1, verifiability: 1 },
    gaps: [
      {
        dimension: "coverage",
        type: "uncovered-deliverable",
        detail: "没有叶子认领交付物：登出页",
      },
    ],
  },
});


// ---------- P7 夹具：失败 / 部分完成 / 普通完成 ----------
// 失败叶子的 id、原因、反思建议都用同一组常量，断言里逐字比较，避免「随便出现
// 一个失败卡片」就算过。failureReasonOf 取最后一次失败的「验证 <id>」detail，
// 去掉「VERDICT: FAIL｜」前缀后就是失败原因摘要。
const P7_FAIL_ID = "P7-A2";
const P7_FAIL_REASON = "迁移脚本退出码 1，old_field 列未迁移";
const P7_FAIL_SUGGESTION = "先补字段映射，再执行迁移脚本";
const P7_VERDICT_DETAIL = "VERDICT: FAIL｜" + P7_FAIL_REASON;

function p7ResumeHint(runId) {
  return "在对话里说「续跑 " + runId + "」或「resume " + runId + "」，Agent 会调用 autoharness_run 并传 resume=\"" + runId + "\"：跳过已完成子树，只重跑失败和 pending 的叶子（新一轮预算，会清除 overCap 标记）。";
}

const p7FailFixture = progressFixture({
  runId: "run-p7-fail-1",
  task: "P7 夹具：失败任务",
  status: "error",
  phase: "done",
  createdAt: 1795938300000,
  durationMs: 95000, // 1 分 35 秒
  durationText: "1 分 35 秒",
  acceptance: "迁移脚本退出码 0",
  leaves: [
    { id: "P7-A1", goal: "读取旧字段清单", status: "done", verify: "清单存在" },
    { id: P7_FAIL_ID, goal: "迁移 old_field 列", status: "fail", verify: "迁移脚本退出码 0" },
  ],
  steps: [
    { agent: "planner", label: "拆解 2 个叶子", status: "done", detail: "2 个叶子" },
    { agent: "executor", label: "执行 " + P7_FAIL_ID, status: "done", detail: "改了迁移脚本" },
    { agent: "verifier", label: "验证 " + P7_FAIL_ID, status: "fail", verdict: "FAIL", detail: P7_VERDICT_DETAIL },
    { agent: "reflector", label: "反思 " + P7_FAIL_ID, status: "done", detail: P7_FAIL_SUGGESTION },
    { agent: "verifier", label: "放弃 " + P7_FAIL_ID, status: "fail", detail: "3 次尝试未通过" },
  ],
  warnings: [{ kind: "execution-budget", message: "预算耗尽：1 个叶子未能继续" }],
});

const p7PartialFixture = progressFixture({
  runId: "run-p7-partial-1",
  task: "P7 夹具：部分完成任务",
  status: "partial",
  phase: "done",
  createdAt: 1795938200000,
  durationMs: 185000, // 3 分 5 秒
  durationText: "3 分 5 秒",
  acceptance: "迁移脚本退出码 0 且文档齐全",
  leaves: [
    { id: "P7-B1", goal: "梳理既有接口", status: "done", verify: "清单存在" },
    { id: "P7-B2", goal: "补齐缺失接口", status: "done", verify: "npm test 通过" },
    { id: "P7-B3", goal: "迁移 old_field 列", status: "fail", verify: "迁移脚本退出码 0" },
    { id: "P7-B4", goal: "补迁移文档", status: "pending", verify: "文档存在" },
    { id: "P7-B5", goal: "回归测试", status: "pending", verify: "npm test 全绿" },
  ],
  steps: [
    { agent: "planner", label: "拆解 5 个叶子", status: "done", detail: "5 个叶子" },
    { agent: "executor", label: "执行 P7-B3", status: "done", detail: "改了迁移脚本" },
    { agent: "verifier", label: "验证 P7-B3", status: "fail", verdict: "FAIL", detail: P7_VERDICT_DETAIL },
    { agent: "reflector", label: "反思 P7-B3", status: "done", detail: P7_FAIL_SUGGESTION },
  ],
  warnings: [
    { kind: "execution-budget", message: "预算耗尽：2 个叶子保留 pending" },
    { kind: "leaf-cap", message: "叶子超限：1 个叶子本轮不执行" },
  ],
});

const p7DoneFixture = progressFixture({
  runId: "run-p7-done-1",
  task: "P7 夹具：普通已完成任务",
  status: "done",
  phase: "done",
  createdAt: 1795938100000,
  durationMs: 40000,
  durationText: "40 秒",
  leaves: [
    { id: "P7-C1", goal: "实现并测试功能", status: "done", verify: "node test 退出码 0" },
    { id: "P7-C2", goal: "补 README 用法", status: "done", verify: "README 含用法小节" },
  ],
  steps: [
    { agent: "planner", label: "拆解 2 个叶子", status: "done", detail: "2 个叶子" },
    { agent: "executor", label: "执行 P7-C1", status: "done", detail: "实现完成" },
    { agent: "verifier", label: "验证 P7-C2", status: "done", detail: "VERDICT: PASS" },
  ],
  warnings: [],
});


let stateMap = new Map([
  [liveRun.runId, liveRun],
  [doneRun.runId, doneRun],
  [errorRun.runId, errorRun],
  [interruptedRun.runId, interruptedRun],
  [treeRun.runId, treeRun],
  [treeLiveRun.runId, treeLiveRun],
  [runningRun.runId, runningRun],
  [partialWarnRun.runId, partialWarnRun],
  [gateFlagFixture.run.runId, gateFlagFixture.run],
  [planQualityFixture.run.runId, planQualityFixture.run],
  [planQualityManyFixture.run.runId, planQualityManyFixture.run],
]);
PROGRESS_FIXTURES.forEach((fx) => stateMap.set(fx.run.runId, fx.run));

// AH_RUNS=<autoharness-runs.json> 时改用真实历史数据跑一遍（覆盖老格式：没有 phases 的 run）
const REAL_DATA = !!process.env.AH_RUNS;
if (REAL_DATA) {
  const fileRuns = JSON.parse(fs.readFileSync(process.env.AH_RUNS, "utf8"));
  stateMap = new Map(fileRuns.filter((r) => r && r.runId).map((r) => [r.runId, r]));
  RUNS = fileRuns
    .filter((r) => r && r.runId)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .map((r) => ({
      runId: r.runId,
      task: r.task,
      type: r.type,
      status: r.status,
      phase: r.phase,
      createdAt: r.createdAt,
      current: r.current || null,
      planCount: (r.plan || []).length,
      stepCount: (r.steps || []).length,
    }));
}

// ---------- 最小 React 桩件 ----------
const hooks = { list: [], effects: new Map(), refs: {}, idx: 0 };
let dirty = true;

const React = {
  createElement(type, props, ...children) {
    const flat = [];
    const push = (c) => {
      if (Array.isArray(c)) c.forEach(push);
      else if (c !== null && c !== undefined && c !== false) flat.push(c);
    };
    children.forEach(push);
    const p = {};
    if (props) for (const k of Object.keys(props)) p[k] = props[k];
    if (flat.length) p.children = flat.length === 1 ? flat[0] : flat;
    return { type, props: p };
  },
  useState(init) {
    const i = hooks.idx++;
    if (!(i in hooks.list)) hooks.list[i] = typeof init === "function" ? init() : init;
    return [hooks.list[i], (v) => {
      hooks.list[i] = typeof v === "function" ? v(hooks.list[i]) : v;
      dirty = true;
    }];
  },
  // useEffect 带 deps：同一下标 deps 没变就不再跑（`[]` 只跑一次，和 React 一致）；
  // deps 变了先调上一次的 cleanup 再重跑。P5 的「提交后自动跳转」依赖这一点
  // （那个 effect 的 deps 是 [pendingTask, real]，提交成功后 real 变化才会触发）。
  useEffect(fn, deps) {
    const i = hooks.idx++;
    const prev = hooks.effects.get(i);
    const same = !!prev && !!deps && !!prev.deps &&
      deps.length === prev.deps.length &&
      deps.every((d, k) => d === prev.deps[k]);
    if (same) return;
    if (prev && typeof prev.cleanup === "function") prev.cleanup();
    const entry = { deps: deps || null, cleanup: null };
    hooks.effects.set(i, entry);
    Promise.resolve().then(() => {
      const cleanup = fn();
      if (typeof cleanup === "function") entry.cleanup = cleanup;
    });
  },
  useRef(v) {
    const i = hooks.idx++;
    if (!(i in hooks.refs)) hooks.refs[i] = { current: v };
    return hooks.refs[i];
  },
  useMemo(fn) { return fn(); },
  useCallback(fn) { return fn; },
};

// ---------- 假浏览器环境 ----------
// intervals 保留「所有注册过的回调」（老用例仍可逐一触发）；
// liveTimers 只保留当前仍活跃的定时器，用于验证「终态后停止轮询」。
const intervals = [];
const liveTimers = new Map();
let timerSeq = 0;
const timeouts = [];
const fetched = [];
// P7：复制 runId 按钮通过 navigator.clipboard 写入；记下写入内容以便断言真的复制了 runId。
const clipboardWrites = [];

function response(data) {
  return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(data), text: () => Promise.resolve("") });
}

function fakeFetch(url, opts) {
  const u = String(url);
  fetched.push({ url: u, method: (opts && opts.method) || "GET", body: opts && opts.body });
  if (scenarioMode) return scenarioFetch(u, opts);
  if (u === "/autoharness/api/v1/runs") return response({ runs: RUNS });
  if (u === "/autoharness/api/state") {
    const newest = RUNS[0] ? stateMap.get(RUNS[0].runId) : null;
    return newest ? response(newest) : response({ status: "idle" });
  }
  const m = /\/autoharness\/api\/state\?run=([^&]+)/.exec(u);
  if (m) {
    const id = decodeURIComponent(m[1]);
    const hit = stateMap.get(id);
    return hit ? response(hit) : Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
  }
  if (u === "/autoharness/api/delete") return response({ deleted: true });
  return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
}

// ---------- P5：可控 fetch ----------
// 提示文案用例需要这些响应：409、网络错误、空列表、挂住不返回的列表、
// 提交成功后新出现的 run。scenarioMode 打开后 fakeFetch 交给 scenarioFetch；
// scenarioRoute 可以接管任意 URL（返回 Promise 表示接管，返回 undefined 走默认桩）。
let scenarioMode = false;
let scenarioRuns = [];
let scenarioState = new Map();
let scenarioRoute = null;

function scenarioNotFound() {
  return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
}

function scenarioFetch(u, opts) {
  if (scenarioRoute) {
    const out = scenarioRoute(u, opts);
    if (out !== undefined) return out;
  }
  if (u === "/autoharness/api/v1/runs") return response({ runs: scenarioRuns });
  if (u === "/autoharness/api/state") {
    const newest = scenarioRuns.length ? scenarioState.get(scenarioRuns[0].runId) : null;
    return response(newest || { status: "idle" });
  }
  const m = /\/autoharness\/api\/state\?run=([^&]+)/.exec(u);
  if (m) {
    const hit = scenarioState.get(decodeURIComponent(m[1]));
    return hit ? response(hit) : scenarioNotFound();
  }
  if (u === "/autoharness/api/delete") return response({ deleted: true });
  return scenarioNotFound();
}

const doc = {
  documentElement: { getAttribute: () => null, className: "" },
  head: { appendChild() {}, removeChild() {} },
  createElement: () => ({ setAttribute() {}, style: {}, textContent: "" }),
  querySelector: () => null,
};

const sandbox = {
  console: { log() {}, warn() {}, error() {} },
  document: doc,
  fetch: fakeFetch,
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  navigator: {
    clipboard: {
      writeText: (text) => {
        clipboardWrites.push(String(text));
        return Promise.resolve();
      },
    },
  },
  getComputedStyle: () => ({ colorScheme: "light" }),
  MutationObserver: class { observe() {} disconnect() {} },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  setInterval: (cb) => {
    intervals.push(cb);
    const id = ++timerSeq;
    liveTimers.set(id, cb);
    return id;
  },
  clearInterval: (id) => { liveTimers.delete(id); },
  setTimeout: (cb) => { timeouts.push(cb); return timeouts.length; },
  clearTimeout: () => {},
  Date,
  Math,
  JSON,
  Promise,
  URL,
  encodeURIComponent,
  decodeURIComponent,
  String,
  Number,
  Object,
  Array,
  console,
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.self = sandbox;

let captured = null;
sandbox.__ModuleLoader__ = { load: (def) => { captured = def; } };
sandbox.require = (name) => {
  if (name === "react") return React;
  throw new Error("unexpected require: " + name);
};

vm.createContext(sandbox);
vm.runInContext(clientSrc, sandbox, { filename: "client.js" });

if (!captured || typeof captured.factory !== "function") throw new Error("client.js 没有通过 __ModuleLoader__.load 注册 factory");
const mod = captured.factory(sandbox.require);

// ---------- 取注册进 main 的面板组件 ----------
let Panel = null;
mod.apply({
  slots: {
    inject: (_name, cb) => cb(),
    register: (desc, comp) => {
      if (desc && desc.name === "main") Panel = comp;
      return null;
    },
  },
  effect: (cb) => { cb(); },
});
if (!Panel) throw new Error("apply 没有注册 main 面板");

// ---------- 渲染驱动 ----------
let tree = null;
let renders = 0;

function renderOnce() {
  hooks.idx = 0;
  dirty = false;
  renders++;
  return Panel();
}

async function settle(rounds = 12) {
  for (let i = 0; i < rounds; i++) {
    tree = renderOnce();
    await new Promise((r) => setTimeout(r, 0));
    if (!dirty) { await new Promise((r) => setTimeout(r, 0)); }
  }
}

function textOf(node) {
  if (node === null || node === undefined || node === true || node === false) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(" ");
  if (typeof node === "object" && node.props) {
    const c = node.props.children;
    return (c === undefined ? "" : textOf(c));
  }
  return "";
}

function findAll(node, pred, out = []) {
  if (!node) return out;
  if (Array.isArray(node)) { node.forEach((n) => findAll(n, pred, out)); return out; }
  if (typeof node !== "object" || !node.props) return out;
  if (pred(node)) out.push(node);
  findAll(node.props.children, pred, out);
  return out;
}

function buttonByText(label) {
  const buttons = findAll(tree, (n) => n.props && typeof n.props.onClick === "function" && (n.type === "button" || n.type === "div"));
  for (const b of buttons) {
    const t = textOf(b).trim();
    if (t === label) return b;
  }
  return null;
}

function cardByText(substr) {
  const cards = findAll(tree, (n) => n.props && typeof n.props.onClick === "function" && n.props.className && String(n.props.className).indexOf("card") >= 0);
  for (const c of cards) if (textOf(c).indexOf(substr) >= 0) return c;
  return null;
}

// 只触发「当前还活着」的定时器：被 clearInterval 清掉的不再触发，
// 这样「终态后停止轮询」才能被真实验证。
function fireLiveTimers() {
  for (const cb of Array.from(liveTimers.values())) cb();
}

function liveTimerCount() {
  return liveTimers.size;
}

// 某条 run 的 /state 请求次数（轮询是否还在发请求）。
function statePollCount(runId) {
  const u = "/autoharness/api/state?run=" + encodeURIComponent(runId);
  return fetched.filter((f) => f.url === u).length;
}

// 列表卡：已完成 X/Y 叶子 · Z%
function parsedListProgress(text) {
  const m = /已完成 (\d+)\/(\d+) 叶子 · (\d+)%/.exec(text);
  if (!m) return null;
  const done = Number(m[1]);
  const total = Number(m[2]);
  const percent = Number(m[3]);
  return { done, total, percent, computed: total ? Math.round((done / total) * 100) : 0 };
}

// 详情页的叶子进度卡（标题「叶子进度」+ 百分比 + 进度条 + 一组数字）。
function progressCard() {
  return findAll(tree, (n) => n.props && typeof n.props === "object" && String(n.props.className || "").indexOf("card") >= 0 && textOf(n).indexOf("叶子进度") >= 0)[0] || null;
}

function cardPercent(card) {
  if (!card) return null;
  const m = /(\d+)%/.exec(textOf(card));
  return m ? Number(m[1]) : null;
}

// 进度条填充宽度（百分比数值的第二种表达，防止文字对、条不对）。
function barWidthOf(node) {
  if (!node) return null;
  const bars = findAll(node, (n) => n.props && n.props.className === "pbar");
  if (!bars.length) return null;
  const fill = findAll(bars[0], (n) => n.props && n.props.style && typeof n.props.style.width === "string")[0];
  return fill ? fill.props.style.width : null;
}

// ---------- P5：提示文案用例 ----------
// 七类提示的原文都直接写进断言（字符串级比较），既验证「该出现时出现」，
// 也验证「触发条件不满足时不出现、不发请求（不提交）」。

function p5Run(over) {
  const spec = Object.assign({
    runId: "run-p5-1",
    task: "P5 夹具任务",
    status: "done",
    createdAt: Date.now(),
    current: null,
  }, over);
  const leafStatus = spec.leafStatus ||
    (spec.status === "executing" ? "running" : (spec.status === "paused" ? "pending" : "done"));
  const root = {
    id: "root",
    children: [{
      id: "P5-A1",
      title: "提示文案断言叶子",
      goal: "提示文案断言叶子",
      verify: "node test/panel-harness.mjs",
      leaf: true,
      status: leafStatus,
      children: [],
      increments: [],
      deps: [],
    }],
  };
  const run = {
    runId: spec.runId,
    task: spec.task,
    type: "code",
    acceptance: "node test/panel-harness.mjs 退出码 0",
    status: spec.status,
    phase: spec.status === "executing" ? "executing" : (spec.status === "paused" ? "paused" : (spec.status === "error" ? "executing" : "done")),
    createdAt: spec.createdAt,
    updatedAt: spec.createdAt,
    current: spec.current,
    plan: [{ id: "P5-A1", goal: "提示文案断言叶子", verify: "node test/panel-harness.mjs", status: leafStatus }],
    phases: panelPhasesFromTree(root),
    steps: [{ agent: "planner", label: "拆解 root", status: "done", detail: "1 个叶子" }],
    tree: root,
  };
  const summary = {
    runId: run.runId,
    task: run.task,
    type: run.type,
    status: run.status,
    phase: run.phase,
    createdAt: run.createdAt,
    current: run.current,
    planCount: 1,
    stepCount: run.steps.length,
  };
  return { run, summary };
}

// 干净面板：清 hooks / 定时器 / 请求记录，换成用例自己的列表数据与 fetch 接管。
function resetPanel(opts = {}) {
  hooks.list = [];
  hooks.effects = new Map();
  hooks.refs = {};
  hooks.idx = 0;
  dirty = true;
  tree = null;
  scenarioMode = true;
  scenarioRuns = opts.runs || [];
  scenarioState = opts.state || new Map();
  scenarioRoute = opts.route || null;
  fetched.length = 0;
  intervals.length = 0;
  liveTimers.clear();
  timeouts.length = 0;
}

// 按可见文案点按钮；找不到直接抛错（真正的回归会以非 0 退出码暴露）。
async function clickButton(label, evt) {
  const btn = buttonByText(label);
  if (!btn || typeof btn.props.onClick !== "function") throw new Error("P5：找不到按钮「" + label + "」");
  btn.props.onClick(evt || { stopPropagation() {}, preventDefault() {} });
  await settle();
  return btn;
}

// 填需求输入框（stage 0 的第一个 textarea）。
async function typeNeed(value) {
  const ta = findAll(tree, (n) => n.type === "textarea" && n.props && typeof n.props.onChange === "function")[0] || null;
  if (!ta) throw new Error("P5：需求阶段找不到输入框");
  ta.props.onChange({ target: { value } });
  await settle();
}

// 首页 → 新建任务（stage 0：需求）
async function openWizard() {
  await clickButton("＋ 新建任务");
}

// stage 0 → AI 优化 → 计划（能点「提交并开始执行 →」的那一屏）
async function toSubmitStage() {
  await clickButton("交给 AI 优化需求 →");
  await clickButton("确认，去拆解 →");
}

async function p5HintChecks() {
  // 1) 空任务校验：需求非空时不提示；清空后点「交给 AI 优化需求」就地提示，且不发 start。
  resetPanel({ runs: [] });
  await settle();
  await openWizard();
  check("P5 空任务：需求非空时不显示空任务提示",
    textOf(tree).indexOf("任务不能为空（空任务不提交）：请先输入一句任务描述。") < 0,
    textOf(tree).replace(/\s+/g, " ").slice(0, 160));
  await typeNeed("   ");
  await clickButton("交给 AI 优化需求 →");
  check("P5 空任务：空任务时就地提示校验原文",
    textOf(tree).indexOf("任务不能为空（空任务不提交）：请先输入一句任务描述。") >= 0,
    textOf(tree).replace(/\s+/g, " ").slice(0, 220));
  check("P5 空任务：空任务没有发 start 请求（不提交）",
    fetched.every((f) => f.url !== "/autoharness/api/v2/start"),
    "fetched=" + fetched.map((f) => f.method + " " + f.url).join(","));
  await typeNeed("把 README 的安装步骤补全");
  check("P5 空任务：补上需求后提示消失",
    textOf(tree).indexOf("任务不能为空（空任务不提交）") < 0,
    textOf(tree).replace(/\s+/g, " ").slice(0, 160));

  // 2) 409 无 agent：提交前不出现；提交后提示 409 原文，且不误报成网络错误 / 等待态。
  resetPanel({
    runs: [],
    route: (u) => (u === "/autoharness/api/v2/start"
      ? Promise.resolve({ ok: false, status: 409, json: () => Promise.resolve({ error: "没有活跃会话：请先在对话里发一条消息" }) })
      : undefined),
  });
  await settle();
  await openWizard();
  await toSubmitStage();
  check("P5 409：提交前不出现无 agent 提示，也不出现网络错误提示",
    textOf(tree).indexOf("没有活跃会话（HTTP 409") < 0 && textOf(tree).indexOf("网络错误：无法连接 AutoHarness 服务") < 0,
    textOf(tree).replace(/\s+/g, " ").slice(0, 160));
  await clickButton("提交并开始执行 →");
  check("P5 409：提示 HTTP 409 无可用 agent 原文",
    textOf(tree).indexOf("没有活跃会话（HTTP 409，无可用 agent）：请先在对话里发一条消息，再从面板提交。") >= 0,
    textOf(tree).replace(/\s+/g, " ").slice(0, 300));
  check("P5 409：不会误报成网络错误",
    textOf(tree).indexOf("网络错误：无法连接 AutoHarness 服务") < 0,
    textOf(tree).replace(/\s+/g, " ").slice(0, 220));
  check("P5 409：没有进入「已提交，等待开始」",
    textOf(tree).indexOf("已提交，等待开始") < 0,
    textOf(tree).replace(/\s+/g, " ").slice(0, 160));

  // 3) 网络错误：fetch 直接 reject → 提示无法连接服务；不误报 409，也不进等待态。
  resetPanel({
    runs: [],
    route: (u) => (u === "/autoharness/api/v2/start" ? Promise.reject(new Error("Failed to fetch")) : undefined),
  });
  await settle();
  await openWizard();
  await toSubmitStage();
  await clickButton("提交并开始执行 →");
  check("P5 网络错误：提示无法连接 AutoHarness 服务的原文",
    textOf(tree).indexOf("网络错误：无法连接 AutoHarness 服务（Failed to fetch）。请确认网络和 DSH 宿主正常后重试。") >= 0,
    textOf(tree).replace(/\s+/g, " ").slice(0, 300));
  check("P5 网络错误：不误报 409 无 agent",
    textOf(tree).indexOf("没有活跃会话（HTTP 409") < 0,
    textOf(tree).replace(/\s+/g, " ").slice(0, 220));
  check("P5 网络错误：没有进入「已提交，等待开始」",
    textOf(tree).indexOf("已提交，等待开始") < 0,
    textOf(tree).replace(/\s+/g, " ").slice(0, 160));

  // 4) 提交后等待 + 跳转：成功 → 等待卡（排队 / 自动跳转说明）；新 run 出现 → 自动跳到它的详情。
  const p5New = p5Run({ runId: "run-p5-new-1", task: "P5 提交后等待与跳转任务", status: "executing", current: "P5-A1" });
  resetPanel({
    runs: [],
    route: (u) => (u === "/autoharness/api/v2/start" ? response({ submitted: true, agentId: "session-1" }) : undefined),
  });
  await settle();
  await openWizard();
  await typeNeed("P5 提交后等待与跳转任务");
  await toSubmitStage();
  check("P5 提交后等待：提交前没有「已提交，等待开始」",
    textOf(tree).indexOf("已提交，等待开始") < 0,
    textOf(tree).replace(/\s+/g, " ").slice(0, 160));
  await clickButton("提交并开始执行 →");
  let t = textOf(tree);
  check("P5 提交后等待：显示「已提交，等待开始」与排队状态",
    t.indexOf("已提交，等待开始") >= 0 && t.indexOf("排队") >= 0,
    t.replace(/\s+/g, " ").slice(0, 260));
  check("P5 提交后等待：说明会自动跳转到五步页原文",
    t.indexOf("提交成功，进入等待态；agent 收到消息后会调用 autoharness_run，run 出现时自动跳转到它的五步页（无需重复提交）。") >= 0,
    t.replace(/\s+/g, " ").slice(-300));
  check("P5 提交后等待：成功时不出现 409 / 网络错误 / 空任务提示",
    t.indexOf("没有活跃会话（HTTP 409") < 0 &&
      t.indexOf("网络错误：无法连接 AutoHarness 服务") < 0 &&
      t.indexOf("任务不能为空（空任务不提交）") < 0,
    t.replace(/\s+/g, " ").slice(0, 220));
  // 让 /state 返回这条新 run：pendingTask 匹配后面板应自动切到它的五步页（等待卡消失）。
  scenarioRuns = [p5New.summary];
  scenarioState.set(p5New.run.runId, p5New.run);
  fireLiveTimers();
  await settle();
  t = textOf(tree);
  check("P5 跳转：新 run 出现后自动跳到它的详情页",
    t.indexOf("P5 提交后等待与跳转任务") >= 0 && t.indexOf("已提交，等待开始") < 0,
    t.replace(/\s+/g, " ").slice(0, 240));
  check("P5 跳转：详情页展示执行轨迹与当前叶子",
    t.indexOf("执行轨迹") >= 0 && t.indexOf("当前增量 · P5-A1") >= 0,
    t.replace(/\s+/g, " ").slice(0, 240));

  // 5) 删除确认：未点删除时不显示确认文案；点删除后出现确认卡但先不发请求；
  //    点「确认删除」才真正 POST /delete。
  const p5Del = p5Run({ runId: "run-p5-del-1", task: "P5 删除确认任务", status: "done" });
  resetPanel({ runs: [p5Del.summary], state: new Map([[p5Del.run.runId, p5Del.run]]) });
  await settle();
  await clickButton("任务");
  let d = textOf(tree);
  check("P5 删除确认：未点删除时不显示确认文案",
    d.indexOf("确认删除任务？") < 0,
    d.replace(/\s+/g, " ").slice(0, 200));
  check("P5 删除确认：未点删除时不显示「确认删除」按钮",
    !buttonByText("确认删除"),
    d.replace(/\s+/g, " ").slice(0, 160));
  check("P5 删除确认：列表卡有删除入口", !!buttonByText("删除"));
  await clickButton("删除", { stopPropagation() {} });
  d = textOf(tree);
  check("P5 删除确认：点删除后显示「确认删除任务？」与不可恢复文案",
    d.indexOf("确认删除任务？") >= 0 && d.indexOf("删除后不可恢复") >= 0,
    d.replace(/\s+/g, " ").slice(0, 260));
  check("P5 删除确认：确认前不发 delete 请求（不提交）",
    fetched.every((f) => f.url !== "/autoharness/api/delete"),
    "fetched=" + fetched.map((f) => f.method + " " + f.url).join(","));
  check("P5 删除确认：确认卡片带「取消」出口", !!buttonByText("取消"));
  await clickButton("确认删除");
  check("P5 删除确认：点「确认删除」后才发 delete 请求",
    fetched.some((f) => f.url === "/autoharness/api/delete" && f.method === "POST"),
    "fetched=" + fetched.map((f) => f.method + " " + f.url).join(","));

  // 6) 加载中占位 / 空列表占位：/v1/runs 挂住不返回 → 加载中；返回 0 条 → 空列表占位。
  let releaseRuns = null;
  const runsGate = new Promise((resolve) => { releaseRuns = resolve; });
  resetPanel({ runs: [], route: (u) => (u === "/autoharness/api/v1/runs" ? runsGate : undefined) });
  tree = renderOnce();
  await new Promise((r) => setTimeout(r, 0));
  tree = renderOnce();
  let h = textOf(tree);
  check("P5 加载中：首页显示加载中占位",
    h.indexOf("任务列表加载中…") >= 0,
    h.replace(/\s+/g, " ").slice(0, 200));
  check("P5 加载中：首页加载时不显示空列表文案",
    h.indexOf("任务列表为空：还没有任务") < 0,
    h.replace(/\s+/g, " ").slice(0, 200));
  await clickButton("任务");
  h = textOf(tree);
  check("P5 加载中：任务列表页显示加载中占位",
    h.indexOf("任务列表加载中…") >= 0,
    h.replace(/\s+/g, " ").slice(0, 220));
  check("P5 加载中：列表加载时不显示空列表占位",
    h.indexOf("任务列表为空：还没有任何任务") < 0,
    h.replace(/\s+/g, " ").slice(0, 220));
  releaseRuns(response({ runs: [] }));
  await settle();
  h = textOf(tree);
  check("P5 空列表：服务端返回 0 条时显示空列表占位原文",
    h.indexOf("任务列表为空：还没有任何任务。点「新建任务」开始，或在对话里让 AutoHarness 跑一个任务。") >= 0,
    h.replace(/\s+/g, " ").slice(0, 260));
  check("P5 空列表：加载完成后不再显示加载中占位",
    h.indexOf("任务列表加载中…") < 0,
    h.replace(/\s+/g, " ").slice(0, 220));
  // 列表页头部的回首页入口叫「← 返回」，详情/首页头部才叫「首页」。
  if (buttonByText("首页")) await clickButton("首页");
  else await clickButton("← 返回");
  h = textOf(tree);
  check("P5 空列表：首页显示空列表占位",
    h.indexOf("任务列表为空：还没有任务，点「新建任务」开始") >= 0,
    h.replace(/\s+/g, " ").slice(0, 240));
}

// ---------- P7：失败叶子 / 失败原因 / 手动续跑区块 ----------
// 详情里的续跑区块只在「有失败叶子 / 有 pending 叶子 / run 本身失败」时渲染。
// 这里分别用 fail、partial 两个夹具验证该出现的内容逐字出现，再用普通 done
// 夹具验证不该出现的续跑区块完全消失。
function resumeCardOf() {
  return findAll(tree, (n) => n.props && String(n.props.className || "").indexOf("card") >= 0 && textOf(n).indexOf("失败叶子与续跑") >= 0)[0] || null;
}

async function openRunDetail(task) {
  await clickButton("任务");
  const card = cardByText(task);
  if (!card) return false;
  card.props.onClick();
  await settle();
  return true;
}

async function p7ResumeChecks() {
  for (const spec of [
    { fx: p7FailFixture, failId: P7_FAIL_ID, pending: 0 },
    { fx: p7PartialFixture, failId: "P7-B3", pending: 2 },
  ]) {
    const { fx } = spec;
    const runId = fx.run.runId;
    const label = "P7 " + fx.run.status + "：";
    resetPanel({ runs: [fx.summary], state: new Map([[runId, fx.run]]) });
    await settle();
    const opened = await openRunDetail(fx.run.task);
    check(label + "列表里能找到这条任务并能点开详情", opened, textOf(tree).replace(/\s+/g, " ").slice(0, 180));
    if (!opened) continue;

    const rc = resumeCardOf();
    const rt = rc ? textOf(rc) : "";
    check(label + "详情出现「失败叶子与续跑」区块", !!rc, textOf(tree).replace(/\s+/g, " ").slice(0, 220));
    check(label + "区块含失败叶子 id " + spec.failId, !!rc && rt.indexOf(spec.failId) >= 0,
      rt.replace(/\s+/g, " ").slice(0, 260));
    check(label + "区块含失败原因摘要原文",
      !!rc && rt.indexOf("失败原因摘要：" + spec.failId + "：" + P7_FAIL_REASON) >= 0,
      rt.replace(/\s+/g, " ").slice(0, 260));
    check(label + "区块含该叶子的原因与反思建议",
      !!rc && rt.indexOf("原因：" + P7_FAIL_REASON) >= 0 && rt.indexOf("反思建议：" + P7_FAIL_SUGGESTION) >= 0,
      rt.replace(/\s+/g, " ").slice(0, 260));
    check(label + "区块含失败 / 未执行计数",
      !!rc && rt.indexOf("失败 1 · 未执行 " + spec.pending) >= 0,
      rt.replace(/\s+/g, " ").slice(0, 220));

    // 续跑提示必须把 runId 写全：既能直接说「续跑 <id>」，也给出 resume="<id>"。
    check(label + "区块含带 runId 的手动续跑提示原文",
      !!rc && rt.indexOf(p7ResumeHint(runId)) >= 0,
      rt.replace(/\s+/g, " ").slice(0, 320));
    check(label + "区块含 resume=\"" + runId + "\" 精确指令",
      !!rc && rt.indexOf('resume="' + runId + '"') >= 0,
      rt.replace(/\s+/g, " ").slice(0, 320));
    check(label + "区块说明不会自动 retry、需手动续跑",
      !!rc && rt.indexOf("不会自动重试：终态后轮询已停止，页面不会自动 resume / retry；需要你手动发起续跑。") >= 0,
      rt.replace(/\s+/g, " ").slice(-260));

    // runId 单独一个 <code>，用户可直接选中复制。
    const runIdCode = rc ? findAll(rc, (n) => n.type === "code")[0] : null;
    check(label + "区块用 code 展示完整 runId",
      !!runIdCode && textOf(runIdCode).trim() === runId,
      runIdCode ? textOf(runIdCode) : "没有 code");

    // 「复制 runId」按钮：aria-label 与可见文案一致，且点击真的把 runId 写进剪贴板。
    const copyBtn = rc
      ? findAll(rc, (n) => n.type === "button" && textOf(n).trim() === "复制 runId")[0]
      : null;
    check(label + "复制 runId 按钮的可见文案是「复制 runId」",
      !!copyBtn, copyBtn ? textOf(copyBtn) : "找不到按钮");
    check(label + "复制 runId 按钮的 aria-label 是「复制 runId」",
      !!copyBtn && copyBtn.props["aria-label"] === "复制 runId",
      copyBtn ? "aria-label=" + copyBtn.props["aria-label"] : "找不到按钮");
    if (copyBtn) {
      clipboardWrites.length = 0;
      const target = { textContent: "复制 runId" };
      copyBtn.props.onClick({ stopPropagation() {}, preventDefault() {}, currentTarget: target });
      await settle();
      check(label + "点复制按钮写入剪贴板的是该 run 的 runId",
        clipboardWrites.length === 1 && clipboardWrites[0] === runId,
        "writes=" + JSON.stringify(clipboardWrites));
      check(label + "复制成功后按钮反馈「已复制 runId」",
        target.textContent === "已复制 runId", "textContent=" + target.textContent);
    }

    if (spec.pending > 0) {
      check(label + "区块列出 pending 叶子并说明续跑会重跑",
        !!rc && rt.indexOf("未执行（pending）· " + spec.pending) >= 0 &&
          rt.indexOf("P7-B4 · P7-B5（超限或预算耗尽，续跑会重新执行）") >= 0,
        rt.replace(/\s+/g, " ").slice(-300));
    } else {
      check(label + "没有 pending 叶子时不渲染 pending 小节",
        !!rc && rt.indexOf("未执行（pending）") < 0,
        rt.replace(/\s+/g, " ").slice(0, 220));
    }
  }

  // 普通 done run：详情正常，但续跑区块、复制按钮、续跑提示全部不出现。
  const doneFx = p7DoneFixture;
  resetPanel({ runs: [doneFx.summary], state: new Map([[doneFx.run.runId, doneFx.run]]) });
  await settle();
  const doneOpened = await openRunDetail(doneFx.run.task);
  check("P7 done：普通已完成任务能点开详情", doneOpened,
    textOf(tree).replace(/\s+/g, " ").slice(0, 180));
  if (doneOpened) {
    const dt = textOf(tree);
    check("P7 done：详情正常渲染（不是未命中）",
      dt.indexOf("交付结果") >= 0 && dt.indexOf(doneFx.run.task) >= 0,
      dt.replace(/\s+/g, " ").slice(0, 200));
    check("P7 done：不出现「续跑（手动）」与「失败叶子与续跑」区块",
      dt.indexOf("续跑（手动）") < 0 && dt.indexOf("失败叶子与续跑") < 0,
      dt.replace(/\s+/g, " ").slice(0, 220));
    check("P7 done：不出现复制 runId 按钮与续跑提示",
      dt.indexOf("复制 runId") < 0 &&
        dt.indexOf("在对话里说「续跑") < 0 &&
        dt.indexOf('resume="') < 0 &&
        dt.indexOf("不会自动重试") < 0,
      dt.replace(/\s+/g, " ").slice(0, 220));
  }
}

// ---------- P9：暂停 / 继续按钮与宿主路由 ----------
function pauseButtonOf() {
  return findAll(tree, (n) => n.type === "button" && textOf(n).trim() === "暂停")[0] || null;
}
function resumeButtonOf() {
  return findAll(tree, (n) => n.type === "button" && textOf(n).trim() === "继续")[0] || null;
}
function controlRequests(url) {
  return fetched.filter((f) => f.url === url && f.method === "POST");
}

async function p9PauseResumeChecks() {
  // 1) running：详情显示「暂停」，点击 POST /pause 并给出「当前叶子完成后停止」提示。
  const liveFx = p5Run({ runId: "run-p9-live", task: "P9 运行中任务", status: "executing", current: "P5-A1" });
  resetPanel({
    runs: [liveFx.summary],
    state: new Map([[liveFx.run.runId, liveFx.run]]),
    route: (u) => (u === "/autoharness/api/pause"
      ? response({ paused: true, runId: liveFx.run.runId, immediate: false })
      : undefined),
  });
  await settle();
  const openedLive = await openRunDetail(liveFx.run.task);
  check("P9 running：能打开详情", openedLive, textOf(tree).replace(/\s+/g, " ").slice(0, 180));
  let pt = textOf(tree);
  check("P9 running：详情显示「暂停」按钮", !!pauseButtonOf(), pt.replace(/\s+/g, " ").slice(0, 180));
  check("P9 running：暂停按钮带 aria-label", !!pauseButtonOf() &&
    String(pauseButtonOf().props["aria-label"] || "").indexOf("暂停") >= 0,
    pauseButtonOf() ? String(pauseButtonOf().props["aria-label"]) : "没有按钮");
  check("P9 running：不显示「继续」按钮", !resumeButtonOf(), pt.replace(/\s+/g, " ").slice(0, 160));

  await clickButton("暂停");
  let reqs = controlRequests("/autoharness/api/pause");
  let reqBody = null;
  try { reqBody = reqs[0] ? JSON.parse(reqs[0].body) : null; } catch (e) { reqBody = null; }
  check("P9 暂停：点击后 POST /autoharness/api/pause 且带 runId",
    reqs.length === 1 && !!reqBody && reqBody.runId === liveFx.run.runId,
    "reqs=" + JSON.stringify(fetched.filter((f) => f.url.indexOf("pause") >= 0)));
  check("P9 暂停：成功提示「已请求暂停，当前叶子完成后停止」",
    textOf(tree).indexOf("已请求暂停，当前叶子完成后停止") >= 0,
    textOf(tree).replace(/\s+/g, " ").slice(-260));
  await settle();
  check("P9 暂停：不自动重试（只发一次）", controlRequests("/autoharness/api/pause").length === 1,
    "count=" + controlRequests("/autoharness/api/pause").length);

  // 2) paused：显示「已暂停」+ 「继续」；暂停态不再轮询 /state。
  const pausedFx = p5Run({ runId: "run-p9-paused", task: "P9 已暂停任务", status: "paused" });
  resetPanel({
    runs: [pausedFx.summary],
    state: new Map([[pausedFx.run.runId, pausedFx.run]]),
    route: (u) => (u === "/autoharness/api/resume"
      ? response({ submitted: true, runId: pausedFx.run.runId, agentId: "session-1" })
      : undefined),
  });
  await settle();
  const openedPaused = await openRunDetail(pausedFx.run.task);
  check("P9 paused：能打开详情", openedPaused, textOf(tree).replace(/\s+/g, " ").slice(0, 180));
  pt = textOf(tree);
  check("P9 paused：状态显示「已暂停」", pt.indexOf("已暂停") >= 0, pt.replace(/\s+/g, " ").slice(0, 180));
  check("P9 paused：详情显示「继续」按钮", !!resumeButtonOf(), pt.replace(/\s+/g, " ").slice(0, 180));
  check("P9 paused：继续按钮带 aria-label", !!resumeButtonOf() &&
    String(resumeButtonOf().props["aria-label"] || "").indexOf("继续") >= 0,
    resumeButtonOf() ? String(resumeButtonOf().props["aria-label"]) : "没有按钮");
  check("P9 paused：不显示「暂停」按钮", !pauseButtonOf(), pt.replace(/\s+/g, " ").slice(0, 160));

  // 暂停态不是 live：选中后第一次 /state 后轮询就停下；触发定时器不再发 /state。
  const pollsBefore = statePollCount(pausedFx.run.runId);
  fireLiveTimers();
  await settle();
  check("P9 paused：不触发 /state 轮询", statePollCount(pausedFx.run.runId) === pollsBefore,
    "before=" + pollsBefore + " after=" + statePollCount(pausedFx.run.runId));
  check("P9 paused：没有活跃的 /state 轮询定时器", liveTimerCount() <= 1, "liveTimers=" + liveTimerCount());

  await clickButton("继续");
  reqs = controlRequests("/autoharness/api/resume");
  reqBody = null;
  try { reqBody = reqs[0] ? JSON.parse(reqs[0].body) : null; } catch (e) { reqBody = null; }
  check("P9 继续：点击后 POST /autoharness/api/resume 且带 runId",
    reqs.length === 1 && !!reqBody && reqBody.runId === pausedFx.run.runId,
    "reqs=" + JSON.stringify(fetched.filter((f) => f.url.indexOf("resume") >= 0)));
  check("P9 继续：成功提示「已交给会话 agent，等待开始…」",
    textOf(tree).indexOf("已交给会话 agent，等待开始…") >= 0,
    textOf(tree).replace(/\s+/g, " ").slice(-260));
  await settle();
  check("P9 继续：不自动重试（只发一次）", controlRequests("/autoharness/api/resume").length === 1,
    "count=" + controlRequests("/autoharness/api/resume").length);

  // 3) error（还有失败叶子）：同样出现「继续」，点击 POST /resume 而不是自动重跑。
  const errorFx = p5Run({ runId: "run-p9-error", task: "P9 失败任务", status: "error", leafStatus: "fail" });
  resetPanel({
    runs: [errorFx.summary],
    state: new Map([[errorFx.run.runId, errorFx.run]]),
    route: (u) => (u === "/autoharness/api/resume"
      ? response({ submitted: true, runId: errorFx.run.runId, agentId: "session-1" })
      : undefined),
  });
  await settle();
  const openedError = await openRunDetail(errorFx.run.task);
  check("P9 error：能打开详情", openedError, textOf(tree).replace(/\s+/g, " ").slice(0, 180));
  check("P9 error：有失败叶子时显示「继续」按钮", !!resumeButtonOf(),
    textOf(tree).replace(/\s+/g, " ").slice(0, 200));
  check("P9 error：没有失败/未完成叶子前不会自动发 resume 请求",
    controlRequests("/autoharness/api/resume").length === 0,
    "count=" + controlRequests("/autoharness/api/resume").length);
  await clickButton("继续");
  check("P9 error：点击继续 POST /autoharness/api/resume",
    controlRequests("/autoharness/api/resume").length === 1,
    "count=" + controlRequests("/autoharness/api/resume").length);

  // 4) done：没有可暂停 / 可继续的叶子，两个按钮都不出现。
  const doneFx = p5Run({ runId: "run-p9-done", task: "P9 已完成任务", status: "done" });
  resetPanel({ runs: [doneFx.summary], state: new Map([[doneFx.run.runId, doneFx.run]]) });
  await settle();
  const openedDone = await openRunDetail(doneFx.run.task);
  check("P9 done：能打开详情", openedDone, textOf(tree).replace(/\s+/g, " ").slice(0, 180));
  check("P9 done：不显示暂停 / 继续按钮", !pauseButtonOf() && !resumeButtonOf(),
    textOf(tree).replace(/\s+/g, " ").slice(0, 180));
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : ""));
}

async function main() {
  // 1) 首屏
  await settle();
  check("首屏渲染且拉取了任务列表", fetched.some((f) => f.url === "/autoharness/api/v1/runs"), "fetched=" + fetched.map((f) => f.url).join(","));

  // 2) 进入任务管理
  const tasksBtn = buttonByText("任务");
  check("头部有「任务」入口", !!tasksBtn);
  if (!tasksBtn) return;
  tasksBtn.props.onClick();
  await settle();
  const listText = textOf(tree);
  check("任务列表显示已完成任务", listText.indexOf("double(n)") >= 0, listText.slice(0, 120));
  check("任务列表显示进行中任务", listText.indexOf("产品设计 v2") >= 0);
  check("任务列表把中断的任务标成「已中断」", listText.indexOf("已中断") >= 0, "");

  // 3) 点已完成任务
  const doneCard = cardByText("double(n)");
  check("已完成任务卡可点击", !!doneCard);
  if (doneCard) {
    doneCard.props.onClick();
    await settle();
    let t = textOf(tree);
    check("点已完成任务后能看到它的信息", t.indexOf("double(n)") >= 0 && t.indexOf("交付结果") >= 0,
      t.slice(0, 200).replace(/\s+/g, " "));
    check("旧 run 没有 warnings 时不显示告警卡", t.indexOf("告警 ·") < 0, t.slice(0, 120).replace(/\s+/g, " "));
    // 五步页可以切换：计划 → 流程图，执行 → 轨迹
    const planTab = buttonByText("计划");
    if (planTab) { planTab.props.onClick(); await settle(); }
    t = textOf(tree);
    check("已完成任务能切到计划流程图", t.indexOf("计划与进度") >= 0 && t.indexOf("P1-A1") >= 0, t.slice(0, 200).replace(/\s+/g, " "));
    // 阶段可收起 / 展开（思维导图里始终有 P1-A1，所以按出现次数比较）
    const countP1A1 = () => textOf(tree).split("P1-A1").length - 1;
    const findPhaseRow = () => findAll(tree, (n) => typeof n.props.onClick === "function" && String(n.props.className || "").indexOf("trow") >= 0 && textOf(n).indexOf("P1") >= 0 && textOf(n).indexOf("-A") < 0)[0];
    const before = countP1A1();
    let phaseRow = findPhaseRow();
    if (phaseRow) { phaseRow.props.onClick(); await settle(); }
    check("计划树阶段可收起", countP1A1() === before - 1, "before=" + before + " after=" + countP1A1());
    phaseRow = findPhaseRow();
    if (phaseRow) { phaseRow.props.onClick(); await settle(); }
    check("计划树阶段可再展开", countP1A1() === before, "before=" + before + " after=" + countP1A1());
    const execTab = buttonByText("执行");
    if (execTab) { execTab.props.onClick(); await settle(); }
    t = textOf(tree);
    check("已完成任务能切到执行轨迹", t.indexOf("执行轨迹") >= 0 && t.indexOf("VERDICT: PASS") >= 0, t.slice(0, 200).replace(/\s+/g, " "));
    // 3b) 计时器轮询一次（模拟 2.5s 后的 /state 轮询）
    intervals.forEach((cb) => cb());
    await settle();
    t = textOf(tree);
    check("轮询后选中的已完成任务仍在", t.indexOf("double(n)") >= 0 && t.indexOf("产品设计 v2") < 0, t.slice(0, 200).replace(/\s+/g, " "));
  }

  // 4) 回到任务列表，点进行中任务
  let back = buttonByText("← 任务列表") || buttonByText("← 返回") || buttonByText("← 任务") || buttonByText("任务");
  if (back) { back.props.onClick(); await settle(); }
  else {
    const tasks = buttonByText("任务");
    if (tasks) { tasks.props.onClick(); await settle(); }
  }
  const liveCard = cardByText("产品设计 v2");
  check("进行中任务卡可点击", !!liveCard);
  if (liveCard) {
    liveCard.props.onClick();
    await settle();
    let t = textOf(tree);
    check("点进行中任务后能看到它的信息", t.indexOf("产品设计 v2") >= 0 && t.indexOf("当前增量") >= 0 && t.indexOf("执行轨迹") >= 0, t.slice(0, 200).replace(/\s+/g, " "));
    check("进行中任务显示当前增量", t.indexOf("P1-A2") >= 0 && t.indexOf("补齐缺口") >= 0, t.slice(0, 300).replace(/\s+/g, " "));
    intervals.forEach((cb) => cb());
    await settle();
    t = textOf(tree);
    check("轮询后选中的进行中任务仍在", t.indexOf("产品设计 v2") >= 0, t.slice(0, 160).replace(/\s+/g, " "));
  }

  // 5) 返回列表落点正确，且失败任务能看错误信息
  let back2 = buttonByText("任务") || buttonByText("← 任务列表");
  check("详情页有返回任务列表的入口", !!back2);
  if (back2) {
    back2.props.onClick();
    await settle();
    const listAgain = textOf(tree);
    check("从详情返回后停在任务列表（不是新建任务表单）", listAgain.indexOf("任务管理") >= 0 && listAgain.indexOf("用一句话描述你想要什么") < 0, listAgain.slice(0, 100).replace(/\s+/g, " "));
    const runningCard = cardByText("状态别名测试任务");
    const runningText = runningCard ? textOf(runningCard) : "";
    check("runStatusMeta: running 显示为运行中", !!runningCard && runningText.indexOf("运行中") >= 0 && runningText.indexOf("running") < 0, runningText.replace(/\s+/g, " ").slice(0, 120));
    const liveTreeCard = cardByText("递归树进行中任务");
    const liveTreeText = liveTreeCard ? textOf(liveTreeCard) : "";
    check("列表卡用展示 current（P1-A1）", liveTreeText.indexOf("当前 P1-A1") >= 0, liveTreeText.replace(/\s+/g, " ").slice(0, 160));
    check("列表卡显示 warnings 角标", liveTreeText.indexOf("⚠ 4") >= 0, liveTreeText.replace(/\s+/g, " ").slice(0, 160));
    const partialCard = cardByText("部分完成告警任务");
    const partialText = partialCard ? textOf(partialCard) : "";
    check("partial + warnings 显示角标", !!partialCard && partialText.indexOf("⚠ 2") >= 0, partialText.replace(/\s+/g, " ").slice(0, 120));
    const errCard = cardByText("技术选型笔记");
    check("失败任务卡可点击", !!errCard);
    if (errCard) {
      errCard.props.onClick();
      await settle();
      const et = textOf(tree);
      check("失败任务能看到错误与堆栈", et.indexOf("content.some is not a function") >= 0 && et.indexOf("失败") >= 0, et.slice(0, 180).replace(/\s+/g, " "));
    }
  }

  // 6) 递归树 state：顶层叶子阶段不重复渲染同一个 id
  let backTree = buttonByText("任务") || buttonByText("← 任务列表");
  if (backTree) { backTree.props.onClick(); await settle(); }
  const treeCard = cardByText("递归树单叶子");
  check("树形 state 任务卡可点击", !!treeCard);
  check("done + warnings 不显示列表角标", !!treeCard && textOf(treeCard).indexOf("⚠") < 0, treeCard ? textOf(treeCard).replace(/\s+/g, " ").slice(0, 120) : "");
  if (treeCard) {
    treeCard.props.onClick();
    await settle();
    const planTab = buttonByText("计划");
    if (planTab) { planTab.props.onClick(); await settle(); }
    const idRows = findAll(tree, (n) => n.props && String(n.props.className || "").indexOf("trow") >= 0)
      .map((row) => findAll(row, (c) => c.props && c.props.className === "tid")[0])
      .filter(Boolean)
      .map((c) => textOf(c).trim());
    const p1Rows = idRows.filter((x) => x === "P1");
    const p1aRows = idRows.filter((x) => x === "P1-A1");
    check("树形 state: 行序为 需求,P1,P1-A1", idRows.join(",") === "需求,P1,P1-A1", "ids=" + idRows.join(","));
    check("树形 state: 叶子阶段只渲染一行 P1", p1Rows.length === 1, "ids=" + idRows.join(","));
    check("树形 state: 叶子增量用独立 id", p1aRows.length === 1, "ids=" + idRows.join(","));
    const tt = textOf(tree);
    check("树形 state: 叶子 goal/verify 可见", tt.indexOf("实现唯一叶子") >= 0 && tt.indexOf("检查唯一叶子") >= 0, tt.slice(0, 180).replace(/\s+/g, " "));
    check("done run 详情保留历史告警", tt.indexOf("告警 · 1 条") >= 0 && tt.indexOf("历史运行留下的告警") >= 0, tt.slice(0, 260).replace(/\s+/g, " "));

    // live 树 run：焦点落到展示 id P1-A1；点导图节点后链路用 nodeId 找回 P1 的步骤
    let backLiveTree = buttonByText("任务") || buttonByText("← 任务列表");
    if (backLiveTree) { backLiveTree.props.onClick(); await settle(); }
    const liveTreeCard2 = cardByText("递归树进行中任务");
    check("live 树任务卡可点击", !!liveTreeCard2);
    if (liveTreeCard2) {
      liveTreeCard2.props.onClick();
      await settle();
      let lt = textOf(tree);
      check("详情当前增量用展示 id", lt.indexOf("当前增量 · P1-A1") >= 0, lt.slice(0, 200).replace(/\s+/g, " "));
      check("详情展示 warnings 条数", lt.indexOf("告警 · 4 条") >= 0, lt.slice(0, 220).replace(/\s+/g, " "));
      check("详情展示 warnings 内容", lt.indexOf("叶子超限") >= 0 && lt.indexOf("本轮执行跳过超限叶子") >= 0);
      check("warnings 超过 3 条时折叠提示", lt.indexOf("还有 1 条，见 /state") >= 0, lt.slice(0, 260).replace(/\s+/g, " "));
      const livePlanTab = buttonByText("计划");
      if (livePlanTab) { livePlanTab.props.onClick(); await settle(); }
      const selectedRows = findAll(tree, (n) => n.props && String(n.props.className || "").indexOf("trow") >= 0 && String(n.props.className || "").indexOf("sel") >= 0);
      const selectedId = selectedRows.length
        ? (findAll(selectedRows[0], (c) => c.props && c.props.className === "tid")[0])
        : null;
      check("live 树焦点落到展示 id P1-A1", !!selectedId && textOf(selectedId).trim() === "P1-A1",
        selectedId ? textOf(selectedId).trim() : "没有选中行");
      const expandBtn = buttonByText("展开导图");
      if (expandBtn) { expandBtn.props.onClick(); await settle(); }
      const mapNodes = findAll(tree, (n) => n.type === "g" && n.props && typeof n.props.onClick === "function" && textOf(n).indexOf("P1-A1") >= 0);
      check("导图里有叶子节点 P1-A1", mapNodes.length > 0, "nodes=" + mapNodes.length);
      if (mapNodes.length) {
        mapNodes[0].props.onClick();
        await settle();
      }
      lt = textOf(tree);
      check("点导图节点后链路含执行/验证", lt.indexOf("执行链路") >= 0 && lt.indexOf("执行 P1") >= 0 && lt.indexOf("验证 P1") >= 0,
        lt.slice(-400).replace(/\s+/g, " "));

      // 首页 live 卡：当前增量同样用展示 id
      const homeBtn = buttonByText("首页");
      if (homeBtn) { homeBtn.props.onClick(); await settle(); }
      const homeText = textOf(tree);
      check("首页 live 卡展示 current 的展示 id", homeText.indexOf("递归树进行中任务") >= 0 && homeText.indexOf("当前增量 · P1-A1") >= 0,
        homeText.slice(0, 220).replace(/\s+/g, " "));
    }
  }

  // 7) 进度夹具：running / partial / done 三种状态的叶子进度 + /state 轮询生命周期。
  //    列表卡读 /v1/runs 汇总字段，详情读 /state 的 phases；两边必须给出同一组数字。
  let backProgress = buttonByText("任务") || buttonByText("← 任务列表");
  if (backProgress) { backProgress.props.onClick(); await settle(); }

  // 7a) 列表卡：进度文本、百分比数值、时长 / 失败 / 告警
  for (const fx of PROGRESS_FIXTURES) {
    const st = fx.run.status;
    const card = cardByText(fx.run.task);
    const cardText = card ? textOf(card) : "";
    const listed = parsedListProgress(cardText);
    check("进度夹具 " + st + "：列表进度文本与百分比", !!listed &&
      listed.done === fx.expected.done && listed.total === fx.expected.total &&
      listed.percent === fx.expected.percent && listed.percent === listed.computed,
      listed
        ? "期望 " + fx.expected.done + "/" + fx.expected.total + " · " + fx.expected.percent + "%，实际 " + listed.done + "/" + listed.total + " · " + listed.percent + "%"
        : "未找到进度文本：" + cardText.replace(/\s+/g, " ").slice(0, 100));
    check("进度夹具 " + st + "：列表时长 / 失败 / 告警", !!card &&
      cardText.indexOf("运行时长 " + fx.expected.duration) >= 0 &&
      cardText.indexOf("失败 " + fx.expected.fail) >= 0 &&
      cardText.indexOf("告警 " + fx.expected.warnings) >= 0,
      cardText.replace(/\s+/g, " ").slice(0, 150));
    check("进度夹具 " + st + "：列表进度条宽度 " + fx.expected.percent + "%",
      !!card && barWidthOf(card) === fx.expected.percent + "%",
      "width=" + (card ? barWidthOf(card) : "n/a"));
    if (fx.expected.currentDisplay) {
      check("进度夹具 " + st + "：列表当前叶子 id", cardText.indexOf("当前 " + fx.expected.currentDisplay) >= 0,
        cardText.replace(/\s+/g, " ").slice(0, 150));
    }
    // K2：终态 run 的列表卡要显示 run.metrics 的关键指标（与工具输出同口径）。
    if (fx.run.metrics) {
      check("K2 面板：" + st + " 列表卡显示 run 级指标（calls / leafDone / retryRate）", !!card &&
        cardText.indexOf("指标 calls 7") >= 0 &&
        cardText.indexOf("leafDone 3/leafTotal 3") >= 0 &&
        cardText.indexOf("retryRate 0.33") >= 0 &&
        cardText.indexOf("userCorrections 1") >= 0,
        cardText.replace(/\s+/g, " ").slice(0, 220));
    }
  }

  // 7b) 详情：同一组进度数字 + 当前叶子 + 轮询生命周期
  for (const fx of PROGRESS_FIXTURES) {
    const st = fx.run.status;
    const back = buttonByText("任务") || buttonByText("← 任务列表");
    if (back) { back.props.onClick(); await settle(); }
    const card = cardByText(fx.run.task);
    if (!card) { check("进度夹具 " + st + "：详情可点开", false, "列表里找不到卡片"); continue; }
    card.props.onClick();
    await settle();

    const pc = progressCard();
    const pcText = pc ? textOf(pc) : "";
    const m = /已完成 (\d+)\/(\d+) 叶子/.exec(pcText);
    const shown = m ? { done: Number(m[1]), total: Number(m[2]) } : null;
    const pct = cardPercent(pc);
    check("进度夹具 " + st + "：详情进度文本与百分比", !!shown &&
      shown.done === fx.expected.done && shown.total === fx.expected.total &&
      pct === fx.expected.percent && pct === Math.round((shown.done / shown.total) * 100),
      shown
        ? "期望 " + fx.expected.done + "/" + fx.expected.total + " · " + fx.expected.percent + "%，实际 " + shown.done + "/" + shown.total + " · " + pct + "%"
        : "未找到叶子进度卡：" + textOf(tree).replace(/\s+/g, " ").slice(0, 160));
    check("进度夹具 " + st + "：详情进度条宽度 " + fx.expected.percent + "%",
      !!pc && barWidthOf(pc) === fx.expected.percent + "%",
      "width=" + (pc ? barWidthOf(pc) : "n/a"));
    check("进度夹具 " + st + "：详情当前叶子 / 时长 / 失败 / 告警", !!pc &&
      pcText.indexOf("当前叶子 " + (fx.expected.currentDisplay || "—")) >= 0 &&
      pcText.indexOf("运行时长 " + fx.expected.duration) >= 0 &&
      pcText.indexOf("失败 " + fx.expected.fail) >= 0 &&
      pcText.indexOf("告警 " + fx.expected.warnings) >= 0,
      pcText.replace(/\s+/g, " ").slice(0, 180));

    // C1：带 usage 的 run 详情要显示调用数 / 上限 / 按角色分布（在「需求」页）。
    if (st === "done") {
      const demandTab = buttonByText("需求");
      if (demandTab) { demandTab.props.onClick(); await settle(); }
      const detailText = textOf(tree);
      check("C1 面板：详情显示 run 调用数与上限",
        detailText.indexOf("调用 7/180（planner 1 · executor 3 · verifier 3）") >= 0,
        detailText.replace(/\s+/g, " ").slice(0, 220));
      // K2：详情同屏显示 run.metrics 的关键指标（calls / leafDone / retryRate 等）。
      check("K2 面板：详情显示 run 级指标（calls / leafDone / retryRate / resumes）",
        detailText.indexOf("指标 calls 7") >= 0 &&
        detailText.indexOf("byRole planner 1 / executor 3 / verifier 3") >= 0 &&
        detailText.indexOf("elapsedMs 130000ms") >= 0 &&
        detailText.indexOf("activeMs 120000ms") >= 0 &&
        detailText.indexOf("leafDone 3/leafTotal 3") >= 0 &&
        detailText.indexOf("retryRate 0.33") >= 0 &&
        detailText.indexOf("resumes 1") >= 0 &&
        detailText.indexOf("userCorrections 1") >= 0,
        detailText.replace(/\s+/g, " ").slice(0, 300));
    }

    // 轮询：running 继续；done / partial 终态后停下。
    const pollsBefore = statePollCount(fx.run.runId);
    const timersBefore = liveTimerCount();
    fireLiveTimers();
    await settle();
    const pollsAfter = statePollCount(fx.run.runId);
    const timersAfter = liveTimerCount();
    if (st === "running") {
      check("running 夹具：选中后仍在轮询 /state", pollsAfter > pollsBefore,
        "before=" + pollsBefore + " after=" + pollsAfter + "；选中时定时器=" + timersBefore);
      check("running 夹具：轮询定时器保持活跃", timersAfter >= 2, "liveTimers=" + timersAfter);
    } else {
      check(st + " 夹具：终态后不再轮询 /state", pollsAfter === pollsBefore,
        "before=" + pollsBefore + " after=" + pollsAfter);
      check(st + " 夹具：终态后没有活跃的 /state 轮询", timersBefore <= 1 && timersAfter <= 1,
        "选中时定时器=" + timersBefore + " 触发后=" + timersAfter + "（只剩列表刷新 1 个）");
    }
  }

  // 7c) B2/B5/B3/B4：契约诊断标记（解析失败降级 / 弱契约 / 契约不足）+ 生效预算 +
  //     成本除数来源，都在面板详情里可见。
  {
    resetPanel({
      runs: [gateFlagFixture.summary],
      state: new Map([[gateFlagFixture.run.runId, gateFlagFixture.run]]),
    });
    await settle();
    const opened = await openRunDetail(gateFlagFixture.run.task);
    check(
      "B2/B5 夹具：能打开详情",
      opened,
      textOf(tree).replace(/\s+/g, " ").slice(0, 180)
    );
    if (opened) {
      const planTab = buttonByText("计划");
      if (planTab) {
        planTab.props.onClick();
        await settle();
      }
      const planText = textOf(tree);
      check(
        "B2 面板：叶子显示「解析失败降级」",
        planText.indexOf("解析失败降级") >= 0,
        planText.replace(/\s+/g, " ").slice(0, 240)
      );
      check(
        "B5 面板：占位叶子显示「契约不足 · 未执行」",
        planText.indexOf("契约不足 · 未执行") >= 0,
        planText.replace(/\s+/g, " ").slice(0, 240)
      );
      check(
        "B5 面板：深度到限叶子显示「弱契约」",
        planText.indexOf("弱契约") >= 0,
        planText.replace(/\s+/g, " ").slice(0, 240)
      );

      const demandTab = buttonByText("需求");
      if (demandTab) {
        demandTab.props.onClick();
        await settle();
      }
      const demandText = textOf(tree);
      check(
        "B3 面板：详情显示生效预算",
        demandText.indexOf("预算 calls 40 · depth 3 · planBudget 10 · maxLeaves 8") >= 0,
        demandText.replace(/\s+/g, " ").slice(0, 300)
      );
      check(
        "B4 面板：详情显示成本除数与来源",
        demandText.indexOf("成本除数 2（ewma(2)/2）") >= 0 &&
          demandText.indexOf("实测上限 19") >= 0 &&
          demandText.indexOf("样本 2") >= 0,
        demandText.replace(/\s+/g, " ").slice(0, 320)
      );
      // P1-B：迭代重规划计数 + 最近原因（state.revisions 同源）。
      check(
        "P1-B 面板：详情显示「已重规划 N 次」与最近原因",
        demandText.indexOf("已重规划 2 次") >= 0 &&
          demandText.indexOf("检查 3 次") >= 0 &&
          demandText.indexOf("上限 3") >= 0 &&
          demandText.indexOf("最近原因：执行中发现登出需求，补充叶子") >= 0,
        demandText.replace(/\s+/g, " ").slice(0, 400)
      );

      const execTab = buttonByText("执行");
      if (execTab) {
        execTab.props.onClick();
        await settle();
      }
      const execText = textOf(tree);
      check(
        "P1-B 面板：执行页显示重规划次数",
        execText.indexOf("重规划 2") >= 0,
        execText.replace(/\s+/g, " ").slice(0, 320)
      );
    }
  }

  // 7d) P6：计划质量（run.planQuality）—— 列表卡与详情都展示总分 0.42 和主要缺口
  //     「覆盖不足」；没有 planQuality 的旧 run 不出现这块，但关键指标照常显示。
  {
    resetPanel({
      runs: [planQualityFixture.summary, progressDoneFixture.summary],
      state: new Map([
        [planQualityFixture.run.runId, planQualityFixture.run],
        [progressDoneFixture.run.runId, progressDoneFixture.run],
      ]),
    });
    await settle();
    await clickButton("任务");
    const pqCard = cardByText(planQualityFixture.run.task);
    const pqCardText = pqCard ? textOf(pqCard) : "";
    check(
      "P6 列表：有 planQuality 的 run 显示总分 0.42",
      !!pqCard && pqCardText.indexOf("计划质量 0.42") >= 0,
      pqCardText.replace(/\s+/g, " ").slice(0, 240)
    );
    check(
      "P6 列表：显示主要缺口「覆盖不足」",
      !!pqCard && pqCardText.indexOf("覆盖不足") >= 0,
      pqCardText.replace(/\s+/g, " ").slice(0, 240)
    );
    const oldCard = cardByText(progressDoneFixture.run.task);
    const oldCardText = oldCard ? textOf(oldCard) : "";
    check(
      "P6 列表：无 planQuality 的旧 run 不出现计划质量行",
      !!oldCard && oldCardText.indexOf("计划质量") < 0,
      oldCardText.replace(/\s+/g, " ").slice(0, 240)
    );
    check(
      "P6 列表：旧 run 的关键指标照常显示",
      !!oldCard &&
        oldCardText.indexOf("指标 calls 7") >= 0 &&
        oldCardText.indexOf("leafDone 3/leafTotal 3") >= 0 &&
        oldCardText.indexOf("retryRate 0.33") >= 0,
      oldCardText.replace(/\s+/g, " ").slice(0, 260)
    );

    // 详情（需求页，和 metrics / revisions 同一区块）：总分 + 四维 + 前 2 条缺口。
    resetPanel({
      runs: [planQualityFixture.summary],
      state: new Map([[planQualityFixture.run.runId, planQualityFixture.run]]),
    });
    await settle();
    const openedPq = await openRunDetail(planQualityFixture.run.task);
    check("P6 详情：有 planQuality 的 run 能打开", openedPq,
      textOf(tree).replace(/\s+/g, " ").slice(0, 180));
    if (openedPq) {
      const demandTab = buttonByText("需求");
      if (demandTab) { demandTab.props.onClick(); await settle(); }
      const pqDetail = textOf(tree);
      check(
        "P6 详情：显示计划质量总分 0.42",
        pqDetail.indexOf("计划质量 0.42") >= 0,
        pqDetail.replace(/\s+/g, " ").slice(0, 320)
      );
      check(
        "P6 详情：显示主要缺口「覆盖不足」",
        pqDetail.indexOf("覆盖不足") >= 0,
        pqDetail.replace(/\s+/g, " ").slice(0, 320)
      );
      check(
        "P6 详情：展示四个维度分数（与 state.planQuality 同源）",
        pqDetail.indexOf("coverage 0.3") >= 0 &&
          pqDetail.indexOf("granularity 0.5") >= 0 &&
          pqDetail.indexOf("dependency 0.7") >= 0 &&
          pqDetail.indexOf("verifiability 0.6") >= 0,
        pqDetail.replace(/\s+/g, " ").slice(0, 360)
      );
    }

    // 旧 run（没有 planQuality）：计划质量行完全不出现，指标 / 进度照常。
    resetPanel({
      runs: [progressDoneFixture.summary],
      state: new Map([[progressDoneFixture.run.runId, progressDoneFixture.run]]),
    });
    await settle();
    const openedOld = await openRunDetail(progressDoneFixture.run.task);
    check("P6 详情：无 planQuality 的旧 run 能打开", openedOld,
      textOf(tree).replace(/\s+/g, " ").slice(0, 180));
    if (openedOld) {
      const demandTab = buttonByText("需求");
      if (demandTab) { demandTab.props.onClick(); await settle(); }
      const oldDetail = textOf(tree);
      check(
        "P6 详情：旧 run 不出现计划质量区块",
        oldDetail.indexOf("计划质量") < 0,
        oldDetail.replace(/\s+/g, " ").slice(0, 300)
      );
      check(
        "P6 详情：旧 run 的关键指标照常显示",
        oldDetail.indexOf("指标 calls 7") >= 0 &&
          oldDetail.indexOf("leafDone 3/leafTotal 3") >= 0 &&
          oldDetail.indexOf("retryRate 0.33") >= 0 &&
          oldDetail.indexOf("userCorrections 1") >= 0,
        oldDetail.replace(/\s+/g, " ").slice(0, 360)
      );
    }

    // 缺口多于 2 条：只展示前 2 条，第三条折叠成「另有 N 条」。
    resetPanel({
      runs: [planQualityManyFixture.summary],
      state: new Map([[planQualityManyFixture.run.runId, planQualityManyFixture.run]]),
    });
    await settle();
    const openedMany = await openRunDetail(planQualityManyFixture.run.task);
    check("P6 详情：多缺口 run 能打开", openedMany,
      textOf(tree).replace(/\s+/g, " ").slice(0, 180));
    if (openedMany) {
      const demandTab = buttonByText("需求");
      if (demandTab) { demandTab.props.onClick(); await settle(); }
      const manyDetail = textOf(tree);
      check(
        "P6 详情：gaps 只展示前 2 条，其余折叠提示",
        manyDetail.indexOf("缺口一") >= 0 &&
          manyDetail.indexOf("缺口二") >= 0 &&
          manyDetail.indexOf("缺口三") < 0 &&
          manyDetail.indexOf("另有 1 条") >= 0,
        manyDetail.replace(/\s+/g, " ").slice(0, 360)
      );
      check(
        "P6 详情：未达阈值 / 质量不足标记",
        manyDetail.indexOf("未达阈值") >= 0 && manyDetail.indexOf("质量不足") >= 0,
        manyDetail.replace(/\s+/g, " ").slice(0, 360)
      );
    }

    // 对象型缺口（真实 computePlanQuality 的形状）：展示「dimension：detail」。
    resetPanel({
      runs: [planQualityObjectGapFixture.summary],
      state: new Map([[planQualityObjectGapFixture.run.runId, planQualityObjectGapFixture.run]]),
    });
    await settle();
    const openedObj = await openRunDetail(planQualityObjectGapFixture.run.task);
    check("P6 详情：对象缺口 run 能打开", openedObj,
      textOf(tree).replace(/\s+/g, " ").slice(0, 180));
    if (openedObj) {
      const demandTab = buttonByText("需求");
      if (demandTab) { demandTab.props.onClick(); await settle(); }
      const objDetail = textOf(tree);
      check(
        "P6 详情：对象型缺口按「dimension：detail」展示",
        objDetail.indexOf("计划质量 0.55") >= 0 &&
          objDetail.indexOf("coverage：没有叶子认领交付物：登出页") >= 0 &&
          objDetail.indexOf("[object Object]") < 0,
        objDetail.replace(/\s+/g, " ").slice(0, 360)
      );
    }
  }

  // 8) P5：七类提示文案的字符串级断言（空任务 / 409 / 网络错误 / 等待与跳转 /
  //    删除确认 / 空列表 / 加载中），每类都带「触发条件不满足时不出现」的反向断言。
  await p5HintChecks();

  // 9) P7：fail / partial 详情必须给出失败叶子、原因摘要、带 runId 的续跑提示
  //    和可用的「复制 runId」按钮；普通 done run 不出现续跑区块。
  await p7ResumeChecks();

  // 10) P9：暂停 / 继续按钮 + POST 路由，paused 不再轮询 /state。
  await p9PauseResumeChecks();

  const failed = results.filter((r) => !r.ok);
  console.log("\n" + (failed.length ? failed.length + " 项失败" : "全部 " + results.length + " 项通过") + "（渲染 " + renders + " 次）");
  process.exitCode = failed.length ? 1 : 0;
}

// 真实历史数据模式：逐条点开每条 run，确认都能落到详情页并显示它自己的信息。
async function realDataMain() {
  await settle();
  const tasksBtn = buttonByText("任务");
  if (!tasksBtn) throw new Error("没有「任务」入口");
  tasksBtn.props.onClick();
  await settle();
  check("任务列表渲染出全部历史任务", textOf(tree).indexOf("任务管理") >= 0, RUNS.length + " 条");

  let okCount = 0;
  for (const r of RUNS) {
    const backBtn = buttonByText("任务") || buttonByText("← 任务列表");
    if (backBtn) { backBtn.props.onClick(); await settle(); }
    else {
      const t = buttonByText("任务");
      if (t) { t.props.onClick(); await settle(); }
    }
    const card = cardByText(r.task);
    if (!card) { check("任务可点开：" + r.runId, false, "列表里找不到这条任务的卡片"); continue; }
    card.props.onClick();
    await settle();
    const t = textOf(tree);
    const isDetail = t.indexOf("计划与进度") >= 0 || t.indexOf("交付结果") >= 0 || t.indexOf("执行轨迹") >= 0;
    const showsTask = r.task ? t.indexOf(r.task.slice(0, 24)) >= 0 : true;
    const notStuck = t.indexOf("正在读取任务信息") < 0;
    const hasBody = t.indexOf("交付结果") >= 0 || t.indexOf("计划与进度") >= 0 || t.indexOf("执行轨迹") >= 0;
    const ok = isDetail && showsTask && notStuck && hasBody;
    if (ok) okCount++;
    check("点开 " + r.runId + "（" + r.status + "）能看到信息", ok,
      ok ? "" : t.slice(0, 160).replace(/\s+/g, " "));
  }

  console.log("\n" + okCount + "/" + RUNS.length + " 条历史任务可正常查看（渲染 " + renders + " 次）");
  check("全部历史任务都能查看", okCount === RUNS.length);
  const failed = results.filter((x) => !x.ok);
  process.exitCode = failed.length ? 1 : 0;
}

(REAL_DATA ? realDataMain() : main()).catch((e) => { console.error(e); process.exitCode = 1; });
