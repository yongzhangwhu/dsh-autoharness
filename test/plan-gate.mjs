// B2 / B5 验收：解析失败可见 + 深度弱契约 + 占位叶子重拆 / 契约不足；
// P2 验收：规划入口的交付物拆分校验（多交付物 + 单叶子 → 清单 → 重拆 / 契约不足）；
// P3 验收：计划质量评分（四维加权 0-1）+ 阈值门禁（低分重拆 / 仍低 → 质量不足、本轮不执行）。
//
// 用法：node test/plan-gate.mjs
//
// 纯逻辑（parseNodePlanResult / 占位符 / 弱契约 / planTree 事件 / plan gate）
// 用脚本化 spawn 直接断言；宿主行为用假的 subagents / webServer 驱动
// autoharness_run，不启动 DSH、不调真实模型。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "ah-plan-gate-"));
fs.mkdirSync(path.join(tempHome, ".dsh"), { recursive: true });
process.env.USERPROFILE = tempHome;
process.env.HOME = tempHome;
fs.writeFileSync(path.join(tempHome, ".dsh", "autoharness-runs.json"), "[]", "utf8");

const STORE_KEY = "__dsh_autoharness_store__";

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
  parseNodePlanResult,
  hasExecutableHint,
  isWeakContractLeaf,
  isPlaceholderText,
  planTree,
  flattenLeaves,
} = await import(new URL("../lib/plan-tree.mjs", import.meta.url).href);
const { deliverableCoveredBy } = await import(new URL("../lib/decomposition.mjs", import.meta.url).href);

// ---------- 1) parseNodePlanResult：解析失败带 reason: parse-error ----------

{
  const garbage = parseNodePlanResult("我觉得不用拆了");
  eq("B2 解析: 非 JSON → ok=false", garbage.ok, false);
  eq("B2 解析: 非 JSON → reason=parse-error", garbage.reason, "parse-error");
  eq("B2 解析: 非 JSON → detail=no-json", garbage.detail, "no-json");
  eq("B2 解析: 解析失败时 plan=null", garbage.plan, null);

  const empty = parseNodePlanResult("   ");
  eq("B2 解析: 空输出 → parse-error", empty.reason, "parse-error");
  eq("B2 解析: 空输出 → detail=empty-output", empty.detail, "empty-output");

  const badShape = parseNodePlanResult('{"foo": 1}');
  eq("B2 解析: 无有效字段 → parse-error", badShape.reason, "parse-error");
  eq("B2 解析: 无有效字段 → detail=invalid-shape", badShape.detail, "invalid-shape");

  const good = parseNodePlanResult('{"leaf":true,"goal":"实现 double","verify":"node test.js 退出码 0"}');
  eq("B2 解析: 合法输出 → ok=true", good.ok, true);
  eq("B2 解析: 合法输出 reason=null", good.reason, null);
  eq("B2 解析: 合法输出保留 goal", good.plan && good.plan.goal, "实现 double");
}

// ---------- 2) 占位符 / 弱契约判定 ----------

check("B5 占位: 省略号", isPlaceholderText("..."));
check("B5 占位: 全角省略号", isPlaceholderText("……"));
check("B5 占位: 空串", isPlaceholderText(""));
check("B5 占位: 「占位」", isPlaceholderText("占位"));
check("B5 占位: 「占位符」", isPlaceholderText("占位符"));
check("B5 占位: placeholder", isPlaceholderText("placeholder"));
check("B5 占位: 「完成」", isPlaceholderText("完成"));
check("B5 占位: 具体 goal 不算占位", !isPlaceholderText("实现 double 函数并写单测"));

check("B5 可执行: node 命令", hasExecutableHint("node test.js 退出码 0"));
check("B5 可执行: 文件路径", hasExecutableHint("docs/onboarding.md 文件存在"));
check("B5 可执行: 断言", hasExecutableHint("断言 3 个场景全部通过"));
check("B5 可执行: 空泛「完成 XX」不算", !hasExecutableHint("完成 XX"));
check("B5 可执行: 空串不算", !hasExecutableHint(""));

check("B5 弱契约: verify 为空 → weak", isWeakContractLeaf("实现登录", ""));
check("B5 弱契约: verify 空泛 → weak", isWeakContractLeaf("实现登录", "完成登录"));
check("B5 弱契约: verify 有命令 → 不 weak", !isWeakContractLeaf("实现登录", "node test/login.test.js 退出码 0"));
check("B5 弱契约: goal 占位 → weak", isWeakContractLeaf("...", "node test.js"));

// ---------- 3) planTree：连续非法 JSON → 重试阶梯 → 终止规划（不降级执行） ----------

{
  const events = [];
  let calls = 0;
  const spawn = async () => {
    calls++;
    return "这不是 JSON，只是一段解释";
  };
  const root = await planTree({
    task: "解析失败任务",
    type: "code",
    acceptance: "",
    spawn,
    maxDepth: 5,
    planBudget: 10,
    onStep: (e) => events.push(e),
  });
  eq("P1-A planTree: 初始 + 修复 + 极简共 3 次 planner 调用", calls, 3);
  eq("P1-A planTree: 终止规划标记", !!root.planningFailed, true);
  eq("P1-A planTree: planningFailed.reason=parse-error", root.planningFailed && root.planningFailed.reason, "parse-error");
  eq("P1-A planTree: planningFailed.attempts=3", root.planningFailed && root.planningFailed.attempts, 3);
  const retries = events.filter((e) => e.event === "parse-retry");
  eq("P1-A planTree: 发出 2 次 parse-retry 事件", retries.length, 2);
  eq("P1-A planTree: 第一次重试是 repair-json", retries[0] && retries[0].strategy, "repair-json");
  eq("P1-A planTree: 第二次重试是 minimal-prompt", retries[1] && retries[1].strategy, "minimal-prompt");
  const ev = events.filter((e) => e.event === "parse-error");
  eq("P1-A planTree: 只发一次 fatal parse-error 事件", ev.length, 1);
  eq("P1-A planTree: 事件 reason=parse-error", ev[0] && ev[0].reason, "parse-error");
  eq("P1-A planTree: 事件带 detail", ev[0] && ev[0].detail, "no-json");
  eq("P1-A planTree: 事件节点 id", ev[0] && ev[0].node.id, "root");
  eq("P1-A planTree: 事件标 fatal", ev[0] && ev[0].fatal, true);
  eq("P1-A planTree: 事件带尝试次数 3", ev[0] && ev[0].attempts, 3);
}

// ---------- 3b) planTree：第 2 次（修复 JSON）就成功 → 正常采用 ----------

{
  const events = [];
  let calls = 0;
  const outputs = [
    "我想了想，这个任务不用拆。",
    JSON.stringify({ leaf: true, goal: "写实现", verify: "node test.js 退出码 0" }),
  ];
  const spawn = async () => {
    const out = outputs[Math.min(calls, outputs.length - 1)];
    calls++;
    return out;
  };
  const root = await planTree({
    task: "修复成功任务",
    type: "code",
    acceptance: "",
    spawn,
    maxDepth: 5,
    planBudget: 10,
    onStep: (e) => events.push(e),
  });
  const leaves = flattenLeaves(root);
  eq("P1-A 修复成功: 共 2 次 planner 调用", calls, 2);
  eq("P1-A 修复成功: 没有终止规划", !!root.planningFailed, false);
  eq("P1-A 修复成功: 只产生一个叶子", leaves.length, 1);
  eq("P1-A 修复成功: 采用修复后的 goal", leaves[0].goal, "写实现");
  eq("P1-A 修复成功: 不带 degraded 标记", leaves[0].degraded, "");
  eq("P1-A 修复成功: 发出 parse-repaired 事件", events.filter((e) => e.event === "parse-repaired").length, 1);
}

// ---------- 3c) planTree：极简提示那次才成功 → 仍然采用 ----------

{
  let calls = 0;
  const outputs = [
    "第一段解释",
    "还是解释",
    JSON.stringify({ leaf: true, goal: "写实现", verify: "node test.js 退出码 0" }),
  ];
  const spawn = async () => outputs[Math.min(calls++, outputs.length - 1)];
  const root = await planTree({
    task: "极简提示成功任务",
    type: "code",
    acceptance: "",
    spawn,
    maxDepth: 5,
    planBudget: 10,
  });
  eq("P1-A 极简成功: 共 3 次 planner 调用", calls, 3);
  eq("P1-A 极简成功: 不终止规划", !!root.planningFailed, false);
  eq("P1-A 极简成功: 叶子 goal 来自第 3 次输出", flattenLeaves(root)[0].goal, "写实现");
}

// ---------- 4) planTree：深度到限 + 空泛契约 → weakContract 事件 ----------

{
  const outputs = [
    JSON.stringify({
      leaf: false,
      children: [{ title: "第一层", goal: "拆第一层", verify: "后续", leaf: false }],
    }),
    JSON.stringify({
      leaf: false,
      children: [{ title: "更细", goal: "继续拆", leaf: false }],
    }),
  ];
  let call = 0;
  const events = [];
  const spawn = async () => outputs[Math.min(call++, outputs.length - 1)];
  const root = await planTree({
    task: "弱契约任务",
    type: "code",
    acceptance: "",
    spawn,
    maxDepth: 2,
    planBudget: 10,
    onStep: (e) => events.push(e),
  });
  const leaves = flattenLeaves(root);
  eq("B5 planTree: 深度到限只剩一个叶子", leaves.length, 1);
  eq("B5 planTree: 叶子标 weakContract", leaves[0].weakContract, true);
  eq("B5 planTree: 叶子仍补默认 verify", typeof leaves[0].verify === "string" && leaves[0].verify.length > 0, true);
  const weak = events.filter((e) => e.event === "weak-contract");
  eq("B5 planTree: 发出 weak-contract 事件", weak.length, 1);
  eq("B5 planTree: 事件 reason=depth-leaf-weak", weak[0] && weak[0].reason, "depth-leaf-weak");
}

// ---------- 5) plan gate：占位 / 解析失败降级都算契约不足 ----------

{
  const tree = {
    id: "root",
    leaf: false,
    children: [
      { id: "P1", leaf: true, goal: "...", verify: "...", children: [], degraded: "" },
      {
        id: "P2",
        leaf: true,
        goal: "实现 RSS 渲染",
        verify: "node check-feed.mjs 退出码 0",
        children: [],
        degraded: "parse-error",
      },
      {
        id: "P3",
        leaf: true,
        goal: "补单测",
        verify: "npm test exit 0",
        children: [],
        degraded: "",
      },
    ],
  };
  const gate = mod.gatePlanContract(tree, "");
  check("B5 gate: 有契约不足时 ok=false", gate.ok === false);
  check(
    "B5 gate: 报出占位 gap",
    gate.gaps.some((g) => g.type === "placeholder" && g.nodeId === "P1"),
    JSON.stringify(gate.gaps)
  );
  check(
    "B5 gate: 报出解析失败降级 gap",
    gate.gaps.some((g) => g.type === "parse-degraded" && g.nodeId === "P2"),
    JSON.stringify(gate.gaps)
  );
  const clean = mod.gatePlanContract(
    { id: "root", leaf: false, children: [tree.children[2]] },
    ""
  );
  eq("B5 gate: 正常叶子通过", clean.ok, true);
  const contractIds = mod.contractGapLeaves(tree).map((leaf) => leaf.id);
  eq("B5 gate: contractGapLeaves 命中占位与降级叶子", contractIds.join(","), "P1,P2");
}

// ---------- 假 DSH 环境 ----------

const stats = { planner: 0, executor: 0, verifier: 0, reflector: 0, runVerifier: 0 };
const prompts = { planner: [], verifier: [] };
const execIds = [];
const verifyIds = [];
let plannerScript = [];
let verifierPass = () => true;
let runVerdict = () => "VERDICT: PASS\n- 整体验收逐项通过";

function leafIdOf(text) {
  const m = /叶子节点[：:\s]*([A-Za-z0-9._\-]+)/.exec(String(text));
  return m ? m[1] : "?";
}

const subagents = {
  async startActivation(opts) {
    const role = opts.label;
    const text = (opts.prompt && opts.prompt[0] && opts.prompt[0].text) || "";
    if (role === "planner") {
      stats.planner++;
      prompts.planner.push(text);
      const out = plannerScript.shift();
      if (out == null) throw new Error("unexpected planner call");
      return { result: Promise.resolve({ output: typeof out === "function" ? out(text) : out }) };
    }
    if (role === "executor") {
      stats.executor++;
      const id = leafIdOf(text);
      execIds.push(id);
      return { result: Promise.resolve({ output: "完成 " + id }) };
    }
    if (role === "verifier") {
      stats.verifier++;
      const id = leafIdOf(text);
      verifyIds.push(id);
      const ok = verifierPass(id);
      return {
        result: Promise.resolve({
          output: "VERDICT: " + (ok ? "PASS" : "FAIL") + "\n- 逐项检查\nMAIN_EXIT: 0",
        }),
      };
    }
    if (role === "reflector") {
      stats.reflector++;
      return { result: Promise.resolve({ output: "按验收项重做" }) };
    }
    if (role === "run-verifier") {
      stats.runVerifier++;
      return { result: Promise.resolve({ output: runVerdict(text) }) };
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
mod.apply(ctx, { autoResume: { maxRounds: 0 }, replan: { maxReplans: 0 } });
const agent = { id: "agent-plan-gate", session: { header: {} }, followup() {} };

function run(args) {
  return tool.execute(args, { agent: { id: "session-plan-gate" }, signal: undefined });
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

function stepLabels(r) {
  return (r.steps || []).map((s) => s.label);
}

function reset(script) {
  plannerScript = script.slice();
  stats.planner = 0;
  stats.executor = 0;
  stats.verifier = 0;
  stats.reflector = 0;
  stats.runVerifier = 0;
  execIds.length = 0;
  verifyIds.length = 0;
  prompts.planner.length = 0;
  verifierPass = () => true;
}

try {
  // ---------- P1-A 集成：连续 3 次非法 JSON → 终止规划、executor 零调用、run partial ----------

  {
    // 3 个非法输出对应「初始 / 修复 JSON / 极简提示」三次 planner 调用。
    reset(["这不是 JSON", "仍然不是 JSON", "{leaf: 缺引号}"]);
    const r = await run({ task: "解析失败任务", type: "code", acceptance: "npm test exit 0" });
    eq("P1-A 集成: run 收口 partial（不 error）", r.status, "partial");
    check("P1-A 集成: 没有 run.error", !r.error, r.error || "");
    eq("P1-A 集成: planner 共 3 次（初始 + 2 次重试）", stats.planner, 3);
    eq("P1-A 集成: executor 零调用", stats.executor, 0);
    eq("P1-A 集成: verifier 零调用", stats.verifier, 0);
    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    const parseWarnings = (persisted.warnings || []).filter((w) => w.kind === "parse-error");
    check(
      "P1-A 集成: warning 含 parse-error",
      parseWarnings.length >= 1,
      JSON.stringify((persisted.warnings || []).map((w) => w.kind))
    );
    eq("P1-A 集成: warning 记录致命（fatal）", parseWarnings[0] && parseWarnings[0].fatal, true);
    eq("P1-A 集成: warning 记录尝试次数 3", parseWarnings[0] && parseWarnings[0].attempts, 3);
    check(
      "P1-A 集成: step 记录解析失败终止规划",
      stepLabels(r).some((l) => /^解析失败终止规划 /.test(l)),
      stepLabels(r).join(",")
    );
    check("P1-A 集成: step 记录规划终止", stepLabels(r).indexOf("规划终止") >= 0, stepLabels(r).join(","));
    eq("P1-A 集成: planningFailed 落库", persisted.planningFailed && persisted.planningFailed.reason, "parse-error");
    eq("P1-A 集成: planningComplete=false（resume 会重新规划）", persisted.planningComplete, false);
    check(
      "P1-A 集成: 工具输出没有执行记录",
      !(r.steps || []).some((s) => s.agent === "executor"),
      JSON.stringify(stepLabels(r))
    );

    // resume：半棵树被丢弃、重新规划；给出合法 JSON 后正常执行完成。
    reset([
      JSON.stringify({
        leaf: false,
        children: [
          { title: "实现 A", goal: "实现 A", verify: "node a.js 退出码 0", leaf: true },
          { title: "补 B", goal: "补 B", verify: "npm test exit 0", leaf: true },
        ],
      }),
    ]);
    const resumed = await run({ resume: r.runId });
    eq("P1-A 集成: resume 重新规划", stats.planner, 1);
    eq("P1-A 集成: resume 后 done", resumed.status, "done");
    eq("P1-A 集成: resume 执行两个叶子", execIds.join(","), "P1,P2");
  }

  // ---------- P1-A 集成：第 2 次（修复 JSON）就成功 → 正常执行，run done ----------

  {
    reset([
      "这不是 JSON，只是一段解释",
      JSON.stringify({
        leaf: false,
        children: [
          { title: "实现渲染器", goal: "实现 RSS 渲染器", verify: "node check-feed.mjs 退出码 0", leaf: true },
          { title: "补单测", goal: "补 RSS 单测", verify: "npm test exit 0", leaf: true },
        ],
      }),
    ]);
    const r = await run({ task: "解析失败后修复", type: "code", acceptance: "npm test exit 0" });
    eq("P1-A 修复: run done", r.status, "done");
    eq("P1-A 修复: planner 共 2 次（初始 + 修复成功）", stats.planner, 2);
    check(
      "P1-A 修复: 第 2 次 prompt 是修复 JSON 提示",
      (prompts.planner[1] || "").indexOf("无法被解析为 JSON") >= 0,
      (prompts.planner[1] || "").slice(0, 80)
    );
    eq("P1-A 修复: 修复后两个叶子都执行", execIds.join(","), "P1,P2");
    eq("P1-A 修复: 没有 degraded 标记", r.plan.every((x) => !x.degraded), true);
    check("P1-A 修复: 没有契约不足", r.contractGap == null, JSON.stringify(r.contractGap));
    check(
      "P1-A 修复: step 记录解析修复成功",
      stepLabels(r).some((l) => /^解析修复成功 /.test(l)),
      stepLabels(r).join(",")
    );
  }

  // ---------- P1-A：占位叶子重拆时也走重试阶梯 → 仍不可解析则契约不足、不执行 ----------

  {
    reset([
      JSON.stringify({ leaf: true, goal: "...", verify: "..." }),
      "这不是 JSON",
      "仍然不是 JSON",
      "{leaf: 缺引号}",
    ]);
    const r = await run({ task: "解析失败占位任务", type: "code", acceptance: "npm test exit 0" });
    eq("P1-A 重拆阶梯: run partial", r.status, "partial");
    eq("P1-A 重拆阶梯: planner 共 4 次（首规划 + 重拆 3 次）", stats.planner, 4);
    eq("P1-A 重拆阶梯: 占位叶子不被执行", stats.executor, 0);
    eq("P1-A 重拆阶梯: plan 项保持 pending", r.plan[0] && r.plan[0].status, "pending");
    eq("P1-A 重拆阶梯: 叶子标 contractGap（不交给 executor）", r.plan[0] && r.plan[0].contractGap, true);
  }

  // ---------- B5 集成：占位叶子 → 重拆一次成功 → 正常执行完成 ----------

  {
    reset([
      JSON.stringify({ leaf: true, goal: "...", verify: "..." }),
      JSON.stringify({
        leaf: false,
        children: [
          { title: "实现渲染器", goal: "实现 RSS 渲染器", verify: "node check-feed.mjs 退出码 0", leaf: true },
          { title: "补单测", goal: "补 RSS 单测", verify: "npm test exit 0", leaf: true },
        ],
      }),
    ]);
    const r = await run({ task: "重拆成功任务", type: "code", acceptance: "npm test exit 0" });
    eq("B5 重拆成功: run done", r.status, "done");
    eq("B5 重拆成功: planner 共 2 次（首规划 + 重拆一次）", stats.planner, 2);
    check(
      "B5 重拆成功: 重拆 prompt 要求可执行叶子",
      prompts.planner[1].indexOf("请给出可执行叶子") >= 0,
      (prompts.planner[1] || "").slice(0, 120)
    );
    eq("B5 重拆成功: 重拆后的叶子按路径 id 接回主树", r.plan.map((x) => x.id).join(","), "P1.1,P1.2");
    eq("B5 重拆成功: 两个新叶子都执行", execIds.join(","), "P1.1,P1.2");
    check("B5 重拆成功: 没有契约不足", r.contractGap == null, JSON.stringify(r.contractGap));
    check(
      "B5 重拆成功: step 记录重拆成功",
      stepLabels(r).indexOf("重拆成功 P1") >= 0,
      stepLabels(r).join(",")
    );
  }

  // ---------- B5 集成：重拆仍占位 → run partial、占位叶子不执行 ----------

  {
    reset([
      JSON.stringify({ leaf: true, goal: "...", verify: "..." }),
      JSON.stringify({ leaf: true, goal: "占位", verify: "占位" }),
    ]);
    const r = await run({ task: "重拆仍占位任务", type: "code", acceptance: "npm test exit 0" });
    eq("B5 仍占位: run partial", r.status, "partial");
    eq("B5 仍占位: 只重拆一次（planner 共 2 次）", stats.planner, 2);
    eq("B5 仍占位: 占位叶子没有被执行", stats.executor, 0);
    eq("B5 仍占位: 占位叶子保持 pending", r.plan[0] && r.plan[0].status, "pending");
    eq("B5 仍占位: 叶子标 contractGap", r.plan[0] && r.plan[0].contractGap, true);
    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    check(
      "B5 仍占位: warning 含 contract-gap",
      (persisted.warnings || []).some((w) => w.kind === "contract-gap"),
      JSON.stringify((persisted.warnings || []).map((w) => w.kind))
    );
    check(
      "B5 仍占位: warning 含重拆未解决",
      (persisted.warnings || []).some((w) => w.kind === "contract-resplit"),
      JSON.stringify((persisted.warnings || []).map((w) => w.kind))
    );
    check("B5 仍占位: step 记录契约不足", stepLabels(r).indexOf("契约不足") >= 0, stepLabels(r).join(","));
    check(
      "B5 仍占位: step 记录跳过占位叶子",
      stepLabels(r).indexOf("跳过占位叶子") >= 0,
      stepLabels(r).join(",")
    );
    eq("B5 仍占位: 落盘 plan 项带 contractGap", persisted.plan[0] && persisted.plan[0].contractGap, true);
    check(
      "B5 仍占位: 落盘 contractGap 类型 placeholder",
      !!persisted.contractGap &&
        persisted.contractGap.gaps[0] &&
        persisted.contractGap.gaps[0].type === "placeholder",
      JSON.stringify(persisted.contractGap && persisted.contractGap.gaps)
    );

    // resume 不重新规划、不执行占位叶子：仍然 partial，且不会把 run 弄成 error。
    reset([]);
    const resumed = await run({ resume: r.runId });
    eq("B5 仍占位: resume 后仍 partial", resumed.status, "partial");
    eq("B5 仍占位: resume 不重新规划", stats.planner, 0);
    eq("B5 仍占位: resume 仍不执行占位叶子", stats.executor, 0);
  }

  // ---------- B5 集成：深度到限弱契约 → warning + 面板标记，仍执行 ----------

  {
    // 这个用例需要把深度上限调到 2：深度到限时 planner 不再被调用，节点被迫当叶子。
    mod.apply(ctx, { autoResume: { maxRounds: 0 }, budget: { maxDepth: 2 }, replan: { maxReplans: 0 } });
    reset([
      JSON.stringify({
        leaf: false,
        children: [{ title: "第一层", goal: "拆第一层", verify: "后续", leaf: false }],
      }),
      JSON.stringify({
        leaf: false,
        children: [{ title: "更细", goal: "继续拆", leaf: false }],
      }),
    ]);
    const r = await run({ task: "深度弱契约任务", type: "code", acceptance: "" });
    eq("B5 弱契约: 叶子仍执行（warning 不阻塞）", r.status, "done");
    eq("B5 弱契约: 唯一叶子被执行", stats.executor, 1);
    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    check(
      "B5 弱契约: warning 含 depth-leaf-weak",
      (persisted.warnings || []).some((w) => w.kind === "depth-leaf-weak"),
      JSON.stringify((persisted.warnings || []).map((w) => w.kind))
    );
    check(
      "B5 弱契约: step 记录弱契约",
      stepLabels(r).some((l) => /^弱契约 /.test(l)),
      stepLabels(r).join(",")
    );
    eq("B5 弱契约: plan 项带 weakContract", r.plan[0] && r.plan[0].weakContract, true);
    eq("B5 弱契约: 落盘 plan 项带 weakContract", persisted.plan[0] && persisted.plan[0].weakContract, true);
  }

  // ---------- B5 集成：占位叶子重拆时 planner 抛错 → 按契约不足处理，不 error ----------

  {
    reset([
      JSON.stringify({ leaf: true, goal: "...", verify: "..." }),
      () => {
        throw new Error("planner boom");
      },
    ]);
    const r = await run({ task: "重拆失败任务", type: "code", acceptance: "npm test exit 0" });
    eq("B5 重拆抛错: run 不是 error", r.status, "partial");
    check("B5 重拆抛错: 没有 run.error", !r.error, r.error || "");
    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    check(
      "B5 重拆抛错: warning 含 contract-resplit",
      (persisted.warnings || []).some((w) => w.kind === "contract-resplit"),
      JSON.stringify((persisted.warnings || []).map((w) => w.kind))
    );
    eq("B5 重拆抛错: 占位叶子不执行", stats.executor, 0);
  }

  // ===================== P2：规划入口的交付物拆分校验 =====================
  //
  // 任务 / 验收能抽出 >=3 条交付物、planner 却只返回单叶子时：
  //   ① 下一次 planner 调用要求「交付物清单」（JSON 数组）；
  //   ② 再下次要求 >=2 个可执行子项，每个子项 verify 覆盖至少一条交付物；
  //   ③ 清单阶段非法 JSON → 先走「修复 JSON → 极简提示」阶梯，修好后继续；
  //   ④ 连续 3 次非法 JSON → 终止规划（executor 零调用、run partial）；
  //   ⑤ 重拆 3 次仍是单叶子 → contract-gap（executor 零调用、run partial）。

  const P2_TASK = "实现 alpha.mjs、beta.mjs 和 gamma.mjs";
  const P2_DELIVERABLES = ["实现 alpha.mjs", "beta.mjs", "gamma.mjs"];
  const P2_SINGLE_LEAF = JSON.stringify({ leaf: true, goal: "实现三个脚本", verify: "npm test exit 0" });
  const P2_CHILD_PLAN = JSON.stringify({
    leaf: false,
    children: [
      { title: "实现 alpha.mjs", goal: "实现 alpha.mjs", verify: "node test/alpha.mjs 退出码 0", leaf: true },
      { title: "实现 beta.mjs", goal: "实现 beta.mjs", verify: "node test/beta.mjs 退出码 0", leaf: true },
      { title: "实现 gamma.mjs", goal: "实现 gamma.mjs", verify: "node test/gamma.mjs 退出码 0", leaf: true },
    ],
  });

  // ---------- P2 ① + ② 集成：单叶子 → 交付物清单 → 拆成 >=2 个可执行叶子 ----------

  {
    reset([P2_SINGLE_LEAF, JSON.stringify(P2_DELIVERABLES), P2_CHILD_PLAN]);
    const r = await run({ task: P2_TASK, type: "code", acceptance: "" });
    eq("P2 拆分成功: run done", r.status, "done");
    eq("P2 拆分成功: planner 共 3 次（首规划 + 清单 + 拆分）", stats.planner, 3);
    const listPrompt = prompts.planner[1] || "";
    check(
      "P2 拆分成功 ①: 清单 prompt 含「交付物清单」且要求 JSON 数组",
      listPrompt.indexOf("交付物清单") >= 0 && listPrompt.indexOf("JSON 数组") >= 0,
      listPrompt.slice(0, 140)
    );
    const splitPrompt = prompts.planner[2] || "";
    check(
      "P2 拆分成功 ②: 拆分 prompt 要求 >=2 个可执行子项",
      splitPrompt.indexOf("至少 2 个可执行子项") >= 0,
      splitPrompt.slice(0, 140)
    );
    eq("P2 拆分成功 ②: 最终计划叶子数 >= 2", r.plan.length >= 2, true);
    check(
      "P2 拆分成功 ②: 每个叶子 verify 非空且至少命中一个交付物",
      r.plan.every((leaf) => {
        const verify = String(leaf.verify || "").trim();
        if (!verify) return false;
        return P2_DELIVERABLES.some((item) => deliverableCoveredBy(verify, item));
      }),
      JSON.stringify(r.plan.map((leaf) => leaf.verify))
    );
    eq("P2 拆分成功: 三个叶子都执行", execIds.join(","), "P1,P2,P3");
    eq("P2 拆分成功: 没有契约不足", r.contractGap == null, true);
    check("P2 拆分成功: step 记录交付物清单", stepLabels(r).indexOf("交付物清单") >= 0, stepLabels(r).join(","));
    check("P2 拆分成功: step 记录交付物拆分成功", stepLabels(r).indexOf("交付物拆分成功") >= 0, stepLabels(r).join(","));
    eq("P2 拆分成功: deliverableGate.resolved", r.deliverableGate && r.deliverableGate.resolved, true);
  }

  // ---------- P2 ③ 集成：清单阶段非法 JSON → 修复 prompt → 成功继续 ----------

  {
    reset([P2_SINGLE_LEAF, "交付物有 alpha.mjs、beta.mjs 和 gamma.mjs（这不是 JSON）", JSON.stringify(P2_DELIVERABLES), P2_CHILD_PLAN]);
    const r = await run({ task: P2_TASK, type: "code", acceptance: "" });
    eq("P2 清单修复: run done", r.status, "done");
    eq("P2 清单修复: planner 共 4 次（含 1 次修复）", stats.planner, 4);
    const repairPrompt = prompts.planner[2] || "";
    check(
      "P2 清单修复 ③: 出现「修复 JSON」prompt",
      repairPrompt.indexOf("无法被解析为 JSON") >= 0 && repairPrompt.indexOf("JSON 数组") >= 0,
      repairPrompt.slice(0, 140)
    );
    check(
      "P2 清单修复 ③: step 记录清单解析重试",
      stepLabels(r).some((l) => /^交付物清单解析重试/.test(l)),
      stepLabels(r).join(",")
    );
    check(
      "P2 清单修复 ③: 修复后继续拆成 >=2 个叶子",
      r.plan.length >= 2 && execIds.join(",") === "P1,P2,P3",
      JSON.stringify({ plan: r.plan.length, exec: execIds.join(",") })
    );
  }

  // ---------- P2 ④ 集成：清单阶段连续 3 次非法 JSON → 终止规划、partial、executor 零调用 ----------

  {
    reset([P2_SINGLE_LEAF, "这不是 JSON", "仍然不是 JSON", "{清单: 缺引号}"]);
    const r = await run({ task: P2_TASK, type: "code", acceptance: "" });
    eq("P2 清单终止 ④: run partial（不是 error）", r.status, "partial");
    check("P2 清单终止 ④: 没有 run.error", !r.error, r.error || "");
    eq("P2 清单终止 ④: planner 共 4 次（首规划 + 初始 + 修复 + 极简）", stats.planner, 4);
    eq("P2 清单终止 ④: executor 零调用", stats.executor, 0);
    eq("P2 清单终止 ④: verifier 零调用", stats.verifier, 0);
    check(
      "P2 清单终止 ④: step 含「解析失败终止规划」",
      stepLabels(r).some((l) => /^解析失败终止规划 /.test(l)),
      stepLabels(r).join(",")
    );
    check(
      "P2 清单终止 ④: 最后重试是极简 prompt（只要求 JSON 数组）",
      (prompts.planner[3] || "").indexOf("只输出一个 JSON 数组") >= 0,
      (prompts.planner[3] || "").slice(0, 120)
    );
    eq("P2 清单终止 ④: planningFailed.reason", r.planningFailed && r.planningFailed.reason, "parse-error");
    eq("P2 清单终止 ④: planningFailed 阶段=deliverable-list", r.planningFailed && r.planningFailed.phase, "deliverable-list");
    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    eq("P2 清单终止 ④: planningComplete=false（resume 会重新规划）", persisted.planningComplete, false);
    check(
      "P2 清单终止 ④: warning 含 parse-error（fatal）",
      (persisted.warnings || []).some((w) => w.kind === "parse-error" && w.fatal === true),
      JSON.stringify((persisted.warnings || []).map((w) => w.kind))
    );
    check(
      "P2 清单终止 ④: 工具输出没有 executor 记录",
      !(r.steps || []).some((s) => s.agent === "executor"),
      JSON.stringify(stepLabels(r))
    );
  }

  // ---------- P2 ⑤ 集成：重拆 3 次仍是单叶子 → contract-gap、partial、executor 零调用 ----------

  {
    const stillSingle = JSON.stringify({ leaf: true, goal: "还是一个叶子", verify: "npm test exit 0" });
    reset([P2_SINGLE_LEAF, JSON.stringify(P2_DELIVERABLES), stillSingle, stillSingle, stillSingle]);
    const r = await run({ task: P2_TASK, type: "code", acceptance: "" });
    eq("P2 契约不足 ⑤: run partial", r.status, "partial");
    eq("P2 契约不足 ⑤: planner 共 5 次（首规划 + 清单 + 3 次拆分）", stats.planner, 5);
    eq("P2 契约不足 ⑤: executor 零调用", stats.executor, 0);
    eq("P2 契约不足 ⑤: verifier 零调用", stats.verifier, 0);
    check(
      "P2 契约不足 ⑤: contractGap 类型=single-leaf-multi-deliverable",
      !!r.contractGap && r.contractGap.gaps[0] && r.contractGap.gaps[0].type === "single-leaf-multi-deliverable",
      JSON.stringify(r.contractGap && r.contractGap.gaps)
    );
    eq("P2 契约不足 ⑤: plan 项标 contractGap", r.plan[0] && r.plan[0].contractGap, true);
    eq("P2 契约不足 ⑤: plan 项保持 pending", r.plan[0] && r.plan[0].status, "pending");
    check("P2 契约不足 ⑤: step 记录契约不足", stepLabels(r).indexOf("契约不足") >= 0, stepLabels(r).join(","));
    eq("P2 契约不足 ⑤: deliverableGate.resolved=false", r.deliverableGate && r.deliverableGate.resolved, false);
    eq("P2 契约不足 ⑤: deliverableGate 记录 3 次拆分", r.deliverableGate && r.deliverableGate.attempts, 3);
    eq("P2 契约不足 ⑤: 清单在 gate 账本里", (r.deliverableGate && r.deliverableGate.deliverables.length) || 0, 3);
    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    check(
      "P2 契约不足 ⑤: warning 含 contract-gap",
      (persisted.warnings || []).some((w) => w.kind === "contract-gap"),
      JSON.stringify((persisted.warnings || []).map((w) => w.kind))
    );
    eq("P2 契约不足 ⑤: 落盘 plan 项带 contractGap", persisted.plan[0] && persisted.plan[0].contractGap, true);
    eq("P2 契约不足 ⑤: 落盘 deliverableGate 未解决", persisted.deliverableGate && persisted.deliverableGate.resolved, false);
    eq("P2 契约不足 ⑤: 落盘 status=partial", persisted.status, "partial");
  }

  // ---------- P2 预算约束：拆分阶段达到 run 调用上限 → contract-gap（不报 error）----------

  {
    // maxRunCalls=2：首规划 1 次 + 交付物清单 1 次就用完；拆分阶段必须停下，
    // 不能继续调 planner，也不能把 run 弄成 error（executor 零调用）。
    mod.apply(ctx, { autoResume: { maxRounds: 0 }, replan: { maxReplans: 0 }, maxRunCalls: 2 });
    reset([P2_SINGLE_LEAF, JSON.stringify(P2_DELIVERABLES)]);
    const r = await run({ task: P2_TASK, type: "code", acceptance: "" });
    eq("P2 预算约束: run partial（不是 error）", r.status, "partial");
    check("P2 预算约束: 没有 run.error", !r.error, r.error || "");
    eq("P2 预算约束: planner 停在清单阶段（2 次）", stats.planner, 2);
    eq("P2 预算约束: 拆分阶段没有再调 planner", prompts.planner.length, 2);
    eq("P2 预算约束: executor 零调用", stats.executor, 0);
    check("P2 预算约束: 调用数不超过 maxRunCalls", r.usage.calls <= 2, "calls=" + r.usage.calls);
    check(
      "P2 预算约束: 标了 contract-gap（预算耗尽也按契约不足收口）",
      !!r.contractGap &&
        r.contractGap.gaps[0] &&
        r.contractGap.gaps[0].type === "single-leaf-multi-deliverable" &&
        /预算耗尽/.test(String(r.contractGap.gaps[0].reason || "")),
      JSON.stringify(r.contractGap && r.contractGap.gaps)
    );
    eq("P2 预算约束: plan 项仍 pending", r.plan[0] && r.plan[0].status, "pending");
  }

  // ===================== P3：计划质量门禁 =====================
  //
  // 维度 coverage / granularity / dependency / verifiability 各 0-1 加权成总分；
  // 低于阈值在 maxReplans 预算内重拆，重拆后仍低 → 标质量不足、本轮不执行、run partial。

  const P3_TASK = ["实现两个脚本：", "- 新建 alpha.mjs", "- 新建 beta.mjs"].join("\n");
  // 整体验收留空：把判定完全交给质量门禁（契约 gate 不因覆盖检查抢先标契约不足）。
  const P3_ACCEPTANCE = "";
  // 覆盖不足 + 粒度太粗 + 验收不可执行：单叶子，goal 并列多个动作、verify 空泛。
  const P3_COARSE = JSON.stringify({ leaf: true, goal: "实现和测试两个脚本", verify: "后续" });
  // 高覆盖计划：两条交付物各有 1 个叶子，顺序一致，verify 可执行。
  const P3_GOOD = JSON.stringify({
    leaf: false,
    children: [
      { title: "新建 alpha.mjs", goal: "新建 alpha.mjs", verify: "node alpha.mjs 退出码 0", leaf: true },
      { title: "新建 beta.mjs", goal: "新建 beta.mjs", verify: "node beta.mjs 退出码 0", leaf: true },
    ],
  });
  const P3_KEEP = JSON.stringify({ action: "keep", reason: "剩余计划仍成立" });

  // ---------- P3 阈值解析：config > 配置文件 > env > 默认 0.6 ----------

  {
    eq("P3 阈值: 未配置时默认 0.6", mod.resolvePlanQualityThreshold({}, {}), 0.6);
    eq(
      "P3 阈值: env AH_PLAN_QUALITY_THRESHOLD 生效",
      mod.resolvePlanQualityThreshold({}, { AH_PLAN_QUALITY_THRESHOLD: "0.42" }),
      0.42
    );
    eq(
      "P3 阈值: config.planQualityThreshold 优先于 env",
      mod.resolvePlanQualityThreshold({ planQualityThreshold: 0.77 }, { AH_PLAN_QUALITY_THRESHOLD: "0.42" }),
      0.77
    );
    eq(
      "P3 阈值: config.planQuality.threshold 也生效",
      mod.resolvePlanQualityThreshold({ planQuality: { threshold: 0.65 } }, {}),
      0.65
    );
  }

  // ---------- P3 ① 低分计划 → 四维 + gaps 落库、executor 零调用、run partial ----------

  {
    // maxReplans=0：关闭重拆，验证「低分 → 标质量不足、本轮不执行」的收口。
    mod.apply(ctx, { autoResume: { maxRounds: 0 }, replan: { maxReplans: 0 } });
    reset([P3_COARSE]);
    const r = await run({ task: P3_TASK, type: "code", acceptance: P3_ACCEPTANCE });
    eq("P3 ①: 低分计划 run partial", r.status, "partial");
    eq("P3 ①: 只调用一次 planner（不重拆）", stats.planner, 1);
    eq("P3 ①: executor 零调用", stats.executor, 0);
    eq("P3 ①: verifier 零调用", stats.verifier, 0);
    check("P3 ①: 工具输出带 planQuality", !!r.planQuality, JSON.stringify(r.planQuality));
    check("P3 ①: score < 0.6", r.planQuality && r.planQuality.score < 0.6, "score=" + (r.planQuality && r.planQuality.score));
    check(
      "P3 ①: dimensions 四键齐全",
      !!r.planQuality &&
        ["coverage", "granularity", "dependency", "verifiability"].every(function (key) {
          return typeof r.planQuality.dimensions[key] === "number";
        }),
      JSON.stringify(r.planQuality && r.planQuality.dimensions)
    );
    check(
      "P3 ①: gaps 非空",
      !!(r.planQuality && Array.isArray(r.planQuality.gaps) && r.planQuality.gaps.length > 0),
      JSON.stringify(r.planQuality && r.planQuality.gaps)
    );
    const gapDims = new Set((r.planQuality.gaps || []).map((g) => g.dimension));
    check(
      "P3 ①: gaps 含 coverage 与 granularity（覆盖不足 + 粒度太粗）",
      gapDims.has("coverage") && gapDims.has("granularity"),
      JSON.stringify([...gapDims])
    );
    eq("P3 ①: planQuality 标记质量不足", r.planQuality && r.planQuality.qualityGap, true);
    eq("P3 ①: planQuality.passed=false", r.planQuality && r.planQuality.passed, false);
    eq("P3 ①: 阈值透出默认 0.6", r.planQualityThreshold, 0.6);
    eq("P3 ①: 叶子标 qualityGap", r.plan[0] && r.plan[0].qualityGap, true);
    check("P3 ①: step 记录质量不足", stepLabels(r).indexOf("质量不足") >= 0, stepLabels(r).join(","));
    check(
      "P3 ①: step 记录跳过低质量叶子",
      stepLabels(r).indexOf("跳过低质量叶子") >= 0,
      stepLabels(r).join(",")
    );
    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    check("P3 ①: planQuality 落库", !!persisted.planQuality, JSON.stringify(persisted.planQuality));
    check(
      "P3 ①: 落库 dimensions 四键齐全",
      !!persisted.planQuality &&
        ["coverage", "granularity", "dependency", "verifiability"].every(function (key) {
          return typeof persisted.planQuality.dimensions[key] === "number";
        })
    );
    check(
      "P3 ①: 落库 gaps 非空",
      !!(persisted.planQuality && persisted.planQuality.gaps.length > 0),
      JSON.stringify(persisted.planQuality && persisted.planQuality.gaps)
    );
    eq("P3 ①: 落库 status=partial", persisted.status, "partial");
    check(
      "P3 ①: warning 含 plan-quality",
      (persisted.warnings || []).some((w) => w.kind === "plan-quality"),
      JSON.stringify((persisted.warnings || []).map((w) => w.kind))
    );
    check(
      "P3 ①: warning 含 plan-quality-skipped",
      (persisted.warnings || []).some((w) => w.kind === "plan-quality-skipped"),
      JSON.stringify((persisted.warnings || []).map((w) => w.kind))
    );
    const rendered = (mod.renderRunOutput({}, r) || []).map((x) => x.text || "").join("\n");
    check("P3 ①: 工具输出含计划质量分数", rendered.indexOf("计划质量：") >= 0, rendered.split("\n").filter((l) => l.indexOf("计划质量") >= 0)[0] || "");
    check("P3 ①: 工具输出含主要缺口", rendered.indexOf("主要缺口：") >= 0, rendered.split("\n").filter((l) => l.indexOf("主要缺口") >= 0)[0] || "");
    check("P3 ①: 工具输出含 score<0.6", /计划质量：[0-4]\.\d+/.test(rendered), rendered.split("\n").filter((l) => l.indexOf("计划质量") >= 0)[0] || "");
  }

  // ---------- P3 ② 低分触发一次重拆（受 maxReplans 约束）；重拆后达标 → 继续执行 ----------

  {
    mod.apply(ctx, { autoResume: { maxRounds: 0 }, replan: { maxReplans: 1 } });
    // 第 1 次 planner：低分计划；第 2 次：质量重拆；第 3 次：P1 结束后的例行 replan checkpoint。
    reset([P3_COARSE, P3_GOOD, P3_KEEP]);
    const r = await run({ task: P3_TASK, type: "code", acceptance: P3_ACCEPTANCE });
    eq("P3 ② 重拆: run done", r.status, "done");
    eq("P3 ② 重拆: planner 共 3 次（首规划 + 质量重拆 + 例行检查）", stats.planner, 3);
    eq("P3 ② 重拆: 只重拆一次", r.planQuality && r.planQuality.resplitAttempts, 1);
    eq("P3 ② 重拆: 重拆上限=1（maxReplans）", r.planQuality && r.planQuality.maxAttempts, 1);
    eq("P3 ② 重拆: 重拆后 score=1", r.planQuality && r.planQuality.score, 1);
    eq("P3 ② 重拆: passed=true", r.planQuality && r.planQuality.passed, true);
    eq("P3 ② 重拆: 两个新叶子都执行", execIds.join(","), "P1,P2");
    check(
      "P3 ② 重拆: 重拆 prompt 带质量缺口",
      prompts.planner.some((p) => p.indexOf("质量缺口") >= 0),
      (prompts.planner[1] || "").slice(0, 120)
    );
    check(
      "P3 ② 重拆: step 记录质量重拆成功",
      stepLabels(r).indexOf("质量重拆成功") >= 0,
      stepLabels(r).join(",")
    );
    const persistedGood = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    check(
      "P3 ② 重拆: 不再有质量不足 warning",
      !(persistedGood.warnings || []).some((w) => w.kind === "plan-quality"),
      JSON.stringify((persistedGood.warnings || []).map((w) => w.kind))
    );
  }

  // ---------- P3 ②b 高覆盖计划不触发重拆调用 ----------

  {
    mod.apply(ctx, { autoResume: { maxRounds: 0 }, replan: { maxReplans: 1 } });
    reset([P3_GOOD, P3_KEEP]);
    const r = await run({ task: P3_TASK, type: "code", acceptance: P3_ACCEPTANCE });
    eq("P3 ②b 高分: run done", r.status, "done");
    check("P3 ②b 高分: score >= 0.6", r.planQuality && r.planQuality.score >= 0.6, "score=" + (r.planQuality && r.planQuality.score));
    eq("P3 ②b 高分: 不重拆（resplitAttempts=0）", r.planQuality && r.planQuality.resplitAttempts, 0);
    eq("P3 ②b 高分: 没有质量重拆 step", stepLabels(r).some((l) => /^质量重拆/.test(l)), false);
    eq("P3 ②b 高分: 两个叶子都执行", execIds.join(","), "P1,P2");
  }

  // ---------- P3 ③ 重拆后仍低分 → partial 且 executor 零调用 ----------

  {
    mod.apply(ctx, { autoResume: { maxRounds: 0 }, replan: { maxReplans: 2 } });
    reset([P3_COARSE, P3_COARSE, P3_COARSE]);
    const r = await run({ task: P3_TASK, type: "code", acceptance: P3_ACCEPTANCE });
    eq("P3 ③ 仍低: run partial", r.status, "partial");
    eq("P3 ③ 仍低: 重拆次数 ≤ maxReplans（实际 2）", r.planQuality && r.planQuality.resplitAttempts, 2);
    check(
      "P3 ③ 仍低: 重拆次数不超过 maxReplans",
      r.planQuality && r.planQuality.resplitAttempts <= r.planQuality.maxAttempts,
      JSON.stringify({ attempts: r.planQuality && r.planQuality.resplitAttempts, max: r.planQuality && r.planQuality.maxAttempts })
    );
    eq("P3 ③ 仍低: planner 共 3 次（首规划 + 2 次重拆）", stats.planner, 3);
    eq("P3 ③ 仍低: executor 零调用", stats.executor, 0);
    eq("P3 ③ 仍低: verifier 零调用", stats.verifier, 0);
    eq("P3 ③ 仍低: planQuality.qualityGap", r.planQuality && r.planQuality.qualityGap, true);
    check("P3 ③ 仍低: score 仍 < 0.6", r.planQuality && r.planQuality.score < 0.6);
    check(
      "P3 ③ 仍低: step 记录重拆未拆开",
      stepLabels(r).indexOf("质量重拆未拆开") >= 0,
      stepLabels(r).join(",")
    );
    eq("P3 ③ 仍低: 叶子不执行、保持 pending", r.plan[0] && r.plan[0].status, "pending");
    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    eq("P3 ③ 仍低: 落库 status=partial", persisted.status, "partial");
    eq("P3 ③ 仍低: 落库 planQuality.qualityGap", persisted.planQuality && persisted.planQuality.qualityGap, true);
  }

  // ---------- P3 ④ 阈值经 config / env 覆盖后同一计划判定翻转 ----------

  {
    // 同一份低分计划：默认 0.6 时 partial（见 ①），阈值放宽到 0.2 后通过并执行。
    process.env.AH_PLAN_QUALITY_THRESHOLD = "0.2";
    try {
      mod.apply(ctx, { autoResume: { maxRounds: 0 }, replan: { maxReplans: 0 } });
      reset([P3_COARSE]);
      const viaEnv = await run({ task: P3_TASK, type: "code", acceptance: P3_ACCEPTANCE });
      eq("P3 ④ env: run done（阈值 0.2 放行）", viaEnv.status, "done");
      eq("P3 ④ env: 透出生效阈值 0.2", viaEnv.planQuality && viaEnv.planQuality.threshold, 0.2);
      eq("P3 ④ env: passed=true", viaEnv.planQuality && viaEnv.planQuality.passed, true);
      eq("P3 ④ env: 低分叶子被执行", stats.executor, 1);
    } finally {
      delete process.env.AH_PLAN_QUALITY_THRESHOLD;
    }

    // config 覆盖（同样放宽）也能翻转；再换回默认阈值确认判定回到 partial。
    mod.apply(ctx, { autoResume: { maxRounds: 0 }, replan: { maxReplans: 0 }, planQualityThreshold: 0.2 });
    reset([P3_COARSE]);
    const viaConfig = await run({ task: P3_TASK, type: "code", acceptance: P3_ACCEPTANCE });
    eq("P3 ④ config: run done（阈值 0.2 放行）", viaConfig.status, "done");
    eq("P3 ④ config: 透出生效阈值 0.2", viaConfig.planQuality && viaConfig.planQuality.threshold, 0.2);

    mod.apply(ctx, { autoResume: { maxRounds: 0 }, replan: { maxReplans: 0 } });
    reset([P3_COARSE]);
    const backToDefault = await run({ task: P3_TASK, type: "code", acceptance: P3_ACCEPTANCE });
    eq("P3 ④ 默认: 同一计划回到 partial", backToDefault.status, "partial");
    eq("P3 ④ 默认: 阈值回到 0.6", backToDefault.planQuality && backToDefault.planQuality.threshold, 0.6);
    eq("P3 ④ 默认: executor 零调用", stats.executor, 0);
  }
} finally {
  fs.rmSync(tempHome, { recursive: true, force: true });
}

const summary = failed ? failed + " 项失败" : "全部 " + passed + " 项通过";
console.log("\n" + summary);
process.exitCode = failed ? 1 : 0;
