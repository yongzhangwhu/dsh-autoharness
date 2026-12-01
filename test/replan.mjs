// P1-B 验收：执行中迭代重规划（replan checkpoint）+ 失败叶子再拆解（ADaPT）。
//
// 用法：node test/replan.mjs
//
// 覆盖：
//   1) 纯逻辑：resolveMaxReplans / canReplan / parseReplanResult / applyReplanChanges；
//   2) 集成（假 subagents，不调真实模型）：
//      - 初始计划错误（叶子过大 / 3 次失败）→ 再拆解 + replan 后成功；
//      - 执行中发现新需求 → 新增叶子并执行；
//      - maxReplans 超限 → 停止修订、run partial，不无限重规划；
//      - replan 调用预算耗尽 → run partial，不死循环；
//      - state.revisions / replans 落库（reason / at / changes / triggerLeaf）。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "ah-replan-"));
fs.mkdirSync(path.join(tempHome, ".dsh"), { recursive: true });
process.env.USERPROFILE = tempHome;
process.env.HOME = tempHome;
process.env.AH_METRICS_FILE = path.join(tempHome, "autoharness-metrics.jsonl");
process.env.AH_CONFIG_FILE = path.join(tempHome, "autoharness-config.json");
fs.writeFileSync(path.join(tempHome, ".dsh", "autoharness-runs.json"), "[]", "utf8");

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

const mod = await import(new URL("../index.js", import.meta.url).href);
const {
  applyReplanChanges,
  minimalReplanPrompt,
  parseReplanResult,
  remainingLeaves,
  recomputeStatuses,
  repairReplanJsonPrompt,
  resolvePlannerOutputWithRetry,
  normalizeNode,
  flattenLeaves,
} = await import(new URL("../lib/plan-tree.mjs", import.meta.url).href);

// ===================== 1) 纯逻辑：配置解析 =====================
{
  const missing = path.join(tempHome, "no-config.json");
  eq("P1-B 配置: 默认 maxReplans=3", mod.resolveMaxReplans({}, { AH_CONFIG_FILE: missing }), 3);
  eq(
    "P1-B 配置: config.replan.maxReplans 优先",
    mod.resolveMaxReplans({ replan: { maxReplans: 5 }, maxReplans: 2 }, { AH_CONFIG_FILE: missing }),
    5
  );
  eq(
    "P1-B 配置: config.maxReplans 次之",
    mod.resolveMaxReplans({ maxReplans: 2 }, { AH_CONFIG_FILE: missing }),
    2
  );
  eq(
    "P1-B 配置: 环境变量 AH_MAX_REPLANS",
    mod.resolveMaxReplans({}, { AH_CONFIG_FILE: missing, AH_MAX_REPLANS: "4" }),
    4
  );
  eq(
    "P1-B 配置: 0 表示关闭（可配置）",
    mod.resolveMaxReplans({ replan: { maxReplans: 0 } }, { AH_CONFIG_FILE: missing }),
    0
  );
  eq(
    "P1-B 配置: 上限钳制到 10",
    mod.resolveMaxReplans({ replan: { maxReplans: 99 } }, { AH_CONFIG_FILE: missing }),
    10
  );
  eq(
    "P1-B 配置: 负值回退默认 3",
    mod.resolveMaxReplans({ replan: { maxReplans: -2 } }, { AH_CONFIG_FILE: missing }),
    3
  );
  // 配置文件优先级低于插件 config、高于环境变量。
  const cfgFile = path.join(tempHome, "replan-cfg.json");
  fs.writeFileSync(cfgFile, JSON.stringify({ replan: { maxReplans: 6 } }), "utf8");
  eq(
    "P1-B 配置: 配置文件 replan.maxReplans",
    mod.resolveMaxReplans({}, { AH_CONFIG_FILE: cfgFile }),
    6
  );
  eq(
    "P1-B 配置: plugin config 覆盖配置文件",
    mod.resolveMaxReplans({ replan: { maxReplans: 1 } }, { AH_CONFIG_FILE: cfgFile }),
    1
  );
}

// ===================== 2) 纯逻辑：canReplan =====================
{
  eq("P1-B canReplan: 关闭 → disabled", mod.canReplan({ maxReplans: 0, count: 0 }).reason, "disabled");
  eq("P1-B canReplan: 未超限 → ok", mod.canReplan({ maxReplans: 3, count: 2 }).ok, true);
  eq("P1-B canReplan: 用满 → limit", mod.canReplan({ maxReplans: 3, count: 3 }).reason, "limit");
  eq(
    "P1-B canReplan: 单次预算耗尽 → budget",
    mod.canReplan({ maxReplans: 3, count: 0, budget: 20, maxCalls: 20 }).reason,
    "budget"
  );
  eq(
    "P1-B canReplan: run 硬上限 → run-budget",
    mod.canReplan({ maxReplans: 3, count: 0, budget: 0, maxCalls: 90, runCalls: 180, maxRunCalls: 180 }).reason,
    "run-budget"
  );
}

// ===================== 3) 纯逻辑：parseReplanResult =====================
{
  const keep = parseReplanResult('{"action":"keep","reason":"计划仍成立"}');
  eq("P1-B 解析: keep → ok", keep.ok, true);
  eq("P1-B 解析: keep action", keep.action, "keep");
  eq("P1-B 解析: keep reason", keep.reason, "计划仍成立");

  const update = parseReplanResult(
    JSON.stringify({
      action: "update",
      reason: "叶子过大",
      changes: [
        { op: "add", after: "P1", title: "拆 A", goal: "实现 A", verify: "node a.js 退出码 0", leaf: true },
        { op: "replace", id: "P2", goal: "改目标", verify: "npm test exit 0" },
        { op: "remove", id: "P3" },
        { op: "move", id: "P4", after: "P1" },
      ],
    })
  );
  eq("P1-B 解析: update → ok", update.ok, true);
  eq("P1-B 解析: update action", update.action, "update");
  eq("P1-B 解析: update 解析出 4 个操作", update.changes.length, 4);
  eq("P1-B 解析: 第一个是 add", update.changes[0].op, "add");
  eq("P1-B 解析: add 保留 after", update.changes[0].after, "P1");
  eq("P1-B 解析: add 保留 verify", update.changes[0].verify, "node a.js 退出码 0");

  const noChanges = parseReplanResult('{"action":"update","reason":"x"}');
  eq("P1-B 解析: update 但没有 changes → parse-error", noChanges.ok, false);
  eq("P1-B 解析: 失败 detail=no-changes", noChanges.detail, "no-changes");

  const empty = parseReplanResult("   ");
  eq("P1-B 解析: 空输出 → parse-error", empty.detail, "empty-output");
  const bad = parseReplanResult("我觉得计划没问题");
  eq("P1-B 解析: 非 JSON → parse-error", bad.detail, "no-json");
  const arr = parseReplanResult("[1,2,3]");
  eq("P1-B 解析: 根是数组 → invalid-shape", arr.detail, "invalid-shape");

  const placeholderAdd = parseReplanResult(
    JSON.stringify({ action: "update", changes: [{ op: "add", after: "P1", goal: "...", verify: "..." }] })
  );
  eq("P1-B 解析: 占位 goal 的 add 被丢弃 → parse-error", placeholderAdd.ok, false);

  // replan 的重试提示必须用「keep / update + changes」契约，不能给 leaf/children 契约。
  check(
    "P1-B 解析: 修复提示使用 replan 契约",
    repairReplanJsonPrompt("坏输出").indexOf('"action":"keep"') >= 0 &&
      repairReplanJsonPrompt("坏输出").indexOf('"changes"') >= 0,
    repairReplanJsonPrompt("坏输出").slice(0, 120)
  );
  check(
    "P1-B 解析: 极简提示使用 replan 契约",
    minimalReplanPrompt().indexOf('"action":"update"') >= 0,
    minimalReplanPrompt()
  );

  // 解析重试阶梯可用自定义提示（replan 用它）：第 2 次输出合法就采用。
  {
    const seen = [];
    const outs = ["不是 JSON", JSON.stringify({ action: "keep", reason: "ok" })];
    let n = 0;
    const resolved = await resolvePlannerOutputWithRetry({
      text: outs[0],
      node: { id: "P1" },
      spawn: async (_role, prompt) => {
        seen.push(prompt);
        return outs[Math.min(++n, outs.length - 1)];
      },
      retries: 1,
      parse: parseReplanResult,
      retryPromptFor: () => "REPLAN-REPAIR-PROMPT",
    });
    eq("P1-B 解析: 重试成功 ok", resolved.ok, true);
    eq("P1-B 解析: 重试用自定义提示", seen[0], "REPLAN-REPAIR-PROMPT");
    eq("P1-B 解析: 重试成功后的 action", resolved.parsed.action, "keep");
  }
}

// ===================== 4) 纯逻辑：applyReplanChanges =====================
{
  const tree = normalizeNode({
    id: "root",
    leaf: false,
    status: "pending",
    children: [
      { id: "P1", leaf: true, goal: "一", verify: "v1", status: "done" },
      { id: "P2", leaf: true, goal: "二", verify: "v2", status: "pending" },
      { id: "P3", leaf: true, goal: "三", verify: "v3", status: "fail" },
    ],
  });

  const addResult = applyReplanChanges(tree, [
    { op: "add", after: "P2", title: "新", goal: "新增叶子", verify: "node new.js 退出码 0", leaf: true },
  ]);
  eq("P1-B 套用: add 成功", addResult.addedIds.length, 1);
  eq("P1-B 套用: add 新 id 是 P4", addResult.addedIds[0], "P4");
  eq("P1-B 套用: add 插在 after 之后", tree.children.map((x) => x.id).join(","), "P1,P2,P4,P3");
  eq("P1-B 套用: add 后父节点仍是非叶子", tree.leaf, false);

  const replaceResult = applyReplanChanges(tree, [
    { op: "replace", id: "P2", goal: "改过的二", verify: "node two.js 退出码 0" },
  ]);
  eq("P1-B 套用: replace 成功", replaceResult.replaced.join(","), "P2");
  eq("P1-B 套用: replace 改 goal", tree.children[1].goal, "改过的二");
  eq("P1-B 套用: replace 后回到 pending", tree.children[1].status, "pending");

  const doneSkip = applyReplanChanges(tree, [
    { op: "replace", id: "P1", goal: "不该改" },
    { op: "remove", id: "P1" },
  ]);
  eq("P1-B 套用: done 节点不替换", tree.children[0].goal, "一");
  eq("P1-B 套用: done 节点不删除", tree.children[0].id, "P1");
  eq("P1-B 套用: done 操作全部 skipped", doneSkip.skipped.length, 2);
  eq("P1-B 套用: skipped 原因是 done-node", doneSkip.skipped[0].reason, "done-node");

  const moveResult = applyReplanChanges(tree, [{ op: "move", id: "P4", after: "P3" }]);
  eq("P1-B 套用: move 成功", moveResult.moved.join(","), "P4");
  eq("P1-B 套用: move 后顺序", tree.children.map((x) => x.id).join(","), "P1,P2,P3,P4");

  const removeResult = applyReplanChanges(tree, [{ op: "remove", id: "P3" }]);
  eq("P1-B 套用: remove 成功", removeResult.removed.join(","), "P3");
  eq("P1-B 套用: remove 后顺序", tree.children.map((x) => x.id).join(","), "P1,P2,P4");

  const lastChild = applyReplanChanges(tree, [{ op: "remove", id: "P4" }]);
  eq("P1-B 套用: 父节点还剩多个子节点时可以删", lastChild.removed.join(","), "P4");

  // 只剩一个子节点时不允许删（避免产生空容器被当成可执行叶子）。
  const single = normalizeNode({
    id: "root",
    leaf: false,
    children: [{ id: "P1", leaf: true, goal: "唯一", verify: "v", status: "pending" }],
  });
  const lastOne = applyReplanChanges(single, [{ op: "remove", id: "P1" }]);
  eq("P1-B 套用: 唯一子节点不删", single.children.length, 1);
  eq("P1-B 套用: 唯一子节点 skipped=last-child", lastOne.skipped[0].reason, "last-child");

  // 跨父节点 move 跳过。
  const nested = normalizeNode({
    id: "root",
    leaf: false,
    children: [
      {
        id: "P1",
        leaf: false,
        status: "pending",
        children: [
          { id: "P1.1", leaf: true, goal: "甲", verify: "v", status: "pending" },
          { id: "P1.2", leaf: true, goal: "乙", verify: "v", status: "pending" },
        ],
      },
      { id: "P2", leaf: true, goal: "丙", verify: "v", status: "pending" },
    ],
  });
  const crossMove = applyReplanChanges(nested, [{ op: "move", id: "P1.1", after: "P2" }]);
  eq("P1-B 套用: 跨父节点 move 跳过", crossMove.skipped[0].reason, "cross-parent");
  const nestedAdd = applyReplanChanges(nested, [{ op: "add", after: "P1.1", goal: "子项", verify: "node x.js", leaf: true }]);
  eq("P1-B 套用: 嵌套 add 用路径式 id", nestedAdd.addedIds[0], "P1.3");

  // 默认挂到 defaultParentId 末尾。
  const defParent = applyReplanChanges(nested, [{ op: "add", goal: "根级新增", verify: "node y.js" }], {
    defaultParentId: "root",
  });
  eq("P1-B 套用: 无锚点挂到默认父节点", defParent.addedIds[0], "P3");

  const remaining = remainingLeaves(
    normalizeNode({
      id: "root",
      leaf: false,
      children: [
        { id: "P1", leaf: true, goal: "done 叶子", verify: "v", status: "done" },
        { id: "P2", leaf: true, goal: "pending 叶子", verify: "v", status: "pending" },
        { id: "P3", leaf: true, goal: "fail 叶子", verify: "v", status: "fail" },
      ],
    })
  );
  eq("P1-B 剩余节点: 排除 done", remaining.map((x) => x.id).join(","), "P2,P3");

  const statusTree = normalizeNode({
    id: "root",
    leaf: false,
    children: [
      {
        id: "P1",
        leaf: false,
        status: "done",
        children: [
          { id: "P1.1", leaf: true, goal: "a", verify: "v", status: "done" },
          { id: "P1.2", leaf: true, goal: "b", verify: "v", status: "pending" },
        ],
      },
    ],
  });
  recomputeStatuses(statusTree);
  eq("P1-B 状态上卷: 新增 pending 后父节点回到 partial", statusTree.children[0].status, "partial");
  eq("P1-B 状态上卷: 全 done 时父节点 done", flattenLeaves(statusTree).every((x) => x.status === "done") === false, true);
}

// ===================== 假 DSH 环境 =====================
let plannerScript = [];
let plannerPrompts = [];
let execCalls = [];
let verifyCalls = [];
let reflectCalls = [];
let verifierPass = () => true;
let executorText = (id) => "完成 " + id;
// 模拟「重规划调用预算耗尽」：命中的 planner 调用直接抛 AH_BUDGET。
let plannerBudgetFail = () => false;

function leafIdOf(text) {
  const m = /叶子节点[：:\s]*([A-Za-z0-9._\-]+)/.exec(String(text || ""));
  return m ? m[1] : "?";
}

const subagents = {
  async startActivation(opts) {
    const role = opts.label;
    const text = (opts.prompt && opts.prompt[0] && opts.prompt[0].text) || "";
    if (role === "planner") {
      plannerPrompts.push(text);
      if (plannerBudgetFail(text)) {
        const err = new Error("模拟重规划调用预算耗尽");
        err.code = "AH_BUDGET";
        throw err;
      }
      const out = plannerScript.shift();
      if (out == null) throw new Error("unexpected planner call：" + text.slice(0, 100));
      return { result: Promise.resolve({ output: typeof out === "function" ? out(text) : out }) };
    }
    if (role === "executor") {
      const id = leafIdOf(text);
      execCalls.push(id);
      return { result: Promise.resolve({ output: executorText(id) }) };
    }
    if (role === "verifier") {
      const id = leafIdOf(text);
      verifyCalls.push(id);
      const ok = verifierPass(id);
      return {
        result: Promise.resolve({
          output: "VERDICT: " + (ok ? "PASS" : "FAIL") + "\n- 逐项检查\nMAIN_EXIT: " + (ok ? 0 : 1),
        }),
      };
    }
    if (role === "reflector") {
      reflectCalls.push(leafIdOf(text));
      return { result: Promise.resolve({ output: "按验收项补齐后重做" }) };
    }
    if (role === "run-verifier") {
      return { result: Promise.resolve({ output: "VERDICT: PASS\n- 整体验收逐项通过" }) };
    }
    throw new Error("unknown role: " + role);
  },
};

const routes = new Map();
const webServer = {
  register(route) {
    routes.set(route.path, route);
  },
};

let tool = null;
const ctx = {
  get(name) {
    if (name === "webServer") return webServer;
    if (name === "subagents") return subagents;
    if (name === "systemPrompt") return null;
    return null;
  },
  tools: {
    register(def) {
      if (def.name === "autoharness_run") tool = def;
    },
  },
  on() {},
  effect(fn) {
    return fn();
  },
};

function applyWith(config) {
  mod.apply(ctx, Object.assign({ autoResume: { maxRounds: 0 } }, config || {}));
}

function routeGet(url) {
  const route = routes.get("/autoharness/api/state");
  if (!route) throw new Error("state route not registered");
  return new Promise((resolve) => {
    let status = 200;
    let body = "";
    const res = {
      writeHead(s) {
        status = s;
      },
      end(chunk) {
        if (chunk) body += chunk;
        resolve({ status, body });
      },
    };
    route.handler({ url, method: "GET", on() {} }, res);
  });
}

function run(args) {
  return tool.execute(args, { agent: { id: "session-replan" }, signal: undefined });
}

function runsGet() {
  const route = routes.get("/autoharness/api/v2/runs");
  if (!route) throw new Error("runs route not registered");
  return new Promise((resolve) => {
    let body = "";
    const res = {
      writeHead() {},
      end(chunk) {
        if (chunk) body += chunk;
        resolve(JSON.parse(body));
      },
    };
    route.handler({ url: "/autoharness/api/v2/runs", method: "GET", on() {} }, res);
  });
}

function reset(script) {
  plannerScript = script.slice();
  plannerPrompts = [];
  execCalls = [];
  verifyCalls = [];
  reflectCalls = [];
  verifierPass = () => true;
  executorText = (id) => "完成 " + id;
  plannerBudgetFail = () => false;
}

function stepLabels(r) {
  return (r.steps || []).map((s) => s.label);
}

function leaf(root, id) {
  let hit = null;
  (function walk(n) {
    if (!n || hit) return;
    if (n.id === id) hit = n;
    (n.children || []).forEach(walk);
  })(root);
  return hit;
}

try {
  // ---------- 5) 集成：初始计划错误（叶子过大 / 3 次失败）→ 再拆解 + replan 后成功 ----------

  {
    applyWith({ replan: { maxReplans: 3 } });
    reset([
      // 首规划：一个「一把梭」的大叶子 —— 执行 3 次都过不了。
      JSON.stringify({
        leaf: false,
        children: [{ title: "一把梭", goal: "实现全部功能", verify: "npm test exit 0", leaf: true }],
      }),
      // ADaPT：把它当子项目再拆成两个可执行子叶子。
      JSON.stringify({
        leaf: false,
        children: [
          { title: "实现 A", goal: "实现 A", verify: "node a.js 退出码 0", leaf: true },
          { title: "实现 B", goal: "实现 B", verify: "node b.js 退出码 0", leaf: true },
        ],
      }),
      // 叶子 P1.1 结束后的例行 replan checkpoint：计划仍成立。
      JSON.stringify({ action: "keep", reason: "剩余计划仍成立" }),
    ]);
    // P1（大叶子）3 次都失败；拆出来的子叶子都通过。
    verifierPass = (id) => id !== "P1";

    const r = await run({ task: "初始计划错误任务", type: "code" });
    eq("P1-B 初始计划错误: run done（replan 后成功）", r.status, "done");
    eq("P1-B 初始计划错误: 大叶子被再拆解成 2 个子叶子", r.plan.map((x) => x.id).join(","), "P1.1,P1.2");
    eq("P1-B 初始计划错误: 大叶子先试 3 次", verifyCalls.filter((x) => x === "P1").length, 3);
    eq("P1-B 初始计划错误: 子叶子都执行", execCalls.filter((x) => x !== "P1").join(","), "P1.1,P1.2");
    eq("P1-B 初始计划错误: 子叶子都 done", r.plan.every((x) => x.status === "done"), true);
    check(
      "P1-B 初始计划错误: step 记录失败叶子再拆解",
      stepLabels(r).some((l) => l === "失败叶子再拆解 P1"),
      stepLabels(r).join(",")
    );
    check(
      "P1-B 初始计划错误: step 记录重规划检查",
      stepLabels(r).some((l) => /^重规划检查 /.test(l)),
      stepLabels(r).join(",")
    );
    eq("P1-B 初始计划错误: revisions 记录 ADaPT", r.revisions.length, 1);
    eq("P1-B 初始计划错误: revision action=adapt-split", r.revisions[0] && r.revisions[0].action, "adapt-split");
    eq("P1-B 初始计划错误: revision triggerLeaf=P1", r.revisions[0] && r.revisions[0].triggerLeaf, "P1");
    check(
      "P1-B 初始计划错误: revision 带 reason",
      !!(r.revisions[0] && r.revisions[0].reason),
      JSON.stringify(r.revisions[0] && r.revisions[0].reason)
    );
    eq("P1-B 初始计划错误: replan 检查次数 1", r.replans && r.replans.checks, 1);
    eq("P1-B 初始计划错误: replan 次数 1", r.replans && r.replans.count, 1);

    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    eq("P1-B 初始计划错误: /state 落库 revisions", (persisted.revisions || []).length, 1);
    eq("P1-B 初始计划错误: /state 落库最近原因", (persisted.revisions[0] || {}).reason, r.revisions[0].reason);
    eq("P1-B 初始计划错误: /state 落库 triggerLeaf", (persisted.revisions[0] || {}).triggerLeaf, "P1");
    check(
      "P1-B 初始计划错误: revision 带 at 时间戳",
      typeof (persisted.revisions[0] || {}).at === "number",
      String((persisted.revisions[0] || {}).at)
    );
    check("P1-B 初始计划错误: revision 带 changes", Array.isArray((persisted.revisions[0] || {}).changes));
  }

  // ---------- 6) 集成：执行中发现新需求 → 新增叶子并执行 ----------

  {
    applyWith({ replan: { maxReplans: 3 } });
    reset([
      JSON.stringify({
        leaf: false,
        children: [
          { title: "实现登录", goal: "实现登录", verify: "node login.js 退出码 0", leaf: true },
          { title: "补文档", goal: "补文档", verify: "docs/a.md 文件存在", leaf: true },
        ],
      }),
      // 执行 P1 时发现新需求 → 在 P1 之后插入一个新的可执行叶子。
      JSON.stringify({
        action: "update",
        reason: "执行中发现登出需求，补充叶子",
        changes: [
          { op: "add", after: "P1", title: "实现登出", goal: "实现登出", verify: "node logout.js 退出码 0", leaf: true },
        ],
      }),
      // 新叶子 P3 结束后的例行检查：计划仍成立。
      JSON.stringify({ action: "keep", reason: "补充后计划完整" }),
    ]);
    // P1 的 executor 输出里带「发现新需求」→ 触发 new-requirement checkpoint。
    executorText = (id) => (id === "P1" ? "完成 P1：发现新需求，还要实现登出" : "完成 " + id);

    const r = await run({ task: "执行中发现新需求任务", type: "code" });
    eq("P1-B 新需求: run done", r.status, "done");
    eq("P1-B 新需求: 计划变成 3 个叶子", r.plan.length, 3);
    eq("P1-B 新需求: 新叶子插在 P1 之后", r.plan.map((x) => x.id).join(","), "P1,P3,P2");
    eq("P1-B 新需求: 新叶子被执行", execCalls.join(","), "P1,P3,P2");
    eq("P1-B 新需求: 所有叶子 done", r.plan.every((x) => x.status === "done"), true);
    eq("P1-B 新需求: revisions 记录 1 次修订", r.revisions.length, 1);
    eq("P1-B 新需求: revision trigger=new-requirement", r.revisions[0] && r.revisions[0].trigger, "new-requirement");
    eq("P1-B 新需求: revision triggerLeaf=P1", r.revisions[0] && r.revisions[0].triggerLeaf, "P1");
    eq("P1-B 新需求: revision changes 里有 add", r.revisions[0] && r.revisions[0].changes[0].op, "add");
    check(
      "P1-B 新需求: replan prompt 带已完成产物摘要与新需求触发",
      plannerPrompts.some((p) => p.indexOf("已完成产物摘要") >= 0 && p.indexOf("执行中发现新需求") >= 0),
      (plannerPrompts[1] || "").slice(0, 160)
    );
    check(
      "P1-B 新需求: replan prompt 带原 acceptance 原文",
      plannerPrompts.some((p) => p.indexOf("【整体验收（原文，不得截断或改写）】") >= 0)
    );
    check(
      "P1-B 新需求: step 记录重规划",
      stepLabels(r).some((l) => l === "重规划 P1"),
      stepLabels(r).join(",")
    );
    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    eq("P1-B 新需求: /state 落库新叶子", (persisted.plan || []).map((x) => x.id).join(","), "P1,P3,P2");
    eq("P1-B 新需求: /state 落库 revision changes", (persisted.revisions[0] || {}).changes[0].op, "add");
    const list = await runsGet();
    const row = (list.runs || []).find((x) => x.runId === r.runId);
    eq("P1-B 新需求: 列表透出 replanCount", row && row.replanCount, 1);
    eq("P1-B 新需求: 列表透出最近重规划原因", row && row.lastReplanReason, r.revisions[0].reason);
    eq("P1-B 新需求: 列表透出 replanMax", row && row.replanMax, 3);
    eq("P1-B 新需求: 列表透出 replanChecks", row && row.replanChecks, 2);
  }

  // ---------- 7) 集成：maxReplans 超限 → 停止修订、run partial、不死循环 ----------

  {
    applyWith({ replan: { maxReplans: 1 } });
    reset([
      JSON.stringify({
        leaf: false,
        children: [{ title: "实现 A", goal: "实现 A", verify: "node a.js 退出码 0", leaf: true }],
      }),
      // 唯一一次允许的 replan：新增一个叶子。
      JSON.stringify({
        action: "update",
        reason: "补充叶子",
        changes: [{ op: "add", after: "P1", goal: "补充项", verify: "node extra.js 退出码 0", leaf: true }],
      }),
    ]);
    // 每个叶子的 executor 都报「新需求」→ 每次都要求 replan；第 2 次必须被上限挡住。
    executorText = (id) => "完成 " + id + "：发现新需求，还要补一项";

    const r = await run({ task: "重规划超限任务", type: "code" });
    eq("P1-B 超限: run partial（需要的修订被挡住）", r.status, "partial");
    eq("P1-B 超限: 只做了 1 次 replan", r.replans && r.replans.count, 1);
    eq("P1-B 超限: 只新增了 1 个叶子", r.plan.length, 2);
    eq("P1-B 超限: 叶子都完成了", r.plan.every((x) => x.status === "done"), true);
    eq("P1-B 超限: revisions 只有 1 条", r.revisions.length, 1);
    eq("P1-B 超限: planner 只调用 2 次（初始 + 1 次 replan，不无限重规划）", plannerPrompts.length, 2);
    eq("P1-B 超限: replanExhausted=true", r.replanExhausted, true);
    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    check(
      "P1-B 超限: warning 含 replan-limit",
      (persisted.warnings || []).some((w) => w.kind === "replan-limit"),
      JSON.stringify((persisted.warnings || []).map((w) => w.kind))
    );
    check("P1-B 超限: step 记录重规划超限", stepLabels(r).indexOf("重规划超限") >= 0, stepLabels(r).join(","));
    check(
      "P1-B 超限: 面板/工具能看到重规划计数",
      tool.output
        .render({}, r)
        .map((b) => b.text)
        .join("\n")
        .indexOf("已重规划 1 次") >= 0
    );
  }

  // ---------- 8) 集成：replan 调用预算耗尽 → run partial、不死循环 ----------

  {
    applyWith({ replan: { maxReplans: 3 }, budget: { maxCalls: 20 } });
    reset([
      JSON.stringify({
        leaf: false,
        children: [
          { title: "实现 A", goal: "实现 A", verify: "node a.js 退出码 0", leaf: true },
          { title: "实现 B", goal: "实现 B", verify: "node b.js 退出码 0", leaf: true },
        ],
      }),
    ]);
    executorText = (id) => "完成 " + id + "：发现新需求，还要补一项";
    // 重规划调用直接撞预算：宿主必须停止修订并按 partial 收口，而不是重试/死循环。
    plannerBudgetFail = (text) => /计划修订器/.test(text);

    const r = await run({ task: "重规划预算耗尽任务", type: "code" });
    eq("P1-B 重规划预算: run partial", r.status, "partial");
    eq("P1-B 重规划预算: 只尝试了 1 次 replan", r.replans && r.replans.count, 1);
    eq("P1-B 重规划预算: replanExhausted=true", r.replanExhausted, true);
    check("P1-B 重规划预算: 没有 run.error", !r.error, r.error || "");
    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    const kinds = (persisted.warnings || []).map((w) => w.kind);
    check("P1-B 重规划预算: warning 含 replan-budget", kinds.indexOf("replan-budget") >= 0, kinds.join(","));
    check(
      "P1-B 重规划预算: 预算耗尽按 execution-budget 收口",
      kinds.indexOf("execution-budget") >= 0,
      kinds.join(",")
    );
    check(
      "P1-B 重规划预算: 剩余叶子保留 pending（可 resume）",
      (persisted.plan || []).some((x) => x.status === "pending"),
      JSON.stringify((persisted.plan || []).map((x) => x.status))
    );
    check("P1-B 重规划预算: 未执行叶子不超过预算", (r.usage && r.usage.calls) <= 20, String(r.usage && r.usage.calls));
  }

  // ---------- 9) 集成：replan 新增 leaf:false 节点 → 惰性规划展开后执行 ----------

  {
    applyWith({ replan: { maxReplans: 3 } });
    reset([
      JSON.stringify({
        leaf: false,
        children: [{ title: "实现核心", goal: "实现核心", verify: "node core.js 退出码 0", leaf: true }],
      }),
      // replan 只给「还要做扩展」这个方向（leaf:false）——先规划下一层，再执行。
      JSON.stringify({
        action: "update",
        reason: "执行中发现还要扩展",
        changes: [
          {
            op: "add",
            after: "P1",
            title: "扩展功能",
            goal: "实现扩展功能",
            verify: "npm test exit 0",
            leaf: false,
          },
        ],
      }),
      // 惰性展开：把扩展功能拆成两个可执行叶子。
      JSON.stringify({
        leaf: false,
        children: [
          { title: "扩展 A", goal: "扩展 A", verify: "node ext-a.js 退出码 0", leaf: true },
          { title: "扩展 B", goal: "扩展 B", verify: "node ext-b.js 退出码 0", leaf: true },
        ],
      }),
      // 扩展 A 结束后的例行检查。
      JSON.stringify({ action: "keep", reason: "扩展计划仍成立" }),
    ]);
    executorText = (id) => (id === "P1" ? "完成 P1：发现新需求，还要做扩展" : "完成 " + id);

    const r = await run({ task: "惰性展开任务", type: "code" });
    eq("P1-B 惰性展开: run done", r.status, "done");
    eq("P1-B 惰性展开: 扩展节点被展开成 2 个叶子", r.plan.map((x) => x.id).join(","), "P1,P2.1,P2.2");
    eq("P1-B 惰性展开: 展开的叶子都执行", execCalls.join(","), "P1,P2.1,P2.2");
    eq("P1-B 惰性展开: 全部 done", r.plan.every((x) => x.status === "done"), true);
    check(
      "P1-B 惰性展开: planner 输入带已完成产物摘要",
      plannerPrompts.some((p) => p.indexOf("【已完成产物摘要（可能为空）】- P1 [done]") >= 0),
      (plannerPrompts[2] || "").slice(0, 300)
    );
    eq("P1-B 惰性展开: revisions 记录 1 次", r.revisions.length, 1);
    eq("P1-B 惰性展开: revision 的 add 是 leaf:false 方向", r.revisions[0] && r.revisions[0].changes[0].op, "add");
    eq("P1-B 惰性展开: planner 调用计入 usage.byRole", r.usage.byRole.planner, plannerPrompts.length);
  }

  // ---------- 10) 集成：replan 替换 / 删除 / 重排剩余节点（done 不动，被删的不执行） ----------

  {
    applyWith({ replan: { maxReplans: 3 } });
    reset([
      JSON.stringify({
        leaf: false,
        children: [
          { title: "实现一", goal: "实现一", verify: "node one.js 退出码 0", leaf: true },
          { title: "实现二", goal: "实现二", verify: "node two.js 退出码 0", leaf: true },
          { title: "实现三", goal: "实现三", verify: "node three.js 退出码 0", leaf: true },
        ],
      }),
      JSON.stringify({
        action: "update",
        reason: "执行中发现二要补验收、三不必要",
        changes: [
          { op: "replace", id: "P2", goal: "实现二（补断言）", verify: "node two-fixed.js 退出码 0" },
          { op: "move", id: "P3", before: "P2" },
          { op: "remove", id: "P3" },
        ],
      }),
      JSON.stringify({ action: "keep", reason: "修订后计划完整" }),
    ]);
    executorText = (id) => (id === "P1" ? "完成 P1：发现新需求，需要补验收" : "完成 " + id);

    const r = await run({ task: "替换删除任务", type: "code" });
    eq("P1-B 替换删除: run done", r.status, "done");
    eq("P1-B 替换删除: 只剩 2 个叶子", r.plan.map((x) => x.id).join(","), "P1,P2");
    eq("P1-B 替换删除: 被替换的目标生效", r.plan[1] && r.plan[1].goal, "实现二（补断言）");
    eq("P1-B 替换删除: 被删除的叶子没有执行", execCalls.join(","), "P1,P2");
    eq("P1-B 替换删除: revision 记录 3 个操作", (r.revisions[0] || {}).changes.length, 3);
    eq(
      "P1-B 替换删除: 操作类型齐全",
      (r.revisions[0] || {}).changes.map((x) => x.op).join(","),
      "replace,move,remove"
    );
    eq("P1-B 替换删除: done 叶子 P1 未被改动", r.plan[0] && r.plan[0].goal, "实现一");
  }

  // ---------- 11) 集成：replan 输出不可解析（含修复重试）→ 保持原计划继续执行 ----------

  {
    applyWith({ replan: { maxReplans: 3 } });
    reset([
      JSON.stringify({
        leaf: false,
        children: [
          { title: "实现一", goal: "实现一", verify: "node one.js 退出码 0", leaf: true },
          { title: "实现二", goal: "实现二", verify: "node two.js 退出码 0", leaf: true },
        ],
      }),
      "这不是 JSON",
      "仍然不是 JSON",
    ]);
    executorText = (id) => (id === "P1" ? "完成 P1：发现新需求，需要补充" : "完成 " + id);

    const r = await run({ task: "重规划解析失败任务", type: "code" });
    eq("P1-B 重规划解析失败: run done（保持原计划）", r.status, "done");
    eq("P1-B 重规划解析失败: planner 共 3 次（初始 + 重规划 + 修复重试）", plannerPrompts.length, 3);
    check(
      "P1-B 重规划解析失败: 第 3 次 prompt 用 replan 修复契约",
      (plannerPrompts[2] || "").indexOf('"action":"keep"') >= 0,
      (plannerPrompts[2] || "").slice(0, 120)
    );
    eq("P1-B 重规划解析失败: 不产生 revision", r.revisions.length, 0);
    eq("P1-B 重规划解析失败: 原计划照常执行", execCalls.join(","), "P1,P2");
    check("P1-B 重规划解析失败: 没有 run.error", !r.error, r.error || "");
    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    check(
      "P1-B 重规划解析失败: warning 含 replan-parse-error",
      (persisted.warnings || []).some((w) => w.kind === "replan-parse-error"),
      JSON.stringify((persisted.warnings || []).map((w) => w.kind))
    );
    check(
      "P1-B 重规划解析失败: step 记录重规划解析失败",
      stepLabels(r).some((l) => /^重规划解析失败 /.test(l)),
      stepLabels(r).join(",")
    );
  }

  // ---------- 12) 集成：replan 关闭（maxReplans=0）→ 不产生任何 checkpoint 调用 ----------

  {
    applyWith({ replan: { maxReplans: 0 } });
    reset([
      JSON.stringify({
        leaf: false,
        children: [
          { title: "实现 A", goal: "实现 A", verify: "node a.js 退出码 0", leaf: true },
          { title: "实现 B", goal: "实现 B", verify: "node b.js 退出码 0", leaf: true },
        ],
      }),
    ]);
    const r = await run({ task: "关闭重规划任务", type: "code" });
    eq("P1-B 关闭: run done", r.status, "done");
    eq("P1-B 关闭: planner 只调用 1 次", plannerPrompts.length, 1);
    eq("P1-B 关闭: revisions 为空", r.revisions.length, 0);
    eq("P1-B 关闭: replanExhausted 不置位（关闭不改变 run 结果）", r.replanExhausted, false);
  }
} finally {
  fs.rmSync(tempHome, { recursive: true, force: true });
}

const summary = failed ? failed + " 项失败" : "全部 " + passed + " 项通过";
console.log("\n" + summary);
process.exitCode = failed ? 1 : 0;
