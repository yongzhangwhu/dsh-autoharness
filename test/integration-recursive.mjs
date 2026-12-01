// 集成验收：用假的 subagents / agent / webServer 驱动 index.js 的 autoharness_run，
// 覆盖递归拆解、executeNode 串行、兄弟失败不阻塞、rollup→run.status、
// 执行预算耗尽、续跑跳过 done、旧格式迁移、syncPlanState 面板派生。
//
// 用法：node test/integration-recursive.mjs

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "ah-recursive-"));
fs.mkdirSync(path.join(tempHome, ".dsh"), { recursive: true });
process.env.USERPROFILE = tempHome;
process.env.HOME = tempHome;

// 预置一条旧格式 run，验证 resume 时自动迁移
const legacyRun = {
  runId: "run-legacy-1",
  task: "旧格式任务",
  type: "code",
  acceptance: "",
  status: "interrupted",
  phase: "executing",
  createdAt: Date.now() - 5000,
  steps: [],
  plan: [],
  phases: [
    {
      id: "P1",
      title: "旧阶段",
      goal: "旧阶段目标",
      verify: "旧阶段验收",
      status: "executing",
      increments: [
        { id: "P1-A1", goal: "已完成的增量", verify: "检查一", status: "done" },
        { id: "P1-A2", goal: "待做的增量", verify: "检查二", status: "pending" },
      ],
    },
  ],
};
const displayRun = {
  runId: "run-display-1",
  task: "展示 id 的旧 run",
  type: "code",
  acceptance: "",
  status: "interrupted",
  phase: "executing",
  current: "P1",
  createdAt: Date.now() - 4000,
  steps: [],
  plan: [{ id: "P1", goal: "展示目标", verify: "展示验收", status: "pending" }],
  phases: [
    {
      id: "P1",
      title: "展示阶段",
      goal: "展示目标",
      verify: "展示验收",
      leaf: true,
      status: "pending",
      increments: [{ id: "P1-A1", nodeId: "P1", goal: "展示目标", verify: "展示验收", status: "pending" }],
    },
  ],
  warnings: [{ kind: "leaf-cap", message: "展示用 warning" }],
};
fs.writeFileSync(
  path.join(tempHome, ".dsh", "autoharness-runs.json"),
  JSON.stringify([legacyRun, displayRun], null, 2),
  "utf8"
);

const mod = await import(new URL("../index.js", import.meta.url).href);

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
function ids(list) {
  return (list || []).map((x) => x.id).join(",");
}

// ---------- 假 DSH 环境 ----------
let plannerScript = [];
let plannerPrompts = [];
let execCalls = [];
let cwdCalls = [];
let verifyCalls = [];
let reflectCalls = [];
let runVerifyCalls = [];
// run 级整体验收的假 verifier 输出：默认通过；测试可改写以构造「只交部分产物」。
let runAcceptanceVerdict = () => "VERDICT: PASS\n- 整体验收逐项通过";
let verifierPass = () => true;
// 暂停用例：在第一次 executor 返回后触发宿主 pause 路由，验证下一个叶子不会开始。
let onExecutorDone = null;

function leafIdOf(text) {
  const m = /叶子节点[：:\s]*([A-Za-z0-9._\-]+)/.exec(text);
  return m ? m[1] : "?";
}

const subagents = {
  async startActivation(opts) {
    const role = opts.label;
    const text = (opts.prompt && opts.prompt[0] && opts.prompt[0].text) || "";
    cwdCalls.push(opts.cwd);
    if (role === "planner") {
      plannerPrompts.push(text);
      const out = plannerScript.shift();
      if (out == null) throw new Error("unexpected planner call");
      const value = typeof out === "function" ? out(text) : out;
      return { result: Promise.resolve({ output: value }) };
    }
    if (role === "executor") {
      const id = leafIdOf(text);
      execCalls.push(id);
      if (typeof onExecutorDone === "function") {
        const hook = onExecutorDone;
        onExecutorDone = null;
        await hook(id);
      }
      return { result: Promise.resolve({ output: "完成 " + id }) };
    }
    if (role === "verifier") {
      const id = leafIdOf(text);
      verifyCalls.push(id);
      const ok = verifierPass(id);
      return {
        result: Promise.resolve({
          output: "VERDICT: " + (ok ? "PASS" : "FAIL") + "\n- 逐项检查\nMAIN_EXIT: 0",
        }),
      };
    }
    if (role === "reflector") {
      const id = leafIdOf(text);
      reflectCalls.push(id);
      return { result: Promise.resolve({ output: "修复 " + id }) };
    }
    if (role === "run-verifier") {
      runVerifyCalls.push(text);
      const value = typeof runAcceptanceVerdict === "function" ? runAcceptanceVerdict(text) : runAcceptanceVerdict;
      return { result: Promise.resolve({ output: value }) };
    }
    throw new Error("unknown role: " + role);
  },
};

const routes = new Map();
const webServer = {
  register(route) {
    if (routes.has(route.path)) throw new Error("duplicate route " + route.path);
    routes.set(route.path, route);
  },
};

let tool = null;
const systemSections = [];
const systemPrompt = { section(def) { systemSections.push(def); } };

const ctx = {
  get(name) {
    if (name === "webServer") return webServer;
    if (name === "subagents") return subagents;
    if (name === "systemPrompt") return systemPrompt;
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

// 本文件覆盖既有行为（递归 / 预算 / 续跑 / 暂停）：关闭 K5 自动续跑、沿用默认
// run 调用上限，让每个用例仍只跑一轮；K5 / C1 配额等新行为在 self-iteration.mjs 里测。
mod.apply(ctx, { autoResume: { maxRounds: 0 }, replan: { maxReplans: 0 } });

check("注册了 autoharness_run 工具", !!tool);
check(
  "系统提示词已改为递归版",
  systemSections.some(
    (s) =>
      s.name === "dsh-autoharness/guide" &&
      s.text.indexOf("递归拆解") >= 0 &&
      s.text.indexOf("两层拆解") < 0 &&
      s.text.indexOf('"leaf": false') >= 0
  )
);

async function run(args) {
  return tool.execute(args, { agent: { id: "session-test" }, signal: undefined });
}

function routeGet(routePath, url) {
  const route = routes.get(routePath);
  if (!route) throw new Error("route not registered: " + routePath);
  return new Promise((resolve) => {
    let status = 200;
    let body = "";
    const res = {
      writeHead(s) { status = s; },
      end(chunk) { if (chunk) body += chunk; resolve({ status, body }); },
    };
    route.handler({ url, method: "GET", on() {} }, res);
  });
}

function routePost(routePath, payload) {
  const route = routes.get(routePath);
  if (!route) throw new Error("route not registered: " + routePath);
  return new Promise((resolve) => {
    let status = 200;
    let body = "";
    const listeners = {};
    const res = {
      writeHead(s) { status = s; },
      end(chunk) { if (chunk) body += chunk; resolve({ status, body }); },
    };
    route.handler({ url: routePath, method: "POST", on(ev, cb) { listeners[ev] = cb; } }, res);
    if (listeners.data) listeners.data(Buffer.from(JSON.stringify(payload)));
    if (listeners.end) listeners.end();
  });
}

try {
  // 列表接口：currentDisplay 用面板展示 id，warningCount 透出
  const initialList = JSON.parse((await routeGet("/autoharness/api/v1/runs", "/autoharness/api/v1/runs")).body);
  const displayRow = (initialList.runs || []).find((x) => x.runId === "run-display-1");
  eq("列表: currentDisplay 用展示 id", displayRow && displayRow.currentDisplay, "P1-A1");
  eq("列表: warningCount 透出", displayRow && displayRow.warningCount, 1);

// ---------- 场景 1：递归拆解 + 叶子执行 + id 结构 ----------
{
  plannerScript = [
    JSON.stringify({
      leaf: false,
      children: [
        { title: "P1 阶段", goal: "g1", verify: "v1", leaf: false },
        { title: "P2 阶段", goal: "g2", verify: "v2", leaf: true },
      ],
    }),
    JSON.stringify({
      leaf: false,
      children: [
        { title: "P1.1 叶子", goal: "g11", verify: "v11", leaf: true },
        { title: "P1.2 子分支", goal: "g12", verify: "v12", leaf: false },
      ],
    }),
    JSON.stringify({ leaf: true, goal: "完成 P1.2", verify: "v12-check" }),
  ];
  plannerPrompts = [];
  execCalls = [];
  verifyCalls = [];
  reflectCalls = [];
  verifierPass = () => true;

  const r = await run({ task: "递归任务一", type: "code", acceptance: "整体验收" });
  eq("场景1: planner 调用 3 次", plannerPrompts.length, 3);
  check("场景1: 第一次 prompt 是整体任务", plannerPrompts[0].indexOf("递归任务一") >= 0);
  check("场景1: 后续 prompt 带当前节点 id", plannerPrompts[1].indexOf("P1") >= 0);
  check("场景1: planner prompt 带叶子估算上限", plannerPrompts[0].indexOf("规划期粗上限 27") >= 0, "prompt 缺少 maxLeaves");
  eq("场景1: status done", r.status, "done");
  eq("场景1: 顶层 phases 2 个", r.phases.length, 2);
  eq("场景1: 嵌套 children 结构", ids(r.phases[0].children), "P1.1,P1.2");
  eq("场景1: 深层节点被拆成叶子", r.phases[0].children[1].leaf, true);
  eq("场景1: 叶子 id 路径式且唯一", ids(r.plan), "P1.1,P1.2,P2");
  eq("场景1: 三个叶子各执行一次", execCalls.join(","), "P1.1,P1.2,P2");
  eq("场景1: 三个叶子各验证一次", verifyCalls.join(","), "P1.1,P1.2,P2");
  eq("场景1: 阶段 increments 派生自叶子", ids(r.phases[0].increments), "P1.1,P1.2");
  eq("场景1: 阶段状态上卷 done", r.phases[0].status, "done");
  eq("场景1: 所有计划项 done", r.plan.every((x) => x.status === "done"), true);
  check("场景1: steps 有递归拆解记录", r.steps.some((s) => s.agent === "planner" && s.label.indexOf("拆解 P1") >= 0));

  // 顶层叶子阶段在面板视图里只给一个独立 id 的 child，不重复渲染自己
  const leafPhase = r.phases[1];
  eq("场景1: 叶子阶段 panel child 数", leafPhase.increments.length, 1);
  check("场景1: 叶子阶段 panel child id 不重复", leafPhase.increments[0].id !== leafPhase.id, leafPhase.increments[0].id);
  eq("场景1: 叶子阶段 panel child nodeId", leafPhase.increments[0].nodeId, "P2");

  // syncPlanState 落盘视图：/state 里的 phases/plan 都是派生视图
  const persisted = JSON.parse((await routeGet("/autoharness/api/state", "/autoharness/api/state?run=" + r.runId)).body);
  eq("场景1: /state 返回 tree", !!persisted.tree, true);
  eq("场景1: /state phases 为面板视图", ids(persisted.phases[0].increments), "P1.1,P1.2");
  eq("场景1: /state plan 为叶子扁平视图", ids(persisted.plan), "P1.1,P1.2,P2");
  eq("场景1: /state phases 保留树结构", ids(persisted.phases[0].children), "P1.1,P1.2");
}

// ---------- 场景 2：失败分支不阻塞兄弟 + 状态上卷 partial/fail ----------
{
  plannerScript = [
    JSON.stringify({
      leaf: false,
      children: [
        { title: "会失败", goal: "g1", verify: "v1", leaf: true },
        { title: "会成功", goal: "g2", verify: "v2", leaf: true },
      ],
    }),
  ];
  execCalls = [];
  verifyCalls = [];
  reflectCalls = [];
  verifierPass = (id) => id !== "P1";

  const r = await run({ task: "失败上卷任务", type: "code" });
  eq("场景2: 运行状态 partial", r.status, "partial");
  eq("场景2: 失败阶段 fail", r.phases[0].status, "fail");
  eq("场景2: 成功阶段 done", r.phases[1].status, "done");
  eq("场景2: 失败叶子重试 3 次", verifyCalls.filter((x) => x === "P1").length, 3);
  eq("场景2: 失败叶子反思 2 次", reflectCalls.filter((x) => x === "P1").length, 2);
  eq("场景2: 兄弟分支照常执行", execCalls.filter((x) => x === "P2").length, 1);
  check("场景2: steps 有放弃记录", r.steps.some((s) => s.label === "放弃 P1"));
  check("场景2: 没有把整棵树标 done", r.plan.filter((x) => x.status === "done").length === 1);
}

// ---------- 场景 3：resume 跳过 done 叶子，只重跑失败叶子 ----------
{
  plannerScript = [
    JSON.stringify({
      leaf: false,
      children: [
        { title: "第一次就过", goal: "g1", verify: "v1", leaf: true },
        { title: "第二次才过", goal: "g2", verify: "v2", leaf: true },
      ],
    }),
  ];
  execCalls = [];
  verifyCalls = [];
  reflectCalls = [];
  verifierPass = (id) => id === "P1";
  const first = await run({ task: "续跑任务", type: "code" });
  eq("场景3: 首轮 partial", first.status, "partial");
  const firstExec = execCalls.slice();
  const plannerCallsFirst = plannerPrompts.length;

  plannerScript = [];
  verifierPass = () => true;
  globalThis["__dsh_autoharness_store__"].runs.get(first.runId).cwd = "E:\\tmp\\ah-proj";
  const cwdStart = cwdCalls.length;
  const second = await run({ resume: first.runId });
  eq("场景3: 续跑沿用 run.cwd", cwdCalls.slice(cwdStart).length > 0 && cwdCalls.slice(cwdStart).every((c) => c === "E:\\tmp\\ah-proj"), true);
  eq("场景3: 续跑后 done", second.status, "done");
  eq("场景3: 续跑不再规划", plannerPrompts.length, plannerCallsFirst);
  eq("场景3: 续跑跳过已完成叶子", execCalls.filter((x) => x === "P1").length, 1);
  eq("场景3: 续跑只重跑失败叶子", execCalls.filter((x) => x === "P2").length, 4);
  check("场景3: 首轮确实执行过两个叶子", firstExec.includes("P1") && firstExec.includes("P2"));
  eq("场景3: 续跑后所有计划项 done", second.plan.every((x) => x.status === "done"), true);
}

// ---------- 场景 4：旧格式 run 自动迁移后续跑 ----------
{
  plannerScript = [];
  plannerPrompts = [];
  execCalls = [];
  verifyCalls = [];
  reflectCalls = [];
  verifierPass = () => true;
  const r = await run({ resume: "run-legacy-1" });
  eq("场景4: 迁移不重新调 planner", plannerPrompts.length, 0);
  eq("场景4: 旧 done 增量被跳过", execCalls.includes("P1-A1"), false);
  eq("场景4: 旧 pending 增量被执行", execCalls.filter((x) => x === "P1-A2").length, 1);
  eq("场景4: 旧阶段迁移成分支", r.phases[0].leaf, false);
  eq("场景4: 旧增量 id 保留", ids(r.phases[0].children), "P1-A1,P1-A2");
  eq("场景4: 迁移后阶段 done", r.phases[0].status, "done");
  eq("场景4: 迁移后 run done", r.status, "done");
  check("场景4: steps 记录了迁移", r.steps.some((s) => s.label === "迁移旧计划"));
  eq("场景4: 迁移后 plan 两项", ids(r.plan), "P1-A1,P1-A2");
}

// ---------- 场景 5：全失败 → 节点 fail、run 级仍按 partial 收口（M2 口径） ----------
{
  plannerScript = [
    JSON.stringify({
      leaf: false,
      children: [
        { title: "必败一", goal: "g1", verify: "v1", leaf: true },
        { title: "必败二", goal: "g2", verify: "v2", leaf: true },
      ],
    }),
  ];
  plannerPrompts = [];
  execCalls = [];
  verifyCalls = [];
  reflectCalls = [];
  verifierPass = () => false;
  const r = await run({ task: "全失败任务", type: "code" });
  eq("场景5: 两个阶段都 fail", r.phases.map((p) => p.status).join(","), "fail,fail");
  eq("场景5: run 级收紧为 partial", r.status, "partial");
  eq("场景5: 计划项都 fail", r.plan.every((x) => x.status === "fail"), true);
  const persisted = JSON.parse((await routeGet("/autoharness/api/state", "/autoharness/api/state?run=" + r.runId)).body);
  eq("场景5: 树根上卷为 fail", persisted.tree.status, "fail");
}

// ---------- 场景 6a：规划超叶子上限 → 本轮不执行、resume 后完成 ----------
{
  const fifty = {
    leaf: false,
    children: Array.from({ length: 50 }, (_, i) => ({
      title: "叶子 " + (i + 1),
      goal: "目标 " + (i + 1),
      verify: "验收 " + (i + 1),
      leaf: true,
    })),
  };
  plannerScript = [JSON.stringify(fifty)];
  plannerPrompts = [];
  execCalls = [];
  verifyCalls = [];
  reflectCalls = [];
  verifierPass = () => true;
  const r = await run({ task: "叶子超限任务", type: "code" });
  eq("场景6a: run 状态 partial", r.status, "partial");
  eq("场景6a: 50 个叶子全部保留", r.plan.length, 50);
  eq("场景6a: 本轮实际执行不超过动态上限", execCalls.length, 44);
  eq("场景6a: 超限叶子保持 pending", r.plan.filter((x) => x.status === "pending").length, 6);
  check("场景6a: 工具返回 warningCount", r.warningCount >= 1, "warningCount=" + r.warningCount);
  check("场景6a: steps 记录跳过超限叶子", r.steps.some((s) => s.label === "跳过超限叶子"));
  const persisted = JSON.parse((await routeGet("/autoharness/api/state", "/autoharness/api/state?run=" + r.runId)).body);
  eq("场景6a: 最终上限按规划调用数重算", persisted.finalLeafCap, 44);
  const treeLeaves = [];
  (function walk(n) { if (!n) return; if (n.leaf || !(n.children || []).length) treeLeaves.push(n); else n.children.forEach(walk); })(persisted.tree);
  const overCapLeaves = treeLeaves.filter((leaf) => leaf.overCap);
  eq("场景6a: 超限叶子带 overCap 标记", overCapLeaves.length, 6);
  eq("场景6a: 超限叶子都还是 pending", overCapLeaves.every((leaf) => leaf.status === "pending"), true);
  const kinds = (persisted.warnings || []).map((w) => w.kind);
  check("场景6a: warnings 含 leaf-cap", kinds.indexOf("leaf-cap") >= 0, kinds.join(","));
  check("场景6a: warnings 含 leaf-cap-skipped", kinds.indexOf("leaf-cap-skipped") >= 0, kinds.join(","));

  // resume：新预算清除 overCap，不重新规划，执行剩下 6 个 pending 叶子
  plannerScript = [];
  plannerPrompts = [];
  execCalls = [];
  verifyCalls = [];
  reflectCalls = [];
  verifierPass = () => true;
  const resumed = await run({ resume: r.runId });
  eq("场景6a: resume 不重新规划", plannerPrompts.length, 0);
  eq("场景6a: resume 后完成", resumed.status, "done");
  eq("场景6a: resume 执行剩余 6 个叶子", execCalls.length, 6);
  eq("场景6a: resume 后所有叶子 done", resumed.plan.every((x) => x.status === "done"), true);
}

// ---------- 场景 6b：执行预算耗尽 → 剩余叶子 pending、run partial、warning（不是 error） ----------
{
  const twelve = {
    leaf: false,
    children: Array.from({ length: 12 }, (_, i) => ({
      title: "必败叶子 " + (i + 1),
      goal: "必败目标 " + (i + 1),
      verify: "必败验收 " + (i + 1),
      leaf: true,
    })),
  };
  plannerScript = [JSON.stringify(twelve)];
  plannerPrompts = [];
  execCalls = [];
  verifyCalls = [];
  reflectCalls = [];
  verifierPass = () => false;
  const r = await run({ task: "执行预算耗尽任务", type: "code" });
  check("场景6b: 预算耗尽不把 run 标 error", !r.error, r.error || "");
  eq("场景6b: run 状态 partial", r.status, "partial");
  eq("场景6b: 叶子全部保留", r.plan.length, 12);
  check("场景6b: 未跑完的叶子保留为 pending", r.plan.some((x) => x.status === "pending"), "");
  check("场景6b: steps 记录预算耗尽", r.steps.some((s) => s.label === "执行预算耗尽"));
  const persisted = JSON.parse((await routeGet("/autoharness/api/state", "/autoharness/api/state?run=" + r.runId)).body);
  const kinds = (persisted.warnings || []).map((w) => w.kind);
  check("场景6b: warnings 含 execution-budget", kinds.indexOf("execution-budget") >= 0, kinds.join(","));
  eq("场景6b: 树根状态 partial", persisted.tree.status, "partial");
}

// ---------- 场景 6c：动态上限放宽，28 叶一次跑完（不需要额外 resume） ----------
{
  const twentyEight = {
    leaf: false,
    children: Array.from({ length: 28 }, (_, i) => ({
      title: "叶子 " + (i + 1),
      goal: "目标 " + (i + 1),
      verify: "验收 " + (i + 1),
      leaf: true,
    })),
  };
  plannerScript = [JSON.stringify(twentyEight)];
  plannerPrompts = [];
  execCalls = [];
  verifyCalls = [];
  reflectCalls = [];
  verifierPass = () => true;
  const r = await run({ task: "28 叶一次跑完", type: "code" });
  eq("场景6c: 28 叶一次跑完", r.status, "done");
  eq("场景6c: 28 个叶子全部执行", execCalls.length, 28);
  eq("场景6c: 28 个叶子全部 done", r.plan.every((x) => x.status === "done"), true);
  const persisted = JSON.parse((await routeGet("/autoharness/api/state", "/autoharness/api/state?run=" + r.runId)).body);
  eq("场景6c: 动态上限按 1 次规划重算", persisted.finalLeafCap, 44);
  const kinds = (persisted.warnings || []).map((w) => w.kind);
  check("场景6c: 动态上限内不产生 leaf-cap 告警", kinds.indexOf("leaf-cap") < 0, kinds.join(","));
}

// ---------- 场景 6d：超限 + 预算耗尽同时出现，pending 不重复计数；超限 step 只列前 10 个 ----------
{
  const split = JSON.stringify({
    leaf: false,
    children: [
      { title: "L", goal: "L 目标", leaf: false },
      { title: "R", goal: "R 目标", leaf: false },
    ],
  });
  const fifty = {
    leaf: false,
    children: Array.from({ length: 50 }, (_, i) => ({
      title: "混合叶子 " + (i + 1),
      goal: "混合目标 " + (i + 1),
      verify: "混合验收 " + (i + 1),
      leaf: true,
    })),
  };
  // 10 次二分下钻 + 第 11 次返回 50 叶：动态 cap = floor((90 - 11) / 2) = 39
  plannerScript = Array.from({ length: 10 }, () => split).concat([JSON.stringify(fifty)]);
  plannerPrompts = [];
  execCalls = [];
  verifyCalls = [];
  reflectCalls = [];
  verifierPass = () => false;
  const r = await run({ task: "超限与预算同时耗尽", type: "code" });
  eq("场景6d: run 状态 partial", r.status, "partial");
  const persisted = JSON.parse((await routeGet("/autoharness/api/state", "/autoharness/api/state?run=" + r.runId)).body);
  eq("场景6d: 规划调用数", persisted.tree.planCalls, 11);
  eq("场景6d: 动态上限", persisted.finalLeafCap, 39);
  const treeLeaves = [];
  (function walk(n) { if (!n) return; if (n.leaf || !(n.children || []).length) treeLeaves.push(n); else n.children.forEach(walk); })(persisted.tree);
  const overCapLeaves = treeLeaves.filter((leaf) => leaf.overCap);
  check("场景6d: 超限叶子超过 10 个", overCapLeaves.length > 10, "overCap=" + overCapLeaves.length);
  const budgetWarning = (persisted.warnings || []).find((w) => w.kind === "execution-budget");
  check("场景6d: 有 execution-budget 告警", !!budgetWarning);
  const pendingLeaves = treeLeaves.filter((leaf) => leaf.status === "pending");
  if (budgetWarning) {
    eq("场景6d: 预算 pending 排除 overCap", budgetWarning.pendingLeaves, pendingLeaves.length - overCapLeaves.length);
    eq("场景6d: 预算告警单列 overCap", budgetWarning.overCapLeaves, overCapLeaves.length);
    check("场景6d: 两类 pending 不重复计数", budgetWarning.pendingLeaves + budgetWarning.overCapLeaves === pendingLeaves.length, JSON.stringify(budgetWarning));
  }
  const skipStep = r.steps.find((s) => s.label === "跳过超限叶子");
  check("场景6d: 超限 step 只列前 10 个", !!skipStep && skipStep.detail.indexOf("共 " + overCapLeaves.length + " 个") >= 0, skipStep ? skipStep.detail : "缺少 step");
  const skipWarning = (persisted.warnings || []).find((w) => w.kind === "leaf-cap-skipped");
  check("场景6d: 超限 warning 只存前 10 个 id", !!skipWarning && skipWarning.skippedLeaves.length === 10, skipWarning ? String(skipWarning.skippedLeaves.length) : "缺少 warning");
}

// ---------- 场景 7：规划中途失败 → split 已落盘（半棵树可见、planningComplete=false） ----------
{
  plannerScript = [
    JSON.stringify({
      leaf: false,
      children: [{ title: "半棵树", goal: "半棵树目标", verify: "半棵树验收", leaf: false }],
    }),
    () => { throw new Error("planner boom"); },
  ];
  plannerPrompts = [];
  execCalls = [];
  verifyCalls = [];
  reflectCalls = [];
  verifierPass = () => true;
  const r = await run({ task: "规划中断任务", type: "code" });
  check("场景7: 规划失败时 run 为 error", r.status === "error" && /planner boom/.test(r.error), r.error || "");
  const persisted = JSON.parse((await routeGet("/autoharness/api/state", "/autoharness/api/state?run=" + r.runId)).body);
  eq("场景7: split 后的半棵树已落盘", persisted.tree && persisted.tree.children.length, 1);
  eq("场景7: 半棵树子节点 id", persisted.tree.children[0].id, "P1");
  eq("场景7: planningComplete 仍为 false", persisted.planningComplete, false);

  // 半棵树 resume：丢弃半成品重新规划，然后正常完成
  plannerScript = [
    JSON.stringify({
      leaf: false,
      children: [
        { title: "重规划 A", goal: "重规划 A 目标", verify: "检查 A", leaf: true },
        { title: "重规划 B", goal: "重规划 B 目标", verify: "检查 B", leaf: true },
      ],
    }),
  ];
  plannerPrompts = [];
  execCalls = [];
  verifyCalls = [];
  reflectCalls = [];
  verifierPass = () => true;
  const resumed = await run({ resume: r.runId });
  eq("场景7: resume 会重新规划半棵树", plannerPrompts.length, 1);
  eq("场景7: 重规划后完成", resumed.status, "done");
  eq("场景7: 重规划后两个叶子都执行", resumed.plan.length, 2);
  eq("场景7: 重规划后叶子 done", resumed.plan.every((x) => x.status === "done"), true);
}

// ---------- 场景 8：暂停在叶子边界生效 → resume 从未完成叶子继续 ----------
{
  plannerScript = [
    JSON.stringify({
      leaf: false,
      children: [
        { title: "暂停前叶子", goal: "g1", verify: "v1", leaf: true },
        { title: "暂停后叶子", goal: "g2", verify: "v2", leaf: true },
      ],
    }),
  ];
  plannerPrompts = [];
  execCalls = [];
  verifyCalls = [];
  reflectCalls = [];
  verifierPass = () => true;
  let pauseHttp = null;
  onExecutorDone = async (id) => {
    if (id !== "P1") return;
    const persisted = JSON.parse(fs.readFileSync(path.join(tempHome, ".dsh", "autoharness-runs.json"), "utf8"));
    const latest = persisted[persisted.length - 1];
    pauseHttp = await routePost("/autoharness/api/pause", { runId: latest.runId });
  };

  const r = await run({ task: "暂停语义任务", type: "code" });
  eq("场景8: 暂停后 run 状态为 paused", r.status, "paused");
  check("场景8: 暂停不是 error", !r.error, r.error || "");
  eq("场景8: 暂停后下一个叶子没有开始", execCalls.join(","), "P1");
  eq("场景8: 已完成的叶子保留 done", r.plan[0].status, "done");
  eq("场景8: 未开始的叶子退回 pending", r.plan[1].status, "pending");
  check("场景8: steps 记录暂停", r.steps.some((s) => s.label === "暂停"));
  check("场景8: pause 路由只置位（叶子边界生效）",
    !!pauseHttp && pauseHttp.status === 200 && JSON.parse(pauseHttp.body).immediate === false,
    pauseHttp ? pauseHttp.body : "没有调 pause");
  onExecutorDone = null;

  const pausedState = JSON.parse((await routeGet("/autoharness/api/state", "/autoharness/api/state?run=" + r.runId)).body);
  eq("场景8: 落盘状态 paused", pausedState.status, "paused");
  eq("场景8: 落盘 phase paused", pausedState.phase, "paused");
  eq("场景8: 清掉 pauseRequested", pausedState.pauseRequested, false);
  eq("场景8: 清空 current", pausedState.current, null);
  eq("场景8: 树根上卷为 partial", pausedState.tree.status, "partial");

  // resume：不重新规划，只跑剩下那个 pending 叶子。
  plannerScript = [];
  plannerPrompts = [];
  execCalls = [];
  verifyCalls = [];
  reflectCalls = [];
  verifierPass = () => true;
  const resumed = await run({ resume: r.runId });
  eq("场景8: resume 后 done", resumed.status, "done");
  eq("场景8: resume 不重新规划", plannerPrompts.length, 0);
  eq("场景8: resume 只执行剩余叶子", execCalls.join(","), "P2");
  eq("场景8: resume 后所有叶子 done", resumed.plan.every((x) => x.status === "done"), true);
}

} finally {
  fs.rmSync(tempHome, { recursive: true, force: true });
}
const summary = failed ? failed + " 项失败" : "全部 " + passed + " 项通过";
console.log("\n" + summary);
process.exitCode = failed ? 1 : 0;
