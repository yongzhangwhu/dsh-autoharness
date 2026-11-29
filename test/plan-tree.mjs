// 递归计划树纯函数 + 注入 spawn 的拆解入口验收。
//
// 用法：node test/plan-tree.mjs
// 退出码 0 = 全部断言通过。
//
// 这里不启动 DSH、不调真实子代理：planner 输出全部来自脚本化假 spawn。

import assert from "node:assert/strict";
import {
  DEFAULT_VERIFY,
  budgetPendingSummary,
  buildChildren,
  decideNode,
  flattenLeaves,
  normalizeNode,
  panelPhasesFromTree,
  parseNodePlan,
  planTree,
  previewIds,
  refreshTree,
  rollup,
} from "../lib/plan-tree.mjs";

let passed = 0;
let failed = 0;

function check(name, ok, detail) {
  if (ok) {
    passed++;
    console.log("PASS  " + name + (detail ? "  — " + detail : ""));
  } else {
    failed++;
    console.log("FAIL  " + name + (detail ? "  — " + detail : ""));
  }
}

function eq(name, got, want) {
  check(name, Object.is(got, want), "want=" + JSON.stringify(want) + " got=" + JSON.stringify(got));
}

// 脚本化假 planner：按调用顺序返回 outputs，用完后重复最后一条。
function scripted(outputs) {
  const calls = [];
  const fn = async function (role, prompt) {
    calls.push({ role, prompt });
    const idx = Math.min(calls.length - 1, outputs.length - 1);
    const item = outputs[idx];
    return typeof item === "function" ? item(prompt) : item;
  };
  fn.calls = calls;
  return fn;
}

function leafSpec(title, goal, verify) {
  return { title: title, goal: goal, verify: verify, leaf: true };
}

// ---------- parseNodePlan ----------

const p1 = parseNodePlan(
  '```json\n{"leaf":true,"goal":"实现 double","verify":"node test.js 退出码 0"}\n```'
);
check("parse: 代码围栏 + leaf JSON", !!p1 && p1.leaf === true, JSON.stringify(p1));
eq("parse: 叶子 goal", p1 && p1.goal, "实现 double");
eq("parse: 叶子 verify", p1 && p1.verify, "node test.js 退出码 0");

const sixChildren = {
  leaf: false,
  children: [1, 2, 3, 4, 5, 6].map((n) => ({
    title: "子项 " + n,
    goal: "目标 " + n,
    verify: "检查 " + n,
    leaf: true,
  })),
};
const p2 = parseNodePlan(JSON.stringify(sixChildren));
check("parse: children JSON", !!p2 && p2.leaf === false, JSON.stringify(p2 && p2.leaf));
eq("parse: 6 个子项不截断", p2 && p2.children.length, 6);
eq("parse: 子项字段", p2 && p2.children[0].verify, "检查 1");

const p3 = parseNodePlan(
  '[{"goal":"审计现状","accept":"清单文件存在"},{"title":"补齐缺口","verify":"文档存在"}]'
);
check("parse: 根数组 → children", !!p3 && p3.leaf === false, JSON.stringify(p3));
eq("parse: 数组项数", p3 && p3.children.length, 2);
eq("parse: accept 别名", p3 && p3.children[0].verify, "清单文件存在");
eq("parse: 数组项默认叶子", p3 && p3.children[1].leaf, true);

const p4 = parseNodePlan(
  '先说明一下：\n{"leaf": true, "objective": "跑通测试", "acceptance": "npm test"}\n以上。'
);
check("parse: 前后夹解释文字", !!p4 && p4.leaf === true, JSON.stringify(p4));
eq("parse: objective 别名", p4 && p4.goal, "跑通测试");
eq("parse: acceptance 别名", p4 && p4.verify, "npm test");

const p5 = parseNodePlan("我不知道该怎么拆，请你自己决定。");
eq("parse: 无 JSON → null", p5, null);
eq("parse: 空文本 → null", parseNodePlan(""), null);

const p6 = parseNodePlan('{"leaf":false,"children":[{"title":"A","goal":"a","splittable":true}]}');
eq("parse: splittable=true 别名 → 需要拆（leaf=false）", p6 && p6.children[0].leaf, false);

// ---------- decideNode ----------

eq(
  "decide: planner 判叶子 → leaf",
  decideNode({}, { leaf: true, goal: "g", verify: "v" }, { depth: 0, maxDepth: 5, planCalls: 0, planBudget: 36 }).kind,
  "leaf"
);
eq(
  "decide: 有子项且未到限 → split",
  decideNode({}, { leaf: false, children: [leafSpec("a", "a", "v")] }, { depth: 0, maxDepth: 5, planCalls: 0, planBudget: 36 }).kind,
  "split"
);
eq(
  "decide: 深度到限 → leaf",
  decideNode({}, { leaf: false, children: [leafSpec("a", "a", "v")] }, { depth: 5, maxDepth: 5, planCalls: 1, planBudget: 36 }).kind,
  "leaf"
);
eq(
  "decide: 规划预算到限 → leaf",
  decideNode({}, { leaf: false, children: [leafSpec("a", "a", "v")] }, { depth: 0, maxDepth: 5, planCalls: 36, planBudget: 36 }).kind,
  "leaf"
);
eq(
  "decide: parsed=null → leaf",
  decideNode({}, null, { depth: 0, maxDepth: 5, planCalls: 0, planBudget: 36 }).kind,
  "leaf"
);
eq(
  "decide: leaf:false 但没有子项 → leaf",
  decideNode({}, { leaf: false, children: [] }, { depth: 0, maxDepth: 5, planCalls: 0, planBudget: 36 }).kind,
  "leaf"
);

// ---------- buildChildren ----------

const rootA = { id: "root", children: [] };
const kidsA = buildChildren(rootA, [leafSpec("一", "目标一", "验证一"), leafSpec("二", "目标二", "")]);
eq("build: root 子节点 id", kidsA.map((n) => n.id).join(","), "P1,P2");
eq("build: 叶子缺 verify 补默认", kidsA[1].verify, DEFAULT_VERIFY);
eq("build: 初始状态 pending", kidsA[0].status, "pending");
eq("build: children/increments/deps 初始化", kidsA[0].children.length + kidsA[0].increments.length + kidsA[0].deps.length, 0);

const parentA = { id: "P2", children: [] };
const kidsB = buildChildren(parentA, [leafSpec("1", "g", "v"), leafSpec("2", "g", "v")]);
eq("build: 嵌套子节点 id", kidsB.map((n) => n.id).join(","), "P2.1,P2.2");

const injected = buildChildren({ id: "root", children: [] }, [
  { title: "注入 overCap", goal: "g", verify: "v", leaf: true, overCap: true },
]);
eq("build: planner 不能注入 overCap", injected[0].overCap, false);

// ---------- previewIds / budgetPendingSummary ----------

const preview = previewIds(
  Array.from({ length: 15 }, (_, i) => "P" + (i + 1)),
  10
);
eq("preview: 只列前 10 个", preview.shown.length, 10);
check("preview: 带等 N 个", preview.text.indexOf("等 15 个") >= 0, preview.text);
check("preview: 不列第 11 个 id", preview.text.indexOf("P11") < 0, preview.text);

{
  const tree = {
    id: "root",
    leaf: false,
    children: [
      { id: "P1", leaf: true, status: "pending", overCap: true, children: [] },
      { id: "P2", leaf: true, status: "pending", overCap: true, children: [] },
      { id: "P3", leaf: true, status: "pending", overCap: false, children: [] },
      { id: "P4", leaf: true, status: "done", overCap: false, children: [] },
    ],
  };
  const summary = budgetPendingSummary(tree);
  eq("预算统计: 非超限 pending", summary.pending, 1);
  eq("预算统计: 超限 pending 单列", summary.overCap, 2);
  eq("预算统计: 总数", summary.total, 3);
}

// ---------- rollup / flattenLeaves ----------

function branch(id, statuses) {
  return {
    id: id,
    leaf: false,
    children: statuses.map((s, i) => ({ id: id + "." + (i + 1), leaf: true, status: s, children: [] })),
  };
}
eq("rollup: 全 done → done", rollup(branch("P1", ["done", "done"])), "done");
eq("rollup: 部分 done → partial", rollup(branch("P1", ["done", "fail"])), "partial");
eq("rollup: 全失败 → fail", rollup(branch("P1", ["fail", "fail"])), "fail");
eq("rollup: 有未完成 → partial", rollup(branch("P1", ["done", "pending"])), "partial");

const nested = {
  id: "root",
  leaf: false,
  children: [
    {
      id: "P1",
      leaf: false,
      children: [
        { id: "P1.1", leaf: true, children: [] },
        { id: "P1.2", leaf: true, children: [] },
      ],
    },
    { id: "P2", leaf: true, children: [] },
  ],
};
eq("flatten: 深度优先顺序", flattenLeaves(nested).map((n) => n.id).join(","), "P1.1,P1.2,P2");
eq("flatten: 叶子数量", flattenLeaves(nested).length, 3);

// ---------- 旧格式迁移 ----------

const legacyRun = {
  task: "补一份设计文档",
  acceptance: "文档存在",
  phases: [
    {
      id: "P1",
      title: "现状审计",
      goal: "产出审计清单",
      verify: "清单存在",
      status: "done",
      increments: [
        { id: "P1-A1", goal: "读旧文档", verify: "笔记存在", status: "done" },
        { id: "P1-A2", goal: "列出偏差", verify: "清单存在", status: "fail" },
      ],
    },
  ],
};
const migrated = normalizeNode(legacyRun);
eq("迁移: root.children 为阶段", migrated.children.length, 1);
eq("迁移: 阶段变分支", migrated.children[0].leaf, false);
eq("迁移: 增量变叶子 children", migrated.children[0].children.length, 2);
eq("迁移: 保留旧增量 id", migrated.children[0].children.map((n) => n.id).join(","), "P1-A1,P1-A2");
eq("迁移: 叶子状态保留", migrated.children[0].children[1].status, "fail");
eq("迁移: 阶段状态重新上卷", migrated.children[0].status, "partial");
eq("迁移: root increments 由叶子派生", migrated.increments.length, 2);

const migratedAgain = normalizeNode(migrated);
eq("迁移: 幂等（不自我复制）", migratedAgain.children[0].children.length, 2);
eq("迁移: 幂等后叶子数不变", flattenLeaves(migratedAgain).length, 2);

const legacyNoInc = normalizeNode({
  task: "小任务",
  phases: [{ id: "P1", goal: "直接做", verify: "产物存在", status: "pending" }],
});
eq("迁移: 没有 increments 的旧阶段 → 叶子", legacyNoInc.children[0].leaf, true);
eq("迁移: 叶子保留 verify", legacyNoInc.children[0].verify, "产物存在");

// ---------- planTree：6 个子项不截断、叶子直收不额外调用 ----------

{
  const spawn = scripted([JSON.stringify(sixChildren)]);
  const root = await planTree({
    task: "整体任务",
    type: "code",
    acceptance: "全部通过",
    spawn,
    maxDepth: 5,
    planBudget: 36,
  });
  eq("planTree: planner 调 1 次", spawn.calls.length, 1);
  eq("planTree: spawn 角色是 planner", spawn.calls[0].role, "planner");
  check("planTree: prompt 带当前节点目标", spawn.calls[0].prompt.indexOf("整体任务") >= 0);
  eq("planTree: 6 个子项全收", root.children.length, 6);
  eq("planTree: 返回规划调用数", root.planCalls, 1);
  eq("planTree: root 不是叶子", root.leaf, false);
  eq("planTree: 叶子直接成为叶子", root.children.every((n) => n.leaf), true);
  eq("planTree: 面板用 increments 由叶子派生", root.increments.length, 6);
  eq("planTree: 叶子自己的 increments 不重复自己", root.children[0].increments.length, 0);
  var panelView = panelPhasesFromTree(root);
  eq("planTree: 面板视图叶子阶段一个 child", panelView[0].increments.length, 1);
  eq("planTree: 面板视图 child id 不重复", panelView[0].increments[0].id === panelView[0].id, false);
  eq("planTree: 面板视图 child 指回叶子", panelView[0].increments[0].nodeId, "P1");
}

// ---------- planTree：深度停止 ----------

{
  const splitAgain = JSON.stringify({
    leaf: false,
    children: [{ title: "更深一层", goal: "更深目标", leaf: false }],
  });
  const spawn = scripted([splitAgain]);
  const root = await planTree({
    task: "会一直拆",
    type: "code",
    acceptance: "",
    spawn,
    maxDepth: 2,
    planBudget: 36,
  });
  const leaves = flattenLeaves(root);
  eq("深度停止: 调用次数到限即停", spawn.calls.length, 2);
  eq("深度停止: 所有叶子都落盘", leaves.length, 1);
  check("深度停止: 叶子补了默认 verify", !!leaves[0].verify && leaves[0].verify === DEFAULT_VERIFY);
  check("深度停止: 不丢当前 goal", leaves[0].goal.indexOf("更深") >= 0, leaves[0].goal);
}

// ---------- planTree：规划预算停止 ----------

{
  const binarySplit = JSON.stringify({
    leaf: false,
    children: [
      { title: "左", goal: "左目标", leaf: false },
      { title: "右", goal: "右目标", leaf: false },
    ],
  });
  const spawn = scripted([binarySplit]);
  const root = await planTree({
    task: "预算受限的任务",
    type: "code",
    acceptance: "",
    spawn,
    maxDepth: 10,
    planBudget: 3,
  });
  const leaves = flattenLeaves(root);
  check("预算停止: 规划调用不超过预算", spawn.calls.length <= 3, "calls=" + spawn.calls.length);
  eq("预算停止: 正好用满预算", spawn.calls.length, 3);
  eq("预算停止: 到限后不再下钻（叶子数固定）", leaves.length, 4);
  eq("预算停止: 每个叶子都有 verify", leaves.every((n) => !!n.verify), true);
  eq("预算停止: 每个叶子都有 goal", leaves.every((n) => !!n.goal), true);
}

// ---------- planTree：planner 输出不可解析 / 判成叶子 ----------

{
  const spawn = scripted(["我觉得不用拆了"]);
  const root = await planTree({ task: "小任务", type: "manual", spawn, maxDepth: 5, planBudget: 36 });
  eq("降级: 不可解析时 root 仍有一个阶段", root.children.length, 1);
  eq("降级: 单阶段是叶子", root.children[0].leaf, true);
  eq("降级: 缺 verify 用默认值", root.children[0].verify, DEFAULT_VERIFY);
  check("降级: goal 取任务描述", root.children[0].goal.indexOf("小任务") >= 0);
}

{
  const spawn = scripted([JSON.stringify({ leaf: true, goal: "一次做完", verify: "命令退出码 0" })]);
  const root = await planTree({ task: "整体任务", type: "code", spawn, maxDepth: 5, planBudget: 36 });
  eq("根判叶子: 包成单个阶段", root.children.length, 1);
  eq("根判叶子: 阶段用 planner 的 goal", root.children[0].goal, "一次做完");
  eq("根判叶子: 阶段用 planner 的 verify", root.children[0].verify, "命令退出码 0");
}

// ---------- planTree：>8 子项告警但全部保留 ----------

{
  const nine = {
    leaf: false,
    children: Array.from({ length: 9 }, (_, i) => leafSpec("子项 " + (i + 1), "目标 " + (i + 1), "验收 " + (i + 1))),
  };
  const events = [];
  const spawn = scripted([JSON.stringify(nine)]);
  const root = await planTree({
    task: "很多子项",
    type: "code",
    spawn,
    maxDepth: 5,
    planBudget: 36,
    onStep: (e) => events.push(e),
  });
  eq("告警: 9 个子项全部保留", root.children.length, 9);
  const warn = events.filter((e) => e.event === "warning");
  eq("告警: 记录一条 warning 事件", warn.length, 1);
  eq("告警: warning 带数量", warn[0] && warn[0].count, 9);
}

// ---------- planTree：id 唯一 + 叶子树结构 ----------

{
  const binarySplit = JSON.stringify({
    leaf: false,
    children: [
      { title: "左", goal: "左目标", leaf: false },
      { title: "右", goal: "右目标", leaf: false },
    ],
  });
  const spawn = scripted([binarySplit]);
  const root = await planTree({
    task: "验证 id",
    type: "code",
    spawn,
    maxDepth: 5,
    planBudget: 5,
  });
  const ids = flattenLeaves(root).map((n) => n.id);
  eq("id: 叶子 id 都不为空", ids.every((id) => !!id), true);
  eq("id: 叶子 id 唯一", new Set(ids).size, ids.length);
  eq("id: 路径式（root 下 P1/P2）", root.children[0].id, "P1");
  check(
    "id: 嵌套用父 id 点号",
    root.children[0].children.every((n) => n.id.indexOf("P1.") === 0),
    root.children[0].children.map((n) => n.id).join(",")
  );
}

// ---------- planTree：maxLeaves 停止下钻 + 多出的叶子保留 pending ----------

{
  const splitA = JSON.stringify({
    leaf: false,
    children: [
      { title: "A 分支", goal: "A", leaf: false },
      { title: "B 分支", goal: "B", leaf: false },
    ],
  });
  const splitAIntoThree = JSON.stringify({
    leaf: false,
    children: [
      { title: "A1", goal: "A1", verify: "v1", leaf: true },
      { title: "A2", goal: "A2", verify: "v2", leaf: true },
      { title: "A3", goal: "A3", verify: "v3", leaf: true },
    ],
  });
  const events = [];
  const spawn = scripted([splitA, splitAIntoThree]);
  const root = await planTree({
    task: "叶子超限",
    type: "code",
    spawn,
    maxDepth: 10,
    planBudget: 36,
    maxLeaves: 2,
    onStep: (e) => events.push(e),
  });
  const leaves = flattenLeaves(root);
  eq("叶子上限: 到限后停止下钻（B 不再调 planner）", spawn.calls.length, 2);
  eq("叶子上限: 不静默丢弃，叶子全部保留", leaves.length, 4);
  eq("叶子上限: 多出的叶子标 pending 且带 overCap", leaves.filter((n) => n.overCap && n.status === "pending").length, 2);
  eq("叶子上限: 超限叶子带 overCap", leaves.filter((n) => n.overCap).length, 2);
  eq("叶子上限: 限额内叶子不带 overCap", leaves.filter((n) => !n.overCap).map((n) => n.id).join(","), "P1.1,P1.2");
  eq("叶子上限: 超限叶子 id", leaves.filter((n) => n.overCap).map((n) => n.id).join(","), "P1.3,P2");
  eq("叶子上限: 超限叶子状态 pending", leaves.filter((n) => n.overCap).every((n) => n.status === "pending"), true);
  const capEvents = events.filter((e) => e.event === "leafcap");
  check("叶子上限: 记录 leafcap 告警", capEvents.length >= 1, "events=" + capEvents.length);
  eq("叶子上限: 告警带估算上限", capEvents[capEvents.length - 1].maxLeaves, 2);
  eq("叶子上限: 告警带多余数量", capEvents[capEvents.length - 1].extra, 2);
}

// ---------- refreshTree / panelPhasesFromTree：面板视图不重复 ----------

{
  const tree = normalizeNode(nested);
  refreshTree(tree);
  eq("refresh: root increments = 全部叶子", tree.increments.length, 3);
  eq("refresh: 分支 increments = 其下叶子", tree.children[0].increments.length, 2);
  eq("refresh: 叶子 increments 为空（不重复自己）", tree.children[1].increments.length, 0);
  eq("refresh: increments 是副本", tree.children[0].increments[0].children === undefined, true);

  const views = panelPhasesFromTree(tree);
  eq("panel view: 叶子阶段只给一个 child", views[1].increments.length, 1);
  check("panel view: child id 不等于阶段 id", views[1].increments[0].id !== views[1].id, views[1].increments[0].id);
  eq("panel view: child 用 nodeId 指回叶子", views[1].increments[0].nodeId, views[1].id);
  eq("panel view: 分支阶段展开所有叶子", views[0].increments.map((x) => x.id).join(","), "P1.1,P1.2");
}

const summary = failed ? failed + " 项失败" : "全部 " + passed + " 项通过";
console.log("\n" + summary);
assert.equal(failed, 0, summary);
