// test/decomposition.mjs — lib/decomposition.mjs 的手工 fixture 验收。
//
// 三组固定 fixture（full / partial / zero）逐指标断言精确值，并覆盖分母为 0 的
// 退化路径；P1 部分覆盖 extractDeliverables 的分隔符 / 连接词拆分、以及
// validateDecomposition 在「多交付物 + 单叶子」下的拦截与放行；P2 部分覆盖
// 交付物清单解析（parseDeliverableList）与重拆计划校验（validateDeliverablePlan）；
// P3 部分覆盖计划质量评分（computePlanQuality）：四维 / 加权总分 / 缺口 / 阈值。
// 用法：node test/decomposition.mjs（退出码 0 = 全部断言通过）。

import test from "node:test";
import assert from "node:assert/strict";

import {
  DECOMPOSITION_METRIC_KEYS,
  DEFAULT_MIN_DELIVERABLES,
  DEFAULT_PLAN_QUALITY_THRESHOLD,
  PLAN_QUALITY_DIMENSIONS,
  PLAN_QUALITY_WEIGHTS,
  SINGLE_LEAF_MULTI_DELIVERABLE,
  computeDecompositionMetrics,
  computePlanCoverage,
  computePlanQuality,
  deliverableCoveredBy,
  extractDeliverables,
  hasMultiDeliverableText,
  normalizePlanQualityThreshold,
  parseDeliverableList,
  requirementTokens,
  splitAcceptanceItems,
  validateDecomposition,
  validateDeliverablePlan,
} from "../lib/decomposition.mjs";

function pass(name, detail) {
  console.log("PASS  " + name + (detail ? "  — " + detail : ""));
}

function makeLeaf(id, title, goal, verify, status) {
  return { id, title, goal, verify, leaf: true, status, children: [] };
}

// ---------- fixture：full（全部覆盖 / 粒度接近 EWMA / 2 次有效修订） ----------

const fullAcceptance = [
  "- 新建 lib/decomposition.mjs 并导出指标函数",
  "- 新增 test/decomposition.mjs 覆盖三组 fixture",
  "- 更新 package.json 的 test 脚本",
].join("\n");

const fullTree = {
  id: "root",
  title: "拆解指标",
  goal: "实现拆解指标",
  verify: fullAcceptance,
  leaf: false,
  status: "done",
  children: [
    makeLeaf(
      "P1",
      "lib/decomposition.mjs",
      "新建 lib/decomposition.mjs 并导出指标函数",
      "node -e 检查导出标识符，退出码 0",
      "done"
    ),
    makeLeaf(
      "P2",
      "test/decomposition.mjs",
      "新增 test/decomposition.mjs 覆盖三组 fixture",
      "node test/decomposition.mjs 退出码 0",
      "done"
    ),
    makeLeaf(
      "P3",
      "package.json",
      "更新 package.json 的 test 脚本",
      "grep decomposition.mjs package.json",
      "done"
    ),
  ],
};

const fullFixture = {
  tree: fullTree,
  acceptance: fullAcceptance,
  leafAttempts: { P1: 1, P2: 1, P3: 1 },
  leafCalls: { P1: 10, P2: 9, P3: 11 },
  costModel: { ewmaCallsPerLeaf: 10 },
  replans: { checksTotal: 4, checks: 9 },
  revisions: [
    { reason: "补充验证", changes: [{ op: "add" }] },
    { reason: "计划仍成立", changes: [] },
    { reason: "替换失败叶子", changes: [{ op: "replace" }] },
    { reason: "没有 changes 字段" },
  ],
};

// ---------- fixture：partial（部分覆盖 / 部分首轮通过 / 回退到 checks） ----------

const partialAcceptance = ["- alpha-ready", "- beta-ready", "- gamma-ready"].join("\n");

const partialTree = {
  id: "root",
  title: "部分覆盖",
  goal: "部分覆盖",
  verify: partialAcceptance,
  leaf: false,
  status: "partial",
  children: [
    makeLeaf("P1", "alpha", "alpha-ready 已核对", "exit code 0", "done"),
    makeLeaf("P2", "beta", "beta-ready 待修复", "exit code 0", "fail"),
  ],
};

const partialFixture = {
  tree: partialTree,
  acceptance: partialAcceptance,
  // P3 有尝试记录但不在树里：只进 firstPassRate 分母，不参与粒度。
  leafAttempts: { P1: 1, P2: 2, P3: 1 },
  // P3 没有 leafCalls：粒度只看 P1/P2 的交集。
  leafCalls: { P1: 12, P2: 6 },
  costModel: { ewmaCallsPerLeaf: 10 },
  // 没有 checksTotal：回退到 checks = 6。
  replans: { checks: 6 },
  revisions: [
    { reason: "补一步", changes: [{ op: "add" }] },
    { reason: "keep", changes: [] },
    { reason: "重排", changes: [{ op: "remove" }, { op: "move" }] },
  ],
};

// ---------- fixture：zero（空 acceptance / 无树 / 无记录 / 无修订） ----------

const zeroFixture = {
  tree: null,
  acceptance: "",
  leafAttempts: {},
  leafCalls: {},
  costModel: {},
  replans: {},
  revisions: [],
};

// ---------- full ----------

test("full — planCoverage", () => {
  const metrics = computeDecompositionMetrics(fullFixture);
  assert.deepEqual(Object.keys(metrics), DECOMPOSITION_METRIC_KEYS, "指标键与 DECOMPOSITION_METRIC_KEYS 顺序一致");
  assert.equal(metrics.planCoverage, 1, "3/3 acceptance 条目被叶子命中");
  pass("planCoverage full", "3/3 = 1");
});

test("full — leafGranularity", () => {
  const metrics = computeDecompositionMetrics(fullFixture);
  assert.equal(metrics.leafGranularity, 0.0667, "mean(0, 0.1, 0.1)");
  pass("leafGranularity full", "0.0667");
});

test("full — replanCount", () => {
  const metrics = computeDecompositionMetrics(fullFixture);
  assert.equal(metrics.replanCount, 4, "优先取 checksTotal");
  pass("replanCount full", "4");
});

test("full — replanEffectiveness", () => {
  const metrics = computeDecompositionMetrics(fullFixture);
  assert.equal(metrics.replanEffectiveness, 0.5, "2 个 changes 非空 / 4");
  pass("replanEffectiveness full", "0.5");
});

test("full — firstPassRate", () => {
  const metrics = computeDecompositionMetrics(fullFixture);
  assert.equal(metrics.firstPassRate, 1, "3 个 done 且 attempts=1 / 3");
  pass("firstPassRate full", "1");
});

// ---------- partial ----------

test("partial — planCoverage", () => {
  const metrics = computeDecompositionMetrics(partialFixture);
  assert.equal(metrics.planCoverage, 0.6667, "2/3 acceptance 条目被命中");
  pass("planCoverage partial", "0.6667");
});

test("partial — leafGranularity", () => {
  const metrics = computeDecompositionMetrics(partialFixture);
  assert.equal(metrics.leafGranularity, 0.3, "mean(|12-10|/10, |6-10|/10)");
  pass("leafGranularity partial", "0.3");
});

test("partial — replanCount", () => {
  const metrics = computeDecompositionMetrics(partialFixture);
  assert.equal(metrics.replanCount, 6, "回退到 replans.checks");
  pass("replanCount partial", "6");
});

test("partial — replanEffectiveness", () => {
  const metrics = computeDecompositionMetrics(partialFixture);
  assert.equal(metrics.replanEffectiveness, 0.3333, "2 / 6");
  pass("replanEffectiveness partial", "0.3333");
});

test("partial — firstPassRate", () => {
  const metrics = computeDecompositionMetrics(partialFixture);
  assert.equal(metrics.firstPassRate, 0.3333, "1 个 done 且 attempts=1 / 3 条记录");
  pass("firstPassRate partial", "0.3333");
});

// ---------- zero（分母为 0） ----------

test("zero — 空 acceptance 时 planCoverage 为 1", () => {
  const metrics = computeDecompositionMetrics(zeroFixture);
  assert.equal(metrics.planCoverage, 1, "没有 acceptance 条目视为全覆盖");
  pass("planCoverage zero", "1（无条目）");
});

test("zero — leafGranularity 分母为 0 时返回 0", () => {
  const metrics = computeDecompositionMetrics(zeroFixture);
  assert.equal(metrics.leafGranularity, 0, "没有 leafAttempts/leafCalls 交集");
  pass("leafGranularity zero", "0（无交集）");
});

test("zero — replanCount 回退到 revisions.length", () => {
  const metrics = computeDecompositionMetrics(zeroFixture);
  assert.equal(metrics.replanCount, 0, "checksTotal / checks 缺失且无 revision");
  pass("replanCount zero", "0");
});

test("zero — replanEffectiveness 分母为 0 时返回 0", () => {
  const metrics = computeDecompositionMetrics(zeroFixture);
  assert.equal(metrics.replanEffectiveness, 0, "0 个有效修订 / max(1, 0)");
  pass("replanEffectiveness zero", "0");
});

test("zero — firstPassRate 分母为 0 时返回 0", () => {
  const metrics = computeDecompositionMetrics(zeroFixture);
  assert.equal(metrics.firstPassRate, 0, "leafAttempts 没有记录");
  pass("firstPassRate zero", "0");
});

// ---------- 辅助口径 ----------

test("computePlanCoverage：有条目但没有叶子时返回 0", () => {
  assert.equal(computePlanCoverage(null, "- alpha-ready\n- beta-ready"), 0);
  assert.equal(computePlanCoverage({ children: [] }, "alpha-ready"), 0);
  pass("planCoverage 无叶子", "0");
});

test("computePlanCoverage：goal / verify / title 都算命中", () => {
  const tree = {
    id: "root",
    leaf: false,
    children: [
      makeLeaf("P1", "", "", "alpha-ready 已核对", "done"),
      makeLeaf("P2", "beta-ready 标题", "goal", "verify", "done"),
    ],
  };
  assert.equal(computePlanCoverage(tree, "- alpha-ready\n- beta-ready\n- zzz-missing"), 2 / 3);
  pass("planCoverage 命中来源", "goal/verify/title 各算");
});

test("splitAcceptanceItems：换行 / 中英文分号 / 列表前缀 / 丢弃短项", () => {
  const raw = [
    "- 新建 lib/decomposition.mjs；并导出指标函数",
    "* 覆盖三组 fixture;并追加 test 脚本",
    "1. 更新 package.json",
    "2) 运行 node test/decomposition.mjs",
    "- x",
    "   ",
  ].join("\n");
  assert.deepEqual(splitAcceptanceItems(raw), [
    "新建 lib/decomposition.mjs",
    "并导出指标函数",
    "覆盖三组 fixture",
    "并追加 test 脚本",
    "更新 package.json",
    "运行 node test/decomposition.mjs",
  ]);
  pass("splitAcceptanceItems", "6 条");
});

test("requirementTokens：拉丁词 / 中文二元组 / 停用词 / 去重", () => {
  assert.deepEqual(requirementTokens("实现 部署与监控流程 alpha"), [
    "alpha",
    "部署",
    "署与",
    "与监",
    "监控",
    "控流",
    "流程",
  ]);
  assert.deepEqual(requirementTokens("完成 实现 通过 验收 使用"), []);
  assert.deepEqual(requirementTokens("alpha alpha ALPHA"), ["alpha"]);
  assert.deepEqual(requirementTokens("模块化设计"), ["模块化设计"]);
  pass("requirementTokens", "规则与 index.js 一致");
});

// ---------- P1：交付物提取 + 单叶子多交付物校验 ----------

// 三行编号列表 = 三条交付物；标题行（以「：」结尾）不算交付物。
const multiDeliverableTask = [
  "实现计数器 CLI：",
  "1. 新建 lib/counter.mjs 导出 increment",
  "2. 新增 test/counter.mjs 覆盖边界",
  "3. 更新 README 记录用法",
].join("\n");

const multiDeliverableAcceptance = "node test/counter.mjs 退出码 0";

function makePlan(children) {
  return { id: "root", leaf: false, status: "pending", children };
}

const singleLeafPlan = makePlan([
  {
    id: "P1",
    title: "实现计数器 CLI",
    goal: "实现计数器 CLI",
    verify: multiDeliverableAcceptance,
    leaf: true,
    status: "done",
    children: [],
  },
]);

test("extractDeliverables：换行 / 中英文分号 / 编号列表 / 标题行", () => {
  const task = [
    "- 新建 lib/a.mjs；导出 alpha",
    "* 覆盖 fixture;追加脚本",
    "2) 更新 docs/a.md",
    "3、新增 test/a.mjs",
    "（1）补充 README 示例",
  ].join("\n");
  assert.deepEqual(extractDeliverables(task, ""), [
    "新建 lib/a.mjs",
    "导出 alpha",
    "覆盖 fixture",
    "追加脚本",
    "更新 docs/a.md",
    "新增 test/a.mjs",
    "补充 README 示例",
  ]);
  assert.deepEqual(extractDeliverables("", multiDeliverableAcceptance), [multiDeliverableAcceptance]);
  assert.deepEqual(extractDeliverables(multiDeliverableTask, ""), [
    "新建 lib/counter.mjs 导出 increment",
    "新增 test/counter.mjs 覆盖边界",
    "更新 README 记录用法",
  ]);
  pass("extractDeliverables 分隔符", "标题行被跳过");
});

test("extractDeliverables：和 / 以及 / 分别 / 、 连接的动作项拆开", () => {
  assert.deepEqual(extractDeliverables("实现登录、注册和退出", ""), ["实现登录", "注册", "退出"]);
  assert.deepEqual(extractDeliverables("", "分别导出 alpha 和 beta"), ["导出 alpha", "beta"]);
  assert.deepEqual(extractDeliverables("实现 A 和 B", ""), ["实现 A", "B"]);
  // 「和平 / 总和」这类词不能被拆坏（拆出来的段不像动作项就整条保留）
  assert.deepEqual(extractDeliverables("研究和平发展与总和统计", ""), ["研究和平发展与总和统计"]);
  pass("extractDeliverables 连接词", "动作项才拆");
});

test("hasMultiDeliverableText：连接词 + 动作项才算多交付物", () => {
  assert.equal(hasMultiDeliverableText("实现登录、注册和退出"), true);
  assert.equal(hasMultiDeliverableText("分别导出 alpha 和 beta"), true);
  assert.equal(hasMultiDeliverableText("实现一个加法函数 add(a, b)"), false);
  assert.equal(hasMultiDeliverableText("研究和平发展与总和统计"), false);
  pass("hasMultiDeliverableText", "和 / 以及 / 分别 / 、");
});

test("validateDecomposition：3 条 acceptance 配单叶子 → valid=false 且 reason 正确", () => {
  const deliverables = extractDeliverables(multiDeliverableTask, multiDeliverableAcceptance);
  assert.ok(deliverables.length >= 3, "至少 3 条交付物");
  const before = JSON.stringify(singleLeafPlan);

  const result = validateDecomposition(singleLeafPlan, deliverables);

  assert.equal(result.valid, false);
  assert.equal(result.reason, SINGLE_LEAF_MULTI_DELIVERABLE);
  assert.equal(result.reason, "single-leaf-multi-deliverable");
  assert.equal(result.leafCount, 1);
  assert.equal(result.deliverableCount, deliverables.length);
  assert.ok(Array.isArray(result.missingDeliverables), "给出缺失交付物清单");
  assert.ok(
    result.missingDeliverables.some(function (item) {
      return item.indexOf("README") >= 0;
    }),
    "README 那条没有任何叶子命中"
  );
  assert.equal(JSON.stringify(singleLeafPlan), before, "不修改传入的 plan 结构");
  pass("validateDecomposition 单叶子多交付物", "valid=false / " + result.reason);
});

test("validateDecomposition：≥2 个叶子的计划 → valid=true", () => {
  const deliverables = extractDeliverables(multiDeliverableTask, multiDeliverableAcceptance);
  const plan = makePlan([
    {
      id: "P1",
      title: "lib/counter.mjs",
      goal: "新建 lib/counter.mjs 导出 increment",
      verify: "node -e \"import('./lib/counter.mjs')\" 退出码 0",
      leaf: true,
      status: "done",
      children: [],
    },
    {
      id: "P2",
      title: "test/counter.mjs",
      goal: "新增 test/counter.mjs 覆盖边界",
      verify: multiDeliverableAcceptance,
      leaf: true,
      status: "done",
      children: [],
    },
  ]);

  const result = validateDecomposition(plan, deliverables);
  assert.equal(result.valid, true);
  assert.equal(result.reason, "");
  assert.ok(result.leafCount >= 2);
  pass("validateDecomposition 多叶子", "valid=true");
});

test("validateDecomposition：单交付物单叶子 → valid=true", () => {
  const task = "实现一个加法函数 add(a, b)";
  const deliverables = extractDeliverables(task, multiDeliverableAcceptance);
  assert.ok(deliverables.length < DEFAULT_MIN_DELIVERABLES);

  const plan = makePlan([
    {
      id: "P1",
      title: "add(a, b)",
      goal: "实现一个加法函数 add(a, b)",
      verify: multiDeliverableAcceptance,
      leaf: true,
      status: "done",
      children: [],
    },
  ]);
  const result = validateDecomposition(plan, deliverables, { task, acceptance: multiDeliverableAcceptance });
  assert.equal(result.valid, true);
  assert.equal(result.reason, "");
  assert.equal(result.multiDeliverableText, false);
  pass("validateDecomposition 单交付物单叶子", "valid=true");
});

test("validateDecomposition：文本含连接动作项时，即使只抽出 1 条也判多交付物", () => {
  const result = validateDecomposition(singleLeafPlan, ["实现登录和退出"], { text: "实现登录和退出" });
  assert.equal(result.valid, false);
  assert.equal(result.reason, SINGLE_LEAF_MULTI_DELIVERABLE);
  assert.equal(result.multiDeliverableText, true);
  pass("validateDecomposition 连接词触发", "valid=false");
});

test("validateDecomposition：接受 planTree root / {tree} / phases 形态，不破坏调用方结构", () => {
  const deliverables = extractDeliverables(multiDeliverableTask, multiDeliverableAcceptance);
  const runState = { tree: singleLeafPlan };
  const phaseState = { phases: singleLeafPlan.children };
  const leafList = singleLeafPlan.children;

  assert.equal(validateDecomposition(runState, deliverables).valid, false);
  assert.equal(validateDecomposition(phaseState, deliverables).valid, false);
  assert.equal(validateDecomposition(leafList, deliverables).valid, false);
  pass("validateDecomposition plan 入参", "root / tree / phases / leaves");
});

// ---------- P2：交付物清单解析 + 重拆计划校验 ----------

test("parseDeliverableList：JSON 数组 / 代码围栏 / 前后夹解释 / 对象包一层", () => {
  assert.deepEqual(parseDeliverableList('["实现 alpha.mjs", "beta.mjs"]').deliverables, [
    "实现 alpha.mjs",
    "beta.mjs",
  ]);
  assert.deepEqual(parseDeliverableList('说明：\n```json\n["A1.mjs", "B2.mjs"]\n```\n完毕').deliverables, [
    "A1.mjs",
    "B2.mjs",
  ]);
  assert.deepEqual(parseDeliverableList('{"deliverables":["A1.mjs","B2.mjs"]}').deliverables, [
    "A1.mjs",
    "B2.mjs",
  ]);

  const prose = parseDeliverableList("交付物有 alpha 和 beta");
  assert.equal(prose.ok, false);
  assert.equal(prose.reason, "parse-error");
  assert.equal(prose.detail, "no-json");

  const obj = parseDeliverableList('{"leaf": true, "goal": "x"}');
  assert.equal(obj.ok, false);
  assert.equal(obj.detail, "invalid-shape");

  const short = parseDeliverableList('["只有一条"]');
  assert.equal(short.ok, false);
  assert.equal(short.detail, "too-few-items");
  pass("parseDeliverableList", "数组 / 围栏 / 包装 / 非法输出");
});

test("validateDeliverablePlan：>=2 个可执行子项，verify 非空且覆盖交付物", () => {
  const deliverables = ["实现 alpha.mjs", "beta.mjs"];
  const good = {
    leaf: false,
    children: [
      { title: "实现 alpha.mjs", goal: "实现 alpha.mjs", verify: "node test/alpha.mjs 退出码 0", leaf: true },
      { title: "实现 beta.mjs", goal: "实现 beta.mjs", verify: "node test/beta.mjs 退出码 0", leaf: true },
    ],
  };
  const ok = validateDeliverablePlan(good, deliverables);
  assert.equal(ok.ok, true);
  assert.equal(ok.leafCount, 2);
  assert.equal(ok.missingDeliverables.length, 0);

  const single = validateDeliverablePlan({ leaf: true, goal: "一把梭", verify: "npm test exit 0" }, deliverables);
  assert.equal(single.ok, false);
  assert.equal(single.reason, "not-split");

  const emptyVerify = {
    leaf: false,
    children: [
      { title: "实现 alpha.mjs", goal: "实现 alpha.mjs", verify: "", leaf: true },
      { title: "实现 beta.mjs", goal: "实现 beta.mjs", verify: "node test/beta.mjs 退出码 0", leaf: true },
    ],
  };
  const badVerify = validateDeliverablePlan(emptyVerify, deliverables);
  assert.equal(badVerify.ok, false);
  assert.equal(badVerify.reason, "bad-children");
  assert.ok(badVerify.children[0].problems.indexOf("verify-missing") >= 0);

  const noDeliverable = {
    leaf: false,
    children: [
      { title: "写点东西", goal: "写点东西", verify: "npm test exit 0", leaf: true },
      { title: "再看看", goal: "再看看", verify: "npm test exit 0", leaf: true },
    ],
  };
  const badCoverage = validateDeliverablePlan(noDeliverable, deliverables);
  assert.equal(badCoverage.ok, false);
  assert.ok(badCoverage.children[0].problems.indexOf("no-deliverable") >= 0);
  pass("validateDeliverablePlan", "not-split / bad-children / 全部覆盖");
});

test("deliverableCoveredBy：直接包含与关键词命中同口径", () => {
  assert.equal(deliverableCoveredBy("node test/alpha.mjs 退出码 0", "实现 alpha.mjs"), true);
  assert.equal(deliverableCoveredBy("npm test exit 0", "实现 alpha.mjs"), false);
  assert.equal(deliverableCoveredBy("更新 docs/a.md", "docs/a.md"), true);
  pass("deliverableCoveredBy", "包含 / 关键词");
});

// ---------- P3：计划质量评分（planQuality） ----------

const qualityAcceptance = ["alpha.mjs 可运行", "beta.mjs 可运行"].join("\n");

// 覆盖不足 + 粒度太粗 + 验收不可执行：单叶子、verify 空泛、两条验收都没被认领。
const coarseQualityPlan = makePlan([
  {
    id: "P1",
    title: "两个脚本",
    goal: "实现两个脚本",
    verify: "后续",
    leaf: true,
    status: "pending",
    children: [],
  },
]);

// 高覆盖计划：两条交付物各有 1 个叶子、顺序一致、verify 可执行。
const goodQualityPlan = makePlan([
  {
    id: "P1",
    title: "alpha.mjs",
    goal: "实现 alpha.mjs",
    verify: "node alpha.mjs 退出码 0",
    leaf: true,
    status: "pending",
    children: [],
  },
  {
    id: "P2",
    title: "beta.mjs",
    goal: "实现 beta.mjs",
    verify: "node beta.mjs 退出码 0",
    leaf: true,
    status: "pending",
    children: [],
  },
]);

test("computePlanQuality：低分计划 score<0.6，四维齐全且 gaps 非空", () => {
  const quality = computePlanQuality(coarseQualityPlan, { task: "实现两个脚本", acceptance: qualityAcceptance });
  assert.ok(quality.score < DEFAULT_PLAN_QUALITY_THRESHOLD, "score < 0.6，实际 " + quality.score);
  assert.equal(quality.passed, false);
  assert.equal(quality.threshold, DEFAULT_PLAN_QUALITY_THRESHOLD);
  assert.deepEqual(Object.keys(quality.dimensions), PLAN_QUALITY_DIMENSIONS, "四个维度键齐全且顺序稳定");
  PLAN_QUALITY_DIMENSIONS.forEach((key) => {
    const value = quality.dimensions[key];
    assert.equal(typeof value, "number");
    assert.ok(value >= 0 && value <= 1, key + " 必须在 0-1 之间");
  });
  assert.ok(quality.gaps.length > 0, "低分计划必须给出主要缺口");
  assert.ok(
    quality.gaps.some((gap) => gap.dimension === "coverage" && gap.type === "uncovered-deliverable"),
    "覆盖缺口可见"
  );
  assert.ok(
    quality.gaps.some((gap) => gap.dimension === "verifiability" && gap.type === "weak-verify"),
    "不可执行验收可见"
  );
  assert.equal(quality.leafCount, 1);
  pass("computePlanQuality 低分", "score=" + quality.score + " / gaps=" + quality.gaps.length);
});

test("computePlanQuality：高覆盖计划 score>=0.6 且没有缺口", () => {
  const quality = computePlanQuality(goodQualityPlan, { task: "实现两个脚本", acceptance: qualityAcceptance });
  assert.ok(quality.score >= DEFAULT_PLAN_QUALITY_THRESHOLD, "score >= 0.6，实际 " + quality.score);
  assert.equal(quality.passed, true);
  assert.equal(quality.score, 1, "覆盖 / 粒度 / 依赖 / 可验证都满分");
  assert.deepEqual(quality.gaps, [], "高覆盖计划没有缺口");
  assert.deepEqual(quality.deliverables, ["alpha.mjs 可运行", "beta.mjs 可运行"]);
  pass("computePlanQuality 高分", "score=1 / gaps=0");
});

test("computePlanQuality：阈值可覆盖，同一计划判定翻转（默认 0.6 生效）", () => {
  const base = computePlanQuality(coarseQualityPlan, { task: "实现两个脚本", acceptance: qualityAcceptance });
  assert.equal(base.threshold, 0.6);
  assert.equal(base.passed, false);

  const lenient = computePlanQuality(coarseQualityPlan, {
    task: "实现两个脚本",
    acceptance: qualityAcceptance,
    threshold: 0.3,
  });
  assert.equal(lenient.threshold, 0.3);
  assert.equal(lenient.passed, true, "阈值降到 0.3 后同一计划通过");
  assert.equal(lenient.score, base.score, "分数与阈值无关");

  // 严格阈值也会翻转高覆盖计划。
  const strict = computePlanQuality(goodQualityPlan, {
    task: "实现两个脚本",
    acceptance: qualityAcceptance,
    threshold: 1,
  });
  assert.equal(strict.passed, true, "满分计划在阈值 1 仍通过");
  pass("computePlanQuality 阈值翻转", "默认 0.6 / 覆盖阈值");
});

test("computePlanQuality：一个叶子认领多条交付物 → granularity 低且给出 coarse-leaf", () => {
  const giantLeaf = makePlan([
    {
      id: "P1",
      title: "一把梭",
      goal: "实现 alpha.mjs 和 beta.mjs",
      verify: "node alpha.mjs && node beta.mjs 退出码 0",
      leaf: true,
      status: "pending",
      children: [],
    },
  ]);
  const quality = computePlanQuality(giantLeaf, { task: "实现两个脚本", acceptance: qualityAcceptance });
  assert.equal(quality.dimensions.coverage, 1, "两个交付物都被同一个叶子文本命中");
  assert.ok(quality.dimensions.granularity < 1, "一次执行多条交付物不能算原子");
  assert.ok(
    quality.gaps.some((gap) => gap.dimension === "granularity" && gap.type === "coarse-leaf"),
    "粒度缺口可见"
  );
  pass("computePlanQuality 粒度", "granularity=" + quality.dimensions.granularity);
});

test("computePlanQuality：显式 deps 指向不存在的 / 后面的叶子 → dependency 低", () => {
  const forwardDeps = makePlan([
    Object.assign({}, goodQualityPlan.children[0], { deps: ["P2"] }),
    Object.assign({}, goodQualityPlan.children[1], { deps: ["P404"] }),
  ]);
  const quality = computePlanQuality(forwardDeps, { task: "实现两个脚本", acceptance: qualityAcceptance });
  assert.ok(quality.dimensions.dependency < 1, "前向 / 未知依赖必须扣分");
  assert.equal(
    quality.gaps.filter((gap) => gap.type === "dependency-broken").length,
    2,
    "两个坏依赖各记一条缺口"
  );
  pass("computePlanQuality 依赖", "dependency=" + quality.dimensions.dependency);
});

test("computePlanQuality：没有叶子 → 四个维度都是 0", () => {
  const quality = computePlanQuality(null, { task: "实现两个脚本", acceptance: qualityAcceptance });
  assert.equal(quality.leafCount, 0);
  assert.deepEqual(quality.dimensions, {
    coverage: 0,
    granularity: 0,
    dependency: 0,
    verifiability: 0,
  });
  assert.equal(quality.score, 0);
  assert.equal(quality.gaps.length, 2, "两条交付物各记一条覆盖缺口");
  pass("computePlanQuality 空计划", "score=0");
});

test("normalizePlanQualityThreshold：默认 / 字符串 / 越界钳制", () => {
  assert.equal(normalizePlanQualityThreshold(undefined, undefined), DEFAULT_PLAN_QUALITY_THRESHOLD);
  assert.equal(normalizePlanQualityThreshold("0.85", 0.6), 0.85);
  assert.equal(normalizePlanQualityThreshold(-1, 0.6), 0);
  assert.equal(normalizePlanQualityThreshold(2, 0.6), 1);
  assert.equal(normalizePlanQualityThreshold("abc", 0.75), 0.75);
  pass("normalizePlanQualityThreshold", "默认 0.6 / 钳制 [0,1]");
});

test("PLAN_QUALITY_WEIGHTS：四个维度权重合计 1", () => {
  assert.deepEqual(Object.keys(PLAN_QUALITY_WEIGHTS), PLAN_QUALITY_DIMENSIONS);
  const total = PLAN_QUALITY_DIMENSIONS.reduce((sum, key) => sum + PLAN_QUALITY_WEIGHTS[key], 0);
  assert.equal(total, 1);
  pass("PLAN_QUALITY_WEIGHTS", "合计 1");
});
