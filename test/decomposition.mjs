// test/decomposition.mjs — lib/decomposition.mjs 的手工 fixture 验收。
//
// 三组固定 fixture（full / partial / zero）逐指标断言精确值，并覆盖分母为 0 的
// 退化路径。用法：node test/decomposition.mjs（退出码 0 = 全部断言通过）。

import test from "node:test";
import assert from "node:assert/strict";

import {
  DECOMPOSITION_METRIC_KEYS,
  computeDecompositionMetrics,
  computePlanCoverage,
  requirementTokens,
  splitAcceptanceItems,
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
